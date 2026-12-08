"""Automation management API — replaces the ``/api/automations`` mock.

Backed by the user-owned ``AutomationStore`` (``data/automations.json``) and the
schedule parser. Run-now records a run and executes a reasoning turn through the
same agent path interactive chat uses (``agent.automations.runner``); the
scheduler wiring lands with the run-engine ticket.
"""

from __future__ import annotations

from pathlib import Path
import asyncio
from datetime import datetime, timezone
import hashlib
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Response, Request
from fastapi.responses import StreamingResponse
from agent.contracts.automation_notifications import AutomationNotifications as AutomationNotificationSnapshot
from agent.contracts.automation_notifications import NotificationChangeEvent
from agent.contracts.scheduled_tasks import ScheduledTasks, ScheduledTaskSuggestions
from pydantic import BaseModel, ConfigDict, Field, field_validator

from agent.automations.store import AutomationStore
from agent.automations.validation import (
    parse_schedule_expression,
    validate_destination,
    validate_model_profile,
)

from agent.config import REPO_ROOT

router = APIRouter(prefix="/automations", tags=["automations"])

_AUTOMATIONS_STORE: AutomationStore | None = None

_MUTATION_HOOK: Any | None = None
_NEXT_RUN_LOOKUP: Any | None = None


def get_store() -> AutomationStore:
    global _AUTOMATIONS_STORE
    if _AUTOMATIONS_STORE is None:
        _AUTOMATIONS_STORE = AutomationStore(REPO_ROOT / "data")
    return _AUTOMATIONS_STORE


def set_store(store: AutomationStore | None) -> None:
    """Point the router at a different store (tests) or reset to default."""
    global _AUTOMATIONS_STORE
    _AUTOMATIONS_STORE = store


def set_mutation_hook(hook: Any | None, *, next_run_lookup=None) -> None:
    """Install a callback invoked after create/update/delete (scheduler sync)."""
    global _MUTATION_HOOK, _NEXT_RUN_LOOKUP
    _MUTATION_HOOK = hook
    _NEXT_RUN_LOOKUP = next_run_lookup


def mutation_hook_available() -> bool:
    return _MUTATION_HOOK is not None


def notify_mutation(automation_id: str, *, required: bool = False) -> bool:
    hook = _MUTATION_HOOK
    if hook is None:
        if required:
            raise RuntimeError("automation scheduler is unavailable")
        return False
    try:
        hook(automation_id)
    except Exception:  # noqa: BLE001 — compatibility API calls remain best-effort
        if required:
            raise
        return False
    return True


def _notify_mutation(automation_id: str) -> None:
    notify_mutation(automation_id)


