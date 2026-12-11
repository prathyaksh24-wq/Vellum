import json

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from agent import handoffs


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(handoffs, "DB_PATH", tmp_path / "handoffs.db")
    monkeypatch.setattr(handoffs, "SKILLS_ROOT", tmp_path / ".skills")
    monkeypatch.setattr(handoffs, "local_label", lambda: "Gemma")
    monkeypatch.setattr(handoffs, "learning_enabled", lambda: True)
    return tmp_path


def _call(name, args, call_id):
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id}])


def _solved(handoff_id, text="x"):
    """A turn the cloud model finished with a real tool call."""
    return [HumanMessage(content=text, id="h1"), AIMessage(content="", response_metadata={"vellum_handoff": handoff_id},
            tool_calls=[{"name": "swiggy_search", "args": {"q": "waffles"}, "id": "c"}]), ToolMessage(content="found", tool_call_id="c"),
            AIMessage(content="Ready to place.", response_metadata={"vellum_handoff": handoff_id})]


def _failed(call_id):
    return ToolMessage(content=json.dumps({"ok": False, "error": "cart required"}), tool_call_id=call_id)


SKILL_REPLY = json.dumps({
    "name": "order-food-on-swiggy", "title": "Order food on Swiggy", "app": "Swiggy",
    "description": "Use when the user wants to order food from a restaurant on Swiggy.",
    "steps": ["Search the restaurant with swiggy_search.", "Check the cart is empty first.",
              "Confirm the address and total before placing the order."],
})


def test_the_model_asking_hands_off_with_its_reason(store):
    messages = [HumanMessage(content="order waffles", id="h1"), _call("hand_off", {"reason": "no skill for Swiggy orders."}, "c1")]
    assert handoffs.wanted(messages) == "no skill for Swiggy orders"


def test_two_failed_tool_calls_hand_off_and_earlier_turns_do_not_count(store):
    turn = [HumanMessage(content="order waffles", id="h2"), _call("swiggy_cart", {}, "a"), _failed("a")]
    assert handoffs.wanted(turn) == ""
    assert handoffs.wanted([*turn, _call("swiggy_cart", {"x": 1}, "b"), _failed("b")]) == "Gemma's tool calls kept failing"
    earlier = [HumanMessage(content="first", id="h0"), _call("t", {}, "x"), _failed("x"), _call("t", {}, "y"), _failed("y")]
    assert handoffs.wanted([*earlier, *turn]) == ""


def test_a_reply_without_reusable_steps_is_not_a_skill():
    assert handoffs.parse_skill('{"skip": true}') is None
    assert handoffs.parse_skill('{"name": "x", "title": "X", "description": "d", "steps": ["only one"]}') is None
    skill = handoffs.parse_skill("Here you go:\n" + SKILL_REPLY)
    assert skill["name"] == "order-food-on-swiggy" and len(skill["steps"]) == 3


def test_learning_saves_a_skill_package_and_the_hand_off_points_at_it(store):
    handoff_id, first = handoffs.begin("t1", "h1", model="free/model", reason="no skill", shared=["This chat"], kept=[])
    assert first and handoffs.begin("t1", "h1", model="free/model", reason="no skill", shared=[], kept=[]) == (handoff_id, False)
    messages = _solved(handoff_id, "order 2 waffles to 12 Park Street")
    seen = {}

    def ask(system, user):
        seen["user"] = user
        return SKILL_REPLY

    assert handoffs.learn(handoff_id, messages, model="free/model", ask=ask) == "order-food-on-swiggy"
    assert "Tool call swiggy_search" in seen["user"]
    package = store / ".skills" / "packages" / "learned" / "order-food-on-swiggy" / "SKILL.md"
    assert "1. Search the restaurant with swiggy_search." in package.read_text(encoding="utf-8")
    record = handoffs.handoff(handoff_id)
    assert record["learn_state"] == "saved" and record["skill_title"] == "Order food on Swiggy"
    skill = handoffs.learned_skill("order-food-on-swiggy")
    assert skill["status"] == "learning" and skill["sensitivity"] == "private" and len(skill["steps"]) == 3


