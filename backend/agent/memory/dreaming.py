"""Dreaming with the memory model: what a night's tidy-up needs a model for.

The rule-based part of dreaming (noise, promoting pending memories, the global summary) stays in
``MemoryOrchestrator.run_dreaming``. This pass comes after it, one step at a time, and stops when the
user comes back or the model is away; the next night carries on:

1. Label: memories with no project or sensitivity yet (agent.memory.labels).
2. Consolidate: within each scope, duplicates fold into the clearest one, and a memory that a newer
   one makes untrue is archived. Archived, never deleted.
3. Lessons: conversations where a reply failed or the user went back and forth are read, and a
   standing rule is saved when one would have avoided the problem.
4. Journal: a few sentences in Vellum's voice on what changed. The Growth tab shows them, and the
   latest night can be undone (archived memories come back, its lessons are archived).
"""
from __future__ import annotations

import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from agent.memory import labels
from agent.memory.learner import ModelUnavailable, memory_scope, memory_sensitivity

logger = logging.getLogger(__name__)

CONSOLIDATED_EVENT = "dream_consolidated"
LESSON_EVENT = "dream_lesson"
CHUNK = 30
LESSON_THREADS = 8
LESSON_WINDOW_DAYS = 7
EXCERPT_CHARS = 5000
MIN_SHARED = 0.2  # duplicates that share almost no wording are never merged

CONSOLIDATE_SYSTEM = """You tidy a personal assistant's saved memories about one user. Answer with JSON only:
{"duplicates": [{"keep": 3, "drop": [5, 9]}], "outdated": [{"old": 2, "new": 7}]}
- duplicates: memories that say the same thing in other words. Keep the clearest, most complete one and drop the rest. Memories that are only related, or where the dropped one adds a detail the kept one lacks, are not duplicates.
- outdated: an older memory that a newer one makes untrue (the user changed their mind, moved, finished it). Use the dates. Two different preferences are not a conflict.
- The numbers are the ones in square brackets. When nothing applies, answer {"duplicates": [], "outdated": []}. When unsure, leave it out."""

VERIFY_SYSTEM = """You double-check one proposed change to a personal assistant's saved memories about a user. Answer with JSON only: {"ok": true} or {"ok": false}. When unsure, answer {"ok": false}: keeping a memory is always safe."""

LESSON_SYSTEM = """You help a personal assistant, Vellum, learn from its own mistakes. Below is part of a conversation in which a reply failed or the user went back and forth with it. Answer with JSON only:
{"lessons": [{"rule": "Check the game's time zone before saying when it starts.", "about": "work", "private": false}]}
- A lesson is one standing rule, in the imperative, that would have avoided the problem next time. It must hold beyond this one request.
- No lesson when the failure was a network error, a missing sign-in, a model or service being down, or anything Vellum could not have done better; none for details of this one task; none when the user simply asked follow-up questions. Most conversations have none: then answer {"lessons": []}.
- At most 2 lessons. "about" is "project" when the rule is about this project's code or repository, else "work". "private" is true when the rule reveals something personal about the user.
- Rules Vellum already follows are listed; do not repeat them."""

JOURNAL_SYSTEM = """You are Vellum, a personal assistant, writing a short private journal entry after tidying your memory of the user overnight. Answer with JSON only: {"entry": "..."}
Two to four plain sentences in the first person, warm and specific: what you learned or changed, and how it will help the user. No lists, no headings, no numbers of memories."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _json_object(text: str) -> dict[str, Any]:
    match = re.search(r"\{.*\}", text or "", re.DOTALL)
    if not match:
        raise ValueError("no JSON object in the answer")
    data = json.loads(match.group(0))
    if not isinstance(data, dict):
        raise ValueError("the answer must be a JSON object")
    return data


def _ask_json(ask: Callable[[str, str], str], system: str, prompt: str,
              parse: Callable[[dict[str, Any]], Any]) -> Any:
    """Ask once; if the answer does not parse, show the model why and ask again."""
    answer = ask(system, prompt)
    try:
        return parse(_json_object(answer))
    except (ValueError, json.JSONDecodeError, TypeError) as first:
        retry = ask(system, f"{prompt}\n\nYour previous answer was rejected ({first}). Answer again with the JSON object only.")
        return parse(_json_object(retry))


# ---- the journal table ------------------------------------------------------------------

def _ensure_tables(store: Any) -> None:
    with store._connect() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS dream_journal (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                entry TEXT NOT NULL DEFAULT '',
                counts TEXT NOT NULL DEFAULT '{}',
                archived_ids TEXT NOT NULL DEFAULT '[]',
                lesson_ids TEXT NOT NULL DEFAULT '[]',
                undone INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS dream_lessons_seen (
                thread_id TEXT PRIMARY KEY,
                messages_seen INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            )
            """
        )


