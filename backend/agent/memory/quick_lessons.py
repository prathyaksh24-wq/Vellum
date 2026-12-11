"""Quick lessons: learn from the user's feedback soon after it happens, not only at night.

Sponge learning, phase 2 (Songe's "quick dream"). The user's corrections are saved as learning signals
(agent.memory.signals): Not right with what was wrong, an answer asked for again, an edited request, a
message sent while Vellum was still answering, a learned skill that didn't work, a task no model could
finish. Once the user has been quiet for a while, each chat with new signals is read with what the user did
about it, and the memory model writes at most two standing rules. They are saved as lessons (``correction``
memories, which ride along with every message), written in the Growth journal (and can be undone there), and
each signal notes what came of it.

Signals that say nothing was wrong (Good, hand-offs) are only marked read.

Phase 3: a lesson has to prove itself before it is kept. The failed request is replayed as a plan (what
Vellum would do and say; nothing runs, so a replay can never order, send or change anything), once with the
rules Vellum follows and once with the new lesson added, and a judge decides whether the lesson fixes what
the user objected to. Only then is it kept. And when a later correction was caused by a lesson Vellum
followed, that lesson is retired (after a second look); the Growth journal can bring it back.
"""
from __future__ import annotations

import json
import logging
import random
import time
from typing import Any, Callable

from agent.memory import signals
from agent.memory.dreaming import (LESSON_EVENT, VERIFY_SYSTEM, _ask_json, _ensure_tables, _mark_seen, _now, excerpt,
                                   parse_lessons)
from agent.memory.learner import ModelUnavailable, _norm, memory_scope, memory_sensitivity

logger = logging.getLogger(__name__)

THREADS_PER_PASS = 6
QUOTE_CHARS = 600
RETIRED_EVENT = "lesson_retired"
REJECTED_EVENT = "lesson_not_kept"

FEEDBACK_LESSON_SYSTEM = """You help a personal assistant, Vellum, learn from the user's feedback. Below is the end of a conversation and what the user did about Vellum's reply: marked it not right, asked for it again, changed their request, added something while Vellum was still answering, or said a skill didn't work. Answer with JSON only:
{"lessons": [{"rule": "When a connector fails, try web search before giving up.", "about": "work", "private": false, "stated": false}], "caused_by": []}
- A lesson is one standing rule, in the imperative, that would have made the reply right. It must hold beyond this one request.
- The user's own words about what was wrong matter most: when they say what Vellum should have done, make that the rule.
- "stated" is true only when the rule says what the user themselves told Vellum to do (e.g. they wrote "next time be concise"); false when you inferred it.
- A service being down or a missing sign-in is not itself a lesson, but how Vellum should have handled it can be (for example: try another way before giving up, or say plainly what is missing).
- No lesson for details of this one task, or when the user only fixed a typo, rephrased, or asked something new. Then answer {"lessons": []}.
- At most 2 lessons. "about" is "project" when the rule is about this project's code or repository, else "work". "private" is true when the rule reveals something personal about the user.
- Rules Vellum already follows are listed with numbers; do not repeat them.
- caused_by: the numbers of listed rules that Vellum clearly followed in the reply and that are exactly what the user objected to. Usually none: []. A rule Vellum ignored did not cause anything."""

PLAN_SYSTEM = """You are Vellum, a personal assistant with tools: web search, a browser, and the user's connected apps. Below are the rules you follow and a request. Do not do the task: say in two to four sentences what you would do and what your answer would say. Answer with JSON only: {"plan": "..."}"""

JUDGE_SYSTEM = """You check whether a lesson fixes an assistant's mistake. Below are a request, what the user objected to in the assistant's earlier reply, and two plans for answering the request again. Answer with JSON only:
{"fixes": [2], "better": 2, "why": "Plan 2 falls back to web search when the connector fails."}
- fixes: the plans (1 and/or 2) that would avoid what the user objected to; [] for none.
- better: the plan that serves the user better (1 or 2), or 0 when they are about equally good. Judge by what the user objected to and asked for, not by your own taste: if they wanted shorter answers, the shorter plan is better even though it says less.
- why: one short sentence."""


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


def _plan(ask: Callable[[str, str], str], rules: list[str], request: str) -> str:
    listed = "\n".join(f"- {rule}" for rule in rules) or "(none)"

    def parse(data: dict[str, Any]) -> str:
        plan = " ".join(str(data.get("plan") or "").split())
        if len(plan) < 10:
            raise ValueError('the answer needs a "plan" of a few sentences')
        return plan[:1500]

    return _ask_json(ask, PLAN_SYSTEM, f"Rules you follow:\n{listed}\n\nRequest: {_quote(request)}", parse)


