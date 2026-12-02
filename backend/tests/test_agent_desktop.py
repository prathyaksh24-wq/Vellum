from __future__ import annotations

import json
from pathlib import Path

import pytest

from agent.computer_use import agent_desktop as cli
from agent.computer_use_runtime import ComputerUseRuntime
from agent.tools import agent_desktop as tool

HELP = """Reliable computer use for AI agents

Usage: agent-desktop [OPTIONS] [COMMAND]

Commands:
  snapshot                   Capture accessibility tree as structured JSON with @ref IDs
  click                      Click element via accessibility press action
  close-app                  Quit an application gracefully (--force to terminate)
  list-notifications         List notifications from Notification Center
  batch                      Execute a bounded, sequential, non-atomic JSON command batch
  mcp                        Serve every command as an MCP tool over stdio
  help                       Print this message or the help of the given subcommand(s)

Options:
  -v, --verbose              Enable debug logging to stderr
"""
COMMANDS = cli.parse_commands(HELP)


def test_parse_commands_reads_help_and_hides_mcp_and_help():
    assert COMMANDS == ("snapshot", "click", "close-app", "list-notifications", "batch")


@pytest.mark.parametrize("command,args,headed,tier", [
    ("snapshot", [], False, cli.Tier.READ),
    ("list-notifications", [], False, cli.Tier.READ),
    ("list-notifications", [], True, cli.Tier.ACT),
    ("click", ["@s1:e1"], False, cli.Tier.ACT),
    ("press", ["win+l", "--force"], False, cli.Tier.CONSEQUENTIAL),
    ("close-app", ["notepad"], False, cli.Tier.CONSEQUENTIAL),
    ("some-future-command", [], False, cli.Tier.CONSEQUENTIAL),
    ("batch", [json.dumps([{"command": "snapshot", "args": []}, {"command": "click", "args": ["@s1:e2"]}])],
     False, cli.Tier.ACT),
    ("batch", [json.dumps([{"command": "close-app", "args": ["notepad"]}])], False, cli.Tier.CONSEQUENTIAL),
])
def test_command_tier(command, args, headed, tier):
    assert cli.command_tier(command, args, headed=headed) == tier


@pytest.mark.parametrize("args,message", [
    (["--session", "x"], "--session"),
    (["--trace=x.jsonl"], "--trace"),
    (["--headed"], "headed=true"),
])
def test_prepare_rejects_flags_vellum_owns(args, message):
    with pytest.raises(cli.AgentDesktopError) as error:
        cli.prepare("snapshot", args, commands=COMMANDS)
    assert message in str(error.value)


def test_prepare_rejects_unknown_and_hidden_commands_and_bad_batches():
    with pytest.raises(cli.AgentDesktopError, match="no `teleport`"):
        cli.prepare("teleport", [], commands=COMMANDS)
    with pytest.raises(cli.AgentDesktopError):
        cli.prepare("mcp", [], commands=COMMANDS)
    with pytest.raises(cli.AgentDesktopError, match="batch step"):
        cli.prepare("batch", [json.dumps([{"command": "mcp", "args": []}])], commands=COMMANDS)
    with pytest.raises(cli.AgentDesktopError, match="--session"):
        cli.prepare("batch", [json.dumps([{"command": "snapshot", "args": ["--session", "x"]}])], commands=COMMANDS)


def test_build_argv_adds_session_headed_and_saves_screenshots(tmp_path):
    call = cli.PreparedCall("screenshot", ("--app", "notepad", "../../evil.png"), cli.Tier.READ, True)
    argv = cli.build_argv(call, Path("ad.exe"), session="run-1", screenshot_dir=tmp_path / "shots")

    assert argv[:4] == ["ad.exe", "--session", "run-1", "--headed"]
    assert argv[4:7] == ["screenshot", "--app", "notepad"]
    assert argv[-1] == str(tmp_path / "shots" / "evil.png")


