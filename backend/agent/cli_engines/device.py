"""What this computer calls itself, the way T3 Code shows it: an override, then the friendly name macOS and
Linux keep, then the host name (LAPTOP-XXXX on Windows; "<host> WSL (<distro>)" inside WSL)."""
from __future__ import annotations

import os
import platform
import re
import socket
import subprocess
import sys
from functools import lru_cache
from pathlib import Path
from typing import Callable

from agent.contracts.ai_providers import DeviceInfo

FALLBACK = "This computer"
# Windows' chassis codes for machines with a lid or a battery, and for rack machines.
_LAPTOP_CHASSIS = {8, 9, 10, 11, 12, 14, 18, 21, 30, 31, 32}
_SERVER_CHASSIS = {17, 23, 28, 29}


def _run(argv: list[str]) -> str:
    try:
        done = subprocess.run(argv, capture_output=True, text=True, timeout=5, encoding="utf-8", errors="replace",
                              stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return (done.stdout or "").strip() if done.returncode == 0 else ""


def _read(path: str) -> str:
    try:
        return Path(path).read_text(encoding="utf-8")
    except OSError:
        return ""


def device_name(*, system: str = sys.platform, run: Callable[[list[str]], str] = _run, hostname: Callable[[], str] = socket.gethostname,
                read: Callable[[str], str] = _read) -> str:
    override = os.environ.get("VELLUM_DEVICE_NAME", "").strip()
    if override:
        return override
    friendly = ""
    if system == "darwin":
        friendly = run(["scutil", "--get", "ComputerName"])
    elif system.startswith("linux"):
        match = re.search(r'^PRETTY_HOSTNAME="?([^"\n]+)"?', read("/etc/machine-info"), re.M)
        friendly = (match.group(1) if match else "") or run(["hostnamectl", "--pretty"])
    host = friendly.strip() or hostname().strip()
    distro = os.environ.get("WSL_DISTRO_NAME", "").strip()
    if host and distro and system.startswith("linux"):
        return f"{host} WSL ({distro})"
    return host or FALLBACK


def _windows_chassis() -> int:
    """The case type the maker recorded in the firmware tables; 0 when it can't be read."""
    import ctypes
    try:
        kernel, provider = ctypes.windll.kernel32, 0x52534D42  # 'RSMB'
        size = kernel.GetSystemFirmwareTable(provider, 0, None, 0)
        buffer = ctypes.create_string_buffer(size)
        kernel.GetSystemFirmwareTable(provider, 0, buffer, size)
        data, at = buffer.raw[8:], 0
        while at + 4 <= len(data):
            kind, length = data[at], data[at + 1]
            if kind == 3:
                return data[at + 5] & 0x7F
            if length < 4 or kind == 127:
                break
            at = data.index(b"\0\0", at + length) + 2
    except (OSError, ValueError, AttributeError, IndexError):
        pass
    return 0


def _kind(name: str) -> str:
    if sys.platform == "win32":
        chassis = _windows_chassis()
    else:
        raw = _read("/sys/class/dmi/id/chassis_type").strip()
        chassis = int(raw) if raw.isdigit() else 0
    if chassis in _LAPTOP_CHASSIS or (not chassis and ("laptop" in name.casefold() or "macbook" in name.casefold())):
        return "laptop"
    return "server" if chassis in _SERVER_CHASSIS else "desktop"


@lru_cache(maxsize=1)
def device_info() -> DeviceInfo:
    name = device_name()
    return DeviceInfo(name=name, kind=_kind(name), platform=platform.system())
