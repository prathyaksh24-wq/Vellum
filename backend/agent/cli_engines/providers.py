"""Set up the AI providers that run through your own account's command-line app (Grok, Kimi, Cursor,
Google Gemini (Antigravity), Mistral Vibe): find them, install them here, open their install or sign-in
in a terminal, and point Vellum at a CLI it didn't find. Recipes follow OpenMausBot (Apache-2.0): the
same installers, sign-in commands, PATH folders and sign-in files. Claude Code and Codex stay in detect.py.

Nothing secret leaves this module: only whether an app is installed and signed in, its path and version.
"""
from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import platform
import shutil
import subprocess
import sys
import threading
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

from agent.cli_engines.detect import home, parse_version

_LOG = logging.getLogger(__name__)
WINDOWS = sys.platform == "win32"

VIBE_VERSION = "3.1.2"
_VIBE = f"https://github.com/mistralai/mistral-vibe/releases/download/v{VIBE_VERSION}"

# id -> recipe. "install" is the one-line installer for this platform (None: there isn't one); "standalone" is a
# pinned download Vellum fetches and checks itself; "signed_in" are files the app writes once you're signed in.
PROVIDERS: dict[str, dict[str, Any]] = {
    "grok": {
        "name": "Grok", "bins": ["grok"], "dirs": [".grok/bin"], "docs": "https://x.ai/cli",
        "install": {"posix": "curl -fsSL https://x.ai/cli/install.sh | bash"},
        "sign_in": "grok login --device-auth", "signed_in": [".grok/auth.json"], "key": "xai",
    },
    "kimi": {
        "name": "Kimi", "bins": ["kimi"], "dirs": [".kimi-code/bin"], "docs": "https://moonshotai.github.io/kimi-code/en/guides/getting-started.html",
        "install": {"posix": "curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash", "win32": "irm https://code.kimi.com/kimi-code/install.ps1 | iex"},
        "sign_in": "kimi login", "signed_in": [".kimi-code/credentials/kimi-code.json"], "key": "kimi",
    },
    "cursor": {
        "name": "Cursor", "bins": ["cursor-agent"], "local_dirs": ["cursor-agent"], "docs": "https://cursor.com/cli",
        "install": {"posix": "curl https://cursor.com/install -fsS | bash", "win32": "irm 'https://cursor.com/install?win32=true' | iex"},
        "sign_in": "cursor-agent login", "signed_in": [], "key": None,
    },
    "antigravity": {
        "name": "Google Gemini (Antigravity)", "bins": ["agy", "antigravity"], "local_dirs": ["agy/bin"], "docs": "https://antigravity.google",
        "install": {}, "sign_in": None, "signed_in": [], "key": "gemini",
    },
    "mistral": {
        "name": "Mistral (Vibe)", "bins": ["vibe-acp", "vibe"], "docs": "https://github.com/mistralai/mistral-vibe",
        "install": {}, "sign_in": None, "signed_in": [], "key": "mistral",
        "standalone": {"win32-x64": {"url": f"{_VIBE}/vibe-acp-windows-x86_64-{VIBE_VERSION}.zip", "executable": "vibe-acp.exe", "bytes": 68737578,
                                     "sha256": "e5fa0e032633e79ec0cc77450ea303a8ddf98babcc8ad99c0bcc4f5f38d9a01c"}},
    },
}

_lock = threading.Lock()
_installing: set[str] = set()


def _data_dir() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root() / "data" / "engines"


def _paths_file() -> Path:
    return _data_dir() / "cli_paths.json"


def cli_paths() -> dict[str, str]:
    try:
        data = json.loads(_paths_file().read_text(encoding="utf-8"))
        return {k: str(v) for k, v in data.items() if k in PROVIDERS and isinstance(v, str)}
    except (OSError, ValueError):
        return {}