def journal(store: Any, *, limit: int = 7) -> list[dict[str, Any]]:
    """The latest dream entries, newest first. Only the newest one that is not undone can be undone."""
    if store is None:
        return []
    _ensure_tables(store)
    with store._connect() as conn:
        rows = conn.execute("SELECT * FROM dream_journal ORDER BY id DESC LIMIT ?", (int(limit),)).fetchall()
    entries = []
    for index, row in enumerate(rows):
        archived, lessons = json.loads(row["archived_ids"]), json.loads(row["lesson_ids"])
        entries.append({"id": row["id"], "created_at": row["created_at"], "entry": row["entry"],
                        "counts": json.loads(row["counts"]), "undone": bool(row["undone"]),
                        "can_undo": index == 0 and not row["undone"] and bool(archived or lessons)})
    return entries


def undo_last_dream(store: Any) -> dict[str, Any]:
    """Bring back what the latest dream archived, and archive the lessons it added."""
    _ensure_tables(store)
    with store._connect() as conn:
        row = conn.execute("SELECT * FROM dream_journal ORDER BY id DESC LIMIT 1").fetchone()
    if row is None or row["undone"]:
        return {"restored": 0, "lessons_archived": 0}
    restored = lessons = 0
    for memory_id in json.loads(row["archived_ids"]):
        try:
            if store.get_memory(memory_id)["status"] == "archived":
                store.restore(memory_id)
                restored += 1
        except KeyError:
            continue
    for memory_id in json.loads(row["lesson_ids"]):
        try:
            if store.get_memory(memory_id)["status"] == "saved":
                store.archive(memory_id)
                store.audit("dream_undone", memory_id, "Lesson taken back with the dream that added it")
                lessons += 1
        except KeyError:
            continue
    with store._connect() as conn:
        conn.execute("UPDATE dream_journal SET undone = 1 WHERE id = ?", (row["id"],))
    return {"restored": restored, "lessons_archived": lessons}


# ---- consolidate ------------------------------------------------------------------------

def parse_consolidation(data: dict[str, Any], ids: list[int]) -> dict[str, list[tuple[int, Any]]]:
    """Duplicates as (keep, [drop, ...]) and outdated as (old, new), in memory ids; numbers not shown are dropped."""
    def memory(n: Any) -> int | None:
        try:
            n = int(n)
        except (TypeError, ValueError):
            return None
        return ids[n - 1] if 1 <= n <= len(ids) else None

    duplicates, outdated = [], []
    for row in data.get("duplicates") or []:
        if not isinstance(row, dict):
            continue
        keep = memory(row.get("keep"))
        drops = row.get("drop")
        drops = drops if isinstance(drops, list) else [drops]
        drop = [d for d in dict.fromkeys(memory(n) for n in drops) if d is not None and d != keep]
        if keep is not None and drop:
            duplicates.append((keep, drop))
    for row in data.get("outdated") or []:
        if not isinstance(row, dict):
            continue
        old, new = memory(row.get("old")), memory(row.get("new"))
        if old is not None and new is not None and old != new:
            outdated.append((old, new))
    if not isinstance(data.get("duplicates", []), list) or not isinstance(data.get("outdated", []), list):
        raise ValueError('"duplicates" and "outdated" must be lists')
    return {"duplicates": duplicates, "outdated": outdated}


