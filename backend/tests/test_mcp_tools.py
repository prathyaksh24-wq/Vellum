import asyncio
import concurrent.futures
from types import SimpleNamespace
import sys

import pytest

from agent.tools import browser as browser_tools
from agent.mcp import apify_tools, firecrawl_tools, github_tools, obsidian_tools, browser_runtime, tavily_tools
from agent.mcp.client import McpToolRequest, run_tools_async


@pytest.fixture(autouse=True)
def close_playwright_client_after_test():
    yield
    asyncio.run(browser_runtime.shutdown_async())


class AsyncPairContext:
    async def __aenter__(self):
        return "read", "write"

    async def __aexit__(self, exc_type, exc, tb):
        return False


class AsyncStreamableHttpContext:
    async def __aenter__(self):
        return "read", "write", lambda: "test-session"

    async def __aexit__(self, exc_type, exc, tb):
        return False


class FakeSession:
    def __init__(self, *args, tools=None, text=""):
        self.tools = tools or []
        self.text = text
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, exc_type, exc, tb):
        return False

    async def initialize(self):
        return None

    async def list_tools(self):
        return SimpleNamespace(tools=[SimpleNamespace(name=name) for name in self.tools])

    async def call_tool(self, name, params):
        self.calls.append((name, params))
        return SimpleNamespace(content=[SimpleNamespace(text=self.text)])


def test_worker_shutdown_resets_dedicated_transport_before_restart(monkeypatch, tmp_path):
    class ClosedDedicatedBrowser:
        context = object()  # an open session whose own tool reports it closed

        async def tool(self, _params):
            return "Dedicated browser is closed."

        async def close(self):
            return None

    client = browser_runtime._BrowserClient()
    client._dedicated = ClosedDedicatedBrowser()
    worker = browser_runtime._BrowserWorker()
    monkeypatch.setattr(browser_runtime, "_client", client)
    monkeypatch.setattr(browser_runtime, "_worker", worker)
    monkeypatch.setattr(browser_runtime, "_mutations_allowed", lambda: True)
    opened = []

    class FreshBrowser(ClosedDedicatedBrowser):
        async def request_agent_control(self):
            opened.append(self)

        async def tool(self, params):
            return "- link @e1\n" * 400 if params["action"] == "snapshot" else "Fresh session"

    monkeypatch.setattr("agent.mcp.dedicated_browser.DedicatedBrowser", FreshBrowser)
    monkeypatch.setattr("agent.mcp.dedicated_browser.browser_readiness", lambda: (True, ""))
    monkeypatch.setattr(browser_runtime, "get_settings",
        lambda: _fake_browser_settings(browser_snapshot_budget=1000, browser_cache_dir=str(tmp_path)))

    async def exercise():
        try:
            # Closing a session keeps dedicated ownership until worker shutdown.
            assert await browser_runtime.run_tool_async({"action": "navigate", "url": "https://example.com"}) == "Dedicated browser is closed."
            assert opened == []
            await browser_runtime.shutdown_async()
            assert await browser_runtime.run_tool_async({"action": "navigate", "url": "https://example.com"}) == "Fresh session"
            assert len(opened) == 1
            assert "truncated at 1000 characters" in await browser_runtime.run_tool_async({"action": "snapshot"})
            assert len(opened) == 1 and len(list((tmp_path / "web").glob("snapshot-*.txt"))) == 1
        finally:
            await browser_runtime.shutdown_async()

    asyncio.run(exercise())


def test_apify_sanitizes_urls_asins_and_pii():
    raw = "Product ASIN B0ABCDEF12 link https://amazon.com/dp/B0ABCDEF12 contact me@example.com"

    clean = apify_tools.sanitize_apify_result(raw)

    assert "https://amazon.com" not in clean
    assert "B0ABCDEF12" not in clean
    assert "me@example.com" not in clean
    assert "[URL_REDACTED]" in clean
    assert "[ASIN_REDACTED]" in clean
    assert "[EMAIL_1]" in clean


