"""What each reply changed in files, for the Diff tab's turns. The coding app says which files it is about to change
and when it has; Vellum reads each file before and after, so a turn's diff is right even when the chat has no project,
the files are in another folder, or the work was committed and pushed straight away. Codex also keeps its own log of
every chat, so replies Vellum didn't record (older ones, or any it missed) are read from there."""
from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from agent.contracts import github_workspace as c

MAX_TURNS = 40
MAX_FILES = 300
MAX_READ = 1_000_000
MAX_PATCH = 120_000
MAX_LOG = 200_000_000
_lock = threading.Lock()
_GONE = None  # the file didn't exist
# The folder snapshot a reply starts with, so files a command wrote (a shell redirect, a script) count too.
SCAN_FILES = 4000
SCAN_KEEP = 256_000      # a file's text is kept only up to this size...
SCAN_BUDGET = 24_000_000  # ...and only this much in all
_SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", ".cache", ".tox", "target"}
_WRAPPERS = re.compile(r"<(about_the_user|conversation_so_far|instructions)>.*?</\1>", re.S)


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


def _reported(kind: str, diff: str, content: str | None = None) -> tuple[str, str, int, int]:
    """(status, patch, added, removed) from a diff the app reported itself."""
    status = {"add": "added", "delete": "removed"}.get(kind, "modified")
    text = (diff or "").replace("\r\n", "\n").replace("\r", "")
    if "@@" not in text and (content is not None or status != "modified"):
        body = content if content is not None else text
        old, new = ("", body) if status == "added" else (body, "")
        patch, added, removed = patch_of(old, new)
        return status, patch, added, removed
    lines = text[text.find("@@"):].rstrip("\n").split("\n") if "@@" in text else []
    return status, "\n".join(lines), sum(l.startswith("+") for l in lines), sum(l.startswith("-") for l in lines)


def shown_path(path: Path, cwd: Path | None = None) -> str:
    """How the Diff tab names a file: inside the chat's folder, else inside its repository, else from the home folder."""
    roots = [cwd] if cwd else []
    for parent in path.parents:
        if (parent / ".git").exists():
            roots.append(parent)
            break
    for root in roots:
        try:
            return path.relative_to(root).as_posix()
        except ValueError:
            continue
    try:
        return "~/" + path.relative_to(Path.home()).as_posix()
    except ValueError:
        return path.as_posix()


def _file(name: str, status: str, patch: str, added: int, removed: int) -> c.GitHubFile:
    big = len(patch) > MAX_PATCH
    return c.GitHubFile(path=name, status=status, additions=added, deletions=removed, patch="" if big else patch,
                        note="Too large to show here." if big else "" if patch else "No text changes to show.")


