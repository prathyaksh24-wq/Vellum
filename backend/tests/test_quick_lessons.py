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
    def __init__(self, *answers):
        self.answers, self.prompts = list(answers), []

    def __call__(self, system, prompt):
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
    [entry] = dreaming.journal(store)
    assert entry["counts"] == {"lessons": 1, "from_feedback": True} and RULE in entry["entry"] and entry["can_undo"]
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
    assert f"- {RULE}" in model.prompts[0]  # shown as a rule Vellum already follows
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
