import json
from copy import deepcopy

from agent.conversations.compaction import compact_events, compact_messages
from agent.conversations.lifecycle import ConversationLifecycle


def _event(detail, at, **extra):
    return {"type": "model_reasoning", "status": "in_progress", "label": "Thinking", "detail": detail, "at": at, **extra}


def _messages():
    events = [_event("word " * n, n) for n in range(1, 300)]
    step = {"id": "r1", "type": "model_reasoning", "detail": "word " * 299, "events": events}
    return [{"id": "u", "role": "user", "text": "hi"},
            {"id": "a", "role": "assistant", "text": "answer", "activity": [step],
             "trace": {"status": "done", "steps": [deepcopy(step)]}}]


def test_growing_text_becomes_one_event_with_the_final_text():
    assert compact_events([_event("a", 1), _event("ab", 2), _event("abc", 3)]) == [_event("abc", 1)]


def test_different_events_are_kept():
    events = [_event("abc", 1), _event("xyz", 2), {**_event("xyz!", 3), "status": "completed"},
              _event("xyz!!", 4, label="Other"), _event(None, 5), _event("q", 6)]
    assert compact_events(events) is events


def test_compacting_changes_nothing_but_events_and_leaves_input_alone():
    original = _messages()
    untouched = deepcopy(original)
    compacted = compact_messages(original)
    assert original == untouched
    assert compact_messages(compacted) is compacted
    for message in (*untouched, *compacted):
        for step in (*message.get("activity", []), *message.get("trace", {}).get("steps", [])):
            step.pop("events")
    assert compacted == untouched


def test_saving_stores_compacted_messages(tmp_path):
    owner = ConversationLifecycle(path=tmp_path / "conversations.json")
    owner.save("c1", {"title": "t", "messages": _messages()})
    assert (tmp_path / "conversations" / "c1.json").stat().st_size < 8000


def test_startup_shrinks_existing_chats_once(tmp_path):
    owner = ConversationLifecycle(path=tmp_path / "conversations.json")
    owner.save("c1", {"title": "t", "messages": [{"id": "x", "role": "user", "text": "x"}]})
    target = tmp_path / "conversations" / "c1.json"
    target.write_text(json.dumps({"id": "c1", "messages": _messages()}), encoding="utf-8")
    fresh = ConversationLifecycle(path=tmp_path / "conversations.json")
    with_index_touched = owner.path.read_text(encoding="utf-8") + "\n"
    owner.path.write_text(with_index_touched, encoding="utf-8")
    fresh.prepare_storage()
    assert target.stat().st_size < 8000
    assert fresh.get("c1")["messages"] == compact_messages(_messages())
    stamp = target.stat().st_mtime_ns
    fresh.prepare_storage()
    assert target.stat().st_mtime_ns == stamp


def test_saving_one_chat_leaves_the_others_alone(tmp_path):
    owner = ConversationLifecycle(path=tmp_path / "conversations.json")
    for cid in ("a", "b"):
        owner.save(cid, {"title": cid, "messages": [{"id": cid, "role": "user", "text": cid}]})
    other = owner.get("b")
    stamp = (tmp_path / "conversations" / "b.json").stat().st_mtime_ns
    result = owner.save("a", {"title": "a", "messages": [{"id": "a", "role": "user", "text": "new"}]})
    result["previous_conversation"]["messages"][0]["text"] = "caller mutation"
    result["conversation"]["messages"][0]["text"] = "caller mutation"
    assert owner.get("a")["messages"][0]["text"] == "new"
    assert owner.get("b") == other
    assert (tmp_path / "conversations" / "b.json").stat().st_mtime_ns == stamp
