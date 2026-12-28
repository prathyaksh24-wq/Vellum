"""Dreaming with the memory model: duplicates fold together, what is no longer true is archived, failed
replies become lessons, each night gets a journal entry, and the latest night can be undone."""
import json
import re
from datetime import datetime, timedelta, timezone

import pytest

from agent.memory import dreaming, labels
from agent.memory.learner import ModelUnavailable
from agent.memory.orchestrator import SQLiteMemoryStore


@pytest.fixture
def store(tmp_path):
    return SQLiteMemoryStore(tmp_path / "memory.db")


def _save(store, text, *, kind="fact", scope="global", origin="inferred", created=""):
    memory_id = store.save_memory(kind=kind, text=text, source_thread_id="t", confidence=0.9, scope=scope, origin=origin)
    store.set_labels(memory_id, sensitivity="private")
    if created:
        with store._connect() as conn:
            conn.execute("UPDATE memory_items SET created_at = ? WHERE id = ?", (created, memory_id))
    return memory_id


def _numbers(prompt):
    """The [n] listing of a prompt, as {text: n}."""
    return {text: int(n) for n, text in re.findall(r"^\[(\d+)\] \([^)]*\) (.+)$", prompt, re.MULTILINE)}


def test_consolidation_folds_duplicates_and_archives_what_is_no_longer_true(store):
    slack = _save(store, "Wants summaries sent to new Slack channels.")
    slack_again = _save(store, "Prefers that summaries go to new Slack channels.")
    pune = _save(store, "Lives in Mumbai with two cats.", created="2026-01-01T00:00:00+00:00")
    moved = _save(store, "Moved to Pune in November.", created="2026-11-20T00:00:00+00:00")
    told = _save(store, "Works night shifts at the hospital.", origin="stated", created="2026-01-01T00:00:00+00:00")
    guess = _save(store, "Seems to work day shifts now.", created="2026-11-01T00:00:00+00:00")
    pinned = _save(store, "Keeps a sourdough starter at home.")
    store.pin(pinned, True)
    pinned_twin = _save(store, "Bakes with a sourdough starter it keeps.")
    pretty = _save(store, "Prefers software that is pleasing to look at and also works well.")
    local = _save(store, "Prefers local inference and owning their data.")
    tui = _save(store, "Wants a pleasing, efficient terminal interface for the product.")
    tui_too = _save(store, "Wants a better terminal interface that keeps normal terminal behaviour.")
    checked = []

    def ask(system, prompt):
        if system == dreaming.VERIFY_SYSTEM:
            checked.append(prompt)
            return json.dumps({"ok": "keeps normal terminal behaviour" not in prompt})
        assert system == dreaming.CONSOLIDATE_SYSTEM
        n = _numbers(prompt)
        return json.dumps({
            "duplicates": [{"keep": n["Wants summaries sent to new Slack channels."],
                            "drop": [n["Prefers that summaries go to new Slack channels."]]},
                           {"keep": n["Bakes with a sourdough starter it keeps."],
                            "drop": [n["Keeps a sourdough starter at home."]]},
                           # related, not the same: no shared wording, so never even checked
                           {"keep": n["Prefers local inference and owning their data."],
                            "drop": [n["Prefers software that is pleasing to look at and also works well."]]},
                           # shares wording, but the second look says a detail would be lost
                           {"keep": n["Wants a better terminal interface that keeps normal terminal behaviour."],
                            "drop": [n["Wants a pleasing, efficient terminal interface for the product."]]}],
            "outdated": [{"old": n["Lives in Mumbai with two cats."], "new": n["Moved to Pune in November."]},
                         {"old": n["Works night shifts at the hospital."], "new": n["Seems to work day shifts now."]},
                         {"old": n["Moved to Pune in November."], "new": n["Lives in Mumbai with two cats."]}]})

    result = dreaming.consolidate(store, ask, deadline=float("inf"))
    status = {i: store.get_memory(i)["status"] for i in (slack, slack_again, pune, moved, told, guess, pinned, pinned_twin)}
    assert status == {slack: "saved", slack_again: "archived", pune: "archived", moved: "saved",
                      told: "saved",  # a guess never overrules what the user said
                      guess: "saved", pinned: "saved", pinned_twin: "saved"}
    assert all(store.get_memory(i)["status"] == "saved" for i in (pretty, local, tui, tui_too))
    assert result["merged"] == 1 and result["outdated"] == 1 and sorted(result["archived_ids"]) == sorted([slack_again, pune])
    assert result["rejected"] == 1 and len(checked) == 3  # Slack, Mumbai, terminal; never the unrelated pair


