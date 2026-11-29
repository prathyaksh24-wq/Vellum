"""Where bots' computers run.

On Windows, Vellum runs them without Docker Desktop: it creates its own small WSL2 Linux
system ("vellum-computers", from a pinned Alpine base it ships) and runs Podman inside it.
Each bot is still its own container, exactly as with Docker. The Linux system cannot see
the user's drives or start Windows programs. Elsewhere (macOS, Linux, development), the
Docker or Podman CLI on PATH is used. VELLUM_BOT_ENGINE=docker|podman|wsl overrides.
"""
from __future__ import annotations

import hashlib
import io
import os
import shutil
import subprocess
import sys
import tarfile
import threading
import urllib.request
from pathlib import Path
from typing import Callable

DISTRO = "vellum-computers"
ALPINE_VERSION = "3.24.4"
ALPINE_FILE = f"alpine-minirootfs-{ALPINE_VERSION}-x86_64.tar.gz"
ALPINE_URL = f"https://dl-cdn.alpinelinux.org/alpine/v3.24/releases/x86_64/{ALPINE_FILE}"
ALPINE_SHA256 = "cdaa38cb8de3537967ee5b6c9b6cd00cc962da2b018e6eea48696bb274923012"
PACKAGES = ("podman", "fuse-overlayfs", "iptables", "ip6tables")
READY_MARKER = "/etc/vellum-computers-ready"
# The Linux system sees no Windows drives and cannot start Windows programs.
WSL_CONF = ("[automount]\nenabled=false\nmountFsTab=false\n"
            "[interop]\nenabled=false\nappendWindowsPath=false\n"
            "[user]\ndefault=root\n")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def _repo_root() -> Path:
    from agent.config import REPO_ROOT
    return Path(REPO_ROOT)


def vendor_rootfs() -> Path:
    return _repo_root() / "vendor" / "wsl" / ALPINE_FILE


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def ensure_rootfs(target: Path) -> Path:
    """The pinned Alpine base: the copy shipped with Vellum, else a verified download."""
    for candidate in (vendor_rootfs(), target):
        if candidate.is_file() and _sha256(candidate) == ALPINE_SHA256:
            return candidate
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_suffix(".part")
    with urllib.request.urlopen(ALPINE_URL, timeout=120) as response, partial.open("wb") as handle:  # noqa: S310 - fixed https URL
        shutil.copyfileobj(response, handle)
    if _sha256(partial) != ALPINE_SHA256:
        partial.unlink(missing_ok=True)
        raise RuntimeError("The downloaded Linux base did not match its checksum.")
    partial.replace(target)
    return target


class Engine:
    kind = "docker"

    def __init__(self, run: Callable, data_dir: Path):
        self._run = run
        self.data_dir = data_dir
        self.setting_up = False
        self.setup_error = ""

    def command(self) -> list[str] | None:
        raise NotImplementedError

    def state(self) -> str:
        """running, stopped (can be started), setup_needed, installing, or missing."""
        raise NotImplementedError

    def setup(self) -> None:
        raise NotImplementedError

    def put_build_context(self, source: Path) -> str:
        return str(source)

    def keep_alive(self, active: bool) -> None:
        return None


class CliEngine(Engine):
    """Docker or Podman installed on this computer."""

    def __init__(self, run: Callable, data_dir: Path, binary: str = "docker"):
        super().__init__(run, data_dir)
        self.kind = binary
        self.binary = binary

    def command(self) -> list[str] | None:
        path = shutil.which(self.binary)
        return [path] if path else None

    def state(self) -> str:
        command = self.command()
        if not command:
            return "missing"
        result = self._run([*command, "version", "--format", "{{.Server.Version}}" if self.binary == "docker" else "{{.Version}}"], 15, None)
        return "running" if result.returncode == 0 and result.stdout.strip() else "stopped"

    def setup(self) -> None:
        command = self.command()
        if not command:
            raise RuntimeError(f"{self.binary} is not installed.")
        if self.binary == "docker":
            self._run([*command, "desktop", "start", "--detach"], 60, None)


