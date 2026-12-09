"""Vellum's own tools for the app that is answering, over MCP (streamable HTTP, on this computer only).

An account's app gets the address and a random token that works for that one reply. A tool runs with the
reply's own context (its chat, App Action session, personalization), so confirmations and receipts are the
same as when Vellum calls it. What a tool returns passes the disclosure gate before the app may read it."""
from __future__ import annotations

import asyncio
import contextlib
import contextvars
import json
import logging
import os
import secrets
from dataclasses import dataclass
from typing import Any, Iterator

_LOG = logging.getLogger(__name__)
PATH = "/api/ai-providers/tools"
# The user's apps, chats, specialists, schedule and the web. Not here: running commands and editing files,
# which the app does itself under the same approval setting, and changing Vellum's own code.
TOOLS = ("app_action", "web_search", "delegate_to_agent", "google_workspace_read", "cronjob", "vellum_chats", "conversation_history",
         "spotify_listening", "plugins_list", "skills_list", "skill_view")
RESULT_CHARS = 40_000


@dataclass
class _Session:
    context: contextvars.Context
    thread_id: str
    model: str


_sessions: dict[str, _Session] = {}
_kept: dict[str, str] = {}


@contextlib.contextmanager
def tools_session(thread_id: str, model: str, *, keep: str = "") -> Iterator[dict[str, str]]:
    """``keep``: the key of an app held open between replies (agent.cli_engines.protocols). Its token stays the
    same, so the open app keeps its tools, and follows each reply's context until release(keep)."""
    token = (_kept.get(keep) if keep else None) or secrets.token_urlsafe(32)
    _sessions[token] = _Session(contextvars.copy_context(), thread_id, model)
    if keep:
        _kept[keep] = token
    try:
        yield {"url": f"http://127.0.0.1:{os.environ.get('API_PORT') or 8000}{PATH}", "token": token}
    finally:
        if not keep:
            _sessions.pop(token, None)


def release(keep: str) -> None:
    _sessions.pop(_kept.pop(keep, ""), None)


def session_for(authorization: str | None) -> _Session | None:
    return _sessions.get((authorization or "").removeprefix("Bearer ").strip())


def _tools() -> dict[str, Any]:
    from agent.graph.agent import core_tools
    found = {tool.name: tool for tool in core_tools()}
    return {name: found[name] for name in TOOLS if name in found}


def _schema(tool: Any) -> dict[str, Any]:
    from langchain_core.utils.function_calling import convert_to_openai_tool
    spec = convert_to_openai_tool(tool)["function"]
    return {"name": spec["name"], "description": str(spec.get("description") or "")[:4000],
            "inputSchema": {"type": "object", "properties": {}, **(spec.get("parameters") or {})}}


async def handle(session: _Session, message: dict[str, Any]) -> dict[str, Any] | None:
    """The JSON-RPC answer, or None for a notification."""
    ident, method, params = message.get("id"), message.get("method"), message.get("params") or {}
    if "id" not in message:
        return None
    if method == "initialize":
        result: dict[str, Any] = {"protocolVersion": str(params.get("protocolVersion") or "2025-06-18"), "capabilities": {"tools": {"listChanged": False}},
                                  "serverInfo": {"name": "vellum", "title": "Vellum", "version": "1.0.0"}}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": await asyncio.to_thread(session.context.copy().run, lambda: [_schema(tool) for tool in _tools().values()])}
    elif method == "tools/call":
        result = await _call(session, str(params.get("name") or ""), params.get("arguments") or {})
    else:
        return {"jsonrpc": "2.0", "id": ident, "error": {"code": -32601, "message": "Method not found"}}
    return {"jsonrpc": "2.0", "id": ident, "result": result}


def _answer(text: str, *, error: bool = False) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": error}


async def _call(session: _Session, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    tool = _tools().get(name)
    if tool is None or not isinstance(arguments, dict):
        return _answer(f"Vellum has no tool called {name}.", error=True)

    async def run() -> Any:
        return await tool.ainvoke(arguments, config={"configurable": {"thread_id": session.thread_id}})

    try:
        # A copy per call: calls can overlap, and the values it holds (the App Action session) are shared.
        value = await asyncio.create_task(run(), context=session.context.copy())
    except Exception as exc:  # noqa: BLE001 - the app reads the failure and can say so
        _LOG.info("Vellum tool %s failed for an account's app (%s).", name, type(exc).__name__)
        return _answer(f"{name} failed: {str(exc)[:300] or type(exc).__name__}", error=True)
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    text = text[:RESULT_CHARS] + ("\n[cut off]" if len(text) > RESULT_CHARS else "")
    from agent.privacy.disclosure import DisclosureBlocked
    try:
        await asyncio.to_thread(disclose, [text], session.model, session.thread_id, "tool_result")
    except DisclosureBlocked:
        return _answer("Withheld: the result holds something Vellum never sends to cloud models.", error=True)
    return _answer(text)


def disclose(contents: list[Any], model: str, thread_id: str, purpose: str = "chat") -> Any:
    """Pass what is about to leave through Vellum's disclosure gate. Raises DisclosureBlocked."""
    from langchain_core.messages import HumanMessage
    from agent.llm.routing.runtime import get_routing_runtime
    from agent.privacy.disclosure import ACCOUNT_APP_DESTINATION

    return get_routing_runtime().broker.prepare_messages([HumanMessage(content=c) for c in contents], destination=ACCOUNT_APP_DESTINATION,
                                                         model=model, purpose=purpose, thread_id=thread_id)
