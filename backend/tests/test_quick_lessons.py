"""Sponge learning, phase 2: the user's corrections become lessons soon after, and lessons reach the prompt."""
import json
from pathlib import Path

import pytest

from agent.memory import dreaming, quick_lessons, signals
from agent.memory.learner import ModelUnavailable
from agent.memory.orchestrator import SQLiteMemoryStore

CHAT = {"thread_id": "t1", "title": "latest news on x", "messages": [
    {"role": "user", "text": "latest news on x"},
    {"role": "assistant", "text": "XAgent could not gather live X posts. The X connector is not ready."},
]}
RULE = "When a connector fails, try web search before giving up."


@pytest.fixture
def store(tmp_path):
    return SQLiteMemoryStore(tmp_path / "memory.db")


class Model:
    """Answers by which question it is asked: the lesson, a replay plan, the judge, or the second look."""

    def __init__(self, *answers, judge=None, verify=True):
        self.answers, self.prompts, self.calls = list(answers), [], []
        self.judge, self.verify = judge, verify

    def __call__(self, system, prompt):
        if system == quick_lessons.PLAN_SYSTEM:
            self.calls.append("plan")
            with_lesson = RULE in prompt or "short" in prompt
            return json.dumps({"plan": "Search the web for news on X." if with_lesson else "Say the X connector is not ready."})
        if system == quick_lessons.JUDGE_SYSTEM:
            self.calls.append("judge")
            self.judge_prompt = prompt
            if self.judge is not None:
                return json.dumps(self.judge(prompt))
            web = 1 if prompt.index("Plan 1:") < prompt.find("Search the web") < prompt.index("Plan 2:") else 2
            return json.dumps({"fixes": [web], "better": web, "why": "It falls back to web search."})
        if system == dreaming.VERIFY_SYSTEM:
            self.calls.append("verify")
            return json.dumps({"ok": self.verify})
        self.calls.append("lesson")
        self.prompts.append(prompt)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return json.dumps(answer)


def learn(store, model, **kwargs):
    return quick_lessons.learn_from_signals(store, model, conversations=lambda: [CHAT], **kwargs)


def thumbs_down(note="maybe it could have used web search since it failed"):
    return signals.record("thumbs_down", thread_id="t1", message_id="a1", note=note,
                          detail={"request": "latest news on x", "answer": CHAT["messages"][1]["text"]})


def test_a_not_right_with_a_reason_becomes_a_lesson(store):
    signal = thumbs_down()
    model = Model({"lessons": [{"rule": RULE, "about": "work", "private": False}]})
    result = learn(store, model)
    assert result["lessons"] == 1
    assert "maybe it could have used web search" in model.prompts[0] and "Not right" in model.prompts[0]
    assert "XAgent could not gather" in model.prompts[0]  # the conversation itself
    [lesson] = [m for m in store.list_saved() if m["kind"] == "correction"]
    assert lesson["text"] == RULE and lesson["source_thread_id"] == "t1"
    [row] = signals.for_thread("t1")
    assert row["id"] == signal and row["read_at"] and row["outcome"] == f"lesson: {RULE}"
    assert model.calls == ["lesson", "plan", "plan", "judge"]  # replayed with and without it before keeping it
    [entry] = dreaming.journal(store)
    assert entry["counts"] == {"lessons": 1, "from_feedback": True} and RULE in entry["entry"] and entry["can_undo"]
    assert "tested: It falls back to web search." in entry["entry"]
    assert dreaming._seen(store) == {"t1": 2}  # the nightly pass need not read this chat again


def test_the_lesson_can_be_undone_from_growth(store):
    thumbs_down()
    learn(store, Model({"lessons": [{"rule": RULE}]}))
    assert dreaming.undo_last_dream(store)["lessons_archived"] == 1
    assert not [m for m in store.list_saved() if m["kind"] == "correction"]


def test_signals_that_say_nothing_was_wrong_are_read_without_the_model(store):
    signals.record("thumbs_up", thread_id="t1", message_id="a1")
    signals.record("handed_off", thread_id="t1", message_id="h1")
    assert not signals.has_unread()
    model = Model()
    assert learn(store, model)["read"] == 0
    assert model.prompts == [] and signals.unread() == []
    assert {row["outcome"] for row in signals.for_thread("t1")} == {"nothing to learn: not a correction"}


def test_every_kind_of_correction_is_described_to_the_model(store):
    signals.record("regenerated", thread_id="t1", detail={"answer": "An old answer"})
    signals.record("edited", thread_id="t1", detail={"before": "news on x", "after": "latest news on x"})
    signals.record("steered", thread_id="t1", detail={"message": "use web search"})
    signals.record("skill_failed", thread_id="t1", detail={"skill": "fetch-x-news"})
    signals.record("gave_up", thread_id="t1", detail={"reason": "needs a sign-in"})
    model = Model({"lessons": []})
    result = learn(store, model)
    prompt = model.prompts[0]
    for words in ('instead of keeping: "An old answer"', 'from "news on x" to "latest news on x"',
                  'the user added: "use web search"', '"fetch-x-news" didn\'t work', "(needs a sign-in)"):
        assert words in prompt
    assert result["lessons"] == 0 and dreaming.journal(store) == []
    assert {row["outcome"] for row in signals.for_thread("t1")} == {"no lasting lesson"}


