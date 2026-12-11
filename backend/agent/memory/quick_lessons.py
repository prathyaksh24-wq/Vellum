"""Quick lessons: learn from the user's feedback soon after it happens, not only at night.

Sponge learning, phase 2 (Songe's "quick dream"). The user's corrections are saved as learning signals
(agent.memory.signals): Not right with what was wrong, an answer asked for again, an edited request, a
message sent while Vellum was still answering, a learned skill that didn't work, a task no model could
finish. Once the user has been quiet for a while, each chat with new signals is read with what the user did
about it, and the memory model writes at most two standing rules. They are saved as lessons (``correction``
memories, which ride along with every message), written in the Growth journal (and can be undone there), and
each signal notes what came of it.

Signals that say nothing was wrong (Good, hand-offs) are only marked read.
"""
from __future__ import annotations

import logging
import time
from typing import Any, Callable

from agent.memory import signals
from agent.memory.dreaming import LESSON_EVENT, _ask_json, _ensure_tables, _mark_seen, _now, excerpt, parse_lessons
from agent.memory.learner import ModelUnavailable, _norm, memory_scope, memory_sensitivity

logger = logging.getLogger(__name__)

THREADS_PER_PASS = 6
QUOTE_CHARS = 600

FEEDBACK_LESSON_SYSTEM = """You help a personal assistant, Vellum, learn from the user's feedback. Below is the end of a conversation and what the user did about Vellum's reply: marked it not right, asked for it again, changed their request, added something while Vellum was still answering, or said a skill didn't work. Answer with JSON only:
{"lessons": [{"rule": "When a connector fails, try web search before giving up.", "about": "work", "private": false}]}
- A lesson is one standing rule, in the imperative, that would have made the reply right. It must hold beyond this one request.
- The user's own words about what was wrong matter most: when they say what Vellum should have done, make that the rule.
- A service being down or a missing sign-in is not itself a lesson, but how Vellum should have handled it can be (for example: try another way before giving up, or say plainly what is missing).
- No lesson for details of this one task, or when the user only fixed a typo, rephrased, or asked something new. Then answer {"lessons": []}.
- At most 2 lessons. "about" is "project" when the rule is about this project's code or repository, else "work". "private" is true when the rule reveals something personal about the user.
- Rules Vellum already follows are listed; do not repeat them."""


def _quote(text: Any) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= QUOTE_CHARS else text[:QUOTE_CHARS] + "…"


def describe(signal: dict[str, Any]) -> str:
    """One line saying what the user did, in plain words."""
    kind, detail, note = signal["kind"], signal.get("detail") or {}, signal.get("note") or ""
    if kind == "thumbs_down":
        line = f'The user marked Vellum\'s answer "Not right"'
        if detail.get("answer"):
            line += f' (the answer: "{_quote(detail["answer"])}")'
        return line + (f'. What was wrong, in their words: "{_quote(note)}"' if note else ".")
    if kind == "regenerated":
        return f'The user asked for the answer again instead of keeping: "{_quote(detail.get("answer"))}"'
    if kind == "edited":
        return f'The user changed their request from "{_quote(detail.get("before"))}" to "{_quote(detail.get("after"))}".'
    if kind == "steered":
        return f'While Vellum was still answering, the user added: "{_quote(detail.get("message"))}"'
    if kind == "skill_failed":
        return f'The user said Vellum\'s learned skill "{detail.get("skill") or "?"}" didn\'t work.'
    if kind == "gave_up":
        reason = detail.get("reason")
        return "Vellum could not finish the task with any model" + (f" ({_quote(reason)})." if reason else ".")
    return ""


def _by_thread(rows: list[dict[str, Any]]) -> list[tuple[str, list[dict[str, Any]]]]:
    groups: dict[str, list[dict[str, Any]]] = {}
    for row in rows:
        groups.setdefault(row["thread_id"], []).append(row)
    return list(groups.items())


def _conversation_finder(conversations: list[dict[str, Any]]) -> Callable[[str], dict[str, Any] | None]:
    by_id: dict[str, dict[str, Any]] = {}
    for conversation in conversations:
        for key in (conversation.get("thread_id"), conversation.get("id")):
            if key:
                by_id.setdefault(str(key), conversation)
    return by_id.get


