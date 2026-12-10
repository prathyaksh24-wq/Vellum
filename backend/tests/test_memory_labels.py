"""Memory scope and sensitivity: project memories stay with their project, private memories stay with Vellum,
cloud coding agents only ever read shareable ones, and old memories get labeled by the learning model."""
import json
import re
from pathlib import Path

import pytest

from agent.memory import labels, learner, memory_context, projects, recall
from agent.memory.fts5 import FTS5Memory
from agent.memory.orchestrator import CLEANUP_AUDIT_EVENT, MemoryOrchestrator, SQLiteMemoryStore
from agent.memory.resolved import ResolvedQuestionsCache
from agent.tools.capabilities.memory_service import MemoryCapabilityService


@pytest.fixture
def mem(tmp_path: Path, monkeypatch):
    recall.clear_cache()
    store = SQLiteMemoryStore(tmp_path / "memory.db")
    orchestrator = MemoryOrchestrator(
        fts5=FTS5Memory(tmp_path / "fts5.db"),
        resolved_cache=ResolvedQuestionsCache(tmp_path / "resolved.db"),
        memory_service=MemoryCapabilityService(sessions_db=tmp_path / "sessions.db"),
        store=store,
        memory_dir=tmp_path / "memory-files",
    )
    monkeypatch.setattr(memory_context, "_ORCHESTRATOR", orchestrator)
    monkeypatch.setattr(memory_context, "needs_recall", lambda query: True)
    monkeypatch.setattr(memory_context, "_first_build_this_turn", lambda *a: False)
    # Every memory is "relevant": the test is about who may see it, not ranking.
    monkeypatch.setattr(recall, "select_relevant_memories", lambda query, pool, limit=5, **k: (pool[:limit], "all"))
    folders = {"code-chat": "acme/rocket", "other-code-chat": "acme/boat"}
    monkeypatch.setattr(projects, "project_of_thread", lambda thread_id: folders.get(thread_id, ""))
    monkeypatch.setattr(projects, "thread_projects", lambda: dict(folders))
    return orchestrator, store


def _save(store, text, *, scope="global", sensitivity="", kind="fact"):
    memory_id = store.save_memory(kind=kind, text=text, source_thread_id="t", confidence=0.9, scope=scope, origin="inferred")
    if sensitivity:
        store.set_labels(memory_id, sensitivity=sensitivity)
    return memory_id


def _seen(block_or_packet, texts):
    joined = block_or_packet if isinstance(block_or_packet, str) else json.dumps(block_or_packet)
    return {text for text in texts if text in joined}


TEXTS = {
    "private": "Plays pickup basketball every Sunday morning.",
    "unlabeled": "Keeps a sourdough starter at home.",
    "style": "Wants small commits with plain-English messages.",
    "rocket": "The rocket repo deploys from the release branch only.",
    "boat": "The boat repo pins Node 22 for its build.",
}


def _seed(store):
    _save(store, TEXTS["private"], sensitivity="private")
    _save(store, TEXTS["unlabeled"])
    _save(store, TEXTS["style"], scope="user_profile", sensitivity="shareable", kind="preference")
    _save(store, TEXTS["rocket"], scope="project:acme/rocket", sensitivity="shareable", kind="project")
    _save(store, TEXTS["boat"], scope="project:acme/boat", sensitivity="shareable", kind="project")


def test_new_memories_are_unlabeled_and_labels_can_be_set(mem):
    _orchestrator, store = mem
    memory_id = _save(store, "Likes dark roast coffee.")
    assert store.get_memory(memory_id)["sensitivity"] == "" and [m["id"] for m in store.list_unlabeled()] == [memory_id]
    moved = store.set_labels(memory_id, scope="project:acme/rocket", sensitivity="shareable")
    assert moved["scope"] == "project:acme/rocket" and moved["sensitivity"] == "shareable" and not store.list_unlabeled()
    with pytest.raises(ValueError):
        store.set_labels(memory_id, sensitivity="secret")