def test_a_rule_already_known_is_not_saved_twice(store):
    store.save_memory(kind="correction", text=RULE, source_thread_id="old", confidence=0.9, scope="user_profile")
    thumbs_down()
    model = Model({"lessons": [{"rule": RULE}]})
    assert learn(store, model)["lessons"] == 0
    assert f"[1] {RULE}" in model.prompts[0]  # shown as a rule Vellum already follows
    assert len([m for m in store.list_saved() if m["kind"] == "correction"]) == 1


def test_signals_stay_unread_while_the_model_is_away_or_the_user_is_back(store):
    thumbs_down()
    assert learn(store, Model(ModelUnavailable("Ollama is not running")))["paused"] == "Ollama is not running"
    assert learn(store, Model(), should_pause=lambda: True)["paused"] == "the user is active"
    assert len(signals.unread()) == 1 and signals.has_unread()


def test_a_broken_answer_skips_that_chat_but_not_the_rest(store):
    thumbs_down()
    signals.record("thumbs_down", thread_id="t2", message_id="b1", note="too long")
    model = Model(ValueError("bad"), {"lessons": [{"rule": "Keep answers short unless asked for detail."}]})
    result = quick_lessons.learn_from_signals(store, model, conversations=lambda: [CHAT])
    assert result["lessons"] == 1 and "(not saved)" in model.prompts[1]
    assert any("Not checked: the request was not saved." in row["detail"] for row in store.audit_log(limit=5))
    assert signals.for_thread("t1")[0]["outcome"] == "skipped: ValueError"


def test_lessons_from_temporary_chats_are_never_learned(store):
    thumbs_down()
    model = Model()
    quick_lessons.learn_from_signals(store, model, conversations=lambda: [{**CHAT, "temporary": True}])
    assert model.prompts == [] and signals.for_thread("t1")[0]["outcome"] == "nothing to learn: a temporary chat"


def test_lessons_reach_the_prompt_even_after_newer_preferences(tmp_path):
    from agent.memory.memory_context import _format_memory_packet
    from agent.memory.orchestrator import MemoryOrchestrator
    from agent.memory.fts5 import FTS5Memory
    from agent.memory.resolved import ResolvedQuestionsCache
    from agent.tools.capabilities.memory_service import MemoryCapabilityService

    store = SQLiteMemoryStore(tmp_path / "memory.db")
    orchestrator = MemoryOrchestrator(fts5=FTS5Memory(tmp_path / "fts5.db"),
                                      resolved_cache=ResolvedQuestionsCache(tmp_path / "resolved.db"),
                                      memory_service=MemoryCapabilityService(sessions_db=tmp_path / "sessions.db"),
                                      store=store, memory_dir=tmp_path / "memory-files")
    store.save_memory(kind="correction", text=RULE, source_thread_id="t", confidence=0.9, scope="user_profile")
    for n in range(8):  # newer preferences used to push lessons out of the six standing places
        store.save_memory(kind="preference", text=f"The user prefers option number {n} for widget settings.",
                          source_thread_id="t", confidence=0.9, scope="user_profile")
    packet = orchestrator.build_memory_packet(thread_id="t", query="what's the latest news on x?",
                                              select_with_model=True, include_external=False)
    block = _format_memory_packet(packet)
    assert "## Lessons you have learned" in block and f"- {RULE}\n" in block + "\n"
    assert block.index("## Lessons you have learned") < block.index("## Saved memories")
    assert RULE not in block.split("## Saved memories", 1)[1]


def test_a_lesson_that_does_not_fix_the_reply_is_not_kept(store):
    thumbs_down()
    model = Model({"lessons": [{"rule": RULE}]}, judge=lambda prompt: {"fixes": [], "better": 0, "why": "Neither plan finds the news."})
    result = learn(store, model)
    assert result["lessons"] == 0 and result["not_kept"] == 1
    assert not [m for m in store.list_saved() if m["kind"] == "correction"]
    assert signals.for_thread("t1")[0]["outcome"] == f"not kept: {RULE} (Neither plan finds the news.)"
    [entry] = dreaming.journal(store)
    assert entry["counts"] == {"not_kept": 1, "from_feedback": True} and "didn't keep it" in entry["entry"]
    assert not entry["can_undo"]  # nothing changed, nothing to undo


