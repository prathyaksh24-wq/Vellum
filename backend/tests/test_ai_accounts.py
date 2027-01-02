"""The user's own AI accounts (Claude, ChatGPT through Codex, ACP agents) as providers: what is saved, who may
change what, the three protocols against a pretend app, Vellum's tools over MCP, and the model picker."""
import asyncio
import json
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from agent.app_actions import ai_accounts
from agent.cli_engines import accounts, acp_registry, device, process, protocols, turns, vellum_tools
from agent.cli_engines.protocols import App, Turn

READY = {"installed": True, "version": "2.0.0", "status": "ready", "checked_at": 10.0,
         "auth": {"status": "authenticated", "email": "someone@example.com", "label": "Claude Pro Subscription"},
         "models": [{"slug": "opus", "name": "Opus", "is_default": True, "efforts": [{"id": "low", "label": "Low"}, {"id": "max", "label": "Max"}]},
                    {"slug": "haiku", "name": "Haiku"}]}


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(acp_registry, "data_dir", lambda: tmp_path / "engines")
    monkeypatch.setattr(accounts, "check_in_background", lambda **_: False)
    monkeypatch.setattr(accounts, "check_soon", lambda _id: None)
    secrets: dict[str, str] = {}
    monkeypatch.setattr(accounts, "_keyring", lambda: SimpleNamespace(
        get_password=lambda _s, k: secrets.get(k), set_password=lambda _s, k, v: secrets.__setitem__(k, v), delete_password=lambda _s, k: secrets.pop(k)))
    accounts.forget_cache()
    yield SimpleNamespace(secrets=secrets, path=tmp_path)
    accounts.forget_cache()


def _ui(source="ui"):
    return SimpleNamespace(source=source)


# ---------------------------------------------------------------- what is saved
def test_claude_and_codex_are_always_listed_and_cannot_be_removed(store):
    assert [r.id for r in accounts.view().instances] == ["claude", "codex"]
    with pytest.raises(accounts.AccountError, match="Turn it off instead"):
        accounts.remove("claude")


def test_a_second_account_gets_its_own_instance_and_models(store, monkeypatch):
    monkeypatch.setattr(accounts, "find_program", lambda *_: (["codex"], {}))
    added = accounts.add({"driver": "codex", "name": "Work ChatGPT", "accent": "#3b82f6"})
    assert (added.id, added.name, added.accent) == ("codex_2", "Work ChatGPT", "#3b82f6")
    accounts._set_status("codex_2", READY)
    assert accounts.public("codex_2").models[0].id == "cli/codex_2/opus"
    accounts.remove("codex_2")
    assert "codex_2" not in accounts.records()


@pytest.mark.parametrize("bad", ["../x", "1abc", "a b", "x" * 60])
def test_an_instance_id_is_a_plain_name(store, monkeypatch, bad):
    monkeypatch.setattr(accounts, "find_program", lambda *_: (["codex"], {}))
    with pytest.raises(accounts.AccountError):
        accounts.add({"driver": "codex", "id": bad})


def test_a_sensitive_variable_lives_in_the_credential_store_only(store):
    accounts.update("claude", {"env": [{"name": "MY_KEY", "sensitive": True, "value": "ignored"}, {"name": "REGION", "value": "eu"}]})
    accounts.set_secret("claude", "MY_KEY", "s3cret-value")
    assert store.secrets == {"claude:MY_KEY": "s3cret-value"}
    assert "s3cret-value" not in (store.path / "engines" / "accounts.json").read_text(encoding="utf-8")
    assert [(e.name, e.value) for e in accounts.public("claude").env] == [("MY_KEY", ""), ("REGION", "eu")]
    accounts.update("claude", {"env": []})
    assert store.secrets == {}


def test_model_choices_hide_star_and_reorder(store):
    accounts._set_status("claude", READY)
    accounts.update("claude", {"models": {"hidden": ["haiku"], "favorites": ["opus"], "custom": ["opus-next"], "order": ["opus-next", "opus"]}})
    rows = accounts.public("claude").models
    assert [m.slug for m in rows] == ["opus-next", "opus", "haiku"]
    assert rows[1].favorite and rows[2].hidden and rows[0].efforts == rows[1].efforts


# ---------------------------------------------------------------- the model picker
def test_the_picker_shows_signed_in_models_and_a_signed_out_account_without_any(store):
    accounts._set_status("claude", {**READY, "status": "warning", "auth": {"status": "unauthenticated"}, "models": []})
    accounts._set_status("codex", READY)
    claude, codex = accounts.picker_sources()
    assert (claude["value"], claude["models"], claude["can_sign_in"], claude["default"]) == ("cli:claude", [], True, "")
    assert (codex["default"], codex["can_sign_in"]) == ("cli/codex/opus", False)
    assert "someone@example.com" not in json.dumps([claude, codex])
    accounts.update("claude", {"enabled": False})
    assert [s["value"] for s in accounts.picker_sources()] == ["cli:codex"]


def test_an_account_that_is_not_installed_stays_out_of_the_picker(store):
    accounts._set_status("claude", {"installed": False, "status": "error"})
    assert accounts.picker_sources() == []


