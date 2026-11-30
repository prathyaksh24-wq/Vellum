"""A new bot's first message offers starting points that fit the user, not a fixed list.

While the bot "types" its hello, one small model call (the same helper chat titles use) suggests
a few starting points from what the user already has: their other bots' jobs. Each suggestion may
name one of the ready-made roles, so picking it sets the bot up. If the model is slow, unreachable
or answers badly, the bot offers the standard starting points instead, so the greeting never waits
long or fails.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any, Callable

from agent.bots.roles import ROLES

logger = logging.getLogger(__name__)
MAX_OPTIONS = 5
MAX_LABEL = 60
TIMEOUT = 8.0

SYSTEM_PROMPT = """You suggest starting points for a new personal assistant bot.
Each starting point is something the user might want this bot to do, written as a short noun phrase
in the style "Research and digging into topics" or "Email, calendar and messages": 3 to 7 words, no ending punctuation.
Make them useful for this user: complement, do not repeat, the jobs their other bots already do.
Each may name one role id from the list when it fits, else null.
Reply with JSON only: {"options":[{"label":"...","role":"research"|null}, ...]} with 4 or 5 options."""


def default_options() -> list[dict[str, Any]]:
    return [{"label": role["starting_point"], "role": role["id"]} for role in ROLES if role.get("starting_point")]


def suggest_starting_points(bot: dict[str, Any], others: list[dict[str, Any]], *,
                            ask: Callable[[str, str], str] | None = None) -> dict[str, Any]:
    roles = ", ".join(f"{role['id']} ({role['job']})" for role in ROLES if role["group"] in ("start", "built-in") and role["id"] != "chief")
    jobs = "; ".join(f"{b['name']}: {b.get('job') or 'no job yet'}" for b in others if b["id"] != bot["id"])[:1200]
    prompt = (f"New bot: {bot['name']}{' (the Chief of Staff)' if bot.get('chief') else ''}.\n"
              f"Other bots: {jobs or 'none yet'}.\nRole ids: {roles}.")
    try:
        raw = (ask or _ask_model)(SYSTEM_PROMPT, prompt)
        options = _parse(raw)
    except Exception as exc:  # noqa: BLE001 — a greeting must never fail
        logger.info("[BOTS] starting points fell back: %s", exc)
        options = []
    if len(options) < 3:
        return {"options": default_options(), "source": "default"}
    return {"options": options, "source": "model"}


def _parse(raw: str) -> list[dict[str, Any]]:
    match = re.search(r"\{.*\}", str(raw or ""), re.S)
    data = json.loads(match.group(0)) if match else {}
    valid_roles = {role["id"] for role in ROLES} - {"chief"}
    seen: set[str] = set()
    options = []
    for item in data.get("options", []) if isinstance(data, dict) else []:
        if not isinstance(item, dict):
            continue
        label = re.sub(r"\s+", " ", str(item.get("label") or "")).strip().strip(".!?\"'")[:MAX_LABEL]
        if len(label) < 3 or label.casefold() in seen or label.casefold() == "something else":
            continue
        seen.add(label.casefold())
        role = item.get("role") if item.get("role") in valid_roles else None
        options.append({"label": label, "role": role})
    return options[:MAX_OPTIONS]


def _ask_model(system: str, prompt: str) -> str:
    from agent.memory.learner import ask_model
    return ask_model(system, prompt, timeout=TIMEOUT)
