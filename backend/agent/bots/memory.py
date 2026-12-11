"""A bot's own memory: plain markdown files in its folder, after OpenMausBot (Apache-2.0, Copyright 2026
Milind Soni and OpenMausBot contributors).

data/bots/<id>/workspace/MEMORY.md is the index that loads into every one of the bot's turns (its first
200 lines / 24 KB); memory/<topic>.md hold detail; memory/log/YYYY-MM-DD.md hold events that never load.
Every change, the person's or the bot's, goes into a journal with what the file held before, so any
change can be undone. An edit made outside Vellum (an editor, Claude Code or Codex working in the
folder) is noticed on the next read and journaled as well. This is the bot's memory only: Vellum's own
personal memory never loads into a bot.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

INDEX = "MEMORY.md"
MAX_LINES, MAX_BYTES = 200, 24_000
TOPIC_LOAD_BYTES = 6_000  # topic text shown to a model that cannot open files itself
JOURNAL_KEEP = 200
_NAME = re.compile(r"^[a-z0-9][a-z0-9 ._-]{0,80}\.md$")
_locks: dict[str, threading.Lock] = {}


class MemoryError_(ValueError):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def bot_home(bot_id: str) -> Path:
    from agent.desktop_runtime import workspace_root
    clean = re.sub(r"[^a-zA-Z0-9_-]", "", str(bot_id))[:80]
    if not clean:
        raise MemoryError_("BAD_BOT", "Unknown bot.")
    base = os.path.realpath(workspace_root() / "data" / "bots")
    folder = os.path.realpath(os.path.join(base, clean, "workspace"))
    if not folder.startswith(base + os.sep):  # stays inside data/bots
        raise MemoryError_("BAD_BOT", "Unknown bot.")
    os.makedirs(folder, exist_ok=True)
    return Path(folder)


def _now_ms() -> int:
    return int(time.time() * 1000)


class BotMemory:
    def __init__(self, bot_id: str, home: Path | None = None):
        self.bot_id = str(bot_id)
        self.home = home or bot_home(bot_id)
        self.topics_dir = self.home / "memory"
        self.journal_path = self.home.parent / "memory-journal.json"
        self._lock = _locks.setdefault(str(self.home), threading.Lock())

    # ---------- files ----------
    def _path(self, name: str) -> Path:
        if name == INDEX:
            return self.home / INDEX
        file = name.removeprefix("memory/")
        if not _NAME.match(file) or file == INDEX:
            raise MemoryError_("BAD_NAME", "A topic file is a lowercase name ending in .md.")
        base = os.path.realpath(self.topics_dir)
        path = os.path.realpath(os.path.join(base, file))
        if not path.startswith(base + os.sep):  # stays inside this bot's memory folder
            raise MemoryError_("BAD_NAME", "A topic file is a lowercase name ending in .md.")
        return Path(path)

    @staticmethod
    def _read(path: Path) -> str:
        try:
            return path.read_text(encoding="utf-8")
        except OSError:
            return ""

    def _files(self) -> dict[str, str]:
        files = {INDEX: self._read(self.home / INDEX)}
        if self.topics_dir.is_dir():
            for path in sorted(self.topics_dir.glob("*.md")):
                files["memory/" + path.name] = self._read(path)
        return files

    def _put(self, name: str, text: str) -> None:
        path = self._path(name)
        if text:
            path.parent.mkdir(parents=True, exist_ok=True)
            temp = path.with_suffix(".tmp")
            temp.write_text(text, encoding="utf-8")
            os.replace(temp, path)
        else:
            try:
                path.unlink()
            except FileNotFoundError:
                pass

    # ---------- journal ----------
    def _journal(self) -> dict[str, Any]:
        try:
            data = json.loads(self.journal_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        return {"entries": list(data.get("entries") or []), "known": dict(data.get("known") or {})}

    def _save_journal(self, data: dict[str, Any]) -> None:
        data["entries"] = data["entries"][:JOURNAL_KEEP]
        temp = self.journal_path.with_suffix(".tmp")
        temp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(temp, self.journal_path)

    @staticmethod
    def _entry(path: str, before: str, after: str, summary: str, author: str) -> dict[str, Any]:
        old, new = before.split("\n") if before else [], after.split("\n") if after else []
        return {"id": f"{_now_ms():x}{os.urandom(2).hex()}", "at": _now_ms(), "path": path, "before": before,
                "after": after, "added": len([l for l in new if l not in old]),
                "removed": len([l for l in old if l not in new]), "summary": summary, "author": author}

    def _sync(self, journal: dict[str, Any]) -> bool:
        """Journal changes made outside Vellum since the last look."""
        changed = False
        files, known = self._files(), journal["known"]
        for name in sorted(set(files) | set(known)):
            now, before = files.get(name, ""), known.get(name, "")
            if now != before:
                if name in known or now:
                    journal["entries"].insert(0, self._entry(name, before, now, f"{name} changed outside Vellum", "outside"))
                known[name] = now
                changed = True
        for name in [n for n, text in known.items() if not text]:
            known.pop(name)
        return changed

    def _change(self, name: str, text: str, summary: str, author: str) -> dict[str, Any]:
        self._path(name)  # validates
        key = INDEX if name == INDEX else "memory/" + name.removeprefix("memory/")
        with self._lock:
            journal = self._journal()
            self._sync(journal)
            before = journal["known"].get(key, "")
            if before == text:
                return self.view()
            self._put(key, text)
            journal["entries"].insert(0, self._entry(key, before, text, summary, author))
            if text:
                journal["known"][key] = text
            else:
                journal["known"].pop(key, None)
            self._save_journal(journal)
        return self.view()

    # ---------- what the panel and the API use ----------
    def view(self) -> dict[str, Any]:
        with self._lock:
            journal = self._journal()
            if self._sync(journal):
                self._save_journal(journal)
        files = journal["known"]
        topics = []
        for name in sorted(n for n in files if n != INDEX):
            path = self._path(name)
            try:
                at = int(path.stat().st_mtime * 1000)
            except OSError:
                at = 0
            topics.append({"name": name.removeprefix("memory/"), "text": files[name], "at": at})
        return {"botId": self.bot_id, "folder": str(self.home), "index": files.get(INDEX, ""), "topics": topics,
                "journal": journal["entries"][:50], "limits": {"lines": MAX_LINES, "bytes": MAX_BYTES}}

    def write(self, name: str, text: str, *, summary: str = "", author: str = "you") -> dict[str, Any]:
        if not isinstance(text, str) or len(text.encode("utf-8")) > 400_000:
            raise MemoryError_("TOO_LARGE", "That note is too large.")
        label = name.removeprefix("memory/")
        return self._change(name, text, summary or f"You edited {label}", author)

    def delete(self, name: str, *, author: str = "you") -> dict[str, Any]:
        if name == INDEX:
            raise MemoryError_("BAD_NAME", "MEMORY.md can be emptied but not deleted.")
        return self._change(name, "", f"You deleted {name.removeprefix('memory/')}", author)

    def revert(self, entry_id: str) -> dict[str, Any]:
        journal = self._journal()
        entry = next((e for e in journal["entries"] if e.get("id") == entry_id), None)
        if not entry:
            raise MemoryError_("NOT_FOUND", "That change is no longer in the journal.", 404)
        return self._change(entry["path"], entry["before"], f"Undid: {entry['summary']}", "you")

    # ---------- what the bot itself does (OpenMausBot's memory_update / memory_log) ----------
    def update(self, action: str, text: str = "", old_text: str = "") -> str:
        index = self._read(self.home / INDEX)
        today = datetime.now().strftime("%Y-%m-%d")
        text, old_text = str(text or "").strip(), str(old_text or "").strip()
        if action == "append":
            if not text:
                raise MemoryError_("BAD_VALUE", "append needs text: the fact itself.")
            new = (index.rstrip("\n") + "\n" if index.strip() else "") + f"- {text} ({today})\n"
            summary = "Noted: " + text[:80]
        elif action in {"replace", "supersede", "remove"}:
            if not old_text or index.count(old_text) != 1:
                raise MemoryError_("NOT_FOUND", "old_text must match exactly one passage of MEMORY.md. Read it again and retry.")
            if action == "remove":
                new, summary = index.replace(old_text, "", 1), "Removed: " + old_text[:80]
            elif not text:
                raise MemoryError_("BAD_VALUE", f"{action} needs the new text.")
            elif action == "replace":
                new, summary = index.replace(old_text, text, 1), "Changed: " + text[:80]
            else:
                new = index.replace(old_text, f"~~{old_text}~~", 1).rstrip("\n") + f"\n- {text} ({today})\n"
                summary = "Superseded: " + text[:80]
        else:
            raise MemoryError_("BAD_VALUE", "action is append, replace, supersede or remove.")
        self._change(INDEX, new, summary, "bot")
        return "Saved to MEMORY.md."

    def log(self, text: str) -> str:
        text = str(text or "").strip().replace("\n", " ")
        if not text:
            raise MemoryError_("BAD_VALUE", "log needs one line of text.")
        now = datetime.now()
        path = self.topics_dir / "log" / f"{now:%Y-%m-%d}.md"
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as handle:
            handle.write(f"- {now:%H:%M} {text}\n")
        return "Logged."

    def prompt_text(self, *, include_topics: bool) -> str:
        """MEMORY.md as it loads (first 200 lines / 24 KB), and the topic files."""
        view = self.view()
        index = "\n".join(view["index"].split("\n")[:MAX_LINES]).encode("utf-8")[:MAX_BYTES].decode("utf-8", "ignore")
        parts = ["### MEMORY.md\n" + (index.strip() or "(empty)")]
        if view["topics"]:
            if include_topics:
                budget = TOPIC_LOAD_BYTES
                for topic in view["topics"]:
                    body = topic["text"].strip()[:budget]
                    budget -= len(body)
                    parts.append(f"### memory/{topic['name']}\n{body}" if body else f"### memory/{topic['name']}")
                    if budget <= 0:
                        break
            else:
                parts.append("Topic files in memory/: " + ", ".join(t["name"] for t in view["topics"]))
        return "\n\n".join(parts)


def bot_memory(bot_id: str) -> BotMemory:
    return BotMemory(bot_id)
