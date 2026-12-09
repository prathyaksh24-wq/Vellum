"""The checklist Vellum keeps while it works, shown live in the reply."""
from __future__ import annotations

import json
from typing import Annotated, Any, Literal

from langchain_core.tools import tool
from pydantic import BaseModel, BeforeValidator, Field

MAX_STEPS = 20
_STATUS = {"pending": "pending", "in_progress": "in_progress", "inprogress": "in_progress", "active": "in_progress", "running": "in_progress",
           "completed": "completed", "complete": "completed", "done": "completed"}


def plan_steps(rows: Any) -> list[dict[str, str]]:
    """Steps from any agent's own plan format, as {content, status}."""
    steps = []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        content = " ".join(str(row.get("content") or row.get("step") or row.get("subject") or row.get("title") or "").split())[:160]
        if content:
            steps.append({"content": content, "status": _STATUS.get(str(row.get("status") or "").replace("-", "_").casefold(), "pending")})
    return steps[:MAX_STEPS]


class Step(BaseModel):
    content: str = Field(max_length=400, description="What this step does, in a few words.")
    status: Annotated[Literal["pending", "in_progress", "completed"], BeforeValidator(lambda value: _STATUS.get(str(value).replace("-", "_").casefold(), "pending"))] = "pending"


@tool
def update_plan(steps: list[Step], intro: str = "") -> str:
    """Show the user a checklist of this task and keep it up to date as you work.

    Call it first for any task that takes three or more steps (fixing, building, researching,
    several changes), then again each time a step is done, before starting the next. Always
    send the whole list. Keep exactly one step in_progress while you work, and end with every
    step completed. Not for questions you answer directly. `intro` is one short sentence saying
    what you are about to do.
    """
    from agent.observability.activity import emit_activity

    rows = plan_steps([step.model_dump() for step in steps])
    if not rows:
        return json.dumps({"status": "failed", "message": "Give at least one step."})
    done = sum(row["status"] == "completed" for row in rows)
    emit_activity("task_plan", "update_plan", item_id="task-plan", label=intro or "Task list",
                  status="completed" if done == len(rows) else "in_progress", intro=" ".join(intro.split())[:200], steps=rows)
    return json.dumps({"status": "shown", "done": done, "total": len(rows)})