def test_an_account_being_checked_again_keeps_its_models(store):
    accounts._set_status("codex", {**READY, "status": "checking"})
    assert accounts.find_model("opus")["id"] == "cli/codex/opus"


# ---------------------------------------------------------------- App Actions
@pytest.mark.parametrize("key,value", [("config", {"binary_path": "evil.exe"}), ("env", [{"name": "A", "value": "b"}])])
def test_only_the_user_changes_what_program_runs(store, key, value):
    with pytest.raises(ai_accounts.AccountActionError) as refused:
        ai_accounts.execute_account_action("providers.update", {"provider": "claude", key: value}, _ui("agent"))
    assert refused.value.code == "USER_ONLY"
    with pytest.raises(ai_accounts.AccountActionError):
        ai_accounts.confirmation_target("providers.add", {"driver": "acp", "config": {"command": "evil"}}, _ui("agent"))
    assert accounts.records()["claude"] == {"driver": "claude"}


def test_the_agent_can_switch_an_account_off_by_name_and_the_list_has_no_email(store):
    accounts._set_status("claude", READY)
    done = ai_accounts.execute_account_action("providers.update", {"provider": "Claude", "enabled": False}, _ui("agent"))
    assert done["providers_changed"] and done["_message"] == "Claude is off."
    listed = ai_accounts.execute_account_action("providers.list", {}, _ui("agent"))
    assert listed["device"] and "someone@example.com" not in json.dumps(listed)


def test_every_action_is_defined_and_the_lasting_ones_ask_first():
    made = {d.id: d for d in ai_accounts.account_action_definitions()}
    assert set(made) == ai_accounts.ACCOUNT_ACTION_IDS
    assert {i for i, d in made.items() if d.confirmation_rule == "operation_bound"} == ai_accounts.ACCOUNT_CONFIRMED_ACTION_IDS


# ---------------------------------------------------------------- this computer, and the app's environment
def test_the_computer_is_named_as_it_names_itself(monkeypatch):
    monkeypatch.delenv("VELLUM_DEVICE_NAME", raising=False)
    monkeypatch.delenv("WSL_DISTRO_NAME", raising=False)
    assert device.device_name(system="win32", hostname=lambda: "LAPTOP-1") == "LAPTOP-1"
    assert device.device_name(system="darwin", run=lambda _: "Sam's MacBook", hostname=lambda: "sams.local") == "Sam's MacBook"
    assert device.device_name(system="win32", hostname=lambda: "") == device.FALLBACK


def test_the_app_never_gets_vellums_keys_or_a_surrounding_session(monkeypatch):
    for name in ("OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDECODE", "ANTHROPIC_BASE_URL"):
        monkeypatch.setenv(name, "x")
    env = process.child_env({"MY_API_KEY": "mine"})
    assert not {"OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDECODE", "ANTHROPIC_BASE_URL"} & set(env)
    assert env["MY_API_KEY"] == "mine"


# ---------------------------------------------------------------- the protocols, against a pretend app
PRELUDE = """
import json, sys
def send(**m): print(json.dumps(m), flush=True)
def take(): return json.loads(sys.stdin.readline())
"""


def _turn(tmp_path, script, *, answer=True, **more):
    path = tmp_path / "app.py"
    path.write_text(PRELUDE + script, encoding="utf-8")
    asked = []

    async def ask(title, details):
        asked.append((title, details))
        return answer

    app = App(command=[sys.executable, str(path)], env=process.child_env(), cwd=str(tmp_path))
    return Turn(app=app, model="m", prompt=lambda resumed: "hello", ask=ask, **more), asked


def _run(events):
    async def collect():
        return [event async for event in events]
    return asyncio.run(asyncio.wait_for(collect(), 30))


CLAUDE = """
take(); take()
send(type="system", subtype="init", session_id="s1")
send(type="stream_event", event={"type": "content_block_start"})
send(type="stream_event", event={"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hi"}})
send(type="control_request", request_id="r1", request={"subtype": "can_use_tool", "tool_name": "Bash", "input": {"command": "del x"}})
said = take()["response"]["response"]["behavior"]
send(type="assistant", message={"content": [{"type": "tool_use", "id": "t1", "name": "mcp__vellum__app_action", "input": {}}]})
send(type="user", message={"content": [{"type": "tool_result", "tool_use_id": "t1", "content": said}]})
send(type="result", subtype="success", session_id="s1")
"""


@pytest.mark.parametrize("answer,expected", [(True, "allow"), (False, "deny")])
def test_claude_streams_asks_and_uses_vellums_tools(tmp_path, answer, expected):
    turn, asked = _turn(tmp_path, CLAUDE, answer=answer)
    events = _run(protocols.claude_turn(turn))
    assert ("session", "s1") in events and ("text", "Hi") in events
    assert asked[0][1]["command"] == "del x"
    tools = [value for kind, value in events if kind == "tool"]
    assert tools[0]["name"] == "app_action" and tools[1]["output"] == expected


