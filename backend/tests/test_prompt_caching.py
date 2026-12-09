"""Prompts stay an exact prefix of the next call, and Claude gets cache breakpoints."""
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from agent.graph import agent as agent_graph
from agent.llm.routing.adapters import mark_anthropic_cache


def _prompt(monkeypatch, messages, *, memory="Saved memory: likes tea.", skills="## Relevant skills\nskill body"):
    monkeypatch.setattr(agent_graph, "build_skill_activation_block", lambda *a, **k: skills)
    monkeypatch.setattr(agent_graph, "_specialist_directory_block", lambda: "")
    monkeypatch.setattr("agent.memory.memory_context.build_memory_block", lambda *a, **k: memory)
    return agent_graph.vellum_prompt({"messages": messages}, {"configurable": {"thread_id": "cache-test"}})


def _text(message):
    return message.content if isinstance(message.content, str) else str(message.content)


def test_follow_up_prompt_starts_with_the_whole_previous_conversation(monkeypatch):
    first = HumanMessage(content="hi", additional_kwargs={"vellum_sent_at": "2026-12-06T10:00+05:30"})
    reply = AIMessage(content="hello")
    second = HumanMessage(content="what's new?", additional_kwargs={"vellum_sent_at": "2026-12-06T10:05+05:30"})
    turn_one = _prompt(monkeypatch, [first], memory="Memory for hi", skills="skill A")
    turn_two = _prompt(monkeypatch, [first, reply, second], memory="Memory for news", skills="skill B")
    stable = [m for m in turn_one if not m.additional_kwargs.get("vellum_context_layer") in agent_graph_turn_layers()]
    # Everything turn one sent, minus its per-request tail, is the exact start of turn two.
    assert [_text(m) for m in turn_two[:len(stable)]] == [_text(m) for m in stable]
    assert "Memory for hi" not in "".join(_text(m) for m in turn_two)
    assert turn_two[-1].additional_kwargs["vellum_context_layer"] == "turn_context"
    assert "skill B" in turn_two[-1].content and "not a new message from the user" in turn_two[-1].content


def agent_graph_turn_layers():
    from agent.llm.routing.adapters import TURN_LAYERS

    return TURN_LAYERS


def test_claude_breakpoints_sit_after_instructions_and_before_per_request_notes():
    messages = [SystemMessage(content="instructions"), HumanMessage(content="question"),
                AIMessage(content="", tool_calls=[{"id": "c1", "name": "web_search", "args": {}}]),
                ToolMessage(content="result", tool_call_id="c1"),
                HumanMessage(content="memory", additional_kwargs={"vellum_context_layer": "personal_memory"})]
    payload = [{"role": "system", "content": "instructions"}, {"role": "user", "content": "question"},
               {"role": "assistant", "content": None, "tool_calls": []},
               {"role": "tool", "content": "result", "tool_call_id": "c1"}, {"role": "user", "content": "memory"}]
    mark_anthropic_cache(payload, messages)
    marked = [i for i, m in enumerate(payload) if isinstance(m["content"], list)
              and any("cache_control" in part for part in m["content"])]
    assert marked == [0, 3]
    assert payload[3]["content"] == [{"type": "text", "text": "result", "cache_control": {"type": "ephemeral"}}]
    assert payload[4]["content"] == "memory"


def test_breakpoint_skips_empty_tool_calls_and_never_edits_shared_parts():
    shared = [{"type": "text", "text": "look"}]
    messages = [SystemMessage(content="s"), HumanMessage(content=shared), AIMessage(content="")]
    payload = [{"role": "system", "content": "s"}, {"role": "user", "content": shared},
               {"role": "assistant", "content": ""}]
    mark_anthropic_cache(payload, messages)
    assert payload[1]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in shared[0]


def test_only_claude_models_get_breakpoints():
    from agent.llm.routing.adapters import OpenRouterAdapter
    from agent.llm.routing.models import FallbackTarget

    def payload(model):
        built = OpenRouterAdapter(base_url="https://openrouter.ai/api/v1").build_model(
            target=FallbackTarget(provider="openrouter", model=model), secret="x", temperature=0, policy=None)
        return built._get_request_payload([SystemMessage(content="sys"), HumanMessage(content="hi")])["messages"]

    assert payload("anthropic/claude-sonnet-5.5")[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert payload("deepseek/deepseek-v4-flash")[0]["content"] == "sys"  # cached automatically by the provider
