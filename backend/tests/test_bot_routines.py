"""Bots-mode routines: schedules, the store and the scheduler (catch-up, skips, retry, quiet, limits)."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone

import pytest

from agent.bots.routines.schedule import ScheduleError, clean_schedule, next_after, passed_since
from agent.bots.routines.scheduler import RoutineScheduler
from agent.bots.routines.store import RoutineError, RoutineStore

MIN = 60_000
HOUR = 60 * MIN


def ms(dt: datetime) -> int:
    return int(dt.astimezone().timestamp() * 1000)


def local(y, mo, d, h=0, mi=0) -> int:
    return ms(datetime(y, mo, d, h, mi))


# ---------- schedules ----------

def test_daily_runs_on_its_days_at_its_time():
    # 2030-01-07 is a Monday; weekdays only.
    s = clean_schedule({"type": "daily", "time": "09:30", "weekdays": [1, 2, 3, 4, 5]})
    assert next_after(s, local(2030, 1, 7, 8)) == local(2030, 1, 7, 9, 30)
    assert next_after(s, local(2030, 1, 7, 9, 30)) == local(2030, 1, 8, 9, 30)
    assert next_after(s, local(2030, 1, 11, 10)) == local(2030, 1, 14, 9, 30)  # Friday after → Monday


def test_interval_keeps_to_its_anchor_window_and_end():
    s = clean_schedule({"type": "interval", "everyMinutes": 30, "anchorAt": local(2030, 1, 7, 9, 10),
                        "window": {"start": "09:00", "end": "11:00"}, "endsAt": local(2030, 1, 8, 23, 59)})
    assert next_after(s, local(2030, 1, 7, 8)) == local(2030, 1, 7, 9, 10)
    assert next_after(s, local(2030, 1, 7, 9, 10)) == local(2030, 1, 7, 9, 40)
    assert next_after(s, local(2030, 1, 7, 10, 41)) == local(2030, 1, 8, 9, 10)
    assert next_after(s, local(2030, 1, 8, 10, 41)) is None


def test_cron_monthly_last_day_and_zone():
    s = clean_schedule({"type": "cron", "choice": "monthly", "day": "L", "time": "09:00", "timeZone": "UTC"})
    nxt = next_after(s, ms(datetime(2030, 2, 1).astimezone()))
    assert datetime.fromtimestamp(nxt / 1000, timezone.utc).replace(tzinfo=None) == datetime(2030, 2, 28, 9, 0)
    custom = clean_schedule({"type": "cron", "choice": "cron", "expression": "0 9 * * MON#2", "timeZone": "Asia/Kolkata"})
    assert next_after(custom, local(2030, 1, 1)) is not None


@pytest.mark.parametrize("bad", [
    {"type": "interval", "everyMinutes": 2, "anchorAt": 0},
    {"type": "cron", "choice": "cron", "expression": "*/2 * * * *"},
    {"type": "cron", "choice": "cron", "expression": "0 9 * *"},
    {"type": "cron", "choice": "cron", "expression": "0 9 * * *", "timeZone": "Mars/Base"},
    {"type": "daily", "time": "25:00", "weekdays": [1]},
    {"type": "weekly"},
])
def test_bad_schedules_are_refused(bad):
    with pytest.raises(ScheduleError):
        clean_schedule(bad)


def test_passed_since_counts_missed_occurrences():
    s = clean_schedule({"type": "interval", "everyMinutes": 60, "anchorAt": local(2030, 1, 7, 0)})
    latest, count = passed_since(s, local(2030, 1, 7, 1), local(2030, 1, 7, 5, 30))
    assert (latest, count) == (local(2030, 1, 7, 5), 5)


# ---------- store ----------

class Clock:
    def __init__(self, at: int):
        self.at = at

    def __call__(self) -> int:
        return self.at


def make_store(tmp_path, clock):
    return RoutineStore(tmp_path / "routines.json", clock=clock)


def daily(time="09:00"):
    return {"type": "daily", "time": time, "weekdays": [0, 1, 2, 3, 4, 5, 6]}


def test_store_create_update_pause_and_delete(tmp_path):
    clock = Clock(local(2030, 1, 7, 8))
    store = make_store(tmp_path, clock)
    r = store.create({"botId": "wren", "name": "  Morning   brief ", "description": "Summarise my day", "schedule": daily()})
    assert r["name"] == "Morning brief" and r["nextRunAt"] == local(2030, 1, 7, 9)
    paused = store.update(r["id"], {"enabled": False})
    assert paused["nextRunAt"] is None
    assert store.update(r["id"], {"enabled": True})["nextRunAt"] == local(2030, 1, 7, 9)
    with pytest.raises(RoutineError):
        store.update(r["id"], {"botId": "otto"})
    with pytest.raises(RoutineError):
        store.create({"botId": "wren", "name": "x", "schedule": {"type": "interval", "everyMinutes": 1, "anchorAt": 0}})
    assert store.delete(r["id"]) and store.view()["routines"] == []


def test_a_passed_one_time_routine_cant_be_turned_back_on(tmp_path):
    clock = Clock(local(2030, 1, 7, 8))
    store = make_store(tmp_path, clock)
    r = store.create({"botId": "wren", "name": "Once", "schedule": {"type": "once", "at": local(2030, 1, 7, 9)}})
    store.update(r["id"], {"enabled": False})
    clock.at = local(2030, 1, 7, 10)
    with pytest.raises(RoutineError) as err:
        store.update(r["id"], {"enabled": True})
    assert err.value.code == "PASSED"


def test_unreadable_file_is_kept_and_never_overwritten(tmp_path):
    path = tmp_path / "routines.json"
    path.write_text("{not json", encoding="utf-8")
    store = RoutineStore(path)
    with pytest.raises(RoutineError) as err:
        store.create({"botId": "wren", "name": "x", "schedule": daily()})
    assert err.value.code == "UNREADABLE"
    assert path.read_text(encoding="utf-8") == "{not json"
    assert list(tmp_path.glob("routines.json.unreadable-*"))


def test_deleting_a_bot_deletes_its_routines(tmp_path):
    store = make_store(tmp_path, Clock(local(2030, 1, 7, 8)))
    store.create({"botId": "wren", "name": "a", "schedule": daily()})
    store.create({"botId": "otto", "name": "b", "schedule": daily()})
    assert store.delete_for_bot("wren") == 1
    assert [r["botId"] for r in store.routines()] == ["otto"]


# ---------- scheduler ----------

class Harness:
    def __init__(self, tmp_path, start: int, answers=None):
        self.clock = Clock(start)
        self.store = make_store(tmp_path, self.clock)
        self.bots = {"wren": {"id": "wren", "name": "Wren", "approval": "ask"}}
        self.answers = list(answers or [])
        self.prompts: list[tuple[str, str]] = []
        self.posted: list[str] = []

        async def run_turn(bot, routine, prompt, thread_id):
            self.prompts.append((prompt, thread_id))
            answer = self.answers.pop(0) if self.answers else "Done."
            if isinstance(answer, BaseException):
                raise answer
            if callable(answer):
                return await answer()
            return answer

        async def deliver(bot, routine, run, text):
            self.posted.append(text)
            return {"threadId": "chat-1", "messageId": run["id"]}

        self.scheduler = RoutineScheduler(self.store, bots=self.bots.get, run_turn=run_turn, deliver=deliver,
                                          clock=self.clock, retry_seconds=0)

    async def settle(self):
        for _ in range(50):
            await asyncio.sleep(0)
            if not self.scheduler._tasks:
                return
        await asyncio.gather(*self.scheduler._tasks.values(), return_exceptions=True)

    def runs(self):
        return self.store.runs()


def run(coro):
    return asyncio.run(coro)


def test_a_due_routine_runs_and_posts_its_report(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=["Here is your day."])
        r = h.store.create({"botId": "wren", "name": "Brief", "description": "Summarise my day", "schedule": daily()})
        h.clock.at = local(2030, 1, 7, 9, 0)
        h.scheduler.tick()
        await h.settle()
        [row] = h.runs()
        assert row["status"] == "completed" and row["report"]["state"] == "posted"
        assert h.posted == ["Here is your day."]
        assert "Summarise my day" in h.prompts[0][0] and "Check" not in h.prompts[0][0]
        assert "Don't send" in h.prompts[0][0]  # the bot asks first, so the run doesn't act on its own
        assert h.store.get(r["id"])["nextRunAt"] == local(2030, 1, 8, 9)
    run(go())


def test_a_quiet_run_posts_nothing(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=["QUIET"])
        h.store.create({"botId": "wren", "name": "Watch", "schedule": daily()})
        h.clock.at = local(2030, 1, 7, 9)
        h.scheduler.tick()
        await h.settle()
        assert h.runs()[0]["report"] == {"state": "quiet"} and h.posted == []
    run(go())


def test_catch_up_runs_the_newest_and_counts_the_rest(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 0, 30))
        h.store.create({"botId": "wren", "name": "Hourly", "schedule": {"type": "interval", "everyMinutes": 60, "anchorAt": local(2030, 1, 7, 0)}})
        h.clock.at = local(2030, 1, 7, 5, 30)  # asleep from 01:00 to 05:30
        h.scheduler.tick()
        await h.settle()
        missed = [r for r in h.runs() if r["status"] == "missed"]
        done = [r for r in h.runs() if r["status"] == "completed"]
        assert len(missed) == 1 and missed[0]["skipped"]["count"] == 4 and missed[0]["seenAt"]
        assert len(done) == 1 and done[0]["scheduledFor"] == local(2030, 1, 7, 5)
        assert "late" in h.prompts[0][0]
    run(go())


def test_more_than_twelve_hours_late_runs_nothing(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8))
        h.store.create({"botId": "wren", "name": "Brief", "schedule": daily()})
        h.clock.at = local(2030, 1, 8, 8)  # 23 hours after 09:00
        h.scheduler.tick()
        await h.settle()
        [row] = h.runs()
        assert row["status"] == "missed" and row["skipped"]["told"] and not row.get("seenAt")
        assert h.prompts == []
    run(go())


def test_occurrences_while_still_running_share_one_skip_row(tmp_path):
    async def go():
        gate = asyncio.Event()

        async def slow():
            await gate.wait()
            return "Finished."

        h = Harness(tmp_path, local(2030, 1, 7, 0, 1), answers=[slow])
        h.store.create({"botId": "wren", "name": "Every 5", "schedule": {"type": "interval", "everyMinutes": 5, "anchorAt": local(2030, 1, 7, 0, 5)}})
        for minute in (5, 10, 15):
            h.clock.at = local(2030, 1, 7, 0, minute)
            h.scheduler.tick()
            await asyncio.sleep(0)
        skips = [r for r in h.runs() if r["status"] == "missed"]
        assert len(skips) == 1 and skips[0]["skipped"]["count"] == 2
        gate.set()
        await h.settle()
    run(go())


def test_one_automatic_retry_then_failure(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=[RuntimeError("provider hiccup"), "Recovered."])
        h.store.create({"botId": "wren", "name": "Brief", "schedule": daily()})
        h.clock.at = local(2030, 1, 7, 9)
        h.scheduler.tick()
        await h.settle()
        [row] = h.runs()
        assert row["status"] == "completed" and row["retried"] == "failed"

        h2 = Harness(tmp_path / "b", local(2030, 1, 7, 8), answers=[RuntimeError("boom"), RuntimeError("boom again")])
        r = h2.store.create({"botId": "wren", "name": "Brief", "schedule": daily()})
        h2.clock.at = local(2030, 1, 7, 9)
        h2.scheduler.tick()
        await h2.settle()
        [row] = h2.runs()
        assert row["status"] == "failed" and row["error"].startswith("Failed after one automatic retry: boom again")
        assert h2.store.get(r["id"])["enabled"] is True and h2.store.get(r["id"])["failureStreak"] == 1
    run(go())


def test_signed_out_is_not_retried(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=[RuntimeError("Claude Code is signed out.")])
        h.store.create({"botId": "wren", "name": "Brief", "schedule": daily()})
        h.clock.at = local(2030, 1, 7, 9)
        h.scheduler.tick()
        await h.settle()
        [row] = h.runs()
        assert row["status"] == "failed" and not row.get("retried") and len(h.prompts) == 1
    run(go())


def test_a_run_stops_at_its_limit(tmp_path, monkeypatch):
    async def go():
        async def forever():
            await asyncio.sleep(3600)

        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=[forever])
        h.store.create({"botId": "wren", "name": "Long", "schedule": daily(), "timeoutMinutes": 5})
        real_wait_for = asyncio.wait_for
        monkeypatch.setattr(asyncio, "wait_for", lambda aw, timeout: real_wait_for(aw, 0.01))
        h.clock.at = local(2030, 1, 7, 9)
        h.scheduler.tick()
        await h.settle()
        [row] = h.runs()
        assert row["status"] == "failed" and "5-minute limit" in row["error"]
    run(go())


def test_paused_bot_skips_and_run_now_and_restart_recovery(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8))
        r = h.store.create({"botId": "wren", "name": "Brief", "schedule": daily()})
        h.bots["wren"]["paused"] = True
        h.clock.at = local(2030, 1, 7, 9)
        h.scheduler.tick()
        await h.settle()
        assert h.runs()[0]["status"] == "missed" and "paused" in h.runs()[0]["error"]

        h.bots["wren"]["paused"] = False
        manual = h.scheduler.run_now(r["id"])
        await h.settle()
        assert h.store.get_run(manual["id"])["status"] == "completed" and h.store.get_run(manual["id"])["manual"]

        # A run cut off by a stop starts once more at the next start.
        h.store.patch_run(manual["id"], {"status": "running"})
        h.scheduler._recover()
        assert h.store.get_run(manual["id"])["status"] == "queued" and h.store.get_run(manual["id"])["retried"] == "restarted"
    run(go())


def test_one_run_per_bot_at_a_time(tmp_path):
    async def go():
        gate = asyncio.Event()
        order: list[str] = []

        async def first():
            order.append("first-start")
            await gate.wait()
            order.append("first-end")
            return "1"

        async def second():
            order.append("second-start")
            return "2"

        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=[first, second])
        a = h.store.create({"botId": "wren", "name": "A", "schedule": daily()})
        b = h.store.create({"botId": "wren", "name": "B", "schedule": daily()})
        h.scheduler.run_now(a["id"])
        h.scheduler.run_now(b["id"])
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert order == ["first-start"]
        gate.set()
        await h.settle()
        await h.settle()
        assert order == ["first-start", "first-end", "second-start"]
    run(go())


def test_view_counts_the_weeks_runs(tmp_path):
    async def go():
        h = Harness(tmp_path, local(2030, 1, 7, 8), answers=["ok", RuntimeError("x"), RuntimeError("y")])
        r = h.store.create({"botId": "wren", "name": "Brief", "schedule": daily()})
        h.scheduler.run_now(r["id"])
        await h.settle()
        h.scheduler.run_now(r["id"])
        await h.settle()
        view = h.store.view(bot_id="wren")
        assert view["routines"][0]["weekRuns"] == {"ok": 1, "total": 2}
        assert len(view["runs"]) == 2
    run(go())


# ---------- HTTP routes and App Actions ----------

@pytest.fixture
def wired(tmp_path, monkeypatch):
    """A bot store, a routine store and a scheduler whose bot turns answer at once."""
    from agent.bots import store as bots_module
    from agent.bots.routines import runtime as runtime_module
    from agent.bots.routines import store as routines_module
    bots = bots_module.BotStore(tmp_path / "bots.json")
    routines = RoutineStore(tmp_path / "routines.json")
    monkeypatch.setattr(bots_module, "_instance", bots)
    monkeypatch.setattr(routines_module, "_instance", routines)
    from agent.bots import org as org_package
    from agent.bots.org import store as org_module
    org = org_module.OrgStore(tmp_path / "bots" / "org.json")  # deleting a bot also takes it out of departments
    monkeypatch.setattr(org_module, "_instance", org)
    monkeypatch.setattr(org_package, "org_store", lambda: org)
    posted: list[str] = []

    async def run_turn(bot, routine, prompt, thread_id):
        return f"{bot['name']} did {routine['name']}"

    async def deliver(bot, routine, run, text):
        posted.append(text)
        return {"threadId": "chat", "messageId": run["id"]}

    scheduler = RoutineScheduler(routines, bots=lambda bot_id: bots.get(bot_id), run_turn=run_turn, deliver=deliver, retry_seconds=0)
    monkeypatch.setattr(runtime_module, "_scheduler", scheduler)
    return bots, routines, scheduler, posted


def test_routines_api(wired):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from agent import api
    bots, routines, scheduler, posted = wired
    bot = bots.create(name="Wren")
    app = FastAPI()
    app.include_router(api.router)
    client = TestClient(app, base_url="http://127.0.0.1:8000", client=("127.0.0.1", 50000))

    assert client.post("/api/bots/routines", json={"botId": "nobody", "name": "x", "schedule": daily()}).status_code == 404
    bad = client.post("/api/bots/routines", json={"botId": bot["id"], "name": "x", "schedule": {"type": "interval", "everyMinutes": 1, "anchorAt": 0}})
    assert bad.status_code == 400 and bad.json()["detail"]["code"] == "BAD_SCHEDULE"
    made = client.post("/api/bots/routines", json={"botId": bot["id"], "name": "Brief", "description": "Plan my day", "schedule": daily()})
    assert made.status_code == 201
    routine = made.json()["routine"]
    assert client.patch(f"/api/bots/routines/{routine['id']}", json={"enabled": False}).json()["routine"]["nextRunAt"] is None
    assert client.post("/api/bots/routines/set-all", json={"enabled": True}).json() == {"count": 1}
    started = client.post(f"/api/bots/routines/{routine['id']}/run")
    assert started.status_code == 201 and started.json()["run"]["manual"] is True
    listing = client.get("/api/bots/routines", params={"bot_id": bot["id"]}).json()
    assert [r["id"] for r in listing["routines"]] == [routine["id"]] and listing["runs"]
    assert client.get("/api/bots/routines/wake").json()["hold"] in (True, False)
    run_id = listing["runs"][0]["id"]
    assert client.post(f"/api/bots/routine-runs/{run_id}/seen").status_code in (200, 404)
    assert client.post("/api/bots/routine-runs/seen-all").status_code == 200
    # Deleting the bot deletes its routines.
    client.delete(f"/api/bots/{bot['id']}")
    assert routines.routines() == []


def test_routine_app_actions(wired):
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime
    bots, routines, scheduler, posted = wired
    bots.create(name="Wren")
    runtime = AppActionRuntime()
    context = AppActionContext(source="nlp", invocation_conversation_id="chat-1")
    act = (lambda action_id, **arguments: runtime.dispatch(AppActionRequest(action_id=action_id, arguments=arguments), context))

    made = act("bots.routines.create", bot_id="Wren", name="Standup notes", instructions="Collect yesterday's notes",
               schedule={"type": "daily", "time": "09:00", "weekdays": ["mon", "tue", "wed", "thu", "fri"]})
    assert made.status == "applied", made
    assert routines.routines()[0]["schedule"]["weekdays"] == [1, 2, 3, 4, 5]
    once = act("bots.routines.create", bot_id="Wren", name="Remind", instructions="Ping me",
               schedule={"type": "once", "at": "2031-01-02T10:00"})
    assert once.status == "applied" and routines.get(once.result["routine"]["id"])["schedule"]["at"] > 0
    cron = act("bots.routines.create", bot_id="Wren", name="Monthly", instructions="Report", schedule={"type": "cron", "expression": "0 9 1 * *"})
    assert cron.status == "applied" and routines.get(cron.result["routine"]["id"])["schedule"]["timeZone"]
    listed = act("bots.routines.list", bot_id="Wren")
    assert len(listed.result["routines"]) == 3
    assert act("bots.routines.update", routine_id="Standup notes", enabled=False).message.startswith("Paused")
    assert act("bots.routines.update", routine_id="Nope", enabled=False).status == "unavailable"
    assert act("bots.routines.delete", routine_id="Remind").status == "applied"
    assert len(routines.routines()) == 2


def test_an_autosave_that_missed_a_report_keeps_it(tmp_path):
    from agent.conversations.lifecycle import ConversationLifecycle
    lifecycle = ConversationLifecycle(path=tmp_path / "conversations.json")
    lifecycle.save("c1", {"title": "Wren", "agent_id": "wren", "messages": [{"id": "u1", "role": "user", "text": "hi"},
                                                                          {"id": "a1", "role": "assistant", "text": "hello"}]})
    # The server posts a report; a window that hasn't seen it saves a new message of its own.
    current = next(c for c in lifecycle.list_view() if c["id"] == "c1")
    report = {"id": "run_1", "role": "assistant", "text": "Report", "routine": {"id": "rt", "name": "Brief", "runId": "run_1"}}
    lifecycle.save("c1", {**current, "messages": [*current["messages"], report]})
    lifecycle.save("c1", {"title": "Wren", "agent_id": "wren", "messages": [{"id": "u1", "role": "user", "text": "hi"},
                                                                          {"id": "a1", "role": "assistant", "text": "hello"},
                                                                          {"id": "u2", "role": "user", "text": "more"}]})
    ids = [m["id"] for m in next(c for c in lifecycle.list_view() if c["id"] == "c1")["messages"]]
    assert ids == ["u1", "a1", "run_1", "u2"]
    # The same stale window saves again (the bot's reply): the report stays where it was.
    lifecycle.save("c1", {"title": "Wren", "agent_id": "wren", "messages": [{"id": "u1", "role": "user", "text": "hi"},
                                                                          {"id": "a1", "role": "assistant", "text": "hello"},
                                                                          {"id": "u2", "role": "user", "text": "more"},
                                                                          {"id": "a2", "role": "assistant", "text": "sure"}]})
    ids = [m["id"] for m in next(c for c in lifecycle.list_view() if c["id"] == "c1")["messages"]]
    assert ids == ["u1", "a1", "run_1", "u2", "a2"]


def test_a_routine_prompt_asks_for_the_result_only():
    from agent.bots.routines.scheduler import RoutineScheduler
    scheduler = RoutineScheduler.__new__(RoutineScheduler)
    scheduler._clock = lambda: 0
    scheduler.store = None
    routine = {"id": "rt", "name": "Brief", "description": "Write a haiku.", "continuity": False}
    run = {"triggerSource": "manual", "scheduledFor": 0}
    prompt = scheduler._prompt({"id": "wren", "approval": "ask"}, routine, run)
    assert "suggested next steps" not in prompt.lower()
    assert "no offers, suggestions or next steps" in prompt
    assert "go-ahead" in prompt
    assert "go-ahead" not in scheduler._prompt({"id": "wren", "approval": "full"}, routine, run)


def test_the_title_is_part_of_the_task_and_run_now_always_reports():
    from agent.bots.routines.scheduler import RoutineScheduler
    scheduler = RoutineScheduler.__new__(RoutineScheduler)
    scheduler._clock = lambda: 0
    scheduler.store = None
    routine = {"id": "rt", "name": "atomic book summary", "description": "efefkkdf", "continuity": False}
    manual = scheduler._prompt({"id": "wren"}, routine, {"triggerSource": "manual", "manual": True, "scheduledFor": 0})
    assert manual.endswith("atomic book summary\n\nefefkkdf") and "QUIET" not in manual
    scheduled = scheduler._prompt({"id": "wren"}, {**routine, "description": ""}, {"triggerSource": "schedule", "scheduledFor": 0})
    assert scheduled.endswith("atomic book summary") and "QUIET" in scheduled
