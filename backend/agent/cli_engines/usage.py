"""How much of each AI app's plan limits is used: Claude Code's session and weekly windows, Codex's
5-hour and weekly windows. Read from the same usage endpoints the apps themselves use, with the
sign-in token they keep on this computer. Approach after OpenMausBot's server/plan-usage.ts
(Apache-2.0). Tokens stay in the request header only; results carry percentages and reset times.
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable

from agent.cli_engines.detect import _read_json, home

CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage"
CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage"
TTL = 60.0
_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_lock = threading.Lock()

CLAUDE_LABELS = {"five_hour": "Current session", "seven_day": "This week", "seven_day_opus": "This week · Opus",
                 "seven_day_sonnet": "This week · Sonnet"}

Fetch = Callable[[str, dict[str, str]], tuple[int, Any]]


def _fetch(url: str, headers: dict[str, str]) -> tuple[int, Any]:
    request = urllib.request.Request(url, headers={**headers, "User-Agent": "vellum-desktop"})
    try:
        with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310 — fixed https URLs
            return response.status, json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except (OSError, ValueError):
        return 0, None


def _iso(value: Any) -> str | None:
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        seconds = value / 1000 if value > 1e12 else value
        return datetime.fromtimestamp(seconds, tz=timezone.utc).isoformat()
    return str(value)


def _window(label: str, used: Any, resets: Any) -> dict[str, Any] | None:
    try:
        percent = max(0.0, min(100.0, float(used)))
    except (TypeError, ValueError):
        return None
    return {"label": label, "used_percent": round(percent, 1), "resets_at": _iso(resets)}


def parse_claude(body: Any) -> list[dict[str, Any]]:
    root = body if isinstance(body, dict) else {}
    windows = []
    for key, label in CLAUDE_LABELS.items():
        value = root.get(key)
        if isinstance(value, dict):
            line = _window(label, value.get("utilization"), value.get("resets_at"))
            if line:
                windows.append(line)
    return windows


def parse_codex(body: Any) -> list[dict[str, Any]]:
    root = body if isinstance(body, dict) else {}
    limit = root.get("rate_limit") if isinstance(root.get("rate_limit"), dict) else {}
    windows = []
    for key in ("primary_window", "secondary_window"):
        value = limit.get(key)
        if not isinstance(value, dict):
            continue
        seconds = value.get("limit_window_seconds") or (value.get("window_minutes") or 0) * 60
        label = "5-hour window" if seconds and seconds <= 6 * 3600 else "This week" if seconds and seconds >= 6 * 86400 else "Usage window"
        line = _window(label, value.get("used_percent"), value.get("reset_at") or value.get("resets_at"))
        if line:
            windows.append(line)
    return windows


def _result(ok: bool, windows: list[dict[str, Any]] | None = None, error: str | None = None) -> dict[str, Any]:
    return {"ok": ok, "windows": windows or [], "error": error, "checked_at": datetime.now(timezone.utc).isoformat()}


def claude_usage(fetch: Fetch = _fetch) -> dict[str, Any]:
    oauth = _read_json(home() / ".claude" / ".credentials.json").get("claudeAiOauth") or {}
    token = oauth.get("accessToken")
    if not token:
        return _result(False, error="Sign in to Claude Code to see its usage.")
    status, body = fetch(CLAUDE_USAGE_URL, {"Authorization": f"Bearer {token}", "Accept": "application/json", "anthropic-beta": "oauth-2025-04-20"})
    if status in (401, 403):
        return _result(False, error="Claude Code's sign-in has ended. Open Claude Code to sign in again.")
    if status != 200 or not isinstance(body, dict):
        return _result(False, error="Couldn't reach Claude for usage right now.")
    return _result(True, parse_claude(body))


def codex_usage(fetch: Fetch = _fetch) -> dict[str, Any]:
    tokens = _read_json(home() / ".codex" / "auth.json").get("tokens") or {}
    token = tokens.get("access_token")
    if not token:
        return _result(False, error="Usage shows for a ChatGPT sign-in, not an API key.")
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    if tokens.get("account_id"):
        headers["ChatGPT-Account-Id"] = str(tokens["account_id"])
    status, body = fetch(CODEX_USAGE_URL, headers)
    if status in (401, 403):
        return _result(False, error="Codex's sign-in has ended. Run codex login to sign in again.")
    if status != 200 or not isinstance(body, dict):
        return _result(False, error="Couldn't reach ChatGPT for usage right now.")
    return _result(True, parse_codex(body))


def usage(engine: str, *, fetch: Fetch = _fetch, now: Callable[[], float] = time.monotonic, fresh: bool = False) -> dict[str, Any]:
    with _lock:
        cached = _cache.get(engine)
        if cached and not fresh and now() - cached[0] < TTL:
            return cached[1]
    result = claude_usage(fetch) if engine == "claude" else codex_usage(fetch)
    with _lock:
        _cache[engine] = (now(), result)
    return result