def test_three_wins_graduate_and_repeated_failures_retire(store):
    handoff_id, _ = handoffs.begin("t1", "h1", model="m", reason="r", shared=[], kept=[])
    handoffs.learn(handoff_id, _solved(handoff_id), model="m", ask=lambda s, u: SKILL_REPLY)
    name = "order-food-on-swiggy"
    assert handoffs.record_use("some-installed-skill", "t2") == ""
    for thread in ("t2", "t3", "t4"):
        assert handoffs.record_use(name, thread)
        handoffs.settle_uses(thread, handed_off=False)
    skill = handoffs.learned_skill(name)
    assert skill["status"] == "solo" and skill["worked"] == 3 and skill["graduated_at"]
    growth = handoffs.growth()
    assert sum(week["solo"] for week in growth["weeks"]) == 3 and sum(week["handed_off"] for week in growth["weeks"]) == 1

    for thread in ("t5", "t6", "t7", "t8"):
        use = handoffs.record_use(name, thread)
        handoffs.settle_uses(thread, handed_off=True)
    assert handoffs.learned_skill(name)["status"] == "retired"
    assert (store / ".skills" / "retired" / "learned" / name / "SKILL.md").exists()
    assert handoffs.record_use(name, "t9")  # still known, so a later use still scores


def test_feedback_overrides_the_automatic_score_and_resume_forgives(store):
    handoff_id, _ = handoffs.begin("t1", "h1", model="m", reason="r", shared=[], kept=[])
    handoffs.learn(handoff_id, _solved(handoff_id), model="m", ask=lambda s, u: SKILL_REPLY)
    name = "order-food-on-swiggy"
    uses = []
    for thread in ("a", "b"):
        uses.append(handoffs.record_use(name, thread))
        handoffs.settle_uses(thread, handed_off=False)
    for use in uses:
        skill = handoffs.feedback(use, worked=False)
    assert skill["status"] == "retired" and skill["stopped"]
    skill = handoffs.set_stopped(name, False)
    assert skill["status"] == "learning" and skill["failed"] == 0
    assert handoffs.set_sensitivity(name, "shareable")["sensitivity"] == "shareable"
    assert handoffs.delete(name) and handoffs.learned_skill(name) is None


def test_private_learned_skills_are_hidden_from_coding_agents(store, monkeypatch):
    from agent.tools import skills as skill_tools

    handoff_id, _ = handoffs.begin("t1", "h1", model="m", reason="r", shared=[], kept=[])
    handoffs.learn(handoff_id, _solved(handoff_id), model="m", ask=lambda s, u: SKILL_REPLY)

    class Registry:
        def list_skills(self, include_unavailable=False):
            return [type("Entry", (), {"name": "order-food-on-swiggy"})(), type("Entry", (), {"name": "notes-helper"})()]

    monkeypatch.setattr(skill_tools, "get_active_profile_policy", lambda: None)
    monkeypatch.setattr(handoffs, "live_tool_names", lambda: {"swiggy_search"})  # Swiggy is connected
    assert "order-food-on-swiggy" in skill_tools._visible_skill_names(Registry())
    token = handoffs.CODING_AGENT.set(True)
    try:
        assert skill_tools._visible_skill_names(Registry()) >= {"notes-helper"}
        assert "order-food-on-swiggy" not in skill_tools._visible_skill_names(Registry())
    finally:
        handoffs.CODING_AGENT.reset(token)


def test_shared_list_says_what_stayed_on_this_computer():
    from agent.memory import memory_context

    class Store:
        def _connect(self):
            import sqlite3
            connection = sqlite3.connect(":memory:")
            connection.execute("CREATE TABLE memory_items(status TEXT, sensitivity TEXT)")
            connection.executemany("INSERT INTO memory_items VALUES(?, ?)", [("saved", "private")] * 14)
            return connection

    orchestrator = type("O", (), {"store": Store()})()
    packet = {"saved_memories": [{"title": "Wants food orders confirmed", "sensitivity": "shareable"}]}
    memory_context._record_sent("t", orchestrator, user_model=False, shareable_only=True, packet=packet, query="order")
    shared, kept = memory_context.sent_to_cloud("t", "order")
    assert shared == ["This chat", "Memory: Wants food orders confirmed"]
    assert kept == ["What Vellum knows about you (summary)", "14 private memories"]
    assert memory_context.sent_to_cloud("t", "another message") == (["This chat"], [])


def test_the_cloud_model_is_judged_only_from_the_hand_off_on():
    from agent.graph.agent import _handed_off, _since_handoff

    tagged = AIMessage(content="", tool_calls=[{"name": "swiggy_search", "args": {}, "id": "d"}],
                       response_metadata={"vellum_handoff": "abc"})
    messages = [HumanMessage(content="order", id="h"), _call("swiggy_cart", {}, "a"), _failed("a"),
                _call("swiggy_cart", {}, "b"), _failed("b"), tagged]
    assert not _handed_off(messages[:5])
    assert _handed_off(messages)
    assert _since_handoff(messages) == [messages[0], tagged]