def test_a_bad_answer_is_retried_once_and_numbers_not_shown_are_ignored(store):
    _save(store, "Wants summaries sent to new Slack channels.")
    _save(store, "Prefers that summaries go to new Slack channels.")
    answers = iter(["sure!", json.dumps({"duplicates": [{"keep": 1, "drop": [2, 40]}, {"keep": 99, "drop": [1]}],
                                         "outdated": [{"old": 1, "new": 1}]}), '{"ok": true}'])
    result = dreaming.consolidate(store, lambda s, p: next(answers), deadline=float("inf"))
    assert result["merged"] == 1 and result["outdated"] == 0


def _stamp(days_ago=1):
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).replace(microsecond=0).isoformat()


def _conversation(thread_id, messages, *, updated=None):
    return {"thread_id": thread_id, "title": f"chat {thread_id}", "updated_at": updated or _stamp(), "messages": messages}


FAILED = [{"role": "user", "text": "When does the Lakers game start?"},
          {"role": "assistant", "text": "It starts at 7 PM.", "error": "", "tools": [{"name": "sports_scores"}]},
          {"role": "user", "text": "No, that's Pacific time. I'm in India."},
          {"role": "assistant", "text": "Sorry, 8:30 AM IST tomorrow."}]


def test_lessons_come_from_conversations_that_went_wrong_and_each_is_read_once(store):
    one_shot = _conversation("quick", [{"role": "user", "text": "Hi"}, {"role": "assistant", "text": "Hello!"}])
    old = _conversation("old", FAILED, updated=_stamp(30))
    prompts = []

    def ask(system, prompt):
        assert system == dreaming.LESSON_SYSTEM
        prompts.append(prompt)
        return json.dumps({"lessons": [{"rule": "Give game times in the user's own time zone (IST).", "about": "work",
                                        "private": False}, "x"]})

    conversations = [one_shot, old, _conversation("lakers", FAILED)]
    candidates = dreaming.lesson_candidates(conversations, {}, now=datetime.now(timezone.utc))
    assert [c["thread_id"] for c in candidates] == ["lakers"]

    found = dreaming.learn_lessons(store, ask, [_conversation("lakers", FAILED)], deadline=float("inf"))
    lesson = store.get_memory(found["lesson_ids"][0])
    assert lesson["kind"] == "correction" and lesson["scope"] == "user_profile" and lesson["sensitivity"] == "shareable"
    assert "No, that's Pacific time" in prompts[0] and "(tools used: sports_scores)" in prompts[0]
    # Read once: nothing new in the conversation, so it is not read again; the rule is not saved twice.
    again = dreaming.learn_lessons(store, ask, [_conversation("lakers", FAILED)], deadline=float("inf"))
    assert again["read"] == 0 and len(prompts) == 1
    more = FAILED + [{"role": "user", "text": "Also the Celtics?"}, {"role": "assistant", "text": "9 AM IST."}]
    third = dreaming.learn_lessons(store, ask, [_conversation("lakers", more)], deadline=float("inf"))
    assert third["read"] == 1 and third["lessons"] == 0 and "Give game times" in prompts[1]


