"""Agents that speak the Agent Client Protocol: the public registry's list, and starting one of them.

The list comes from the registry's CDN (kept a day on this computer, and used offline). An agent runs
through npx or uvx at the version the registry pins, or from its published download, which is checked
against the registry's checksum before it is unpacked into Vellum's own folder."""
from __future__ import annotations

import hashlib
import io
import json
import logging
import os
import platform
import re
import shutil
import sys
import tarfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

from agent.contracts.ai_providers import RegistryAgent

URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json"
ICON_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/{id}.svg"
TTL = 24 * 3600
MAX_DOWNLOAD = 600 * 1024 * 1024
# Already in the dialog as providers of their own.
BUILT_IN = frozenset({"codex-acp", "claude-acp", "grok-build", "opencode", "opencode-v2", "antigravity-acp", "pi-acp", "muse-code", "kiro"})
_ID = re.compile(r"^[a-z0-9][a-z0-9._-]{0,60}$")
_PACKAGE = re.compile(r"^(@[\w.-]+/)?[\w.-]+([@=]{1,2}[\w.+-]+)?$")
_LOG = logging.getLogger(__name__)
_lock = threading.Lock()


class RegistryError(RuntimeError):
    pass


def data_dir() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root() / "data" / "engines"


def _cache_path() -> Path:
    return data_dir() / "acp-registry.json"


def _fetch(url: str, limit: int = 8 * 1024 * 1024, timeout: float = 20) -> bytes:
    if not url.startswith("https://"):
        raise RegistryError("Only https downloads are allowed.")
    request = urllib.request.Request(url, headers={"User-Agent": "vellum-desktop"})
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - https checked above
        data = response.read(limit + 1)
    if len(data) > limit:
        raise RegistryError("That download is larger than Vellum allows.")
    return data


def _valid(data: Any) -> list[dict[str, Any]]:
    agents = data.get("agents") if isinstance(data, dict) else None
    return [a for a in agents or [] if isinstance(a, dict) and _ID.match(str(a.get("id") or "")) and isinstance(a.get("distribution"), dict)]


def agents(*, fresh: bool = False, fetch: Callable[[str], bytes] = _fetch, now: Callable[[], float] = time.time) -> tuple[list[dict[str, Any]], str]:
    """(agents, error). A failed download falls back to the saved copy, with the reason."""
    path = _cache_path()
    with _lock:
        try:
            saved, age = _valid(json.loads(path.read_text(encoding="utf-8"))), now() - path.stat().st_mtime
        except (OSError, ValueError):
            saved, age = [], TTL + 1
        if saved and age < TTL and not fresh:
            return saved, ""
        try:
            raw = fetch(URL)
            listed = _valid(json.loads(raw))
            if not listed:
                raise ValueError("empty registry")
        except Exception as exc:  # noqa: BLE001 - offline or changed: the saved copy still works
            _LOG.info("The ACP registry could not be read (%s).", type(exc).__name__)
            return saved, "The agent list couldn't be refreshed." if saved else "The agent list couldn't be reached."
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
        return listed, ""


def find(agent_id: str) -> dict[str, Any] | None:
    return next((a for a in agents()[0] if a["id"] == agent_id), None)


def platform_key() -> str:
    system = {"win32": "windows", "darwin": "darwin"}.get(sys.platform, "linux")
    return f"{system}-{'aarch64' if platform.machine().lower() in ('arm64', 'aarch64') else 'x86_64'}"


def how(agent: dict[str, Any]) -> str | None:
    """How this agent runs on this computer, or None when it doesn't."""
    spec = agent["distribution"]
    for kind in ("npx", "uvx"):
        package = (spec.get(kind) or {}).get("package") if isinstance(spec.get(kind), dict) else None
        if package and _PACKAGE.match(str(package)):
            return kind
    target = (spec.get("binary") or {}).get(platform_key()) if isinstance(spec.get("binary"), dict) else None
    return "download" if isinstance(target, dict) and target.get("archive") and target.get("cmd") else None


def public(agent: dict[str, Any], added: set[str]) -> RegistryAgent | None:
    install = how(agent)
    if install is None:
        return None
    link = next((str(agent[k]) for k in ("website", "repository") if str(agent.get(k) or "").startswith("https://")), "")
    return RegistryAgent(id=agent["id"], name=str(agent.get("name") or agent["id"])[:80], description=str(agent.get("description") or "")[:240],
                         version=str(agent.get("version") or ""), icon=ICON_URL.format(id=agent["id"]), link=link, install=install,
                         added=agent["id"] in added)


def listing(added: set[str], *, fresh: bool = False) -> tuple[list[RegistryAgent], str]:
    found, error = agents(fresh=fresh)
    rows = [row for a in found if a["id"] not in BUILT_IN and (row := public(a, added))]
    return sorted(rows, key=lambda r: r.name.casefold()), error


def _tool(name: str) -> str:
    found = shutil.which(name)
    if not found:
        raise RegistryError("This agent needs Node.js. Install it from nodejs.org, then try again." if name == "npx"
                            else "This agent needs uv. Install it from docs.astral.sh/uv, then try again.")
    return found