def check_lesson(ask: Callable[[str, str], str], rule: str, *, request: str, went_wrong: str, rules: list[str],
                 rng: random.Random | None = None) -> dict[str, Any]:
    """Replay the request as a plan with and without the lesson; keep it only if it fixes what went wrong and
    is not worse. Raises ModelUnavailable when the model is away."""
    without = _plan(ask, rules, request)
    with_lesson = _plan(ask, [*rules, rule], request)
    swap = (rng or random).random() < 0.5  # the judge never learns which plan had the lesson by its place
    first, second = (with_lesson, without) if swap else (without, with_lesson)
    lesson_plan = 1 if swap else 2

    def parse(data: dict[str, Any]) -> dict[str, Any]:
        fixes = data.get("fixes")
        if not isinstance(fixes, list):
            raise ValueError('the answer needs a "fixes" list')
        better = data.get("better")
        better = int(better) if str(better) in {"0", "1", "2"} else 0
        return {"fixes": {int(n) for n in fixes if str(n) in {"1", "2"}}, "better": better,
                "why": " ".join(str(data.get("why") or "").split())[:300]}

    verdict = _ask_json(ask, JUDGE_SYSTEM, (f"Request: {_quote(request)}\n\nWhat the user objected to:\n{went_wrong}\n\n"
                                            f"Plan 1: {first}\n\nPlan 2: {second}"), parse)
    other = 3 - lesson_plan
    kept = lesson_plan in verdict["fixes"] and verdict["better"] != other
    return {"kept": kept, "why": verdict["why"], "with": with_lesson, "without": without}


def _lessons(data: dict[str, Any]) -> list[dict[str, Any]]:
    """parse_lessons, keeping whether the user stated the rule themselves."""
    lessons = parse_lessons(data)
    stated = {_norm(str(row.get("rule") or "")) for row in data.get("lessons") or []
              if isinstance(row, dict) and row.get("stated") is True}
    return [{**lesson, "stated": _norm(lesson["rule"]) in stated} for lesson in lessons]


def _caused_by(data: dict[str, Any]) -> list[int]:
    rows = data.get("caused_by")
    return [int(n) for n in rows if str(n).isdigit()] if isinstance(rows, list) else []


def _blames(ask: Callable[[str, str], str], rule: str, went_wrong: str, reply: str) -> bool:
    """A second look before a lesson is retired; when in doubt it stays."""
    prompt = (f"Proposed: the assistant's rule \"{rule}\" made its reply wrong, so the rule is retired.\n"
              f"The reply: \"{_quote(reply)}\"\nWhat the user objected to:\n{went_wrong}\n"
              "ok is true only if the reply clearly followed this rule and following it is what the user objected to.")
    try:
        return _ask_json(ask, VERIFY_SYSTEM, prompt, lambda data: data.get("ok") is True)
    except ModelUnavailable:
        raise
    except Exception:  # noqa: BLE001
        return False


def _request_of(rows: list[dict[str, Any]], messages: list[dict[str, Any]]) -> str:
    for row in reversed(rows):
        detail = row.get("detail") or {}
        if detail.get("after") or detail.get("request"):
            return str(detail.get("after") or detail.get("request"))
    users = [m for m in messages if m.get("role") == "user"]
    return str(users[-1].get("text") or "") if users else ""


def _reply_of(rows: list[dict[str, Any]], messages: list[dict[str, Any]]) -> str:
    for row in reversed(rows):
        if (row.get("detail") or {}).get("answer"):
            return str(row["detail"]["answer"])
    answers = [m for m in messages if m.get("role") == "assistant"]
    return str(answers[-1].get("text") or "") if answers else ""