class AutomationDestination(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["new_chat", "existing_chat", "notification"] = "new_chat"
    thread_id: str | None = None


class AutomationModelProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tier: Literal["primary", "fast"] | None = None
    model: str | None = None
    reasoning_mode: str | None = None


class AutomationPermission(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_access: bool = False


class AutomationNotifications(BaseModel):
    model_config = ConfigDict(extra="forbid")

    level: Literal["all", "important", "failures", "none"] = "all"


class AutomationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1)
    description: str = ""
    instructions: str = Field(min_length=1)
    schedule: str = Field(min_length=1)
    destination: AutomationDestination = Field(default_factory=AutomationDestination)
    project_id: str | None = None
    model_profile: AutomationModelProfile | None = None
    permission: AutomationPermission | None = None
    notifications: AutomationNotifications | None = None

    @field_validator("name", "instructions", "schedule")
    @classmethod
    def _strip_required_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("cannot be blank")
        return stripped

    @field_validator("description")
    @classmethod
    def _strip_description(cls, value: str) -> str:
        return value.strip()

    @field_validator("project_id")
    @classmethod
    def _strip_project_id(cls, value: str | None) -> str | None:
        return value.strip() if value and value.strip() else None


class AutomationUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1)
    description: str | None = None
    instructions: str | None = Field(default=None, min_length=1)
    schedule: str | None = None
    destination: AutomationDestination | None = None
    project_id: str | None = None
    model_profile: AutomationModelProfile | None = None
    permission: AutomationPermission | None = None
    notifications: AutomationNotifications | None = None
    state: Literal["active", "paused"] | None = None

    @field_validator("name", "description", "instructions", "schedule")
    @classmethod
    def _strip_optional_text(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @field_validator("project_id")
    @classmethod
    def _strip_optional_project_id(cls, value: str | None) -> str | None:
        return value.strip() if value and value.strip() else None


def _parsed_schedule(expression: str) -> dict[str, Any]:
    return parse_schedule_expression(expression)


def _validated_destination(destination: AutomationDestination) -> dict[str, Any]:
    return validate_destination(destination.kind, destination.thread_id)


def _validated_model_profile(profile: AutomationModelProfile | None) -> dict[str, Any]:
    if profile is None:
        return {}
    return validate_model_profile(
        tier=profile.tier,
        model=profile.model,
        reasoning_mode=profile.reasoning_mode,
    )


def _bad_request(exc: ValueError) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


@router.get("/notifications", response_model=AutomationNotificationSnapshot)
def automation_notifications(response: Response, limit: int = Query(default=200, ge=1, le=200),
                             view: Literal['all','recent','history'] = 'all',
                             offset: int = Query(default=0, ge=0, le=10000),
                             query: str = Query(default='', max_length=200),
                             uploads: bool = True):
    response.headers["Cache-Control"] = "no-store"
    return AutomationNotificationSnapshot(**get_store().notification_snapshot(limit=limit, view=view, offset=offset, query=query, uploads=uploads))


def _notification_revision(store):
    try:
        stat = store.path.stat()
        value = f'{stat.st_mtime_ns}:{stat.st_size}'
    except FileNotFoundError:
        value = 'empty'
    return hashlib.sha256(value.encode()).hexdigest()[:24]


async def _notification_changes(store, request, *, interval=1):
    # File revisions observe durable atomic writes across store instances and
    # backend workers. Events contain no notification text or private state.
    previous, ticks = None, 0
    while not await request.is_disconnected():
        revision = await asyncio.to_thread(_notification_revision, store)
        if revision != previous:
            event = NotificationChangeEvent(revision=revision)
            yield f'id: {revision}\nevent: notifications.changed\ndata: {event.model_dump_json()}\n\n'
            previous = revision
        elif ticks % 15 == 0:
            yield ': keepalive\n\n'
        ticks += 1
        await asyncio.sleep(interval)


@router.get('/notifications/events', response_class=StreamingResponse)
async def notification_events(request: Request):
    return StreamingResponse(_notification_changes(get_store(), request), media_type='text/event-stream',
        headers={'Cache-Control':'no-store', 'X-Accel-Buffering':'no'})


@router.get("", response_model=ScheduledTasks)
async def list_automations(response: Response) -> ScheduledTasks:
    from agent.automations.scheduler import one_shot_run_at

    response.headers["Cache-Control"] = "no-store"
    now = datetime.now(timezone.utc)
    records = get_store().list()
    for record in records:
        schedule = record.get("schedule") or {}
        next_run = _NEXT_RUN_LOOKUP(record["id"]) if _NEXT_RUN_LOOKUP and record.get("state") == "active" else None
        try:
            deadline = one_shot_run_at(record)
            if schedule.get("end_at"):
                deadline = datetime.fromisoformat(schedule["end_at"])
        except (ValueError, TypeError, OverflowError):
            deadline = None
        record["next_run_at"] = next_run
        record["schedule_ended"] = bool(deadline and deadline <= now and not next_run)
    from agent.automations.runner import default_automation_model
    from agent.computer_use.model_choice import model_label

    try:
        default_model = await asyncio.to_thread(default_automation_model)
    except Exception:  # noqa: BLE001 - the list still loads without a default name
        default_model = None
    return ScheduledTasks(automations=records, scheduler_available=_NEXT_RUN_LOOKUP is not None,
                          default_model=default_model, default_model_label=model_label(default_model))


@router.get("/create-prompt")
async def automation_create_prompt() -> dict[str, Any]:
    """Explainer prompt used to prefill a new chat for chat-guided creation."""
    from agent.automations.prompts import CREATE_AUTOMATION_PROMPT

    return {"prompt": CREATE_AUTOMATION_PROMPT}


@router.get("/suggestions", response_model=ScheduledTaskSuggestions)
async def automation_suggestions(response: Response, refresh: bool = False) -> ScheduledTaskSuggestions:
    """Task ideas grounded in what Vellum has learned; refreshed in the background."""
    from agent.automations.suggestions import get_suggestions_service

    response.headers["Cache-Control"] = "no-store"
    snapshot = await asyncio.to_thread(get_suggestions_service().snapshot, refresh=refresh)
    return ScheduledTaskSuggestions(**snapshot)


@router.post("")
async def create_automation(request: AutomationCreateRequest) -> dict[str, Any]:
    try:
        schedule = _parsed_schedule(request.schedule)
        destination = _validated_destination(request.destination)
        model_profile = _validated_model_profile(request.model_profile)
    except ValueError as exc:
        raise _bad_request(exc) from exc
    record = get_store().create(
        name=request.name.strip(),
        description=request.description.strip(),
        instructions=request.instructions.strip(),
        schedule=schedule,
        destination=destination,
        project_id=request.project_id,
        model_profile=model_profile,
        permission=(
            request.permission.model_dump() if request.permission else {"full_access": False}
        ),
        notifications=(
            request.notifications.model_dump() if request.notifications else {"level": "all"}
        ),
    )
    _notify_mutation(record["id"])
    return {"automation": record}


@router.patch("/{automation_id}")
async def update_automation(automation_id: str, request: AutomationUpdateRequest) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    try:
        if request.name is not None:
            fields["name"] = request.name.strip()
        if request.description is not None:
            fields["description"] = request.description.strip()
        if request.instructions is not None:
            fields["instructions"] = request.instructions.strip()
        if request.schedule is not None:
            fields["schedule"] = _parsed_schedule(request.schedule)
        if request.destination is not None:
            fields["destination"] = _validated_destination(request.destination)
        if "project_id" in request.model_fields_set:
            fields["project_id"] = request.project_id
        if request.model_profile is not None:
            fields["model_profile"] = _validated_model_profile(request.model_profile)
    except ValueError as exc:
        raise _bad_request(exc) from exc
    if request.permission is not None:
        fields["permission"] = request.permission.model_dump()
    if request.notifications is not None:
        fields["notifications"] = request.notifications.model_dump()
    if request.state is not None:
        fields["state"] = request.state
    if not fields:
        raise HTTPException(status_code=400, detail="no fields to update")
    try:
        record = get_store().update(automation_id, **fields)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    _notify_mutation(automation_id)
    return {"automation": record}


@router.post("/{automation_id}/run")
async def run_automation_now(automation_id: str) -> dict[str, Any]:
    store = get_store()
    try:
        automation = store.get(automation_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc

    from agent.automations.runner import run_automation_now as execute_run

    return {"run": await execute_run(automation, store)}


@router.delete("/{automation_id}")
async def delete_automation(automation_id: str) -> dict[str, Any]:
    store = get_store()
    try:
        record = store.get(automation_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if record.get("builtin"):
        from agent.automations.builtins import reset_builtin

        reset_builtin(store, record)
        _notify_mutation(automation_id)
        return {"ok": True, "restored": True, "automation": store.get(automation_id)}
    store.remove(automation_id)
    _notify_mutation(automation_id)
    return {"ok": True}


@router.post("/{automation_id}/conversation")
async def open_automation_conversation(automation_id: str) -> dict[str, Any]:
    from agent.api import _UI_CONVERSATIONS_PATH
    from agent.conversations.lifecycle import ConversationLifecycle

    try:
        task = get_store().get(automation_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="This scheduled task is no longer available.") from exc
    conversation_id = f"scheduled-task-{task['id']}"
    lifecycle = ConversationLifecycle(path=_UI_CONVERSATIONS_PATH)
    await asyncio.to_thread(
        lifecycle.deliver_automation,
        delivery_id=f"{conversation_id}-intro",
        new_chat_id=conversation_id,
        name=task["name"],
        text="This is the conversation for this scheduled task. Ask about the schedule, results, or changes you want to make.",
        instructions=str(task.get("instructions") or ""),
    )
    return {"conversation": await asyncio.to_thread(lifecycle.get, conversation_id)}


@router.get("/{automation_id}/runs")
async def automation_runs(automation_id: str) -> dict[str, Any]:
    try:
        runs = get_store().runs(automation_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"runs": runs}
