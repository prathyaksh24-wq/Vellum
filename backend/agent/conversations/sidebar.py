"""Sidebar organization the user owns: sections of chats, saved folders and other machines.

Kept in the conversation index (key ``sidebar``) so it moves with the chats it groups.
A chat names its section with ``sectionId``, its folder with ``folder`` and where it runs
with ``environment`` (``local`` or ``machine:<id>``).
"""
from __future__ import annotations

import os
from pathlib import Path
import re
from typing import Any
from uuid import uuid4

MAX_SECTIONS = 50
MAX_FOLDERS = 500  # the user's one list of folders, repositories included (ADR 0012)
MAX_MACHINES = 50
_SSH_HOST = re.compile(r"^[A-Za-z0-9._-]{1,253}$")
_SSH_USER = re.compile(r"^[A-Za-z0-9._-]{0,64}$")


def empty() -> dict[str, Any]:
    return {"sections": [], "folders": [], "machines": []}


def normalize(value: Any) -> dict[str, Any]:
    raw = value if isinstance(value, dict) else {}
    result = empty()
    for row in raw.get("sections") or []:
        if isinstance(row, dict) and row.get("id") and str(row.get("name") or "").strip():
            result["sections"].append({"id": str(row["id"]), "name": str(row["name"]).strip()[:80],
                                       "collapsed": bool(row.get("collapsed", True))})
    for row in raw.get("folders") or []:
        if isinstance(row, dict) and str(row.get("path") or "").strip():
            result["folders"].append({"path": str(row["path"]).strip(), "name": folder_name(str(row["path"])),
                                      "pinned": bool(row.get("pinned", False))})
    for row in raw.get("machines") or []:
        if isinstance(row, dict) and row.get("id") and row.get("host"):
            result["machines"].append({"id": str(row["id"]), "name": str(row.get("name") or row["host"])[:80],
                                       "host": str(row["host"]), "user": str(row.get("user") or ""),
                                       "port": int(row.get("port") or 22), "kind": "ssh"})
    return result


def folder_name(path: str) -> str:
    clean = path.rstrip("\\/")
    return Path(clean).name or clean


def _clean_name(value: Any, what: str) -> str:
    name = " ".join(str(value or "").split())
    if not name:
        raise ValueError(f"Give the {what} a name.")
    if len(name) > 80:
        raise ValueError(f"Keep the {what} name under 80 characters.")
    return name


def _new_folder_path() -> Path:
    documents = Path.home() / "Documents"
    root = (documents if documents.is_dir() else Path.home()) / "Vellum Projects"
    # Always named just "New folder", as in Claude Code: each one gets its own parent folder so names never collide.
    if not (root / "New folder").exists():
        return root / "New folder"
    for number in range(2, 10000):
        candidate = root / str(number) / "New folder"
        if not candidate.exists():
            return candidate
    raise ValueError("Vellum could not find a place for the new folder.")


def _folder_path(value: Any) -> str:
    path = str(value or "").strip()
    if not path:
        raise ValueError("Choose a folder.")
    if len(path) > 1024 or "\x00" in path:
        raise ValueError("That folder path is not valid.")
    resolved = Path(os.path.expanduser(path))
    if not resolved.is_absolute():
        raise ValueError("Use the folder's full path.")
    return str(resolved)


def apply(state: dict[str, Any], operation: str, arguments: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return the changed state and a small result describing the change."""
    state = normalize(state)
    if operation == "section.create":
        if len(state["sections"]) >= MAX_SECTIONS:
            raise ValueError("You have the most sections Vellum keeps; remove one first.")
        section = {"id": f"sec_{uuid4().hex[:12]}", "name": _clean_name(arguments.get("name"), "section"), "collapsed": False}
        state["sections"].append(section)
        return state, {"section": section, "message": f"Section {section['name']} created."}
    if operation in {"section.update", "section.remove"}:
        section = next((row for row in state["sections"] if row["id"] == arguments.get("section_id")), None)
        if section is None:
            raise ValueError("Section not found.")
        if operation == "section.remove":
            state["sections"] = [row for row in state["sections"] if row["id"] != section["id"]]
            return state, {"section": section, "message": f"Section {section['name']} removed; its chats stay."}
        if "name" in arguments:
            section["name"] = _clean_name(arguments.get("name"), "section")
        if "collapsed" in arguments:
            section["collapsed"] = bool(arguments.get("collapsed"))
        if "index" in arguments:
            index = max(0, min(int(arguments["index"]), len(state["sections"]) - 1))
            state["sections"].remove(section)
            state["sections"].insert(index, section)
        return state, {"section": section, "message": f"Section {section['name']} updated."}
    if operation == "folder.add":
        if arguments.get("create") and not str(arguments.get("path") or "").strip():
            # "New folder" from the new-session picker: a fresh folder in Vellum's own place, numbered when taken.
            path = str(_new_folder_path())
        else:
            path = _folder_path(arguments.get("path"))
        if arguments.get("create"):
            Path(path).mkdir(parents=True, exist_ok=True)
        elif not Path(path).is_dir():
            raise ValueError("That folder does not exist on this computer.")
        state["folders"] = [row for row in state["folders"] if row["path"].casefold() != path.casefold()]
        append = bool(arguments.get("append"))
        if len(state["folders"]) >= MAX_FOLDERS:
            if append:
                raise ValueError("You have the most folders Vellum keeps; remove one first.")
            state["folders"] = state["folders"][:MAX_FOLDERS - 1]
        folder = {"path": path, "name": folder_name(path), "pinned": False}
        # Newest first; "append" keeps it after the others (folders moved onto the list, not just chosen).
        state["folders"].insert(len(state["folders"]) if append else 0, folder)
        return state, {"folder": folder, "message": f"Folder {folder['name']} added."}
    if operation == "folder.remove":
        path = str(arguments.get("path") or "")
        before = len(state["folders"])
        state["folders"] = [row for row in state["folders"] if row["path"].casefold() != path.casefold()]
        if len(state["folders"]) == before:
            raise ValueError("Folder not found.")
        return state, {"message": "Folder removed from the list; nothing on disk changed."}
    if operation == "machine.add":
        host = str(arguments.get("host") or "").strip()
        user = str(arguments.get("user") or "").strip()
        if not _SSH_HOST.match(host):
            raise ValueError("Enter a host name or IP address.")
        if not _SSH_USER.match(user):
            raise ValueError("That user name is not valid.")
        port = int(arguments.get("port") or 22)
        if not 1 <= port <= 65535:
            raise ValueError("Use a port from 1 to 65535.")
        if len(state["machines"]) >= MAX_MACHINES:
            raise ValueError("You have the most machines Vellum keeps; remove one first.")
        machine = {"id": f"ssh_{uuid4().hex[:10]}", "name": " ".join(str(arguments.get("name") or host).split())[:80],
                   "host": host, "user": user, "port": port, "kind": "ssh"}
        state["machines"].append(machine)
        return state, {"machine": machine, "message": f"{machine['name']} added."}
    if operation == "machine.remove":
        machine = next((row for row in state["machines"] if row["id"] == arguments.get("machine_id")), None)
        if machine is None:
            raise ValueError("Machine not found.")
        state["machines"] = [row for row in state["machines"] if row["id"] != machine["id"]]
        return state, {"machine": machine, "message": f"{machine['name']} removed."}
    raise ValueError("Unknown sidebar change.")