def learn_from_signals(store: Any, ask: Callable[[str, str], str], *,
                       conversations: Callable[[], list[dict[str, Any]]] = list,
                       should_pause: Callable[[], bool] | None = None,
                       project_of: Callable[[str], str] | None = None,
                       budget_seconds: float = 300.0, rng: random.Random | None = None) -> dict[str, Any]:
    """Read the unread signals and save the lessons in them. Stops, leaving the rest unread, when the user
    comes back, time runs out, or the model is away; the next pass carries on."""
    result: dict[str, Any] = {"lessons": 0, "lesson_ids": [], "examples": [], "read": 0, "paused": "",
                              "not_kept": 0, "retired": 0, "retired_ids": []}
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
    known = [m for m in store.list_saved() if m.get("kind") == "correction"][:30]
    known_texts = {_norm(m.get("text") or "") for m in known}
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
        listed = "\n".join(f"[{n}] {m.get('text')}" for n, m in enumerate(known, 1)) or "(none yet)"
        prompt = (f"Rules Vellum already follows:\n{listed}\n\n"
                  f"Conversation \"{title}\"{where}:\n{excerpt(messages) if messages else '(not saved)'}\n\n"
                  f"What the user did:\n{what}")
        request, reply = _request_of(rows, messages), _reply_of(rows, messages)
        outcome: list[str] = []
        try:
            found = _ask_json(ask, FEEDBACK_LESSON_SYSTEM, prompt,
                              lambda data: (_lessons(data), _caused_by(data)))
            lessons, blamed = found
            for n in blamed:  # a rule Vellum followed made this reply wrong: retire it after a second look
                if not 1 <= n <= len(known) or known[n - 1]["id"] in result["retired_ids"]:
                    continue
                rule = known[n - 1]
                if _blames(ask, str(rule.get("text") or ""), what, reply):
                    store.archive(rule["id"])
                    store.audit(RETIRED_EVENT, rule["id"], f'It led to the reply you corrected in "{title}"')
                    result["retired"] += 1
                    result["retired_ids"].append(rule["id"])
                    outcome.append(f"retired: {rule.get('text')}")
                    journal_lines.append(f'I stopped following "{rule.get("text")}": it led to the reply you corrected in "{title}".')
            rules_now = [str(m.get("text")) for m in known if m["id"] not in result["retired_ids"]]
            checked: list[tuple[dict[str, Any], dict[str, Any] | None]] = []
            for lesson in lessons:
                key = _norm(lesson["rule"])
                if not key or key in known_texts:
                    continue
                if lesson["stated"]:  # the user said it in their own words: they are the judge
                    verdict = {"kept": True, "why": "", "stated": True}
                else:
                    verdict = check_lesson(ask, lesson["rule"], request=request, went_wrong=what, rules=rules_now,
                                           rng=rng) if request else None
                checked.append((lesson, verdict))
        except ModelUnavailable as exc:  # the signals stay unread; the next pass carries on
            result["paused"], result["model_away"] = str(exc) or "the model is unavailable", True
            break
        except Exception as exc:  # noqa: BLE001 - one unreadable chat never stops the rest
            logger.warning("[MEMORY] quick lesson skipped %s: %s", thread_id, exc)
            signals.mark_read(ids, f"skipped: {type(exc).__name__}")
            continue
        result["read"] += 1
        learned: list[str] = []
        for lesson, verdict in checked:
            key = _norm(lesson["rule"])
            if verdict is not None and not verdict["kept"]:
                store.audit(REJECTED_EVENT, None, json.dumps({"rule": lesson["rule"], "why": verdict["why"],
                                                              "thread_id": thread_id}, ensure_ascii=False)[:1000])
                result["not_kept"] += 1
                outcome.append(f"not kept: {lesson['rule']} ({verdict['why'] or 'it did not fix the reply'})")
                journal_lines.append(f'I tried the lesson "{lesson["rule"]}" on "{title}" but didn\'t keep it: '
                                     f'{verdict["why"] or "replaying the request with it did not fix the reply."}')
                continue
            memory_id = store.save_memory(kind="correction", text=lesson["rule"], source_thread_id=thread_id,
                                          confidence=0.85, scope=memory_scope({**lesson, "kind": "correction"}, project),
                                          origin="stated" if lesson["stated"] else "inferred",
                                          sensitivity=memory_sensitivity(lesson))
            checked_note = " You asked for it." if lesson["stated"] else (
                f" Checked: {verdict['why']}" if verdict and verdict["why"] else (
                    "" if verdict else " Not checked: the request was not saved."))
            store.audit(LESSON_EVENT, memory_id, f'Learned from your feedback on "{title}".{checked_note}'[:500])
            known_texts.add(key)
            learned.append(lesson["rule"])
            result["lesson_ids"].append(memory_id)
            journal_lines.append(f'You asked me in "{title}", so I\'ll remember: {lesson["rule"]}' if lesson["stated"] else
                                 f'From your feedback on "{title}", I\'ll remember: {lesson["rule"]}'
                                 + (f" (tested: {verdict['why']})" if verdict and verdict["why"] else ""))
        result["lessons"] += len(learned)
        result["examples"] += learned
        outcome = [f"lesson: {rule}" for rule in learned] + outcome
        signals.mark_read(ids, " | ".join(outcome) if outcome else "no lasting lesson")
        if messages:
            _mark_seen(store, thread_id, len(messages))  # the nightly pass need not read it again
    if journal_lines:
        counts = {"lessons": result["lessons"], "not_kept": result["not_kept"], "retired": result["retired"],
                  "from_feedback": True}
        with store._connect() as conn:
            conn.execute(
                "INSERT INTO dream_journal (created_at, entry, counts, archived_ids, lesson_ids) VALUES (?, ?, ?, ?, ?)",
                (_now(), " ".join(journal_lines)[:1500], json.dumps({k: v for k, v in counts.items() if v}),
                 json.dumps(result["retired_ids"]), json.dumps(result["lesson_ids"])))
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