def test_the_local_model_gets_a_short_name():
    assert handoffs.short_model_name("ollama/qwen3.5:9b") == "Qwen"
    assert handoffs.short_model_name("hf.co/unsloth/gemma-4-12b-it-GGUF:UD-Q5_K_XL") == "Gemma"
    assert handoffs.short_model_name("Gemma 4 12B (5-bit)") == "Gemma"
    assert handoffs.short_model_name("") == "Your local model"


def test_long_reasons_are_cut_at_a_word():
    assert handoffs.short_reason("no skill for Swiggy orders.") == "no skill for Swiggy orders"
    cut = handoffs.short_reason("User requested to hand off the task of looking up the current top story on Hacker News to the cloud model")
    assert cut.endswith("…") and len(cut) <= 81 and not cut[:-1].endswith(" ")


def test_the_cloud_model_is_told_it_took_over(monkeypatch):
    from agent.graph import agent as graph

    monkeypatch.setattr(handoffs, "local_label", lambda: "Gemma")
    note = graph._handoff_note("nvidia/nemotron-3-ultra-550b-a55b:free", "no skill for Swiggy orders")
    assert "you are" in note and "Gemma, the local model, handed it over: no skill for Swiggy orders" in note
    assert "Do not hand off again" in note


def test_skill_text_keeps_product_names_but_drops_secrets_and_paths():
    skill = handoffs.parse_skill(json.dumps({"name": "hn", "title": "Top Hacker News story", "description": "Use for Hacker News.",
        "steps": ["Open https://news.ycombinator.com and read the first row on Hacker News.",
                  "Never paste api_key=abcd1234efgh5678ijkl or C:\\\\Users\\\\me\\\\notes.txt."]}))
    text = handoffs.skill_markdown(skill)
    assert 'description: "Learned by Vellum: Use for Hacker News."' in text
    assert "https://news.ycombinator.com and read the first row on Hacker News." in text
    assert "abcd1234efgh5678ijkl" not in text and "notes.txt" not in text


def test_web_paths_stay_and_local_paths_go():
    text = handoffs._clean("Prefer news.ycombinator.com/news over /front?day=2026-12-10; notes in C:\\Users\\me\\a.txt, ~/b.md and /home/me/c")
    assert "news.ycombinator.com/news" in text and "/front?day=2026-12-10" in text
    assert "C:\\Users" not in text and "~/b.md" not in text and "/home/me" not in text


# ------------------------------------------------------------------ choosing who takes over, and what comes next

AGENTS = [
    {"id": "cli/claude/claude-opus-5-5", "label": "Claude Opus 5.5", "app": "Claude Code", "driver": "claude"},
    {"id": "cli/claude/claude-haiku-5-5", "label": "Claude Haiku 5.5", "app": "Claude Code", "driver": "claude"},
    {"id": "cli/codex/gpt-6-luna-pro", "label": "GPT-6 Luna Pro", "app": "Codex", "driver": "codex"},
    {"id": "cli/codex/gpt-6-luna", "label": "GPT-6 Luna", "app": "Codex", "driver": "codex"},
]


class _Entry:
    def __init__(self, model_id, label, provider="openrouter"):
        self.id, self.label, self.provider = model_id, label, provider


@pytest.fixture
def chain(monkeypatch):
    handoffs.forget_choices()
    monkeypatch.setattr(handoffs, "_agent_models", lambda: list(AGENTS))
    monkeypatch.setattr(handoffs, "_free_models", lambda limit=2: ["nvidia/free-a:free", "nvidia/free-b:free"][:limit])
    monkeypatch.setattr(handoffs, "_cloud_models", lambda: [_Entry("nvidia/free-a:free", "Free A"), _Entry("nvidia/free-b:free", "Free B"),
                                                             _Entry("anthropic/claude-sonnet", "Claude Sonnet")])
    chosen = {"value": ""}
    monkeypatch.setattr(handoffs, "chosen_model", lambda: chosen["value"])
    yield chosen
    handoffs.forget_choices()


def test_automatic_hands_off_to_haiku_then_luna_then_free_models(chain):
    assert handoffs.candidates() == ["cli/claude/claude-haiku-5-5", "cli/codex/gpt-6-luna", "nvidia/free-a:free", "nvidia/free-b:free"]
    assert handoffs.label("cli/claude/claude-haiku-5-5") == "Claude Haiku 5.5 (Claude Code)"