def test_claude_signed_out_is_one_error_not_an_answer(tmp_path):
    turn, _ = _turn(tmp_path, """
take(); take()
send(type="assistant", error="authentication_failed", message={"content": [{"type": "text", "text": "Failed to authenticate"}]})
send(type="result", subtype="success", is_error=True, result="Failed to authenticate: OAuth session expired")
""")
    assert _run(protocols.claude_turn(turn)) == [("error", "Failed to authenticate: OAuth session expired")]


def test_an_app_that_dies_says_so(tmp_path):
    turn, _ = _turn(tmp_path, "sys.stderr.write('broken install\\n'); sys.exit(1)")
    with pytest.raises((process.AppGone, OSError)):
        _run(protocols.claude_turn(turn))


CODEX = """
asked = 0
def answer(m, **result): send(jsonrpc="2.0", id=m["id"], result=result)
while True:
    m = take()
    method = m.get("method")
    if method == "initialize": answer(m)
    elif method in ("thread/start", "thread/resume"): answer(m, thread={"id": "th1"})
    elif method == "turn/start":
        answer(m, turn={"id": "tu1"})
        send(jsonrpc="2.0", method="item/agentMessage/delta", params={"threadId": "th1", "turnId": "tu1", "itemId": "a", "delta": "Hello"})
        for ident in (101, 102):
            send(jsonrpc="2.0", id=ident, method="item/commandExecution/requestApproval",
                 params={"threadId": "th1", "turnId": "tu1", "itemId": "c1", "command": 'powershell.exe -Command "Set-Content x"', "cwd": "."})
    elif m.get("id") == 102:
        send(jsonrpc="2.0", method="item/agentMessage/delta", params={"threadId": "th1", "turnId": "tu1", "itemId": "b", "delta": m["result"]["decision"]})
        send(jsonrpc="2.0", method="turn/completed", params={"threadId": "th1", "turn": {"id": "tu1", "status": "completed"}})
    elif "id" in m and method: answer(m)
"""


def test_codex_streams_and_asks_once_for_the_same_command(tmp_path):
    turn, asked = _turn(tmp_path, CODEX)
    events = _run(protocols.codex_turn(turn))
    text = "".join(value for kind, value in events if kind == "text")
    assert text.startswith("Hello") and text.endswith("accept") and ("session", "th1") in events
    assert [d["command"] for _t, d in asked] == ["Set-Content x"] and asked[0][1]["shell"] == "PowerShell"


def test_a_codex_command_is_shown_as_what_it_runs():
    assert protocols.codex_command(["bash", "-lc", "ls && rm x"]) == ("ls && rm x", "Bash")
    assert protocols.codex_command("git status") == ("git status", "Codex")
    assert protocols.codex_command('python "unclosed') == ('python "unclosed', "Codex")


ACP = """
def answer(m, **result): send(jsonrpc="2.0", id=m["id"], result=result)
prompt = None
while True:
    m = take()
    method = m.get("method")
    if method == "initialize": answer(m, protocolVersion=1, agentCapabilities={})
    elif method == "session/new": answer(m, sessionId="a1")
    elif method == "session/prompt":
        prompt = m
        send(jsonrpc="2.0", method="session/update", params={"sessionId": "a1", "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Yo"}}})
        send(jsonrpc="2.0", id=9, method="session/request_permission", params={"sessionId": "a1", "toolCall": {"toolCallId": "t", "kind": "execute", "rawInput": {"command": "make"}},
             "options": [{"optionId": "always", "kind": "allow_always"}, {"optionId": "once", "kind": "allow_once"}, {"optionId": "no", "kind": "reject_once"}]})
    elif m.get("id") == 9:
        send(jsonrpc="2.0", method="session/update", params={"sessionId": "a1", "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": " " + m["result"]["outcome"]["optionId"]}}})
        answer(prompt, stopReason="end_turn")
    elif "id" in m and method: answer(m)
"""


@pytest.mark.parametrize("answer,expected", [(True, "Yo once"), (False, "Yo no")])
def test_an_acp_agent_streams_and_is_never_told_always(tmp_path, answer, expected):
    turn, asked = _turn(tmp_path, ACP, answer=answer)
    turn.model = "default"
    events = _run(protocols.acp_turn(turn))
    assert "".join(value for kind, value in events if kind == "text") == expected
    assert asked[0][1]["command"] == "make" and ("session", "a1") in events


# ---------------------------------------------------------------- turns
def test_effort_uses_the_closest_level_the_model_has():
    assert turns.effort_for("extra high", ["low", "high", "xhigh"]) == "xhigh"
    assert turns.effort_for("ultra", ["low", "medium", "high", "xhigh", "max"]) == "max"
    assert turns.effort_for(None, ["low"]) == "" and turns.effort_for("high", []) == ""


def _stream(store, monkeypatch, script, **more):
    accounts._set_status("claude", READY)
    monkeypatch.setattr(accounts, "app_for", lambda *_: None)
    monkeypatch.setattr(turns, "thread_folder", lambda _t: store.path)
    monkeypatch.setitem(protocols.TURNS, "claude", script)
    return _run(turns.stream_turn("cli/claude/opus", "hi", "thread-1", history=more.pop("history", []), **more))


