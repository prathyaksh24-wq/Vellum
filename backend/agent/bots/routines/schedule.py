"""When a bot routine runs: its schedule shapes, their checks and the next time each one comes due.

Shapes follow OpenMausBot's routine schedules (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot
contributors), as the Bots Automations page saves them. Times are epoch milliseconds; a weekday is
0 = Sunday, as in JavaScript. Clock times without a zone are this computer's local time.

- ``once``      {at}
- ``daily``     {time "HH:MM", weekdays [0..6]}
- ``interval``  {everyMinutes >= 5, anchorAt, weekdays?, window? {start, end}, endsAt?}
- ``cron``      {choice monthly|yearly|cron, time, day ("1".."31" | "L"), month, expression, timeZone}
- ``limit_reset`` {engine, repeat}: runs when an AI's usage limit resets; that time isn't known here,
  so it never comes due on its own.
"""
from __future__ import annotations

import re
from datetime import date, datetime, time as dtime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from croniter import croniter

MIN_INTERVAL = 5
MAX_INTERVAL = 1440
MINUTE = 60_000
_TIME = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
TYPES = ("once", "daily", "interval", "cron", "limit_reset")
CRON_CHOICES = ("monthly", "yearly", "cron")


class ScheduleError(ValueError):
    pass


def _clock(value: Any, field: str) -> str:
    text = str(value or "").strip()
    if not _TIME.match(text):
        raise ScheduleError(f"{field} must be a time like 09:00.")
    return text


def _days(value: Any, field: str) -> list[int]:
    if not isinstance(value, list) or not value or not all(isinstance(d, int) and 0 <= d <= 6 for d in value):
        raise ScheduleError(f"{field} must list days from 0 (Sunday) to 6.")
    return sorted(set(value))


def _ms(value: Any, field: str) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ScheduleError(f"{field} must be a time.")
    return int(value)


def _zone(name: Any) -> ZoneInfo | None:
    if not name:
        return None
    try:
        return ZoneInfo(str(name))
    except (ZoneInfoNotFoundError, ValueError):
        raise ScheduleError(f"{name} isn't a time zone. Use one like Asia/Kolkata or UTC.") from None


def cron_expression(schedule: dict[str, Any]) -> str:
    """The five-field cron rule a cron schedule stands for."""
    choice = schedule.get("choice") or "cron"
    if choice == "cron":
        return str(schedule.get("expression") or "").strip()
    hour, minute = (int(part) for part in _clock(schedule.get("time"), "time").split(":"))
    day = str(schedule.get("day") or "1")
    if choice == "monthly":
        return f"{minute} {hour} {day} * *"
    return f"{minute} {hour} {day} {int(schedule.get('month') or 1)} *"