def test_a_chosen_model_goes_first_and_the_automatic_ones_stay_behind_it(chain):
    chain["value"] = "anthropic/claude-sonnet"  # paid, but the user picked it
    handoffs.forget_choices()
    assert handoffs.candidates()[:2] == ["anthropic/claude-sonnet", "cli/claude/claude-haiku-5-5"]
    chain["value"] = "cli/claude/gone"  # signed out or removed since: Automatic is used
    handoffs.forget_choices()
    assert handoffs.candidates()[0] == "cli/claude/claude-haiku-5-5"
    rows = handoffs.options()["options"]
    assert rows[0] == {"value": "", "label": "Automatic", "sub": "Starts with Claude Haiku 5.5 (Claude Code)"}
    assert {"value": "anthropic/claude-sonnet", "label": "Claude Sonnet", "sub": "Paid, through OpenRouter", "group": "paid"} in rows
    assert rows[-1] == {"value": "cli/claude/gone", "label": "gone", "sub": "Not available now: Automatic is used", "group": "missing"}


def test_without_agents_only_free_models_are_used_never_paid(monkeypatch, chain):
    monkeypatch.setattr(handoffs, "_agent_models", lambda: [])
    handoffs.forget_choices()
    assert handoffs.candidates() == ["nvidia/free-a:free", "nvidia/free-b:free"]


def test_when_a_hand_off_model_fails_the_next_takes_over_and_then_the_turn_gives_up(monkeypatch, chain):
    from agent.graph import agent as graph
    from agent.handoff_agent import GaveUpModel

    monkeypatch.setattr(handoffs, "enabled", lambda: True)
    monkeypatch.setattr(handoffs, "local_label", lambda: "Gemma")
    monkeypatch.setattr(graph, "_turn_key", lambda state, config=None: ("thread-x", "h9"))
    monkeypatch.setattr(handoffs, "candidates", lambda: ["cli/claude/claude-haiku-5-5", "nvidia/free-a:free"])
    graph._FAILED.pop(("thread-x", "h9"), None)
    state = {"messages": [HumanMessage(content="add this to my calendar", id="h9"), _call("hand_off", {"reason": "no calendar skill"}, "c")]}
    assert graph._handoff_target(state) == ("cli/claude/claude-haiku-5-5", "no calendar skill")
    graph._SWAPPED[("thread-x", "h9")] = ("cli/claude/claude-haiku-5-5", "no calendar skill")
    assert graph._handoff_failed(state, {}, RuntimeError("Claude is signed out on this computer."))
    assert graph._handoff_target(state)[0] == "nvidia/free-a:free"
    graph._SWAPPED[("thread-x", "h9")] = ("nvidia/free-a:free", "no calendar skill")
    assert graph._handoff_failed(state, {}, RuntimeError("Error code: 429 - rate limit exceeded"))
    assert graph._handoff_target(state)[0] == graph._GAVE_UP
    answer = GaveUpModel(graph._FAILED[("thread-x", "h9")], "Gemma").invoke([]).content
    assert "Claude Haiku 5.5 (Claude Code) (signed out)" in answer and "(rate limited)" in answer
    assert "choose another hand-off model in Settings › Memory" in answer
    # A turn that was never handed off keeps its own error.
    assert not graph._handoff_failed({"messages": [HumanMessage(content="hi", id="h10")]}, {}, RuntimeError("x"))
    graph._FAILED.pop(("thread-x", "h9"), None)
    graph._SWAPPED.pop(("thread-x", "h9"), None)


def test_failures_are_judged_from_the_model_now_in_charge():
    from agent.graph.agent import _since_handoff

    human = HumanMessage(content="do it", id="h1")
    first = AIMessage(content="", response_metadata={"vellum_handoff": "x", "vellum_handoff_try": 0})
    second = AIMessage(content="", response_metadata={"vellum_handoff": "x", "vellum_handoff_try": 1})
    later = ToolMessage(content="ok", tool_call_id="z")
    assert _since_handoff([human, first, _failed("a"), second, later]) == [human, second, later]


