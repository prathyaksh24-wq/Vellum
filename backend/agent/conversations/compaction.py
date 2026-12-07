"""Keep saved chats small without losing what they say.

While a model reasons, each streamed update carries the whole text so far. Saving
every one made a single reply hundreds of megabytes. Consecutive updates of the
same kind that only extend the previous text become one entry: the time the text
started, with the final text.
"""

from __future__ import annotations

from typing import Any


def _extends(previous: Any, event: Any) -> bool:
    if not isinstance(previous, dict) or not isinstance(event, dict):
        return False
    before, after = previous.get("detail"), event.get("detail")
    if not isinstance(before, str) or not isinstance(after, str) or not after.startswith(before):
        return False
    # Only text and time may differ; anything else is a separate event.
    ignored = {"detail", "at"}
    return ({k: v for k, v in previous.items() if k not in ignored}
            == {k: v for k, v in event.items() if k not in ignored})


def compact_events(events: list[Any]) -> list[Any]:
    """Merged events, or the same list object when there is nothing to merge."""
    result: list[Any] = []
    for event in events:
        if result and _extends(result[-1], event):
            merged = {**result[-1], "detail": event["detail"]}
            result[-1] = merged
        else:
            result.append(event)
    return result if len(result) != len(events) else events


def _compact_steps(steps: Any) -> Any:
    if not isinstance(steps, list):
        return steps
    result, changed = [], False
    for step in steps:
        events = step.get("events") if isinstance(step, dict) else None
        if isinstance(events, list):
            compacted = compact_events(events)
            if compacted is not events:
                step, changed = {**step, "events": compacted}, True
        result.append(step)
    return result if changed else steps


def compact_messages(messages: list[Any]) -> list[Any]:
    """Compacted copy of a chat's messages, or the same list when already compact."""
    result, changed = [], False
    for message in messages:
        if isinstance(message, dict):
            activity = _compact_steps(message.get("activity"))
            if activity is not message.get("activity"):
                message, changed = {**message, "activity": activity}, True
            trace = message.get("trace")
            if isinstance(trace, dict):
                steps = _compact_steps(trace.get("steps"))
                if steps is not trace.get("steps"):
                    message, changed = {**message, "trace": {**trace, "steps": steps}}, True
        result.append(message)
    return result if changed else messages
