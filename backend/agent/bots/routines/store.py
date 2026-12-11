"""The user's bots' routines and their runs, kept in data/bots/routines.json.

After OpenMausBot's routines (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
routines and their run rows live in one file written through a temporary file and a rename, so a
row and its routine's next time are saved together. A file that can't be read is never overwritten:
a copy is kept beside it, no routine runs and changes are refused until it reads again.

This is Bots mode only. Vellum's own Scheduled tasks (agent.automations) are a separate product.
Times are epoch milliseconds, as the Bots UI uses them.
"""
from __future__ import annotations

import hashlib
import json
import os
import secrets
import shutil
import threading
import time
from pathlib import Path
from typing import Any, Callable

from agent.bots.routines.schedule import ScheduleError, clean_schedule, next_after

MAX_PER_BOT = 50  # Grok Bot's limit
MAX_RUNS = 2_000  # OpenMausBot's cap on kept run rows
MAX_NAME = 120
MAX_PROMPT = 8_000
RUN_LIMIT_DEFAULT = 180
RUN_LIMIT_MIN, RUN_LIMIT_MAX = 5, 1_440
ACTIVE = ("queued", "running", "waiting")
ENDED = ("completed", "failed", "cancelled", "missed")
PROBLEMS = ("failed", "missed")
COMPUTERS = ("local", "vm", "browser")


class RoutineError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def _now() -> int:
    return int(time.time() * 1000)


def _new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(6)}"