def test_screenshot_without_path_gets_a_file_instead_of_base64(tmp_path):
    call = cli.PreparedCall("screenshot", ("--app", "notepad"), cli.Tier.READ, False)
    argv = cli.build_argv(call, Path("ad.exe"), session="s", screenshot_dir=tmp_path)
    assert argv[-1].endswith(".png") and argv[-1].startswith(str(tmp_path))


def test_parse_envelope_and_compact_output():
    envelope = cli.parse_envelope("snapshot", '{"version":"2.6","ok":true,"command":"snapshot","data":{"img":"'
                                  + "A" * 5000 + '"}}', "", 0)
    assert "version" not in envelope
    text = cli.compact_output(envelope)
    assert "binary data omitted" in text
    assert cli.compact_output({"ok": True, "data": "x" * 100}, limit=50).endswith("use find.]")
    failed = cli.parse_envelope("click", "", "boom", 2)
    assert failed["ok"] is False and failed["error"]["disposition"]["retry"] == "safe"


def test_ensure_session_starts_once_and_reuses(monkeypatch, tmp_path):
    calls = []

    def fake_run(argv, **kwargs):
        calls.append(argv)
        (tmp_path / "sessions" / "run-7").mkdir(parents=True)

        class Done:
            stdout = '{"ok":true,"command":"session","data":{"session_id":"run-7"}}'
            stderr = ""
            returncode = 0
        return Done()

    monkeypatch.setattr(cli.subprocess, "run", fake_run)
    env = {"AGENT_DESKTOP_HOME": str(tmp_path)}

    assert cli.ensure_session("chat 1", Path("ad.exe"), env) == "run-7"
    assert cli.ensure_session("chat 1", Path("ad.exe"), env) == "run-7"
    assert calls == [["ad.exe", "session", "start", "--name", "vellum-chat-1"]]


def test_session_name_is_safe():
    assert cli.session_name("a b/c") == "vellum-a-b-c"
    assert len(cli.session_name("x" * 200)) == 64


def test_public_args_hide_typed_text():
    call = cli.PreparedCall("set-value", ("@s1:e3", "my secret"), cli.Tier.ACT, False)
    assert cli.public_args(call) == ["@s1:e3", "[text]"]


# ---------------------------------------------------------------------- permissions

@pytest.fixture
def runtime(monkeypatch, tmp_path):
    runtime = ComputerUseRuntime(state_path=tmp_path / "mode.json", event_log_path=tmp_path / "events.jsonl")
    monkeypatch.setattr(tool, "computer_use_runtime", runtime)
    from agent.computer_use import session as session_module
    monkeypatch.setattr(tool, "computer_use_session", session_module.ComputerUseSession(runtime=runtime))
    return runtime


def _call(command, tier, headed=False):
    return cli.PreparedCall(command, (), tier, headed)


def test_reading_needs_no_permission(runtime, monkeypatch):
    monkeypatch.setattr(tool, "_approval", lambda *a: pytest.fail("no approval for reads"))
    tool.authorize(_call("snapshot", cli.Tier.READ), thread_id="t1")
    assert runtime.is_enabled() is False


def test_first_action_asks_once_then_runs(runtime, monkeypatch):
    asked = []
    monkeypatch.setattr(tool, "_approval", lambda title, description, call: asked.append(title) or "approved")

    tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")
    tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")

    assert asked == ["Let Vellum use your computer"]
    assert runtime.is_enabled() is True


def test_denied_action_does_not_enable(runtime, monkeypatch):
    monkeypatch.setattr(tool, "_approval", lambda *a: "denied")
    with pytest.raises(cli.AgentDesktopError) as error:
        tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")
    assert error.value.code == "APPROVAL_DENIED"
    assert runtime.is_enabled() is False


def test_consequential_asks_every_time_but_not_twice_for_the_first(runtime, monkeypatch):
    asked = []
    monkeypatch.setattr(tool, "_approval", lambda title, description, call: asked.append(title) or "approved")

    tool.authorize(_call("close-app", cli.Tier.CONSEQUENTIAL), thread_id="t1")
    tool.authorize(_call("close-app", cli.Tier.CONSEQUENTIAL), thread_id="t1")

    assert asked == ["Let Vellum use your computer", "Allow agent-desktop close-app"]


