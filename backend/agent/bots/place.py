"""Settings for every bot on This computer, kept by the backend (after OpenMausBot's place config).

Bots-mode Settings used to keep these choices in the browser, so no bot ever saw them. They live in
data/bots/place.json. Each section follows the OpenMausBot page it belongs to:

- profile (You and your bots > About you): name, email, photo, about me and rules for every bot.
  Every bot reads them in its instructions (agent.bots.kit.bot_system_text).
- newBots (New bots): the effort a new bot starts with.
- limits (Limits): group turn minutes, tool time minutes, parallel threads per bot, keep prompt cache
  warm, and whether the lead bot may change teammates' skills.
- early (Early features), features (Features), data (Data > Event log cleanup).
- computer (Devices > This computer): its name, keep awake, always-on home.
- browser (Desktops & browser): close unused browsers after, SOCKS5 proxy, new browser.
- account (Your account > Emails from Vellum).

Choices OpenMausBot keeps per device (General, Appearance, Privacy) stay in the browser, as there.
"""
from __future__ import annotations

import copy
import json
import os
import re
import threading
from pathlib import Path
from typing import Any

EFFORTS = ("low", "medium", "high")
TEAMMATE_SKILLS = ("yes", "ask", "no")
FEATURES = ("skillBurger", "threadTabs", "suggestedReplies", "skillsLibrary", "promotions")
CLOSE_AFTER = (5, 10, 30, 60, 0)  # minutes; 0 keeps it open until the app quits
MAX_TEXT = 8_000
MAX_PHOTO = 300_000  # a data: URL of a small square picture

DEFAULTS: dict[str, Any] = {
    "profile": {"name": "", "email": "", "photo": "", "aboutMe": "", "rules": ""},
    "newBots": {"effort": None},
    "limits": {"groupTurnMinutes": 5, "toolMinutes": 10, "parallel": 8, "keepWarm": False, "teammateSkills": "yes"},
    "early": {"skillAuthoring": True, "learnSkills": False, "usbPhone": False},
    "features": {"skillBurger": True, "threadTabs": False, "suggestedReplies": True, "skillsLibrary": False, "promotions": True},
    "data": {"deleteOldLogs": False, "limitLogs": False},
    "computer": {"name": "", "keepAwake": False, "alwaysOn": False},
    "browser": {"closeAfter": 10, "socks5": "", "newBrowser": False},
    "account": {"productNews": False},
}


