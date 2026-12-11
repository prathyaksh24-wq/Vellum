"""How the user's bots are organised: departments, group chats and the Team map, in data/bots/org.json.

After OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors): a department is a
named section of bots with shared instructions every member reads (server/section-context.ts); a group chat
("room") has members, a section, who answers a plain message (defaultResponder), how many turns each member
takes, and a bulletin of shared instructions (server/store.ts GroupRecord, shared/new-room.ts). The Team map
keeps where each department's tile sits and the order of its cards.

The file is written through a temporary file and a rename. One that can't be read is kept beside it and never
overwritten; changes are refused until it reads again. Each group chat's messages are kept in their own file
(data/bots/rooms/<id>.json). Times are epoch milliseconds, as the Bots UI uses them.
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

MAX_DEPARTMENTS = 50
MAX_GROUPS = 200
MAX_NAME = 100  # OpenMausBot's ROOM_NAME_MAX
MAX_DEPT_NAME = 60
MAX_INSTRUCTIONS = 24_000  # OpenMausBot's SECTION_CONTEXT_MAX_BYTES
MAX_BULLETIN = 8_000
MAX_TURNS_PER_MEMBER = 5  # OpenMausBot's MAX_TURNS_PER_MEMBER
MAX_MESSAGES = 1_000
MAX_MESSAGE = 16_000
RESPONDER_KINDS = ("member", "auto", "everyone", "mentions")
GENERAL = "__general"


class OrgError(ValueError):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def _now() -> int:
    return int(time.time() * 1000)


def _blank() -> dict[str, Any]:
    return {"version": 1, "departments": [], "botDept": {}, "groups": [], "mapOrder": {}, "mapPos": {}}


def _clean_text(value: Any, limit: int, what: str) -> str:
    text = str(value or "").strip()
    if len(text) > limit:
        raise OrgError("TOO_LONG", f"{what} can be at most {limit} characters.")
    return text


def _clean_name(value: Any, limit: int, what: str) -> str:
    name = " ".join(str(value or "").split())
    if not name:
        raise OrgError("NAME_REQUIRED", f"Give the {what} a name.")
    if len(name) > limit:
        raise OrgError("TOO_LONG", f"A {what} name can be at most {limit} characters.")
    return name


def _keep_unreadable(path: Path, raw: str) -> None:
    digest = hashlib.sha256(raw.encode("utf-8", "replace")).hexdigest()[:12]
    copy = path.with_name(f"{path.name}.unreadable-{digest}")
    if copy.exists() or len(list(path.parent.glob(f"{path.name}.unreadable-*"))) >= 5:
        return
    try:
        shutil.copyfile(path, copy)
    except OSError:
        pass


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def group_name(names: list[str], taken: list[str]) -> str:
    """A group chat's name from its bots ("Otto, Juniper & Pepper"), numbered when another has it (newRoomName)."""
    names = [" ".join(n.split()) for n in names if n and n.strip()]
    shown = names[:3]
    rest = len(names) - len(shown)
    if rest > 0:
        base = ", ".join(shown) + f" +{rest}"
    else:
        base = shown[0] if len(shown) < 2 else ", ".join(shown[:-1]) + " & " + shown[-1]
    base = base[:MAX_NAME - 4].strip() or "Group chat"
    if base not in taken:
        return base
    n = 2
    while f"{base} {n}" in taken:
        n += 1
    return f"{base} {n}"