def clean_schedule(value: Any) -> dict[str, Any]:
    """A schedule the scheduler can run, or ScheduleError saying what's wrong with it."""
    if not isinstance(value, dict) or value.get("type") not in TYPES:
        raise ScheduleError("Choose when it runs.")
    kind = value["type"]
    if kind == "once":
        return {"type": "once", "at": _ms(value.get("at"), "at")}
    if kind == "daily":
        return {"type": "daily", "time": _clock(value.get("time"), "time"), "weekdays": _days(value.get("weekdays"), "weekdays")}
    if kind == "interval":
        every = value.get("everyMinutes")
        if isinstance(every, bool) or not isinstance(every, int) or not MIN_INTERVAL <= every <= MAX_INTERVAL:
            raise ScheduleError(f"Runs must be {MIN_INTERVAL} minutes to {MAX_INTERVAL // 60} hours apart.")
        clean: dict[str, Any] = {"type": "interval", "everyMinutes": every, "anchorAt": _ms(value.get("anchorAt"), "anchorAt")}
        if value.get("weekdays"):
            clean["weekdays"] = _days(value["weekdays"], "weekdays")
        window = value.get("window")
        if window:
            if not isinstance(window, dict):
                raise ScheduleError("The hours it runs need a start and an end.")
            start, end = _clock(window.get("start"), "start"), _clock(window.get("end"), "end")
            if end <= start:
                raise ScheduleError("The hours it runs must end after they start.")
            clean["window"] = {"start": start, "end": end}
        if value.get("endsAt") is not None:
            clean["endsAt"] = _ms(value["endsAt"], "endsAt")
        return clean
    if kind == "cron":
        choice = value.get("choice") or "cron"
        if choice not in CRON_CHOICES:
            raise ScheduleError("Choose monthly, yearly or a cron rule.")
        clean = {"type": "cron", "choice": choice, "timeZone": str(value.get("timeZone") or "") or None,
                 "expression": str(value.get("expression") or "").strip(), "time": str(value.get("time") or "09:00"),
                 "day": str(value.get("day") or "1"), "month": str(value.get("month") or "1")}
        _zone(clean["timeZone"])
        if choice != "cron":
            _clock(clean["time"], "time")
            if clean["day"] != "L" and not (clean["day"].isdigit() and 1 <= int(clean["day"]) <= 31):
                raise ScheduleError("Choose a day of the month from 1 to 31, or the last day.")
            if choice == "yearly" and not (clean["month"].isdigit() and 1 <= int(clean["month"]) <= 12):
                raise ScheduleError("Choose a month.")
        expression = cron_expression(clean)
        fields = expression.split()
        if len(fields) != 5 or expression.startswith("@") or not croniter.is_valid(expression):
            raise ScheduleError("A cron rule has five fields: minute hour day-of-month month day-of-week.")
        # Grok Bot's rule: runs at least five minutes apart. Measured on the rule's next occurrences.
        runs = croniter(expression, datetime(2030, 1, 1)).all_next(datetime)
        times = [next(runs) for _ in range(24)]
        if any((b - a) < timedelta(minutes=MIN_INTERVAL) for a, b in zip(times, times[1:])):
            raise ScheduleError(f"Runs must be at least {MIN_INTERVAL} minutes apart.")
        return clean
    engine = str(value.get("engine") or "vellum")
    return {"type": "limit_reset", "engine": engine, "repeat": "every_reset" if value.get("repeat") == "every_reset" else "once"}


def _local(ms: int) -> datetime:
    return datetime.fromtimestamp(ms / 1000).astimezone()


def _at(day: date, clock: str) -> int:
    hour, minute = (int(part) for part in clock.split(":"))
    # A naive local wall-clock time; astimezone() moves a time inside a DST gap forward.
    return int(datetime.combine(day, dtime(hour, minute)).astimezone().timestamp() * 1000)


def _js_weekday(day: date) -> int:
    return (day.weekday() + 1) % 7


def next_after(schedule: dict[str, Any], after: int) -> int | None:
    """The first time strictly after ``after`` (epoch ms) that the schedule comes due, or None if it never does."""
    kind = schedule.get("type")
    if kind == "once":
        return schedule["at"] if schedule["at"] > after else None
    if kind == "daily":
        start = _local(after).date()
        for offset in range(9):
            day = start + timedelta(days=offset)
            if _js_weekday(day) in schedule["weekdays"]:
                at = _at(day, schedule["time"])
                if at > after:
                    return at
        return None
    if kind == "interval":
        step = max(MIN_INTERVAL, int(schedule["everyMinutes"])) * MINUTE
        anchor, ends = int(schedule["anchorAt"]), schedule.get("endsAt")
        start = _local(max(after, anchor) - 1).date()
        for offset in range(9):
            day = start + timedelta(days=offset)
            if schedule.get("weekdays") and _js_weekday(day) not in schedule["weekdays"]:
                continue
            window = schedule.get("window")
            begin = _at(day, window["start"]) if window else _at(day, "00:00")
            end = _at(day, window["end"]) if window else _at(day + timedelta(days=1), "00:00")
            first = anchor if anchor >= begin else begin + (step - (begin - anchor) % step) % step
            if first <= after:
                first += ((after - first) // step + 1) * step
            if first < end:
                return None if ends is not None and first > ends else first
        return None
    if kind == "cron":
        zone = _zone(schedule.get("timeZone"))
        base = datetime.fromtimestamp(after / 1000, zone) if zone else _local(after)
        nxt = croniter(cron_expression(schedule), base).get_next(datetime)
        return int(nxt.timestamp() * 1000)
    return None


def passed_since(schedule: dict[str, Any], due: int, now: int, cap: int = 10_000) -> tuple[int, int]:
    """Occurrences from ``due`` (itself one) up to ``now``: (the newest one, how many there were)."""
    latest, count = due, 1
    at = next_after(schedule, due)
    while at is not None and at <= now and count < cap:
        latest, count = at, count + 1
        at = next_after(schedule, at)
    return latest, count


__all__ = ["ScheduleError", "clean_schedule", "cron_expression", "next_after", "passed_since"]
