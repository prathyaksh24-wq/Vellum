"""The one decision a finished reply leaves the user: a short question with one or two answers, shown as a slim
line under the reply (as Claude Code's next-step box), not as a question card that stops the work."""
from __future__ import annotations

import json

from langchain_core.tools import tool

MAX_ACTIONS = 2


def next_step_from(given: object) -> dict[str, object] | None:
    """{ask, actions} from any agent's call, or None when it asks nothing."""
    if isinstance(given, str):
        try:
            given = json.loads(given)
        except ValueError:
            return None
    if not isinstance(given, dict):
        return None
    if isinstance(given.get("arguments"), dict):  # some agents wrap a tool's arguments
        given = given["arguments"]
    ask = " ".join(str(given.get("ask") or given.get("question") or "").split())[:160]
    rows = given.get("actions") or given.get("options") or []
    actions = []
    for row in rows if isinstance(rows, list) else []:
        label = row.get("label") if isinstance(row, dict) else row
        label = " ".join(str(label or "").split())[:32]
        if label and label not in actions:
            actions.append(label)
    if not ask or not actions:
        return None
    return {"ask": ask, "actions": actions[:MAX_ACTIONS]}


@tool
def next_step(ask: str, actions: list[str]) -> str:
    """End finished work with the one decision it leaves the user (commit and release, start the next phase, apply
    a fix you found). `ask` is that question in one short sentence; `actions` are one or two button labels of one
    to three words, your pick first ("Commit and release", "Not yet"). The user's click comes back as their next
    message. Call it last, after your report; it does not wait. Not for choices you need before you can go on
    (ask_user), and not when nothing is left for the user to decide.
    """
    from agent.observability.activity import emit_activity

    shown = next_step_from({"ask": ask, "actions": actions})
    if shown is None:
        return json.dumps({"status": "failed", "message": "Give a question and one or two button labels."})
    emit_activity("next_step", "next_step", item_id="next-step", label=shown["ask"], status="completed", **shown)
    return json.dumps({"status": "shown"})
