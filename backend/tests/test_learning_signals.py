"""Phase 1 of sponge learning: every sign that Vellum got something wrong (or right) is saved."""
from datetime import datetime, timezone

from agent.conversations.lifecycle import ConversationLifecycle
from agent.memory import signals


def chat(tmp_path):
    service = ConversationLifecycle(path=tmp_path / "conversations.json",
                                    clock=lambda: datetime(2026, 12, 11, 9, 0, tzinfo=timezone.utc))
    service.save("chat", {"thread_id": "thread-1", "messages": [
        {"id": "ask", "role": "user", "text": "Weather in Delhi?"},
        {"id": "answer", "role": "assistant", "text": "It is 31 C."},
    ]})
    return service


def test_a_new_rating_replaces_the_old_one_and_can_be_taken_back():
    signals.record("thumbs_up", thread_id="t", message_id="m")
    signals.record("thumbs_down", thread_id="t", message_id="m", note="  wrong   city ")
    rows = signals.for_thread("t")
    assert [(r["kind"], r["note"]) for r in rows] == [("thumbs_down", "wrong city")]
    assert signals.clear_vote("t", "m") == 1
    assert signals.for_thread("t") == []


def test_unread_signals_are_marked_read_once_a_lesson_pass_reads_them():
    first = signals.record("regenerated", thread_id="t", detail={"answer": "x" * 9000})
    signals.record("steered", thread_id="t")
    unread = signals.unread()
    assert [r["kind"] for r in unread] == ["regenerated", "steered"]
    assert len(unread[0]["detail"]["answer"]) == signals.DETAIL_CHARS
    signals.mark_read([first])
    assert [r["kind"] for r in signals.unread()] == ["steered"]
    assert signals.counts() == {"regenerated": 1, "steered": 1}


def test_unknown_kinds_are_refused_but_quiet_callers_never_break():
    try:
        signals.record("liked")
    except ValueError:
        pass
    else:
        raise AssertionError("an unknown kind was saved")
    assert signals.record_quietly("liked") == 0


def test_rating_is_kept_on_the_answer(tmp_path):
    service = chat(tmp_path)
    service.set_message_feedback("chat", "answer", "down", "It's raining, not sunny")
    answer = service.get("chat")["messages"][1]
    assert answer["feedback"] == {"vote": "down", "reason": "It's raining, not sunny", "at": "2026-12-11T09:00:00+00:00"}
    service.set_message_feedback("chat", "answer", "none")
    assert "feedback" not in service.get("chat")["messages"][1]


def test_only_answers_can_be_rated(tmp_path):
    service = chat(tmp_path)
    for message_id, vote in (("ask", "up"), ("answer", "maybe")):
        try:
            service.set_message_feedback("chat", message_id, vote)
        except Exception as exc:  # noqa: BLE001
            assert "answer" in str(exc).lower() or "rate" in str(exc).lower()
        else:
            raise AssertionError(f"{message_id}/{vote} was accepted")


def test_editing_a_request_records_before_and_after(tmp_path):
    service = chat(tmp_path)
    service.edit_user_message("chat", "ask", "Weather in Mumbai?")
    service.edit_user_message("chat", "ask", "Weather in Mumbai?")  # unchanged: no second signal
    rows = signals.for_thread("thread-1")
    assert [(r["kind"], r["message_id"], r["detail"]) for r in rows] == [
        ("edited", "ask", {"before": "Weather in Delhi?", "after": "Weather in Mumbai?"})]


def test_rate_action_saves_the_rating_and_the_signal(tmp_path, monkeypatch):
    from agent.app_actions.runtime import AppActionRuntime

    service = chat(tmp_path)
    runtime = AppActionRuntime.__new__(AppActionRuntime)
    monkeypatch.setattr(runtime, "_conversation_service", lambda: service, raising=False)
    payload = {"arguments": {"conversation_id": "chat", "message_id": "answer", "vote": "down", "reason": "Wrong city"},
               "context": {"source": "ui"}}
    result = runtime._rate_conversation_message(payload)
    assert result["message"] == "Marked as not right. Vellum will learn from it."
    [row] = signals.for_thread("thread-1")
    assert (row["kind"], row["note"]) == ("thumbs_down", "Wrong city")
    assert row["detail"] == {"request": "Weather in Delhi?", "answer": "It is 31 C."}
    runtime._rate_conversation_message({**payload, "arguments": {**payload["arguments"], "vote": "none"}})
    assert signals.for_thread("thread-1") == []


def test_hand_offs_give_ups_and_failed_skills_are_signals(tmp_path, monkeypatch):
    from agent import handoffs

    monkeypatch.setattr(handoffs, "DB_PATH", tmp_path / "handoffs.db")
    handoff_id, _ = handoffs.begin("thread-2", "turn-1", model="openrouter/x:free", reason="needs a browser",
                                   shared=[], kept=[])
    handoffs.give_up(handoff_id)
    from contextlib import closing
    with closing(handoffs._connect()) as db:
        db.execute("INSERT INTO learned_skills(name, title, taught_by, handoff_id, thread_id, created_at) VALUES(?,?,?,?,?,?)",
                   ("some-skill", "Some skill", "x", handoff_id, "thread-2", "2026-12-11T00:00:00+00:00"))
        db.commit()
    use_id = handoffs.record_use("some-skill", "thread-2")
    monkeypatch.setattr(handoffs, "_retire_if_failing", lambda skill: None)
    monkeypatch.setattr(handoffs, "learned_skill", lambda name: {"name": name})
    handoffs.feedback(use_id, worked=False)
    handoffs.feedback(use_id, worked=True)  # "Worked" is not a failure
    kinds = [(r["kind"], r["detail"]) for r in signals.for_thread("thread-2")]
    assert kinds == [("handed_off", {"model": "openrouter/x:free", "reason": "needs a browser"}),
                     ("gave_up", {"model": "openrouter/x:free", "reason": "needs a browser"}),
                     ("skill_failed", {"skill": "some-skill"})]
