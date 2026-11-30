import asyncio
import json
import random
from pathlib import Path

import pytest

from agent.bots import BotError, BotStore
from agent.cli_engines import detect, imports, runner, usage


@pytest.fixture
def fake_home(tmp_path, monkeypatch):
    monkeypatch.setenv("VELLUM_CLI_HOME", str(tmp_path))
    monkeypatch.delenv("CODEX_HOME", raising=False)
    monkeypatch.setattr(imports, "home", lambda: tmp_path)
    return tmp_path


def _skill(root: Path, name: str, description: str = "Does a thing.") -> Path:
    folder = root / name
    folder.mkdir(parents=True)
    (folder / "SKILL.md").write_text(f"---\nname: {name}\ndescription: {description}\n---\n\nSteps.\n", encoding="utf-8")
    return folder


# ---------- bots pick an engine ----------
def test_a_bot_runs_on_vellum_until_switched_and_switching_clears_the_model(tmp_path):
    store = BotStore(tmp_path / "bots.json", clock=lambda: 1.0, rng=random.Random(1))
    bot = store.create()
    assert bot["engine"] == "vellum"
    store.update(bot["id"], {"model": "openrouter/some:free"})
    moved = store.update(bot["id"], {"engine": "codex"})
    assert moved["engine"] == "codex" and moved["model"] is None
    both = store.update(bot["id"], {"engine": "claude", "model": "opus"})
    assert both["engine"] == "claude" and both["model"] == "opus"
    with pytest.raises(BotError):
        store.update(bot["id"], {"engine": "gemini"})


# ---------- detection and usage ----------
def test_accounts_are_read_without_returning_tokens(fake_home):
    (fake_home / ".claude").mkdir()
    (fake_home / ".claude" / ".credentials.json").write_text(json.dumps(
        {"claudeAiOauth": {"accessToken": "secret-a", "subscriptionType": "pro", "expiresAt": 9e12}}))
    (fake_home / ".claude.json").write_text(json.dumps({"oauthAccount": {"emailAddress": "a@example.com"}}))
    account = detect.claude_account()
    assert account == {"email": "a@example.com", "organization": None, "plan": "Pro", "expired": False}
    assert "secret" not in json.dumps(account)
    assert detect.codex_account() is None


def test_usage_windows_are_parsed_and_the_token_only_goes_in_the_header(fake_home):
    (fake_home / ".codex").mkdir()
    (fake_home / ".codex" / "auth.json").write_text(json.dumps({"tokens": {"access_token": "tok", "account_id": "acc"}}))
    seen = {}

    def fetch(url, headers):
        seen.update(headers)
        return 200, {"rate_limit": {"primary_window": {"used_percent": 12, "limit_window_seconds": 18000, "reset_at": 1_900_000_000},
                                    "secondary_window": {"used_percent": 140, "limit_window_seconds": 604800}}}

    result = usage.codex_usage(fetch)
    assert seen["Authorization"] == "Bearer tok" and seen["ChatGPT-Account-Id"] == "acc"
    assert [w["label"] for w in result["windows"]] == ["5-hour window", "This week"]
    assert result["windows"][1]["used_percent"] == 100.0
    assert "tok" not in json.dumps(result)
    assert usage.codex_usage(lambda url, headers: (401, None))["error"].startswith("Codex's sign-in has ended")


def test_newer_release_is_an_update():
    assert detect.version_tuple("2.1.332") > detect.version_tuple("2.1.330")
    assert detect.parse_version("codex-cli 0.171.0\n") == "0.171.0"


# ---------- running a turn ----------
class FakeProc:
    def __init__(self, lines, code=0, err=""):
        import io
        self.stdin = io.StringIO()
        self.stdout = iter(json.dumps(line) + "\n" for line in lines)
        self.stderr = io.StringIO(err)
        self.code = code

    def wait(self):
        return self.code

    def poll(self):
        return self.code

    def kill(self):
        pass


def _collect(gen):
    async def run():
        return [item async for item in gen]
    return asyncio.run(run())