class RoutineStore:
    def __init__(self, path: Path, *, clock: Callable[[], int] = _now):
        self.path = Path(path)
        self._clock = clock
        self._lock = threading.RLock()
        self._listeners: list[Callable[[str, dict[str, Any]], None]] = []

    # ---------- storage ----------
    def _read(self) -> dict[str, Any]:
        try:
            raw = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return {"routines": [], "runs": []}
        try:
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError
        except ValueError:
            self._keep_unreadable(raw)
            raise RoutineError("UNREADABLE", "Your routines couldn't be read, so none of them run. Nothing was deleted.", 503) from None
        return {"routines": [r for r in data.get("routines", []) if isinstance(r, dict)],
                "runs": [r for r in data.get("runs", []) if isinstance(r, dict)]}

    def _keep_unreadable(self, raw: str) -> None:
        digest = hashlib.sha256(raw.encode("utf-8", "replace")).hexdigest()[:12]
        copy = self.path.with_name(f"{self.path.name}.unreadable-{digest}")
        if copy.exists():
            return
        kept = sorted(self.path.parent.glob(f"{self.path.name}.unreadable-*"))
        if len(kept) >= 5:
            return
        try:
            shutil.copyfile(self.path, copy)
        except OSError:
            pass

    def _write(self, data: dict[str, Any]) -> None:
        runs = data["runs"]
        from agent.bots.place import tidy_run_logs
        runs[:] = tidy_run_logs(runs)  # Data > Event log cleanup
        while len(runs) > MAX_RUNS:
            _drop_one_ended(runs)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, self.path)

    def subscribe(self, listener: Callable[[str, dict[str, Any]], None]) -> None:
        """Called with ("routine" | "routine.run" | "routine.deleted", record) after each saved change."""
        self._listeners.append(listener)

    def _emit(self, kind: str, record: dict[str, Any]) -> None:
        for listener in list(self._listeners):
            try:
                listener(kind, dict(record))
            except Exception:  # noqa: BLE001 - a listener never fails a save
                pass

    # ---------- reads ----------
    def view(self, *, bot_id: str | None = None, since: int | None = None) -> dict[str, Any]:
        with self._lock:
            data = self._read()
        routines = [r for r in data["routines"] if not bot_id or r["botId"] == bot_id]
        ids = {r["id"] for r in routines}
        runs = [run for run in data["runs"] if run["routineId"] in ids and (since is None or run.get("createdAt", 0) >= since)]
        week = self._clock() - 7 * 86_400_000
        for routine in routines:
            mine = [run for run in data["runs"] if run["routineId"] == routine["id"] and run.get("finishedAt", 0) >= week
                    and run["status"] in ENDED and not _counted_skip(run)]
            routine["weekRuns"] = {"ok": sum(run["status"] == "completed" for run in mine), "total": len(mine)}
        return {"routines": routines, "runs": runs, "runLimits": {"runMinutes": RUN_LIMIT_DEFAULT}}

    def routines(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read()["routines"]

    def get(self, routine_id: str) -> dict[str, Any] | None:
        return next((r for r in self.routines() if r["id"] == routine_id), None)

    def runs(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read()["runs"]

    def get_run(self, run_id: str) -> dict[str, Any] | None:
        return next((r for r in self.runs() if r["id"] == run_id), None)

    # ---------- routine writes ----------
    def create(self, payload: dict[str, Any]) -> dict[str, Any]:
        bot_id = str(payload.get("botId") or "").strip()
        if not bot_id:
            raise RoutineError("BOT_REQUIRED", "Choose a bot.")
        now = self._clock()
        with self._lock:
            data = self._read()
            if sum(r["botId"] == bot_id for r in data["routines"]) >= MAX_PER_BOT:
                raise RoutineError("TOO_MANY", f"A bot can have up to {MAX_PER_BOT} routines.")
            routine: dict[str, Any] = {"id": _new_id("rt"), "botId": bot_id, "enabled": True, "overlap": "skip",
                                       "createdAt": now, "updatedAt": now, "failureStreak": 0}
            _apply(routine, {"name": "", "description": "", **payload}, creating=True)
            routine["nextRunAt"] = _next(routine, now)
            data["routines"].append(routine)
            self._write(data)
        self._emit("routine", routine)
        return routine

    def update(self, routine_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        now = self._clock()
        with self._lock:
            data = self._read()
            routine = next((r for r in data["routines"] if r["id"] == routine_id), None)
            if routine is None:
                raise RoutineError("NOT_FOUND", "That routine doesn't exist.", 404)
            if patch.get("enabled") is True and routine["schedule"]["type"] == "once" and \
                    "schedule" not in patch and routine["schedule"]["at"] <= now:
                raise RoutineError("PASSED", "Its time has passed. Edit it to pick a new time.", 409)
            schedule_before = routine["schedule"]
            _apply(routine, patch, creating=False)
            if "schedule" in patch or "enabled" in patch:
                routine["nextRunAt"] = _next(routine, now)
                if routine["schedule"] != schedule_before or patch.get("enabled") is True:
                    routine["failureStreak"] = 0
            routine["updatedAt"] = now
            self._write(data)
        self._emit("routine", routine)
        return routine

    def delete(self, routine_id: str) -> bool:
        with self._lock:
            data = self._read()
            before = len(data["routines"])
            data["routines"] = [r for r in data["routines"] if r["id"] != routine_id]
            if len(data["routines"]) == before:
                return False
            data["runs"] = [run for run in data["runs"] if run["routineId"] != routine_id]
            self._write(data)
        self._emit("routine.deleted", {"id": routine_id})
        return True

    def delete_for_bot(self, bot_id: str) -> int:
        """Deleting a bot deletes its routines and their runs."""
        with self._lock:
            data = self._read()
            gone = [r["id"] for r in data["routines"] if r["botId"] == bot_id]
            if not gone:
                return 0
            data["routines"] = [r for r in data["routines"] if r["botId"] != bot_id]
            data["runs"] = [run for run in data["runs"] if run["routineId"] not in gone]
            self._write(data)
        for routine_id in gone:
            self._emit("routine.deleted", {"id": routine_id})
        return len(gone)

    def set_all(self, enabled: bool, *, bot_id: str | None = None) -> int:
        now = self._clock()
        changed: list[dict[str, Any]] = []
        with self._lock:
            data = self._read()
            for routine in data["routines"]:
                if (bot_id and routine["botId"] != bot_id) or routine["enabled"] == enabled:
                    continue
                if enabled and routine["schedule"]["type"] == "once" and routine["schedule"]["at"] <= now:
                    continue
                routine["enabled"] = enabled
                routine["nextRunAt"] = _next(routine, now)
                routine["updatedAt"] = now
                changed.append(routine)
            if changed:
                self._write(data)
        for routine in changed:
            self._emit("routine", routine)
        return len(changed)

    # ---------- runs (the scheduler's writes) ----------
    def transaction(self, work: Callable[[dict[str, Any]], list[tuple[str, dict[str, Any]]]]) -> None:
        """Run ``work`` on the stored data under the lock and save once; it returns the changes to announce."""
        with self._lock:
            data = self._read()
            events = work(data)
            if events:
                self._write(data)
        for kind, record in events or []:
            self._emit(kind, record)

    def patch_run(self, run_id: str, fields: dict[str, Any]) -> dict[str, Any] | None:
        result: dict[str, Any] | None = None

        def work(data: dict[str, Any]):
            nonlocal result
            run = next((r for r in data["runs"] if r["id"] == run_id), None)
            if run is None:
                return []
            run.update(fields)
            result = run
            return [("routine.run", run)]

        self.transaction(work)
        return result

    def mark_seen(self, run_id: str) -> dict[str, Any] | None:
        return self.patch_run(run_id, {"seenAt": self._clock()})

    def mark_all_seen(self) -> list[dict[str, Any]]:
        seen: list[dict[str, Any]] = []
        now = self._clock()

        def work(data: dict[str, Any]):
            for run in data["runs"]:
                if run["status"] in ENDED and not run.get("seenAt"):
                    run["seenAt"] = now
                    seen.append(run)
            return [("routine.run", run) for run in seen]

        self.transaction(work)
        return seen


def new_run(routine: dict[str, Any], *, scheduled_for: int, trigger: str, now: int, status: str = "queued") -> dict[str, Any]:
    return {"id": _new_id("run"), "routineId": routine["id"], "routineName": routine["name"], "botId": routine["botId"],
            "scheduledFor": scheduled_for, "status": status, "manual": trigger == "manual", "triggerSource": trigger,
            "resultsThreadId": routine.get("resultsThreadId"), "createdAt": now}


def _next(routine: dict[str, Any], now: int) -> int | None:
    if not routine.get("enabled"):
        return None
    schedule = routine["schedule"]
    if schedule["type"] == "once":
        return schedule["at"] if schedule["at"] > now else None
    return next_after(schedule, now)


def _apply(routine: dict[str, Any], patch: dict[str, Any], *, creating: bool) -> None:
    for key, value in patch.items():
        if key in ("id", "botId", "createdAt", "updatedAt", "nextRunAt", "runs", "weekRuns", "failureStreak"):
            if key == "botId" and not creating and value != routine["botId"]:
                raise RoutineError("BAD_FIELD", "A routine stays with its bot.")
            continue
        if key == "name":
            name = " ".join(str(value or "").split())[:MAX_NAME]
            if not name:
                raise RoutineError("NAME_REQUIRED", "Add a title.")
            routine["name"] = name
        elif key in ("description", "prompt"):
            routine["description"] = str(value or "").strip()[:MAX_PROMPT]
        elif key == "schedule":
            try:
                routine["schedule"] = clean_schedule(value)
            except ScheduleError as exc:
                raise RoutineError("BAD_SCHEDULE", str(exc)) from None
        elif key == "enabled":
            routine["enabled"] = bool(value)
        elif key == "overlap":
            routine["overlap"] = "queue" if value == "queue" else "skip"
        elif key == "timeoutMinutes":
            if value is None:
                routine.pop("timeoutMinutes", None)
            elif isinstance(value, bool) or not isinstance(value, int) or not RUN_LIMIT_MIN <= value <= RUN_LIMIT_MAX:
                raise RoutineError("BAD_LIMIT", "A run limit is 5 minutes to 24 hours.")
            else:
                routine["timeoutMinutes"] = value
        elif key in ("runOnStartup", "continuity", "sameConversation"):
            routine[key] = bool(value)
        elif key == "resultsThreadId":
            routine["resultsThreadId"] = str(value).strip()[:200] or None if value else None
        elif key == "computer":
            routine["computer"] = value if value in COMPUTERS else None
        elif key == "model":
            routine["model"] = str(value).strip()[:200] or None if value else None
        elif key in ("attachments", "runOn", "description_html"):
            continue  # kept in the UI for now; a run reads the routine's words
        else:
            raise RoutineError("BAD_FIELD", f"{key} can't be set on a routine.")
    if creating and "schedule" not in routine:
        raise RoutineError("BAD_SCHEDULE", "Choose when it runs.")
    if creating and "name" not in routine:
        raise RoutineError("NAME_REQUIRED", "Add a title.")


def _counted_skip(run: dict[str, Any]) -> bool:
    return bool(run.get("skipped")) and not run["skipped"].get("told")


def _drop_one_ended(runs: list[dict[str, Any]]) -> None:
    """Drop the oldest ended row of the routine that holds the most ended rows."""
    counts: dict[str, int] = {}
    for run in runs:
        if run["status"] in ENDED:
            counts[run["routineId"]] = counts.get(run["routineId"], 0) + 1
    if not counts:
        runs.pop(0)
        return
    busiest = max(counts, key=counts.get)
    index = next(i for i, run in enumerate(runs) if run["routineId"] == busiest and run["status"] in ENDED)
    runs.pop(index)


_instance: RoutineStore | None = None


def routine_store() -> RoutineStore:
    global _instance
    if _instance is None:
        from agent.desktop_runtime import workspace_root
        _instance = RoutineStore(workspace_root() / "data" / "bots" / "routines.json")
    return _instance


__all__ = ["ACTIVE", "ENDED", "PROBLEMS", "RUN_LIMIT_DEFAULT", "RoutineError", "RoutineStore", "new_run", "routine_store"]
