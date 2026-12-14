"""Vellum's own chats and projects: counting, cleaning up old chats, and making a project."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from typing import Literal

from langchain_core.tools import tool


def _lifecycle():
    from agent.app_actions.runtime import get_app_action_runtime

    return get_app_action_runtime()._conversation_service()


def _row(row: dict, names: dict) -> dict:
    return {"id": row.get("id"), "title": row.get("title") or "New chat", "pinned": bool(row.get("pinned")),
            "project": names.get(row.get("projectId")), "updated_at": row.get("updated_at")}


def _current_chat() -> str:
    from agent.tools.app_actions import _SESSION

    return str(getattr(getattr(_SESSION.get(), "context", None), "invocation_conversation_id", "") or "")


def _last_used(row: dict) -> datetime | None:
    try:
        value = datetime.fromisoformat(str(row.get("updated_at") or "").replace("Z", "+00:00"))
    except ValueError:
        return None
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _matching(rows: list[dict], query: str, older_than_days: int) -> list[dict]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=older_than_days) if older_than_days > 0 else None
    matches = []
    for row in rows:
        if query.strip().casefold() not in str(row.get("title") or "").casefold():
            continue
        used = _last_used(row)
        if cutoff and (used is None or used >= cutoff):
            continue
        matches.append(row)
    return matches


def _clean_up(action: str, rows: list[dict], *, query: str, older_than_days: int, conversation_ids: list[str],
              include_archived: bool, include_pinned: bool) -> str:
    from agent.tools.app_actions import app_action

    if not conversation_ids and older_than_days <= 0 and not query.strip():
        return json.dumps({"ok": False, "error": "Say which chats: older_than_days, query (title text) or conversation_ids."})
    current = _current_chat()
    ids = {str(value) for value in conversation_ids}
    chosen = _matching(rows, query, older_than_days)
    if ids:
        chosen = [row for row in chosen if str(row.get("id")) in ids]
    kept_pinned = sum(bool(row.get("pinned")) for row in chosen) if not include_pinned else 0
    chosen = [row for row in chosen if current not in {str(row.get("id")), str(row.get("thread_id"))}
              and (include_pinned or not row.get("pinned"))
              and (not row.get("archived") or (action == "delete" and (include_archived or ids)))]
    if not chosen:
        return json.dumps({"status": "nothing_to_do", "kept_pinned": kept_pinned,
                           "message": "No chats match. Pinned chats and this chat are left out."})
    receipt = json.loads(app_action.invoke({
        "operation": "execute", "action_id": f"conversation.bulk.{action}",
        "arguments": {"conversation_ids": [str(row["id"]) for row in chosen]}}))
    used = sorted(str(row.get("updated_at") or "") for row in chosen)
    return json.dumps({
        "status": receipt.get("status"), "message": receipt.get("message"), "chats": len(chosen),
        "kept_pinned": kept_pinned, "oldest": used[0], "newest": used[-1],
        "examples": [row.get("title") or "New chat" for row in chosen[:5]],
        **({"next_step": "A dialog is asking the user to confirm. Nothing is deleted until they click Delete. "
                         "Tell them how many chats it covers, then stop."}
           if receipt.get("status") == "confirmation_required" else {})}, ensure_ascii=False)


@tool
def vellum_chats(action: Literal["list", "archive", "delete", "create_project", "move_to_project", "start_thread", "project_memory"] = "list", name: str = "",
                 query: str = "", conversation_id: str = "", limit: int = 20, offset: int = 0, older_than_days: int = 0,
                 conversation_ids: list[str] | None = None, include_archived: bool = False,
                 include_pinned: bool = False, task: str = "") -> str:
    """The user's own Vellum chats (also called threads or conversations) and projects: count, list, archive or delete chats, and make projects.

    action='list' says how many chats and projects there are and names the most recent
    ones; use it for "how many threads are open" and "my projects". query filters by
    title, older_than_days keeps chats last used before then, offset pages.
    action='archive' or 'delete' removes every chat that matches, in one call: "delete
    threads older than 2 months" is action='delete', older_than_days=60. Narrow with query
    (title text) or conversation_ids from a list. Pinned chats and this chat are always
    left out unless include_pinned; include_archived also deletes archived ones. delete
    opens a dialog where the user confirms, so never ask first in text and never click
    through the interface for this. archive happens at once and can be restored.
    action='create_project' with name makes a project. "Create a project" means this one
    unless the user names another service (Asana, Linear, Vercel). It returns the
    existing project if that name is already used.
    action='move_to_project' with name and conversation_id files a chat in a project;
    leave conversation_id empty for this chat.
    action='start_thread' (only in a project's main chat) starts a project thread that
    works on one task on its own: name is its short title, task is the full request
    the thread receives as its first message, with everything it needs to know. Start
    one thread per independent task; several calls run in parallel.
    action='project_memory' (in a project's main chat or threads) changes that project's
    MEMORY.md, the notes every thread reads: task is the note to add. To rewrite or
    remove notes, give the whole new file as task and name='replace'. This is the only
    way to change project memory: never write a MEMORY.md file with file tools.
    """
    from agent.tools.app_actions import app_action

    if action == "start_thread":
        if not task.strip():
            return json.dumps({"ok": False, "error": "Give the thread's task: the full request it should work on."})
        return app_action.invoke({"operation": "execute", "action_id": "project.thread.start",
                                  "arguments": {"title": " ".join(name.split())[:80] or "New task", "task": task.strip()}})
    if action == "project_memory":
        if not task.strip() and name != "replace":
            return json.dumps({"ok": False, "error": "Give the note to add as task, or name='replace' with the whole file."})
        arguments = {"text": task} if name == "replace" else {"note": task.strip()}
        return app_action.invoke({"operation": "execute", "action_id": "project.memory.edit", "arguments": arguments})
    lifecycle = _lifecycle()
    projects = lifecycle.projects()
    names = {project["id"]: project["name"] for project in projects}
    if action in {"list", "archive", "delete"}:
        rows = [row for row in lifecycle.list_view() if not row.get("deleted")]
        if action != "list":
            return _clean_up(action, rows, query=query, older_than_days=older_than_days,
                             conversation_ids=[*(conversation_ids or []), *([conversation_id] if conversation_id else [])],
                             include_archived=include_archived, include_pinned=include_pinned)
        active = sorted((row for row in rows if not row.get("archived")),
                        key=lambda row: str(row.get("updated_at") or ""), reverse=True)
        matches = _matching(active, query, older_than_days)
        start = max(0, offset)
        return json.dumps({
            "open_chats": len(active), "archived_chats": len(rows) - len(active),
            "pinned_chats": sum(bool(row.get("pinned")) for row in active),
            "projects": [{"id": project["id"], "name": project["name"],
                          "chats": sum(row.get("projectId") == project["id"] for row in active)} for project in projects],
            **({"matching_chats": len(matches)} if query.strip() or older_than_days > 0 else {}),
            "chats": [_row(row, names) for row in matches[start:start + max(1, min(limit, 100))]]}, ensure_ascii=False)
    clean = " ".join(name.split())
    if not clean:
        return json.dumps({"ok": False, "error": "Give the project's name."})
    found = next((project for project in projects if project["name"].casefold() == clean.casefold()), None)
    if action == "create_project":
        if found:
            return json.dumps({"status": "exists", "project": {"id": found["id"], "name": found["name"]},
                               "message": f"A project named {found['name']} already exists."})
        return app_action.invoke({"operation": "execute", "action_id": "project.create", "arguments": {"name": clean}})
    if not found:
        return json.dumps({"ok": False, "error": f"There is no project named {clean}. Create it with action='create_project' first."})
    arguments = {"project_id": found["id"], **({"conversation_id": conversation_id} if conversation_id else {})}
    return app_action.invoke({"operation": "execute", "action_id": "conversation.project.set", "arguments": arguments})
