"""What Bots Settings reads from and does to This computer (after OpenMausBot's place pages).

- keep_awake: Devices > Keep this computer awake (and the always-on home) holds off sleep while it's on.
- private_network: Devices > Private network, Tailscale's state on this computer.
- spending: Spending, totals from the turns Vellum recorded (data/memory/audit_log.jsonl).
- bot_files: Data > Storage, what the bots saved in their own folders.
- export_backup / import_backup: Import & export, a password-protected copy of the bots and their settings.
- ThreadSlots: Limits > Parallel threads, how many of one bot's threads run at once.
"""
from __future__ import annotations

import asyncio
import io
import json
import os
import platform
import shutil
import subprocess
import sys
import threading
import time
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, AsyncIterator, Callable

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _root() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root()


# ---------- keep this computer awake ----------
class KeepAwake:
    """Holds off sleep while on. Windows: SetThreadExecutionState from a thread of its own (the request lasts while
    that thread lives). macOS: caffeinate. Linux: systemd-inhibit. The display may still turn off."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._stop: threading.Event | None = None
        self._process: subprocess.Popen | None = None
        self.error = ""

    @property
    def on(self) -> bool:
        return self._stop is not None or (self._process is not None and self._process.poll() is None)

    def set(self, on: bool) -> bool:
        with self._lock:
            if on and not self.on:
                self.error = ""
                try:
                    self._start()
                except Exception as exc:  # noqa: BLE001 - reported on the Devices page
                    self.error = f"Couldn't keep this computer awake: {exc}"
            elif not on and self.on:
                if self._stop is not None:
                    self._stop.set()
                    self._stop = None
                if self._process is not None:
                    self._process.terminate()
                    self._process = None
            return self.on

    def _start(self) -> None:
        if sys.platform == "win32":
            import ctypes
            stop = threading.Event()

            def hold() -> None:
                ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
                kernel = ctypes.windll.kernel32
                kernel.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)
                try:
                    while not stop.wait(60):
                        kernel.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)
                finally:
                    kernel.SetThreadExecutionState(ES_CONTINUOUS)

            threading.Thread(target=hold, name="keep-awake", daemon=True).start()
            self._stop = stop
        elif sys.platform == "darwin":
            self._process = subprocess.Popen(["caffeinate", "-i"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            if not shutil.which("systemd-inhibit"):
                raise RuntimeError("systemd-inhibit isn't installed")
            self._process = subprocess.Popen(["systemd-inhibit", "--what=idle:sleep", "--why=Vellum bots are working",
                                              "sleep", "infinity"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


keep_awake = KeepAwake()


def apply_place(settings: dict[str, Any]) -> None:
    """Keep awake follows Devices > Keep this computer awake, and an always-on home keeps it awake too."""
    computer = settings.get("computer", {})
    keep_awake.set(bool(computer.get("keepAwake") or computer.get("alwaysOn")))


# ---------- private network (Tailscale) ----------
def _tailscale() -> str | None:
    found = shutil.which("tailscale")
    if found:
        return found
    if sys.platform == "win32":
        for base in (os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", "")):
            candidate = Path(base) / "Tailscale" / "tailscale.exe"
            if base and candidate.exists():
                return str(candidate)
    if sys.platform == "darwin" and Path("/Applications/Tailscale.app/Contents/MacOS/Tailscale").exists():
        return "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
    return None


def private_network() -> dict[str, Any]:
    """installed / signed_in / peers, read from Tailscale's own status."""
    binary = _tailscale()
    if not binary:
        return {"state": "not_installed", "peers": []}
    try:
        result = subprocess.run([binary, "status", "--json"], capture_output=True, text=True, timeout=10, creationflags=_NO_WINDOW)
        status = json.loads(result.stdout or "{}")
    except (OSError, subprocess.SubprocessError, ValueError):
        return {"state": "not_running", "peers": []}
    backend = status.get("BackendState")
    if backend != "Running":
        return {"state": "signed_out" if backend in {"NeedsLogin", "NoState", "Stopped"} else "not_running", "peers": []}
    peers = []
    for peer in (status.get("Peer") or {}).values():
        peers.append({"name": (peer.get("HostName") or peer.get("DNSName") or "").split(".")[0],
                      "os": peer.get("OS") or "", "online": bool(peer.get("Online"))})
    me = status.get("Self") or {}
    return {"state": "connected", "name": me.get("HostName") or "", "peers": sorted(peers, key=lambda p: (not p["online"], p["name"].lower()))}