def test_a_coding_agent_takes_over_with_vellum_tools_and_its_steps_are_kept(monkeypatch):
    import asyncio
    from contextlib import contextmanager
    from agent import handoff_agent
    from agent.cli_engines import turns, vellum_tools
    from agent.contracts.ai_providers import TurnEvent

    seen = {}

    async def stream_turn(model, prompt, thread_id, **kwargs):
        seen.update(model=model, prompt=prompt, thread=thread_id, mcp=kwargs["mcp"], history=kwargs["history"])
        yield TurnEvent(kind="tool", tool={"id": "t1", "name": "mcp__vellum__tool_call", "input": {"name": "notion_tool_notion_calendar_create_events"}})
        yield TurnEvent(kind="tool", tool={"id": "t1", "status": "completed", "output": "created"})
        yield TurnEvent(kind="text", text="Added it to your calendar.")

    @contextmanager
    def session(thread_id, model, keep=""):
        yield {"url": "http://x", "token": "t"}

    monkeypatch.setattr(turns, "stream_turn", stream_turn)
    monkeypatch.setattr(turns, "release", lambda model, thread: seen.setdefault("released", True))
    monkeypatch.setattr(vellum_tools, "tools_session", session)
    monkeypatch.setattr(vellum_tools, "disclose", lambda contents, model, thread_id: None)
    monkeypatch.setattr(handoffs, "local_label", lambda: "Gemma")
    messages = [HumanMessage(content="earlier", id="h0"), AIMessage(content="earlier answer"),
                HumanMessage(content="add lunch to my calendar", id="h1"), _call("hand_off", {"reason": "no calendar skill"}, "c"),
                ToolMessage(content="Handing this to Claude Haiku 5.5.", tool_call_id="c")]
    reply = asyncio.run(handoff_agent.CodingAgentModel("cli/claude/claude-haiku-5-5").ainvoke(messages, {"configurable": {"thread_id": "t1"}}))
    assert reply.content == "Added it to your calendar." and not getattr(reply, "tool_calls", None)
    assert seen["thread"] == "t1" and seen["mcp"] == {"url": "http://x", "token": "t"} and seen["released"]
    assert seen["history"] == [("user", "earlier"), ("assistant", "earlier answer")]
    assert "User: add lunch to my calendar" in seen["prompt"] and "what Gemma tried" in seen["prompt"]
    # The learned skill names the connector tool the agent used, not the generic tool_call.
    tagged = AIMessage(content=reply.content, response_metadata={**reply.response_metadata, "vellum_handoff": "x"})
    assert handoffs.tools_used([messages[2], tagged]) == ["notion_tool_notion_calendar_create_events"]


def test_a_coding_agent_that_says_nothing_fails_so_the_next_model_takes_over(monkeypatch):
    import asyncio
    from contextlib import contextmanager
    from agent import handoff_agent
    from agent.cli_engines import turns, vellum_tools
    from agent.contracts.ai_providers import TurnEvent

    async def stream_turn(model, prompt, thread_id, **kwargs):
        yield TurnEvent(kind="error", text="Claude is signed out on this computer.")

    @contextmanager
    def session(thread_id, model, keep=""):
        yield {}

    monkeypatch.setattr(turns, "stream_turn", stream_turn)
    monkeypatch.setattr(turns, "release", lambda model, thread: None)
    monkeypatch.setattr(vellum_tools, "tools_session", session)
    monkeypatch.setattr(vellum_tools, "disclose", lambda contents, model, thread_id: None)
    with pytest.raises(RuntimeError, match="signed out"):
        asyncio.run(handoff_agent.CodingAgentModel("cli/claude/x").ainvoke([HumanMessage(content="hi", id="h")], {}))


def test_an_installed_skill_that_covers_the_task_is_used_instead_of_a_copy(store, monkeypatch):
    monkeypatch.setattr(handoffs, "_installed_skills", lambda limit=150: "- notion-calendar: Create Notion Calendar events.")
    handoff_id, _ = handoffs.begin("t1", "h1", model="free/model", reason="no skill", shared=[], kept=[])
    seen = {}

    def ask(system, text):
        seen["text"] = text
        return json.dumps({"skip": True, "covered_by": "notion-calendar"})
    assert handoffs.learn(handoff_id, _solved(handoff_id, "add lunch"), model="free/model", ask=ask) == ""
    assert "Skills already installed:\n- notion-calendar" in seen["text"]
    record = handoffs.handoff(handoff_id)
    assert record["learn_state"] == "covered" and record["skill_title"] == "notion-calendar"
    assert handoffs.learned_skills() == []