class Recorder:
    """One reply's changes: each file as it was first seen, and as it is now."""

    def __init__(self, cwd: str):
        self.cwd = Path(cwd)
        self.before: dict[str, Any] = {}
        self.after: dict[str, Any] = {}
        self.reported: dict[str, tuple[str, str, int, int]] = {}
        self.source = ""  # the app's own id for this reply, when it has one
        self.seen: dict[str, tuple[float, int]] | None = None  # the folder at the start: path -> (mtime, size)
        self.texts: dict[str, str | None] = {}  # small text files' contents at the start

    def _walk(self) -> Iterable[Path]:
        from agent.cli_engines import acp_registry
        own = os.path.normcase(os.path.abspath(acp_registry.data_dir()))  # Vellum's own records, not the reply's work
        count = 0
        for root, dirs, names in os.walk(self.cwd):
            dirs[:] = [d for d in dirs if d not in _SKIP_DIRS and not d.startswith(".")
                       and os.path.normcase(os.path.abspath(os.path.join(root, d))) != own]
            for name in names:
                count += 1
                if count > SCAN_FILES:
                    return
                yield Path(root) / name

    def watch(self) -> None:
        """Remember the folder as the reply starts (sizes and times, and small text files' contents)."""
        if not self.cwd.is_dir():
            return
        seen, budget = {}, SCAN_BUDGET
        for path in self._walk():
            try:
                stat = path.stat()
            except OSError:
                continue
            seen[str(path)] = (stat.st_mtime, stat.st_size)
            if stat.st_size <= SCAN_KEEP and budget >= stat.st_size:
                text = _read(path)
                if isinstance(text, str):
                    self.texts[str(path)] = text
                    budget -= stat.st_size
        self.seen = seen

    def _scanned(self) -> dict[str, tuple[Any, Any]]:
        """Files the reply created or changed without saying so: {path: (before, after)}."""
        if self.seen is None:
            return {}
        out = {}
        for path in self._walk():
            key = str(path)
            if key in self.after or key in self.reported:
                continue
            try:
                stat = path.stat()
            except OSError:
                continue
            was = self.seen.get(key)
            if was == (stat.st_mtime, stat.st_size):
                continue
            if was is None:
                out[key] = (_GONE, _read(path))
            elif key in self.texts:
                out[key] = (self.texts[key], _read(path))
        for key, text in self.texts.items():  # deleted by a command
            if key not in out and key not in self.after and key not in self.reported and not Path(key).exists():
                out[key] = (text, _GONE)
        return out

    def _path(self, name: str) -> Path:
        path = Path(os.path.expanduser(str(name)))
        return path if path.is_absolute() else self.cwd / path

    def event(self, value: dict[str, Any]) -> None:
        """("changes", {...}) from the app: files it is about to change, has changed, its own diffs, or both texts."""
        self.source = str(value.get("turn") or self.source)
        for name in value.get("before") or []:
            key = str(self._path(name))
            if key not in self.before:
                self.before[key] = _read(Path(key))
        for patch in value.get("patches") or []:
            key = str(self._path(patch.get("path") or ""))
            if key not in self.before:  # it didn't say before: its own diff is the record
                previous = self.reported.get(key)
                status, text, added, removed = _reported(str(patch.get("kind") or ""), str(patch.get("diff") or ""))
                if previous:
                    text, added, removed = previous[1] + "\n" + text, previous[2] + added, previous[3] + removed
                self.reported[key] = (status if not previous else previous[0], text, added, removed)
        for name in value.get("after") or []:
            key = str(self._path(name))
            if key in self.before:
                self.after[key] = _read(Path(key))
            elif key not in self.reported:
                self.before[key] = _GONE  # never seen before and no diff given: it is new
                self.after[key] = _read(Path(key))
        for given in value.get("given") or []:
            key = str(self._path(given.get("path") or ""))
            self.before.setdefault(key, given.get("old"))
            self.after[key] = given.get("new")

    def files(self) -> list[c.GitHubFile]:
        out: list[c.GitHubFile] = []
        scanned = self._scanned()
        pairs = [(key, self.before.get(key), new) for key, new in self.after.items()] + [(key, old, new) for key, (old, new) in scanned.items()]
        for key, old, new in pairs:
            if old == new:
                continue
            name = shown_path(Path(key), self.cwd)
            if old is False or new is False:
                out.append(c.GitHubFile(path=name, note="Too large or not text."))
                continue
            patch, added, removed = patch_of(old, new)
            out.append(_file(name, "added" if old is _GONE else "removed" if new is _GONE else "modified", patch, added, removed))
        for key, (status, patch, added, removed) in self.reported.items():
            if key not in self.after:
                out.append(_file(shown_path(Path(key), self.cwd), status, patch, added, removed))
        return out[:MAX_FILES]


# ---------------------------------------------------------------- Codex's own log of a chat

def _codex_logs(thread_id: str) -> list[Path]:
    """Codex's log files for this chat's sessions, in each Codex account's home folder."""
    from agent.cli_engines import accounts
    from agent.cli_engines.turns import _sessions

    logs: list[Path] = []
    for key, saved in _sessions().items():
        instance, _, thread = key.rpartition(":")
        session = str((saved or {}).get("session") or "")
        if thread != thread_id or not re.fullmatch(r"[\w-]{8,80}", session):
            continue
        try:
            rec = accounts.record(instance)
            if accounts.driver_for(rec).id != "codex":
                continue
            home = str((rec.get("config") or {}).get("home_path") or "").strip()
        except Exception:  # noqa: BLE001 - an account removed since: its log may still be in the default home
            home = ""
        folder = Path(home).expanduser() if home else Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
        for place in ("sessions", "archived_sessions"):
            logs += sorted((folder / place).glob(f"**/rollout-*-{session}.jsonl"))
    return logs


def codex_turns(lines: Iterable[str]) -> list[dict[str, Any]]:
    """Each reply in a Codex log that changed files: its id, when it ended, what the user asked, and the files."""
    turns: dict[str, dict[str, Any]] = {}
    cwd: Path | None = None
    for line in lines:
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        payload = entry.get("payload") if isinstance(entry, dict) else None
        if not isinstance(payload, dict):
            continue
        if entry.get("type") == "turn_context" and payload.get("cwd"):
            cwd = Path(str(payload["cwd"]))
        kind, turn_id = payload.get("type"), str(payload.get("turn_id") or "")
        if not turn_id:
            continue
        turn = turns.setdefault(turn_id, {"source": turn_id, "at": "", "prompt": "", "files": {}})
        item = payload.get("item") if isinstance(payload.get("item"), dict) else {}
        if kind == "task_complete":
            turn["at"] = str(entry.get("timestamp") or "")
        elif kind == "item_completed" and item.get("type") == "UserMessage" and not turn["prompt"]:
            text = " ".join(str(part.get("text") or "") for part in item.get("content") or [] if isinstance(part, dict))
            turn["prompt"] = " ".join(_WRAPPERS.sub(" ", text).split())[:140]
        elif kind == "item_completed" and item.get("type") == "FileChange":
            changes = item.get("changes") or {}
            rows = changes.items() if isinstance(changes, dict) else [(c.get("path"), c) for c in changes if isinstance(c, dict)]
            for path, change in rows:
                if not path or not isinstance(change, dict):
                    continue
                given = change.get("kind")
                kind_of = change.get("type") or (given.get("type") if isinstance(given, dict) else given)
                status, patch, added, removed = _reported(str(kind_of or ""), str(change.get("unified_diff") or change.get("diff") or ""), change.get("content"))
                name = shown_path(Path(str(path)), cwd)
                known = turn["files"].get(name)
                if known:  # the same file again in one reply: its later hunks follow
                    patch, added, removed, status = known.patch + "\n" + patch, known.additions + added, known.deletions + removed, known.status
                turn["files"][name] = _file(name, status, patch, added, removed)
    return [{**t, "files": [f.model_dump() for f in t["files"].values()]} for t in turns.values() if t["files"] and t["at"]]


