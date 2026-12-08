"""Scheduler wiring tests: registration, triggers, gates, and run recording.

No network, no LLM, no real scheduler — a FakeScheduler captures add_job /
remove_job calls and the store lives in a tmp dir (pattern of test_digest.py).
"""

import asyncio
from datetime import datetime, timedelta, timezone

from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.date import DateTrigger
from apscheduler.triggers.interval import IntervalTrigger

from agent.automations.scheduler import (
    JOB_PREFIX,
    MISFIRE_GRACE_SECONDS,
    AutomationScheduler,
    install_automation_jobs,
)
from agent.automations.store import AutomationStore


class FakeScheduler:
    def __init__(self) -> None:
        self.jobs: list[dict] = []
        self.removed: list[str] = []
        self.sweep: dict | None = None

    def add_job(self, func, trigger, **kwargs) -> None:
        from agent.automations.scheduler import SWEEP_JOB_ID

        job = {"func": func, "trigger": trigger, **kwargs}
        if kwargs.get("id") == SWEEP_JOB_ID:
            # The periodic missed-run sweep is kept apart from per-task jobs.
            self.sweep = job
            return
        self.jobs.append(job)

    def remove_job(self, job_id: str) -> None:
        self.removed.append(job_id)
        self.jobs = [job for job in self.jobs if job.get("id") != job_id]

    def get_jobs(self):
        return list(self.jobs)

    def get_job(self, job_id: str):
        return next((job for job in self.jobs if job.get("id") == job_id), None)

    @property
    def removed_schedules(self) -> list[str]:
        return [job_id for job_id in self.removed if job_id.startswith(JOB_PREFIX)]


def _create(store: AutomationStore, **overrides) -> dict:
    schedule = overrides.pop(
        "schedule",
        {"kind": "interval", "expression": "every 2h", "value": 2, "unit": "hours", "seconds": 7200},
    )
    state = overrides.pop("state", "active")
    record = store.create(
        name=overrides.pop("name", "Brief"),
        instructions="Summarize what changed.",
        schedule=schedule,
        destination={"kind": "new_chat"},
        permission=overrides.pop("permission", {"full_access": True}),
        **overrides,
    )
    if state != "active":
        store.update(record["id"], state=state)
        record = store.get(record["id"])
    return record


