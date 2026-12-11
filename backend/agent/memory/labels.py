"""Label memories that have no sensitivity yet: what they are about, which project, private or shareable.

Memories saved before labels existed, and ones written by paths that do not label (the quick extractor,
imports), get labeled here by the memory engines' model, a few at a time after each learning run. The same
pass archives one-off requests that were saved as memories ("The user wants to send this note to Slack"),
under the quality cleanup's audit event, so "Undo cleanup" restores them. Nothing is deleted.
"""
from __future__ import annotations

import json
import logging
import re
import time
from typing import Any, Callable

logger = logging.getLogger(__name__)

BATCH = 15
SYSTEM = """You sort a personal assistant's saved memories about ONE user. Return JSON only:
{"labels": [{"n": 1, "about": "you|work|project", "project": "", "private": true, "one_off": false}, ...]}
One label per memory, in the order listed; "n" is the memory's number in square brackets. For each memory:
- "about": "you" for the user's life, tastes, people, places, routines, sports, music and plans for their own
  life; "work" for how they want work done (communication style, coding habits, tools they like);
  "project" for facts about one software project (its code, decisions, pull requests, features, bugs).
- "project": for "project", the project it is about, chosen from the known projects listed (copy it exactly);
  "" if none fits.
- "private": true for anything personal an outside contractor working on their code should not see (always
  for "you"); false for "work" and "project" facts unless they hold personal details.
- "one_off": true when it is not a lasting fact but one request or question from a single conversation
  ("The user wants to send a specific note to Slack", "The user asked about the current song name").
  A lasting wish for their own app ("wants Vellum to track live streams") is not one-off.
Label every memory listed. JSON only, no prose."""


def parse_labels(text: str, ids: list[int]) -> dict[int, dict[str, Any]]:
    """Labels by memory id. ``ids`` are the memories in the order they were listed as [1], [2], ..."""
    match = re.search(r"\{.*\}", text or "", re.DOTALL)
    if not match:
        raise ValueError("no JSON object in the answer")
    data = json.loads(match.group(0))
    rows = data.get("labels") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        raise ValueError('the answer needs a "labels" list')
    rows = [row for row in rows if isinstance(row, dict)]
    numbers = [str(row.get("n")) for row in rows]
    # Small models copy the example's number into every row; then the order is all there is to go by.
    by_order = len(rows) == len(ids) and len(set(numbers)) != len(rows)
    labels: dict[int, dict[str, Any]] = {}
    for position, row in enumerate(rows):
        if by_order:
            n = position + 1
        else:
            try:
                n = int(row.get("n"))
            except (TypeError, ValueError):
                continue
        if not 1 <= n <= len(ids):
            continue
        memory_id = ids[n - 1]
        about = str(row.get("about") or "you").strip().lower()
        about = about if about in {"you", "work", "project"} else "you"
        private = row.get("private")
        labels[memory_id] = {
            "about": about,
            "project": str(row.get("project") or "").strip().casefold(),
            "private": about == "you" or private is not False,
            "one_off": row.get("one_off") is True,
        }
    return labels


def apply_label(store: Any, item: dict[str, Any], label: dict[str, Any], *, known: list[str], thread_project: str) -> str:
    """Store one label. Returns "archived", "labeled" or "kept" (labels only, nothing else changed)."""
    from agent.memory.orchestrator import CLEANUP_AUDIT_EVENT

    scope = str(item.get("scope") or "global")
    if label["about"] == "project":
        project = label["project"] if label["project"] in known else thread_project
        if project:
            scope = f"project:{project}"
    elif scope.startswith("project:"):
        scope = "user_profile" if item.get("kind") in {"preference", "correction"} else "global"
    sensitivity = "private" if label["private"] else "shareable"
    store.set_labels(item["id"], scope=scope, sensitivity=sensitivity)
    lasting = item.get("pinned") or item.get("origin") == "stated" or item.get("kind") == "correction"
    if label["one_off"] and item.get("status") == "saved" and not lasting:
        store.archive(item["id"])
        store.audit(CLEANUP_AUDIT_EVENT, item["id"], "Not a durable memory: one request from a single conversation")
        return "archived"
    return "labeled" if scope != item.get("scope") else "kept"


def label_unlabeled(store: Any, ask: Callable[[str, str], str], *, budget_seconds: float = 120.0,
                    batch: int = BATCH, should_pause: Callable[[], bool] | None = None) -> dict[str, Any]:
    """Label unlabeled memories in batches until done, out of time, or the model is unavailable."""
    from agent.memory.learner import ModelUnavailable
    from agent.memory.projects import known_projects, project_of_thread

    result: dict[str, Any] = {"labeled": 0, "moved": 0, "archived": 0, "left": 0, "paused": ""}
    started = time.monotonic()
    known = known_projects()
    pending = store.list_unlabeled()
    skipped: set[int] = set()
    while pending:
        if time.monotonic() - started > budget_seconds:
            break
        if should_pause and should_pause():
            result["paused"] = "you're chatting; labeling resumes when you pause"
            break
        chunk = [item for item in pending if item["id"] not in skipped][:batch]
        if not chunk:
            break
        projects = {item["id"]: _thread_project(project_of_thread, item.get("source_thread_id")) for item in chunk}
        listing = "\n".join(
            f"[{n}] ({item.get('kind')}{', from a chat in ' + projects[item['id']] if projects[item['id']] else ''}) {item.get('text')}"
            for n, item in enumerate(chunk, 1))
        prompt = f"Known projects: {', '.join(known) or '(none)'}\n\nMemories:\n{listing}"
        ids = [int(item["id"]) for item in chunk]
        try:
            try:
                labels = parse_labels(ask(SYSTEM, prompt), ids)
            except (ValueError, json.JSONDecodeError) as first:
                labels = parse_labels(ask(SYSTEM, f"{prompt}\n\nYour previous answer was rejected ({first}). "
                                                  "Answer again with the JSON object only."), ids)
        except ModelUnavailable as exc:
            result["paused"], result["model_away"] = str(exc), True
            break
        except Exception as exc:  # noqa: BLE001 - try these again next run
            logger.warning("[MEMORY] labeling failed: %s", exc)
            skipped.update(ids)
            continue
        for item in chunk:
            label = labels.get(int(item["id"]))
            if label is None:
                skipped.add(int(item["id"]))  # the model missed it: next run
                continue
            outcome = apply_label(store, item, label, known=known, thread_project=projects[item["id"]])
            result["labeled"] += 1
            result["moved"] += outcome == "labeled"
            result["archived"] += outcome == "archived"
        pending = store.list_unlabeled()
    result["left"] = len(store.list_unlabeled())
    return result


def _thread_project(lookup: Callable[[str], str], thread_id: Any) -> str:
    try:
        return lookup(str(thread_id or "")) if thread_id else ""
    except Exception:  # noqa: BLE001 - an old chat may be gone
        return ""