class PlaceError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def _bool(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise PlaceError("BAD_VALUE", f"{name} must be on or off.")
    return value


def _text(value: Any, name: str, limit: int = MAX_TEXT) -> str:
    if not isinstance(value, str):
        raise PlaceError("BAD_VALUE", f"{name} must be text.")
    if len(value) > limit:
        raise PlaceError("TOO_LONG", f"{name} is too long (at most {limit:,} characters).")
    return value


def _whole(value: Any, name: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value or not low <= value <= high:
        raise PlaceError("BAD_VALUE", f"{name} must be a whole number from {low} to {high}.")
    return int(value)


def _looks_like_email(value: str) -> bool:
    # name@domain.tld, checked without a regex so long input can't make it slow.
    if any(ch.isspace() for ch in value) or value.count("@") != 1:
        return False
    local, domain = value.split("@")
    labels = domain.split(".")
    return bool(local) and len(labels) >= 2 and all(labels)


def _clean(section: str, key: str, value: Any) -> Any:
    where = f"{section}.{key}"
    if section == "profile":
        if key == "email":
            value = _text(value, "Email", 254).strip().lower()
            if value and not _looks_like_email(value):
                raise PlaceError("BAD_EMAIL", "That email address doesn't look right.")
            return value
        if key == "photo":
            value = _text(value, "Photo", MAX_PHOTO)
            if value and not re.match(r"^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$", value):
                raise PlaceError("BAD_PHOTO", "Choose a PNG, JPEG or WebP picture.")
            return value
        if key == "name":
            return _text(value, "Your name", 80).strip()
        return _text(value, "About me" if key == "aboutMe" else "Rules for every bot")
    if section == "newBots":
        if value is not None and value not in EFFORTS:
            raise PlaceError("BAD_VALUE", "Effort is low, medium, high or the provider's default.")
        return value
    if section == "limits":
        if key == "groupTurnMinutes":
            return _whole(value, "Stop a group turn after", 1, 120)
        if key == "toolMinutes":
            return _whole(value, "Tool time limit", 1, 120)
        if key == "parallel":
            return _whole(value, "Parallel threads", 1, 32)
        if key == "keepWarm":
            return _bool(value, "Keep prompt cache warm")
        if value not in TEAMMATE_SKILLS:
            raise PlaceError("BAD_VALUE", "Lead bot can change teammates' skills is yes, ask or no.")
        return value
    if section == "browser":
        if key == "closeAfter":
            if value not in CLOSE_AFTER:
                raise PlaceError("BAD_VALUE", "Close unused browsers after 5, 10, 30 or 60 minutes, or never.")
            return value
        if key == "socks5":
            value = _text(value, "SOCKS5 proxy", 200).strip()
            if value and not re.fullmatch(r"socks5h?://[A-Za-z0-9.\-\[\]:]+:\d{1,5}", value):
                raise PlaceError("BAD_PROXY", "Use a SOCKS5 address such as socks5://127.0.0.1:1080 (no user name or password).")
            return value
        return _bool(value, "New browser")
    if section == "computer" and key == "name":
        return _text(value, "This computer's name", 60).strip()
    return _bool(value, where)


def _merge(saved: Any) -> dict[str, Any]:
    data = copy.deepcopy(DEFAULTS)
    if isinstance(saved, dict):
        for section, fields in data.items():
            got = saved.get(section)
            if isinstance(got, dict):
                for key in fields:
                    if key in got:
                        try:
                            fields[key] = _clean(section, key, got[key])
                        except PlaceError:
                            pass  # an unreadable value falls back to the default
    return data


class PlaceStore:
    def __init__(self, path: Path):
        self.path = path
        self._lock = threading.Lock()
        self._cache: dict[str, Any] | None = None
        self._stamp: float | None = None

    def get(self) -> dict[str, Any]:
        with self._lock:
            return copy.deepcopy(self._load())

    def _load(self) -> dict[str, Any]:
        try:
            stamp = self.path.stat().st_mtime
        except OSError:
            stamp = None
        if self._cache is None or stamp != self._stamp:
            try:
                saved = json.loads(self.path.read_text(encoding="utf-8")) if stamp is not None else {}
            except (OSError, ValueError):
                saved = {}
            self._cache, self._stamp = _merge(saved), stamp
        return self._cache

    def patch(self, patch: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(patch, dict) or not patch:
            raise PlaceError("BAD_VALUE", "Send the settings to change.")
        with self._lock:
            data = copy.deepcopy(self._load())
            for section, fields in patch.items():
                if section not in DEFAULTS or not isinstance(fields, dict):
                    raise PlaceError("UNKNOWN_SETTING", f"There is no {section} setting.")
                for key, value in fields.items():
                    if key not in DEFAULTS[section]:
                        raise PlaceError("UNKNOWN_SETTING", f"There is no {section}.{key} setting.")
                    data[section][key] = _clean(section, key, value)
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
            os.replace(tmp, self.path)
            self._cache, self._stamp = data, self.path.stat().st_mtime
            return copy.deepcopy(data)


_store: PlaceStore | None = None


def place_store() -> PlaceStore:
    global _store
    if _store is None:
        from agent.desktop_runtime import workspace_root
        _store = PlaceStore(workspace_root() / "data" / "bots" / "place.json")
    return _store


def place() -> dict[str, Any]:
    """The current settings; the defaults when the file can't be read."""
    try:
        return place_store().get()
    except Exception:  # noqa: BLE001 - a broken settings file never stops a bot
        return copy.deepcopy(DEFAULTS)


# ---------- what the settings change ----------
def about_you_block() -> str:
    """Who the bots work for and the rules every bot follows, for every bot's instructions."""
    profile = place()["profile"]
    parts = []
    who = [f"name: {profile['name']}" if profile["name"] else "", f"email: {profile['email']}" if profile["email"] else ""]
    if any(who):
        parts.append("## The person you work for\n" + "; ".join(w for w in who if w) + ".")
    if profile["aboutMe"].strip():
        parts.append("## About them (their own words, shared with every bot)\n" + profile["aboutMe"].strip())
    if profile["rules"].strip():
        parts.append("## Rules for every bot\nFollow these. Your own instructions win where they differ.\n" + profile["rules"].strip())
    return "\n\n".join(parts)


def tool_seconds() -> float:
    """How long one app tool may run before it is stopped (Limits > Tool time limit)."""
    return float(place()["limits"]["toolMinutes"] * 60)


def group_turn_seconds() -> float:
    """A group conversation stops when no bot makes progress for this long (Limits > Stop a group turn after)."""
    return float(place()["limits"]["groupTurnMinutes"] * 60)


def new_bot_reasoning() -> str:
    """The effort a new bot starts with (New bots > Effort for new bots): the bot store's reasoning value."""
    return place()["newBots"]["effort"] or "default"


OLD_LOG_DAYS = 30
LOGS_PER_ROUTINE = 50


def tidy_run_logs(runs: list[dict[str, Any]], now_ms: int | None = None) -> list[dict[str, Any]]:
    """Data > Event log cleanup, applied to routine run logs whenever they are saved. Routines stay; only the
    logs of finished runs go: older than 30 days (Delete old event logs), or past the newest 50 of one routine
    (Limit each event log). Runs still going are never touched."""
    data = place()["data"]
    if not data["deleteOldLogs"] and not data["limitLogs"]:
        return runs
    import time
    now_ms = now_ms if now_ms is not None else int(time.time() * 1000)
    keep = []
    for run in runs:
        ended = run.get("finishedAt")
        if data["deleteOldLogs"] and ended and now_ms - ended > OLD_LOG_DAYS * 86_400_000:
            continue
        keep.append(run)
    if data["limitLogs"]:
        seen: dict[str, int] = {}
        newest_first = sorted(keep, key=lambda r: r.get("finishedAt") or r.get("createdAt") or 0, reverse=True)
        drop = set()
        for run in newest_first:
            if not run.get("finishedAt"):
                continue
            count = seen[run.get("routineId", "")] = seen.get(run.get("routineId", ""), 0) + 1
            if count > LOGS_PER_ROUTINE:
                drop.add(id(run))
        keep = [run for run in keep if id(run) not in drop]
    return keep


__all__ = ["DEFAULTS", "tidy_run_logs", "PlaceError", "PlaceStore", "about_you_block", "group_turn_seconds", "new_bot_reasoning",
           "place", "place_store", "tool_seconds"]
