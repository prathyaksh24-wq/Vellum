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
    messages = [HumanMessage(content="order 2 waffles to 12 Park Street", id="h1"), _call("swiggy_search", {"q": "waffles"}, "c"),
                ToolMessage(content="found", tool_call_id="c"), AIMessage(content="Ready to place.")]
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
    handoffs.learn(handoff_id, [HumanMessage(content="x", id="h1")], model="m", ask=lambda s, u: SKILL_REPLY)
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
    handoffs.learn(handoff_id, [HumanMessage(content="x", id="h1")], model="m", ask=lambda s, u: SKILL_REPLY)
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
    handoffs.learn(handoff_id, [HumanMessage(content="x", id="h1")], model="m", ask=lambda s, u: SKILL_REPLY)

    class Registry:
        def list_skills(self, include_unavailable=False):
            return [type("Entry", (), {"name": "order-food-on-swiggy"})(), type("Entry", (), {"name": "notes-helper"})()]

    monkeypatch.setattr(skill_tools, "get_active_profile_policy", lambda: None)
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