class WslPodmanEngine(Engine):
    """Vellum's own WSL2 Linux system with Podman inside; no Docker Desktop needed."""

    kind = "wsl"

    def __init__(self, run: Callable, data_dir: Path):
        super().__init__(run, data_dir)
        self._keepalive: subprocess.Popen | None = None
        self._lock = threading.Lock()

    @staticmethod
    def wsl() -> str | None:
        found = shutil.which("wsl.exe") or shutil.which("wsl")
        system = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "wsl.exe"
        return found or (str(system) if system.is_file() else None)

    def _distro_cmd(self, *args: str) -> list[str]:
        return [self.wsl() or "wsl.exe", "-d", DISTRO, "-u", "root", "--", *args]

    def command(self) -> list[str] | None:
        return self._distro_cmd("podman") if self.wsl() else None

    def _installed(self) -> bool:
        wsl = self.wsl()
        if not wsl:
            return False
        result = self._run([wsl, "-l", "-q"], 30, None)
        names = result.stdout.replace("\x00", "").split()
        return DISTRO in names

    def state(self) -> str:
        if self.setting_up:
            return "installing"
        if not self.wsl():
            return "missing"
        if not self._installed():
            return "setup_needed"
        ready = self._run(self._distro_cmd("test", "-f", READY_MARKER), 60, None)
        return "running" if ready.returncode == 0 else "setup_needed"

    def setup(self) -> None:
        """Create the Linux system and install Podman. Takes a few minutes the first time."""
        wsl = self.wsl()
        if not wsl:
            raise RuntimeError("WSL is not installed. Turn on Windows Subsystem for Linux, then try again.")
        self.setting_up = True
        self.setup_error = ""
        try:
            if not self._installed():
                rootfs = ensure_rootfs(self.data_dir / "cache" / ALPINE_FILE)
                home = self.data_dir / DISTRO
                home.mkdir(parents=True, exist_ok=True)
                result = self._run([wsl, "--import", DISTRO, str(home), str(rootfs), "--version", "2"], 600, None)
                if result.returncode != 0:
                    raise RuntimeError(_clean(result.stdout + result.stderr) or "WSL could not create Vellum's Linux system.")
            conf = WSL_CONF.replace("\n", "\\n")
            self._check(self._distro_cmd("sh", "-c", f"printf '{conf}' > /etc/wsl.conf"), 60)
            self._run([wsl, "--terminate", DISTRO], 60, None)  # apply wsl.conf
            self._check(self._distro_cmd("apk", "add", "--no-cache", *PACKAGES), 900)
            self._check(self._distro_cmd("touch", READY_MARKER), 60)
        except Exception as exc:
            self.setup_error = str(exc)[:400]
            raise
        finally:
            self.setting_up = False

    def _check(self, argv: list[str], timeout: float) -> None:
        result = self._run(argv, timeout, None)
        if result.returncode != 0:
            raise RuntimeError(_clean(result.stderr or result.stdout)[-400:] or "A setup step failed.")

    def put_build_context(self, source: Path) -> str:
        """Copy the image files into the Linux system (it cannot see Windows drives)."""
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w") as tar:
            for path in sorted(source.iterdir()):
                if path.is_file():
                    data = path.read_bytes().replace(b"\r\n", b"\n")
                    info = tarfile.TarInfo(path.name)
                    info.size, info.mode = len(data), 0o755 if path.suffix in {".sh", ".py"} else 0o644
                    tar.addfile(info, io.BytesIO(data))
        target = "/opt/vellum/bot-computer-image"
        done = subprocess.run(self._distro_cmd("sh", "-c", f"rm -rf {target} && mkdir -p {target} && tar -x -C {target}"),
                              input=buffer.getvalue(), capture_output=True, timeout=120, creationflags=_NO_WINDOW)
        if done.returncode != 0:
            raise RuntimeError(_clean(done.stderr.decode("utf-8", "replace")) or "Could not copy the image files.")
        return target

    def keep_alive(self, active: bool) -> None:
        """WSL stops an idle Linux system; while a bot computer is on, hold one session open."""
        with self._lock:
            running = self._keepalive is not None and self._keepalive.poll() is None
            if active and not running and self.wsl():
                self._keepalive = subprocess.Popen(self._distro_cmd("sleep", "2147483647"), stdin=subprocess.DEVNULL,
                                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=_NO_WINDOW)
            elif not active and running:
                self._keepalive.terminate()
                self._keepalive = None


def _clean(text: str) -> str:
    return " ".join(str(text or "").replace("\x00", "").split())


def choose_engine(run: Callable, data_dir: Path) -> Engine:
    choice = os.environ.get("VELLUM_BOT_ENGINE", "").strip().casefold()
    if choice in {"docker", "podman"}:
        return CliEngine(run, data_dir, choice)
    if choice == "wsl" or sys.platform == "win32":
        return WslPodmanEngine(run, data_dir)
    return CliEngine(run, data_dir, "podman" if shutil.which("podman") and not shutil.which("docker") else "docker")