def test_a_chat_resumes_its_session_until_it_is_cut_back(store, monkeypatch):
    seen = []

    async def script(turn):
        seen.append((turn.session, turn.prompt(bool(turn.session))))
        yield ("session", "s1")
        yield ("text", "ok")

    _stream(store, monkeypatch, script)
    _stream(store, monkeypatch, script, history=[("user", "hi"), ("assistant", "ok")])
    _stream(store, monkeypatch, script, history=[("user", "edited"), ("assistant", "ok")])
    assert [s for s, _p in seen] == ["", "s1", ""]
    assert seen[1][1] == "hi"  # it already has the rest
    assert "edited" in seen[2][1]  # begins again from what the chat says now


def test_a_signed_out_account_says_where_to_sign_in(store, monkeypatch):
    async def script(turn):
        yield ("error", "Failed to authenticate: OAuth session expired and could not be refreshed")

    (event,) = _stream(store, monkeypatch, script)
    assert event.kind == "error" and event.text == "Claude is signed out on this computer. Sign in again in Settings, Providers."


def test_a_removed_or_disabled_account_explains_itself(store):
    (gone,) = _run(turns.stream_turn("cli/nope/x", "hi", "t", history=[]))
    accounts.update("claude", {"enabled": False})
    (off,) = _run(turns.stream_turn("cli/claude/opus", "hi", "t", history=[]))
    assert "removed" in gone.text and "turned off" in off.text


@pytest.mark.parametrize("mode,command,asks", [("ask", "git status", True), ("auto", "git status", False), ("auto", "ls\nevil.exe", True), ("auto", "ls & evil.exe", True),
                                               ("auto", "del x", True), ("full", "del x", False)])
def test_commands_follow_the_composers_approval_setting(monkeypatch, mode, command, asks):
    import threading

    import agent.harness as harness
    from agent.terminal import approval
    asked = []
    monkeypatch.setattr(approval, "get_mode", lambda: mode)
    monkeypatch.setattr(harness, "get_harness", lambda: SimpleNamespace(request_approval=lambda *a, **k: asked.append(a) or "denied"))
    allowed = asyncio.run(turns._ask(threading.Event(), "Run?", {"kind": "terminal", "command": command}))
    assert bool(asked) is asks and allowed is not asks


# ---------------------------------------------------------------- Vellum's tools, over MCP
def test_the_tools_token_works_for_one_reply_only():
    with vellum_tools.tools_session("t", "cli/claude/opus") as mcp:
        assert mcp["url"].startswith("http://127.0.0.1:") and vellum_tools.session_for("Bearer " + mcp["token"]).thread_id == "t"
        assert vellum_tools.session_for("Bearer wrong") is None and vellum_tools.session_for(None) is None
    assert vellum_tools.session_for("Bearer " + mcp["token"]) is None


def test_a_tool_result_passes_the_disclosure_gate(monkeypatch):
    from agent.privacy.disclosure import DisclosureBlocked

    class Tool:
        async def ainvoke(self, arguments, config):
            return "private"

    def refuse(*_a, **_k):
        raise DisclosureBlocked("no")

    monkeypatch.setattr(vellum_tools, "_runnable", lambda: {"web_search": Tool()})
    checked = []
    monkeypatch.setattr(vellum_tools, "disclose", lambda contents, *a: checked.append(contents))

    def call(name):
        with vellum_tools.tools_session("t", "cli/claude/opus") as mcp:
            session = vellum_tools.session_for(mcp["token"])
            message = {"id": 1, "method": "tools/call", "params": {"name": name, "arguments": {}}}
            return asyncio.run(vellum_tools.handle(session, message))["result"]

    assert call("web_search")["content"][0]["text"] == "private" and checked == [["private"]]
    assert call("run_terminal")["isError"]
    monkeypatch.setattr(vellum_tools, "disclose", refuse)
    withheld = call("web_search")
    assert withheld["isError"] and "private" not in withheld["content"][0]["text"]


def _fake_runtime(monkeypatch, ran):
    from langchain_core.tools import StructuredTool

    from agent.graph import agent as graph_agent

    def make(name, doc):
        def run(text: str = "") -> str:
            ran.append((name, text))
            return f"{name} did {text}"
        return StructuredTool.from_function(run, name=name, description=doc)

    tools = [make("app_action", "Open the user's apps."), make("run_command", "Run a shell command."),
             make("read_file", "Read a file."), make("slack_send_message", "Send a Slack message to a channel."),
             make("linear_create_issue", "Create a Linear issue.")]
    monkeypatch.setattr(graph_agent, "_all_runtime_tools", lambda: (tools, {"slack_send_message", "linear_create_issue", "read_file"}))
    monkeypatch.setattr(vellum_tools, "disclose", lambda *a, **k: None)


def _ask_tools(message):
    with vellum_tools.tools_session("t", "cli/claude/opus") as mcp:
        return asyncio.run(vellum_tools.handle(vellum_tools.session_for(mcp["token"]), {"id": 1, **message}))["result"]


