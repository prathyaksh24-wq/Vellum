"""Bots' connected apps through Composio, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot
contributors), kept apart from Vellum's own Plugins and their sign-ins.

The key is a Composio consumer key (ck_...), kept in the system credential store. It speaks only to Composio Connect's
MCP server (https://connect.composio.dev/mcp, header x-consumer-api-key), so the connections live in the person's own
Composio account, not in Vellum: bots start with nothing connected, as a new user would. One set of connections
serves every bot; each bot's settings (apps, appsOnly) choose which of them it may use.
"""
from __future__ import annotations

import json
import os
import threading
import time
import webbrowser
from typing import Any
from urllib.parse import urlparse

import httpx
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field

KEY_SERVICE, KEY_ACCOUNT = "vellum.bots.composio", "api-key"
MCP_URL = os.environ.get("VELLUM_BOTS_COMPOSIO_MCP", "https://connect.composio.dev/mcp")
RESULT_CHARS = 12_000
STATUS_TTL = 20.0

# OpenMausBot's curated cards (composio.ts CURATED), plus apps Vellum users reach for. Logos ship with the app
# (assets/plugins); the rest show their initial, so opening the page makes no logo requests.
CATALOG: list[dict[str, Any]] = [
    {"slug": "gmail", "label": "Gmail", "blurb": "Read and send email", "category": "Communication", "logo": "gmail.svg"},
    {"slug": "googlecalendar", "label": "Google Calendar", "blurb": "Read and create events", "category": "Productivity", "logo": "googlecalendar.svg"},
    {"slug": "googledrive", "label": "Google Drive", "blurb": "Browse and manage files", "category": "Files", "logo": "googledrive.png"},
    {"slug": "googledocs", "label": "Google Docs", "blurb": "Read and write documents", "category": "Productivity", "logo": None},
    {"slug": "googlesheets", "label": "Google Sheets", "blurb": "Read and update spreadsheets", "category": "Productivity", "logo": None},
    {"slug": "slack", "label": "Slack", "blurb": "Post updates and read channels", "category": "Communication", "logo": "slack.png"},
    {"slug": "github", "label": "GitHub", "blurb": "Issues, pull requests, and code", "category": "Developer tools", "logo": "github.png"},
    {"slug": "notion", "label": "Notion", "blurb": "Pages and databases", "category": "Productivity", "logo": "notion.png"},
    {"slug": "linear", "label": "Linear", "blurb": "Issues and project tracking", "category": "Developer tools", "logo": "linear.png"},
    {"slug": "twitter", "label": "X (Twitter)", "blurb": "Post and read on X", "category": "Social", "logo": "x.svg"},
    {"slug": "youtube", "label": "YouTube", "blurb": "Videos, playlists and channels", "category": "Social", "logo": "youtube.svg"},
    {"slug": "reddit", "label": "Reddit", "blurb": "Browse and post", "category": "Social", "logo": None},
    {"slug": "discord", "label": "Discord", "blurb": "Messages and channels", "category": "Communication", "logo": "discord.svg"},
    {"slug": "spotify", "label": "Spotify", "blurb": "Playback and playlists", "category": "Entertainment", "logo": "spotify.svg"},
    {"slug": "outlook", "label": "Outlook", "blurb": "Mail and calendar", "category": "Communication", "logo": None},
    {"slug": "jira", "label": "Jira", "blurb": "Issues and sprints", "category": "Developer tools", "logo": "jira.svg"},
    {"slug": "sentry", "label": "Sentry", "blurb": "Errors and alerts", "category": "Developer tools", "logo": "sentry.svg"},
    {"slug": "posthog", "label": "PostHog", "blurb": "Analytics, feature flags, experiments", "category": "Analytics", "logo": None},
    {"slug": "hubspot", "label": "HubSpot", "blurb": "CRM search & updates", "category": "Sales and CRM", "logo": "hubspot.svg"},
    {"slug": "salesforce", "label": "Salesforce", "blurb": "CRM records and reports", "category": "Sales and CRM", "logo": None},
    {"slug": "asana", "label": "Asana", "blurb": "Tasks and projects", "category": "Productivity", "logo": "asana.svg"},
    {"slug": "trello", "label": "Trello", "blurb": "Boards and cards", "category": "Productivity", "logo": None},
    {"slug": "todoist", "label": "Todoist", "blurb": "Tasks and projects", "category": "Productivity", "logo": "todoist.svg"},
    {"slug": "clickup", "label": "ClickUp", "blurb": "Tasks and docs", "category": "Productivity", "logo": "clickup.png"},
    {"slug": "dropbox", "label": "Dropbox", "blurb": "Files and folders", "category": "Files", "logo": "dropbox.svg"},
    {"slug": "airtable", "label": "Airtable", "blurb": "Bases and records", "category": "Productivity", "logo": "airtable.svg"},
    {"slug": "figma", "label": "Figma", "blurb": "Files and comments", "category": "Design", "logo": "figma.svg"},
    {"slug": "stripe", "label": "Stripe", "blurb": "Payments and customers", "category": "Finance", "logo": "stripe.svg"},
    {"slug": "shopify", "label": "Shopify", "blurb": "Orders and products", "category": "Finance", "logo": "shopify.svg"},
    {"slug": "supabase", "label": "Supabase", "blurb": "Databases and projects", "category": "Developer tools", "logo": "supabase.svg"},
    {"slug": "zapier", "label": "Zapier", "blurb": "Connect 9,000+ apps", "category": "Automation", "logo": None},
]
_BY_SLUG = {card["slug"]: card for card in CATALOG}


