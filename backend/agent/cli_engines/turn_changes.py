"""What each reply changed in files, for the Diff tab's turns. The coding app says which files it is about to change
and when it has; Vellum reads each file before and after, so a turn's diff is right even when the chat has no project,
the files are in another folder, or the work was committed and pushed straight away."""
from __future__ import annotations

import difflib
import hashlib
import json
import os
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from agent.contracts import github_workspace as c

MAX_TURNS = 40
MAX_FILES = 300
MAX_READ = 1_000_000
MAX_PATCH = 120_000
_lock = threading.Lock()
_GONE = None  # the file didn't exist


def _read(path: Path) -> str | bool | None:
    """The file's text; None when it doesn't exist; False when it is too large or not text."""
    try:
        if not path.is_file():
            return _GONE
        if path.stat().st_size > MAX_READ:
            return False
        raw = path.read_bytes()
    except OSError:
        return False
    if b"\0" in raw:
        return False
    return raw.decode("utf-8", "replace")


def patch_of(old: str | None, new: str | None) -> tuple[str, int, int]:
    """A unified diff without its file header, and its added and removed line counts."""
    lines = list(difflib.unified_diff((old or "").splitlines(), (new or "").splitlines(), lineterm="", n=3))[2:]
    return "\n".join(lines), sum(line.startswith("+") for line in lines), sum(line.startswith("-") for line in lines)


class Recorder:
    """One reply's changes: each file as it was first seen, and as it is now."""

    def __init__(self, cwd: str):
        self.cwd = Path(cwd)
        self.before: dict[str, Any] = {}
        self.after: dict[str, Any] = {}

    def _path(self, name: str) -> Path:
        path = Path(os.path.expanduser(str(name)))
        return path if path.is_absolute() else self.cwd / path

    def event(self, value: dict[str, Any]) -> None:
        """("changes", {...}) from the app: files it is about to change, has changed, or both texts it reported."""
        for name in value.get("before") or []:
            key = str(self._path(name))
            if key not in self.before:
                self.before[key] = _read(Path(key))
        for name in value.get("after") or []:
            key = str(self._path(name))
            self.before.setdefault(key, _GONE)  # never seen before: it is new
            self.after[key] = _read(Path(key))
        for given in value.get("given") or []:
            key = str(self._path(given.get("path") or ""))
            self.before.setdefault(key, given.get("old"))
            self.after[key] = given.get("new")

    def files(self) -> list[c.GitHubFile]:
        out: list[c.GitHubFile] = []
        for key, new in self.after.items():
            old = self.before.get(key)
            if old == new:
                continue
            name = self._shown(key)
            if old is False or new is False:
                out.append(c.GitHubFile(path=name, note="Too large or not text."))
                continue
            patch, added, removed = patch_of(old, new)
            status = "added" if old is _GONE else "removed" if new is _GONE else "modified"
            big = len(patch) > MAX_PATCH
            out.append(c.GitHubFile(path=name, status=status, additions=added, deletions=removed, patch="" if big else patch, note="Too large to show here." if big else ""))
        return out[:MAX_FILES]

    def _shown(self, key: str) -> str:
        path = Path(key)
        for root in (self.cwd, Path.home()):
            try:
                rest = path.relative_to(root).as_posix()
                return rest if root == self.cwd else "~/" + rest
            except ValueError:
                continue
        return path.as_posix()


def _store(thread_id: str) -> Path:
    from agent.cli_engines import acp_registry
    return acp_registry.data_dir() / "turn-changes" / (hashlib.sha256(thread_id.encode()).hexdigest()[:16] + ".json")


def _load(thread_id: str) -> list[dict[str, Any]]:
    try:
        data = json.loads(_store(thread_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    turns = data.get("turns") if isinstance(data, dict) else None
    return [turn for turn in turns or [] if isinstance(turn, dict)]


def save(thread_id: str, prompt: str, files: list[c.GitHubFile]) -> None:
    if not thread_id or not files:
        return
    with _lock:
        turns = _load(thread_id)
        number = (int(turns[-1].get("number") or len(turns)) if turns else 0) + 1
        turns.append({"number": number, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                      "prompt": " ".join(prompt.split())[:140], "files": [f.model_dump() for f in files]})
        path = _store(thread_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"turns": turns[-MAX_TURNS:]}), encoding="utf-8")
        os.replace(tmp, path)


def turns(thread_id: str) -> c.ChatTurns:
    rows = []
    for turn in reversed(_load(thread_id)):
        files = [c.GitHubFile(**f) for f in turn.get("files") or []]
        rows.append(c.ChatTurn(number=int(turn.get("number") or 0), at=str(turn.get("at") or ""), prompt=str(turn.get("prompt") or ""), files=len(files),
                               additions=sum(f.additions for f in files), deletions=sum(f.deletions for f in files)))
    return c.ChatTurns(turns=rows)


def turn(thread_id: str, number: int) -> c.GitHubFiles:
    found = next((t for t in _load(thread_id) if int(t.get("number") or 0) == number), None)
    if found is None:
        from agent.plugins.github_workspace import GitHubWorkspaceError
        raise GitHubWorkspaceError("Vellum no longer has that turn's changes.")
    return c.GitHubFiles(files=[c.GitHubFile(**f) for f in found.get("files") or []])