def _import(thread_id: str, data: dict[str, Any]) -> bool:
    """Adds replies from Codex's own log that Vellum has no record of. True when something changed."""
    seen: dict[str, float] = data.setdefault("imported", {})
    have = {t.get("source") for t in data["turns"] if t.get("source")}
    changed = False
    for log in _codex_logs(thread_id):
        try:
            stamp = log.stat().st_mtime
            if seen.get(str(log)) == stamp or log.stat().st_size > MAX_LOG:
                continue
            with log.open(encoding="utf-8", errors="replace") as handle:
                found = codex_turns(handle)
        except OSError:
            continue
        seen[str(log)] = stamp
        changed = True
        data["turns"] += [turn for turn in found if turn["source"] not in have]
    if changed:
        data["turns"].sort(key=lambda t: str(t.get("at") or ""))
        data["turns"] = data["turns"][-MAX_TURNS:]
        for number, turn in enumerate(data["turns"], 1):
            turn["number"] = number
    return changed


# ---------------------------------------------------------------- the record

def _store(thread_id: str) -> Path:
    from agent.cli_engines import acp_registry
    return acp_registry.data_dir() / "turn-changes" / (hashlib.sha256(thread_id.encode()).hexdigest()[:16] + ".json")


def _load(thread_id: str) -> dict[str, Any]:
    try:
        data = json.loads(_store(thread_id).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    data = data if isinstance(data, dict) else {}
    data["turns"] = [turn for turn in data.get("turns") or [] if isinstance(turn, dict)]
    data["imported"] = data.get("imported") if isinstance(data.get("imported"), dict) else {}
    return data


def _write(thread_id: str, data: dict[str, Any]) -> None:
    path = _store(thread_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"turns": data["turns"][-MAX_TURNS:], "imported": data["imported"]}), encoding="utf-8")
    os.replace(tmp, path)


def save(thread_id: str, prompt: str, files: list[c.GitHubFile], source: str = "") -> int | None:
    """Keep a reply's changes as the chat's next turn; its number, or None when it changed nothing."""
    if not thread_id or not files:
        return None
    with _lock:
        data = _load(thread_id)
        turns = data["turns"]
        turns[:] = [t for t in turns if not source or t.get("source") != source]  # Vellum's own record wins
        number = (max(int(t.get("number") or 0) for t in turns) if turns else 0) + 1
        turns.append({"number": number, "at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "source": source,
                      "prompt": " ".join(prompt.split())[:140], "files": [f.model_dump() for f in files]})
        _write(thread_id, data)
        return number


def _current(thread_id: str) -> dict[str, Any]:
    with _lock:
        data = _load(thread_id)
        try:
            if _import(thread_id, data):
                _write(thread_id, data)
        except Exception:  # noqa: BLE001 - Vellum's own record still shows
            pass
        return data


def turns(thread_id: str) -> c.ChatTurns:
    rows = []
    for turn in reversed(_current(thread_id)["turns"]):
        files = [c.GitHubFile(**f) for f in turn.get("files") or []]
        rows.append(c.ChatTurn(number=int(turn.get("number") or 0), at=str(turn.get("at") or ""), prompt=str(turn.get("prompt") or ""), files=len(files),
                               additions=sum(f.additions for f in files), deletions=sum(f.deletions for f in files)))
    return c.ChatTurns(turns=rows)


def turn(thread_id: str, number: int) -> c.GitHubFiles:
    found = next((t for t in _current(thread_id)["turns"] if int(t.get("number") or 0) == number), None)
    if found is None:
        from agent.plugins.github_workspace import GitHubWorkspaceError
        raise GitHubWorkspaceError("Vellum no longer has that turn's changes.")
    return c.GitHubFiles(files=[c.GitHubFile(**f) for f in found.get("files") or []])