class AppsError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def canonical(slug: str) -> str:
    """Composio's slug is twitter; people and models may say x."""
    value = "".join(ch for ch in str(slug or "").strip().lower() if ch.isalnum() or ch == "_")
    return "twitter" if value == "x" else value


def card(slug: str) -> dict[str, Any]:
    slug = canonical(slug)
    return dict(_BY_SLUG.get(slug) or {"slug": slug, "label": slug.replace("_", " ").title(), "blurb": "",
                                         "category": "Other", "logo": None})


# ---------- the key ----------
def _keyring():
    import keyring
    return keyring


def get_key() -> str | None:
    if os.environ.get("VELLUM_BOTS_COMPOSIO_KEY"):
        return os.environ["VELLUM_BOTS_COMPOSIO_KEY"].strip()
    try:
        return _keyring().get_password(KEY_SERVICE, KEY_ACCOUNT) or None
    except Exception:
        return None


def save_key(key: str) -> None:
    key = str(key or "").strip()
    if not key.startswith("ck_") or len(key) < 12 or any(ch.isspace() for ch in key):
        raise AppsError("BAD_KEY", "Paste the Composio key that starts with ck_ (composio.dev, For You, AI clients).")
    _call("COMPOSIO_MANAGE_CONNECTIONS", {"toolkits": [{"name": "gmail", "action": "list"}]}, key=key)
    try:
        _keyring().set_password(KEY_SERVICE, KEY_ACCOUNT, key)
    except Exception as exc:
        raise AppsError("KEY_STORE", "Unlock the system credential store and try again.", 503) from exc
    connections().clear()


def forget_key() -> None:
    try:
        _keyring().delete_password(KEY_SERVICE, KEY_ACCOUNT)
    except Exception:
        pass
    connections().clear()


# ---------- Composio Connect over MCP ----------
def _rpc(client: httpx.Client, key: str, body: dict[str, Any]) -> dict[str, Any]:
    from agent.bots.place import tool_seconds  # You and your bots > Limits > Tool time limit
    response = client.post(MCP_URL, json=body, timeout=max(30.0, tool_seconds()), headers={
        "x-consumer-api-key": key, "content-type": "application/json",
        "accept": "application/json, text/event-stream"})
    if response.status_code in (401, 403):
        raise AppsError("BAD_KEY", "Composio didn't accept the key. Paste it again in Bots Settings, Plugins.", 401)
    if response.status_code >= 400:
        raise AppsError("UNREACHABLE", f"Composio answered HTTP {response.status_code}.", 502)
    text = response.text
    if "data:" in text:
        text = "\n".join(line[5:].strip() for line in text.splitlines() if line.startswith("data:"))
    try:
        return json.loads(text)
    except ValueError as exc:
        raise AppsError("UNREACHABLE", "Composio sent an answer Vellum couldn't read.", 502) from exc