def test_install_all_registers_only_active_automations(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    _create(store, name="cron-one", schedule={"kind": "cron", "expression": "0 9 * * *"})
    _create(store, name="interval-one")
    _create(store, name="paused-one", state="paused")

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    registered = automation_scheduler.install_all()

    assert len(registered) == 2
    assert len(scheduler.jobs) == 2
    job = scheduler.jobs[0]
    assert job["id"].startswith(JOB_PREFIX)
    assert job["max_instances"] == 1
    assert job["coalesce"] is True
    assert job["misfire_grace_time"] == MISFIRE_GRACE_SECONDS


def test_triggers_match_schedule_kinds(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    cron = _create(store, name="cron", schedule={"kind": "cron", "expression": "0 9 * * *"})
    interval = _create(store, name="interval")
    iso_future = _create(
        store,
        name="iso",
        schedule={
            "kind": "iso",
            "expression": "2026-08-03T09:00:00Z",
            "run_at": (datetime.now(timezone.utc) + timedelta(hours=5)).isoformat(),
        },
    )

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    automation_scheduler.install_all()

    by_id = {job["id"]: job for job in scheduler.jobs}
    assert isinstance(by_id[f"{JOB_PREFIX}{cron['id']}"]["trigger"], CronTrigger)
    interval_trigger = by_id[f"{JOB_PREFIX}{interval['id']}"]["trigger"]
    assert isinstance(interval_trigger, IntervalTrigger)
    assert interval_trigger.interval.total_seconds() == 7200
    assert isinstance(by_id[f"{JOB_PREFIX}{iso_future['id']}"]["trigger"], DateTrigger)


def test_expired_one_shot_is_not_registered(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    _create(
        store,
        name="expired",
        schedule={
            "kind": "iso",
            "expression": "2020-01-01T09:00:00Z",
            "run_at": "2020-01-01T09:00:00+00:00",
        },
    )

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    registered = automation_scheduler.install_all()

    assert registered == []
    assert scheduler.jobs == []


def test_relative_one_shot_gets_future_date_trigger(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    relative = _create(
        store,
        name="relative",
        schedule={"kind": "relative", "expression": "30m", "value": 30, "unit": "minutes", "seconds": 1800},
    )

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    automation_scheduler.install_all()

    trigger = scheduler.jobs[0]["trigger"]
    assert isinstance(trigger, DateTrigger)
    assert trigger.run_date > datetime.now(timezone.utc)
    assert scheduler.jobs[0]["id"] == f"{JOB_PREFIX}{relative['id']}"


def test_local_weekdays_schedule_keeps_its_clock_time_and_skips_weekend(tmp_path) -> None:
    from agent.automations.schedules import parse_schedule

    store = AutomationStore(tmp_path)
    task = _create(store, schedule=parse_schedule("0 9 * * 1-5 @ Asia/Kolkata until 2026-11-16").to_dict())
    scheduler = FakeScheduler()
    assert AutomationScheduler(store, scheduler=scheduler).install(task)
    trigger = scheduler.jobs[0]["trigger"]
    friday = datetime(2026, 11, 13, 5, tzinfo=timezone.utc)
    monday = datetime(2026, 11, 16, 3, 30, tzinfo=timezone.utc)
    assert trigger.get_next_fire_time(None, friday) == monday
    assert trigger.get_next_fire_time(monday, monday) is None


def test_expired_relative_schedule_does_not_restart_after_edit(tmp_path, monkeypatch) -> None:
    from agent.automations.schedules import parse_schedule

    store = AutomationStore(tmp_path)
    monkeypatch.setattr("agent.automations.store.utc_now", lambda: "2020-01-01T12:00:00+00:00")
    task = _create(store, schedule=parse_schedule("30m").to_dict())
    monkeypatch.undo()
    saved = store.update(task["id"], instructions="Updated text.")
    assert saved["schedule"]["anchor_at"] == "2020-01-01T12:00:00+00:00"
    scheduler = FakeScheduler()
    assert not AutomationScheduler(store, scheduler=scheduler).install(saved)
    assert scheduler.jobs == []


def test_uninstall_and_sync_remove_stale_jobs(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    first = _create(store, name="first")
    second = _create(store, name="second")

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    automation_scheduler.install_all()
    assert len(scheduler.jobs) == 2

    automation_scheduler.uninstall(first["id"])
    assert scheduler.removed_schedules == [f"{JOB_PREFIX}{first['id']}"]
    assert len(scheduler.jobs) == 1

    automation_scheduler.sync([second["id"]])
    assert len(scheduler.jobs) == 1
    assert scheduler.jobs[0]["id"] == f"{JOB_PREFIX}{second['id']}"


def test_sync_one_handles_create_pause_and_delete(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="sync-me")
    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)

    automation_scheduler.sync_one(automation["id"])
    assert len(scheduler.jobs) == 1

    store.update(automation["id"], state="paused")
    automation_scheduler.sync_one(automation["id"])
    assert scheduler.jobs == []
    assert scheduler.removed_schedules == [f"{JOB_PREFIX}{automation['id']}"]

    automation_scheduler.sync_one("automation-ghost")
    assert scheduler.removed_schedules == [
        f"{JOB_PREFIX}{automation['id']}",
        f"{JOB_PREFIX}automation-ghost",
    ]


def test_fire_skips_paused_automation(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="paused", state="paused")
    calls = []

    async def fake_executor(record, _store):
        calls.append(record["id"])

    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler(), executor=fake_executor)

    asyncio.run(automation_scheduler._fire(automation["id"]))

    assert calls == []
    assert store.runs(automation["id"]) == []


def test_automation_without_opt_in_is_scheduled_and_runs_ask_first(tmp_path) -> None:
    from agent.automations.runner import run_message

    store = AutomationStore(tmp_path)
    automation = _create(store, name="no-access", permission={"full_access": False})
    calls = []

    async def fake_executor(record, _store):
        calls.append(record)

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler, executor=fake_executor)

    assert automation_scheduler.install_all() == [automation["id"]]
    asyncio.run(automation_scheduler._fire(automation["id"]))

    assert [record["id"] for record in calls] == [automation["id"]]
    assert calls[0]["_unattended"] is True
    message = run_message(calls[0])
    assert message.startswith("[Automation run") and "approval" in message
    assert message.endswith("Summarize what changed.")
    # Every run, Run now included, is told to finish without asking questions;
    # only opted-in runs may take steps that need approval.
    assert run_message(automation) == message
    opted_in = run_message({**automation, "_unattended": True, "permission": {"full_access": True}})
    assert opted_in.startswith("[Automation run") and "Never ask" in opted_in and "approval" not in opted_in
    assert opted_in.endswith("Summarize what changed.")


def _catch_up_jobs(scheduler: FakeScheduler) -> list[dict]:
    from agent.automations.scheduler import CATCH_UP_PREFIX

    return [job for job in scheduler.jobs if job["id"].startswith(CATCH_UP_PREFIX)]


def _backdate(store: AutomationStore, automation_id: str, when: datetime) -> None:
    import json

    data = json.loads(store.path.read_text(encoding="utf-8"))
    data[automation_id]["created_at"] = data[automation_id]["updated_at"] = when.isoformat()
    store.path.write_text(json.dumps(data), encoding="utf-8")


def test_daily_run_missed_while_closed_is_caught_up_once(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    due = (now - timedelta(hours=3)).replace(second=0, microsecond=0)
    automation = _create(store, name="daily", schedule={"kind": "cron", "expression": f"{due.minute} {due.hour} * * *"})
    _backdate(store, automation["id"], now - timedelta(days=2))

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    automation_scheduler.install_all()

    jobs = _catch_up_jobs(scheduler)
    assert [job["args"] for job in jobs] == [[automation["id"], "catch_up"]]
    assert jobs[0]["trigger"].run_date > now
    assert automation_scheduler.missed_fire_at(store.get(automation["id"]), now) == due

    # Once it has run after the due time, nothing is missed any more.
    run = store.record_run(automation["id"], "run-after")
    store.finish_run(automation["id"], run["id"], status="complete")
    assert automation_scheduler.missed_fire_at(store.get(automation["id"]), datetime.now(timezone.utc)) is None


def test_catch_up_skips_frequent_paused_and_new_automations(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    frequent = _create(store, name="frequent", schedule={"kind": "cron", "expression": "*/5 * * * *"})
    _backdate(store, frequent["id"], now - timedelta(days=1))
    paused = _create(store, name="paused", state="paused", schedule={"kind": "cron", "expression": "0 * * * *"})
    _backdate(store, paused["id"], now - timedelta(days=1))
    _create(store, name="fresh", schedule={"kind": "cron", "expression": "0 9 * * *"})

    scheduler = FakeScheduler()
    AutomationScheduler(store, scheduler=scheduler).install_all()

    assert _catch_up_jobs(scheduler) == []


def test_one_shot_that_never_ran_is_caught_up_but_not_rerun(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    run_at = now - timedelta(hours=2)
    automation = _create(store, name="once", schedule={"kind": "iso", "expression": run_at.isoformat(), "run_at": run_at.isoformat()})
    _backdate(store, automation["id"], now - timedelta(days=1))

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    assert automation_scheduler.install_all() == []
    assert len(_catch_up_jobs(scheduler)) == 1

    run = store.record_run(automation["id"], "run-once")
    store.finish_run(automation["id"], run["id"], status="complete")
    rescheduler = FakeScheduler()
    AutomationScheduler(store, scheduler=rescheduler).install_all()
    assert _catch_up_jobs(rescheduler) == []


def test_pausing_removes_a_pending_catch_up(tmp_path) -> None:
    from agent.automations.scheduler import CATCH_UP_PREFIX

    store = AutomationStore(tmp_path)
    automation = _create(store, name="pause-me")
    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    store.update(automation["id"], state="paused")
    automation_scheduler.sync_one(automation["id"])

    assert f"{CATCH_UP_PREFIX}{automation['id']}" in scheduler.removed


def test_fire_executes_full_access_automation(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="allowed")
    calls = []

    async def fake_executor(record, _store):
        calls.append(record["id"])
        return {"status": "complete"}

    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler(), executor=fake_executor)

    asyncio.run(automation_scheduler._fire(automation["id"]))

    assert calls == [automation["id"]]


def test_fire_skips_when_run_already_in_flight(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="busy")
    store.record_run(automation["id"], "run-in-flight")
    calls = []

    async def fake_executor(record, _store):
        calls.append(record["id"])
        return {"status": "complete"}

    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler(), executor=fake_executor)

    asyncio.run(automation_scheduler._fire(automation["id"]))

    assert calls == []
    runs = store.runs(automation["id"])
    assert len(runs) == 1
    assert runs[0]["status"] == "running"


def test_a_run_left_running_by_a_restart_no_longer_blocks_its_schedule(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="interrupted")
    store.record_run(automation["id"], "run-before-restart")
    calls = []

    async def fake_executor(record, _store):
        calls.append(record["id"])
        return {"status": "complete"}

    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler(), executor=fake_executor)
    automation_scheduler.install_all()  # what the backend does at startup

    stale = store.runs(automation["id"])[0]
    assert stale["status"] == "failed" and "Interrupted" in stale["error"]
    asyncio.run(automation_scheduler._fire(automation["id"]))
    assert calls == [automation["id"]]


def test_a_run_stuck_for_hours_stops_blocking(tmp_path) -> None:
    from agent.automations import scheduler as scheduler_module

    automation = {"run_history": [{"status": "running",
                                   "started_at": (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()}]}
    assert AutomationScheduler._busy(automation) is False
    automation["run_history"][0]["started_at"] = datetime.now(timezone.utc).isoformat()
    assert AutomationScheduler._busy(automation) is True
    assert scheduler_module.STUCK_RUN_SECONDS == 2 * 3600


def test_fire_records_executor_crash(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="crashy")

    async def failing_executor(record, _store):
        raise RuntimeError("provider timeout")

    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler(), executor=failing_executor)

    asyncio.run(automation_scheduler._fire(automation["id"]))

    runs = store.runs(automation["id"])
    assert len(runs) == 1
    assert runs[0]["status"] == "failed"
    assert "provider timeout" in runs[0]["error"]


def test_install_automation_jobs_wires_mutation_hook(tmp_path) -> None:
    from agent.automations import api as automations_api

    store = AutomationStore(tmp_path)
    _create(store, name="hooked")
    scheduler = FakeScheduler()

    automations_api.set_store(store)
    try:
        automation_scheduler = install_automation_jobs(scheduler)
        builtin_ids = {r["id"] for r in store.list() if r.get("builtin") and r["state"] == "active"}
        history_job = next(r for r in store.list() if r.get("builtin_key") == "youtube_browser_history")
        assert history_job["state"] == "paused"
        assert len(scheduler.jobs) == 1 + len(builtin_ids)
        assert automations_api._MUTATION_HOOK is not None
        created = _create(store, name="after-hook")
        automations_api._notify_mutation(created["id"])
        assert len(scheduler.jobs) == 2 + len(builtin_ids)
        assert automations_api._MUTATION_HOOK == automation_scheduler.sync_one
        automations_api._notify_mutation("automation-ghost")
    finally:
        automations_api.set_store(None)


def test_run_without_a_model_uses_the_active_chat_model(monkeypatch) -> None:
    from agent import api
    from agent.automations import runner

    seen = {}

    class FakeAgent:
        async def ainvoke(self, payload, *, config, model, reasoning_mode):
            seen["model"] = model
            seen["content"] = payload["messages"][0]["content"]
            return {"messages": []}

    monkeypatch.setattr(api, "agent", FakeAgent())
    monkeypatch.setattr(runner, "active_chat_model", lambda: "ollama/gemma4:12b")

    asyncio.run(runner._execute_reasoning_turn({
        "id": "a", "name": "Brief", "instructions": "Summarize.", "destination": {"kind": "notification"},
        "permission": {"full_access": False}, "_unattended": True,
    }))

    assert seen["model"] == "ollama/gemma4:12b"
    assert seen["content"].startswith("[Automation run") and seen["content"].endswith("Summarize.")


def test_own_tasks_catch_up_before_builtins_and_quickly(tmp_path) -> None:
    from agent.automations.scheduler import CATCH_UP_BUILTIN_DELAY_SECONDS, CATCH_UP_DELAY_SECONDS

    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    due = (now - timedelta(hours=3)).replace(second=0, microsecond=0)
    daily = {"kind": "cron", "expression": f"{due.minute} {due.hour} * * *"}
    builtin = _create(store, name="maintenance", schedule=dict(daily), builtin=True, builtin_key="nightly_digest")
    _backdate(store, builtin["id"], now - timedelta(days=2))
    mine = _create(store, name="mine", schedule=dict(daily))
    _backdate(store, mine["id"], now - timedelta(days=2))

    scheduler = FakeScheduler()
    queued = AutomationScheduler(store, scheduler=scheduler).schedule_catch_up(now)

    assert queued == [mine["id"], builtin["id"]]
    when = {job["args"][0]: job["trigger"].run_date for job in _catch_up_jobs(scheduler)}
    assert when[mine["id"]] == now + timedelta(seconds=CATCH_UP_DELAY_SECONDS)
    assert when[builtin["id"]] >= now + timedelta(seconds=CATCH_UP_BUILTIN_DELAY_SECONDS)


def test_sweep_is_installed_and_does_not_requeue_a_pending_catch_up(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    due = (now - timedelta(hours=3)).replace(second=0, microsecond=0)
    automation = _create(store, name="daily", schedule={"kind": "cron", "expression": f"{due.minute} {due.hour} * * *"})
    _backdate(store, automation["id"], now - timedelta(days=2))

    scheduler = FakeScheduler()
    automation_scheduler = AutomationScheduler(store, scheduler=scheduler)
    automation_scheduler.install_all()

    assert scheduler.sweep is not None and scheduler.sweep["func"] == automation_scheduler.schedule_catch_up
    assert automation_scheduler.schedule_catch_up() == []
    assert len(_catch_up_jobs(scheduler)) == 1


def test_editing_a_task_name_does_not_cancel_its_missed_run(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    due = (now - timedelta(hours=3)).replace(second=0, microsecond=0)
    automation = _create(store, name="daily", schedule={"kind": "cron", "expression": f"{due.minute} {due.hour} * * *"})
    _backdate(store, automation["id"], now - timedelta(days=2))
    store.update(automation["id"], name="renamed")
    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler())

    assert automation_scheduler.missed_fire_at(store.get(automation["id"]), now) == due

    # Pausing and resuming starts counting afresh: fires during the pause are not replayed.
    store.update(automation["id"], state="paused")
    store.update(automation["id"], state="active")
    assert automation_scheduler.missed_fire_at(store.get(automation["id"]), now) is None


def test_catch_up_and_scheduled_runs_record_their_trigger(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    automation = _create(store, name="traced")
    seen = []

    async def fake_executor(record, _store):
        seen.append(record["_trigger"])
        return {"status": "complete"}

    automation_scheduler = AutomationScheduler(store, scheduler=FakeScheduler(), executor=fake_executor)
    asyncio.run(automation_scheduler._fire(automation["id"]))
    asyncio.run(automation_scheduler._fire(automation["id"], "catch_up"))
    assert seen == ["scheduled", "catch_up"]

    run = store.record_run(automation["id"], "run-manual", trigger="manual")
    assert run["trigger"] == "manual"


def _manual_run(store: AutomationStore, automation_id: str, started: datetime, status: str = "complete") -> None:
    import json

    data = json.loads(store.path.read_text(encoding="utf-8"))
    data[automation_id].setdefault("run_history", []).append({
        "id": f"run-{status}", "started_at": started.isoformat(), "status": status, "trigger": "manual",
    })
    store.path.write_text(json.dumps(data), encoding="utf-8")


def test_run_now_counts_as_todays_run_for_a_daily_task(tmp_path) -> None:
    class Job(dict):
        next_run_time = None

    store = AutomationStore(tmp_path)
    zone = "Asia/Kolkata"
    daily = _create(store, name="daily", schedule={"kind": "cron", "expression": "30 17 * * *", "time_zone": zone})
    due = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)  # 5:30 PM in Kolkata
    _backdate(store, daily["id"], due - timedelta(hours=20))
    scheduler = FakeScheduler()
    automations = AutomationScheduler(store, scheduler=scheduler)
    job = Job(id=f"{JOB_PREFIX}{daily['id']}")
    job.next_run_time = due
    scheduler.jobs.append(job)

    _manual_run(store, daily["id"], due - timedelta(hours=5), "failed")
    assert automations.next_run_at(daily["id"]) == due

    _manual_run(store, daily["id"], due - timedelta(hours=4))
    assert automations.next_run_at(daily["id"]) == due + timedelta(days=1)
    # The sweep must not treat the skipped slot as a missed run.
    assert automations.missed_fire_at(store.get(daily["id"]), due + timedelta(minutes=10)) is None
    # Tomorrow's slot is untouched.
    assert not automations.covered_by_manual_run(store.get(daily["id"]), due + timedelta(days=1))


def test_run_now_does_not_skip_a_task_that_runs_several_times_a_day(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    task = _create(store, name="often", schedule={"kind": "cron", "expression": "0 */2 * * *", "time_zone": "UTC"})
    due = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)
    _manual_run(store, task["id"], due - timedelta(minutes=30))
    assert not AutomationScheduler(store, scheduler=FakeScheduler()).covered_by_manual_run(store.get(task["id"]), due)


def test_scheduled_fire_is_skipped_after_run_now_today(tmp_path) -> None:
    store = AutomationStore(tmp_path)
    now = datetime.now(timezone.utc)
    task = _create(store, name="daily", schedule={"kind": "cron", "expression": f"{now.minute} {now.hour} * * *", "time_zone": "UTC"})
    _manual_run(store, task["id"], now.replace(hour=0, minute=0, second=0, microsecond=0))
    ran: list[str] = []

    async def executor(automation, _store):
        ran.append(automation["id"])

    automations = AutomationScheduler(store, scheduler=FakeScheduler(), executor=executor)
    asyncio.run(automations._fire(task["id"]))
    assert ran == []