class OrgStore:
    def __init__(self, path: Path, *, clock: Callable[[], int] = _now):
        self.path = Path(path)
        self.rooms_dir = self.path.parent / "rooms"
        self._clock = clock
        self._lock = threading.RLock()

    # ---------- storage ----------
    def _read(self) -> dict[str, Any]:
        try:
            raw = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return _blank()
        try:
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError
        except ValueError:
            _keep_unreadable(self.path, raw)
            raise OrgError("UNREADABLE", "Your departments and group chats couldn't be read. Nothing was deleted.", 503) from None
        org = _blank()
        org["departments"] = [d for d in data.get("departments", []) if isinstance(d, dict) and d.get("name")]
        org["botDept"] = {str(k): str(v) for k, v in (data.get("botDept") or {}).items() if v}
        org["groups"] = [g for g in data.get("groups", []) if isinstance(g, dict) and g.get("id")]
        org["mapOrder"] = dict(data.get("mapOrder") or {})
        org["mapPos"] = dict(data.get("mapPos") or {})
        return org

    def _change(self, work: Callable[[dict[str, Any]], Any]) -> Any:
        with self._lock:
            org = self._read()
            result = work(org)
            _write_json(self.path, org)
            return result

    def view(self) -> dict[str, Any]:
        with self._lock:
            return self._read()

    # ---------- departments ----------
    def department(self, name: str) -> dict[str, Any] | None:
        return next((d for d in self.view()["departments"] if d["name"] == name), None)

    def department_of(self, bot_id: str) -> dict[str, Any] | None:
        org = self.view()
        name = org["botDept"].get(bot_id)
        return next((d for d in org["departments"] if d["name"] == name), None) if name else None

    def add_department(self, name: Any, bot_ids: list[str] | None = None, instructions: Any = "") -> dict[str, Any]:
        clean = _clean_name(name, MAX_DEPT_NAME, "department")
        text = _clean_text(instructions, MAX_INSTRUCTIONS, "Shared instructions")

        def work(org):
            if any(d["name"].lower() == clean.lower() for d in org["departments"]):
                raise OrgError("TAKEN", f"There's already a department called {clean}.", 409)
            if len(org["departments"]) >= MAX_DEPARTMENTS:
                raise OrgError("TOO_MANY", f"You can have at most {MAX_DEPARTMENTS} departments.", 409)
            record = {"name": clean, "instructions": text, "updatedAt": self._clock()}
            org["departments"].append(record)
            for bot_id in bot_ids or []:
                org["botDept"][str(bot_id)] = clean
            return record
        return self._change(work)

    def update_department(self, name: str, *, new_name: Any = None, instructions: Any = None) -> dict[str, Any]:
        def work(org):
            record = next((d for d in org["departments"] if d["name"] == name), None)
            if record is None:
                raise OrgError("NOT_FOUND", "That department no longer exists.", 404)
            if instructions is not None:
                record["instructions"] = _clean_text(instructions, MAX_INSTRUCTIONS, "Shared instructions")
            if new_name is not None:
                clean = _clean_name(new_name, MAX_DEPT_NAME, "department")
                if clean != name and any(d["name"].lower() == clean.lower() for d in org["departments"] if d is not record):
                    raise OrgError("TAKEN", f"There's already a department called {clean}.", 409)
                record["name"] = clean
                org["botDept"] = {k: (clean if v == name else v) for k, v in org["botDept"].items()}
                for group in org["groups"]:
                    if group.get("section") == name:
                        group["section"] = clean
                for key in ("mapOrder", "mapPos"):
                    if name in org[key]:
                        org[key][clean] = org[key].pop(name)
            record["updatedAt"] = self._clock()
            return record
        return self._change(work)

    def delete_department(self, name: str) -> None:
        """Its bots and group chats move to General; nothing else is deleted (OpenMausBot)."""
        def work(org):
            if not any(d["name"] == name for d in org["departments"]):
                raise OrgError("NOT_FOUND", "That department no longer exists.", 404)
            org["departments"] = [d for d in org["departments"] if d["name"] != name]
            org["botDept"] = {k: v for k, v in org["botDept"].items() if v != name}
            for group in org["groups"]:
                if group.get("section") == name:
                    group["section"] = ""
            org["mapOrder"].pop(name, None)
            org["mapPos"].pop(name, None)
        self._change(work)

    def move_bot(self, bot_id: str, department: str | None) -> None:
        def work(org):
            if department and not any(d["name"] == department for d in org["departments"]):
                raise OrgError("NOT_FOUND", "That department no longer exists.", 404)
            if department:
                org["botDept"][bot_id] = department
            else:
                org["botDept"].pop(bot_id, None)
        self._change(work)

    def set_department_bots(self, name: str, bot_ids: list[str]) -> None:
        def work(org):
            if not any(d["name"] == name for d in org["departments"]):
                raise OrgError("NOT_FOUND", "That department no longer exists.", 404)
            org["botDept"] = {k: v for k, v in org["botDept"].items() if v != name}
            for bot_id in bot_ids:
                org["botDept"][str(bot_id)] = name
        self._change(work)

    # ---------- Team map ----------
    def set_map(self, *, positions: dict[str, Any] | None = None, order: dict[str, Any] | None = None) -> dict[str, Any]:
        def work(org):
            for key, value in (positions or {}).items():
                if value is None:
                    org["mapPos"].pop(str(key), None)
                elif isinstance(value, dict) and all(isinstance(value.get(c), (int, float)) for c in ("x", "y")):
                    org["mapPos"][str(key)] = {"x": round(float(value["x"]), 1), "y": round(float(value["y"]), 1)}
                else:
                    raise OrgError("INVALID_POSITION", "A map position needs x and y numbers.")
            for key, value in (order or {}).items():
                if value is None:
                    org["mapOrder"].pop(str(key), None)
                elif isinstance(value, list):
                    org["mapOrder"][str(key)] = [str(v) for v in value][:500]
                else:
                    raise OrgError("INVALID_ORDER", "A card order is a list of bot ids.")
            return {"mapPos": org["mapPos"], "mapOrder": org["mapOrder"]}
        return self._change(work)

    # ---------- group chats ----------
    def group(self, group_id: str) -> dict[str, Any] | None:
        return next((g for g in self.view()["groups"] if g["id"] == group_id), None)

    def add_group(self, member_ids: list[str], *, name: Any = None, section: Any = "", member_names: list[str] | None = None,
                  responder: dict[str, Any] | None = None, group_id: str | None = None) -> dict[str, Any]:
        members = list(dict.fromkeys(str(m) for m in member_ids or [] if m))
        if not members:
            raise OrgError("NO_MEMBERS", "Pick at least one bot for the group chat.")

        def work(org):
            if len(org["groups"]) >= MAX_GROUPS:
                raise OrgError("TOO_MANY", f"You can have at most {MAX_GROUPS} group chats.", 409)
            taken = [g["name"] for g in org["groups"]]
            clean = _clean_name(name, MAX_NAME, "group chat") if name and str(name).strip() else group_name(member_names or members, taken)
            sect = str(section or "")
            if sect and not any(d["name"] == sect for d in org["departments"]):
                sect = ""
            # OpenMausBot newRoomResponder: Auto with a decision model and more than one bot, else the first bot.
            default = responder or ({"kind": "auto", "fallbackBotId": members[0]} if len(members) > 1 else {"kind": "member", "botId": members[0]})
            record = {"id": group_id if group_id and not any(g["id"] == group_id for g in org["groups"]) else f"grp_{secrets.token_hex(6)}",
                      "name": clean, "memberIds": members, "section": sect, "defaultResponder": _clean_responder(default, members),
                      "turnsPerMember": 1, "bulletin": "", "createdAt": self._clock(), "updatedAt": self._clock()}
            org["groups"].append(record)
            return record
        return self._change(work)

    def update_group(self, group_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        def work(org):
            record = next((g for g in org["groups"] if g["id"] == group_id), None)
            if record is None:
                raise OrgError("NOT_FOUND", "That group chat no longer exists.", 404)
            if "name" in patch:
                record["name"] = _clean_name(patch["name"], MAX_NAME, "group chat")
            if "section" in patch:
                sect = str(patch["section"] or "")
                if sect and not any(d["name"] == sect for d in org["departments"]):
                    raise OrgError("NOT_FOUND", "That department no longer exists.", 404)
                record["section"] = sect
            if "memberIds" in patch:
                members = list(dict.fromkeys(str(m) for m in patch["memberIds"] or [] if m))
                if not members:
                    raise OrgError("NO_MEMBERS", "A group chat needs at least one bot.")
                record["memberIds"] = members
                record["defaultResponder"] = _clean_responder(record.get("defaultResponder") or {}, members)
            if "defaultResponder" in patch:
                record["defaultResponder"] = _clean_responder(patch["defaultResponder"], record["memberIds"], strict=True)
            if "turnsPerMember" in patch:
                turns = patch["turnsPerMember"]
                if not isinstance(turns, int) or isinstance(turns, bool) or not 1 <= turns <= MAX_TURNS_PER_MEMBER:
                    raise OrgError("INVALID_TURNS", f"Turns per member is a whole number from 1 to {MAX_TURNS_PER_MEMBER}.")
                record["turnsPerMember"] = turns
            if "bulletin" in patch:
                record["bulletin"] = _clean_text(patch["bulletin"], MAX_BULLETIN, "Shared instructions")
            record["updatedAt"] = self._clock()
            return record
        return self._change(work)

    def delete_group(self, group_id: str) -> None:
        def work(org):
            if not any(g["id"] == group_id for g in org["groups"]):
                raise OrgError("NOT_FOUND", "That group chat no longer exists.", 404)
            org["groups"] = [g for g in org["groups"] if g["id"] != group_id]
        self._change(work)
        try:
            (self.rooms_dir / f"{group_id}.json").unlink()
        except FileNotFoundError:
            pass

    def forget_bot(self, bot_id: str) -> None:
        """A deleted bot leaves its department and its group chats; a group chat left with no bots stays, empty."""
        def work(org):
            org["botDept"].pop(bot_id, None)
            for order in org["mapOrder"].values():
                if bot_id in order:
                    order.remove(bot_id)
            for group in org["groups"]:
                if bot_id in group.get("memberIds", []):
                    group["memberIds"] = [m for m in group["memberIds"] if m != bot_id]
                    group["defaultResponder"] = _clean_responder(group.get("defaultResponder") or {}, group["memberIds"])
        self._change(work)

    # ---------- a group chat's messages ----------
    def _room_path(self, group_id: str) -> Path:
        if not group_id or any(c in group_id for c in "/\\.:"):
            raise OrgError("NOT_FOUND", "That group chat no longer exists.", 404)
        return self.rooms_dir / f"{group_id}.json"

    def _read_room(self, group_id: str) -> dict[str, Any]:
        path = self._room_path(group_id)
        try:
            raw = path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return {"messages": [], "seen": {}}
        try:
            data = json.loads(raw)
            if not isinstance(data, dict):
                raise ValueError
        except ValueError:
            _keep_unreadable(path, raw)
            raise OrgError("UNREADABLE", "This group chat's messages couldn't be read. Nothing was deleted.", 503) from None
        return {"messages": [m for m in data.get("messages", []) if isinstance(m, dict)], "seen": dict(data.get("seen") or {})}

    def messages(self, group_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return self._read_room(group_id)["messages"]

    def append_message(self, group_id: str, message: dict[str, Any]) -> dict[str, Any]:
        record = {"id": message.get("id") or f"msg_{secrets.token_hex(6)}", "at": self._clock(), **message}
        record["text"] = str(record.get("text") or "")[:MAX_MESSAGE]
        with self._lock:
            room = self._read_room(group_id)
            room["messages"].append(record)
            if len(room["messages"]) > MAX_MESSAGES:
                cut = len(room["messages"]) - MAX_MESSAGES
                room["messages"] = room["messages"][cut:]
                room["seen"] = {k: max(0, v - cut) for k, v in room["seen"].items()}
            _write_json(self._room_path(group_id), room)
        return record

    def unseen(self, group_id: str, bot_id: str, *, context: int = 0) -> tuple[list[dict[str, Any]], bool, list[dict[str, Any]]]:
        """What the room said since this bot's last turn, whether it has spoken here before, and up to `context`
        messages just before those (what it saw already, for when its own session doesn't hold them)."""
        with self._lock:
            room = self._read_room(group_id)
        start = room["seen"].get(bot_id)
        cut = start or 0
        return room["messages"][cut:], start is not None, room["messages"][max(0, cut - context):cut] if context else []

    def mark_seen(self, group_id: str, bot_id: str) -> None:
        with self._lock:
            room = self._read_room(group_id)
            room["seen"][bot_id] = len(room["messages"])
            _write_json(self._room_path(group_id), room)

    def clear_messages(self, group_id: str) -> None:
        with self._lock:
            _write_json(self._room_path(group_id), {"messages": [], "seen": {}})


def _clean_responder(value: dict[str, Any], members: list[str], *, strict: bool = False) -> dict[str, Any]:
    kind = str((value or {}).get("kind") or "")
    if kind not in RESPONDER_KINDS:
        if strict:
            raise OrgError("INVALID_RESPONDER", "Who answers is one bot, Auto, everyone or only whoever is mentioned.")
        kind = "member"
    if kind == "member":
        bot = str(value.get("botId") or "")
        if bot not in members:
            if strict:
                raise OrgError("INVALID_RESPONDER", "The bot that answers must be in the group chat.")
            return {"kind": "member", "botId": members[0]} if members else {"kind": "mentions"}
        return {"kind": "member", "botId": bot}
    if kind == "auto":
        fallback = str(value.get("fallbackBotId") or "")
        if not members:
            return {"kind": "mentions"}
        return {"kind": "auto", "fallbackBotId": fallback if fallback in members else members[0]}
    return {"kind": kind}


_instance: OrgStore | None = None
_instance_lock = threading.Lock()


def org_store() -> OrgStore:
    global _instance
    with _instance_lock:
        if _instance is None:
            from agent.desktop_runtime import workspace_root
            _instance = OrgStore(workspace_root() / "data" / "bots" / "org.json")
        return _instance