def _groups(saved: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    by_scope: dict[str, list[dict[str, Any]]] = {}
    for item in saved:
        by_scope.setdefault(str(item.get("scope") or "global"), []).append(item)
    groups = []
    for items in by_scope.values():
        items.sort(key=lambda m: (str(m.get("topic") or ""), int(m["id"])))
        groups.extend(items[i:i + CHUNK] for i in range(0, len(items), CHUNK))
    return [group for group in groups if len(group) > 1]


def _older(left: dict[str, Any], right: dict[str, Any]) -> bool:
    return (str(left.get("created_at") or ""), int(left["id"])) < (str(right.get("created_at") or ""), int(right["id"]))


def consolidate(store: Any, ask: Callable[[str, str], str], *, deadline: float,
                should_pause: Callable[[], bool] | None = None) -> dict[str, Any]:
    from agent.memory.orchestrator import _durable_memories

    result: dict[str, Any] = {"merged": 0, "outdated": 0, "rejected": 0, "archived_ids": [], "examples": [], "paused": ""}
    gone: set[int] = set()
    for group in _groups(_durable_memories(store.list_saved())):
        if time.monotonic() > deadline:
            result["paused"] = "out of time"
            break
        if should_pause and should_pause():
            result["paused"] = "the user is active"
            break
        group = [m for m in group if int(m["id"]) not in gone]
        if len(group) < 2:
            continue
        ids = [int(m["id"]) for m in group]
        by_id = {int(m["id"]): m for m in group}
        listing = "\n".join(f"[{n}] ({m.get('kind')}, {str(m.get('created_at') or '')[:10]}) {m.get('text')}"
                            for n, m in enumerate(group, 1))
        try:
            found = _ask_json(ask, CONSOLIDATE_SYSTEM, f"Memories:\n{listing}", lambda d: parse_consolidation(d, ids))
        except ModelUnavailable as exc:  # keep what was done; the next night carries on
            result["paused"], result["model_away"] = str(exc) or "the model is unavailable", True
            break
        except Exception as exc:  # noqa: BLE001 - one bad group never stops the night
            logger.warning("[MEMORY] dream consolidation skipped a group: %s", exc)
            continue
        try:
            _apply_group(store, ask, found, by_id, gone, result)
        except ModelUnavailable as exc:  # keep what was done; the next night carries on
            result["paused"], result["model_away"] = str(exc) or "the model is unavailable", True
            break
    return result


def _shared(left: str, right: str) -> float:
    """How much of the shorter memory's wording the other one shares."""
    from agent.memory.learner import _words

    a, b = _words(left), _words(right)
    return len(a & b) / max(1, min(len(a), len(b)))


def confirmed(ask: Callable[[str, str], str], change: str, item: dict[str, Any], other: dict[str, Any]) -> bool:
    """A second look at one proposed change, on its own; small models merge related memories too eagerly."""
    a, b = item.get("text"), other.get("text")
    if change == "duplicate":
        prompt = (f"Proposed: memory A repeats memory B, so A is archived and only B is kept.\nA: {a}\nB: {b}\n"
                  "ok is true only if B already says everything A says: the same fact, with no detail of A lost.")
    else:
        prompt = (f"Proposed: memory A (from {str(item.get('created_at') or '')[:10]}) is no longer true because of the "
                  f"newer memory B (from {str(other.get('created_at') or '')[:10]}), so A is archived.\nA: {a}\nB: {b}\n"
                  "ok is true only if B clearly replaces A, so both cannot be true now.")
    try:
        return _ask_json(ask, VERIFY_SYSTEM, prompt, lambda data: data.get("ok") is True)
    except ModelUnavailable:
        raise
    except Exception:  # noqa: BLE001 - when in doubt, keep the memory
        return False


def _apply_group(store: Any, ask: Callable[[str, str], str], found: dict[str, list[tuple[int, Any]]],
                 by_id: dict[int, dict[str, Any]], gone: set[int], result: dict[str, Any]) -> None:
    for keep, drops in found["duplicates"]:
        if keep in gone:
            continue
        for drop in drops:
            item, kept = by_id[drop], by_id[keep]
            if drop in gone or item.get("pinned") or _shared(item.get("text") or "", kept.get("text") or "") < MIN_SHARED:
                continue
            if not confirmed(ask, "duplicate", item, kept):
                result["rejected"] += 1
                continue
            store.archive(drop)
            store.audit(CONSOLIDATED_EVENT, drop, f"Same as memory {keep}: {kept.get('text')}")
            gone.add(drop)
            result["merged"] += 1
            result["archived_ids"].append(drop)
            if len(result["examples"]) < 4:
                result["examples"].append(f"Folded \"{item.get('text')}\" into \"{kept.get('text')}\"")
    for old, new in found["outdated"]:
        item, newer = by_id[old], by_id[new]
        if old in gone or new in gone or item.get("pinned") or not _older(item, newer):
            continue
        if item.get("origin") == "stated" and newer.get("origin") != "stated":
            continue  # a guess never overrules what the user said
        if not confirmed(ask, "outdated", item, newer):
            result["rejected"] += 1
            continue
        store.archive(old)
        store.audit(CONSOLIDATED_EVENT, old, f"No longer true; replaced by memory {new}: {newer.get('text')}")
        gone.add(old)
        result["outdated"] += 1
        result["archived_ids"].append(old)
        if len(result["examples"]) < 4:
            result["examples"].append(f"\"{item.get('text')}\" is no longer true: \"{newer.get('text')}\"")


# ---- lessons ----------------------------------------------------------------------------

def parse_lessons(data: dict[str, Any]) -> list[dict[str, Any]]:
    rows = data.get("lessons")
    if not isinstance(rows, list):
        raise ValueError('the answer needs a "lessons" list')
    lessons = []
    for row in rows[:2]:
        if isinstance(row, str):
            row = {"rule": row}
        if not isinstance(row, dict):
            continue
        rule = " ".join(str(row.get("rule") or "").split())
        if len(rule) < 12 or len(rule) > 300:
            continue
        about = "project" if row.get("about") == "project" else "work"
        lessons.append({"rule": rule, "about": about, "private": row.get("private") is True})
    return lessons


def _seen(store: Any) -> dict[str, int]:
    with store._connect() as conn:
        return {row["thread_id"]: int(row["messages_seen"])
                for row in conn.execute("SELECT * FROM dream_lessons_seen").fetchall()}


def _mark_seen(store: Any, thread_id: str, count: int) -> None:
    with store._connect() as conn:
        conn.execute(
            "INSERT INTO dream_lessons_seen (thread_id, messages_seen, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(thread_id) DO UPDATE SET messages_seen = excluded.messages_seen, updated_at = excluded.updated_at",
            (thread_id, count, _now()))


def lesson_candidates(conversations: list[dict[str, Any]], seen: dict[str, int], *,
                      now: datetime | None = None) -> list[dict[str, Any]]:
    """Recent conversations with a failed reply or a back-and-forth, not read since they last changed. Newest first."""
    since = ((now or datetime.now(timezone.utc)) - timedelta(days=LESSON_WINDOW_DAYS)).isoformat()
    picked = []
    for conversation in conversations:
        thread_id = str(conversation.get("thread_id") or conversation.get("id") or "")
        messages = [m for m in conversation.get("messages") or [] if m.get("role") in ("user", "assistant")]
        if not thread_id or conversation.get("temporary") or str(conversation.get("updated_at") or "") < since:
            continue
        if seen.get(thread_id, 0) >= len(messages):
            continue
        failed = any(m.get("role") == "assistant" and m.get("error") for m in messages)
        users = sum(1 for m in messages if m.get("role") == "user")
        if failed or users >= 2:
            picked.append({"thread_id": thread_id, "title": conversation.get("title") or "", "messages": messages,
                           "updated_at": str(conversation.get("updated_at") or "")})
    picked.sort(key=lambda c: c["updated_at"], reverse=True)
    return picked


def excerpt(messages: list[dict[str, Any]]) -> str:
    """The end of a conversation as plain lines, failures marked, within EXCERPT_CHARS."""
    from agent.memory.quality import user_words

    lines: list[str] = []
    for message in messages[-12:]:
        if message.get("role") == "user":
            text = user_words(str(message.get("text") or "")).strip()
            line = f"User: {text[:700]}"
        else:
            text = " ".join(str(message.get("text") or "").split())
            line = f"Vellum: {text[:700]}"
            error = message.get("error")
            if error:
                line += f"\n  (this reply failed: {str(error if isinstance(error, str) else json.dumps(error))[:300]})"
            tools = [str(t.get("name") if isinstance(t, dict) else t) for t in message.get("tools") or []][:6]
            if tools:
                line += f"\n  (tools used: {', '.join(tools)})"
        lines.append(line)
    text = "\n".join(lines)
    return text[-EXCERPT_CHARS:]


def learn_lessons(store: Any, ask: Callable[[str, str], str], conversations: list[dict[str, Any]], *,
                  deadline: float, should_pause: Callable[[], bool] | None = None,
                  project_of: Callable[[str], str] | None = None) -> dict[str, Any]:
    from agent.memory.learner import _norm

    result: dict[str, Any] = {"lessons": 0, "lesson_ids": [], "examples": [], "read": 0, "paused": ""}
    _ensure_tables(store)
    known = [m for m in store.list_saved() if m.get("kind") == "correction"]
    known_texts = {_norm(m.get("text") or "") for m in known}
    rules = "\n".join(f"- {m.get('text')}" for m in known[-30:]) or "(none yet)"
    for conversation in lesson_candidates(conversations, _seen(store))[:LESSON_THREADS]:
        if time.monotonic() > deadline:
            result["paused"] = "out of time"
            break
        if should_pause and should_pause():
            result["paused"] = "the user is active"
            break
        thread_id = conversation["thread_id"]
        project = (project_of or (lambda _t: ""))(thread_id)
        where = f" in the project \"{project}\"" if project else ""
        prompt = (f"Rules Vellum already follows:\n{rules}\n\nConversation \"{conversation['title']}\"{where}:\n"
                  f"{excerpt(conversation['messages'])}")
        try:
            found = _ask_json(ask, LESSON_SYSTEM, prompt, parse_lessons)
        except ModelUnavailable as exc:  # keep what was done; the next night carries on
            result["paused"], result["model_away"] = str(exc) or "the model is unavailable", True
            break
        except Exception as exc:  # noqa: BLE001 - one unreadable conversation never stops the night
            logger.warning("[MEMORY] dream lessons skipped %s: %s", thread_id, exc)
            found = []
        result["read"] += 1
        for lesson in found:
            key = _norm(lesson["rule"])
            if key in known_texts:
                continue
            memory_id = store.save_memory(kind="correction", text=lesson["rule"], source_thread_id=thread_id,
                                          confidence=0.8, scope=memory_scope({**lesson, "kind": "correction"}, project),
                                          origin="inferred",
                                          sensitivity=memory_sensitivity(lesson))
            store.audit(LESSON_EVENT, memory_id, f"Learned from \"{conversation['title']}\"")
            known_texts.add(key)
            result["lessons"] += 1
            result["lesson_ids"].append(memory_id)
            result["examples"].append(lesson["rule"])
        _mark_seen(store, thread_id, len(conversation["messages"]))
    return result


# ---- the night --------------------------------------------------------------------------

def _entry(ask: Callable[[str, str], str], changes: list[str]) -> str:
    def parse(data: dict[str, Any]) -> str:
        text = " ".join(str(data.get("entry") or "").split())
        if len(text) < 20:
            raise ValueError('the answer needs an "entry" of a few sentences')
        return text[:1200]

    return _ask_json(ask, JOURNAL_SYSTEM, "What changed tonight:\n" + "\n".join(f"- {c}" for c in changes), parse)


def dream(store: Any, ask: Callable[[str, str], str], *, conversations: Callable[[], list[dict[str, Any]]] = list,
          budget_seconds: float = 1800.0, should_pause: Callable[[], bool] | None = None,
          project_of: Callable[[str], str] | None = None, new_memories: list[dict[str, Any]] | None = None,
          skill_news: Callable[[str], list[str]] | None = None) -> dict[str, Any]:
    """One night's model pass. Stops early, keeping what it did, when time runs out, the user comes back,
    or the model is away (result["paused"] says which); the next night carries on."""
    _ensure_tables(store)
    deadline = time.monotonic() + budget_seconds
    result: dict[str, Any] = {"labels": {}, "consolidated": {}, "lessons": {}, "entry": "", "paused": ""}
    result["labels"] = labels.label_unlabeled(store, ask, budget_seconds=max(0.0, (deadline - time.monotonic()) / 3),
                                              should_pause=should_pause)
    result["paused"] = result["labels"].get("paused", "")
    if not result["paused"]:
        result["consolidated"] = consolidate(store, ask, deadline=deadline - budget_seconds / 4,
                                             should_pause=should_pause)
        result["paused"] = result["consolidated"]["paused"]
    if result["paused"] in ("", "out of time"):
        result["lessons"] = learn_lessons(store, ask, conversations(), deadline=deadline - 60,
                                          should_pause=should_pause, project_of=project_of)
        result["paused"] = result["lessons"]["paused"] or result["paused"]
    model_away = any(part.get("model_away") for part in (result["labels"], result["consolidated"], result["lessons"]))

    consolidated, lessons, labeled = result["consolidated"], result["lessons"], result["labels"]
    changes = [f"New memory: {m.get('text')}" for m in (new_memories or [])[:8]]
    changes += [f"Lesson for myself: {text}" for text in lessons.get("examples", [])]
    changes += consolidated.get("examples", [])
    news: list[str] = []
    if skill_news is not None:
        try:
            news = list(skill_news(last_dream_at(store)))[:6]
        except Exception as exc:  # noqa: BLE001 - the journal can be written without them
            logger.warning("[MEMORY] learned-skill news failed: %s", exc)
    changes += news
    if labeled.get("archived"):
        changes.append(f"Set aside {labeled['archived']} one-off requests that are not lasting memories.")
    if labeled.get("labeled"):
        changes.append("Sorted memories into personal ones and ones that belong to a project.")
    if changes and not model_away:
        try:
            result["entry"] = _entry(ask, changes)
        except ModelUnavailable as exc:
            result["paused"] = result["paused"] or str(exc)
        except Exception as exc:  # noqa: BLE001 - the night's work stands without its journal entry
            logger.warning("[MEMORY] dream journal entry failed: %s", exc)
    counts = {"new": len(new_memories or []), "labeled": labeled.get("labeled", 0),
              "set_aside": labeled.get("archived", 0), "merged": consolidated.get("merged", 0),
              "outdated": consolidated.get("outdated", 0), "lessons": lessons.get("lessons", 0), "skills": len(news)}
    result["counts"] = counts
    archived = [*consolidated.get("archived_ids", [])]
    if any(counts.values()) or result["entry"]:
        with store._connect() as conn:
            conn.execute(
                "INSERT INTO dream_journal (created_at, entry, counts, archived_ids, lesson_ids) VALUES (?, ?, ?, ?, ?)",
                (_now(), result["entry"], json.dumps(counts), json.dumps(archived), json.dumps(lessons.get("lesson_ids", []))))
    return result


def last_dream_at(store: Any) -> str:
    """When the latest dream was written, or a day ago before the first one."""
    _ensure_tables(store)
    with store._connect() as conn:
        row = conn.execute("SELECT MAX(created_at) FROM dream_journal").fetchone()
    found = row[0] if row else None
    return found or (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()


def default_dream(store: Any, *, budget_seconds: float = 1800.0,
                  new_memories: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """The nightly pass with Vellum's memory model, its conversations, and its activity signal."""
    from pathlib import Path

    from agent.config import REPO_ROOT
    from agent.conversations.lifecycle import ConversationLifecycle
    from agent.foreground import user_is_active
    from agent.memory.learner import ask_model
    from agent.memory.projects import project_of_thread

    lifecycle = ConversationLifecycle(path=Path(REPO_ROOT) / "data" / "ui" / "conversations.json")
    from agent.handoffs import news as skill_news

    return dream(store, ask_model, conversations=lifecycle.list, budget_seconds=budget_seconds,
                 should_pause=user_is_active, project_of=project_of_thread, new_memories=new_memories,
                 skill_news=skill_news)