def _call(name: str, arguments: dict[str, Any], *, key: str | None = None) -> Any:
    key = key or get_key()
    if not key:
        raise AppsError("NO_KEY", "Connected apps for bots aren't set up yet. Add your Composio key in Bots Settings, Plugins.", 409)
    try:
        with httpx.Client() as client:
            frame = _rpc(client, key, {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                       "params": {"name": name, "arguments": arguments}})
    except httpx.HTTPError as exc:
        raise AppsError("UNREACHABLE", "Couldn't reach Composio just now.", 502) from exc
    if frame.get("error"):
        raise AppsError("COMPOSIO", str(frame["error"].get("message") or frame["error"]), 502)
    result = frame.get("result") or {}
    text = "".join(part.get("text", "") for part in result.get("content") or [] if part.get("type") == "text")
    try:
        data = json.loads(text)
    except ValueError:
        data = text
    if result.get("isError") or (isinstance(data, dict) and data.get("successful") is False):
        message = data.get("error") if isinstance(data, dict) else data
        raise AppsError("COMPOSIO", str(message or "Composio refused the request.")[:500], 502)
    return data


# ---------- connections ----------
def _accounts(entry: dict[str, Any]) -> list[dict[str, Any]]:
    accounts = []
    for account in entry.get("accounts") or []:
        if isinstance(account, dict):
            accounts.append({"id": str(account.get("id") or account.get("account_id") or ""),
                             "alias": account.get("alias") or account.get("name") or "",
                             "status": str(account.get("status") or "").upper()})
    return accounts


class Connections:
    """What is connected, read from Composio and kept for a few seconds; the slugs ever connected are remembered so
    an app outside the catalog is still listed."""

    def __init__(self):
        self._lock = threading.Lock()
        self._status: dict[str, dict[str, Any]] = {}
        self._at = 0.0

    def clear(self) -> None:
        with self._lock:
            self._status, self._at = {}, 0.0

    def _known_path(self):
        from agent.desktop_runtime import workspace_root
        return workspace_root() / "data" / "bots" / "apps.json"

    def known(self) -> list[str]:
        try:
            return [canonical(s) for s in json.loads(self._known_path().read_text(encoding="utf-8")).get("known", [])]
        except (OSError, ValueError, AttributeError):
            return []

    def remember(self, slug: str) -> None:
        known = self.known()
        if slug not in known and slug not in _BY_SLUG:
            path = self._known_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({"known": known + [slug]}, indent=1), encoding="utf-8")

    def status(self, fresh: bool = False) -> dict[str, dict[str, Any]]:
        with self._lock:
            if not fresh and self._status and time.monotonic() - self._at < STATUS_TTL:
                return dict(self._status)
        slugs = list(dict.fromkeys([c["slug"] for c in CATALOG] + self.known()))
        data = _call("COMPOSIO_MANAGE_CONNECTIONS", {"toolkits": [{"name": s, "action": "list"} for s in slugs]})
        results = (data.get("data") or {}).get("results") or {} if isinstance(data, dict) else {}
        status = {}
        for slug in slugs:
            accounts = _accounts(results.get(slug) or {})
            status[slug] = {"connected": any(a["status"] == "ACTIVE" for a in accounts),
                            "pending": any(a["status"] in {"INITIATED", "INITIALIZING", "PENDING"} for a in accounts),
                            "accounts": accounts}
        with self._lock:
            self._status, self._at = status, time.monotonic()
        return dict(status)

    def connected(self) -> list[str]:
        try:
            return [slug for slug, s in self.status().items() if s["connected"]]
        except AppsError:
            return []


_CONNECTIONS = Connections()


def connections() -> Connections:
    return _CONNECTIONS


def _trusted(url: str) -> bool:
    parts = urlparse(url)
    return parts.scheme == "https" and (parts.hostname or "").rstrip(".").endswith("composio.dev")