def test_a_project_chat_reads_its_project_and_personal_memory_but_no_other_project(mem):
    _orchestrator, store = mem
    _seed(store)
    block = memory_context.build_memory_block("code-chat", query="how do we deploy", include_soul=False, include_external=False)
    assert _seen(block, TEXTS.values()) == set(TEXTS.values()) - {TEXTS["boat"]}
    plain = memory_context.build_memory_block("plain-chat", query="weekend plans", include_soul=False, include_external=False)
    assert not _seen(plain, [TEXTS["rocket"], TEXTS["boat"]])


def test_a_cloud_coding_agent_only_gets_shareable_memories_and_its_project(mem):
    _orchestrator, store = mem
    _seed(store)
    block = memory_context.build_memory_block("code-chat", query="how do we deploy", include_soul=False,
                                              include_external=False, audience="agent")
    assert _seen(block, TEXTS.values()) == {TEXTS["style"], TEXTS["rocket"]}


def test_a_cloud_brain_gets_private_memories_unless_the_setting_is_off(mem):
    _orchestrator, store = mem
    _seed(store)
    ask = dict(query="weekend plans", include_soul=False, include_external=False, audience="cloud")
    assert TEXTS["private"] in memory_context.build_memory_block("plain-chat", **ask)
    store.update_settings({"cloud_brain_private": False})
    recall.clear_cache()
    block = memory_context.build_memory_block("plain-chat", **ask)
    assert _seen(block, TEXTS.values()) == {TEXTS["style"]}


def test_the_learner_labels_what_it_saves(mem):
    _orchestrator, store = mem
    ops = learner.parse_ops(json.dumps({"add": [
        {"kind": "project", "about": "project", "private": False, "text": "The rocket repo uses pnpm workspaces."},
        {"kind": "preference", "about": "work", "private": False, "text": "Prefers reviews that lead with the risk."},
        {"kind": "fact", "about": "you", "private": False, "text": "Lives near the old harbour in Kochi."},
        {"kind": "fact", "text": "Has a sister who teaches maths."},
    ]}), set())
    learner_ = learner.ConversationLearner(store, lambda: [], model=lambda *a: "")
    learner_.apply(ops, "code-chat", project="acme/rocket")
    by_text = {m["text"]: m for m in store.list_saved()}
    assert by_text["The rocket repo uses pnpm workspaces."]["scope"] == "project:acme/rocket"
    assert by_text["The rocket repo uses pnpm workspaces."]["sensitivity"] == "shareable"
    assert by_text["Prefers reviews that lead with the risk."]["scope"] == "user_profile"
    assert by_text["Prefers reviews that lead with the risk."]["sensitivity"] == "shareable"
    # "you" is always private, even if the model said otherwise; unsure is private.
    assert by_text["Lives near the old harbour in Kochi."]["sensitivity"] == "private"
    assert by_text["Has a sister who teaches maths."]["sensitivity"] == "private"


def test_the_labeling_pass_sorts_old_memories_and_archives_one_off_requests(mem, monkeypatch):
    _orchestrator, store = mem
    monkeypatch.setattr(projects, "known_projects", lambda: ["acme/rocket", "acme/boat"])
    pr = _save(store, "The user's latest pull request in rocket is PR 261.")
    slack = _save(store, "The user wants to send a specific Notion note to Slack.")
    stated = store.save_memory(kind="fact", text="The user wants to send their weekly notes to Slack.", source_thread_id="t",
                               confidence=0.9, origin="stated")
    nba = _save(store, "Wants NBA game times shown in IST.", kind="preference", scope="user_profile")
    answers = {pr: {"about": "project", "project": "acme/rocket", "private": False, "one_off": False},
               slack: {"about": "you", "project": "", "private": True, "one_off": True},
               stated: {"about": "you", "project": "", "private": True, "one_off": True},
               nba: {"about": "you", "project": "", "private": False, "one_off": False}}
    calls = []

    def ask(system, prompt):
        calls.append(prompt)
        if len(calls) == 1:
            return "sure, here you go"  # rejected once, then corrected
        listed = re.findall(r"^\[(\d+)\] \([^)]*\) (.+)$", prompt, re.MULTILINE)
        by_text = {store.get_memory(i)["text"]: i for i in answers}
        return json.dumps({"labels": [{"n": int(n), **answers[by_text[text]]} for n, text in reversed(listed)]})

    result = labels.label_unlabeled(store, ask, batch=10)
    assert result["labeled"] == 4 and result["archived"] == 1 and result["left"] == 0 and len(calls) == 2
    assert "Known projects: acme/rocket, acme/boat" in calls[0]
    assert store.get_memory(pr)["scope"] == "project:acme/rocket" and store.get_memory(pr)["sensitivity"] == "shareable"
    assert store.get_memory(slack)["status"] == "archived" and slack in store.audit_memory_ids(CLEANUP_AUDIT_EVENT)
    assert store.get_memory(stated)["status"] == "saved"  # what the user said themselves is never archived here
    assert store.get_memory(nba)["sensitivity"] == "private" and store.get_memory(nba)["scope"] == "user_profile"
    _orchestrator.undo_noise_cleanup()
    assert store.get_memory(slack)["status"] == "saved"