def test_a_learned_skill_records_its_tools_and_pauses_while_its_connector_is_off(store, monkeypatch):
    monkeypatch.setattr(handoffs, "_installed_skills", lambda limit=150: "")
    handoff_id, _ = handoffs.begin("t1", "h1", model="free/model", reason="no skill", shared=[], kept=[])
    messages = [HumanMessage(content="add lunch", id="h1"), _call("hand_off", {"reason": "x"}, "a"), ToolMessage(content="ok", tool_call_id="a"),
                AIMessage(content="", response_metadata={"vellum_handoff": handoff_id},
                          tool_calls=[{"name": "notion_tool_notion_calendar_create_events", "args": {}, "id": "b"},
                                      {"name": "skill_view", "args": {}, "id": "s"}]),
                ToolMessage(content="created", tool_call_id="b")]
    reply = json.dumps({"name": "add-calendar-event", "title": "Add a calendar event", "app": "Notion Calendar", "builds_on": "notion-calendar",
                        "description": "Use to add an event.", "steps": ["Follow the notion-calendar skill.", "Create the event."]})
    name = handoffs.learn(handoff_id, messages, model="free/model", ask=lambda system, text: reply)
    assert name == "add-calendar-event"
    text = (store / ".skills" / "packages" / "learned" / name / "SKILL.md").read_text(encoding="utf-8")
    assert "Builds on the `notion-calendar` skill" in text and "Tools it uses: `notion_tool_notion_calendar_create_events`." in text
    handoffs._CACHE["tools"] = (__import__("time").monotonic(), {"notion_tool_notion_calendar_create_events"})
    assert handoffs.learned_skill(name)["paused"] is False and handoffs.unavailable_skill_names() == set()
    handoffs._CACHE["tools"] = (__import__("time").monotonic(), {"web_search"})  # Notion turned off
    skill = handoffs.learned_skill(name)
    assert skill["paused"] and skill["missing"] == ["notion_tool_notion_calendar_create_events"]
    assert handoffs.unavailable_skill_names() == {name}
    handoffs._CACHE.pop("tools", None)


def test_the_hand_off_model_setting_takes_only_listed_choices(chain):
    from agent.app_actions.settings_runtime import _valid_handoff_model

    assert _valid_handoff_model("") and _valid_handoff_model("cli/codex/gpt-6-luna") and _valid_handoff_model("anthropic/claude-sonnet")
    assert not _valid_handoff_model("made/up") and not _valid_handoff_model(True)


def test_a_failed_app_action_receipt_counts_toward_handing_off(store):
    """A connector call through App Actions fails with a receipt, not an error: three of them used to count as none."""
    receipt = lambda call_id: ToolMessage(content=json.dumps({"receipt_id": "r", "action_id": "notion.mcp.execute", "status": "failed",
                                                               "error": {"code": "NOTION_REVIEW_FAILED"}}), tool_call_id=call_id)
    turn = [HumanMessage(content="add it to notion", id="h1"), _call("notion_tool_notion_create_pages", {}, "a"), receipt("a"),
            _call("notion_tool_notion_create_pages", {"x": 1}, "b"), receipt("b")]
    assert handoffs.wanted(turn) == "Gemma's tool calls kept failing"
    refused = ToolMessage(content=json.dumps({"status": "failed", "error": {"code": "APPROVAL_DENIED"}}), tool_call_id="b")
    assert handoffs.wanted([*turn[:3], turn[3], refused]) == ""


def test_an_answer_written_without_tools_teaches_nothing(store):
    handoff_id, _ = handoffs.begin("t1", "h1", model="free/model", reason="design a chess app", shared=[], kept=[])
    messages = [HumanMessage(content="design a chess app", id="h1"), _call("hand_off", {"reason": "x"}, "a"),
                ToolMessage(content="ok", tool_call_id="a"),
                AIMessage(content="", response_metadata={"vellum_handoff": handoff_id}, tool_calls=[{"name": "skill_view", "args": {}, "id": "s"}]),
                ToolMessage(content="{}", tool_call_id="s"),
                AIMessage(content="Here is the architecture...", response_metadata={"vellum_handoff": handoff_id})]
    asked = []
    assert handoffs.learn(handoff_id, messages, model="free/model", ask=lambda s, u: asked.append(1) or SKILL_REPLY) == ""
    assert asked == [] and handoffs.handoff(handoff_id)["learn_state"] == "skipped" and handoffs.learned_skills() == []
    # Acting through App Actions is still acting, even though app_action names no connector tool to record.
    acting = [*messages[:3], AIMessage(content="", response_metadata={"vellum_handoff": handoff_id},
                                       tool_calls=[{"name": "app_action", "args": {"action_id": "notion.mcp.execute"}, "id": "n"}])]
    assert handoffs.acted(acting) and handoffs.tools_used(acting) == []


def _after_handoff(handoff_id, follow_up):
    """A chat whose previous answer came from a hand-off, then the user's next message."""
    return [HumanMessage(content="add lunch to my calendar", id="h1"), _call("hand_off", {"reason": "no calendar skill"}, "a"),
            ToolMessage(content="Handing this over.", tool_call_id="a"),
            AIMessage(content="Added lunch at 1 pm.", response_metadata={"vellum_handoff": handoff_id}),
            HumanMessage(content=follow_up, id="h2")]


