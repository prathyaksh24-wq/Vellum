"""Each chat browses in its own tabs: it never sees, uses or closes another chat's."""
import asyncio

import pytest

from agent.mcp.dedicated_browser import BrowserSessionError, DedicatedBrowser


class Page:
    def __init__(self, url="about:blank"):
        self.url = url
        self.closed = False

    def on(self, *_):
        pass

    def is_closed(self):
        return self.closed

    async def close(self):
        self.closed = True
        browser._page_closed(self)


class Context:
    async def new_page(self):
        page = Page()
        browser._add_page(page)
        return page


browser: DedicatedBrowser


def _browser():
    global browser
    browser = DedicatedBrowser()
    browser.context = Context()
    browser.control = "agent"
    browser.session_id = "s"
    home = Page()
    browser._pages = {"home": home}
    browser.active_page = home
    return browser


def _steps(monkeypatch):
    """Record which tab each step ran in, and let navigate set the page's address."""
    ran = []

    async def owned(params):
        page = browser.active_page
        if params.get("action") == "navigate":
            page.url = params["url"]
        ran.append((params.get("action"), browser._key_of(page), browser._call_owner))
        return "ok"

    monkeypatch.setattr(browser, "_tool_owned", owned)
    return ran


def test_two_chats_get_their_own_tabs_and_come_back_to_them(monkeypatch):
    _browser()
    ran = _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://youtube.com", "owner": "A"})
        await browser.tool({"action": "navigate", "url": "https://open.spotify.com", "owner": "B"})
        await browser.tool({"action": "snapshot", "owner": "A"})
        await browser.tool({"action": "snapshot", "owner": "B"})

    asyncio.run(run())
    a_tab, b_tab = ran[0][1], ran[1][1]
    assert a_tab == "home"  # The blank start tab becomes the first chat's.
    assert b_tab != a_tab  # The second chat opens its own tab instead of taking A's page.
    assert [step[1] for step in ran[2:]] == [a_tab, b_tab]
    assert browser._owners == {a_tab: "A", b_tab: "B"}
    assert [browser._pages[k].url for k in browser._visible_keys("A")] == ["https://youtube.com"]
    assert [browser._pages[k].url for k in browser._visible_keys("B")] == ["https://open.spotify.com"]


def test_a_chat_with_no_tab_is_told_to_open_one_instead_of_reading_anothers(monkeypatch):
    _browser()
    _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://youtube.com", "owner": "A"})
        with pytest.raises(BrowserSessionError, match="no open tab"):
            await browser.tool({"action": "snapshot", "owner": "B"})

    asyncio.run(run())


def test_tab_numbers_count_only_the_chats_own_tabs(monkeypatch):
    _browser()
    _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://youtube.com", "owner": "A"})
        await browser.tool({"action": "navigate", "url": "https://example.org", "owner": "B"})
        theirs = Page("https://person.example")
        browser._pages["mine"] = theirs  # A tab the person opened: every chat sees it.

    asyncio.run(run())
    assert [browser._pages[k].url for k in browser._visible_keys("B")] == ["https://example.org", "https://person.example"]


def test_a_reply_closes_only_the_tabs_it_opened(monkeypatch):
    _browser()
    _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://youtube.com", "owner": "A"})
        browser._turn_tabs.pop("A")  # A's earlier reply kept its tab open.
        await browser.tool({"action": "navigate", "url": "https://example.org", "owner": "B"})
        closed_browser = await browser.finish_owner_turn("B", keep=False, close_browser=False)
        return closed_browser

    assert asyncio.run(run()) is False
    assert [page.url for page in browser._pages.values()] == ["https://youtube.com"]
    assert set(browser._owners.values()) == {"A"}


def test_a_reply_asked_to_keep_its_tabs_leaves_them_open(monkeypatch):
    _browser()
    _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://example.org", "owner": "B"})
        return await browser.finish_owner_turn("B", keep=True, close_browser=True)

    assert asyncio.run(run()) is False
    assert [page.url for page in browser._pages.values()] == ["https://example.org"]


def test_a_tab_the_person_opens_in_a_chat_is_that_chats_but_outlives_its_replies(monkeypatch):
    _browser()
    _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://youtube.com", "owner": "A"})
        browser._call_owner = "A"  # The panel's new tab while chat A is open.
        page = await browser.context.new_page()
        page.url = "https://person.example"
        browser._call_owner = ""
        await browser.finish_owner_turn("A", keep=False, close_browser=False)

    asyncio.run(run())
    assert [page.url for page in browser._pages.values()] == ["https://person.example"]
    assert [browser._pages[k].url for k in browser._visible_keys("B") if browser._owners.get(k)] == []


def test_looking_at_a_chat_brings_its_tab_to_the_front_without_taking_control(monkeypatch):
    _browser()
    _steps(monkeypatch)

    async def run():
        await browser.tool({"action": "navigate", "url": "https://youtube.com", "owner": "A"})
        await browser.tool({"action": "navigate", "url": "https://open.spotify.com", "owner": "B"})
        monkeypatch.setattr("agent.mcp.dedicated_browser.browser_readiness", lambda: (True, ""))
        monkeypatch.setattr(browser, "_request_title", lambda page: None)
        monkeypatch.setattr(browser, "_remember_address", lambda *a, **k: None)
        monkeypatch.setattr(browser, "_browser_preferences", lambda: None)
        try:
            await browser.status(owner="A", viewer=True)
        except Exception:
            pass  # Only the tab in front matters here, not the rest of the status.

    asyncio.run(run())
    assert browser.active_page.url == "https://youtube.com"
    assert browser.control == "agent"
