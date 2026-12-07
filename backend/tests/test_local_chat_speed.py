"""Local chat stays fast, and shows its thinking, on Hugging Face GGUFs such as Unsloth's Gemma 4."""
import asyncio
import json

import httpx
import pytest
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, SystemMessage

from agent.llm import local_warmup, providers
from agent.llm.routing.adapters import OllamaAdapter
from agent.llm.routing.models import FallbackTarget
from agent.memory.engines.llm_routing import EngineLLM, hindsight_llm_env, shared_alias_name


@pytest.mark.parametrize("capabilities,template,expected", [
    (["tools"], "{% if enable_thinking %}", {"tools", "thinking", "thinking_by_default"}),
    (["tools", "thinking"], "{% if enable_thinking %}", {"tools", "thinking"}),
    (["tools"], "{{ .Prompt }}", {"tools"}),
])
def test_thinking_is_found_in_the_template(monkeypatch, capabilities, template, expected):
    monkeypatch.setattr(providers.httpx, "post", lambda url, **_: httpx.Response(
        200, json={"capabilities": capabilities, "template": template}, request=httpx.Request("POST", url)))
    assert set(providers._show_ollama_model("http://x", "m")[1]) == expected


def test_a_model_that_rejects_the_think_field_is_not_sent_it():
    model = OllamaAdapter(base_url="http://127.0.0.1:11434").build_model(
        target=FallbackTarget(provider="ollama", model="ollama/hf.co/x"), secret="", temperature=0,
        thinking_capable=True, thinking_by_default=True)
    assert model.reasoning is True  # still reads the thinking channel
    assert model._chat_params([])["think"] is None


def test_hindsight_never_makes_ollama_reload_the_model():
    env = hindsight_llm_env(EngineLLM(provider="ollama", model=shared_alias_name("m", 65536, 1024)))
    assert json.loads(env["HINDSIGHT_API_LLM_EXTRA_BODY"])["options"] == {"num_ctx": 65536, "num_batch": 1024}
    assert env["HINDSIGHT_API_LLM_OLLAMA_NUM_CTX"] == "65536"
    assert env["HINDSIGHT_API_SKIP_LLM_VERIFICATION"] == "true"
    assert "HINDSIGHT_API_LLM_EXTRA_BODY" not in hindsight_llm_env(EngineLLM(provider="ollama", model="m"))
    cloud = hindsight_llm_env(EngineLLM(provider="openai", model="m", api_key="k"))
    assert "HINDSIGHT_API_SKIP_LLM_VERIFICATION" not in cloud


def test_the_prompt_opening_is_saved_and_replayed_with_todays_date(tmp_path):
    path = tmp_path / "opening.json"
    tools = [{"type": "function", "function": {"name": "t"}}]
    messages = [SystemMessage(content="A. Runtime current date: 2026-12-06. B"),
                HumanMessage(content="skills", additional_kwargs={"vellum_context_layer": "skill_catalog"}),
                HumanMessage(content="private question")]
    local_warmup.remember_opening("ollama/m", messages, tools, path=path)
    assert "private question" not in path.read_text(encoding="utf-8")
    replay, replay_tools = local_warmup.saved_opening("ollama/m", "2026-12-07", path=path)
    assert [m.content for m in replay] == ["A. Runtime current date: 2026-12-07. B", "skills", "hi"]
    assert replay_tools == tools
    assert local_warmup.saved_opening("ollama/other", "2026-12-07", path=path) is None
    local_warmup.remember_opening("openrouter/x", messages, tools, path=tmp_path / "no.json")
    assert not (tmp_path / "no.json").exists()


class _Model:
    def __init__(self, chunk):
        self.chunk, self.calls = chunk, 0

    async def astream(self, messages, config=None):
        self.calls += 1
        yield self.chunk


_CALL = [{"name": "t", "args": "{}", "id": "1", "index": 0}]


@pytest.mark.parametrize("chunk,text,reran", [
    (AIMessageChunk(content="done"), "done", False),
    (AIMessageChunk(content="done", tool_call_chunks=_CALL), "done", False),
    (AIMessageChunk(content="", tool_call_chunks=_CALL), "plain", True),
])
def test_a_closing_answer_with_tools_bound_never_calls_one(monkeypatch, chunk, text, reran):
    from agent.graph import agent as graph
    monkeypatch.setattr(graph, "vellum_prompt", lambda *a, **k: [])
    tooled, plain = _Model(chunk), _Model(AIMessageChunk(content="plain"))
    node = graph._make_model_node(plain, runtime_model="ollama/m", final_answer=True,
                                  model_for_state=lambda state: tooled, plain_model=plain)
    message = asyncio.run(node.ainvoke({"messages": [HumanMessage(content="q")]}))["messages"][-1]
    assert isinstance(message, AIMessage) and message.content == text and not message.tool_calls
    assert bool(plain.calls) is reran


def test_memory_work_waits_for_a_quiet_chat_and_closing_releases_it(monkeypatch):
    from agent import api
    monkeypatch.setattr(api, "_quiet_chat_closing", False)
    monkeypatch.setattr(api._agent_turns, "_last_turn_ended", api.time.monotonic())

    async def scenario():
        task = asyncio.create_task(api._wait_for_quiet_chat())
        api._quiet_chat_tasks.add(task)
        await asyncio.sleep(0.05)
        assert not task.done()
        await api._finish_waiting_memory_work(timeout=3)
        assert task.done()
        api._quiet_chat_tasks.discard(task)

    asyncio.run(scenario())
    monkeypatch.setattr(api, "_quiet_chat_closing", False)
