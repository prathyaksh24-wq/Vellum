"""Each bot's own computer: one container per bot on the user's PC.

On Windows the containers run in Vellum's own WSL2 Linux system with Podman, so Docker
Desktop is not needed (see engines.py).

The container runs a small Linux desktop with Chromium. Its screen is served by noVNC and
published on 127.0.0.1 only, behind a per-bot password. The bot's files (/workspace) and
browser profile (/home/bot) live in two named volumes that belong to the user: stopping a
computer keeps them, wiping it deletes them. Idle computers stop after IDLE_SECONDS.
"""
from __future__ import annotations

import json
import re
import secrets
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from agent.bot_computers.engines import Engine, choose_engine

IMAGE = "vellum/bot-computer:1"
IMAGE_DIR = Path(__file__).resolve().parent / "image"
SCREEN_PORT = 6080
IDLE_SECONDS = 30 * 60
MEMORY_LIMIT = "2g"
CPU_LIMIT = "2"
_BOT_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")


class BotComputerError(RuntimeError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Result:
    returncode: int
    stdout: str
    stderr: str


Runner = Callable[[list[str], float, str | None], Result]


def _run(argv: list[str], timeout: float, stdin: str | None = None) -> Result:
    try:
        done = subprocess.run(argv, input=stdin, capture_output=True, text=True, timeout=timeout,
                              encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired as exc:
        return Result(124, exc.stdout if isinstance(exc.stdout, str) else "", "Timed out.")
    return Result(done.returncode, done.stdout or "", done.stderr or "")


def clean_bot_id(bot_id: str) -> str:
    value = str(bot_id or "").strip().casefold()
    if not _BOT_ID.match(value):
        raise BotComputerError("INVALID_BOT", "That is not a bot id.")
    return value


class BotComputers:
    def __init__(self, state_path: Path, *, runner: Runner | None = None, docker: str | None = None,
                 clock: Callable[[], float] = time.time, engine: Engine | None = None):
        self.state_path = state_path
        self._runner = runner or _run
        self._docker = docker
        self.engine = engine or choose_engine(self._runner, state_path.parent / "wsl")
        self._clock = clock
        self._lock = threading.RLock()
        self._building = False
        self._build_error = ""
        self._last_used: dict[str, float] = {}
        self._reaper: threading.Thread | None = None

    # ---------- docker ----------
    def _docker_cmd(self, *args: str, timeout: float = 30, stdin: str | None = None) -> Result:
        command = [self._docker] if self._docker else self.engine.command()
        if not command:
            raise BotComputerError("ENGINE_MISSING", "Bot computers need WSL on Windows, or Docker or Podman elsewhere.")
        return self._runner([*command, *args], timeout, stdin)

    def engine_state(self) -> str:
        """running, stopped, setup_needed, installing or missing."""
        if self._docker:  # tests and explicit CLI paths
            result = self._docker_cmd("version", "--format", "{{.Server.Version}}", timeout=15)
            return "running" if result.returncode == 0 and result.stdout.strip() else "stopped"
        return self.engine.state()

    def setup_engine(self) -> dict[str, Any]:
        """Prepare where computers run: create Vellum's Linux system, or start Docker Desktop."""
        if self.engine.setting_up:
            return {"engine": "installing"}

        def work() -> None:
            try:
                self.engine.setup()
            except Exception:  # the error is kept on the engine for status
                pass

        threading.Thread(target=work, name="bot-computer-setup", daemon=True).start()
        return {"engine": "installing"}

    def image_ready(self) -> bool:
        return self._docker_cmd("image", "inspect", IMAGE, timeout=30).returncode == 0

    def _build_image(self) -> None:
        try:
            context = self.engine.put_build_context(IMAGE_DIR) if not self._docker else str(IMAGE_DIR)
            result = self._docker_cmd("build", "-t", IMAGE, context, timeout=1800)
            self._build_error = "" if result.returncode == 0 else (result.stderr or result.stdout)[-400:].strip()
            if result.returncode == 0:
                # The build leaves intermediate layers behind; drop them so the disk holds only the image.
                self._docker_cmd("image", "prune", "-f", timeout=300)
        except Exception as exc:
            self._build_error = str(exc)[:400]
        finally:
            self._building = False

    def ensure_image(self) -> bool:
        """True when the image exists; otherwise start one background build."""
        with self._lock:
            if self.image_ready():
                return True
            if not self._building:
                self._building = True
                self._build_error = ""
                threading.Thread(target=self._build_image, name="bot-computer-image", daemon=True).start()
            return False

    # ---------- names and secrets ----------
    @staticmethod
    def container(bot_id: str) -> str:
        return f"vellum-bot-{bot_id}"

    @staticmethod
    def volumes(bot_id: str) -> tuple[str, str]:
        return f"vellum-bot-{bot_id}-workspace", f"vellum-bot-{bot_id}-home"

    def _secrets(self) -> dict[str, Any]:
        try:
            return json.loads(self.state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _password(self, bot_id: str) -> str:
        with self._lock:
            data = self._secrets()
            value = (data.get(bot_id) or {}).get("screen_password")
            if not value:
                value = secrets.token_urlsafe(6)[:8]  # VNC passwords use at most 8 characters
                data[bot_id] = {**(data.get(bot_id) or {}), "screen_password": value}
                self.state_path.parent.mkdir(parents=True, exist_ok=True)
                self.state_path.write_text(json.dumps(data, indent=2), encoding="utf-8")
            return value

    # ---------- lifecycle ----------
    def _inspect(self, bot_id: str) -> dict[str, Any] | None:
        result = self._docker_cmd("inspect", self.container(bot_id), timeout=15)
        if result.returncode != 0:
            return None
        try:
            rows = json.loads(result.stdout)
        except ValueError:
            return None
        return rows[0] if rows else None

    def _screen_port(self, info: dict[str, Any]) -> int | None:
        ports = ((info.get("NetworkSettings") or {}).get("Ports") or {}).get(f"{SCREEN_PORT}/tcp") or []
        for row in ports:
            if row.get("HostIp") in ("127.0.0.1", "") and row.get("HostPort"):
                return int(row["HostPort"])
        return None

    def status(self, bot_id: str) -> dict[str, Any]:
        bot_id = clean_bot_id(bot_id)
        engine = self.engine_state()
        base = {"bot_id": bot_id, "engine": engine, "engine_kind": "cli" if self._docker else self.engine.kind,
                "state": "off", "screen": None, "building": self._building,
                "build_error": self._build_error or None, "setup_error": self.engine.setup_error or None}
        if engine != "running":
            return base
        info = self._inspect(bot_id)
        if not info:
            return {**base, "state": "building" if self._building else "off"}
        running = bool((info.get("State") or {}).get("Running"))
        port = self._screen_port(info) if running else None
        screen = None
        if port:
            screen = {"url": f"http://127.0.0.1:{port}/vnc.html", "password": self._password(bot_id)}
        return {**base, "state": "on" if running else "stopped", "screen": screen}

    def start(self, bot_id: str) -> dict[str, Any]:
        bot_id = clean_bot_id(bot_id)
        if self.engine_state() != "running":
            raise BotComputerError("ENGINE_NOT_READY", "Bot computers aren't set up yet.")
        if not self.ensure_image():
            return self.status(bot_id)
        info = self._inspect(bot_id)
        if info and not (info.get("State") or {}).get("Running"):
            result = self._docker_cmd("start", self.container(bot_id), timeout=60)
        elif not info:
            workspace, home = self.volumes(bot_id)
            result = self._docker_cmd(
                "run", "-d", "--name", self.container(bot_id),
                "--label", "vellum.bot=" + bot_id,
                "-p", f"127.0.0.1::{SCREEN_PORT}",
                "-v", f"{workspace}:/workspace", "-v", f"{home}:/home/bot",
                "-e", "VNC_PASSWORD=" + self._password(bot_id),
                "--memory", MEMORY_LIMIT, "--cpus", CPU_LIMIT, "--shm-size", "1g",
                "--security-opt", "no-new-privileges", IMAGE, timeout=120)
        else:
            result = Result(0, "", "")
        if result.returncode != 0:
            raise BotComputerError("START_FAILED", (result.stderr or "The computer did not start.").strip()[:400])
        self.touch(bot_id)
        if not self._docker:
            self.engine.keep_alive(True)
        self._ensure_reaper()
        return self.status(bot_id)

    def stop(self, bot_id: str) -> dict[str, Any]:
        bot_id = clean_bot_id(bot_id)
        if self.engine_state() == "running" and self._inspect(bot_id):
            self._docker_cmd("stop", "-t", "5", self.container(bot_id), timeout=60)
        self._last_used.pop(bot_id, None)
        if not self._last_used and not self._docker:
            self.engine.keep_alive(False)
        return self.status(bot_id)

    def wipe(self, bot_id: str) -> dict[str, Any]:
        """Delete the bot's computer and its files and browser profile. Cannot be undone."""
        bot_id = clean_bot_id(bot_id)
        if self.engine_state() != "running":
            raise BotComputerError("ENGINE_NOT_READY", "Bot computers aren't set up yet.")
        self._docker_cmd("rm", "-f", self.container(bot_id), timeout=60)
        for volume in self.volumes(bot_id):
            self._docker_cmd("volume", "rm", "-f", volume, timeout=60)
        self._last_used.pop(bot_id, None)
        return self.status(bot_id)

    def touch(self, bot_id: str) -> None:
        self._last_used[bot_id] = self._clock()

    def reap_idle(self) -> list[str]:
        stopped = []
        now = self._clock()
        for bot_id, last in list(self._last_used.items()):
            if now - last >= IDLE_SECONDS:
                try:
                    self.stop(bot_id)
                    stopped.append(bot_id)
                except BotComputerError:
                    pass
        return stopped

    def running(self) -> list[str]:
        """The bots whose computers are on now, from the engine itself (it outlives the app)."""
        if self.engine_state() != "running":
            return []
        result = self._docker_cmd("ps", "--filter", "label=vellum.bot", "--format", "{{.Names}}", timeout=20)
        if result.returncode != 0:
            return []
        prefix = self.container("")
        return sorted({name.strip()[len(prefix):] for name in result.stdout.splitlines()
                       if name.strip().startswith(prefix) and _BOT_ID.match(name.strip()[len(prefix):])})

    def adopt_running(self) -> list[str]:
        """Computers left on by an earlier run of the app: start their idle clock now, so they still turn off
        after IDLE_SECONDS unused instead of running until someone presses Turn off."""
        bots = self.running()
        with self._lock:
            new = [bot_id for bot_id in bots if bot_id not in self._last_used]
            for bot_id in new:
                self._last_used[bot_id] = self._clock()
        if bots:
            if not self._docker:
                self.engine.keep_alive(True)
            self._ensure_reaper()
        return bots

    def _ensure_reaper(self) -> None:
        if self._reaper and self._reaper.is_alive():
            return

        def loop() -> None:
            while self._last_used:
                time.sleep(60)
                self.reap_idle()

        self._reaper = threading.Thread(target=loop, name="bot-computer-idle", daemon=True)
        self._reaper.start()

    # ---------- acting inside ----------
    def exec(self, bot_id: str, argv: list[str], *, timeout: float = 60, stdin: str | None = None) -> Result:
        bot_id = clean_bot_id(bot_id)
        status = self.status(bot_id)
        if status["state"] != "on":
            status = self.start(bot_id)
        if status["state"] != "on":
            raise BotComputerError("NOT_READY", "The computer is still being set up. Try again in a minute."
                                   if status.get("building") else "The computer is not running.")
        self.touch(bot_id)
        args = ["exec", *(["-i"] if stdin is not None else []), "-u", "bot", "-w", "/workspace", self.container(bot_id), *argv]
        return self._docker_cmd(*args, timeout=timeout, stdin=stdin)


_instance: BotComputers | None = None


def bot_computers() -> BotComputers:
    global _instance
    if _instance is None:
        from agent.desktop_runtime import workspace_root
        _instance = BotComputers(workspace_root() / "data" / "bot_computers.json")
    return _instance


__all__ = ["BotComputerError", "BotComputers", "IMAGE", "IDLE_SECONDS", "bot_computers", "clean_bot_id"]
