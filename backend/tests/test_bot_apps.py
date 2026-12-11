"""Bots' connected apps go through the person's own Composio account, and each bot uses only the apps it may."""
import json

import pytest

from agent.bots import apps
from agent.bots import settings as settings_module
from agent.bots.persona import bot_scope
from agent.bots.settings import BotSettingsStore, SettingsError


class FakeComposio:
    def __init__(self):
        self.accounts = {"gmail": [{"id": "ca_1", "alias": "personal", "status": "ACTIVE"}],
                         "slack": [{"id": "ca_2", "alias": "", "status": "ACTIVE"}]}
        self.calls = []

    def __call__(self, name, arguments, *, key=None):
        self.calls.append((name, arguments))
        if name == "COMPOSIO_MANAGE_CONNECTIONS":
            results = {}
            for item in arguments["toolkits"]:
                slug, action = item["name"], item.get("action", "add")
                if action == "list":
                    results[slug] = {"toolkit": slug, "accounts": self.accounts.get(slug, [])}
                elif action == "add":
                    results[slug] = {"toolkit": slug, "status": "initiated",
                                     "redirect_url": f"https://connect.composio.dev/link/{slug}"}
                elif action == "remove":
                    self.accounts[slug] = [a for a in self.accounts.get(slug, []) if a["id"] != item["account_id"]]
            return {"successful": True, "data": {"results": results}}
        return {"successful": True, "data": {"echo": arguments}}


@pytest.fixture
def composio(tmp_path, monkeypatch):
    monkeypatch.setenv("VELLUM_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("VELLUM_BOTS_COMPOSIO_KEY", "ck_test_key_123")
    monkeypatch.setattr(settings_module, "_instance", BotSettingsStore(tmp_path / "data" / "bots" / "settings.json"))
    fake = FakeComposio()
    monkeypatch.setattr(apps, "_call", fake)
    monkeypatch.setattr(apps.webbrowser, "open", lambda url: True)
    apps.connections().clear()
    yield fake
    apps.connections().clear()


NOVA = {"id": "nova", "name": "Nova", "job": "research", "approval": "ask", "works_on": "auto"}


def _tool(name):
    return next(t for t in apps.app_tools() if t.name == name)


def test_overview_lists_connected_apps(composio):
    view = apps.overview()
    by = {a["slug"]: a for a in view["apps"]}
    assert view["keySaved"] and by["gmail"]["connected"] and by["slack"]["connected"] and not by["notion"]["connected"]


def test_connect_returns_composios_page_and_remembers_other_apps(composio):
    result = apps.connect("x")
    assert result == {"slug": "twitter", "url": "https://connect.composio.dev/link/twitter", "opened": True}
    apps.connect("calendly")
    assert "calendly" in {a["slug"] for a in apps.overview()["apps"]}


def test_connect_refuses_a_page_outside_composio(composio, monkeypatch):
    monkeypatch.setattr(apps, "_call", lambda *a, **k: {"data": {"results": {"gmail": {"redirect_url": "https://evil.example/x"}}}})
    with pytest.raises(apps.AppsError):
        apps.connect("gmail", open_browser=False)


def test_disconnect_removes_every_account(composio):
    assert apps.disconnect("gmail") == {"slug": "gmail", "removed": 1}
    assert composio.accounts["gmail"] == []


def test_a_bot_runs_only_its_own_apps(composio):
    store = settings_module.settings_store()
    with bot_scope(NOVA):
        assert "no connected apps" in _tool("apps_find").func(use_case="read my email")
    store.patch("nova", {"apps": True, "appsOnly": ["gmail"]})
    with bot_scope(NOVA):
        ok = json.loads(_tool("apps_run").func(tools=[{"tool_slug": "GMAIL_FETCH_EMAILS", "arguments": {"max_results": 1}}]))
        assert ok["successful"]
        refused = json.loads(_tool("apps_run").func(tools=[{"tool_slug": "SLACK_SEND_MESSAGE", "arguments": {}}]))
        assert not refused["ok"] and "SLACK_SEND_MESSAGE" in refused["error"]
    store.patch("nova", {"appsOnly": None, "toolsOff": ["email"]})
    assert apps.bot_apps(store.get("nova")) == ["slack"]


def test_apps_only_is_checked(composio):
    with pytest.raises(SettingsError):
        settings_module.settings_store().patch("nova", {"appsOnly": "gmail"})
    assert settings_module.settings_store().patch("nova", {"appsOnly": ["X", "gmail"]})["appsOnly"] == ["twitter", "gmail"]


def test_a_ck_key_is_required(composio):
    with pytest.raises(apps.AppsError):
        apps.save_key("ak_project_key")
