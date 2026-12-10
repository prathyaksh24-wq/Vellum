from __future__ import annotations

import pytest

from agent.bots.routines.store import RoutineStore, new_run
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
    clock = {"now": 1_800_000_000_000}
    routines = RoutineStore(tmp_path / "data" / "bots" / "routines.json", clock=lambda: clock["now"])
    task = routines.create({"botId": "wren", "name": "Morning brief", "description": "Send my brief",
                            "schedule": {"type": "daily", "time": "09:00", "weekdays": [0, 1, 2, 3, 4, 5, 6]}})
    inbox = InboxStore(tmp_path / "data" / "inbox.json", approvals=harness.approvals, resolve=harness.resolve,
                       routines=routines, bot_names=lambda: {"wren": "Wren"})
    return harness, routines, task, inbox


def _finish(routines, task, at, **fields):
    """A run of the routine that ended at `at` with these fields."""
    run = new_run(task, scheduled_for=at, trigger="schedule", now=at)

    def work(data):
        data["runs"].append({**run, "finishedAt": at, **fields})
        return [("routine.run", data["runs"][-1])]
    routines.transaction(work)
    return run["id"]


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
    _, routines, task, inbox = setup
    r1 = _finish(routines, task, 1_800_000_100_000, status="completed", output="Here is your brief.",
                 report={"state": "posted", "threadId": "bot-wren-1", "messageId": "m1"})
    r2 = _finish(routines, task, 1_800_000_200_000, status="failed", error="The task failed: offline")
    rows = {row["id"]: row for row in inbox.view()["rows"]}
    assert rows[r1]["kind"] == "result" and rows[r1]["tab"] == "info" and rows[r1]["from"] == {"name": "Wren", "botId": "wren"}
    assert rows[r1]["origin"]["threadId"] == "bot-wren-1" and rows[r1]["text"] == "Here is your brief."
    assert rows[r2]["kind"] == "notice" and rows[r2]["tab"] == "info" and rows[r2]["text"] == "The task failed: offline"
    # Only the failure counts: a report is Activity.
    assert inbox.count() == 1
    # A report once read is done, and read in Routines too; a failure stays until marked done.
    inbox.mark_all_read()
    rows = {row["id"]: row for row in inbox.view()["rows"]}
    assert rows[r1]["tab"] == "done" and rows[r2]["tab"] == "info" and not rows[r2]["unread"]
    assert routines.get_run(r1)["seenAt"]
    assert inbox.count() == 0
    inbox.mark_done(r2)
    assert {row["id"]: row["tab"] for row in inbox.view()["rows"]}[r2] == "done"
    # Unread again brings it back.
    rows = {row["id"]: row for row in inbox.mark_read(r2, False)["rows"]}
    assert rows[r2]["tab"] == "info" and rows[r2]["unread"]
    assert inbox.view()["rows"][0]["id"] == r2


def test_only_bots_are_in_the_inbox(setup):
    """Vellum's own approvals and a quiet, missed or stopped run have no line; a deleted bot's neither."""
    harness, routines, task, inbox = setup
    harness.pending["v1"] = {"id": "v1", "title": "Let Vellum act", "status": "pending", "created_at": 100.0, "details": {}}
    harness.pending["g1"] = {"id": "g1", "title": "Gone bot", "status": "pending", "created_at": 100.0, "details": {"bot_id": "gone"}}
    _finish(routines, task, 1_800_000_100_000, status="completed", output="Nothing new.", report={"state": "quiet"})
    _finish(routines, task, 1_800_000_200_000, status="missed")
    _finish(routines, task, 1_800_000_300_000, status="cancelled", error="Stopped by you.")
    assert inbox.view()["rows"] == []