def test_full_access_never_asks(runtime, monkeypatch):
    runtime.set_full_access(True)
    monkeypatch.setattr(tool, "_approval", lambda *a: pytest.fail("full access must not ask"))

    tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")
    tool.authorize(_call("close-app", cli.Tier.CONSEQUENTIAL), thread_id="t1")

    assert runtime.is_enabled() is True


def test_user_stand_down_wins_over_full_access(runtime, monkeypatch):
    runtime.set_full_access(True)
    tool.computer_use_session.start(source="agent")
    tool.computer_use_session.stop(source="ui")

    with pytest.raises(cli.AgentDesktopError) as error:
        tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")
    assert error.value.code == "STOPPED_BY_USER"

    runtime.note_user_turn()
    tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")
    assert runtime.is_enabled() is True


def test_paused_blocks_actions(runtime):
    tool.computer_use_session.start(source="ui")
    tool.computer_use_session.pause()
    with pytest.raises(cli.AgentDesktopError) as error:
        tool.authorize(_call("click", cli.Tier.ACT), thread_id="t1")
    assert error.value.code == "PAUSED"


def test_tool_returns_vellum_refusal_as_an_envelope(runtime, monkeypatch):
    monkeypatch.setattr(cli, "available_commands", lambda binary=None: COMMANDS)
    result = json.loads(tool.run_agent_desktop("snapshot", ["--session", "x"]))
    assert result["ok"] is False and result["error"]["code"] == "INVALID_ARGS"
    assert result["source"] == "vellum"


def test_tool_runs_the_cli_with_the_chat_session(runtime, monkeypatch):
    monkeypatch.setattr(cli, "available_commands", lambda binary=None: COMMANDS)
    seen = {}

    def fake_run(call, *, thread_id=None, stdin="", timeout=0):
        seen.update(command=call.command, args=call.args, thread_id=thread_id, stdin=stdin)
        return {"ok": True, "command": call.command, "data": {"apps": []}}

    monkeypatch.setattr(cli, "run", fake_run)
    built = tool.agent_desktop_tool()
    result = json.loads(built.invoke({"command": "snapshot", "args": ["-i"]},
                                     config={"configurable": {"thread_id": "chat-9"}}))

    assert result["ok"] is True and result["data"] == {"apps": []}
    assert "focused window" in result["vellum_hint"]
    assert seen == {"command": "snapshot", "args": ("-i",), "thread_id": "chat-9", "stdin": ""}
    assert "snapshot" in json.dumps(built.args_schema.model_json_schema())


def test_tool_reports_missing_binary(runtime, monkeypatch):
    monkeypatch.setattr(cli, "available_commands", lambda binary=None: ())
    monkeypatch.setattr(cli, "resolve_binary", lambda: None)
    result = json.loads(tool.run_agent_desktop("status"))
    assert result["error"]["code"] == "NOT_INSTALLED"


def test_refused_calls_get_usage_and_ref_hints(monkeypatch):
    monkeypatch.setattr(cli, "usage", lambda command, limit=1800: "Usage: agent-desktop type [OPTIONS] <REF> [TEXT]")
    missing = cli.add_recovery_hints({"ok": False, "command": "type", "error": {
        "code": "INVALID_ARGS", "message": "required arguments were not provided: <TEXT>"}}, "type")
    bad_ref = cli.add_recovery_hints({"ok": False, "command": "click", "error": {
        "code": "INVALID_ARGS", "message": "Invalid snapshot_id 's1': use the value returned by snapshot"}}, "click")
    vellum = cli.add_recovery_hints({"ok": False, "source": "vellum", "error": {"code": "INVALID_ARGS"}}, "type")

    assert missing["usage"].startswith("Usage: agent-desktop type")
    assert "snapshot" in bad_ref["vellum_hint"]
    assert "usage" not in vellum and "vellum_hint" not in vellum


def test_prepare_drops_repeated_command_words():
    call = cli.prepare("list-apps", ["agent-desktop", "list-apps", "--app", "calc"],
                       commands=("list-apps",))
    assert call.args == ("--app", "calc")


