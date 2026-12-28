"""Device-local product telemetry gated by Settings › General.

Vellum does not send these events off the device. Off records nothing and
drops the local queue. Minimal keeps usage metadata. Full adds timing and
tool counts. Prompts, replies, paths, and file contents are never stored.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import threading
from typing import Any

from agent.config import REPO_ROOT

LEVELS = ("off", "minimal", "full")
_LOCK = threading.Lock()
_SAFE_MODEL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,80}$")


def _settings_path() -> Path:
    return REPO_ROOT / "data" / "memory" / "telemetry_settings.json"


def _events_path() -> Path:
    return REPO_ROOT / "data" / "memory" / "product_telemetry.jsonl"


def _locked_level() -> str | None:
    if os.environ.get("DO_NOT_TRACK", "").strip() in {"1", "true", "yes"}:
        return "off"
    raw = os.environ.get("VELLUM_TELEMETRY_TIER", "").strip().lower()
    if not raw:
        return None
    return raw if raw in LEVELS else "off"


def saved_level() -> str:
    path = _settings_path()
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return "off"
    level = str(payload.get("level") or "off").strip().lower()
    return level if level in LEVELS else "off"


def current_level() -> str:
    locked = _locked_level()
    return locked if locked is not None else saved_level()


def set_level(level: str) -> str:
    next_level = str(level or "off").strip().lower()
    if next_level not in LEVELS:
        raise ValueError("Unsupported telemetry level.")
    if _locked_level() is not None:
        return current_level()
    if next_level == saved_level() and next_level != "off":
        return next_level
    if next_level == "off" and saved_level() == "off" and not _events_path().exists():
        return "off"
    path = _settings_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with _LOCK:
        path.write_text(json.dumps({"level": next_level}), encoding="utf-8")
        if next_level == "off":
            events = _events_path()
            if events.exists():
                events.unlink()
    if next_level != "off":
        record("telemetry.level", {"telemetry_level": next_level})
    return next_level


def sync_level(level: str | None) -> str:
    if _locked_level() is not None:
        if current_level() == "off":
            _drop_events()
        return current_level()
    if level in LEVELS and level != saved_level():
        return set_level(level)
    if current_level() == "off":
        _drop_events()
    return current_level()


def _drop_events() -> None:
    path = _events_path()
    with _LOCK:
        if path.exists():
            path.unlink()


def _model_name(model: str, level: str) -> str:
    value = str(model or "").strip()
    if not value:
        return "unknown"
    custom = value.startswith("cli/") or "\\" in value or " " in value
    if level == "minimal" and custom:
        driver = value.split("/", 1)[0] if "/" in value else "model"
        return "custom:" + re.sub(r"[^A-Za-z0-9._-]", "", driver)[:32]
    if _SAFE_MODEL.fullmatch(value):
        return value
    return "custom"


def record(event: str, fields: dict[str, Any] | None = None, *, minimum: str = "minimal") -> bool:
    level = current_level()
    if level == "off":
        return False
    if minimum == "full" and level != "full":
        return False
    entry = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "event": str(event),
        "level": "full" if minimum == "full" else level,
        "fields": dict(fields or {}),
    }
    path = _events_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        with _LOCK, path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, sort_keys=True) + "\n")
    except OSError:
        return False
    return True


def record_turn(
    *,
    model: str,
    provider: str,
    outcome: str,
    prompt_tokens: int,
    completion_tokens: int,
    duration_ms: float | None,
    first_token_ms: float | None = None,
    tools_called: list[str] | None = None,
) -> bool:
    level = current_level()
    if level == "off":
        return False
    fields: dict[str, Any] = {
        "provider": str(provider or "unknown")[:40],
        "model": _model_name(model, level),
        "outcome": str(outcome or "unknown")[:32],
        "prompt_tokens": max(0, int(prompt_tokens or 0)),
        "completion_tokens": max(0, int(completion_tokens or 0)),
        "duration_ms": None if duration_ms is None else round(float(duration_ms), 1),
    }
    recorded = record("turn.completed", fields)
    if level == "full":
        tools = [str(name)[:40] for name in (tools_called or []) if name]
        record(
            "turn.diagnostics",
            {
                "first_token_ms": None if first_token_ms is None else round(float(first_token_ms), 1),
                "tool_count": len(tools),
                "tools": tools[:12],
            },
            minimum="full",
        )
    return recorded


def status(limit: int = 12) -> dict[str, Any]:
    level = current_level()
    events: list[dict[str, Any]] = []
    path = _events_path()
    if level != "off" and path.exists():
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except OSError:
            lines = []
        for line in lines:
            try:
                item = json.loads(line)
            except ValueError:
                continue
            if not isinstance(item, dict) or not item.get("event") or not item.get("timestamp"):
                continue
            level_name = item.get("level")
            if level_name not in {"minimal", "full"}:
                continue
            fields = item.get("fields")
            events.append({
                "timestamp": str(item["timestamp"]),
                "event": str(item["event"]),
                "level": level_name,
                "fields": fields if isinstance(fields, dict) else {},
            })
    recent = events[-max(1, min(limit, 40)) :]
    return {
        "level": level,
        "locked": _locked_level() is not None,
        "stored_on_device": True,
        "sent_off_device": False,
        "event_count": len(events),
        "events": list(reversed(recent)),
    }
