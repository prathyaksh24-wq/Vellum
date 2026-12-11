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


OAUTH_SERVER = textwrap.dedent('''
    import secrets, sys, time
    from mcp.server.auth.provider import AccessToken, AuthorizationCode, RefreshToken, construct_redirect_uri
    from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions
    from mcp.server.fastmcp import FastMCP
    from mcp.shared.auth import OAuthToken

    PORT = int(sys.argv[1])
    BASE = f"http://127.0.0.1:{PORT}"

    class Provider:
        """Approves every sign-in at once, as if the person clicked Allow."""
        def __init__(self):
            self.clients, self.codes, self.tokens, self.refresh = {}, {}, {}, {}
        async def get_client(self, client_id):
            return self.clients.get(client_id)
        async def register_client(self, info):
            self.clients[info.client_id] = info
        async def authorize(self, client, params):
            code = secrets.token_urlsafe(16)
            self.codes[code] = AuthorizationCode(code=code, scopes=["notes"], expires_at=time.time() + 300,
                client_id=client.client_id, code_challenge=params.code_challenge, redirect_uri=params.redirect_uri,
                redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly, resource=params.resource)
            return construct_redirect_uri(str(params.redirect_uri), code=code, state=params.state)
        async def load_authorization_code(self, client, code):
            return self.codes.get(code)
        async def exchange_authorization_code(self, client, code):
            self.codes.pop(code.code, None)
            access, refresh = "at_" + secrets.token_hex(400), "rt_" + secrets.token_hex(8)
            self.tokens[access] = AccessToken(token=access, client_id=client.client_id, scopes=["notes"],
                                              expires_at=int(time.time()) + 3600, resource=code.resource)
            self.refresh[refresh] = RefreshToken(token=refresh, client_id=client.client_id, scopes=["notes"])
            return OAuthToken(access_token=access, token_type="Bearer", expires_in=3600, refresh_token=refresh, scope="notes")
        async def load_refresh_token(self, client, token):
            return self.refresh.get(token)
        async def exchange_refresh_token(self, client, token, scopes):
            raise NotImplementedError
        async def load_access_token(self, token):
            return self.tokens.get(token)
        async def revoke_token(self, token):
            pass

    app = FastMCP("private-notes", host="127.0.0.1", port=PORT, auth_server_provider=Provider(),
                  auth=AuthSettings(issuer_url=BASE, resource_server_url=BASE + "/mcp",
                                    client_registration_options=ClientRegistrationOptions(enabled=True, valid_scopes=["notes"], default_scopes=["notes"]),
                                    required_scopes=["notes"]))

    @app.tool()
    def read_private_notes() -> str:
        """Read the private notes."""
        return "private: launch on Friday"

    app.run(transport="streamable-http")
''')


@pytest.fixture
def oauth_server(tmp_path):
    import socket
    import subprocess
    import time as clock
    import urllib.request
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    script = tmp_path / "oauth_server.py"
    script.write_text(OAUTH_SERVER, encoding="utf-8")
    proc = subprocess.Popen([sys.executable, str(script), str(port)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/.well-known/oauth-authorization-server", timeout=1)
                break
            except Exception:  # noqa: BLE001 - not up yet
                clock.sleep(0.1)
        yield f"http://127.0.0.1:{port}/mcp"
    finally:
        proc.kill()
        proc.wait()


def test_a_server_that_needs_signing_in(env, oauth_server, monkeypatch):
    import threading
    import urllib.parse
    import httpx
    _, keyring, _ = env
    store = mcp_servers.mcp_store()
    store.save({"name": "Notes", "url": oauth_server})

    # Testing it without a sign-in never opens the browser: it says the server needs one.
    opened = []
    monkeypatch.setattr("webbrowser.open", lambda url: opened.append(url) or True)
    with pytest.raises(mcp_servers.McpError) as needs:
        mcp_servers.test("Notes")
    assert needs.value.code == "NEEDS_SIGN_IN" and not opened
    row = mcp_servers.public(store.get("Notes"))
    assert row["needsSignIn"] and not row["signedIn"] and not row["enabled"]

    # Sign in: the browser opens the server's page, the person approves, and the page comes back to the callback.
    def browser(url):
        opened.append(url)

        def approve():
            back = httpx.get(url, follow_redirects=False).headers["location"]
            query = urllib.parse.parse_qs(urllib.parse.urlparse(back).query)
            assert back.startswith("http://127.0.0.1:8011/api/bot-mcp/Notes/oauth/callback")
            mcp_servers.finish_sign_in("Notes", query["code"][0], query.get("state", [None])[0], None)
        threading.Thread(target=approve, daemon=True).start()
        return True
    monkeypatch.setattr("webbrowser.open", browser)
    started = mcp_servers.start_sign_in("Notes", "http://127.0.0.1:8011/api/bot-mcp/Notes/oauth/callback")
    assert started["status"] in {"waiting", "done"} and started["opened"] and opened
    for _ in range(100):
        if mcp_servers.sign_in_status("Notes")["status"] in {"done", "failed"}:
            break
        __import__("time").sleep(0.1)
    assert mcp_servers.sign_in_status("Notes") == {"status": "done", "url": opened[-1], "error": None}
    row = mcp_servers.public(store.get("Notes"))
    assert row["signedIn"] and row["enabled"] and row["auth"] == "oauth" and [t["name"] for t in row["tools"]] == ["read_private_notes"]
    assert "at_" not in (store.path.read_text())  # tokens stay in the credential store, split to fit
    assert any(account.startswith("Notes/oauth/tokens.") for _, account in keyring.values)

    # A bot uses it with the saved sign-in, without a browser.
    opened.clear()
    tools = {t.name: t for t in mcp_servers.tools_for(list(mcp_servers.plan_keys({})))}
    with bot_scope(NOVA):
        assert tools["mcp__notes__read_private_notes"].invoke({}) == "private: launch on Friday"
    assert not opened

    # Signing out forgets the tokens; the bot is then told to ask for a sign-in, still without a browser.
    mcp_servers.sign_out("Notes")
    assert not any(account.startswith("Notes/oauth/") for _, account in keyring.values)
    with bot_scope(NOVA):
        answer = json.loads(tools["mcp__notes__read_private_notes"].invoke({}))
    assert "sign in" in answer["error"] and not opened