def set_cli_path(provider: str, path: str | None) -> dict[str, Any]:
    """Set CLI: use this executable for the provider. Empty clears it back to automatic."""
    recipe = _recipe(provider)
    paths = cli_paths()
    value = (path or "").strip().strip('"')
    if value:
        target = Path(value).expanduser()
        if not target.is_file():
            raise ValueError(f"No file at {value}.")
        paths[provider] = str(target)
    else:
        paths.pop(provider, None)
    _paths_file().parent.mkdir(parents=True, exist_ok=True)
    _paths_file().write_text(json.dumps(paths, indent=2), encoding="utf-8")
    _LOG.info("CLI path for %s %s", recipe["name"], "set" if value else "cleared")
    return detect(provider)


def _recipe(provider: str) -> dict[str, Any]:
    recipe = PROVIDERS.get(provider)
    if not recipe:
        raise KeyError(provider)
    return recipe


def _platform_key() -> str:
    machine = platform.machine().lower()
    arch = "arm64" if machine in ("arm64", "aarch64") else "x64"
    return f"{sys.platform}-{arch}"


def _standalone(recipe: dict[str, Any]) -> dict[str, Any] | None:
    return (recipe.get("standalone") or {}).get(_platform_key())


def _install_dir(provider: str) -> Path:
    return _data_dir() / provider


def find_binary(provider: str) -> str | None:
    """A Set CLI path first, then PATH, then the folders each installer uses (as OpenMausBot looks)."""
    recipe = _recipe(provider)
    custom = cli_paths().get(provider)
    if custom and Path(custom).is_file():
        return custom
    for name in recipe["bins"]:
        found = shutil.which(name)
        if found:
            return found
    h = home()
    local = Path(os.environ.get("LOCALAPPDATA") or h / "AppData" / "Local")
    folders = [h / d for d in recipe.get("dirs", [])] + [local / d for d in recipe.get("local_dirs", [])]
    folders += [_install_dir(provider), Path(os.environ.get("APPDATA", "")) / "npm", h / ".local" / "bin"]
    for folder in folders:
        for name in recipe["bins"]:
            for candidate in ([folder / f"{name}.exe", folder / f"{name}.cmd", folder / name] if WINDOWS else [folder / name]):
                if candidate.is_file():
                    return str(candidate)
    return None


def _version(binary: str) -> str | None:
    try:
        done = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=15, encoding="utf-8", errors="replace",
                              stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return parse_version((done.stdout or "") + (done.stderr or ""))
    except (OSError, subprocess.TimeoutExpired):
        return None


def install_command(provider: str) -> str | None:
    install = _recipe(provider).get("install") or {}
    return install.get("win32") if WINDOWS else install.get("posix")


def detect(provider: str) -> dict[str, Any]:
    recipe = _recipe(provider)
    binary = find_binary(provider)
    signed = recipe.get("signed_in") or []
    signed_in = bool(binary) and bool(signed) and any((home() / f).is_file() for f in signed)
    command = install_command(provider)
    standalone = _standalone(recipe)
    status = "missing" if not binary else "ready" if signed_in else "installed"
    return {
        "id": provider, "name": recipe["name"], "status": status, "installed": bool(binary), "path": binary,
        "version": _version(binary) if binary else None, "signed_in": signed_in,
        "sign_in_known": bool(signed), "custom_path": cli_paths().get(provider),
        "install": {"command": command, "here": bool(command or standalone),
                    "download_mb": round(standalone["bytes"] / 1e6) if standalone else None},
        "sign_in_command": terminal_command(provider, "sign_in") if binary else recipe.get("sign_in"), "docs": recipe["docs"], "key": recipe.get("key"),
        "installing": provider in _installing,
    }


def detect_all() -> list[dict[str, Any]]:
    return [detect(provider) for provider in PROVIDERS]


def _shell(command: str) -> list[str]:
    if WINDOWS:
        return ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]
    return ["bash", "-lc", command]