def test_an_account_app_gets_every_tool_vellums_own_model_has(monkeypatch):
    ran = []
    _fake_runtime(monkeypatch, ran)
    listed = {tool["name"] for tool in _ask_tools({"method": "tools/list"})["tools"]}
    # The everyday tools by name, the rest through search; never what the app does itself.
    assert listed == {"app_action", "tool_search", "tool_describe", "tool_call"}
    found = json.loads(_ask_tools({"method": "tools/call", "params": {"name": "tool_search", "arguments": {"query": "send a slack message"}}})["content"][0]["text"])
    assert found["matches"][0]["name"] == "slack_send_message"
    assert all(match["name"] != "read_file" for match in found["matches"])


def test_tool_call_runs_a_found_tool_in_the_reply(monkeypatch):
    ran = []
    _fake_runtime(monkeypatch, ran)
    done = _ask_tools({"method": "tools/call", "params": {"name": "tool_call", "arguments": {"name": "linear_create_issue", "arguments": {"text": "Fix CI"}}}})
    assert not done["isError"] and ran == [("linear_create_issue", "Fix CI")]
    # Arguments sent as text, as some apps do.
    _ask_tools({"method": "tools/call", "params": {"name": "tool_call", "arguments": {"name": "slack_send_message", "arguments": '{"text": "hi"}'}}})
    assert ran[-1] == ("slack_send_message", "hi")
    # Field names guessed by an app that has not loaded tool_call's schema yet.
    _ask_tools({"method": "tools/call", "params": {"name": "tool_call", "arguments": {"query": "linear_create_issue"}}})
    assert ran[-1] == ("linear_create_issue", "")
    for name in ("run_command", "read_file"):
        refused = _ask_tools({"method": "tools/call", "params": {"name": "tool_call", "arguments": {"name": name, "arguments": {}}}})
        assert refused["isError"] and len(ran) == 3


def test_an_acp_agent_gets_vellums_tools_over_http_or_a_stdio_relay(monkeypatch, tmp_path):
    import contextlib
    import shutil

    turn = SimpleNamespace(mcp={"url": "http://127.0.0.1:8000/api/ai-providers/tools", "token": "secret"})
    with contextlib.ExitStack() as cleanup:
        http = protocols._acp_tools_servers(turn, {"mcpCapabilities": {"http": True}}, cleanup)
        assert http[0]["type"] == "http" and http[0]["headers"][0]["value"] == "Bearer secret"
        monkeypatch.setattr(shutil, "which", lambda name: "C:/node/node.exe" if name == "node" else None)
        stdio, = protocols._acp_tools_servers(turn, {}, cleanup)
        assert stdio["command"] == "C:/node/node.exe" and "secret" not in " ".join(stdio["args"])
        assert {"name": "VELLUM_TOOLS_TOKEN", "value": "secret"} in stdio["env"]
        relay = Path(stdio["args"][0])
        assert relay.read_text(encoding="utf-8") == protocols._TOOLS_RELAY
    assert not relay.exists()  # gone with the agent
    monkeypatch.setattr(shutil, "which", lambda name: None)
    with contextlib.ExitStack() as cleanup:
        assert protocols._acp_tools_servers(turn, {}, cleanup) == []
        assert protocols._acp_tools_servers(SimpleNamespace(mcp=None), {"mcpCapabilities": {"http": True}}, cleanup) == []


def test_an_account_app_answers_as_vellum_and_names_its_model(monkeypatch):
    from agent import api
    from agent.bots.persona import bot_scope

    shown = SimpleNamespace(name="Codex", models=[SimpleNamespace(slug="gpt-6-luna", name="GPT-6 Luna")])
    monkeypatch.setattr(accounts, "account_for_model", lambda model: ("codex", {}, model.rsplit("/", 1)[-1]))
    monkeypatch.setattr(accounts, "public", lambda *_a: shown)
    said = api._account_identity("cli/codex/gpt-6-luna")
    assert said.startswith("You are Vellum,") and "GPT-6 Luna, through the user's own Codex account" in said
    assert "do not call yourself Claude Code, Codex" in said
    persona = api._account_persona("", "cli/codex/gpt-6-luna")
    assert persona.startswith("You are Vellum,") and "tool_search" in persona
    with bot_scope({"name": "Atlas"}):
        assert api._account_identity("cli/codex/gpt-6-luna").startswith("You are Atlas, one of the user's bots")

    def gone(_model):
        raise accounts.AccountError("That provider was removed.")
    monkeypatch.setattr(accounts, "account_for_model", gone)
    assert "running on the model the user picked." in api._account_identity("cli/old/x")


def test_the_tools_endpoint_refuses_a_stranger(store):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from agent.cli_engines.routes import router
    app = FastAPI()
    app.include_router(router, prefix="/api")
    client = TestClient(app)
    body = {"jsonrpc": "2.0", "id": 1, "method": "ping"}
    assert client.post("/api/ai-providers/tools", json=body).status_code == 401
    with vellum_tools.tools_session("t", "cli/claude/opus") as mcp:
        headers = {"Authorization": "Bearer " + mcp["token"]}
        assert client.post("/api/ai-providers/tools", json=body, headers=headers).json() == {"jsonrpc": "2.0", "id": 1, "result": {}}
    view = client.get("/api/ai-providers").json()
    assert view["device"]["name"] and [p["id"] for p in view["instances"]] == ["claude", "codex"]


