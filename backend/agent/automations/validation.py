"""Shared validation for automation payloads.

Used by both the HTTP router (mapping errors to 400 responses) and the agent's
``cronjob`` tool (mapping errors back into the conversation), so a schedule or
destination rejected by the API is rejected identically by the tool.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from agent.automations.schedules import ScheduleParseError, parse_schedule

NOTIFICATION_LEVELS = frozenset({"all", "important", "failures", "none"})


def parse_schedule_expression(expression: str, *, require_future: bool = False) -> dict[str, Any]:
    """Parse a schedule expression into its canonical record."""
    record = parse_schedule(expression)
    deadline = record.run_at or record.end_at
    if require_future and deadline and datetime.fromisoformat(deadline) <= datetime.now(timezone.utc):
        raise ScheduleParseError("Choose a future run date or end date.")
    return record.to_dict()


def validate_destination(
    kind: str = "new_chat",
    thread_id: str | None = None,
) -> dict[str, Any]:
    """Validate a destination; ``existing_chat`` requires a pinned thread_id."""
    if kind not in ("new_chat", "existing_chat", "notification"):
        raise ValueError(f"invalid destination kind: {kind!r}")
    fields: dict[str, Any] = {"kind": kind}
    if thread_id is not None:
        fields["thread_id"] = thread_id
    if kind == "existing_chat" and not fields.get("thread_id"):
        raise ValueError("existing_chat destination requires a thread_id")
    if kind == "notification" and thread_id:
        raise ValueError("notification destination cannot target a chat")
    return fields


def validate_model_profile(
    tier: str | None = None,
    model: str | None = None,
    reasoning_mode: str | None = None,
) -> dict[str, Any]:
    """Validate an optional model profile; unknown reasoning modes are rejected."""
    fields: dict[str, Any] = {}
    if tier is not None:
        if tier not in ("primary", "fast"):
            raise ValueError(f"invalid model tier: {tier!r}")
        fields["tier"] = tier
    model = normalize_model_id(model)
    if model:
        fields["model"] = model
    if reasoning_mode:
        from agent.llm.reasoning import resolve_reasoning_mode

        if resolve_reasoning_mode(reasoning_mode) is not None:  # raises ValueError when unknown
            fields["reasoning_mode"] = reasoning_mode
    return fields


_LEVEL_ALIASES = {
    "true": "all", "yes": "all", "on": "all", "enabled": "all", "always": "all", "every": "all",
    "false": "none", "no": "none", "off": "none", "disabled": "none", "never": "none",
    "errors": "failures", "error": "failures", "failure": "failures", "on_failure": "failures",
    "failed": "failures", "important_only": "important",
}


def normalize_model_id(model: str | None) -> str | None:
    """Map what models write ("default", a free model without ":free") to a real model id."""
    text = str(model or "").strip()
    if not text or text.casefold() in {"default", "auto", "none", "null"}:
        return None
    try:
        from agent.llm.providers import available_models

        ids = {entry.id for entry in available_models()}
    except Exception:  # noqa: BLE001 - catalog unavailable: keep what was given
        return text
    if not ids or text in ids:
        return text
    if f"{text}:free" in ids:
        return f"{text}:free"
    lowered = {entry.casefold(): entry for entry in ids}
    return lowered.get(text.casefold(), text)


def validate_notifications_level(level: str | None = None) -> dict[str, str]:
    """Validate the notification preference shared by the API and cronjob tool."""
    value = str(level if level is not None else "all").strip().casefold() or "all"
    value = _LEVEL_ALIASES.get(value, value)
    if value not in NOTIFICATION_LEVELS:
        raise ValueError(f"invalid notifications level: {level!r}")
    return {"level": value}
