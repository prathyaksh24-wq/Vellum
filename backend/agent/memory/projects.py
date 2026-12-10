"""Which project a chat belongs to, for memory.

A chat that works in a folder (its own worktree or its project's folder) belongs to that folder's
repository, so every worktree and chat of one repository shares one project memory. Memory keys it
by the repository's GitHub name ("owner/repo"), or by the folder's name when it has no remote.
A chat without a folder belongs to no project: it reads and writes personal memory only.
"""
from __future__ import annotations

import threading
import time
from pathlib import Path

_CACHE: dict[str, tuple[float, str]] = {}
_LOCK = threading.Lock()
_TTL_SECONDS = 60.0


def project_of_folder(folder: str) -> str:
    """The project key for a folder: "owner/repo" from its git remote, else the folder's name."""
    if not folder:
        return ""
    try:
        from agent.plugins.git_worktrees import worktrees

        repo = worktrees().repo_of(folder)
    except Exception:  # noqa: BLE001 - not a repository, or git is missing
        repo = ""
    return (repo or Path(folder).name).strip().casefold()


def project_of_thread(thread_id: str) -> str:
    """The project key for a chat, or "" when it works in no folder."""
    if not thread_id:
        return ""
    now = time.monotonic()
    with _LOCK:
        hit = _CACHE.get(thread_id)
        if hit and now - hit[0] < _TTL_SECONDS:
            return hit[1]
    from agent.plugins.git_worktrees import chat_folder

    project = project_of_folder(chat_folder(thread_id))
    with _LOCK:
        _CACHE[thread_id] = (now, project)
    return project


def project_scope(project: str) -> str:
    return f"project:{project}" if project else ""


def known_projects() -> list[str]:
    """Project keys of every repository Vellum knows on this computer."""
    try:
        from agent.plugins.git_worktrees import worktrees

        folders = worktrees().repositories()
    except Exception:  # noqa: BLE001
        return []
    return sorted({key for key in (project_of_folder(folder) for folder in folders) if key})


_FOLDER_PROJECTS: dict[str, str] = {}  # a folder's remote rarely changes; kept while the app runs
_THREADS: tuple[float, dict[str, str]] = (0.0, {})


def thread_projects() -> dict[str, str]:
    """Every chat that works in a folder, mapped to its project key. One pass, cached for a minute."""
    global _THREADS
    now = time.monotonic()
    with _LOCK:
        if _THREADS[1] and now - _THREADS[0] < _TTL_SECONDS:
            return _THREADS[1]
    try:
        from agent.plugins.git_worktrees import worktrees

        folders = worktrees().chat_folders()
    except Exception:  # noqa: BLE001 - no worktree state: no chat has a project
        folders = {}
    for folder in set(folders.values()) - set(_FOLDER_PROJECTS):
        _FOLDER_PROJECTS[folder] = project_of_folder(folder)
    mapped = {thread: _FOLDER_PROJECTS[folder] for thread, folder in folders.items() if _FOLDER_PROJECTS.get(folder)}
    with _LOCK:
        _THREADS = (now, mapped)
    return mapped


def same_project_chats(docs: list[dict], project: str | None) -> list[dict]:
    """Past-chat results a chat may see: chats in no project, and chats in its own project; never another project's.

    A chat with no project sees only chats in no project, so coding work stays out of everyday chats.
    """
    project = (project or "").strip().casefold()
    mapped = thread_projects()
    return [doc for doc in docs if mapped.get(str(doc.get("thread_id") or ""), "") in ("", project)]
