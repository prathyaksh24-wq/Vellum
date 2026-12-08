"""Old chats can be archived or deleted in one request; deleting asks first."""

from datetime import datetime, timedelta, timezone
import json

import pytest

from agent.app_actions.models import AppActionContext, AppActionRequest
from agent.app_actions.runtime import AppActionRuntime
from agent.conversations.lifecycle import ConversationLifecycle
from agent.tools import vellum_chats as module
from agent.tools.app_actions import app_action_session

NOW = datetime.now(timezone.utc)


@pytest.fixture
def library(tmp_path, monkeypatch):
    clock = {"now": NOW}
    removed = []
    lifecycle = ConversationLifecycle(path=tmp_path / "conversations.json", clock=lambda: clock["now"],
                                      delete_session=removed.append)
    for identity, days, extra in (("old-1", 90, {}), ("old-2", 70, {}), ("old-pinned", 90, {"pinned": True}),
                                  ("old-archived", 90, {"archived": True}), ("recent", 3, {}), ("current", 90, {})):
        clock["now"] = NOW - timedelta(days=days)
        lifecycle.save(identity, {"title": identity, "messages": [{"id": "m", "role": "user", "text": "hi"}], **extra})
    clock["now"] = NOW
    lifecycle.removed_sessions = removed
    monkeypatch.setattr(module, "_lifecycle", lambda: lifecycle)
    return lifecycle


def _ids(lifecycle):
    return {row["id"] for row in lifecycle.list_view()}


def _call(runtime, **arguments):
    with app_action_session(AppActionContext(source="nlp"), "current", runtime=runtime) as session:
        return json.loads(module.vellum_chats.invoke(arguments)), session


def test_delete_older_chats_asks_then_deletes_exactly_those(library):
    runtime = AppActionRuntime(conversation_lifecycle=library)
    result, session = _call(runtime, action="delete", older_than_days=60)
    assert result["status"] == "confirmation_required" and result["chats"] == 2 and result["kept_pinned"] == 1
    assert len(_ids(library)) == 6, "nothing is deleted before the user confirms"
    receipt, request = session.emitted[-1]["receipt"], AppActionRequest(**session.emitted[-1]["request"])
    assert {chat["title"] for chat in receipt["result"]["chat_review"]["chats"]} == {"old-1", "old-2"}

    done = runtime.confirm(receipt["confirmation"]["token"], request, AppActionContext(source="ui"))
    assert done.status == "applied", done.message
    assert done.result["deleted_conversation_ids"] == ["old-1", "old-2"] and done.message == "Deleted 2 chats."
    assert _ids(library) == {"old-pinned", "old-archived", "recent", "current"}
    assert sorted(library.removed_sessions) == ["old-1", "old-2"]


def test_a_chat_used_while_the_dialog_was_open_is_kept(library):
    runtime = AppActionRuntime(conversation_lifecycle=library)
    _, session = _call(runtime, action="delete", older_than_days=60)
    receipt, request = session.emitted[-1]["receipt"], AppActionRequest(**session.emitted[-1]["request"])
    library.patch("old-1", {"title": "in use again"})
    done = runtime.confirm(receipt["confirmation"]["token"], request, AppActionContext(source="ui"))
    assert done.result["deleted_conversation_ids"] == ["old-2"] and "Kept 1" in done.message
    assert "old-1" in _ids(library)


def test_archive_happens_at_once_and_keeps_dates(library):
    runtime = AppActionRuntime(conversation_lifecycle=library)
    before = library.get("old-1")["updated_at"]
    result, _ = _call(runtime, action="archive", older_than_days=60)
    assert result["status"] == "applied" and result["chats"] == 2
    assert library.get("old-1")["archived"] and library.get("old-1")["updated_at"] == before
    assert not library.get("current")["archived"] and not library.get("old-pinned")["archived"]


def test_clean_up_needs_a_filter_and_list_can_filter_by_age(library):
    runtime = AppActionRuntime(conversation_lifecycle=library)
    result, session = _call(runtime, action="delete")
    assert result["ok"] is False and session.emitted == []
    listed, _ = _call(runtime, older_than_days=60, limit=1, offset=1)
    assert listed["matching_chats"] == 4 and len(listed["chats"]) == 1
    nothing, _ = _call(runtime, action="delete", older_than_days=400)
    assert nothing["status"] == "nothing_to_do"
