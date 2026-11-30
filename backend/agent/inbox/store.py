"""The person's Inbox: one list of what waits on them and what their bots and automations did.

Layout and behaviour follow OpenMausBot's place inbox (Apache-2.0, Copyright 2026 Milind Soni and
OpenMausBot contributors): nothing is copied into a second place. An ask is the live approval
itself, so answering it here answers the one card wherever else it shows; an automation's report
is its notification, read where it is stored. This file only keeps what the Inbox adds on top:
which asks were seen and which lines the person marked done.

Rows are newest first and say why they are here (``kind`` and ``tab``):
- ``ask`` / ``needs-you``: a bot or Vellum waits on the person's OK.
- ``notice`` / ``info``: an automation failed and needs a look.
- ``result`` / ``info``: an automation's report; once read it moves to ``done``.
"""
from __future__ import annotations

import json
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

MAX_IDS = 2000
VIEW_ROWS = 200
ROW_TEXT_MAX = 4000
TABS = ("needs-you", "info", "done")


class InboxError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _epoch(value: Any) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return 0.0


def _clip(text: Any, limit: int = ROW_TEXT_MAX) -> str:
    text = str(text or "").strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


class InboxStore:
    """What the Inbox remembers itself. Sources are passed in so tests and the app share one path."""

    def __init__(self, path: Path, *, approvals: Callable[[], list[dict[str, Any]]],
                 resolve: Callable[[str, bool], dict[str, Any]], notifications: Any,
                 bot_names: Callable[[], dict[str, str]]):
        self.path = Path(path)
        self._approvals = approvals
        self._resolve = resolve
        self._notifications = notifications
        self._bot_names = bot_names
        self._lock = threading.RLock()

    # ---------- storage ----------
    def _read(self) -> dict[str, list[str]]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {"done": [], "seen_asks": []}
        except (OSError, ValueError):
            return {"done": [], "seen_asks": []}
        return {key: [str(item) for item in data.get(key, []) if isinstance(item, str)][-MAX_IDS:] for key in ("done", "seen_asks")}

    def _write(self, data: dict[str, list[str]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps({"version": 1, **{k: v[-MAX_IDS:] for k, v in data.items()}}, indent=1), encoding="utf-8")
        os.replace(tmp, self.path)

    # ---------- rows ----------
    def _ask_rows(self, seen: set[str]) -> list[dict[str, Any]]:
        names = self._bot_names()
        rows = []
        for approval in self._approvals():
            details = approval.get("details") or {}
            bot_id = str(details.get("bot_id") or "")
            name = names.get(bot_id) or (bot_id.title() if bot_id else "Vellum")
            rows.append({
                "id": approval["id"], "kind": "ask", "tab": "needs-you",
                "from": {"name": name, **({"botId": bot_id} if bot_id else {})},
                "title": _clip(approval.get("title"), 200) or "Approval",
                "text": _clip(details.get("description") or approval.get("title")),
                "at": _epoch(approval.get("created_at")), "unread": approval["id"] not in seen,
                "card": {"approval": True, "action": details.get("action") or details.get("kind") or ""},
                **({"origin": {"botId": bot_id}} if bot_id else {}),
            })
        return rows

    def _notification_rows(self, done: set[str]) -> list[dict[str, Any]]:
        items = self._notifications.notification_snapshot(limit=200)["items"]
        rows = []
        for item in items:
            failed = bool(item.get("failed"))
            read = bool(item.get("read_at"))
            marked = item["id"] in done
            tab = "done" if marked or (read and not failed) else "info"
            origin = {"automationId": item.get("automation_id") or "", "title": _clip(item.get("title"), 200)}
            if item.get("conversation_id"):
                origin["threadId"] = item["conversation_id"]
            rows.append({
                "id": item["id"], "kind": "notice" if failed else "result", "tab": tab,
                "from": {"name": _clip(item.get("title"), 200) or "Automation", "automationId": item.get("automation_id") or ""},
                "title": _clip(item.get("title"), 200), "text": _clip(item.get("message")),
                "at": _epoch(item.get("created_at")), "unread": not read, "origin": origin,
                **({"url": item["url"]} if item.get("url") else {}),
            })
        return rows

    def view(self) -> dict[str, Any]:
        with self._lock:
            data = self._read()
            rows = self._ask_rows(set(data["seen_asks"])) + self._notification_rows(set(data["done"]))
        rows.sort(key=lambda row: row["at"], reverse=True)
        # What is still open comes first so settled lines never push it out of the view.
        kept = ([row for row in rows if row["tab"] != "done"] + [row for row in rows if row["tab"] == "done"])[:VIEW_ROWS]
        kept.sort(key=lambda row: row["at"], reverse=True)
        return {"rows": kept, "count": sum(1 for row in kept if counts_for_you(row))}

    def count(self) -> int:
        return self.view()["count"]

    # ---------- marks ----------
    def _find(self, line_id: str) -> dict[str, Any]:
        row = next((row for row in self.view()["rows"] if row["id"] == line_id), None)
        if row is None:
            raise InboxError("NOT_FOUND", "That line is no longer in the Inbox.")
        return row

    def mark_read(self, line_id: str, read: bool = True) -> dict[str, Any]:
        with self._lock:
            row = self._find(line_id)
            if row["kind"] == "ask":
                data = self._read()
                seen = [item for item in data["seen_asks"] if item != line_id]
                data["seen_asks"] = seen + ([line_id] if read else [])
                self._write(data)
            elif read:
                self._notifications.mark_notifications_read([line_id])
            else:
                self._notifications.mark_notifications_unread([line_id])
                data = self._read()
                if line_id in data["done"]:
                    data["done"] = [item for item in data["done"] if item != line_id]
                    self._write(data)
        return self.view()

    def mark_done(self, line_id: str) -> dict[str, Any]:
        with self._lock:
            row = self._find(line_id)
            if row["kind"] == "ask":
                raise InboxError("ANSWER_REQUIRED", "An approval is settled by allowing or denying it.")
            data = self._read()
            if line_id not in data["done"]:
                data["done"].append(line_id)
                self._write(data)
            self._notifications.mark_notifications_read([line_id])
        return self.view()

    def mark_all_read(self) -> dict[str, Any]:
        """Every line read, asks included; nothing is answered."""
        with self._lock:
            rows = self.view()["rows"]
            data = self._read()
            asks = [row["id"] for row in rows if row["kind"] == "ask" and row["id"] not in data["seen_asks"]]
            if asks:
                data["seen_asks"] += asks
                self._write(data)
            self._notifications.mark_notifications_read([row["id"] for row in rows if row["kind"] != "ask" and row["unread"]])
        return self.view()

    def answer(self, line_id: str, approved: bool) -> dict[str, Any]:
        """Allow or deny an approval; it answers the same live card the chat shows."""
        row = self._find(line_id)
        if row["kind"] != "ask":
            raise InboxError("NOT_AN_ASK", "Only an approval can be allowed or denied.")
        try:
            self._resolve(line_id, approved)
        except Exception as exc:  # the harness says when it is no longer pending
            raise InboxError("NOT_PENDING", getattr(exc, "message", None) or str(exc)) from exc
        return self.view()


def reason_of(row: dict[str, Any]) -> str:
    return {"ask": "approval", "notice": "notice", "result": "finished"}.get(row["kind"], "messaged")


def counts_for_you(row: dict[str, Any]) -> bool:
    """For you is everything but finished reports; it counts what waits on the person or is new."""
    return reason_of(row) != "finished" and (row["tab"] == "needs-you" or (row["tab"] == "info" and row["unread"]))


_instance: InboxStore | None = None


def inbox_store() -> InboxStore:
    global _instance
    if _instance is None:
        from agent.automations.api import get_store
        from agent.desktop_runtime import workspace_root
        from agent.harness import get_harness

        def bot_names() -> dict[str, str]:
            try:
                from agent.bots import bot_store
                return {bot["id"]: bot["name"] for bot in bot_store().list()["bots"]}
            except Exception:
                return {}

        _instance = InboxStore(workspace_root() / "data" / "inbox.json",
                               approvals=lambda: get_harness().pending_approvals(),
                               resolve=lambda approval_id, approved: get_harness().resolve_approval(approval_id, approved),
                               notifications=get_store(), bot_names=bot_names)
    return _instance