def test_labels_go_by_order_when_the_model_copies_one_number_into_every_row():
    rows = [{"n": 1, "about": "project", "private": False}, {"n": 1, "about": "you", "private": False},
            {"n": 1, "about": "work", "private": False}]
    parsed = labels.parse_labels(json.dumps({"labels": rows}), [30, 20, 10])
    assert {i: parsed[i]["about"] for i in parsed} == {30: "project", 20: "you", 10: "work"}
    assert parsed[20]["private"] is True and parsed[10]["private"] is False
    # Numbers that are all different are trusted, in any order; unknown ones are dropped.
    rows = [{"n": 2, "about": "work"}, {"n": 1, "about": "project"}, {"n": 9, "about": "you"}]
    assert {i: v["about"] for i, v in labels.parse_labels(json.dumps({"labels": rows}), [30, 20]).items()} == {20: "work", 30: "project"}


def test_labeling_stops_when_the_model_is_unavailable(mem):
    _orchestrator, store = mem
    _save(store, "Collects vinyl records.")

    def down(system, prompt):
        raise learner.ModelUnavailable("no model for learning")

    result = labels.label_unlabeled(store, down)
    assert result["paused"] == "no model for learning" and result["left"] == 1


def test_coding_agents_cannot_read_saved_memories_through_tools(monkeypatch):
    from langchain_core.tools import StructuredTool

    from agent.cli_engines import vellum_tools
    from agent.graph import agent as graph_agent

    tools = [StructuredTool.from_function(lambda text="": text, name=name, description=name) for name in ("app_action", "memory_orchestrator")]
    monkeypatch.setattr(graph_agent, "_all_runtime_tools", lambda: (tools, {"memory_orchestrator"}))
    assert "memory_orchestrator" not in vellum_tools._runnable()


def test_the_scheduled_learner_labels_after_learning(mem, monkeypatch):
    _orchestrator, store = mem
    monkeypatch.setattr(projects, "known_projects", lambda: [])
    import agent.foreground as foreground
    monkeypatch.setattr(foreground, "user_is_active", lambda: False)
    memory_id = _save(store, "Grows tomatoes on the balcony.")

    def model(system, prompt):
        return json.dumps({"labels": [{"n": 1, "about": "you", "private": True, "one_off": False}]})

    result = learner.ConversationLearner(store, lambda: [], model=model, label=True).run(budget_seconds=60)
    assert result["labels"]["labeled"] == 1 and store.get_memory(memory_id)["sensitivity"] == "private"
    assert "labels" not in learner.ConversationLearner(store, lambda: [], model=model).run(budget_seconds=60)


def test_past_chat_search_stays_inside_the_chats_project(mem):
    orchestrator, _store = mem
    for thread, text in (("code-chat", "kayak trip notes for the rocket build"),
                         ("other-code-chat", "kayak trip notes for the boat build"),
                         ("everyday-chat", "kayak trip notes for the weekend")):
        orchestrator.fts5.add_document(content=text, thread_id=thread)

    def found(project):
        packet = orchestrator.build_memory_packet(thread_id="x", query="kayak trip notes", agent_name="VellumAgent",
                                                  active_project=project, include_history=True,
                                                  include_external=False, live_honcho=False)
        return {word for word in ("rocket", "boat", "weekend") if f"for the {word}" in packet["recent_context"]}

    assert found("acme/rocket") == {"rocket", "weekend"}
    assert found(None) == {"weekend"}
    assert found("acme/boat") == {"boat", "weekend"}
