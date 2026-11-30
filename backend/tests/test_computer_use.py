from agent.tools import computer_use as computer_use_tools


def test_computer_use_has_no_desktop_mode():
    result = computer_use_tools.computer_use.invoke({"mode": "desktop", "action": "click"})

    assert "Use agent_desktop for desktop apps" in result


def test_computer_use_routes_browser(monkeypatch):
    calls = []
    monkeypatch.setattr(computer_use_tools, "playwright_run", lambda params: calls.append(params) or "browser-ok")

    result = computer_use_tools.computer_use.invoke(
        {"mode": "browser", "action": "click", "target": "button[name=Go]", "element": "Go"}
    )

    assert result == "browser-ok"
    assert calls == [{"action": "click", "target": "button[name=Go]", "element": "Go"}]


def test_computer_use_routes_workspace_actions(monkeypatch):
    calls = []

    class FakeResult:
        action = "browser.navigate"
        status = "ok"
        message = "workspace-ok"
        data = {"url": "https://example.com"}

    class FakeWorker:
        def run(self, params):
            calls.append(params)
            return FakeResult()

    monkeypatch.setattr(computer_use_tools, "workspace_worker", FakeWorker())

    result = computer_use_tools.computer_use.invoke(
        {"mode": "workspace", "action": "browser.navigate", "url": "https://example.com"}
    )

    assert result == "workspace-ok"
    assert calls == [{"action": "browser.navigate", "url": "https://example.com"}]


def test_computer_use_rejects_invalid_form_json():
    result = computer_use_tools.computer_use.invoke(
        {"mode": "browser", "action": "fill_form", "fields_json": "not-json"}
    )

    assert "fields_json must be valid JSON" in result