def test_the_judge_never_knows_which_plan_has_the_lesson(store):
    import random

    places = set()
    for seed in range(6):
        thumbs_down()
        model = Model({"lessons": [{"rule": RULE}]})
        learn(store, model, rng=random.Random(seed))
        places.add(model.judge_prompt.index("Search the web") < model.judge_prompt.index("Plan 2:"))
        for memory in store.list_saved():
            store.archive(memory["id"])
    assert places == {True, False}


def test_a_lesson_that_led_to_a_corrected_reply_is_retired_and_can_come_back(store):
    bad = store.save_memory(kind="correction", text="Always answer in one short sentence.", source_thread_id="old",
                            confidence=0.9, scope="user_profile")
    thumbs_down("too short, I wanted the actual headlines")
    model = Model({"lessons": [], "caused_by": [1]})
    result = learn(store, model)
    assert result["retired"] == 1 and model.calls == ["lesson", "verify"]
    assert store.get_memory(bad)["status"] == "archived"
    assert signals.for_thread("t1")[0]["outcome"] == "retired: Always answer in one short sentence."
    [entry] = dreaming.journal(store)
    assert entry["counts"] == {"retired": 1, "from_feedback": True} and "I stopped following" in entry["entry"]
    assert dreaming.undo_last_dream(store)["restored"] == 1
    assert store.get_memory(bad)["status"] == "saved"


def test_a_lesson_is_kept_when_the_second_look_does_not_blame_it(store):
    rule = store.save_memory(kind="correction", text="Always answer in one short sentence.", source_thread_id="old",
                             confidence=0.9, scope="user_profile")
    thumbs_down()
    result = learn(store, Model({"lessons": [], "caused_by": [1, 7]}, verify=False))  # 7 is not a listed rule
    assert result["retired"] == 0 and store.get_memory(rule)["status"] == "saved"


def test_the_name_the_user_saved_rides_along_and_rules_are_not_said_twice(tmp_path):
    from agent.memory.memory_context import _format_memory_packet
    from agent.memory.orchestrator import MemoryOrchestrator
    from agent.memory.fts5 import FTS5Memory
    from agent.memory.resolved import ResolvedQuestionsCache
    from agent.tools.capabilities.memory_service import MemoryCapabilityService

    store = SQLiteMemoryStore(tmp_path / "memory.db")
    orchestrator = MemoryOrchestrator(fts5=FTS5Memory(tmp_path / "fts5.db"),
                                      resolved_cache=ResolvedQuestionsCache(tmp_path / "resolved.db"),
                                      memory_service=MemoryCapabilityService(sessions_db=tmp_path / "sessions.db"),
                                      store=store, memory_dir=tmp_path / "memory-files")
    store.save_memory(kind="fact", text="Preferred/professional name: Ravi.", source_thread_id="t", confidence=0.9)
    store.save_memory(kind="preference", text="The user prefers to be addressed by their first name.",
                      source_thread_id="t", confidence=0.9, scope="user_profile")
    store.save_memory(kind="correction", text=RULE, source_thread_id="t", confidence=0.9, scope="user_profile")
    for n in range(20):  # plenty of other memories competing for the relevance picks
        store.save_memory(kind="fact", text=f"The user owns a bicycle model number {n} in green.", source_thread_id="t",
                          confidence=0.9)
    packet = orchestrator.build_memory_packet(thread_id="t", query="plan my week", select_with_model=True,
                                              include_external=False, live_honcho=False, include_history=False)
    block = _format_memory_packet(packet)
    assert "Preferred/professional name: Ravi." in block
    assert block.count(RULE) == 1 and block.count("addressed by their first name") == 1


def test_a_stored_summary_drops_lines_the_prompt_already_carries(tmp_path):
    from agent.memory.orchestrator import _norm, _safe_global_summary

    store = SQLiteMemoryStore(tmp_path / "memory.db")
    store.update_global_summary(f"- correction: {RULE}\n- fact: Lives near the sea.")
    assert _safe_global_summary(store, skip={_norm(RULE)}) == "- fact: Lives near the sea."


def test_a_rule_the_user_stated_is_kept_without_a_replay(store):
    thumbs_down("next time be concise")
    rule = "Keep answers concise unless asked for detail."
    model = Model({"lessons": [{"rule": rule, "stated": True}]})
    result = learn(store, model)
    assert result["lessons"] == 1 and model.calls == ["lesson"]  # no plans, no judge: the user is the judge
    [lesson] = [m for m in store.list_saved() if m["kind"] == "correction"]
    assert lesson["text"] == rule and lesson["origin"] == "stated"
    assert dreaming.journal(store)[0]["entry"] == f'You asked me in "latest news on x", so I\'ll remember: {rule}'


def test_the_judge_is_told_to_judge_by_what_the_user_asked_for():
    assert "not by your own taste" in quick_lessons.JUDGE_SYSTEM
    assert '"stated"' in quick_lessons.FEEDBACK_LESSON_SYSTEM
