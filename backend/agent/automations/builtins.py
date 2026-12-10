"""Built-in background jobs as ordinary store automations.

The hardcoded scheduler jobs (memory dreaming, nightly digest, YouTube
intelligence projection, skill curator tick and others) migrate into
the automation store as ``builtin: true`` records, seeded idempotently on
startup. They stay visible, editable, and pausable like user automations;
deleting one restores its default schedule instead of removing it.

When a built-in's job fires, the automation scheduler dispatches to the
original backend function (``run_digest``, ``run_projection``, ...) rather than
a reasoning turn — these are maintenance jobs, not user automations.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from agent.automations.schedules import parse_schedule
from agent.automations.store import AutomationStore

logger = logging.getLogger(__name__)

BUILTIN_DEFINITIONS: list[dict[str, Any]] = [
    {
        "key": "youtube_creator_tracking",
        "destination": {"kind": "notification"},
        "name": "YouTube creator uploads",
        "instructions": "Assess saved creator activity locally and check selected public YouTube Atom feeds. Baseline quietly; deliver only new relevant uploads with creator, title, and link. Explicit exclusions override inferred activity. No language model is called for polling.",
        "schedule": "every 15m",
        "state": "paused",
    },
    {
        "key": "youtube_browser_history",
        "name": "YouTube history refresh",
        "instructions": "Accumulate recent YouTube watch-history entries locally from Vellum's signed-in browser profile. Read in a temporary background tab without presenting the Browser panel, switching the user's page, or changing browser ownership. Skip overlapping browser operations or refreshes; report sign-in or reader failures. Repeated reads do not duplicate saved video/day entries.",
        "schedule": "every 15m",
        "state": "paused",
    },
    {
        "key": "memory_dreaming",
        "name": "Memory dreaming",
        "instructions": (
            "Dream over recent memory with the memory model: label new memories, fold duplicates together, "
            "archive what is no longer true, learn lessons from failed replies, and write a journal entry. "
            "Stops when the user comes back or the model is away; the next night carries on."
        ),
        "schedule": "0 2 * * *",
    },
    {
        "key": "memory_learning",
        "name": "Learn from conversations",
        "instructions": (
            "Read conversations that have gone quiet, learn durable things about the user, correct or retire "
            "memories they contradict, and log every change. Failures back off and retry, then stop."
        ),
        "schedule": "every 10m",
    },
    {
        "key": "memory_provider_sync",
        "name": "Memory engine sync",
        "instructions": "Send new, edited and forgotten memories to the local Hindsight memory engine; failed sends retry.",
        "schedule": "every 5m",
    },
    {
        "key": "memory_retention",
        "name": "Memory retention and growth",
        "instructions": (
            "Archive inferred memories after 30 days (still recallable), distil and permanently delete them "
            "after 90 days, keep stated memories, corrections and pins, and record today's growth snapshot."
        ),
        "schedule": "0 3 * * *",
    },
    {
        "key": "nightly_digest",
        "name": "Nightly digest",
        "instructions": "Summarize recent learned facts into a digest that feeds skill learning and memory.",
        "schedule": "15 2 * * *",
    },
    {
        "key": "youtube_intelligence_projection",
        "name": "YouTube intelligence projection",
        "instructions": "Rebuild local YouTube intelligence projections incrementally.",
        "schedule": "30 2 * * *",
    },
    {
        "key": "discord_intelligence_sync",
        "name": "Discord intelligence sync",
        "instructions": "Index recent messages from allowlisted Discord channels into Knowledge Core.",
        "schedule": "every 1m",
    },
    {
        "key": "skill_curator_tick",
        "name": "Skill curator tick",
        "instructions": "Curate skills: review candidates, prune stale proposals, refresh the index.",
        "schedule": "every 1h",
    },
]

# Built-ins that no longer exist. Startup removes their stored records so they
# do not linger in the Scheduled view without a handler.
RETIRED_BUILTIN_KEYS = frozenset({"vault_retention"})


def _definitions_by_key() -> dict[str, dict[str, Any]]:
    return {definition["key"]: definition for definition in BUILTIN_DEFINITIONS}


def seed_builtins(
    store: AutomationStore,
    *,
    enabled: dict[str, bool] | None = None,
) -> list[str]:
    """Create missing built-in records (idempotent; never overwrites user edits)."""
    for record in store.list():
        if record.get("builtin") and record.get("builtin_key") in RETIRED_BUILTIN_KEYS:
            store.remove(record["id"])
    seeded: list[str] = []
    for definition in BUILTIN_DEFINITIONS:
        key = definition["key"]
        existing = next(
            (record for record in store.list() if record.get("builtin_key") == key),
            None,
        )
        if existing is not None:
            continue
        state = definition.get("state", "active")
        if enabled is not None and enabled.get(key) is False:
            state = "paused"
        record = store.create(
            name=definition["name"],
            instructions=definition["instructions"],
            schedule=parse_schedule(definition["schedule"]).to_dict(),
            destination=definition.get("destination", {"kind": "new_chat"}),
            permission={"full_access": True},
            builtin=True,
            builtin_key=key,
            state=state,
        )
        seeded.append(record["id"])
    return seeded


def reset_builtin(store: AutomationStore, record: dict[str, Any]) -> dict[str, Any]:
    """Restore a built-in to its default schedule and fields (delete protection)."""
    definition = _definitions_by_key().get(str(record.get("builtin_key") or ""))
    if definition is None:
        raise ValueError(f"unknown built-in: {record.get('builtin_key')!r}")
    return store.update(
        record["id"],
        name=definition["name"],
        instructions=definition["instructions"],
        schedule=parse_schedule(definition["schedule"]).to_dict(),
        destination=definition.get("destination", {"kind": "new_chat"}),
        permission={"full_access": True},
        state=definition.get("state", "active"),
    )


async def run_builtin(record: dict[str, Any], *, raise_errors: bool = False) -> Any:
    """Dispatch a fired built-in to its original backend function."""
    key = str(record.get("builtin_key") or record.get("name") or "")
    handler = _HANDLERS.get(key)
    if handler is None:
        if raise_errors:
            raise ValueError("The built-in automation handler is unavailable.")
        logger.warning("[AUTOMATIONS] no handler for built-in %r; skipping", key)
        return
    try:
        return await handler()
    except Exception as exc:  # noqa: BLE001 — maintenance jobs never crash the API
        if raise_errors:
            raise
        logger.warning("[AUTOMATIONS] built-in %s failed: %s", key, exc)


async def _memory_dreaming_handler() -> dict[str, Any]:
    from agent import api  # lazy: the main api module mounts this package's router

    store = getattr(api._memory_orchestrator, "store", None)
    if store is not None and not store.get_settings().get("dreaming_enabled", True):
        # the Dreaming switch is off; force only skips the batch threshold
        return {"summary": "Skipped: Dreaming is turned off in Memory settings."}
    ran = await api._maybe_run_dreaming(reason="scheduled", force=True)
    night = await asyncio.to_thread(api._run_model_dream, "scheduled")
    counts = night.get("counts") or {}
    done = [f"{counts[key]} {label}" for key, label in (("merged", "merged"), ("outdated", "out of date"),
                                                        ("lessons", "lessons"), ("labeled", "labeled")) if counts.get(key)]
    summary = ("Dreaming cycle ran." if ran else "Nothing new to dream about.") + (f" Memory model: {', '.join(done)}." if done else "")
    if night.get("paused"):
        summary += f" Stopped early: {night['paused']}."
    return {"summary": summary, "entry": night.get("entry") or ""}


async def _memory_retention_handler() -> dict[str, Any]:
    from agent import api  # lazy: the main api module mounts this package's router
    from agent.memory.retention import run_retention, snapshot_growth

    orchestrator = api._memory_orchestrator
    result = await asyncio.to_thread(run_retention, orchestrator)
    result["growth"] = (await asyncio.to_thread(snapshot_growth, orchestrator.store))["counts"]["known"]
    result["sync"] = await asyncio.to_thread(orchestrator.flush_provider_sync)
    return result


async def _memory_learning_handler() -> dict[str, Any]:
    from agent.memory.learner import default_learner

    return await asyncio.to_thread(lambda: default_learner().run())


async def _memory_provider_sync_handler() -> dict[str, Any]:
    from agent import api  # lazy: the main api module mounts this package's router

    return await asyncio.to_thread(api._memory_orchestrator.flush_provider_sync)


async def _nightly_digest_handler() -> Any:
    from agent.scheduler.digest import run_digest

    return await run_digest()


async def _youtube_projection_handler() -> Any:
    from agent.scheduler.youtube_intelligence import run_projection

    return await asyncio.to_thread(run_projection)


async def _discord_sync_handler() -> Any:
    from agent.scheduler.discord_intelligence import run_sync

    return await asyncio.to_thread(run_sync)


async def _curator_tick_handler() -> Any:
    from agent.skills.curator_runtime import get_curator_runtime

    return await asyncio.to_thread(get_curator_runtime().tick)


async def _youtube_history_handler() -> dict[str, Any]:
    from agent.plugins.youtube_browser_history import YouTubeBrowserHistory
    result = await asyncio.to_thread(YouTubeBrowserHistory().refresh, automatic=True)
    if result["status"] not in {"ready", "empty", "browser_busy"}:
        raise RuntimeError(result["message"])
    return result


async def _youtube_creator_handler() -> dict[str, Any]:
    from agent.plugins.youtube_creator_tracking import YouTubeCreatorTracking
    return await asyncio.to_thread(YouTubeCreatorTracking().refresh)


_HANDLERS: dict[str, Any] = {
    "youtube_creator_tracking": _youtube_creator_handler,
    "youtube_browser_history": _youtube_history_handler,
    "memory_dreaming": _memory_dreaming_handler,
    "memory_learning": _memory_learning_handler,
    "memory_provider_sync": _memory_provider_sync_handler,
    "memory_retention": _memory_retention_handler,
    "nightly_digest": _nightly_digest_handler,
    "youtube_intelligence_projection": _youtube_projection_handler,
    "discord_intelligence_sync": _discord_sync_handler,
    "skill_curator_tick": _curator_tick_handler,
}


def describe_builtin_result(name: str, result: Any) -> str:
    """A readable report of what a built-in run did, for run history and its chat."""
    if result is None:
        return f"{name} finished. It reported no details."
    if isinstance(result, str):
        return result.strip() or f"{name} finished."
    if not isinstance(result, dict):
        return f"{name} finished: {str(result)[:2000]}"
    lines: list[str] = []
    summary = result.get("summary") or result.get("message")
    if isinstance(summary, str) and summary.strip():
        lines.append(summary.strip())
    for key, value in result.items():
        if key in {"summary", "message"}:
            continue
        label = str(key).replace("_", " ").capitalize()
        if isinstance(value, (str, int, float, bool)) and str(value) != "":
            lines.append(f"- {label}: {value}")
        elif isinstance(value, (list, tuple)):
            preview = ", ".join(str(item.get("title") or item.get("name") or item.get("id") or item)
                                if isinstance(item, dict) else str(item) for item in list(value)[:5])
            more = f" (+{len(value) - 5} more)" if len(value) > 5 else ""
            lines.append(f"- {label}: {len(value)}" + (f" — {preview}{more}" if preview else ""))
        elif isinstance(value, dict) and value:
            inner = ", ".join(f"{k}: {v}" for k, v in list(value.items())[:8]
                              if isinstance(v, (str, int, float, bool)))
            if inner:
                lines.append(f"- {label}: {inner}")
    return "\n".join(lines)[:6000] or f"{name} finished."
