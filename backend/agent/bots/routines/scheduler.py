"""Runs the bots' routines on time: one scheduler inside the app, no model polling the clock.

Behaviour follows OpenMausBot's routine engine (Apache-2.0, Copyright 2026 Milind Soni and
OpenMausBot contributors), trimmed to one person's desktop:

- Every pass (each 20 s) finds routines that came due. After the computer slept or the app was
  closed, the newest missed occurrence still runs if it is at most 12 hours late; the ones before it
  close on one **Missed** row that counts them. Older than 12 hours: nothing runs, one Missed row.
- Overlap ``skip`` (default): occurrences that come due while the routine is still working are
  counted on one quiet row. ``queue``: one occurrence waits for the run before it.
- A bot works on one routine run at a time; other runs of that bot wait in the queue.
- A run is an ordinary turn of the bot, on its own engine (Vellum, Claude Code or Codex), in a thread
  of its own. Its report is posted into the bot's chat. A run that has nothing to tell posts nothing.
- One automatic retry after a passing failure, then "Failed after one automatic retry: …".
  A run stops at its limit (3 hours by default). Failures never turn a routine off.
- Runs left running when the app stopped are started once more when it starts again.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any, Awaitable, Callable

from agent.bots.routines.schedule import next_after, passed_since
from agent.bots.routines.store import ACTIVE, RUN_LIMIT_DEFAULT, RoutineStore, new_run

logger = logging.getLogger(__name__)

TICK_SECONDS = 20
LATE_LIMIT = 12 * 3_600_000
RETRY_SECONDS = 15
RATE_LIMIT_RETRY_SECONDS = 60
QUIET = "QUIET"
APP = "Vellum"

# (bot, routine, prompt, thread_id) -> the bot's answer
TurnRunner = Callable[[dict[str, Any], dict[str, Any], str, str], Awaitable[str]]
# (bot, routine, run, text) -> {"threadId", "messageId"} of the posted report, or None
Deliverer = Callable[[dict[str, Any], dict[str, Any], dict[str, Any], str], Awaitable[dict[str, Any] | None]]
BotLookup = Callable[[str], dict[str, Any] | None]


def _now_ms() -> int:
    import time
    return int(time.time() * 1000)


class RoutineScheduler:
    def __init__(self, store: RoutineStore, *, bots: BotLookup, run_turn: TurnRunner, deliver: Deliverer,
                 clock: Callable[[], int] = _now_ms, retry_seconds: float = RETRY_SECONDS):
        self.store = store
        self._bots = bots
        self._run_turn = run_turn
        self._deliver = deliver
        self._clock = clock
        self._retry_seconds = retry_seconds
        self._tasks: dict[str, asyncio.Task] = {}
        self._loop_task: asyncio.Task | None = None
        self._wake = asyncio.Event()
        self._stopping = False

    # ---------- lifecycle ----------
    async def start(self) -> None:
        if self._loop_task:
            return
        self._recover()
        self._startup_runs()
        self._loop_task = asyncio.create_task(self._loop(), name="bot-routines")

    async def stop(self) -> None:
        self._stopping = True
        if self._loop_task:
            self._loop_task.cancel()
            self._loop_task = None
        for task in list(self._tasks.values()):
            task.cancel()
        self._tasks.clear()

    def poke(self) -> None:
        self._wake.set()

    async def _loop(self) -> None:
        while True:
            try:
                self.tick()
            except Exception:  # noqa: BLE001 - one bad pass never stops the schedule
                logger.exception("[BOT ROUTINES] scheduler pass failed")
            self._wake.clear()
            try:
                await asyncio.wait_for(self._wake.wait(), TICK_SECONDS)
            except asyncio.TimeoutError:
                pass

    # ---------- the pass ----------
    def tick(self) -> None:
        now = self._clock()

        def work(data: dict[str, Any]):
            events: list[tuple[str, dict[str, Any]]] = []
            for routine in data["routines"]:
                due = routine.get("nextRunAt")
                if not routine.get("enabled") or due is None or due > now:
                    continue
                events += self._come_due(data, routine, due, now)
            return events

        self.store.transaction(work)
        self._start_queued()

    def _come_due(self, data: dict[str, Any], routine: dict[str, Any], due: int, now: int) -> list[tuple[str, dict[str, Any]]]:
        schedule = routine["schedule"]
        latest, count = passed_since(schedule, due, now)
        routine["nextRunAt"] = next_after(schedule, now) if schedule["type"] != "once" else None
        events: list[tuple[str, dict[str, Any]]] = [("routine", routine)]
        runs = data["runs"]
        bot = self._bots(routine["botId"])
        if bot is None:
            return events
        if now - latest > LATE_LIMIT:
            row = self._missed(routine, latest, now, count=count, told=True, first=due,
                               why=f"Missed {_runs(count)} because this computer was asleep or {APP} was not running.")
            runs.append(row)
            return events + [("routine.run", row)]
        if count > 1:
            row = self._missed(routine, latest, now, count=count - 1, told=False, first=due, seen=True,
                               why=f"Missed {_runs(count - 1)} because this computer was asleep or {APP} was not running.")
            runs.append(row)
            events.append(("routine.run", row))
        if bot.get("paused"):
            row = self._skip(runs, routine, latest, now, f"Skipped while {bot.get('name') or 'the bot'} was paused.")
            return events + [("routine.run", row)]
        active = [run for run in runs if run["routineId"] == routine["id"] and run["status"] in ACTIVE]
        if active and (routine.get("overlap") != "queue" or any(run["status"] == "queued" for run in active)):
            row = self._skip(runs, routine, latest, now, "Skipped because the previous run of this routine is still running.")
            return events + [("routine.run", row)]
        run = new_run(routine, scheduled_for=latest, trigger="schedule", now=now)
        runs.append(run)
        return events + [("routine.run", run)]

    def _missed(self, routine, at, now, *, count, told, why, first=None, seen=False) -> dict[str, Any]:
        row = new_run(routine, scheduled_for=at, trigger="schedule", now=now, status="missed")
        row.update({"finishedAt": now, "error": why, "skipped": {"count": count, "firstAt": first or at, "lastAt": at, **({"told": True} if told else {})}})
        if seen:
            row["seenAt"] = now
        return row

    def _skip(self, runs: list[dict[str, Any]], routine, at, now, why) -> dict[str, Any]:
        """Occurrences skipped for one cause share one quiet row."""
        last = next((run for run in reversed(runs) if run["routineId"] == routine["id"]), None)
        if last and last["status"] == "missed" and last.get("error") == why and last.get("skipped") and not last["skipped"].get("told"):
            last["skipped"]["count"] += 1
            last["skipped"]["lastAt"] = at
            last["error"] = why
            last["finishedAt"] = now
            return last
        row = self._missed(routine, at, now, count=1, told=False, why=why, seen=True)
        runs.append(row)
        return row

    # ---------- starting runs ----------
    def run_now(self, routine_id: str, *, trigger: str = "manual") -> dict[str, Any] | None:
        now = self._clock()
        created: dict[str, Any] | None = None

        def work(data: dict[str, Any]):
            nonlocal created
            routine = next((r for r in data["routines"] if r["id"] == routine_id), None)
            if routine is None:
                return []
            created = new_run(routine, scheduled_for=now, trigger=trigger, now=now)
            if routine["schedule"]["type"] != "once":
                routine["failureStreak"] = 0
            data["runs"].append(created)
            return [("routine.run", created)]

        self.store.transaction(work)
        if created:
            self._start_queued()
        return created

    async def cancel(self, run_id: str) -> dict[str, Any] | None:
        run = self.store.get_run(run_id)
        if run is None or run["status"] not in ACTIVE:
            return None
        task = self._tasks.pop(run_id, None)
        if task:
            task.cancel()
        return self.store.patch_run(run_id, {"status": "cancelled", "finishedAt": self._clock(), "error": "Stopped by you."})

    def _start_queued(self) -> None:
        if self._stopping:
            return
        runs = self.store.runs()
        busy_bots = {run["botId"] for run in runs if run["status"] in ("running", "waiting")}
        busy_bots |= {self._bot_of_task(run_id, runs) for run_id in self._tasks}
        for run in runs:
            if run["status"] != "queued" or run["id"] in self._tasks or run["botId"] in busy_bots:
                continue
            busy_bots.add(run["botId"])
            self._tasks[run["id"]] = asyncio.create_task(self._execute(run["id"]), name=f"bot-routine-{run['id']}")

    @staticmethod
    def _bot_of_task(run_id: str, runs: list[dict[str, Any]]) -> str | None:
        return next((run["botId"] for run in runs if run["id"] == run_id), None)

    def _recover(self) -> None:
        """Runs a stop cut off are started once more; a run that was already retried fails."""
        now = self._clock()

        def work(data: dict[str, Any]):
            events = []
            for run in data["runs"]:
                if run["status"] not in ("running", "waiting"):
                    continue
                if run.get("retried"):
                    run.update({"status": "failed", "finishedAt": now,
                                "error": f"Failed after one automatic retry: {APP} stopped while it ran."})
                else:
                    run.update({"status": "queued", "retried": "restarted"})
                events.append(("routine.run", run))
            return events

        self.store.transaction(work)

    def _startup_runs(self) -> None:
        for routine in self.store.routines():
            if routine.get("enabled") and routine.get("runOnStartup") and routine["schedule"]["type"] != "once":
                self.run_now(routine["id"], trigger="startup")

    # ---------- one run ----------
    async def _execute(self, run_id: str) -> None:
        try:
            await self._attempt(run_id)
        finally:
            self._tasks.pop(run_id, None)
            self._start_queued()

    async def _attempt(self, run_id: str) -> None:
        run = self.store.get_run(run_id)
        routine = self.store.get(run["routineId"]) if run else None
        if run is None or routine is None or run["status"] != "queued":
            return
        bot = self._bots(routine["botId"])
        if bot is None or bot.get("paused"):
            name = (bot or {}).get("name") or "Its bot"
            self.store.patch_run(run_id, {"status": "missed", "finishedAt": self._clock(), "seenAt": self._clock(),
                                          "error": f"Did not run: {name} is paused." if bot else "Did not run: its bot was deleted."})
            return
        thread_id = f"bot-routine-{routine['id']}" if routine.get("sameConversation") else f"bot-routine-{run_id}"
        self.store.patch_run(run_id, {"status": "running", "startedAt": self._clock(), "threadId": thread_id})
        limit = int(routine.get("timeoutMinutes") or RUN_LIMIT_DEFAULT)
        try:
            answer = await asyncio.wait_for(self._run_turn(bot, routine, self._prompt(bot, routine, run), thread_id), limit * 60)
        except asyncio.CancelledError:
            raise
        except asyncio.TimeoutError:
            self._failed(run_id, routine, f"Stopped: this run ran longer than the {_limit_words(limit)} limit.")
            return
        except Exception as exc:  # noqa: BLE001 - every failure is reported on the run
            await self._retry_or_fail(run_id, routine, exc)
            return
        await self._finish(run_id, bot, routine, answer)

    async def _retry_or_fail(self, run_id: str, routine: dict[str, Any], exc: Exception) -> None:
        reason = _reason(exc)
        logger.warning("[BOT ROUTINES] run %s of %s failed: %s", run_id, routine.get("id"), reason)
        run = self.store.get_run(run_id) or {}
        if run.get("retried") or _permanent(reason):
            self._failed(run_id, routine, f"Failed after one automatic retry: {reason}" if run.get("retried") else reason)
            return
        cause = "rate_limited" if "rate" in reason.lower() and "limit" in reason.lower() else "failed"
        self.store.patch_run(run_id, {"status": "queued", "retried": cause,
                                      "attention": "Starting again shortly after a failure: " + reason})
        await asyncio.sleep(RATE_LIMIT_RETRY_SECONDS if cause == "rate_limited" and self._retry_seconds else self._retry_seconds)
        await self._attempt(run_id)

    def _failed(self, run_id: str, routine: dict[str, Any], error: str) -> None:
        self.store.patch_run(run_id, {"status": "failed", "finishedAt": self._clock(), "error": error[:600], "attention": None})
        self._bump_streak(routine["id"], failed=True)

    async def _finish(self, run_id: str, bot: dict[str, Any], routine: dict[str, Any], answer: str) -> None:
        text = str(answer or "").strip()
        if not text:
            await self._retry_or_fail(run_id, routine, RuntimeError("The bot returned no answer."))
            return
        report: dict[str, Any] = {"state": "quiet"}
        if not _is_quiet(text):
            run = self.store.get_run(run_id) or {}
            try:
                posted = await self._deliver(bot, routine, run, text)
            except Exception as exc:  # noqa: BLE001 - the output stays on the run either way
                logger.warning("[BOT ROUTINES] report delivery failed for %s: %s", routine["id"], exc)
                posted = None
            report = {"state": "posted", **posted} if posted else {"state": "pending"}
        self.store.patch_run(run_id, {"status": "completed", "finishedAt": self._clock(), "output": text[:20_000],
                                      "report": report, "attention": None, "error": None})
        self._bump_streak(routine["id"], failed=False)

    def _bump_streak(self, routine_id: str, *, failed: bool) -> None:
        def work(data: dict[str, Any]):
            routine = next((r for r in data["routines"] if r["id"] == routine_id), None)
            if routine is None:
                return []
            routine["failureStreak"] = routine.get("failureStreak", 0) + 1 if failed else 0
            return [("routine", routine)]

        self.store.transaction(work)

    def _prompt(self, bot: dict[str, Any], routine: dict[str, Any], run: dict[str, Any]) -> str:
        approval = ("" if bot.get("approval") == "full" else
                    " Don't send, post, buy, book, delete or change settings or accounts. Only if the task itself asks for one of"
                    " those, say in one line that it is waiting for the user's go-ahead.")
        late = ""
        if run.get("triggerSource") == "schedule" and self._clock() - run["scheduledFor"] > 5 * 60_000:
            late = " This run is late: the computer was asleep or the app was closed when it came due."
        # Run now is the user asking for a result: it always reports. Only scheduled runs may stay quiet.
        quiet = "" if run.get("manual") else (f" If there is nothing worth telling the user this time, reply with exactly "
                                              f"{QUIET} and nothing else.")
        note = (f"[Routine run: \"{routine['name']}\". {APP} runs this routine on its schedule, so this message is one "
                "occurrence of it; don't set up or discuss scheduling. Nobody will answer questions during this run: do "
                f"the task completely now and write only the result for the user, with no offers, suggestions or next steps "
                f"it didn't ask for.{approval}{late}{quiet}]")
        previous = self._previous_report(routine) if routine.get("continuity") else ""
        # The title is part of the task (OpenMausBot sends both): "atomic book summary" with a scribbled description
        # still says what to do.
        description = (routine.get("description") or "").strip()
        body = routine["name"] if not description or description == routine["name"] else f"{routine['name']}\n\n{description}"
        return f"{note}\n\n{previous}{body}"

    def _previous_report(self, routine: dict[str, Any]) -> str:
        done = [run for run in self.store.runs() if run["routineId"] == routine["id"] and run["status"] == "completed" and run.get("output")]
        if not done:
            return ""
        return f"Your report from the previous run, for continuity:\n{done[-1]['output'][:4000]}\n\n"


def _is_quiet(text: str) -> bool:
    return text.strip().strip(".").upper() == QUIET


def _runs(count: int) -> str:
    return "1 scheduled run" if count == 1 else f"{count} scheduled runs"


def _limit_words(minutes: int) -> str:
    if minutes % 60 == 0:
        hours = minutes // 60
        return "1-hour" if hours == 1 else f"{hours}-hour"
    return f"{minutes}-minute"


def _reason(exc: BaseException) -> str:
    detail = getattr(exc, "detail", None)
    if isinstance(detail, dict) and detail.get("message"):
        return str(detail["message"])
    return str(exc).strip() or type(exc).__name__


_PERMANENT = ("signed out", "sign in", "not signed", "credit", "payment", "api key", "unauthorized", "set up")


def _permanent(reason: str) -> bool:
    """Signed out, out of credit or not set up: retrying spends nothing and fixes nothing."""
    lower = reason.lower()
    return any(word in lower for word in _PERMANENT)


__all__ = ["QUIET", "RoutineScheduler"]
