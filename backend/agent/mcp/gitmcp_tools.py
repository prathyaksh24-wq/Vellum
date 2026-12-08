"""GitMCP (gitmcp.io / idosal/git-mcp) wrapper.

GitMCP turns any GitHub repository's documentation and code into MCP tools.
Vellum uses the dynamic ``/docs`` endpoint, which exposes generic tools that
take owner/repo as parameters rather than baking a specific repo into the
URL.

The hosted service is open and read-only — no API key required.
"""

from __future__ import annotations

import logging
from typing import Any

from agent.mcp.lazy_sdk import ClientSession
from agent.mcp.lazy_sdk import streamablehttp_client

from agent.config import get_settings
from agent.mcp.common import content_text, run_sync, run_with_timeout, tool_names

logger = logging.getLogger(__name__)

ACTION_TO_TOOL = {
    "match": "match_common_libs_owner_repo_mapping",
    "match_library": "match_common_libs_owner_repo_mapping",
    "match_common_libs_owner_repo_mapping": "match_common_libs_owner_repo_mapping",
    "fetch_docs": "fetch_generic_documentation",
    "fetch_documentation": "fetch_generic_documentation",
    "fetch_generic_documentation": "fetch_generic_documentation",
    "search_docs": "search_generic_documentation",
    "search_documentation": "search_generic_documentation",
    "search_generic_documentation": "search_generic_documentation",
    "search_code": "search_generic_code",
    "search_generic_code": "search_generic_code",
    "fetch_url": "fetch_generic_url_content",
    "fetch_generic_url_content": "fetch_generic_url_content",
}


def plugin_status() -> dict[str, Any]:
    """Describe anonymous configuration without making a network request."""
    url = get_settings().gitmcp_mcp_url
    return {
        "id": "gitmcp", "configured": bool(url), "status": "available",
        "developer": "GitMCP contributors",
        "metadata": {
            "provider": "GitMCP", "website": "https://gitmcp.io",
            "documentation_url": "https://github.com/idosal/git-mcp#readme",
            "integration": "https://github.com/idosal/git-mcp",
            "connection": {"auth_type": "None", "anonymous": True,
                           "configured": bool(url), "connected": False,
                           "message": "Public MCP server. No sign-in or API key required."},
        },
    }


def _action_name(params: dict[str, Any]) -> str:
    return str(params.get("action") or params.get("tool") or "").strip().casefold().replace("-", "_")


def _tool_params(tool_name: str, params: dict[str, Any]) -> dict[str, Any]:
    if tool_name == "match_common_libs_owner_repo_mapping":
        library = str(params.get("library") or params.get("libraryName") or params.get("query") or "").strip()
        if not library:
            raise ValueError("GitMCP match requires a library name.")
        return {"library": library}

    if tool_name == "fetch_generic_url_content":
        url = str(params.get("url") or "").strip()
        if not url:
            raise ValueError("GitMCP fetch_url requires a url.")
        return {"url": url}

    owner = str(params.get("owner") or "").strip()
    repo = str(params.get("repo") or "").strip()
    if not owner or not repo:
        raise ValueError("GitMCP requires owner and repo.")
    tool_params: dict[str, Any] = {"owner": owner, "repo": repo}

    if tool_name in {"search_generic_documentation", "search_generic_code"}:
        query = str(params.get("query") or "").strip()
        if not query:
            raise ValueError("GitMCP search requires a query.")
        tool_params["query"] = query
        page = params.get("page")
        if tool_name == "search_generic_code" and page not in (None, "", 0):
            try:
                tool_params["page"] = int(page)
            except (TypeError, ValueError):
                pass

    return tool_params


async def _run_tool_inner(params: dict[str, Any]) -> str:
    from agent.plugins.registry import get_plugin_registry
    if not get_plugin_registry().is_enabled("gitmcp"):
        return "GitMCP is disabled. Enable it in Plugins before using repository documentation."
    action = _action_name(params)
    tool_name = ACTION_TO_TOOL.get(action)
    if tool_name is None:
        return f"Unsupported GitMCP action: {action or 'missing'}."

    try:
        call_params = _tool_params(tool_name, params)
    except ValueError as exc:
        return str(exc)

    settings = get_settings()
    timeout = settings.mcp_timeout_seconds
    async with streamablehttp_client(
        settings.gitmcp_mcp_url,
        timeout=timeout,
        sse_read_timeout=timeout,
    ) as (read, write, _get_session_id):
        async with ClientSession(read, write) as session:
            await session.initialize()
            available_tool_names = tool_names(await session.list_tools())
            if tool_name not in available_tool_names:
                return f"GitMCP server does not expose {tool_name}."
            result = await session.call_tool(tool_name, call_params)
            return content_text(result) or f"GitMCP {action} completed."


async def run_tool_async(params: dict[str, Any]) -> str:
    return await run_with_timeout(
        _run_tool_inner(params),
        timeout=get_settings().mcp_timeout_seconds,
        logger=logger,
        label="GITMCP",
    )


def run_tool(params: dict[str, Any]) -> str:
    return run_sync(run_tool_async, params, adapter_name="gitmcp_tools")