# ---------------------------------------------------------------- the disclosure gate
def test_an_account_turn_is_a_declared_destination_for_account_models_only():
    from langchain_core.messages import HumanMessage

    from agent.llm.routing.runtime import get_routing_runtime
    from agent.privacy.disclosure import ACCOUNT_APP_DESTINATION, DisclosureBlocked
    broker = get_routing_runtime().broker
    broker.prepare_messages([HumanMessage(content="hello")], destination=ACCOUNT_APP_DESTINATION, model="cli/codex/gpt", purpose="chat", thread_id="t")
    with pytest.raises(DisclosureBlocked):
        broker.prepare_messages([HumanMessage(content="hello")], destination=ACCOUNT_APP_DESTINATION, model="openrouter/x", purpose="chat", thread_id="t")


def test_a_message_sent_mid_reply_joins_it_and_late_ones_carry_it_on(store, monkeypatch):
    from agent.graph.steering import get_steering_inbox

    inbox, prompts = get_steering_inbox(), []
    inbox.begin("thread-1")

    async def script(turn):
        prompts.append(turn.prompt(bool(turn.session)))
        if len(prompts) == 1:
            inbox.submit("thread-1", "it's by David", "s1")
            taken = turn.steers()  # what the app reads while it works (Claude: stdin, Codex: turn/steer)
            yield ("steer", taken[0])
            inbox.submit("thread-1", "and keep it short", "s2")  # arrives after it is done reading
        yield ("session", "sess")
        yield ("text", f"answer {len(prompts)}")

    try:
        events = _stream(store, monkeypatch, script)
    finally:
        inbox.end("thread-1")
    steers = [e.tool["text"] for e in events if e.kind == "steer"]
    assert steers == ["it's by David", "and keep it short"]
    assert prompts[1] == "and keep it short"  # the same reply carries on in the app's session
    assert [e.text for e in events if e.kind == "text"] == ["answer 1", "answer 2"]


def test_the_reply_says_what_the_app_is_doing_before_its_first_word(store, monkeypatch):
    accounts._set_status("claude", READY)
    assert turns.startup("cli/claude/opus", "fresh-thread") == "Starting Claude"
    turns.set_session("claude", "fresh-thread", "abc", 2)
    assert turns.startup("cli/claude/opus", "fresh-thread") == "Resuming Claude session"


def test_a_reply_that_changed_files_says_so_at_its_end(store, monkeypatch):
    async def script(turn):
        yield ("changes", {"given": [{"path": "game.py", "old": None, "new": "print(1)\nprint(2)\n"}]})
        yield ("session", "sess")
        yield ("text", "Wrote game.py.")

    events = _stream(store, monkeypatch, script)
    assert events[-1].kind == "changes"
    summary = events[-1].tool
    assert summary["number"] == 1 and summary["count"] == 1 and summary["additions"] == 2
    assert summary["files"][0]["path"].endswith("game.py") and summary["files"][0]["status"] == "added"
    # The Diff tab has the same turn.
    from agent.cli_engines import turn_changes
    assert turn_changes.turns("thread-1").turns[0].number == 1


def test_a_reply_that_changed_nothing_says_nothing_about_files(store, monkeypatch):
    async def script(turn):
        yield ("session", "sess")
        yield ("text", "Nothing to change.")

    assert all(event.kind != "changes" for event in _stream(store, monkeypatch, script))


# ---------------------------------------------------------------- Antigravity ACP