def test_a_follow_up_after_a_hand_off_tells_the_local_model_who_answered(store, monkeypatch):
    monkeypatch.setattr(handoffs, "label", lambda model: {"nvidia/free-a:free": "Free A"}.get(model, model))
    handoff_id, _ = handoffs.begin("t1", "h1", model="nvidia/free-a:free", reason="no calendar skill", shared=[], kept=[])
    note = handoffs.followup_note(_after_handoff(handoff_id, "move it to 2 pm"))
    assert note.startswith("Your previous answer in this chat was written by Free A: you handed that task to it (no calendar skill).")
    assert "call hand_off right away" in note and "answer it yourself" in note
    # Only the answer just before: once the local model answered a message itself, the note is gone.
    later = [*_after_handoff(handoff_id, "thanks"), AIMessage(content="You're welcome."), HumanMessage(content="move it", id="h3")]
    assert handoffs.followup_note(later) == ""
    # A hand-off where every model stopped has nobody to go back to.
    handoffs.give_up(handoff_id)
    assert handoffs.followup_note(_after_handoff(handoff_id, "move it to 2 pm")) == ""


def test_a_follow_up_hands_back_to_the_model_that_solved_it(store, chain):
    assert handoffs.chain_for("t1")[0] == "cli/claude/claude-haiku-5-5"
    handoff_id, _ = handoffs.begin("t1", "h1", model="cli/claude/claude-haiku-5-5", reason="r", shared=[], kept=[])
    handoffs.switch(handoff_id, "nvidia/free-a:free")  # Haiku stopped and Free A finished it
    assert handoffs.chain_for("t1") == ["nvidia/free-a:free", "cli/claude/claude-haiku-5-5", "cli/codex/gpt-6-luna", "nvidia/free-b:free"]
    assert handoffs.target_model("t1") == "nvidia/free-a:free" and handoffs.target_model("other-chat") == "cli/claude/claude-haiku-5-5"
    handoffs.give_up(handoff_id)
    assert handoffs.chain_for("t1")[0] == "cli/claude/claude-haiku-5-5"


def test_the_local_model_sees_the_follow_up_note_in_a_real_turn(store, monkeypatch):
    from langchain_core.runnables import RunnableLambda
    from langgraph.checkpoint.memory import InMemorySaver
    from agent.graph import agent as graph

    monkeypatch.setattr(graph, "_make_context_node", lambda **kw: RunnableLambda(lambda state: {}))
    monkeypatch.setattr(graph, "vellum_prompt", lambda state, *a, **kw: list(state["messages"]))
    monkeypatch.setattr(handoffs, "enabled", lambda: True)
    monkeypatch.setattr(handoffs, "label", lambda model: "Free A")
    from types import SimpleNamespace
    entry = SimpleNamespace(id="ollama/test", provider="ollama", context=4096, tool_calling_compatibility="compatible")
    monkeypatch.setattr(graph, "get_provider_registry", lambda: SimpleNamespace(resolve=lambda _: entry, current_model=lambda: entry))
    handoff_id, _ = handoffs.begin("chat-1", "h1", model="nvidia/free-a:free", reason="no calendar skill", shared=[], kept=[])
    seen = []

    class Local:
        max_tokens = 512

        def bind_tools(self, *a, **kw):
            return self

        def invoke(self, messages, *a, **kw):
            seen.append([str(m.content) for m in messages if m.type == "system"])
            return AIMessage(content="Moved it to 2 pm.")

    def look(when: str) -> str:
        """Fixture tool."""
        return when

    from langchain_core.tools import StructuredTool
    runtime = graph._build_agent_runtime(llm=Local(), tools=[StructuredTool.from_function(look, name="look", description="Fixture")],
                                         checkpointer=InMemorySaver(), runtime_model="ollama/test", deferred_names=set())
    history = _after_handoff(handoff_id, "move it to 2 pm")
    runtime.invoke({"messages": history}, {"configurable": {"thread_id": "chat-1"}, "recursion_limit": 20})
    assert any(note.startswith("Your previous answer in this chat was written by Free A") for note in seen[0])


def test_a_stuck_computer_use_model_passes_the_screen_to_the_hand_off_chain(monkeypatch, chain):
    from agent.computer_use import model_choice
    from agent.graph import agent as graph

    monkeypatch.setattr(handoffs, "enabled", lambda: True)
    monkeypatch.setattr(model_choice, "computer_used_this_turn", lambda messages: True)
    monkeypatch.setattr(model_choice, "computer_use_model", lambda: "nvidia/free-a:free")
    monkeypatch.setattr(graph, "_turn_key", lambda state, config=None: ("thread-cu", "h1"))
    key = ("thread-cu", "h1")
    graph._FAILED.pop(key, None)
    state = {"messages": [HumanMessage(content="find the top Hacker News story", id="h1"), _call("agent_desktop", {"command": "snapshot"}, "s")]}
    assert graph._handoff_target(state) == ("nvidia/free-a:free", "using the computer")
    graph._SWAPPED[key] = ("nvidia/free-a:free", "using the computer")
    assert graph._handoff_failed(state, {}, RuntimeError("Error code: 429"))  # it used to keep the error
    assert graph._handoff_target(state) == ("cli/claude/claude-haiku-5-5", "using the computer")
    graph._FAILED.pop(key, None)
    graph._SWAPPED.pop(key, None)


