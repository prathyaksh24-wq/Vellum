"""How much of each AI app's plan limits is used: Claude Code's session and weekly windows, Codex's
5-hour and weekly windows. Read from the same usage endpoints the apps themselves use, with the
sign-in token they keep on this computer. Approach after OpenMausBot's server/plan-usage.ts
(Apache-2.0). Tokens stay in the request header only; results carry percentages and reset times.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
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


_AGY_WINDOWS = {
    "5h": ("5-hour window", "5-hour"),
    "5_hour": ("5-hour window", "5-hour"),
    "five_hour": ("5-hour window", "5-hour"),
    "24h": ("Daily window", "daily"),
    "daily": ("Daily window", "daily"),
    "7d": ("This week", "weekly"),
    "weekly": ("This week", "weekly"),
    "seven_day": ("This week", "weekly"),
}


def parse_antigravity(body: Any) -> tuple[list[dict[str, Any]], str | None]:
    """Parse `agy usage --json` output into (windows, error)."""
    if isinstance(body, str):
        try:
            body = json.loads(body.strip())
        except ValueError:
            return [], "Couldn't read Antigravity usage right now."
    root = body if isinstance(body, dict) else {}
    if root.get("status") != "SUCCESS":
        return [], "Couldn't read Antigravity usage right now."
    groups = ((root.get("command") or {}).get("data") or {}).get("groups") or []
    if not isinstance(groups, list):
        return [], "Antigravity did not return usable quota information."
    if groups and all(not (g.get("buckets") or []) for g in groups if isinstance(g, dict)) and any(
        isinstance(g, dict) and isinstance(g.get("description"), str) and "contact your administrator for usage details" in g["description"].lower()
        for g in groups
    ):
        return [], "Google does not report remaining quota for this account. Ask your administrator for usage details."
    windows: list[dict[str, Any]] = []
    for group in groups:
        if not isinstance(group, dict):
            continue
        group_name = re.sub(r"^(gemini|claude and gpt)\s+models$", r"\1", str(group.get("name") or "").strip(), flags=re.I)
        for bucket in group.get("buckets") or []:
            if not isinstance(bucket, dict):
                continue
            rem = bucket.get("remaining_fraction")
            if not isinstance(rem, (int, float)):
                continue
            bid = str(bucket.get("id") or "")
            base = group_name or ("Gemini" if bid.startswith("gemini-") else "Claude and GPT" if bid.startswith("3p-") else "Antigravity")
            win = _AGY_WINDOWS.get(str(bucket.get("window") or "").strip().lower())
            if win and base.casefold() == "gemini":
                label = win[0]
            else:
                suffix = win[1] if win else (str(bucket.get("name") or "").strip() or "quota")
                label = f"{base} {suffix}"
            line = _window(label, (1.0 - float(rem)) * 100.0, bucket.get("reset_time"))
            if line:
                windows.append(line)
    if not windows:
        return [], "Antigravity did not return usable quota information."
    return windows, None


def antigravity_usage(instance_id: str, *, run: Callable[..., Any] = subprocess.run,
                      now: Callable[[], float] = time.monotonic, fresh: bool = False) -> dict[str, Any]:
    cache_key = f"antigravity:{instance_id}"
    with _lock:
        cached = _cache.get(cache_key)
        if cached and not fresh and now() - cached[0] < TTL:
            return cached[1]
    from agent.cli_engines import accounts
    try:
        rec = accounts.record(instance_id)
        if accounts.driver_for(rec).id != "antigravity":
            return _result(False, error="Usage is not supported for this provider.")
        auth_method = accounts._antigravity_auth_method(rec)
        if auth_method not in ("oauth-personal", "oauth-business"):
            return _result(False, error="Usage shows for a Google account sign-in, not an API key.")
        command, _extra = accounts.find_program(instance_id, rec)
    except accounts.AccountError as exc:
        return _result(False, error=str(exc))
    profile = accounts._antigravity_profile(instance_id)
    acp_dir = profile / "antigravity-acp"
    token_name = "antigravity-oauth-token-unified" if (acp_dir / "antigravity-oauth-token-unified-session").is_file() else "antigravity-oauth-token"
    token_src = acp_dir / token_name
    if not token_src.is_file():
        return _result(False, error="Sign in to Antigravity to see its usage.")
    with tempfile.TemporaryDirectory(prefix="vellum-agy-usage-", ignore_cleanup_errors=True) as tmp:
        cli_dir = Path(tmp) / ".gemini" / "antigravity-cli"
        cli_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(token_src, cli_dir / token_name)
        if token_name.endswith("-unified"):
            (cli_dir / "antigravity-oauth-token-unified-session").write_text("", encoding="utf-8")
        from agent.cli_engines.process import child_env
        env = child_env({
            "HOME": tmp, "USERPROFILE": tmp,
            "AGY_CLI_FORCE_FILE_TOKEN_STORAGE": "1",
            "AGY_ACP_FORCE_FILE_STORAGE": "1",
            "AGY_CLI_DISABLE_AUTO_UPDATE": "true",
            "SSH_CONNECTION": os.environ.get("SSH_CONNECTION") or "127.0.0.1 0 127.0.0.1 0",
        })
        try:
            done = run([command[0], "usage", "--json"], cwd=tmp, env=env, capture_output=True, text=True, timeout=30,
                       encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.TimeoutExpired):
            return _result(False, error="Couldn't read Antigravity usage right now.")
    stderr = str(done.stderr or "")
    if done.returncode != 0:
        if "please sign in" in stderr.casefold():
            result = _result(False, error="Sign in to Antigravity to see its usage.")
        elif 'unexpected argument "usage"' in stderr.casefold():
            result = _result(False, error="Update Antigravity to view usage limits.")
        else:
            result = _result(False, error="Couldn't read Antigravity usage right now.")
    else:
        windows, err = parse_antigravity(str(done.stdout or ""))
        result = _result(not err, windows, err)
    with _lock:
        _cache[cache_key] = (now(), result)
    return result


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