def this_computer() -> dict[str, Any]:
    return {"hostname": platform.node(), "os": platform.system(), "keepAwake": keep_awake.on, "keepAwakeError": keep_awake.error}


# ---------- spending ----------
PROVIDERS = {"anthropic": "Anthropic", "claude": "Anthropic", "openai": "OpenAI", "codex": "OpenAI", "google": "Google",
             "gemini": "Google", "openrouter": "OpenRouter", "ollama": "On this computer", "deepseek": "DeepSeek", "xai": "xAI"}


def _provider(turn: dict[str, Any]) -> str:
    raw = str(turn.get("provider") or "").lower()
    model = str(turn.get("model") or "").lower()
    for key, label in PROVIDERS.items():
        if raw.startswith(key) or model.startswith(key + "/"):
            return label
    return raw.title() if raw else "Other"


def spending(days: int = 30, path: Path | None = None, now: datetime | None = None) -> dict[str, Any]:
    """Spend and tokens per provider and per day over the last `days`, from Vellum's own turn records."""
    path = path or _root() / "data" / "memory" / "audit_log.jsonl"
    now = now or datetime.now(timezone.utc)
    since = now - timedelta(days=days)
    providers: dict[str, dict[str, float]] = defaultdict(lambda: {"cost": 0.0, "tokens": 0, "turns": 0})
    daily: dict[str, dict[str, float]] = {}
    for offset in range(days, -1, -1):
        daily[(now - timedelta(days=offset)).date().isoformat()] = {"cost": 0.0, "tokens": 0}
    turns = 0
    try:
        handle = path.open(encoding="utf-8")
    except OSError:
        handle = None
    if handle:
        with handle:
            for line in handle:
                try:
                    turn = json.loads(line)
                    when = datetime.fromisoformat(str(turn["timestamp"]).replace("Z", "+00:00"))
                except (ValueError, KeyError, TypeError):
                    continue
                if when < since:
                    continue
                cost = float(turn.get("cost_usd") or 0)
                tokens = int(turn.get("total_tokens") or 0)
                slot = providers[_provider(turn)]
                slot["cost"] += cost
                slot["tokens"] += tokens
                slot["turns"] += 1
                day = daily.setdefault(when.date().isoformat(), {"cost": 0.0, "tokens": 0})
                day["cost"] += cost
                day["tokens"] += tokens
                turns += 1
    rows = sorted(({"provider": name, **{k: (round(v, 4) if k == "cost" else int(v)) for k, v in values.items()}}
                   for name, values in providers.items()), key=lambda r: (-r["cost"], -r["tokens"]))
    return {"days": days, "turns": turns, "cost": round(sum(r["cost"] for r in rows), 4),
            "tokens": sum(r["tokens"] for r in rows), "providers": rows,
            "daily": [{"date": d, "cost": round(v["cost"], 4), "tokens": int(v["tokens"])} for d, v in sorted(daily.items())]}


def spending_csv(days: int = 30) -> str:
    data = spending(days)
    lines = ["date,cost_usd,tokens"] + [f"{d['date']},{d['cost']},{d['tokens']}" for d in data["daily"]]
    return "\n".join(lines) + "\n"


# ---------- bots' files ----------
def bot_files() -> dict[str, Any]:
    """Bytes the bots keep in their own folders (data/bots/<bot>/), not counting settings files."""
    base = _root() / "data" / "bots"
    total = files = 0
    if base.is_dir():
        for folder in base.iterdir():
            if not folder.is_dir():
                continue
            for dirpath, _dirs, names in os.walk(folder):
                for name in names:
                    try:
                        total += os.path.getsize(os.path.join(dirpath, name))
                        files += 1
                    except OSError:
                        pass
    return {"bytes": total, "files": files, "folder": str(base)}


# ---------- backup ----------
BACKUP_FILES = ("data/bots.json",)
BACKUP_FOLDERS = ("data/bots",)
BACKUP_KIND = "vellum-bots-backup"


MAGIC = b"VELLUMBOTS1\n"


def _key(password: str, salt: bytes) -> bytes:
    import base64
    from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
    return base64.urlsafe_b64encode(Scrypt(salt=salt, length=32, n=2 ** 15, r=8, p=1).derive(password.encode("utf-8")))


