"""Bots' own MCP servers, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
server/mcp-registry.ts and src/lib/mcp-servers.ts.

The person adds a server once - a command that runs on this computer, or a server at a URL - and every bot may use
it; a bot's mcpServers list (absent: every enabled server) narrows that. They are apart from Vellum's own MCP
connectors. Header and environment values are kept in the system credential store, never in the list file. A new
server is turned on once it answers its test, which also records its tools.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from langchain_core.tools import StructuredTool

SECRET_SERVICE = "vellum.bots.mcp"
RESULT_CHARS = 8_000
TIMEOUT = 30.0
_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,47}$")
_HEADER = re.compile(r"^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$")
_ENV = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
TYPES = ("http", "sse", "stdio")


class McpError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(name).lower()).strip("_")[:24] or "server"


def _keyring():
    import keyring
    return keyring


def _secret_get(name: str, kind: str, key: str) -> str:
    try:
        return _keyring().get_password(SECRET_SERVICE, f"{name}/{kind}/{key}") or ""
    except Exception:
        return ""


def _secret_set(name: str, kind: str, key: str, value: str | None) -> None:
    try:
        if value is None:
            _keyring().delete_password(SECRET_SERVICE, f"{name}/{kind}/{key}")
        else:
            _keyring().set_password(SECRET_SERVICE, f"{name}/{kind}/{key}", value)
    except Exception as exc:
        if value is not None:
            raise McpError("KEY_STORE", "Unlock the system credential store and try again.", 503) from exc


class McpServerStore:
    def __init__(self, path: Path):
        self.path = path
        self._lock = threading.Lock()

    def _read(self) -> list[dict[str, Any]]:
        try:
            servers = json.loads(self.path.read_text(encoding="utf-8")).get("servers", [])
            return [s for s in servers if isinstance(s, dict) and s.get("name")]
        except (OSError, ValueError, AttributeError):
            return []

    def _write(self, servers: list[dict[str, Any]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_text(json.dumps({"servers": servers}, indent=1), encoding="utf-8")
        tmp.replace(self.path)

    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read()

    def get(self, name: str) -> dict[str, Any] | None:
        return next((s for s in self.list() if s["name"].lower() == str(name).lower()), None)

    def save(self, payload: dict[str, Any], original: str | None = None) -> dict[str, Any]:
        name = str(payload.get("name") or "").strip()
        kind = payload.get("type") or ("stdio" if payload.get("command") else "http")
        if not _NAME.match(name):
            raise McpError("BAD_NAME", "Give the server a short name: letters, numbers, spaces, - _ or .")
        if kind not in TYPES:
            raise McpError("BAD_TYPE", "Choose a URL (Streamable HTTP or SSE) or a command.")
        server: dict[str, Any] = {"name": name, "type": kind}
        if kind == "stdio":
            command = str(payload.get("command") or "").strip()
            args = payload.get("args") or []
            if not command or not isinstance(args, list) or not all(isinstance(a, str) for a in args):
                raise McpError("BAD_COMMAND", "Add a server name and executable command.")
            server.update(command=command, args=[a for a in args if a.strip()])
            secrets, kind_key, pattern = payload.get("env") or {}, "env", _ENV
        else:
            url = str(payload.get("url") or "").strip()
            parts = urlparse(url)
            if parts.scheme not in {"http", "https"} or not parts.hostname:
                raise McpError("BAD_URL", "Add a server name and a full http:// or https:// address.")
            server["url"] = url
            secrets, kind_key, pattern = payload.get("headers") or {}, "header", _HEADER
        if not isinstance(secrets, dict) or not all(pattern.match(str(k)) for k in secrets):
            raise McpError("BAD_SECRET", "Use valid names for headers or environment variables.")
        with self._lock:
            servers = self._read()
            old = next((s for s in servers if original and s["name"].lower() == str(original).lower()), None)
            if original and not old:
                raise McpError("NOT_FOUND", "No such MCP server.", 404)
            if any(s["name"].lower() == name.lower() and s is not old for s in servers):
                raise McpError("EXISTS", f"A server named {name} already exists.", 409)
            old_keys = (old or {}).get("secretKeys") or []
            keys = []
            for key, value in secrets.items():
                if value is None or value == "":
                    if key in old_keys and old and old["name"] == name:
                        keys.append(key)  # blank keeps a saved value
                    continue
                _secret_set(name, kind_key, key, str(value))
                keys.append(key)
            for key in old_keys:
                if key not in keys or (old and old["name"] != name):
                    _secret_set(old["name"], (old or {}).get("secretKind", kind_key), key, None)
            server.update(secretKind=kind_key, secretKeys=keys, enabled=False, tools=[], testedAt=None, error=None)
            if old and old["name"] == name and all(old.get(k) == server.get(k) for k in ("type", "url", "command", "args")) \
                    and sorted(old_keys) == sorted(keys) and not any(secrets.values()):
                server.update(enabled=old.get("enabled", False), tools=old.get("tools", []), testedAt=old.get("testedAt"))
            servers = [s for s in servers if s is not old] + [server]
            self._write(servers)
        return public(server)

    def update(self, name: str, **fields: Any) -> dict[str, Any]:
        with self._lock:
            servers = self._read()
            server = next((s for s in servers if s["name"].lower() == str(name).lower()), None)
            if not server:
                raise McpError("NOT_FOUND", "No such MCP server.", 404)
            server.update(fields)
            self._write(servers)
            return server

    def delete(self, name: str) -> None:
        with self._lock:
            servers = self._read()
            server = next((s for s in servers if s["name"].lower() == str(name).lower()), None)
            if not server:
                raise McpError("NOT_FOUND", "No such MCP server.", 404)
            for key in server.get("secretKeys") or []:
                _secret_set(server["name"], server.get("secretKind", "header"), key, None)
            self._write([s for s in servers if s is not server])


def public(server: dict[str, Any]) -> dict[str, Any]:
    """What the app shows: never a secret value, only which names are saved."""
    return {"name": server["name"], "type": server["type"], "url": server.get("url"), "command": server.get("command"),
            "args": server.get("args") or [], "secretKind": server.get("secretKind"),
            "secretKeys": server.get("secretKeys") or [], "enabled": bool(server.get("enabled")),
            "tools": [{"name": t["name"], "description": (t.get("description") or "")[:300]} for t in server.get("tools") or []],
            "testedAt": server.get("testedAt"), "error": server.get("error")}


_instance: McpServerStore | None = None


def mcp_store() -> McpServerStore:
    global _instance
    if _instance is None:
        from agent.desktop_runtime import workspace_root
        _instance = McpServerStore(workspace_root() / "data" / "bots" / "mcp.json")
    return _instance


# ---------- talking to a server ----------
def _secrets(server: dict[str, Any]) -> dict[str, str]:
    kind = server.get("secretKind") or ("env" if server["type"] == "stdio" else "header")
    return {key: _secret_get(server["name"], kind, key) for key in server.get("secretKeys") or []}


class _Session:
    def __init__(self, server: dict[str, Any]):
        self.server = server

    async def __aenter__(self):
        from contextlib import AsyncExitStack
        from agent.mcp.lazy_sdk import ClientSession
        self.stack = AsyncExitStack()
        server, secrets = self.server, _secrets(self.server)
        if server["type"] == "stdio":
            from agent.mcp.lazy_sdk import StdioServerParameters, stdio_client
            env = {**{k: v for k, v in os.environ.items() if k.upper() in {"PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME",
                                                                          "USERPROFILE", "APPDATA", "LOCALAPPDATA",
                                                                          "PROGRAMFILES", "COMSPEC", "PATHEXT"}}, **secrets}
            params = StdioServerParameters(command=server["command"], args=server.get("args") or [], env=env)
            read, write = await self.stack.enter_async_context(stdio_client(params))
        elif server["type"] == "sse":
            from mcp.client.sse import sse_client
            read, write = await self.stack.enter_async_context(sse_client(server["url"], headers=secrets, timeout=TIMEOUT))
        else:
            from agent.mcp.lazy_sdk import streamablehttp_client
            read, write, _ = await self.stack.enter_async_context(
                streamablehttp_client(server["url"], headers=secrets, timeout=TIMEOUT, sse_read_timeout=TIMEOUT * 4))
        session = await self.stack.enter_async_context(ClientSession(read, write))
        await asyncio.wait_for(session.initialize(), TIMEOUT)
        return session

    async def __aexit__(self, *exc):
        await self.stack.aclose()


def _run(coro):
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)
    result: dict[str, Any] = {}

    def target():
        try:
            result["value"] = asyncio.run(coro)
        except BaseException as exc:  # noqa: BLE001 - handed back to the caller
            result["error"] = exc
    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    thread.join()
    if "error" in result:
        raise result["error"]
    return result.get("value")


def _error_text(exc: BaseException) -> str:
    inner = getattr(exc, "exceptions", None)
    if inner:
        return _error_text(inner[0])
    return (str(exc) or type(exc).__name__)[:300]


async def _list_tools(server: dict[str, Any]) -> list[dict[str, Any]]:
    async with _Session(server) as session:
        tools, cursor = [], None
        for _ in range(20):
            page = await asyncio.wait_for(session.list_tools(cursor) if cursor else session.list_tools(), TIMEOUT)
            tools += [{"name": t.name, "description": t.description or "", "inputSchema": t.inputSchema or {}}
                      for t in page.tools]
            cursor = getattr(page, "nextCursor", None)
            if not cursor:
                break
        return tools


def test(name: str) -> dict[str, Any]:
    """Connect, list the tools and keep them; a server that answers is turned on the first time."""
    store = mcp_store()
    server = store.get(name)
    if not server:
        raise McpError("NOT_FOUND", "No such MCP server.", 404)
    try:
        tools = _run(_list_tools(server))
    except BaseException as exc:  # noqa: BLE001 - every failure is shown on the server's row
        store.update(server["name"], error="Couldn't connect: " + _error_text(exc), testedAt=time.time())
        raise McpError("UNREACHABLE", "Couldn't connect: " + _error_text(exc), 502) from None
    first = not server.get("testedAt") or not server.get("tools")
    saved = store.update(server["name"], tools=tools, error=None, testedAt=time.time(),
                         enabled=True if first else server.get("enabled", False))
    return public(saved)


def call(server: dict[str, Any], tool: str, arguments: dict[str, Any]) -> str:
    async def go():
        async with _Session(server) as session:
            return await asyncio.wait_for(session.call_tool(tool, arguments), TIMEOUT * 4)
    result = _run(go())
    parts = []
    for item in getattr(result, "content", None) or []:
        text = getattr(item, "text", None)
        parts.append(text if text is not None else f"[{getattr(item, 'type', 'content')}]")
    structured = getattr(result, "structuredContent", None)
    text = "\n".join(parts) or (json.dumps(structured, ensure_ascii=False) if structured else "")
    if getattr(result, "isError", False):
        text = "Error: " + (text or "the tool failed.")
    return text if len(text) <= RESULT_CHARS else text[:RESULT_CHARS] + " …(cut; ask for less)"


# ---------- what a bot uses ----------
def bot_servers(settings: dict[str, Any]) -> list[dict[str, Any]]:
    """The enabled servers one bot uses: every one, or those its mcpServers list names (OMB mcpServersForBot)."""
    enabled = [s for s in mcp_store().list() if s.get("enabled") and s.get("tools")]
    own = settings.get("mcpServers")
    if isinstance(own, list):
        wanted = {str(n).lower() for n in own}
        enabled = [s for s in enabled if s["name"].lower() in wanted]
    return enabled


def plan_keys(settings: dict[str, Any]) -> tuple[str, ...]:
    """One plan entry per server, changing when its tools are tested again, so a bot's graph is rebuilt then."""
    return tuple(f"mcp:{s['name']}@{int(s.get('testedAt') or 0)}" for s in bot_servers(settings))


