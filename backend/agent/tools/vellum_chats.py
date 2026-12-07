"""Vellum's own chats and projects: how many there are, and making a project."""
from __future__ import annotations

import json
from typing import Literal

from langchain_core.tools import tool


def _lifecycle():
    from agent.app_actions.runtime import get_app_action_runtime

    return get_app_action_runtime()._conversation_service()


def _row(row: dict, names: dict) -> dict:
    return {"id": row.get("id"), "title": row.get("title") or "New chat", "pinned": bool(row.get("pinned")),
            "project": names.get(row.get("projectId")), "updated_at": row.get("updated_at")}


@tool
def vellum_chats(action: Literal["list", "create_project", "move_to_project"] = "list", name: str = "", query: str = "",
                 conversation_id: str = "", limit: int = 20) -> str:
    """The user's own Vellum chats (also called threads or conversations) and projects (folders of chats).

    action='list' says how many chats and projects there are and names the most recent
    ones (query filters by title); use it for "how many threads are open" and "my projects".
    action='create_project' with name makes a project. "Create a project" means this one
    unless the user names another service (Asana, Linear, Vercel). It returns the
    existing project if that name is already used.
    action='move_to_project' with name and conversation_id files a chat in a project;
    leave conversation_id empty for this chat.
    """
    from agent.tools.app_actions import app_action

    lifecycle = _lifecycle()
    projects = lifecycle.projects()
    names = {project["id"]: project["name"] for project in projects}
    if action == "list":
        rows = [row for row in lifecycle.list_view() if not row.get("deleted")]
        active = sorted((row for row in rows if not row.get("archived")),
                        key=lambda row: str(row.get("updated_at") or ""), reverse=True)
        matches = [row for row in active if query.strip().casefold() in str(row.get("title") or "").casefold()]
        return json.dumps({
            "open_chats": len(active), "archived_chats": len(rows) - len(active),
            "pinned_chats": sum(bool(row.get("pinned")) for row in active),
            "projects": [{"id": project["id"], "name": project["name"],
                          "chats": sum(row.get("projectId") == project["id"] for row in active)} for project in projects],
            **({"matching_chats": len(matches)} if query.strip() else {}),
            "chats": [_row(row, names) for row in matches[:max(1, min(limit, 100))]]}, ensure_ascii=False)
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