def export_backup(password: str) -> bytes:
    """The bots, their settings, memory, routines, groups and files, zipped and encrypted with the password
    (scrypt key, Fernet: AES with an HMAC). Saved logins are not included: they stay in this computer's credential store."""
    if len(password) < 8:
        raise ValueError("Use a password of at least 8 characters.")
    from cryptography.fernet import Fernet
    root = _root()
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("backup.json", json.dumps({"kind": BACKUP_KIND, "version": 1, "made": int(time.time())}))
        for name in BACKUP_FILES:
            path = root / name
            if path.is_file():
                archive.write(path, name)
        for name in BACKUP_FOLDERS:
            for dirpath, _dirs, files in os.walk(root / name):
                for file in files:
                    full = Path(dirpath) / file
                    if full.suffix not in {".tmp", ".lock"}:
                        archive.write(full, full.relative_to(root).as_posix())
    salt = os.urandom(16)
    return MAGIC + salt + Fernet(_key(password, salt)).encrypt(buffer.getvalue())


def import_backup(blob: bytes, password: str) -> dict[str, Any]:
    """Restore a backup made by export_backup. What is here now is kept beside it first (data/bots.before-import-…)."""
    from cryptography.fernet import Fernet, InvalidToken
    if not blob.startswith(MAGIC) or len(blob) < len(MAGIC) + 17:
        raise ValueError("That file isn't a Vellum bots backup.")
    salt, token = blob[len(MAGIC):len(MAGIC) + 16], blob[len(MAGIC) + 16:]
    try:
        plain = Fernet(_key(password, salt)).decrypt(token)
    except InvalidToken as exc:
        raise ValueError("That password doesn't open this backup.") from exc
    root = _root()
    try:
        with zipfile.ZipFile(io.BytesIO(plain)) as archive:
            meta = json.loads(archive.read("backup.json"))
            if meta.get("kind") != BACKUP_KIND:
                raise ValueError("That file isn't a Vellum bots backup.")
            names = [n for n in archive.namelist() if n != "backup.json" and not n.endswith("/")]
            for name in names:
                parts = Path(name).parts
                if Path(name).is_absolute() or ".." in parts or not (name in BACKUP_FILES or name.startswith("data/bots/")):
                    raise ValueError("That backup has a file outside the bots' folders.")
            keep = root / "data" / ("bots.before-import-" + time.strftime("%Y%m%d-%H%M%S"))
            if (root / "data" / "bots").exists():
                shutil.copytree(root / "data" / "bots", keep / "bots")
            if (root / "data" / "bots.json").exists():
                keep.mkdir(parents=True, exist_ok=True)
                shutil.copy2(root / "data" / "bots.json", keep / "bots.json")
            for name in names:
                target = root / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(archive.read(name))
    except (zipfile.BadZipFile, KeyError) as exc:
        raise ValueError("That file isn't a Vellum bots backup.") from exc
    return {"restored": len(names), "keptAt": "data/" + keep.name}


# ---------- parallel threads ----------
class ThreadSlots:
    """How many of one bot's threads answer at once (Limits > Parallel threads). A message in another thread
    waits for a free slot; a second message in a thread that is already answering doesn't take another."""

    def __init__(self, limit: Callable[[], int]):
        self._limit = limit
        self._busy: dict[str, dict[str, int]] = defaultdict(dict)

    def busy(self, bot_id: str) -> int:
        return len(self._busy[bot_id])

    async def run(self, bot_id: str, thread_id: str, events: AsyncIterator[str]) -> AsyncIterator[str]:
        told = False
        while thread_id not in self._busy[bot_id] and len(self._busy[bot_id]) >= max(1, self._limit()):
            if not told:
                told = True
                yield ("event: status\ndata: " + json.dumps({"text": "Waiting for a free slot: this bot is answering in "
                       f"{len(self._busy[bot_id])} other threads."}) + "\n\n")
            await asyncio.sleep(0.5)
        mine = self._busy[bot_id]
        mine[thread_id] = mine.get(thread_id, 0) + 1
        try:
            async for chunk in events:
                yield chunk
        finally:
            mine[thread_id] -= 1
            if mine[thread_id] <= 0:
                mine.pop(thread_id, None)


def _parallel() -> int:
    from agent.bots.place import place
    return int(place()["limits"]["parallel"])


thread_slots = ThreadSlots(_parallel)


__all__ = ["KeepAwake", "ThreadSlots", "apply_place", "bot_files", "export_backup", "import_backup", "keep_awake",
           "private_network", "spending", "spending_csv", "this_computer", "thread_slots"]