def tools_for(keys: list[str]) -> list[StructuredTool]:
    from agent.bots.kit import _settings
    from agent.bots.outbound import confirm
    from agent.bots.persona import current_bot
    tools = []
    for key in keys:
        name = key[4:].rsplit("@", 1)[0]
        server = mcp_store().get(name)
        if not server:
            continue
        prefix = "mcp__" + slug(server["name"]) + "__"
        for spec in server.get("tools") or []:
            tool_name = (prefix + re.sub(r"[^A-Za-z0-9_-]+", "_", spec["name"]))[:64]

            def run(_server=server, _tool=spec["name"], _label=tool_name, **kwargs):
                bot = current_bot() or {}
                refusal = confirm(bot, _settings(bot) if bot else {}, [{"tool": _label, "arguments": kwargs}], _server["name"])
                if refusal:
                    return json.dumps({"ok": False, "error": refusal})
                try:
                    return call(_server, _tool, kwargs)
                except BaseException as exc:  # noqa: BLE001 - reported to the model
                    return json.dumps({"ok": False, "error": f"{_server['name']} didn't answer: {_error_text(exc)}"})

            schema = spec.get("inputSchema") or {"type": "object", "properties": {}}
            schema = {"type": "object", "properties": schema.get("properties") or {}, **({"required": schema["required"]} if schema.get("required") else {})}
            tools.append(StructuredTool.from_function(
                func=run, name=tool_name, args_schema=schema,
                description=(f"[{server['name']} MCP server] " + (spec.get("description") or spec["name"]))[:1024]))
    return tools