def test_agent_permission_covers_one_chat_but_user_enable_covers_all(runtime, monkeypatch):
    asked = []
    monkeypatch.setattr(tool, "_approval", lambda title, description, call: asked.append(title) or "approved")

    tool.authorize(_call("click", cli.Tier.ACT), thread_id="chat-a")
    tool.authorize(_call("click", cli.Tier.ACT), thread_id="chat-b")
    assert asked == ["Let Vellum use your computer"] * 2

    tool.computer_use_session.start(source="ui")
    tool.authorize(_call("click", cli.Tier.ACT), thread_id="chat-c")
    assert len(asked) == 2


def test_launch_not_found_says_app_is_likely_missing():
    result = cli.add_recovery_hints({"ok": False, "error": {"code": "APP_NOT_FOUND", "message": "x"}}, "launch")
    assert "not installed" in result["vellum_hint"]
    assert "start-menu" not in result["vellum_hint"]


def test_launch_by_display_name_opens_the_start_menu_app(monkeypatch):
    from agent.computer_use import start_apps

    apps = [{"name": "ChatGPT", "app_id": "OpenAI.ChatGPT!App"}, {"name": "Calculator", "app_id": "Calc!App"},
            {"name": "Uninstall ChatGPT", "app_id": "x"}]
    assert start_apps.find_start_app("chatgpt app", apps)["app_id"] == "OpenAI.ChatGPT!App"
    assert start_apps.find_start_app("the calculator", apps)["app_id"] == "Calc!App"
    assert start_apps.find_start_app("spotify", apps) is None

    opened = []
    monkeypatch.setattr(start_apps, "list_start_apps", lambda refresh=False: apps)
    monkeypatch.setattr(start_apps.subprocess, "Popen", lambda argv, **kw: opened.append(argv))
    result = start_apps.open_start_app("ChatGPT")
    assert result["ok"] and opened == [["explorer.exe", r"shell:AppsFolder\OpenAI.ChatGPT!App"]]
    assert start_apps.open_start_app("Spotify")["error"]["code"] == "APP_NOT_FOUND"


def test_untargeted_reads_and_launch_get_next_step_hints():
    read = cli.add_recovery_hints({"ok": True, "data": {"app": "brave.exe"}}, "snapshot", ())
    targeted = cli.add_recovery_hints({"ok": True, "data": {"app": "x"}}, "snapshot", ("--app", "x"))
    launched = cli.add_recovery_hints({"ok": True, "data": {"app": "calc.exe"}}, "launch", ("calc",))

    assert "brave.exe" in read["vellum_hint"] and "--app" in read["vellum_hint"]
    assert "vellum_hint" not in targeted
    assert "list-windows" in launched["vellum_hint"]


def test_oversized_snapshot_returns_skeleton_map(monkeypatch):
    calls = []

    def fake_run(call, *, thread_id=None, stdin="", timeout=0):
        calls.append(call.args)
        size = 50_000 if "--skeleton" not in call.args else (20_000 if "--max-depth" not in call.args else 500)
        return {"ok": True, "command": "snapshot", "data": {"tree": "x-" * size}}

    monkeypatch.setattr(cli, "run", fake_run)
    result = cli.run_snapshot(cli.PreparedCall("snapshot", ("--app", "brave.exe"), cli.Tier.READ, False))

    assert calls[0] == ("--app", "brave.exe")
    assert calls[1] == ("--app", "brave.exe", "--skeleton", "-i", "--compact")
    assert calls[2][-2:] == ("--max-depth", "4")
    assert "skeleton map" in result["vellum_hint"]


def test_narrow_snapshot_is_left_alone(monkeypatch):
    calls = []
    monkeypatch.setattr(cli, "run", lambda call, **kw: calls.append(call.args) or {"ok": True, "data": "x-" * 50_000})
    cli.run_snapshot(cli.PreparedCall("snapshot", ("--root", "@s1:e2"), cli.Tier.READ, False))
    assert len(calls) == 1