def test_apify_tool_calls_mcp_and_returns_sanitized_result(monkeypatch, tmp_path):
    monkeypatch.setattr(apify_tools, "_managed_connection", lambda: False)
    fake_session = FakeSession(
        text="ASIN B0ABCDEF12 https://amazon.com/dp/B0ABCDEF12 seller@example.com"
    )
    seen = {}

    def fake_streamablehttp_client(url, headers=None, timeout=None, sse_read_timeout=None):
        seen.update(
            {
                "url": url,
                "headers": headers,
                "timeout": timeout,
                "sse_read_timeout": sse_read_timeout,
            }
        )
        return AsyncStreamableHttpContext()

    monkeypatch.setattr(apify_tools, "streamablehttp_client", fake_streamablehttp_client)
    monkeypatch.setattr(apify_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(apify_tools.run_tool_async({"query": "latest amazon price", "max_items": 2}))

    assert "B0ABCDEF12" not in result
    assert "seller@example.com" not in result
    assert fake_session.calls[0][0] == apify_tools.APIFY_CALL_ACTOR_TOOL
    assert fake_session.calls[0][1]["input"]["maxItems"] == 2
    assert fake_session.calls[0][1]["callOptions"]["timeout"] == 300
    assert seen["url"] == "https://mcp.apify.com"
    assert seen["headers"]["Authorization"].startswith("Bearer ")
    assert seen["timeout"] == 300
    assert seen["sse_read_timeout"] == 300


def test_apify_youtube_search_calls_configured_actor_and_parses_items(monkeypatch):
    monkeypatch.setattr(apify_tools, "_managed_connection", lambda: False)
    fake_session = FakeSession(
        text='[{"videoId":"yt1234567","title":"Arsenal analysis","url":"https://www.youtube.com/watch?v=yt1234567"}]'
    )

    monkeypatch.setattr(apify_tools, "streamablehttp_client", lambda *args, **kwargs: AsyncStreamableHttpContext())
    monkeypatch.setattr(apify_tools, "ClientSession", lambda read, write: fake_session)
    monkeypatch.setattr(
        apify_tools,
        "get_settings",
        lambda: SimpleNamespace(
            apify_mcp_url="https://mcp.apify.com",
            apify_api_token="token",
            apify_youtube_actor="youtube/test-actor",
            apify_amazon_actor="amazon/test-actor",
            mcp_timeout_seconds=300,
        ),
    )

    result = asyncio.run(apify_tools.search_youtube_videos_async("Arsenal analysis", 2))

    assert result == [
        {
            "videoId": "yt1234567",
            "title": "Arsenal analysis",
            "url": "https://www.youtube.com/watch?v=yt1234567",
        }
    ]
    assert fake_session.calls[0][0] == apify_tools.APIFY_CALL_ACTOR_TOOL
    assert fake_session.calls[0][1]["actor"] == "youtube/test-actor"
    assert fake_session.calls[0][1]["input"]["maxItems"] == 2
    assert "Arsenal analysis" in fake_session.calls[0][1]["input"]["search"]


def test_browser_blocks_mutating_actions_by_default(monkeypatch):
    monkeypatch.setattr(browser_runtime, "_mutations_allowed", lambda: False)

    result = asyncio.run(browser_runtime.run_tool_async({"action": "click", "ref": "e5"}))

    assert "requires BROWSER_ALLOW_MUTATIONS=true" in result


def test_browser_client_recreates_asyncio_lock_per_event_loop():
    client = browser_runtime._BrowserClient()

    async def lock_id():
        return id(client._lock_for_current_loop())

    first = asyncio.run(lock_id())
    second = asyncio.run(lock_id())

    assert first != second


def test_browser_worker_shutdown_after_transport_error(monkeypatch):
    events = []

    class FakeWorker:
        def submit(self, coro):
            coro.close()
            future = concurrent.futures.Future()
            future.set_exception(RuntimeError("asyncio event loop mismatch"))
            return future

        async def shutdown_async(self):
            events.append("shutdown")

    monkeypatch.setattr(browser_runtime, "_worker", FakeWorker())

    result = asyncio.run(browser_runtime.run_tool_async({"action": "snapshot"}))

    assert "Browser failed" in result
    assert events == ["shutdown"]


def test_browser_tabs_tool_calls_playwright_tabs(monkeypatch):
    calls = []
    monkeypatch.setattr(browser_tools, "browser_run", lambda params: calls.append(params) or "tabs")

    result = browser_tools.browser_tabs.invoke({"action": "new", "url": "https://example.com/docs"})

    assert result == "tabs"
    assert calls == [{"action": "tabs", "tab_action": "new", "index": "", "url": "https://example.com/docs"}]


def test_browser_click_and_type_tools_call_playwright_actions(monkeypatch):
    calls = []
    monkeypatch.setattr(browser_tools, "browser_run", lambda params: calls.append(params) or "ok")

    click_result = browser_tools.browser_click.invoke({"ref": "e5", "element": "Search"})
    type_result = browser_tools.browser_type.invoke(
        {"ref": "e6", "element": "Search input", "text": "vellum", "submit": True}
    )

    assert click_result == "ok"
    assert type_result == "ok"
    assert calls == [
        {"action": "click", "ref": "e5", "element": "Search"},
        {"action": "type", "ref": "e6", "element": "Search input", "text": "vellum", "submit": True, "clear": True},
    ]


def _fake_browser_settings(**overrides):
    values = {
        "browser_allow_mutations": True,
        "mcp_timeout_seconds": 300,
        "browser_inactivity_timeout": 120,
        "browser_cleanup_interval": 30,
        "browser_snapshot_budget": 15000,
        "browser_cache_dir": "data/browser-cache",
        "browser_dialog_policy": "must_respond",
        "browser_dialog_timeout_s": 300,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_browser_hermes_tools_call_playwright_actions(monkeypatch):
    calls = []
    monkeypatch.setattr(browser_tools, "browser_run", lambda params: calls.append(params) or "ok")

    results = [
        browser_tools.browser_navigate.invoke({"url": "https://example.com"}),
        browser_tools.browser_snapshot.invoke({"full": True}),
        browser_tools.browser_press.invoke({"key": "Enter"}),
        browser_tools.browser_back.invoke({}),
        browser_tools.browser_scroll.invoke({"direction": "up"}),
        browser_tools.browser_get_images.invoke({}),
        browser_tools.browser_vision.invoke({}),
        browser_tools.browser_console.invoke({"clear": True}),
        browser_tools.browser_dialog.invoke({"action": "dismiss"}),
    ]

    assert results == ["ok"] * 9
    assert calls == [
        {"action": "navigate", "url": "https://example.com"},
        {"action": "snapshot", "full": True},
        {"action": "press_key", "key": "Enter"},
        {"action": "back"},
        {"action": "scroll", "direction": "up"},
        {"action": "get_images"},
        {"action": "vision"},
        {"action": "console", "clear": True},
        {"action": "dialog", "dialog_action": "dismiss", "prompt_text": ""},
    ]


@pytest.mark.skipif(sys.platform != "win32", reason="PowerShell-CLI filesystem tools are Windows-native")
def test_read_file_pages_browser_cache_snapshot(monkeypatch, tmp_path):
    from agent.tools import filesystem as fs_tools

    snapshot = tmp_path / "snapshot-test.txt"
    snapshot.write_text("full snapshot body", encoding="utf-8")
    monkeypatch.setattr(
        fs_tools,
        "get_settings",
        lambda: SimpleNamespace(
            browser_cache_dir=tmp_path,
            obsidian_vault_path=tmp_path / "vault",
        ),
    )

    result = fs_tools.read_file.invoke({"path": str(snapshot)})

    assert result == "full snapshot body"


def test_github_search_repositories_calls_remote_mcp(monkeypatch):
    fake_session = FakeSession(tools=["search_repositories"], text="repo result")
    seen = {}

    def fake_streamablehttp_client(url, headers=None, timeout=None, sse_read_timeout=None):
        seen.update({"url": url, "headers": headers, "timeout": timeout, "sse_read_timeout": sse_read_timeout})
        return AsyncStreamableHttpContext()

    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")
    monkeypatch.setattr(github_tools, "streamablehttp_client", fake_streamablehttp_client)
    monkeypatch.setattr(github_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(github_tools.run_tool_async({"action": "search_repositories", "query": "vellum"}))

    assert result == "repo result"
    assert fake_session.calls[0] == ("search_repositories", {"query": "vellum"})
    assert seen["url"] == "https://api.githubcopilot.com/mcp/"
    assert seen["headers"]["Authorization"] == "Bearer ghp_test"


def test_github_blocks_write_tools(monkeypatch):
    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")

    result = asyncio.run(github_tools.run_tool_async({"action": "create_or_update_file"}))

    assert "requires GITHUB_MCP_ALLOW_WRITES=true" in result


def test_github_create_repository_when_writes_allowed(monkeypatch):
    fake_session = FakeSession(tools=["create_repository"], text="created")
    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")
    monkeypatch.setattr(github_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(github_tools, "streamablehttp_client", lambda *args, **kwargs: AsyncStreamableHttpContext())
    monkeypatch.setattr(github_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(
        github_tools.run_tool_async(
            {
                "action": "create_repository",
                "name": "vellum-test",
                "description": "test repo",
                "private": True,
                "auto_init": True,
            }
        )
    )

    assert result == "created"
    assert fake_session.calls[0] == (
        "create_repository",
        {"name": "vellum-test", "description": "test repo", "private": True, "autoInit": True},
    )


def test_github_create_issue_when_writes_allowed(monkeypatch):
    fake_session = FakeSession(tools=["create_issue"], text="created")
    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")
    monkeypatch.setattr(github_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(github_tools, "streamablehttp_client", lambda *args, **kwargs: AsyncStreamableHttpContext())
    monkeypatch.setattr(github_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(
        github_tools.run_tool_async(
            {
                "action": "create_issue",
                "owner": "me",
                "repo": "vellum",
                "title": "Bug",
                "description": "Details",
                "confirm": True,
            }
        )
    )

    assert result == "created"
    assert fake_session.calls[0] == (
        "create_issue",
        {"owner": "me", "repo": "vellum", "title": "Bug", "body": "Details"},
    )


def test_github_create_pull_request_when_writes_allowed(monkeypatch):
    fake_session = FakeSession(
        tools=["create_pull_request"],
        text="https://github.com/me/vellum/pull/7",
    )
    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")
    monkeypatch.setattr(github_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(github_tools, "streamablehttp_client", lambda *args, **kwargs: AsyncStreamableHttpContext())
    monkeypatch.setattr(github_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(
        github_tools.run_tool_async(
            {
                "action": "create_pull_request",
                "owner": "me",
                "repo": "vellum",
                "title": "App Actions",
                "body": "Details",
                "head": "feature/actions",
                "base": "main",
                "draft": True,
            }
        )
    )

    assert result.endswith("/pull/7")
    assert fake_session.calls[0] == (
        "create_pull_request",
        {
            "owner": "me",
            "repo": "vellum",
            "title": "App Actions",
            "body": "Details",
            "head": "feature/actions",
            "base": "main",
            "draft": True,
        },
    )


def test_github_delete_repository_requires_destructive_flag(monkeypatch):
    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")
    monkeypatch.setattr(github_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(github_tools, "_destructive_allowed", lambda: False)

    result = asyncio.run(github_tools.run_tool_async({"action": "delete_repository", "owner": "me", "repo": "old"}))

    assert "requires GITHUB_MCP_ALLOW_DESTRUCTIVE=true" in result


def test_github_delete_repository_uses_rest_when_destructive_allowed(monkeypatch):
    seen = {}

    class FakeResponse:
        status_code = 204
        text = ""

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def delete(self, url, headers=None):
            seen["url"] = url
            seen["headers"] = headers
            return FakeResponse()

    monkeypatch.setattr(github_tools, "_github_token", lambda: "ghp_test")
    monkeypatch.setattr(github_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(github_tools, "_destructive_allowed", lambda: True)
    monkeypatch.setattr(github_tools.httpx, "AsyncClient", FakeAsyncClient)

    result = asyncio.run(github_tools.run_tool_async({"action": "delete_repository", "owner": "me", "repo": "old"}))

    assert result == "GitHub repository deleted: me/old."
    assert seen["url"] == "https://api.github.com/repos/me/old"
    assert seen["headers"]["Authorization"] == "Bearer ghp_test"


def test_github_requires_token(monkeypatch):
    monkeypatch.setattr(github_tools, "_github_token", lambda: "")

    result = asyncio.run(github_tools.run_tool_async({"action": "search_repositories", "query": "vellum"}))

    assert "GITHUB_MCP_TOKEN" in result


def test_github_token_reads_pat_from_settings(monkeypatch):
    monkeypatch.setattr(github_tools, "get_settings", lambda: SimpleNamespace(github_mcp_token="", github_pat="ghp_from_settings"))
    monkeypatch.delenv("GITHUB_PAT", raising=False)
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)

    assert github_tools._github_token() == "ghp_from_settings"


def test_tavily_search_calls_remote_mcp_with_api_key(monkeypatch):
    monkeypatch.setattr("agent.plugins.search_connections.managed", lambda provider: False)
    fake_session = FakeSession(tools=["tavily_search"], text="search result")
    seen = {}

    def fake_streamablehttp_client(url, headers=None, timeout=None, sse_read_timeout=None):
        seen.update({"url": url, "headers": headers, "timeout": timeout, "sse_read_timeout": sse_read_timeout})
        return AsyncStreamableHttpContext()

    monkeypatch.setattr(
        tavily_tools,
        "get_settings",
        lambda: SimpleNamespace(
            tavily_api_key="tvly_test",
            tavily_mcp_url="https://mcp.tavily.com/mcp/",
            mcp_timeout_seconds=30,
        ),
    )
    monkeypatch.setattr(tavily_tools, "streamablehttp_client", fake_streamablehttp_client)
    monkeypatch.setattr(tavily_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(tavily_tools.run_tool_async({"action": "search", "query": "latest sports", "max_results": 3}))

    assert result == "search result"
    assert fake_session.calls[0] == ("tavily_search", {"query": "latest sports", "max_results": 3})
    assert seen["url"] == "https://mcp.tavily.com/mcp/"
    assert seen["headers"] == {"Authorization": "Bearer tvly_test"}


def test_tavily_answer_maps_to_search_with_answer(monkeypatch):
    monkeypatch.setattr("agent.plugins.search_connections.managed", lambda provider: False)
    fake_session = FakeSession(tools=["tavily_search"], text="answer result")
    monkeypatch.setattr(
        tavily_tools,
        "get_settings",
        lambda: SimpleNamespace(
            tavily_api_key="tvly_test",
            tavily_mcp_url="https://mcp.tavily.com/mcp/",
            mcp_timeout_seconds=30,
        ),
    )
    monkeypatch.setattr(tavily_tools, "streamablehttp_client", lambda *args, **kwargs: AsyncStreamableHttpContext())
    monkeypatch.setattr(tavily_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(tavily_tools.run_tool_async({"action": "answer", "query": "what happened"}))

    assert result == "answer result"
    assert fake_session.calls[0] == ("tavily_search", {"query": "what happened", "include_answer": True})


def test_firecrawl_fetch_calls_stdio_mcp_with_api_key(monkeypatch):
    monkeypatch.setattr(firecrawl_tools, "_managed_connection", lambda: False)
    fake_session = FakeSession(tools=["firecrawl_scrape"], text="page markdown")
    seen = {}

    def fake_stdio_client(params):
        seen["params"] = params
        return AsyncPairContext()

    monkeypatch.setattr(
        firecrawl_tools,
        "get_settings",
        lambda: SimpleNamespace(
            firecrawl_api_key="fc_test",
            firecrawl_mcp_command="npx",
            firecrawl_mcp_args="-y firecrawl-mcp",
            mcp_timeout_seconds=30,
        ),
    )
    monkeypatch.setattr(firecrawl_tools, "stdio_client", fake_stdio_client)
    monkeypatch.setattr(firecrawl_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(firecrawl_tools.run_tool_async({"action": "fetch", "url": "https://example.com"}))

    assert result == "page markdown"
    assert fake_session.calls[0] == ("firecrawl_scrape", {"url": "https://example.com", "formats": ["markdown"]})
    assert seen["params"].command == "npx"
    assert seen["params"].args == ["-y", "firecrawl-mcp"]
    assert seen["params"].env["FIRECRAWL_API_KEY"] == "fc_test"


def test_mcp_client_registers_tavily_and_firecrawl_runners():
    from agent.mcp import client as mcp_client

    assert mcp_client.SERVER_RUNNERS["tavily"] is tavily_tools.run_tool_async
    assert mcp_client.SERVER_RUNNERS["firecrawl"] is firecrawl_tools.run_tool_async


def test_obsidian_read_calls_local_mcp(monkeypatch):
    fake_session = FakeSession(tools=["vault_read"], text="# Note")
    seen = {}

    def fake_streamablehttp_client(url, headers=None, timeout=None, sse_read_timeout=None, httpx_client_factory=None):
        seen.update(
            {
                "url": url,
                "headers": headers,
                "timeout": timeout,
                "sse_read_timeout": sse_read_timeout,
                "httpx_client_factory": httpx_client_factory,
            }
        )
        return AsyncStreamableHttpContext()

    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "obsidian-key")
    monkeypatch.setattr(obsidian_tools, "_use_stream_transport", lambda: True)
    monkeypatch.setattr(obsidian_tools, "streamablehttp_client", fake_streamablehttp_client)
    monkeypatch.setattr(obsidian_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(obsidian_tools.run_tool_async({"action": "read", "path": "Agent/Memories/test.md"}))

    assert result == "# Note"
    assert fake_session.calls[0] == ("vault_read", {"path": "Agent/Memories/test.md"})
    assert seen["url"] == "https://127.0.0.1:27124/mcp/"
    assert seen["headers"]["Authorization"] == "Bearer obsidian-key"
    assert seen["httpx_client_factory"] is not None


def test_obsidian_write_requires_write_flag(monkeypatch):
    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "obsidian-key")
    monkeypatch.setattr(obsidian_tools, "_writes_allowed", lambda: False)

    result = asyncio.run(obsidian_tools.run_tool_async({"action": "write", "path": "x.md", "content": "hello"}))

    assert "requires OBSIDIAN_MCP_ALLOW_WRITES=true" in result


def test_obsidian_append_when_writes_allowed(monkeypatch):
    fake_session = FakeSession(tools=["vault_append"], text="appended")
    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "obsidian-key")
    monkeypatch.setattr(obsidian_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(obsidian_tools, "_use_stream_transport", lambda: True)
    monkeypatch.setattr(obsidian_tools, "streamablehttp_client", lambda *args, **kwargs: AsyncStreamableHttpContext())
    monkeypatch.setattr(obsidian_tools, "ClientSession", lambda read, write: fake_session)

    result = asyncio.run(
        obsidian_tools.run_tool_async(
            {"action": "append", "path": "Agent/Memories/test.md", "content": "\nhello"}
        )
    )

    assert result == "appended"
    assert fake_session.calls[0] == ("vault_append", {"path": "Agent/Memories/test.md", "content": "\nhello"})


def test_obsidian_delete_requires_destructive_flag(monkeypatch):
    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "obsidian-key")
    monkeypatch.setattr(obsidian_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(obsidian_tools, "_destructive_allowed", lambda: False)

    result = asyncio.run(obsidian_tools.run_tool_async({"action": "delete", "path": "old.md"}))

    assert "requires OBSIDIAN_MCP_ALLOW_DESTRUCTIVE=true" in result


def test_obsidian_requires_api_key(monkeypatch):
    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "")

    result = asyncio.run(obsidian_tools.run_tool_async({"action": "list"}))

    assert "OBSIDIAN_API_KEY" in result


def test_obsidian_rest_list_fallback(monkeypatch):
    seen = {}

    class FakeResponse:
        status_code = 200

        def json(self):
            return {"files": ["Agent/", "X/"]}

        @property
        def text(self):
            return '{"files":["Agent/","X/"]}'

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            seen["client_kwargs"] = kwargs

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url, headers=None, params=None):
            seen["url"] = url
            seen["headers"] = headers
            seen["params"] = params
            return FakeResponse()

    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "obsidian-key")
    monkeypatch.setattr(obsidian_tools.httpx, "AsyncClient", FakeAsyncClient)

    result = asyncio.run(obsidian_tools.run_rest_action_async({"action": "list"}))

    assert "Agent/" in result
    assert seen["url"] == "https://127.0.0.1:27124/vault/"
    assert seen["headers"]["Authorization"] == "Bearer obsidian-key"
    assert seen["client_kwargs"]["verify"] is False


def test_obsidian_rest_append_reads_then_writes(monkeypatch):
    calls = []

    class FakeReadResponse:
        status_code = 200
        text = "old"

    class FakeWriteResponse:
        status_code = 204
        text = ""

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def get(self, url, headers=None, params=None):
            calls.append(("get", url, None))
            return FakeReadResponse()

        async def put(self, url, headers=None, content=None):
            calls.append(("put", url, content))
            return FakeWriteResponse()

    monkeypatch.setattr(obsidian_tools, "_obsidian_api_key", lambda: "obsidian-key")
    monkeypatch.setattr(obsidian_tools, "_writes_allowed", lambda: True)
    monkeypatch.setattr(obsidian_tools.httpx, "AsyncClient", FakeAsyncClient)

    result = asyncio.run(
        obsidian_tools.run_rest_action_async(
            {"action": "append", "path": "Agent/test.md", "content": "\nnew"}
        )
    )

    assert result == "Obsidian REST append completed: Agent/test.md."
    assert calls == [
        ("get", "https://127.0.0.1:27124/vault/Agent/test.md", None),
        ("put", "https://127.0.0.1:27124/vault/Agent/test.md", "old\nnew"),
    ]


def test_multiple_mcp_servers_can_run_concurrently(monkeypatch):
    events = []

    async def fake_tavily(params):
        events.append("tavily-start")
        await asyncio.sleep(0.02)
        events.append("tavily-end")
        return "tavily-ok"

    async def fake_apify(params):
        events.append("apify-start")
        await asyncio.sleep(0.02)
        events.append("apify-end")
        return "apify-ok"

    async def fake_browser(params):
        return "browser-ok"

    async def fake_github(params):
        return "github-ok"

    async def fake_obsidian(params):
        return "obsidian-ok"

    monkeypatch.setattr("agent.mcp.client.SERVER_RUNNERS", {
        "tavily": fake_tavily,
        "apify_amazon": fake_apify,
        "browser": fake_browser,
        "github": fake_github,
        "obsidian": fake_obsidian,
    })

    results = asyncio.run(
        run_tools_async(
            [
                McpToolRequest("tavily", {"query": "show files"}),
                McpToolRequest("apify_amazon", {"query": "amazon notebook price"}),
                McpToolRequest("browser", {"action": "snapshot"}),
                McpToolRequest("github", {"action": "search_repositories", "query": "vellum"}),
                McpToolRequest("obsidian", {"action": "list"}),
            ]
        )
    )

    assert [item.result for item in results] == ["tavily-ok", "apify-ok", "browser-ok", "github-ok", "obsidian-ok"]
    assert events[:2] == ["tavily-start", "apify-start"]
