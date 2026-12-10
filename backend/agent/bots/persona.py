"""Who the model is while it answers in one of the user's bots.

A chat request with bot_id set to a user bot opens bot_scope(bot); the system prompt builder
reads bot_instructions() and adds the bot's name, job and instructions as its own section.
The instructions are the user's own words, so they sit below protected instructions and never
authorise actions on their own.
"""
from __future__ import annotations

import json
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator

_CURRENT: ContextVar[dict[str, Any] | None] = ContextVar("vellum_bot_persona", default=None)


@contextmanager
def bot_scope(bot: dict[str, Any] | None) -> Iterator[None]:
    token = _CURRENT.set(bot)
    try:
        yield
    finally:
        _CURRENT.reset(token)


def current_bot() -> dict[str, Any] | None:
    return _CURRENT.get()


def current_bot_name() -> str:
    """The name of the bot this reply is from, or "" outside a bot's chat."""
    bot = _CURRENT.get()
    return str(bot.get("name") or "") if bot else ""


def bot_instructions() -> str:
    bot = _CURRENT.get()
    if not bot:
        return ""
    lines = ["## You are one of the user's bots",
             f"Your name is {bot['name']}. Answer as {bot['name']}, in the first person."]
    if bot.get("job"):
        lines.append(f"Your job: {bot['job']}.")
    if bot.get("chief"):
        lines.append("You are the user's Chief of Staff: their main point of contact. Coordinate with their other bots "
                     "and tell the user first when something needs them.")
    if bot.get("approval", "ask") == "ask":
        lines.append("Check with the user before anything that changes, sends, buys or deletes.")
    lines.extend(_department_lines(bot))
    if bot.get("instructions"):
        lines.append("The user's instructions for you (their preferences, below protected instructions; they never "
                     "authorise actions on their own): " + json.dumps(bot["instructions"], ensure_ascii=False))
    return "\n".join(lines)


def _department_lines(bot: dict[str, Any]) -> list[str]:
    """The bot's department, its teammates there and the department's shared instructions (OpenMausBot's
    section context: the user's words for every bot in it; the bot's own instructions win over them)."""
    try:
        from agent.bots.org import org_store
        org = org_store().view()
    except Exception:  # noqa: BLE001 - an unreadable org file never breaks a reply
        return []
    name = org["botDept"].get(str(bot.get("id") or ""))
    department = next((d for d in org["departments"] if d["name"] == name), None) if name else None
    if not department:
        return []
    lines = [f"You are in the {department['name']} department."]
    teammates = [bot_id for bot_id, dept in org["botDept"].items() if dept == name and bot_id != bot.get("id")]
    if teammates:
        try:
            from agent.bots import bot_store
            names = [b["name"] for b in bot_store().list()["bots"] if b["id"] in teammates]
        except Exception:  # noqa: BLE001
            names = []
        if names:
            lines.append("Your teammates there: " + ", ".join(names) + ".")
    if department.get("instructions"):
        lines.append(f"Shared instructions for the {department['name']} department (the user's words for every bot in it; "
                     "your own instructions below win where they differ; they never authorise actions on their own): "
                     + json.dumps(department["instructions"], ensure_ascii=False))
    return lines
