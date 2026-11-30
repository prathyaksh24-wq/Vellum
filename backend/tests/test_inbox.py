from __future__ import annotations

import pytest

from agent.automations.store import AutomationStore
from agent.inbox import InboxError, InboxStore


class FakeHarness:
    def __init__(self):
        self.pending = {}
        self.answers = []

    def approvals(self):
        return list(self.pending.values())

    def resolve(self, approval_id, approved):
        if approval_id not in self.pending:
            raise ValueError("That approval is no longer pending.")
        self.answers.append((approval_id, approved))
        return self.pending.pop(approval_id)


@pytest.fixture()
def setup(tmp_path):
    harness = FakeHarness()
    automations = AutomationStore(tmp_path / "data")
    task = automations.create(name="Morning brief", instructions="Send my brief",
                              schedule={"kind": "interval", "seconds": 900}, destination={"kind": "notification"})
    inbox = InboxStore(tmp_path / "data" / "inbox.json", approvals=harness.approvals, resolve=harness.resolve,
                       notifications=automations, bot_names=lambda: {"wren": "Wren"})
    return harness, automations, task, inbox


def _deliver(automations, task, delivery, message, **kw):
    assert automations.deliver_notification(task["id"], delivery, message, **kw)


def test_approval_waits_on_the_person_and_is_answered_here(setup):
    harness, _, _, inbox = setup
    harness.pending["a1"] = {"id": "a1", "title": "Let Wren act", "status": "pending", "created_at": 100.0,
                             "details": {"bot_id": "wren", "action": "click", "description": "Wren wants to click."}}
    view = inbox.view()
    [row] = view["rows"]
    assert row["kind"] == "ask" and row["tab"] == "needs-you" and row["from"] == {"name": "Wren", "botId": "wren"}
    assert row["text"] == "Wren wants to click." and row["unread"] and view["count"] == 1
    # Read is not answered: it still waits and still counts.
    assert inbox.mark_read("a1")["rows"][0]["unread"] is False
    assert inbox.count() == 1
    with pytest.raises(InboxError) as err:
        inbox.mark_done("a1")
    assert err.value.code == "ANSWER_REQUIRED"
    assert inbox.answer("a1", True)["rows"] == []
    assert harness.answers == [("a1", True)]


def test_answering_a_settled_approval_says_so(setup):
    _, _, _, inbox = setup
    with pytest.raises(InboxError) as err:
        inbox.answer("gone", False)
    assert err.value.code == "NOT_FOUND"


def test_reports_are_activity_and_failures_need_a_look(setup):
    _, automations, task, inbox = setup
    _deliver(automations, task, "r1", "Here is your brief.", created_at="2026-11-30T08:00:00+00:00")
    _deliver(automations, task, "r2", "The task failed: offline", failed=True, created_at="2026-11-30T09:00:00+00:00")
    rows = {row["id"]: row for row in inbox.view()["rows"]}
    assert rows["r1"]["kind"] == "result" and rows["r1"]["tab"] == "info"
    assert rows["r2"]["kind"] == "notice" and rows["r2"]["tab"] == "info"
    # Only the failure counts: a report is Activity.
    assert inbox.count() == 1
    # A report once read is done; a failure stays until marked done.
    inbox.mark_all_read()
    rows = {row["id"]: row for row in inbox.view()["rows"]}
    assert rows["r1"]["tab"] == "done" and rows["r2"]["tab"] == "info" and not rows["r2"]["unread"]
    assert inbox.count() == 0
    inbox.mark_done("r2")
    assert {row["id"]: row["tab"] for row in inbox.view()["rows"]}["r2"] == "done"
    # Unread again brings it back.
    rows = {row["id"]: row for row in inbox.mark_read("r2", False)["rows"]}
    assert rows["r2"]["tab"] == "info" and rows["r2"]["unread"]
    assert inbox.view()["rows"][0]["id"] == "r2"