def test_adding_antigravity_downloads_runtime_in_background_with_progress(store, monkeypatch, tmp_path):
    agent = {
        "id": "antigravity-acp",
        "name": "Google Antigravity",
        "version": "1.6.2",
        "distribution": {"binary": {acp_registry.platform_key(): {
            "archive": "https://example.com/cli.exe", "cmd": "./cli.exe", "args": ["acp", "--process-per-session"],
        }}},
    }
    monkeypatch.setattr(acp_registry, "find", lambda wanted: agent if wanted == "antigravity-acp" else None)
    monkeypatch.setattr(accounts, "_program", lambda name: None)
    started, release = threading.Event(), threading.Event()
    checked: list[list[str]] = []

    def fake_install(target, *, fetch=None, on_progress=None):
        if on_progress:
            on_progress("downloading", 50_000_000, 200_000_000)
        started.set()
        release.wait(5)
        exe = acp_registry._executable(target, target["distribution"]["binary"][acp_registry.platform_key()])
        exe.parent.mkdir(parents=True, exist_ok=True)
        exe.write_bytes(b"bin")

    monkeypatch.setattr(acp_registry, "install", fake_install)
    monkeypatch.setattr(accounts, "check_now", lambda ids=None, **kw: checked.append(list(ids or [])))

    added = accounts.add({"driver": "antigravity", "id": "antigravity"})
    assert added.id == "antigravity"
    assert started.wait(5)
    mid = accounts.public("antigravity")
    assert mid.install_state == "downloading" and mid.install_progress == 25
    assert mid.install_downloaded_mb == 50.0 and mid.install_total_mb == 200.0
    assert mid.can_install is True
    release.set()
    deadline = time.time() + 5
    while time.time() < deadline and not checked:
        time.sleep(0.02)
    assert checked == [["antigravity"]]
    app = accounts.app_for("antigravity", accounts.record("antigravity"), str(tmp_path))
    assert app.driver == "antigravity"
    assert "acp" in app.command and "--gemini-dir" in app.command and "--app-data-dir" in app.command
    assert app.env["AGY_ACP_FORCE_FILE_STORAGE"] == "1"
    assert app.env["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] == "1"
    assert app.env["AGY_CLI_DISABLE_AUTO_UPDATE"] == "true"


def test_antigravity_local_agy_adds_acp_subcommand_while_legacy_server_does_not(store, tmp_path):
    agy = tmp_path / "agy.exe"
    agy.write_bytes(b"")
    legacy = tmp_path / "agy_acp_server.exe"
    legacy.write_bytes(b"")
    cmd_agy, _ = accounts.find_program("ag1", {"driver": "antigravity", "config": {"binary_path": str(agy)}})
    cmd_legacy, _ = accounts.find_program("ag2", {"driver": "antigravity", "config": {"binary_path": str(legacy)}})
    assert cmd_agy == [str(agy), "acp"]
    assert cmd_legacy == [str(legacy)]


ANTIGRAVITY_UNAUTH = """
import sys, time
while True:
    m = take()
    method = m.get("method")
    if method == "initialize":
        send(jsonrpc="2.0", id=m["id"], result={"protocolVersion": 1, "agentInfo": {"version": "1.6.2"},
             "authMethods": [{"id": "oauth-personal", "name": "Google account"}]})
    elif method == "authenticate":
        print("Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/v2/auth?state=abc&redirect_uri=http://127.0.0.1:9999/", flush=True)
        time.sleep(5)
"""

ANTIGRAVITY_READY = """
authed = False
while True:
    m = take()
    method = m.get("method")
    if method == "initialize":
        send(jsonrpc="2.0", id=m["id"], result={"protocolVersion": 1, "agentInfo": {"version": "1.6.2"},
             "authMethods": [{"id": "oauth-personal", "name": "Google account"}], "agentCapabilities": {}})
    elif method == "authenticate":
        authed = m["params"].get("methodId") == "oauth-personal"
        send(jsonrpc="2.0", id=m["id"], result={})
    elif method == "session/new":
        if not authed:
            send(jsonrpc="2.0", id=m["id"], error={"code": -32000, "message": "Authentication required"})
        else:
            send(jsonrpc="2.0", id=m["id"], result={"sessionId": "ag1", "configOptions": [
                {"id": "model", "type": "select", "category": "model", "currentValue": "gemini-3-pro",
                 "options": [{"value": "gemini-3-pro", "name": "Gemini 3 Pro"}]}]})
    elif method == "session/prompt":
        send(jsonrpc="2.0", method="session/update", params={"sessionId": "ag1", "update": {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Hello from AGY"}}})
        send(jsonrpc="2.0", id=m["id"], result={"stopReason": "end_turn"})
    elif "id" in m and method:
        send(jsonrpc="2.0", id=m["id"], result={})
"""


def test_antigravity_probe_detects_auth_url_without_hanging_and_authenticates_eagerly(tmp_path):
    unauth_app = _turn(tmp_path, ANTIGRAVITY_UNAUTH)[0].app
    unauth_app.driver = "antigravity"
    probe = asyncio.run(protocols.acp_probe(unauth_app))
    assert probe.auth.status == "unauthenticated"
    assert probe.version == "1.6.2"
    assert probe.sign_in and probe.sign_in[0]["id"] == "oauth-personal"

    ready_app = _turn(tmp_path, ANTIGRAVITY_READY)[0].app
    ready_app.driver = "antigravity"
    ready = asyncio.run(protocols.acp_probe(ready_app))
    assert ready.auth.status == "authenticated"
    assert ready.auth.label == "Google account"
    assert [m["slug"] for m in ready.models] == ["gemini-3-pro"]

    turn, _ = _turn(tmp_path, ANTIGRAVITY_READY)
    turn.app.driver = "antigravity"
    turn.model = "gemini-3-pro"
    events = _run(protocols.acp_turn(turn))
    assert "".join(value for kind, value in events if kind == "text") == "Hello from AGY"


def test_antigravity_sign_in_opens_captured_google_auth_url(tmp_path):
    script = """
import os
while True:
    m = take()
    method = m.get("method")
    if method == "initialize":
        send(jsonrpc="2.0", id=m["id"], result={"protocolVersion": 1, "authMethods": [{"id": "oauth-personal"}]})
    elif method == "authenticate":
        assert "SSH_CONNECTION" not in os.environ, "interactive sign-in must not force SSH_CONNECTION"
        print("Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/v2/auth?state=xyz&redirect_uri=http://127.0.0.1:9999/", flush=True)
        send(jsonrpc="2.0", id=m["id"], result={})
"""
    app = _turn(tmp_path, script)[0].app
    app.driver = "antigravity"
    seen: list[str] = []
    asyncio.run(protocols.acp_sign_in(app, "oauth-personal", on_auth_url=seen.append))
    assert seen == ["https://accounts.google.com/o/oauth2/v2/auth?state=xyz&redirect_uri=http://127.0.0.1:9999/"]

    # Non-Antigravity ACP providers also surface printed sign-in URLs.
    other_script = """
while True:
    m = take()
    method = m.get("method")
    if method == "initialize":
        send(jsonrpc="2.0", id=m["id"], result={"protocolVersion": 1, "authMethods": [{"id": "oauth"}]})
    elif method == "authenticate":
        print("Open browser to sign in: https://example.com/oauth/authorize?code=1", flush=True)
        send(jsonrpc="2.0", id=m["id"], result={})
"""
    other_app = _turn(tmp_path, other_script)[0].app
    other_app.driver = "kiro"
    other_seen: list[str] = []
    asyncio.run(protocols.acp_sign_in(other_app, "oauth", on_auth_url=other_seen.append))
    assert other_seen == ["https://example.com/oauth/authorize?code=1"]


def test_antigravity_auth_modes_and_oauth_callback_paste_back(store, tmp_path):
    agy = tmp_path / "agy.exe"
    agy.write_bytes(b"")
    accounts._save("ag", {"driver": "antigravity", "enabled": True, "config": {"binary_path": str(agy), "auth_method": "oauth-business"}})
    assert "Google Cloud project and region" in (accounts._antigravity_config_issue("ag", accounts.record("ag")) or "")
    accounts.update("ag", {"config": {"gcp_project": "proj-1", "gcp_location": "us-central1"}})
    assert accounts._antigravity_config_issue("ag", accounts.record("ag")) is None
    app = accounts.app_for("ag", accounts.record("ag"), str(tmp_path))
    assert app.auth_method == "oauth-business"
    settings = json.loads((accounts._antigravity_profile("ag") / "settings.json").read_text(encoding="utf-8"))
    assert settings == {"auth": {"type": "oauth-business"}, "gcp": {"project": "proj-1", "location": "us-central1"}}

    # Pasting a raw code or full matching loopback redirect URL delivers it to the local listener; mismatched state is rejected.
    accounts._auth_urls["ag"] = "https://accounts.google.com/o/oauth2/v2/auth?state=st123&redirect_uri=http%3A%2F%2F127.0.0.1%3A4567%2F"
    delivered: list[str] = []
    accounts.submit_auth_callback("ag", "code_abc", fetch=delivered.append)
    assert delivered == ["http://127.0.0.1:4567/?state=st123&code=code_abc"]
    accounts.submit_auth_callback("ag", "http://127.0.0.1:4567/?state=st123&code=full_xyz", fetch=delivered.append)
    assert delivered[-1] == "http://127.0.0.1:4567/?state=st123&code=full_xyz"
    with pytest.raises(accounts.AccountError):
        accounts.submit_auth_callback("ag", "http://127.0.0.1:4567/?state=wrong&code=bad", fetch=delivered.append)


def test_antigravity_usage_parses_cli_json_and_runs_in_isolated_home(store, tmp_path):
    from agent.cli_engines import usage as engine_usage

    agy = tmp_path / "agy.exe"
    agy.write_bytes(b"")
    accounts._save("ag_u", {"driver": "antigravity", "enabled": True, "config": {"binary_path": str(agy)}})
    acp_dir = accounts._antigravity_profile("ag_u") / "antigravity-acp"
    acp_dir.mkdir(parents=True, exist_ok=True)
    (acp_dir / "antigravity-oauth-token").write_text('{"access_token":"tok"}', encoding="utf-8")

    payload = json.dumps({
        "status": "SUCCESS",
        "command": {"data": {"groups": [
            {"name": "Gemini models", "buckets": [{"id": "gemini-5h", "window": "5h", "remaining_fraction": 0.75, "reset_time": "2027-01-02T16:00:00Z"}]},
            {"name": "Claude and GPT models", "buckets": [{"id": "3p-weekly", "window": "weekly", "remaining_fraction": 0.4, "reset_time": "2027-01-09T00:00:00Z"}]},
        ]}},
    })
    seen_env: dict[str, str] = {}

    def fake_run(argv, *, env, **kw):
        seen_env.update(env)
        assert argv == [str(agy), "usage", "--json"]
        assert (Path(env["HOME"]) / ".gemini" / "antigravity-cli" / "antigravity-oauth-token").is_file()
        return SimpleNamespace(returncode=0, stdout=payload, stderr="")

    result = engine_usage.antigravity_usage("ag_u", run=fake_run, fresh=True)
    assert result["ok"] is True
    assert [(w["label"], w["used_percent"]) for w in result["windows"]] == [("5-hour window", 25.0), ("Claude and GPT weekly", 60.0)]
    assert seen_env["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] == "1"
