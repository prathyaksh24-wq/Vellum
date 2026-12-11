"""A browser the agent opened for a task closes when the turn ends, unless it was asked to stay or the person used it."""
import asyncio

from agent.mcp import browser_runtime, dedicated_browser


class FakeBrowser:
    def __init__(self):
        self.context, self.control, self.closed = None, "agent", False

    async def request_agent_control(self):
        self.context = object()

    async def tool(self, params):
        return "page text"

    async def close(self):
        self.closed, self.context = True, None


def _client(monkeypatch):
    monkeypatch.setattr(dedicated_browser, "DedicatedBrowser", FakeBrowser)
    monkeypatch.setattr(dedicated_browser, "browser_readiness", lambda: (True, ""))
    monkeypatch.setattr(browser_runtime, "_mutations_allowed", lambda: True)
    return browser_runtime._BrowserClient()


def test_the_agents_own_browser_closes_when_the_turn_ends(monkeypatch):
    client = _client(monkeypatch)

    async def run():
        await client.call({"action": "navigate", "url": "https://news.ycombinator.com"})
        return await client.finish_agent_turn()

    assert asyncio.run(run()) is True
    assert client._dedicated.closed


def test_keep_open_leaves_it_for_the_user(monkeypatch):
    client = _client(monkeypatch)

    async def run():
        await client.call({"action": "navigate", "url": "https://news.ycombinator.com", "keep_open": True})
        return await client.finish_agent_turn()

    assert asyncio.run(run()) is False
    assert not client._dedicated.closed


def test_a_browser_the_person_took_over_stays_open(monkeypatch):
    client = _client(monkeypatch)

    async def run():
        await client.call({"action": "navigate", "url": "https://news.ycombinator.com"})
        client._note_owner("control", {"operation": "take_over"})
        return await client.finish_agent_turn()

    assert asyncio.run(run()) is False
    assert not client._dedicated.closed


def test_a_browser_that_was_already_open_stays_open(monkeypatch):
    client = _client(monkeypatch)

    async def run():
        client._dedicated = FakeBrowser()
        client._dedicated.context = object()  # the person had it open before the task
        await client.call({"action": "navigate", "url": "https://news.ycombinator.com"})
        return await client.finish_agent_turn()

    assert asyncio.run(run()) is False
    assert not client._dedicated.closed


def test_the_browser_agents_session_closes_even_after_it_hands_back_control(monkeypatch):
    client = _client(monkeypatch)

    async def run():
        client._note_owner("agent_open", None)  # the Browser agent starts its session
        client._dedicated = FakeBrowser()
        await client._dedicated.request_agent_control()
        await client.call({"action": "navigate", "url": "https://news.ycombinator.com"})
        client._dedicated.control = "user"  # release: the agent hands it back when its task ends
        client._note_owner("status", None)  # the panel polling is not the person browsing
        return await client.finish_agent_turn()

    assert asyncio.run(run()) is True
    assert client._dedicated.closed


def test_workspace_action_names_work_in_browser_mode():
    from agent.tools.computer_use import _browser_action

    assert _browser_action("browser.open") == "navigate"
    assert _browser_action("browser.navigate") == "navigate"
    assert _browser_action("snapshot") == "snapshot"


def test_a_refused_browser_action_says_why(monkeypatch):
    client = _client(monkeypatch)

    async def tool(params):
        raise dedicated_browser.BrowserSessionError("browser.open is not a browser action. Use one of: navigate, snapshot.")

    async def run():
        await client.call({"action": "snapshot"})
        client._dedicated.tool = tool
        return await client.call({"action": "browser.open"})

    assert "Use one of: navigate" in asyncio.run(run())


def test_the_next_task_reopens_a_closed_browser(monkeypatch):
    """Closing at the end of a task (or a background read that never opened it) leaves a closed session behind;
    the next task must open it again, not fail with "BrowserAgent is paused"."""
    client = _client(monkeypatch)
    opened = []

    async def tool(params):
        if client._dedicated.context is None:
            raise dedicated_browser.BrowserSessionError("BrowserAgent is paused in Vellum.")
        return "page text"

    async def run():
        results = []
        for _ in range(2):
            results.append(await client.call({"action": "navigate", "url": "https://example.com"}))
            client._dedicated.tool = tool
            opened.append(client._dedicated)
            results.append(await client.finish_agent_turn())
        return results

    assert asyncio.run(run()) == ["page text", True, "page text", True]
    assert opened[0] is opened[1]  # the same session, reopened