def _find_url(value: Any) -> str | None:
    if isinstance(value, dict):
        for key in ("redirect_url", "redirectUrl", "url", "auth_url"):
            if isinstance(value.get(key), str) and value[key].startswith("https://"):
                return value[key]
        for item in value.values():
            found = _find_url(item)
            if found:
                return found
    if isinstance(value, list):
        for item in value:
            found = _find_url(item)
            if found:
                return found
    return None


def connect(slug: str, *, open_browser: bool = True) -> dict[str, Any]:
    slug = canonical(slug)
    if not slug:
        raise AppsError("BAD_APP", "Choose an app to connect.")
    data = _call("COMPOSIO_MANAGE_CONNECTIONS", {"toolkits": [{"name": slug, "action": "add"}]})
    results = (data.get("data") or {}).get("results") or {} if isinstance(data, dict) else {}
    url = _find_url(results.get(slug) or results or data)
    if not url or not _trusted(url):
        raise AppsError("NO_LINK", f"Composio didn't return a sign-in page for {card(slug)['label']}.", 502)
    connections().remember(slug)
    connections().clear()
    opened = False
    if open_browser:
        try:
            opened = bool(webbrowser.open(url))
        except Exception:
            opened = False
    return {"slug": slug, "url": url, "opened": opened}


def disconnect(slug: str) -> dict[str, Any]:
    slug = canonical(slug)
    accounts = connections().status(fresh=True).get(slug, {}).get("accounts") or []
    ids = [a["id"] for a in accounts if a["id"]]
    if ids:
        _call("COMPOSIO_MANAGE_CONNECTIONS", {"toolkits": [{"name": slug, "action": "remove", "account_id": i} for i in ids]})
    connections().clear()
    return {"slug": slug, "removed": len(ids)}


def overview(fresh: bool = False) -> dict[str, Any]:
    key = get_key()
    out: dict[str, Any] = {"keySaved": bool(key), "apps": [], "error": None}
    status: dict[str, dict[str, Any]] = {}
    if key:
        try:
            status = connections().status(fresh=fresh)
        except AppsError as exc:
            out["error"] = exc.message
    for slug in dict.fromkeys([c["slug"] for c in CATALOG] + connections().known()):
        s = status.get(slug) or {"connected": False, "pending": False, "accounts": []}
        out["apps"].append({**card(slug), **s})
    return out


# ---------- what a bot may use ----------
def bot_apps(settings: dict[str, Any]) -> list[str]:
    """The connected apps one bot may use: all of them, or the ones its appsOnly list names."""
    if not settings.get("apps"):
        return []
    connected = connections().connected()
    only = settings.get("appsOnly")
    if isinstance(only, list):
        connected = [slug for slug in connected if slug in {canonical(s) for s in only}]
    if "email" in (settings.get("toolsOff") or []):
        connected = [slug for slug in connected if slug not in {"gmail", "outlook"}]
    return connected


def _tool_app(tool_slug: str, apps: list[str]) -> str | None:
    upper = str(tool_slug or "").upper()
    return next((app for app in sorted(apps, key=len, reverse=True) if upper.startswith(app.upper() + "_")), None)


def _trim(data: Any) -> str:
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False)
    return text if len(text) <= RESULT_CHARS else text[:RESULT_CHARS] + " …(cut; ask for less)"


def _current_apps() -> tuple[dict[str, Any] | None, list[str]]:
    from agent.bots.kit import _settings
    from agent.bots.persona import current_bot
    bot = current_bot()
    return bot, (bot_apps(_settings(bot)) if bot else [])


def _confirm_sends(bot: dict[str, Any] | None, items: list[Any], apps: list[str]) -> str | None:
    """A send among these calls waits for the person (agent/bots/outbound.py)."""
    from agent.bots.kit import _settings
    from agent.bots.outbound import confirm
    if not bot:
        return None
    labels = sorted({card(_tool_app(t.tool_slug, apps) or "")["label"] for t in items})
    return confirm(bot, _settings(bot), [{"tool": t.tool_slug, "arguments": t.arguments} for t in items],
                   " and ".join(label for label in labels if label))


class _FindInput(BaseModel):
    use_case: str = Field(description="What you want to do, in plain English, naming the app (e.g. 'list my unread Gmail emails').")
    known_fields: str = Field(default="", description="Short key:value pairs you already know, comma-separated (e.g. 'channel_name:general').")
    session_id: str = Field(default="", description="The session id from an earlier apps_find, if any.")