def installed_command(agent: dict[str, Any]) -> tuple[list[str], dict[str, str]]:
    """The command and environment that start this agent. A download must have been installed first."""
    spec, kind = agent["distribution"], how(agent)
    if kind in ("npx", "uvx"):
        entry = spec[kind]
        argv = [_tool(kind), *(["-y"] if kind == "npx" else []), str(entry["package"])]
    elif kind == "download":
        entry = spec["binary"][platform_key()]
        executable = _executable(agent, entry)
        if not executable.is_file():
            raise RegistryError(f"{agent.get('name') or agent['id']} isn't downloaded yet.")
        argv = [str(executable)]
    else:
        raise RegistryError("This agent doesn't run on this computer.")
    env = {str(k): str(v) for k, v in (entry.get("env") or {}).items()}
    return [*argv, *[str(a) for a in entry.get("args") or []]], env


def _folder(agent: dict[str, Any]) -> Path:
    return data_dir() / "acp" / agent["id"] / re.sub(r"[^\w.+-]", "_", str(agent.get("version") or "latest"))


def _executable(agent: dict[str, Any], entry: dict[str, Any]) -> Path:
    folder = _folder(agent).resolve()
    target = (folder / str(entry["cmd"]).removeprefix("./")).resolve()
    if not target.is_relative_to(folder):
        raise RegistryError("This agent's command points outside its own folder.")
    return target


def _unpack(data: bytes, url: str, folder: Path, executable: Path) -> None:
    root = folder.resolve()
    name = url.split("?", 1)[0].casefold()
    if zipfile.is_zipfile(io.BytesIO(data)):
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            for member in archive.namelist():
                if not (root / member).resolve().is_relative_to(root):
                    raise RegistryError("That download has files outside its own folder.")
            archive.extractall(root)
    elif name.endswith((".tar.gz", ".tgz", ".tar.bz2", ".tar.xz")):
        with tarfile.open(fileobj=io.BytesIO(data)) as archive:
            archive.extractall(root, filter="data")
    else:  # a bare executable
        executable.parent.mkdir(parents=True, exist_ok=True)
        executable.write_bytes(data)


def _unpack_file(source: Path, url: str, folder: Path, executable: Path) -> None:
    root = folder.resolve()
    name = url.split("?", 1)[0].casefold()
    if zipfile.is_zipfile(source):
        with zipfile.ZipFile(source) as archive:
            for member in archive.namelist():
                if not (root / member).resolve().is_relative_to(root):
                    raise RegistryError("That download has files outside its own folder.")
            archive.extractall(root)
    elif name.endswith((".tar.gz", ".tgz", ".tar.bz2", ".tar.xz")):
        with tarfile.open(source) as archive:
            archive.extractall(root, filter="data")
    else:  # a bare executable
        executable.parent.mkdir(parents=True, exist_ok=True)
        os.replace(source, executable)


def _download_file(url: str, destination: Path, *, limit: int = MAX_DOWNLOAD, timeout: float = 60,
                   on_progress: Callable[[str, int, int | None], None] | None = None) -> str:
    """Stream an https download to disk, returning its sha256 hex digest."""
    if not url.startswith("https://"):
        raise RegistryError("Only https downloads are allowed.")
    request = urllib.request.Request(url, headers={"User-Agent": "vellum-desktop"})
    digest, downloaded = hashlib.sha256(), 0
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - https checked above
        raw_length = response.headers.get("Content-Length")
        total = int(raw_length) if raw_length and raw_length.isdigit() else None
        if total is not None and total > limit:
            raise RegistryError("That download is larger than Vellum allows.")
        if on_progress:
            on_progress("downloading", 0, total)
        with destination.open("wb") as handle:
            while chunk := response.read(256 * 1024):
                downloaded += len(chunk)
                if downloaded > limit:
                    raise RegistryError("That download is larger than Vellum allows.")
                handle.write(chunk)
                digest.update(chunk)
                if on_progress:
                    on_progress("downloading", downloaded, total)
    if on_progress:
        on_progress("verifying", downloaded, total)
    return digest.hexdigest()


def install(agent: dict[str, Any], *, fetch: Callable[..., bytes] | None = None,
            on_progress: Callable[[str, int, int | None], None] | None = None) -> None:
    """Fetch a download agent's published build and check it. npx and uvx agents need nothing here but the tool."""
    kind = how(agent)
    if kind in ("npx", "uvx"):
        _tool(kind)
        return
    if kind != "download":
        raise RegistryError("This agent doesn't run on this computer.")
    entry = agent["distribution"]["binary"][platform_key()]
    executable = _executable(agent, entry)
    if executable.is_file():
        return
    url = str(entry["archive"])
    expected = str(entry.get("sha256") or "").casefold()
    folder = _folder(agent)
    staging = folder.with_name(folder.name + ".part")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    try:
        if fetch is not None:
            data = fetch(url, MAX_DOWNLOAD, 600)
            if expected and hashlib.sha256(data).hexdigest() != expected:
                raise RegistryError("The download doesn't match the registry's checksum, so Vellum didn't install it.")
            _unpack(data, url, staging, staging / executable.relative_to(folder.resolve()))
        else:
            archive_path = staging / ".download.tmp"
            actual = _download_file(url, archive_path, limit=MAX_DOWNLOAD, timeout=60, on_progress=on_progress)
            if expected and actual != expected:
                raise RegistryError("The download doesn't match the registry's checksum, so Vellum didn't install it.")
            _unpack_file(archive_path, url, staging, staging / executable.relative_to(folder.resolve()))
            if archive_path.exists():
                archive_path.unlink()
        shutil.rmtree(folder, ignore_errors=True)
        os.replace(staging, folder)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    if not executable.is_file():
        raise RegistryError("The download didn't contain this agent's program.")
    if os.name != "nt":
        executable.chmod(0o755)
