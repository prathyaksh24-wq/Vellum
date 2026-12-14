"""Every model's context meter reads the model's own window: Claude Code, Codex and ACP agents report theirs."""
from fastapi.testclient import TestClient

from agent.cli_engines.protocols import _claude_usage, _usage


def test_claude_window_from_its_result_and_fill_from_its_last_call():
    result = {"modelUsage": {"claude-sonnet": {"contextWindow": 200000, "inputTokens": 900000}}}
    last = {"input_tokens": 12, "cache_read_input_tokens": 40000, "cache_creation_input_tokens": 1988}
    assert _claude_usage(result, last) == ("usage", {"window": 200000, "used": 42000})
    assert _claude_usage({}, last) is None


def test_usage_needs_a_window():
    assert _usage(272000, 1000) == ("usage", {"window": 272000, "used": 1000})
    assert _usage(None, 5) is None and _usage("x", 5) is None


def test_the_meter_gets_the_picked_models_window(monkeypatch):
    from agent import api

    monkeypatch.setattr(api, "_model_window", lambda model: {"model_window": 64000, "model_input_limit": 60000})
    client = TestClient(api.app)
    data = client.get("/api/observability/context", params={"thread_id": "", "model": "ollama/gemma4:12b"}).json()
    assert data["model_window"] == 64000 and data["latest"] is None


def test_unknown_models_get_no_guessed_window():
    from agent.api import _model_window

    assert _model_window("cli:claude/never-reported") == {"model_window": None, "model_input_limit": None}


def test_an_account_models_reported_window_is_remembered(tmp_path, monkeypatch):
    from agent.cli_engines import accounts, acp_registry
    from agent.api import _model_window

    monkeypatch.setattr(acp_registry, "data_dir", lambda: tmp_path)
    accounts.remember_context_window("cli/claude/claude-opus-5-5", 200000)
    assert accounts.context_windows() == {"cli/claude/claude-opus-5-5": 200000}
    assert _model_window("cli/claude/claude-opus-5-5")["model_window"] == 200000