class _SchemaInput(BaseModel):
    tool_slugs: list[str] = Field(description="Tool slugs apps_find returned.")
    session_id: str = Field(default="")


class _RunItem(BaseModel):
    tool_slug: str = Field(description="A tool slug apps_find returned, e.g. GMAIL_FETCH_EMAILS.")
    arguments: dict[str, Any] = Field(default_factory=dict, description="Exactly the arguments the tool's schema asks for.")
    account: str = Field(default="", description="Which account, when the app has more than one (alias or id).")


class _RunInput(BaseModel):
    tools: list[_RunItem] = Field(description="Independent tool calls to run together (up to 10).", max_length=10)
    session_id: str = Field(default="")


def app_tools() -> list[StructuredTool]:
    def find(use_case: str, known_fields: str = "", session_id: str = "") -> str:
        bot, apps = _current_apps()
        if not apps:
            return json.dumps({"ok": False, "error": "You have no connected apps. The user can connect one in Bots "
                               "Settings, Plugins, and switch it on in your settings, Access."})
        query: dict[str, Any] = {"use_case": use_case}
        if known_fields:
            query["known_fields"] = known_fields
        args: dict[str, Any] = {"queries": [query]}
        if session_id:
            args["session"] = {"id": session_id}
        try:
            data = _call("COMPOSIO_SEARCH_TOOLS", args)
        except AppsError as exc:
            return json.dumps({"ok": False, "error": exc.message})
        return _trim({"your_apps": apps, "note": "Only tools of your_apps will run.", "result": data})

    def schemas(tool_slugs: list[str], session_id: str = "") -> str:
        _, apps = _current_apps()
        slugs = [s for s in tool_slugs if _tool_app(s, apps)]
        if not slugs:
            return json.dumps({"ok": False, "error": "None of those tools belong to your apps: " + ", ".join(apps or ["none"])})
        args: dict[str, Any] = {"tool_slugs": slugs}
        if session_id:
            args["session_id"] = session_id
        try:
            return _trim(_call("COMPOSIO_GET_TOOL_SCHEMAS", args))
        except AppsError as exc:
            return json.dumps({"ok": False, "error": exc.message})

    def run(tools: list[_RunItem], session_id: str = "") -> str:
        bot, apps = _current_apps()
        items = [t if isinstance(t, _RunItem) else _RunItem(**t) for t in tools]
        refused = [t.tool_slug for t in items if not _tool_app(t.tool_slug, apps)]
        if refused:
            return json.dumps({"ok": False, "error": "Not one of your apps (" + ", ".join(apps or ["none"]) + "): "
                               + ", ".join(refused) + ". Ask the user to switch it on in your settings, Access."})
        refusal = _confirm_sends(bot, items, apps)
        if refusal:
            return json.dumps({"ok": False, "error": refusal})
        args: dict[str, Any] = {"tools": [{"tool_slug": t.tool_slug, "arguments": t.arguments,
                                           **({"account": t.account} if t.account else {})} for t in items]}
        if session_id:
            args["session_id"] = session_id
        try:
            return _trim(_call("COMPOSIO_MULTI_EXECUTE_TOOL", args))
        except AppsError as exc:
            return json.dumps({"ok": False, "error": exc.message})

    return [
        StructuredTool.from_function(find, name="apps_find", args_schema=_FindInput, description=(
            "Find the tools for a task in your connected apps (Gmail, Slack, GitHub, ...). Call this first; it returns "
            "tool slugs, a plan and pitfalls. Only your own connected apps are listed in your_apps.")),
        StructuredTool.from_function(schemas, name="apps_tool_schemas", args_schema=_SchemaInput, description=(
            "Get the exact input schema of tools apps_find returned, before running them.")),
        StructuredTool.from_function(run, name="apps_run", args_schema=_RunInput, description=(
            "Run tools of your connected apps with schema-exact arguments. Independent calls can go together. "
            "Sending, posting or deleting acts for the user: do it only when they asked for it. A send may wait for "
            "the user's approval; if they don't approve, nothing is sent.")),
    ]