def test_a_night_labels_consolidates_learns_and_writes_a_journal_that_can_be_undone(store, monkeypatch):
    monkeypatch.setattr(labels, "known_projects", lambda: [], raising=False)
    first = store.save_memory(kind="fact", text="Wants summaries sent to new Slack channels.", source_thread_id="t",
                              confidence=0.9, origin="inferred")
    _save(store, "Prefers that summaries go to new Slack channels.")

    def ask(system, prompt):
        if system == labels.SYSTEM:
            return json.dumps({"labels": [{"n": 1, "about": "work", "private": False, "one_off": False}]})
        if system == dreaming.VERIFY_SYSTEM:
            return '{"ok": true}'
        if system == dreaming.CONSOLIDATE_SYSTEM:
            n = _numbers(prompt)
            return json.dumps({"duplicates": [{"keep": n["Wants summaries sent to new Slack channels."],
                                               "drop": [n["Prefers that summaries go to new Slack channels."]]}]})
        if system == dreaming.LESSON_SYSTEM:
            return json.dumps({"lessons": [{"rule": "Give game times in the user's own time zone (IST).", "about": "work"}]})
        assert "Lesson for myself: Give game times" in prompt and "Folded" in prompt
        return json.dumps({"entry": "Tonight I noticed I keep giving game times in the wrong zone, so I'll use IST."})

    result = dreaming.dream(store, ask, conversations=lambda: [_conversation("lakers", FAILED)], budget_seconds=600)
    assert result["paused"] == "" and result["counts"]["merged"] == 1 and result["counts"]["lessons"] == 1
    assert store.get_memory(first)["sensitivity"] == "shareable"
    entry = dreaming.journal(store)[0]
    assert entry["entry"].startswith("Tonight I noticed") and entry["can_undo"]

    undone = dreaming.undo_last_dream(store)
    assert undone == {"restored": 1, "lessons_archived": 1}
    assert len(store.list_saved()) == 2 and dreaming.journal(store)[0]["undone"]
    assert dreaming.undo_last_dream(store) == {"restored": 0, "lessons_archived": 0}


def test_a_night_stops_when_the_model_is_away_and_keeps_what_it_did(store):
    _save(store, "Wants summaries sent to new Slack channels.")
    _save(store, "Prefers that summaries go to new Slack channels.")
    calls = []

    def ask(system, prompt):
        calls.append(system)
        if system == dreaming.CONSOLIDATE_SYSTEM and calls.count(system) == 1:
            return json.dumps({"duplicates": [{"keep": 1, "drop": [2]}]})
        if system == dreaming.VERIFY_SYSTEM:
            return '{"ok": true}'
        raise ModelUnavailable("the local model is not running")

    result = dreaming.dream(store, ask, conversations=lambda: [_conversation("lakers", FAILED)], budget_seconds=600)
    assert result["paused"] == "the local model is not running" and result["counts"]["merged"] == 1
    assert calls == [dreaming.CONSOLIDATE_SYSTEM, dreaming.VERIFY_SYSTEM, dreaming.LESSON_SYSTEM]  # no journal without the model
    entry = dreaming.journal(store)[0]
    assert entry["entry"] == "" and entry["can_undo"]  # the merge is still recorded, so it can be undone


def test_a_night_with_nothing_to_do_writes_no_entry(store):
    result = dreaming.dream(store, lambda s, p: '{"lessons": []}', budget_seconds=60)
    assert result["counts"] == {"new": 0, "labeled": 0, "set_aside": 0, "merged": 0, "outdated": 0, "lessons": 0, "skills": 0}
    assert dreaming.journal(store) == []


def test_undo_runs_through_the_dreaming_app_action():
    from agent.app_actions.settings_runtime import SettingsRuntimeActionService

    undone = []
    runtime = SettingsRuntimeActionService(
        memory_store_provider=lambda: None, memory_creator=lambda **k: {}, provider_registry_provider=lambda: None,
        routing_runtime_provider=lambda: None, credential_writer=lambda *a: None,
        memory_dreaming_runner=lambda: pytest.fail("undo must not dream"),
        conversation_memory_importer=lambda limit: {},
        memory_dream_undoer=lambda: undone.append(1) or {"restored": 2, "lessons_archived": 1})
    result = runtime._undo_memory_dream()
    assert undone and result["changed"] and result["restored"] == 2 and result["_message"] == "The last dream was undone."


def test_learned_skill_news_goes_into_the_journal(store):
    prompts, asked_since = [], []

    def ask(system, prompt):
        prompts.append(prompt)
        return '{"entry": "Today I learned to order food on Swiggy with help, so next time I can try it myself."}' \
            if "journal" in system else '{"lessons": []}'

    def news(since):
        asked_since.append(since)
        return ["Learned a new skill from a cloud model: Order food on Swiggy."]

    result = dreaming.dream(store, ask, budget_seconds=60, skill_news=news)
    assert result["counts"]["skills"] == 1 and "Swiggy" in result["entry"]
    assert asked_since and "Order food on Swiggy" in prompts[-1]
    assert dreaming.journal(store)[0]["counts"]["skills"] == 1