def _fetch_bytes(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Vellum"})
    with urllib.request.urlopen(request, timeout=300) as response:  # noqa: S310 — fixed https release URL
        return response.read()


def _install_standalone(provider: str, asset: dict[str, Any], fetch: Callable[[str], bytes]) -> None:
    data = fetch(asset["url"])
    if hashlib.sha256(data).hexdigest() != asset["sha256"]:
        raise RuntimeError("The download didn't match its checksum, so it wasn't installed.")
    target = _install_dir(provider)
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for member in archive.namelist():
            resolved = (target / member).resolve()
            if not str(resolved).startswith(str(target.resolve())):
                raise RuntimeError("The download had an unsafe file path, so it wasn't installed.")
        archive.extractall(target)
    found = next(target.rglob(asset["executable"]), None)
    if found and found.parent != target:
        shutil.move(str(found), str(target / asset["executable"]))


def install(provider: str, *, run: Callable[..., Any] = subprocess.run, fetch: Callable[[str], bytes] = _fetch_bytes) -> dict[str, Any]:
    """Install X here: run the provider's own installer (or fetch its pinned build), then check it's found."""
    recipe = _recipe(provider)
    with _lock:
        if provider in _installing:
            return {"ok": False, "message": "It's already installing.", "provider": detect(provider)}
        _installing.add(provider)
    try:
        asset, command = _standalone(recipe), install_command(provider)
        if not asset and not command:
            return {"ok": False, "message": "There isn't a one-line installer for this platform. Use the setup guide below.", "provider": detect(provider)}
        try:
            if asset:
                _install_standalone(provider, asset, fetch)
            else:
                done = run(_shell(command), capture_output=True, text=True, timeout=900, encoding="utf-8", errors="replace",
                           stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                if done.returncode != 0:
                    tail = ((done.stdout or "") + (done.stderr or "")).strip().splitlines()
                    raise RuntimeError(tail[-1][:300] if tail else "The installer didn't finish.")
        except subprocess.TimeoutExpired:
            return {"ok": False, "message": "The installer took longer than 15 minutes.", "provider": detect(provider)}
        except (OSError, RuntimeError, zipfile.BadZipFile, ValueError) as exc:
            _LOG.warning("Installing %s failed: %s", recipe["name"], exc)
            return {"ok": False, "message": str(exc) or "The installer didn't finish.", "provider": detect(provider)}
        after = detect(provider)
        if not after["installed"]:
            return {"ok": False, "provider": after,
                    "message": f"The installer finished, but the provider is not usable yet. `{recipe['bins'][0]}` isn't on this app's PATH."}
        return {"ok": True, "message": "Installation verified. Sign in if requested.", "provider": after}
    finally:
        with _lock:
            _installing.discard(provider)


def terminal_command(provider: str, kind: str) -> str | None:
    recipe = _recipe(provider)
    if kind == "install":
        return install_command(provider)
    command = recipe.get("sign_in") if kind == "sign_in" else None
    binary = find_binary(provider) if command else None
    if command and binary and not shutil.which(command.split(" ", 1)[0]):
        rest = command.split(" ", 1)[1] if " " in command else ""
        command = (f'& "{binary}" {rest}' if WINDOWS else f'"{binary}" {rest}').strip()
    return command


def open_terminal(provider: str, kind: str, *, popen: Callable[..., Any] = subprocess.Popen) -> dict[str, Any]:
    """Prefer a terminal? / Sign in: open a terminal in your home folder. Like OpenMausBot, it runs nothing:
    the UI copies the command and you paste it and press Enter."""
    command = terminal_command(provider, kind)
    if not command:
        raise ValueError("There's no command for that here.")
    cwd = str(home())
    if WINDOWS:
        popen(["powershell.exe", "-NoExit", "-NoProfile"], cwd=cwd, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
    elif sys.platform == "darwin":
        popen(["open", "-a", "Terminal", cwd])
    else:
        terminal = shutil.which("x-terminal-emulator") or shutil.which("gnome-terminal")
        if not terminal:
            raise ValueError("No terminal app was found. Copy the command instead.")
        popen([terminal], cwd=cwd)
    return {"ok": True, "command": command}
