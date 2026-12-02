"""Open any installed Windows app by the name the Start menu shows.

agent-desktop's ``launch`` only finds programs under System32 or an absolute
.exe path, so "ChatGPT", "Spotify" or "Calculator" made models wander the
Start menu UI, where refs go stale as it closes. Windows already keeps the
list: ``Get-StartApps`` gives every app's display name and AppUserModelID,
and ``explorer shell:AppsFolder\\<AppID>`` opens Store and desktop apps alike.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import time
from typing import Any

_CACHE: dict[str, Any] = {"at": 0.0, "apps": []}
_TTL_SECONDS = 300


def _no_window() -> dict[str, Any]:
    if os.name == "nt":
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}
    return {}


def list_start_apps(*, refresh: bool = False) -> list[dict[str, str]]:
    if os.name != "nt":
        return []
    if not refresh and _CACHE["apps"] and time.monotonic() - _CACHE["at"] < _TTL_SECONDS:
        return _CACHE["apps"]
    try:
        completed = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
             "Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=20, **_no_window())
        data = json.loads(completed.stdout or "[]")
    except (OSError, subprocess.SubprocessError, ValueError):
        return _CACHE["apps"]
    if isinstance(data, dict):
        data = [data]
    apps = [{"name": str(item.get("Name") or ""), "app_id": str(item.get("AppID") or "")}
            for item in data if isinstance(item, dict) and item.get("Name") and item.get("AppID")]
    _CACHE.update(at=time.monotonic(), apps=apps)
    return apps


def _norm(text: str) -> str:
    text = re.sub(r"\.exe$", "", str(text or "").strip(), flags=re.IGNORECASE)
    return re.sub(r"[^a-z0-9]+", " ", text.casefold()).strip()


_SKIP = re.compile(r"\b(uninstall|readme|help|documentation|release notes|website)\b", re.IGNORECASE)


def find_start_app(name: str, apps: list[dict[str, str]] | None = None) -> dict[str, str] | None:
    """Best Start-menu match for ``name``: exact, then prefix, then whole-word contains."""
    apps = [app for app in (apps if apps is not None else list_start_apps()) if not _SKIP.search(app["name"])]
    wanted = _norm(name)
    found = _match(wanted, apps)
    if found:
        return found
    # "the ChatGPT app", "calculator application", "ChatGPT desktop"
    stripped = " ".join(w for w in wanted.split() if w not in _FILLER)
    return _match(stripped, apps) if stripped and stripped != wanted else None


_FILLER = {"the", "my", "app", "apps", "application", "desktop", "program"}


def _match(wanted: str, apps: list[dict[str, str]]) -> dict[str, str] | None:
    if not wanted:
        return None
    exact = [app for app in apps if _norm(app["name"]) == wanted]
    if exact:
        return exact[0]
    prefix = sorted((app for app in apps if _norm(app["name"]).startswith(wanted + " ")), key=lambda a: len(a["name"]))
    if prefix:
        return prefix[0]
    pattern = re.compile(r"(?:^| )" + re.escape(wanted) + r"(?: |$)")
    words = sorted((app for app in apps if pattern.search(_norm(app["name"]))), key=lambda a: len(a["name"]))
    if words:
        return words[0]
    squashed = wanted.replace(" ", "")
    for app in apps:
        if _norm(app["name"]).replace(" ", "") == squashed:
            return app
    return None


def open_start_app(name: str) -> dict[str, Any]:
    """Open the matching app; returns an agent-desktop-style envelope."""
    app = find_start_app(name)
    if app is None:
        close = sorted(a["name"] for a in list_start_apps() if _norm(name)[:4] and _norm(name)[:4] in _norm(a["name"]))[:8]
        return {"ok": False, "command": "launch", "source": "vellum", "error": {
            "code": "APP_NOT_FOUND",
            "message": f"No installed app named '{name}' is in the Start menu.",
            "suggestion": ("Similar apps: " + ", ".join(close)) if close else
            "Tell the user it does not look installed, or ask for its exact name.",
            "disposition": {"delivery": "not_delivered", "retry": "safe"}}}
    try:
        subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{app['app_id']}"], **_no_window())
    except OSError as exc:
        return {"ok": False, "command": "launch", "source": "vellum", "error": {
            "code": "ACTION_FAILED", "message": f"Windows could not open {app['name']}: {exc}",
            "disposition": {"delivery": "unknown", "retry": "unsafe"}}}
    return {"ok": True, "command": "launch", "source": "vellum",
            "data": {"launched": app["name"], "app_id": app["app_id"]},
            "vellum_hint": (f"{app['name']} is opening. Give it a second, then run list-windows and use its "
                            "app_name with --app for snapshot. Do not launch it again.")}
