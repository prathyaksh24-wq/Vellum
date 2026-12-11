"""Learning signals: every moment the user showed Vellum it got something wrong (or right).

Sponge learning starts here. A signal is a fact about one turn, recorded where it happens, before anything
decides what it means:

- ``thumbs_up`` / ``thumbs_down``: the user rated an answer; a thumbs-down can carry what was wrong.
- ``regenerated``: the user asked for the answer again (the replaced answer is kept as the detail).
- ``edited``: the user changed a request they had sent (before and after).
- ``steered``: the user sent a message while a reply was still running (often a correction).
- ``skill_failed``: the user said a learned skill didn't work.
- ``handed_off``: the local model couldn't do a task and handed it to another model.
- ``gave_up``: every model it could hand the task to stopped.

Lessons are drawn from them soon after, once the user is idle (agent.memory.quick_lessons reads the
unread ones and notes what came of each in ``outcome``). Rating the same answer again replaces
the earlier rating; clearing it removes it. Nothing here calls a model or the network.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from agent.memory.sessions import SESSIONS_DB

KINDS = ("thumbs_up", "thumbs_down", "regenerated", "edited", "steered", "skill_failed", "handed_off", "gave_up")
# The ones that say a reply wasn't right; a lesson may be drawn from them. The others are kept as a record.
CORRECTIONS = ("thumbs_down", "regenerated", "edited", "steered", "skill_failed", "gave_up")
VOTES = ("thumbs_up", "thumbs_down")
NOTE_CHARS = 1000
DETAIL_CHARS = 4000

DB_PATH: Path = SESSIONS_DB
_LOCK = threading.RLock()


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("""
        CREATE TABLE IF NOT EXISTS learning_signals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL,
            thread_id TEXT NOT NULL DEFAULT '',
            message_id TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            detail TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL,
            read_at TEXT,
            outcome TEXT NOT NULL DEFAULT ''
        )""")
    if "outcome" not in {row[1] for row in connection.execute("PRAGMA table_info(learning_signals)")}:
        connection.execute("ALTER TABLE learning_signals ADD COLUMN outcome TEXT NOT NULL DEFAULT ''")
    connection.execute("CREATE INDEX IF NOT EXISTS learning_signals_unread ON learning_signals(read_at, created_at)")
    connection.execute("CREATE INDEX IF NOT EXISTS learning_signals_thread ON learning_signals(thread_id)")
    return connection


def _clip(value: Any, limit: int) -> Any:
    if isinstance(value, str):
        return value[:limit]
    if isinstance(value, dict):
        return {str(key): _clip(item, limit) for key, item in value.items()}
    if isinstance(value, list):
        return [_clip(item, limit) for item in value[:20]]
    return value


def record(kind: str, *, thread_id: str = "", message_id: str = "", note: str = "",
           detail: dict[str, Any] | None = None) -> int:
    """Save one signal. A rating replaces the earlier rating of the same answer. Returns its id."""
    if kind not in KINDS:
        raise ValueError(f"Unknown learning signal: {kind}")
    row = (kind, str(thread_id or ""), str(message_id or ""), " ".join(str(note or "").split())[:NOTE_CHARS],
           json.dumps(_clip(detail or {}, DETAIL_CHARS), ensure_ascii=False), datetime.now(UTC).isoformat())
    with _LOCK, _connect() as connection:
        if kind in VOTES and message_id:
            connection.execute("DELETE FROM learning_signals WHERE kind IN (?, ?) AND thread_id = ? AND message_id = ?",
                               (*VOTES, row[1], row[2]))
        cursor = connection.execute(
            "INSERT INTO learning_signals (kind, thread_id, message_id, note, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            row)
        return int(cursor.lastrowid)


def clear_vote(thread_id: str, message_id: str) -> int:
    """The user took their rating back."""
    with _LOCK, _connect() as connection:
        return connection.execute("DELETE FROM learning_signals WHERE kind IN (?, ?) AND thread_id = ? AND message_id = ?",
                                  (*VOTES, str(thread_id or ""), str(message_id or ""))).rowcount


def record_quietly(kind: str, **fields: Any) -> int:
    """For callers in the middle of something else: a signal that can't be saved never breaks the turn."""
    try:
        return record(kind, **fields)
    except Exception:  # noqa: BLE001 - learning is a side effect
        import logging

        logging.getLogger(__name__).warning("Could not save the %s learning signal", kind, exc_info=True)
        return 0


def _rows(query: str, args: tuple[Any, ...]) -> list[dict[str, Any]]:
    with _LOCK, _connect() as connection:
        rows = connection.execute(query, args).fetchall()
    return [{**dict(row), "detail": json.loads(row["detail"] or "{}")} for row in rows]


def unread(limit: int = 200) -> list[dict[str, Any]]:
    """Signals no lesson pass has read yet, oldest first."""
    return _rows("SELECT * FROM learning_signals WHERE read_at IS NULL ORDER BY created_at LIMIT ?", (int(limit),))


def for_thread(thread_id: str) -> list[dict[str, Any]]:
    return _rows("SELECT * FROM learning_signals WHERE thread_id = ? ORDER BY created_at", (str(thread_id or ""),))


def recent(limit: int = 50) -> list[dict[str, Any]]:
    return _rows("SELECT * FROM learning_signals ORDER BY created_at DESC LIMIT ?", (int(limit),))


def has_unread(kinds: tuple[str, ...] = CORRECTIONS) -> bool:
    marks = ",".join("?" for _ in kinds)
    with _LOCK, _connect() as connection:
        return connection.execute(f"SELECT 1 FROM learning_signals WHERE read_at IS NULL AND kind IN ({marks}) LIMIT 1",
                                  kinds).fetchone() is not None


def mark_read(ids: list[int], outcome: str = "") -> None:
    """A lesson pass read these. ``outcome`` says what came of them (the lessons learned, or why none)."""
    if not ids:
        return
    now = datetime.now(UTC).isoformat()
    with _LOCK, _connect() as connection:
        connection.executemany("UPDATE learning_signals SET read_at = ?, outcome = ? WHERE id = ?",
                               [(now, str(outcome or "")[:NOTE_CHARS], int(i)) for i in ids])


def counts() -> dict[str, int]:
    """How many of each kind were recorded, for the Growth tab and checks."""
    with _LOCK, _connect() as connection:
        return {row[0]: int(row[1]) for row in connection.execute("SELECT kind, COUNT(*) FROM learning_signals GROUP BY kind")}
