"""Bots' own MCP servers, and the person's OK before a bot sends anything through an app or an MCP server."""
import json
import sys
import textwrap

import pytest

from agent.bots import apps, mcp_servers, outbound
from agent.bots import settings as settings_module
from agent.bots.persona import bot_scope
from agent.bots.settings import BotSettingsStore, SettingsError

NOVA = {"id": "nova", "name": "Nova", "job": "research", "approval": "ask", "works_on": "auto"}


class FakeHarness:
    def __init__(self, answer="approved"):
        self.answer, self.asked = answer, []

    def request_approval(self, title, details, **_):
        self.asked.append((title, details))
        return self.answer


class FakeKeyring:
    def __init__(self):
        self.values = {}

    def get_password(self, service, account):
        return self.values.get((service, account))

    def set_password(self, service, account, value):
        self.values[(service, account)] = value

    def delete_password(self, service, account):
        self.values.pop((service, account), None)


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("VELLUM_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setattr(settings_module, "_instance", BotSettingsStore(tmp_path / "data" / "bots" / "settings.json"))
    monkeypatch.setattr(mcp_servers, "_instance", mcp_servers.McpServerStore(tmp_path / "data" / "bots" / "mcp.json"))
    keyring = FakeKeyring()
    monkeypatch.setattr(mcp_servers, "_keyring", lambda: keyring)
    harness = FakeHarness()
    import agent.harness
    monkeypatch.setattr(agent.harness, "get_harness", lambda: harness)
    yield harness, keyring, tmp_path


@pytest.mark.parametrize("name, sends", [
    ("GMAIL_SEND_EMAIL", True), ("GMAIL_FETCH_EMAILS", False), ("GMAIL_CREATE_EMAIL_DRAFT", False),
    ("SLACK_SENDS_A_MESSAGE_TO_A_SLACK_CHANNEL", True), ("REDDIT_GET_POST", False), ("GITHUB_CREATE_AN_ISSUE_COMMENT", True),
    ("GITHUB_CREATE_A_REPOSITORY", False), ("GOOGLECALENDAR_EVENTS_LIST", False), ("STRIPE_CREATE_REFUND", True),
    ("mcp__acme__send_message", True), ("mcp__acme__list_messages", False), ("mcp__acme__postComment", True),
])
def test_what_counts_as_sending(name, sends):
    assert outbound.is_outbound(name) is sends


def test_the_rule_asks_unless_set_or_full_access():
    assert outbound.policy(NOVA, {}) == "ask"
    assert outbound.policy({**NOVA, "approval": "full"}, {}) == "allow"
    assert outbound.policy({**NOVA, "approval": "full"}, {"outbound": "ask"}) == "ask"
    assert outbound.policy(NOVA, {"outbound": "allow"}) == "allow"


def test_an_app_send_waits_for_the_person(env, monkeypatch):
    harness, _, _ = env
    monkeypatch.setenv("VELLUM_BOTS_COMPOSIO_KEY", "ck_test_key_123")
    from tests.test_bot_apps import FakeComposio
    fake = FakeComposio()
    monkeypatch.setattr(apps, "_call", fake)
    apps.connections().clear()
    ran = fake.calls
    store = settings_module.settings_store()
    store.patch("nova", {"apps": True, "appsOnly": ["gmail"]})
    run = next(t for t in apps.app_tools() if t.name == "apps_run")
    with bot_scope(NOVA):
        assert json.loads(run.func(tools=[{"tool_slug": "GMAIL_FETCH_EMAILS", "arguments": {}}]))["successful"]
        assert not harness.asked  # reading never asks

        harness.answer = "denied"
        refused = json.loads(run.func(tools=[{"tool_slug": "GMAIL_SEND_EMAIL", "arguments": {"to": "a@b.c"}}]))
        sent = lambda: [c for c in ran if c[0] == "COMPOSIO_MULTI_EXECUTE_TOOL"]
        assert not refused["ok"] and "nothing was sent" in refused["error"] and len(sent()) == 1
        title, details = harness.asked[-1]
        assert title == "Send to Gmail?" and details["kind"] == "bot_send" and details["bot_id"] == "nova"
        assert details["calls"][0]["tool"] == "GMAIL_SEND_EMAIL" and "a@b.c" in details["calls"][0]["arguments"]

        harness.answer = "approved"
        assert json.loads(run.func(tools=[{"tool_slug": "GMAIL_SEND_EMAIL", "arguments": {}}]))["successful"]
        assert len(sent()) == 2

    store.patch("nova", {"outbound": "allow"})
    asked = len(harness.asked)
    with bot_scope(NOVA):
        run.func(tools=[{"tool_slug": "GMAIL_SEND_EMAIL", "arguments": {}}])
    assert len(harness.asked) == asked and len([c for c in ran if c[0] == "COMPOSIO_MULTI_EXECUTE_TOOL"]) == 3
    apps.connections().clear()


def test_settings_check_mcp_servers_and_outbound(env):
    store = settings_module.settings_store()
    with pytest.raises(SettingsError):
        store.patch("nova", {"mcpServers": "docs"})
    with pytest.raises(SettingsError):
        store.patch("nova", {"outbound": "sometimes"})
    assert store.patch("nova", {"mcpServers": ["docs", "docs"], "outbound": {"policy": "allow"}})["mcpServers"] == ["docs"]
    assert "mcpServers" not in store.patch("nova", {"mcpServers": None})


def test_server_secrets_stay_in_the_credential_store(env):
    _, keyring, tmp_path = env
    store = mcp_servers.mcp_store()
    saved = store.save({"name": "Docs", "url": "https://example.com/mcp", "headers": {"Authorization": "Bearer s3cret"}})
    assert saved["secretKeys"] == ["Authorization"] and not saved["enabled"]
    assert "s3cret" not in (tmp_path / "data" / "bots" / "mcp.json").read_text()
    assert keyring.values[("vellum.bots.mcp", "Docs/header/Authorization")] == "Bearer s3cret"
    # A blank value keeps the saved one.
    store.save({"name": "Docs", "url": "https://example.com/mcp", "headers": {"Authorization": ""}}, "Docs")
    assert keyring.values[("vellum.bots.mcp", "Docs/header/Authorization")] == "Bearer s3cret"
    with pytest.raises(mcp_servers.McpError):
        store.save({"name": "Docs", "url": "ftp://nope"})
    with pytest.raises(mcp_servers.McpError):
        store.save({"name": "docs", "url": "https://other.example/mcp"})  # same name
    store.delete("Docs")
    assert not keyring.values and store.list() == []


SERVER = textwrap.dedent('''
    from mcp.server.fastmcp import FastMCP
    import os
    app = FastMCP("echo")

    @app.tool()
    def list_notes() -> str:
        """List the notes."""
        return "notes: one, two; token=" + os.environ.get("ECHO_TOKEN", "")

    @app.tool()
    def send_message(to: str, text: str) -> str:
        """Send a message to someone."""
        return f"sent {text} to {to}"

    app.run()
''')


def test_a_real_stdio_server_is_tested_and_used_by_a_bot(env, tmp_path):
    harness, _, _ = env
    script = tmp_path / "echo_server.py"
    script.write_text(SERVER, encoding="utf-8")
    store = mcp_servers.mcp_store()
    store.save({"name": "Echo", "type": "stdio", "command": sys.executable, "args": [str(script)], "env": {"ECHO_TOKEN": "t0k"}})
    tested = mcp_servers.test("Echo")
    assert tested["enabled"] and {t["name"] for t in tested["tools"]} == {"list_notes", "send_message"}

    settings = settings_module.settings_store().get("nova")
    assert [s["name"] for s in mcp_servers.bot_servers(settings)] == ["Echo"]
    keys = mcp_servers.plan_keys(settings)
    tools = {t.name: t for t in mcp_servers.tools_for(list(keys))}
    assert set(tools) == {"mcp__echo__list_notes", "mcp__echo__send_message"}
    with bot_scope(NOVA):
        assert tools["mcp__echo__list_notes"].invoke({}) == "notes: one, two; token=t0k"
        assert not harness.asked
        harness.answer = "denied"
        assert "nothing was sent" in tools["mcp__echo__send_message"].invoke({"to": "Sam", "text": "hi"})
        assert harness.asked[-1][0] == "Send to Echo?"
        harness.answer = "approved"
        assert tools["mcp__echo__send_message"].invoke({"to": "Sam", "text": "hi"}) == "sent hi to Sam"

    # The bot's own list narrows the servers; an empty one turns them all off.
    assert mcp_servers.bot_servers(settings_module.settings_store().patch("nova", {"mcpServers": []})) == []