def learn_from_signals(store: Any, ask: Callable[[str, str], str], *,
                       conversations: Callable[[], list[dict[str, Any]]] = list,
                       should_pause: Callable[[], bool] | None = None,
                       project_of: Callable[[str], str] | None = None,
                       budget_seconds: float = 300.0) -> dict[str, Any]:
    """Read the unread signals and save the lessons in them. Stops, leaving the rest unread, when the user
    comes back, time runs out, or the model is away; the next pass carries on."""
    result: dict[str, Any] = {"lessons": 0, "lesson_ids": [], "examples": [], "read": 0, "paused": ""}
    unread = signals.unread(limit=500)
    if not unread:
        return result
    quiet = [row["id"] for row in unread if row["kind"] not in signals.CORRECTIONS]
    signals.mark_read(quiet, "nothing to learn: not a correction")
    corrections = [row for row in unread if row["kind"] in signals.CORRECTIONS]
    if not corrections:
        return result
    _ensure_tables(store)
    find = _conversation_finder(conversations())
    known = [m for m in store.list_saved() if m.get("kind") == "correction"]
    known_texts = {_norm(m.get("text") or "") for m in known}
    rules = "\n".join(f"- {m.get('text')}" for m in known[:30]) or "(none yet)"
    deadline = time.monotonic() + budget_seconds
    journal_lines: list[str] = []
    for thread_id, rows in _by_thread(corrections)[:THREADS_PER_PASS]:
        if time.monotonic() > deadline:
            result["paused"] = "out of time"
            break
        if should_pause and should_pause():
            result["paused"] = "the user is active"
            break
        ids = [row["id"] for row in rows]
        conversation = find(thread_id) or {}
        if conversation.get("temporary"):
            signals.mark_read(ids, "nothing to learn: a temporary chat")
            continue
        messages = [m for m in conversation.get("messages") or [] if m.get("role") in ("user", "assistant")]
        title = str(conversation.get("title") or "a chat")
        project = (project_of or (lambda _t: ""))(thread_id) if thread_id else ""
        where = f' in the project "{project}"' if project else ""
        what = "\n".join(f"- {line}" for line in (describe(row) for row in rows) if line)
        prompt = (f"Rules Vellum already follows:\n{rules}\n\n"
                  f"Conversation \"{title}\"{where}:\n{excerpt(messages) if messages else '(not saved)'}\n\n"
                  f"What the user did:\n{what}")
        try:
            found = _ask_json(ask, FEEDBACK_LESSON_SYSTEM, prompt, parse_lessons)
        except ModelUnavailable as exc:  # the signals stay unread; the next pass carries on
            result["paused"], result["model_away"] = str(exc) or "the model is unavailable", True
            break
        except Exception as exc:  # noqa: BLE001 - one unreadable chat never stops the rest
            logger.warning("[MEMORY] quick lesson skipped %s: %s", thread_id, exc)
            signals.mark_read(ids, f"skipped: {type(exc).__name__}")
            continue
        result["read"] += 1
        learned: list[str] = []
        for lesson in found:
            key = _norm(lesson["rule"])
            if not key or key in known_texts:
                continue
            memory_id = store.save_memory(kind="correction", text=lesson["rule"], source_thread_id=thread_id,
                                          confidence=0.85, scope=memory_scope({**lesson, "kind": "correction"}, project),
                                          origin="inferred", sensitivity=memory_sensitivity(lesson))
            store.audit(LESSON_EVENT, memory_id, f'Learned from your feedback on "{title}"')
            known_texts.add(key)
            learned.append(lesson["rule"])
            result["lesson_ids"].append(memory_id)
            journal_lines.append(f'From your feedback on "{title}", I\'ll remember: {lesson["rule"]}')
        result["lessons"] += len(learned)
        result["examples"] += learned
        signals.mark_read(ids, ("lesson: " + " | ".join(learned)) if learned else "no lasting lesson")
        if messages:
            _mark_seen(store, thread_id, len(messages))  # the nightly pass need not read it again
    if result["lesson_ids"]:
        import json

        with store._connect() as conn:
            conn.execute(
                "INSERT INTO dream_journal (created_at, entry, counts, archived_ids, lesson_ids) VALUES (?, ?, ?, ?, ?)",
                (_now(), " ".join(journal_lines)[:1200], json.dumps({"lessons": result["lessons"], "from_feedback": True}),
                 "[]", json.dumps(result["lesson_ids"])))
    return result


def default_learn(store: Any) -> dict[str, Any]:
    """The pass with Vellum's memory model, its conversations and its activity signal."""
    from pathlib import Path

    from agent.config import REPO_ROOT
    from agent.conversations.lifecycle import ConversationLifecycle
    from agent.foreground import user_is_active
    from agent.memory.learner import ask_model
    from agent.memory.projects import project_of_thread

    lifecycle = ConversationLifecycle(path=Path(REPO_ROOT) / "data" / "ui" / "conversations.json")
    return learn_from_signals(store, ask_model, conversations=lifecycle.list, should_pause=user_is_active,
                              project_of=project_of_thread)
