"""A chat message never waits for background work on the local model, or for needless re-reading."""
import asyncio
import json
import time

from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from agent.llm.routing.adapters import mark_anthropic_cache
from agent.memory.engines import model_gate
from agent.memory.engines.llm_routing import EngineLLM, behind_chat
from agent.tools import tool_search as ts


def test_a_chat_turn_stops_background_work_which_runs_again_when_quiet(monkeypatch):
    chat = {"active": False}
    monkeypatch.setattr(model_gate, "_chat_activity", lambda: (chat["active"], float("-inf")))
    monkeypatch.setattr(model_gate, "POLL_SECONDS", 0.01)
    log = []

    async def send():
        log.append("started")
        try:
            await asyncio.sleep(0.1)
        except asyncio.CancelledError:
            log.append("stopped")
            raise
        return "facts"

    async def scenario():
        work = asyncio.create_task(model_gate.yielding_request(send))
        await asyncio.sleep(0.03)
        chat["active"] = True
        await asyncio.sleep(0.2)
        assert log == ["started", "stopped"]
        chat["active"] = False
        assert await asyncio.wait_for(work, 2) == "facts"
        assert log == ["started", "stopped", "started"]

    asyncio.run(scenario())


def test_engine_work_waits_for_a_quiet_chat_unless_the_turn_asked_for_it(monkeypatch):
    monkeypatch.setattr(model_gate, "_chat_activity", lambda: (False, time.monotonic()))
    assert not model_gate._chat_quiet(45)
    monkeypatch.setattr(model_gate, "_chat_activity", lambda: (True, 0.0))
    assert model_gate._chat_active() and not model_gate._chat_quiet(0)
    with model_gate.chat_waits_for_engine():
        assert not model_gate._chat_active() and model_gate._chat_quiet(45)
    assert model_gate._chat_active()


def test_gate_stops_when_the_engine_hangs_up(monkeypatch):
    monkeypatch.setattr(model_gate, "_chat_activity", lambda: (True, 0.0))

    async def gone():
        return True

    async def never():
        raise AssertionError("must not reach the model")

    assert asyncio.run(model_gate.yielding_request(never, give_up=gone)) is None


def test_engine_route_reaches_only_the_model_calls():
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    app = FastAPI()
    app.include_router(model_gate.router, prefix="/api")
    client = TestClient(app)
    assert client.post("/api/memory-llm/api/delete", json={}).status_code == 404
    assert client.post("/api/memory-llm/api/chat", json={}, headers={"Origin": "https://x.test"}).status_code == 403


def test_only_local_models_go_through_the_gate():
    local = behind_chat(EngineLLM(provider="ollama", model="m"), "http://127.0.0.1:8000/api/memory-llm/v1")
    assert local.base_url.endswith("/memory-llm/v1")
    cloud = EngineLLM(provider="openrouter", model="m", base_url="https://o")
    assert behind_chat(cloud, "x") is cloud


def _catalog(*names, sources=None):
    return ts.build_catalog([{"type": "function", "function": {"name": n, "description": n, "parameters": {"type": "object"}}}
                             for n in names], sources or {})


def _names(defs):
    return [d["function"]["name"] for d in defs]


def _call(name):
    return AIMessage(content="", tool_calls=[{"id": "c", "name": name, "args": {}}])


def test_declared_tools_only_grow_as_they_are_used():
    catalog = _catalog("a", "b", "c")
    found = ToolMessage(name="tool_search", tool_call_id="x", content=json.dumps({"matches": [{"name": "b"}, {"name": "a"}]}))
    messages, seen = [HumanMessage(content="go"), found], []
    for step in (None, _call("a"), _call("c"), _call("b"), HumanMessage(content="thanks")):
        if step is not None:
            messages = [*messages, step]
        now = _names(ts.stable_tool_defs([], catalog, messages))
        assert now[:len(seen)] == seen
        seen = now
    assert seen == ["b", "a", "c"]


def test_a_named_plugins_tools_stay_for_the_next_message():
    catalog = _catalog("notion_read", "other")
    seeds = lambda query, _messages: ["notion_read"] if "notion" in query else []  # noqa: E731
    messages = [HumanMessage(content="open notion"), AIMessage(content="done"), HumanMessage(content="thanks")]
    assert _names(ts.stable_tool_defs([], catalog, messages, seeds=seeds)) == ["notion_read"]


def test_tool_list_stays_bounded():
    names = [f"t{i}" for i in range(40)]
    catalog = _catalog(*names)
    shown = _names(ts.stable_tool_defs([], catalog, [_call(n) for n in names]))
    assert len(shown) <= 16 and shown[-1] == "t39"
    google = _catalog("g1", "g2", "g3", sources={n: "google" for n in ("g1", "g2", "g3")})
    assert _names(ts.stable_tool_defs([], google, [_call("g1"), _call("g2"), _call("g3")],
                                      source_limits={"google": 2})) == ["g2", "g3"]


def test_tool_steps_only_append_to_the_prompt(monkeypatch):
    from agent.graph import agent as agent_graph

    monkeypatch.setattr(agent_graph, "build_skill_activation_block", lambda *a, **k: "skill")
    monkeypatch.setattr(agent_graph, "_specialist_directory_block", lambda: "")
    monkeypatch.setattr("agent.memory.memory_context.build_memory_block", lambda *a, **k: "likes tea")
    ask = HumanMessage(content="hi", id="u1", additional_kwargs={"vellum_sent_at": "2026-12-06T10:00+05:30"})
    config = {"configurable": {"thread_id": "append-test"}}
    first = agent_graph.vellum_prompt({"messages": [ask]}, config)
    step = agent_graph.vellum_prompt({"messages": [ask, _call("a"), ToolMessage(content="r", tool_call_id="c")]}, config)
    assert [m.content for m in step[:len(first)]] == [m.content for m in first]
    assert step[-1].content == "r"


def test_claude_also_caches_up_to_notes_that_sit_mid_prompt():
    note = {"vellum_context_layer": "personal_memory"}
    messages = [SystemMessage(content="s"), HumanMessage(content="q"), HumanMessage(content="m", additional_kwargs=note),
                _call("a"), ToolMessage(content="r", tool_call_id="c")]
    payload = [{"role": "system", "content": "s"}, {"role": "user", "content": "q"}, {"role": "user", "content": "m"},
               {"role": "assistant", "content": None}, {"role": "tool", "content": "r"}]
    mark_anthropic_cache(payload, messages)
    assert [i for i, m in enumerate(payload) if isinstance(m["content"], list)] == [0, 1, 4]