@pytest.fixture
def runner_env(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "find_binary", lambda engine: f"/bin/{engine}")
    monkeypatch.setattr(runner, "workspace_dir", lambda bot_id: tmp_path)
    sessions = tmp_path / "sessions.json"
    monkeypatch.setattr(runner, "_sessions_path", lambda: sessions)
    return tmp_path


def test_claude_code_streams_text_and_keeps_its_session(runner_env):
    calls = []

    def popen(argv, **kwargs):
        calls.append(argv)
        return FakeProc([
            {"type": "system", "session_id": "s-1"},
            {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hi "}}},
            {"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "there"}}},
            {"type": "assistant", "message": {"content": [{"type": "text", "text": "Hi there"}]}},
            {"type": "result", "session_id": "s-1"},
        ])

    bot = {"id": "wren", "approval": "ask"}
    events = _collect(runner.stream_turn("claude", bot, "hello", "t1", "You are Wren.", popen=popen))
    assert [v for k, v in events if k == "text"] == ["Hi ", "there"]
    assert events[-1] == ("done", "Hi there")
    assert "--append-system-prompt" in calls[0] and "default" in calls[0]
    _collect(runner.stream_turn("claude", bot, "again", "t1", "You are Wren.", popen=popen))
    assert calls[1][calls[1].index("--resume") + 1] == "s-1"


def test_codex_retries_once_on_a_model_the_account_allows(runner_env, monkeypatch):
    monkeypatch.setattr(runner, "engine_models", lambda engine: [{"id": "gpt-allowed", "label": "Allowed"}])
    calls = []

    def popen(argv, **kwargs):
        calls.append(argv)
        if len(calls) == 1:
            return FakeProc([{"type": "turn.failed", "error": {"message": "The model is not supported on your plan"}}], code=1)
        return FakeProc([{"type": "thread.started", "thread_id": "th"},
                         {"type": "item.completed", "item": {"type": "agent_message", "text": "Done."}}])

    events = _collect(runner.stream_turn("codex", {"id": "otto", "approval": "full"}, "go", "t", "You are Otto.", popen=popen))
    assert ("note", "Your Codex default model isn't available on this account, so this reply uses gpt-allowed.") in events
    assert events[-1] == ("done", "Done.") and not any(k == "error" for k, _ in events)
    assert "gpt-allowed" in calls[1] and "workspace-write" in " ".join(calls[1])
    again = _collect(runner.stream_turn("codex", {"id": "otto", "approval": "full"}, "go", "t2", "You are Otto.", popen=popen))
    assert "gpt-allowed" in calls[2] and not any(k == "note" for k, _ in again)


def test_a_missing_app_says_so(runner_env, monkeypatch):
    monkeypatch.setattr(runner, "find_binary", lambda engine: None)
    events = _collect(runner.stream_turn("codex", {"id": "x"}, "hi", "t", ""))
    assert events == [("error", "Codex isn't installed on this computer."), ("done", "")]


# ---------- skills ----------
def test_skills_are_listed_and_brought_in_through_the_hub(fake_home, tmp_path):
    _skill(fake_home / ".claude" / "skills", "tidy-notes", "Tidies notes.")
    (fake_home / ".claude" / "skills" / ".hidden").mkdir()
    listed = imports.app_skills("claude")
    assert [s["name"] for s in listed] == ["tidy-notes"]
    skills_root = tmp_path / "vellum-skills"
    result = imports.import_skill("claude", "tidy-notes", skills_root=skills_root)
    assert result["ok"] and result["source"] == "claude-app"
    assert (skills_root / "packages" / "uncategorized" / "tidy-notes" / "SKILL.md").is_file()
    assert "tidy-notes" in imports.vellum_skill_names(skills_root)
    with pytest.raises(imports.ImportError_, match="already have"):
        imports.import_skill("claude", "tidy-notes", skills_root=skills_root)
    with pytest.raises(imports.ImportError_):
        imports.import_skill("claude", "nope", skills_root=skills_root)


def test_codex_skills_include_the_shared_agents_folder(fake_home):
    _skill(fake_home / ".codex" / "skills", "a")
    _skill(fake_home / ".agents" / "skills", "b")
    assert [s["name"] for s in imports.app_skills("codex")] == ["a", "b"]


# ---------- MCP servers ----------
def test_mcp_servers_come_in_without_copying_keys(fake_home, tmp_path, monkeypatch):
    (fake_home / ".codex").mkdir()
    tool = fake_home / "tools" / "server.exe"
    (fake_home / ".codex" / "config.toml").write_text(
        f"[mcp_servers.files]\ncommand = '{tool.as_posix()}'\nargs = ['--root', 'x']\nenv = {{ API_KEY = 'sk-123' }}\n"
        "[mcp_servers.docs]\nurl = 'https://docs.example.com/mcp'\nbearer_token_env_var = 'DOCS_TOKEN'\n"
        "[mcp_servers.off]\ncommand = 'npx'\nenabled = false\n", encoding="utf-8")
    (fake_home / ".claude.json").write_text(json.dumps({"mcpServers": {"web": {"type": "http", "url": "https://w.example/mcp"}}}))
    monkeypatch.setattr(imports, "_refresh_plugins", lambda: None)
    state = tmp_path / "imported.json"
    servers = imports.app_mcp_servers("codex")
    assert sorted(servers) == ["docs", "files"]
    public = imports.public_server("files", servers["files"])
    assert public == {"name": "files", "transport": "stdio", "target": "server.exe", "needs_keys": ["API_KEY"]}
    assert "sk-123" not in json.dumps(public)
    assert imports.ImportedMcpSource(state).discover() == []

    imports.set_mcp_imported("codex", "files", True, path=state)
    imports.set_mcp_imported("codex", "docs", True, path=state)
    imports.set_mcp_imported("claude", "web", True, path=state)
    with pytest.raises(imports.ImportError_):
        imports.set_mcp_imported("codex", "missing", True, path=state)
    records = {r.id: r for r in imports.ImportedMcpSource(state).discover()}
    assert set(records) == {"claude-code-mcp", "codex-mcp", "codex-mcp-2"}
    stdio = next(r for r in records.values() if any(c.get("command") for c in r.mcp_connectors))
    assert stdio.root == tool.parent
    from agent.mcp.plugin_runtime import _connector
    connector = _connector(stdio.id, stdio.root, stdio.mcp_connectors[0], resolve_credentials=False)
    assert connector.transport == "stdio" and Path(connector.command) == tool

    imports.set_mcp_imported("codex", "files", False, path=state)
    assert imports.imported_names("codex", state) == ["docs"]


# ---------- the chat stream ----------
def test_a_bot_on_an_engine_streams_in_vellums_event_format(monkeypatch):
    from agent import api

    async def fake_turn(engine, bot, message, thread_id, persona, **kwargs):
        assert engine == "claude" and "Wren" in persona
        yield ("text", "Hello")
        yield ("text", " there")
        yield ("done", "Hello there")

    saved = []

    async def checkpoint(message, answer, thread_id, model):
        saved.append((message, answer, thread_id))

    monkeypatch.setattr("agent.cli_engines.runner.stream_turn", fake_turn)
    monkeypatch.setattr(api, "_checkpoint_specialist_exchange", checkpoint)
    bot = {"id": "wren", "name": "Wren", "engine": "claude"}
    chunks = _collect(api._engine_turn_events(bot, "hi", "thread-1"))
    names = [chunk.split("\n", 1)[0].removeprefix("event: ") for chunk in chunks]
    assert names[0] == "response.created" and names[-1] == "response.completed" and "final" in names
    tokens = [json.loads(c.split("data: ", 1)[1])["text"] for c in chunks if c.startswith("event: token")]
    assert "".join(tokens) == "Hello there"
    assert saved == [("hi", "Hello there", "thread-1")]


def test_an_engine_that_fails_before_answering_ends_with_an_error(monkeypatch):
    from agent import api

    async def fake_turn(*args, **kwargs):
        yield ("error", "Not signed in.")
        yield ("done", "")

    monkeypatch.setattr("agent.cli_engines.runner.stream_turn", fake_turn)
    chunks = _collect(api._engine_turn_events({"id": "o", "name": "Otto", "engine": "codex"}, "hi", "t"))
    last = chunks[-1]
    assert last.startswith("event: error") and "Codex: Not signed in." in last


# ---------- App Actions ----------
def test_engine_actions_list_update_and_bring_in(fake_home, monkeypatch, tmp_path):
    from agent.app_actions import bots as actions
    from agent.cli_engines import detect as detect_module
    monkeypatch.setattr(detect_module, "detect_all", lambda **kw: [
        {"id": "claude", "status": "ready", "version": "2.1.330", "latest": "2.1.332", "update_available": True, "account": {"plan": "Pro"}},
        {"id": "codex", "status": "missing", "version": None, "latest": None, "update_available": False, "account": None}])
    listed = actions.execute_bot_action("engines.list", {}, None)
    assert listed["_message"] == "Claude Code: 2.1.330, signed in, 2.1.332 is out; Codex: not installed."
    monkeypatch.setattr(detect_module, "run_update", lambda engine: {"ok": True, "message": "Updated to 2.1.332.", "engine": {"version": "2.1.332"}})
    updated = actions.execute_bot_action("engines.update", {"engine": "Claude Code"}, None)
    assert updated["version"] == "2.1.332" and updated["_message"] == "Claude Code: Updated to 2.1.332."
    with pytest.raises(actions.BotActionError):
        actions.execute_bot_action("engines.update", {"engine": "gemini"}, None)

    _skill(fake_home / ".codex" / "skills", "plan-trip")
    skills_root = tmp_path / "vs"
    monkeypatch.setattr(imports, "vellum_skill_names", lambda root=None: set())
    real = imports.import_skill
    monkeypatch.setattr(imports, "import_skill", lambda engine, name: real(engine, name, skills_root=skills_root))
    brought = actions.execute_bot_action("engines.import", {"engine": "codex", "everything": True}, None)
    assert brought["imported"] == ["plan-trip"]


def test_engine_actions_are_registered_and_bots_update_takes_an_engine():
    from agent.app_actions.bots import bot_action_definitions
    defs = {d.id: d for d in bot_action_definitions()}
    assert {"engines.list", "engines.update", "engines.import"} <= set(defs)
    assert defs["bots.update"].argument_schema["properties"]["engine"]["enum"] == ["vellum", "claude", "codex"]


def test_a_folded_yaml_description_is_read_whole():
    text = "---\nname: agent-reach\ndescription: >\n  Reads posts.\n  Never writes.\nlicense: MIT\n---\nBody"
    assert imports._frontmatter(text) == {"name": "agent-reach", "description": "Reads posts. Never writes.", "license": "MIT"}


def test_the_default_model_is_named(fake_home, monkeypatch, tmp_path):
    (fake_home / ".codex").mkdir()
    (fake_home / ".codex" / "config.toml").write_text("model = 'gpt-refused'\n", encoding="utf-8")
    listed = [{"id": "gpt-a", "label": "GPT-A"}, {"id": "gpt-b", "label": "GPT-B"}]
    monkeypatch.setattr(runner, "_sessions_path", lambda: tmp_path / "s.json")
    assert detect.default_model("codex", listed) == {"id": "gpt-a", "label": "GPT-A"}
    runner.set_session(*runner._FALLBACK_KEY, "codex", "gpt-b")
    assert detect.default_model("codex", listed)["label"] == "GPT-B"
    assert detect.default_model("claude", detect.CLAUDE_MODELS) == {"id": "sonnet", "label": "Sonnet"}


def test_claude_model_names_carry_the_version_claude_code_knows(tmp_path, monkeypatch):
    program = tmp_path / "claude.exe"
    program.write_bytes(b"\x00claude-opus-4-8\x00claude-opus-5-5\x00claude-sonnet-5-5-20260101 claude-haiku-5-5\x00claude-opus-5-5x")
    assert detect.claude_model_versions(str(program)) == {"opus": "5.5", "sonnet": "5.5", "haiku": "5.5"}
    monkeypatch.setattr(detect, "find_binary", lambda engine: str(program))
    assert [m["label"] for m in detect.engine_models("claude")] == ["Opus 5.5", "Sonnet 5.5", "Haiku 5.5"]
    assert detect.claude_model_versions(str(tmp_path / "missing.exe")) == {}
