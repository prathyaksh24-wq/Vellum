"""Next-prompt suggestions stay short, private and optional."""

import json

import pytest

from agent.conversations import next_prompt
from agent.memory.engines.llm_routing import EngineLLM

LOCAL = EngineLLM(provider="ollama", model="gemma")
CLOUD = EngineLLM(provider="openrouter", model="small", api_key="k")


@pytest.fixture(autouse=True)
def _fresh_cache():
    next_prompt._cache.clear()


def answer(text):
    return lambda system, prompt: json.dumps({"suggestion": text})


def never(system, prompt):
    raise AssertionError("the model must not be called")


def test_predicts_once_and_reuses_the_result():
    calls = []

    def ask(system, prompt):
        calls.append(prompt)
        return '```json\n{"suggestion": "Yes, run the tests"}\n```'

    for _ in range(2):
        result = next_prompt.suggest_next_prompt("Fix the parser", "Fixed. Run the tests?", earlier="It crashes", ask=ask, route=LOCAL)
        assert result == {"suggestion": "Yes, run the tests", "status": "ready"}
    assert len(calls) == 1 and "It crashes" in calls[0]


@pytest.mark.parametrize("raw", ["", "no json", '{"suggestion": ""}', '{"suggestion": 4}',
                                 json.dumps({"suggestion": "word " * 40}), '{"suggestion": "/compact"}',
                                 '{"suggestion": "Email [PERSON_9]"}'])
def test_unusable_output_gives_nothing(raw):
    assert next_prompt.suggest_next_prompt("hi", "hello", ask=lambda s, p: raw, route=LOCAL) == {"suggestion": "", "status": "none"}


def test_model_failure_and_missing_model_are_quiet():
    def broken(system, prompt):
        raise RuntimeError("down")

    assert next_prompt.suggest_next_prompt("hi", "hello", ask=broken, route=LOCAL)["status"] == "unavailable"
    assert next_prompt.suggest_next_prompt("hi", "hello", ask=never, route=EngineLLM("x", ""))["status"] == "unavailable"
    assert next_prompt.suggest_next_prompt("hi", "hello", ask=never, route=LOCAL, writer="words")["status"] == "unavailable"
    assert next_prompt.suggest_next_prompt("hi", "hello", ask=never, route=CLOUD, writer="local")["status"] == "unavailable"


@pytest.mark.parametrize("mode", ["local_only", "ask_before_sharing", "full_context"])
def test_cloud_needs_protect_for_me(mode):
    assert next_prompt.suggest_next_prompt("hi", "hello", ask=never, route=CLOUD, privacy_mode=mode)["status"] == "withheld"


def test_cloud_withholds_secrets_and_local_turns():
    options = {"ask": never, "route": CLOUD, "privacy_mode": "protect_for_me"}
    assert next_prompt.suggest_next_prompt("my api_key: sk-live-123 fails", "Check it.", **options)["status"] == "withheld"
    assert next_prompt.suggest_next_prompt("hi", "hello", model="ollama/gemma", **options)["status"] == "withheld"


def test_cloud_sees_masked_details_that_are_restored_locally():
    seen = []

    def ask(system, prompt):
        seen.append(prompt)
        return json.dumps({"suggestion": "Open [PATH_1] again"})

    result = next_prompt.suggest_next_prompt(r"Check C:\Users\someone\notes.txt for jane@example.com", "It looks fine.",
                                             ask=ask, route=CLOUD, privacy_mode="protect_for_me", model="openai/gpt")
    assert "someone" not in seen[0] and "jane@example.com" not in seen[0]
    assert result["suggestion"] == r"Open C:\Users\someone\notes.txt again"


def test_route_is_published_and_typed(monkeypatch):
    from fastapi.testclient import TestClient

    from agent import api
    from agent.contracts.capabilities import public_capability_contract

    monkeypatch.setattr(next_prompt, "suggest_next_prompt", lambda *a, **k: {"suggestion": "Go on", "status": "ready"})
    response = TestClient(api.app).post("/api/conversations/next-prompt", json={"message": "a", "reply": "b"})
    assert response.status_code == 200 and response.json() == {"suggestion": "Go on", "status": "ready"}
    contract = public_capability_contract()
    contract = contract.model_dump() if hasattr(contract, "model_dump") else contract
    assert contract["features"]["conversation_library"]["endpoints"]["next_prompt"] == "/api/conversations/next-prompt"
