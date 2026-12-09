"""Claude Code's own to-do list, as Vellum's checklist. It writes the whole list (TodoWrite) or one task at a time
(TaskCreate, TaskUpdate), depending on its version."""
from __future__ import annotations

import re
from typing import Any

from agent.tools.task_plan import plan_steps

_OWN = {"TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"}


class ClaudePlan:
    def __init__(self) -> None:
        self._tasks: dict[str, dict[str, str]] = {}
        self._calls: dict[str, dict[str, Any] | None] = {}

    @staticmethod
    def owns(name: str) -> bool:
        return name in _OWN

    def knows(self, call_id: str) -> bool:
        return call_id in self._calls

    def use(self, call_id: str, name: str, given: dict[str, Any]) -> dict[str, Any] | None:
        self._calls[call_id] = None
        if not isinstance(given, dict):
            return None
        if name == "TodoWrite":
            steps = plan_steps(given.get("todos"))
            return {"intro": "", "steps": steps} if steps else None
        if name == "TaskCreate":
            self._calls[call_id] = {"content": str(given.get("subject") or given.get("description") or ""), "status": "pending"}
        elif name == "TaskUpdate":
            key = str(given.get("taskId") or given.get("id") or "")
            # A task from an earlier message of this chat is not part of this reply's list.
            if key in self._tasks:
                if given.get("status") == "deleted":
                    del self._tasks[key]
                else:
                    self._tasks[key] |= {field: str(value) for field, value in (("content", given.get("subject")), ("status", given.get("status"))) if value}
                return self._shown()
        return None

    def result(self, call_id: str, text: str) -> dict[str, Any] | None:
        made = self._calls.pop(call_id, None)
        number = re.search(r"#(\d+)", text or "")
        if not made or not number:
            return None
        self._tasks[number[1]] = made
        return self._shown()

    def _shown(self) -> dict[str, Any] | None:
        steps = plan_steps(list(self._tasks.values()))
        return {"intro": "", "steps": steps} if steps else None