def test_a_turn_that_ended_on_a_failed_step_teaches_nothing(store):
    handoff_id, _ = handoffs.begin("t1", "h1", model="free/model", reason="using the computer", shared=[], kept=[])
    stuck = ToolMessage(content=json.dumps({"ok": False, "error": {"code": "INVALID_ARGS", "message": "Pass headed=true"}}), tool_call_id="p")
    messages = [*_solved(handoff_id)[:3], AIMessage(content="", response_metadata={"vellum_handoff": handoff_id},
                tool_calls=[{"name": "agent_desktop", "args": {"command": "press"}, "id": "p"}]), stuck,
                AIMessage(content="I couldn't reach the address bar. Which would you prefer?", response_metadata={"vellum_handoff": handoff_id})]
    assert not handoffs.finished(messages) and handoffs.finished(_solved(handoff_id))
    assert handoffs.learn(handoff_id, messages, model="free/model", ask=lambda s, u: SKILL_REPLY) == ""
    assert handoffs.handoff(handoff_id)["learn_state"] == "skipped" and handoffs.learned_skills() == []


def test_a_coding_agent_that_finished_after_a_stuck_model_counts_as_finished(store):
    handoff_id, _ = handoffs.begin("t1", "h1", model="free/model", reason="using the computer", shared=[], kept=[])
    blocked = ToolMessage(content=json.dumps({"ok": False, "error": "Use the computer first."}), tool_call_id="w", status="error")
    messages = [HumanMessage(content="find the top Hacker News story", id="h1"),
                AIMessage(content="", response_metadata={"vellum_handoff": handoff_id}, tool_calls=[{"name": "web_search", "args": {}, "id": "w"}]),
                blocked,
                AIMessage(content="The top story is X.", response_metadata={"vellum_handoff": handoff_id, "vellum_handoff_try": 1,
                          "vellum_agent_steps": [{"name": "agent_desktop", "arguments": {"command": "launch"}}, {"name": "agent_desktop", "arguments": {}}]})]
    assert handoffs.finished(messages)
    failed_last = [*messages[:3], AIMessage(content="Couldn't.", response_metadata={"vellum_handoff": handoff_id,
                   "vellum_agent_steps": [{"name": "agent_desktop", "arguments": {}, "failed": True}]})]
    assert not handoffs.finished(failed_last)


def test_learning_that_never_finished_stops_showing_as_saving(store):
    handoff_id, _ = handoffs.begin("t1", "h1", model="free/model", reason="r", shared=[], kept=[])
    assert handoffs.handoff(handoff_id)["learn_state"] == "pending"
    with handoffs.closing(handoffs._connect()) as db:
        db.execute("UPDATE handoffs SET created_at='2026-01-01T00:00:00+00:00' WHERE id=?", (handoff_id,))
        db.commit()
    assert handoffs.handoff(handoff_id)["learn_state"] == "stopped"


def test_hand_off_answers_reach_the_chat_stream(monkeypatch):
    """The chat shows what streams: a coding agent's answer, and the answer when every model stopped, must stream
    like any model's (they used to send no events, and the chat said "No response.")."""
    import asyncio
    from agent import handoff_agent
    from agent.api import _is_primary_chat_model_stream_event

    async def run_handoff(model, messages, config):
        assert config["configurable"]["thread_id"] == "chat-9"
        return AIMessage(content="The top story is X.", response_metadata={"vellum_agent_steps": []})

    monkeypatch.setattr(handoff_agent, "run_handoff", run_handoff)
    config = {"configurable": {"thread_id": "chat-9"}, "metadata": {"langgraph_node": "agent"}}

    async def streamed(model):
        return "".join([str(event["data"]["chunk"].content) async for event in
                        model.astream_events([HumanMessage(content="x")], config, version="v2")
                        if event["event"] == "on_chat_model_stream" and _is_primary_chat_model_stream_event(event)])

    assert asyncio.run(streamed(handoff_agent.CodingAgentModel("cli/claude/x"))) == "The top story is X."
    assert asyncio.run(streamed(handoff_agent.GaveUpModel([("m", "rate limited")], "Gemma"))).startswith("I couldn't finish this.")
