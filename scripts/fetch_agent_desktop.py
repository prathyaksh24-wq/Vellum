"""Put the pinned agent-desktop Windows binary at vendor/agent-desktop/agent-desktop.exe.

Vellum's computer use runs vercel-labs/agent-desktop. The desktop release bundles
this exact build, so the installed app never depends on npm or Node. The binary is
taken from a local npm install when its checksum matches, otherwise from the npm
registry tarball, and is accepted only if its sha256 equals the pinned value.

    python scripts/fetch_agent_desktop.py            # ensure vendor copy
    python scripts/fetch_agent_desktop.py --target X  # write somewhere else
"""

from __future__ import annotations

import argparse
import hashlib
import io
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from agent.computer_use.agent_desktop import PINNED_VERSION, PINNED_WIN32_X64_SHA256, VENDOR_BINARY  # noqa: E402

TARBALL = f"https://registry.npmjs.org/agent-desktop/-/agent-desktop-{PINNED_VERSION}.tgz"
MEMBER = "package/bin/agent-desktop-win32-x64.exe"


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _local_npm_copy() -> bytes | None:
    appdata = os.environ.get("APPDATA")
    if not appdata:
        return None
    path = Path(appdata) / "npm/node_modules/agent-desktop/bin/agent-desktop-win32-x64.exe"
    if path.is_file():
        data = path.read_bytes()
        if _sha256(data) == PINNED_WIN32_X64_SHA256:
            return data
    return None


def _registry_copy() -> bytes:
    with urllib.request.urlopen(TARBALL, timeout=120) as response:  # noqa: S310 - fixed https URL
        archive = response.read()
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
        member = tar.extractfile(MEMBER)
        if member is None:
            raise RuntimeError(f"{MEMBER} is missing from {TARBALL}")
        return member.read()


def ensure(target: Path = VENDOR_BINARY) -> Path:
    if target.is_file() and _sha256(target.read_bytes()) == PINNED_WIN32_X64_SHA256:
        return target
    data = _local_npm_copy() or _registry_copy()
    digest = _sha256(data)
    if digest != PINNED_WIN32_X64_SHA256:
        raise RuntimeError(f"agent-desktop {PINNED_VERSION} checksum mismatch: got {digest}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as handle:
        handle.write(data)
        temporary = Path(handle.name)
    temporary.replace(target)
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--target", type=Path, default=VENDOR_BINARY)
    path = ensure(parser.parse_args().target)
    print(f"agent-desktop {PINNED_VERSION} ready at {path}")


if __name__ == "__main__":
    main()
