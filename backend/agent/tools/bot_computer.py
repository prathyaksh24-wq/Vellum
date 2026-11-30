"""The `bot_computer` tool: a bot works on its own computer.

Each bot has a private Linux desktop in a local container (see agent.bot_computers). The
user can watch its screen live in the bot's Computer panel and take control. Reading is
always allowed; the first action that changes something in a chat asks the user once,
unless they turned on full access in Settings > Computer use.
"""
from __future__ import annotations

import json
from typing import Any, Literal

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field

from agent.bot_computers import BotComputerError, bot_computers
from agent.bot_computers.binding import bot_for_thread

TOOL_NAME = "bot_computer"
OUTPUT_LIMIT = 12000
READ_ACTIONS = {"status", "start", "open", "page_text", "links", "back"}

DESCRIPTION = (
    "Use your own computer. In a chat with a bot, that bot has a private Linux desktop with Chromium, a shell and a "
    "/workspace folder that keeps its files between chats; the user can watch the screen live. Actions: "
    "status; start; open (url) shows a page in the visible browser; page_text reads the current page; links lists "
    "its links; click (target: a CSS selector or the visible text of a button or link); type (target field, text, "
    "submit); key (keys for xdotool, e.g. 'ctrl+l' or 'Return'); back; shell (command, run with bash in /workspace). "
    "Read the page before clicking, and re-read after acting to check the result. Only works in a chat with a bot. "
    "Never enter passwords or payment details; ask the user to take control of the screen for sign-ins."
)


class BotComputerInput(BaseModel):
    action: Literal["status", "start", "open", "page_text", "links", "click", "type", "key", "back", "shell"]
    url: str = Field(default="", description="For open: the address to show.")
    target: str = Field(default="", description="For click and type: a CSS selector or the element's visible text.")
    text: str = Field(default="", description="For type: the text to enter.")
    submit: bool = Field(default=False, description="For type: press Enter / submit the form afterwards.")
    keys: str = Field(default="", description="For key: xdotool key names separated by spaces.")
    command: str = Field(default="", description="For shell: the bash command to run in /workspace.")
    timeout_seconds: float = Field(default=60, ge=1, le=600)


_approved_threads: set[str] = set()


def _thread_id(config: RunnableConfig | None) -> str | None:
    value = ((config or {}).get("configurable") or {}).get("thread_id")
    return str(value) if value else None


def _authorize(action: str, bot_id: str, thread_id: str | None) -> None:
    if action in READ_ACTIONS or (thread_id and thread_id in _approved_threads):
        return
    from agent.computer_use_runtime import computer_use_runtime
    if computer_use_runtime.full_access:
        return
    from agent.harness import get_harness
    decision = get_harness().request_approval(
        f"Let {bot_id.title()} act on its computer",
        {"kind": "bot_computer", "bot_id": bot_id, "action": action,
         "description": f"{bot_id.title()} wants to {action} on its own computer for this chat. It works in its private "
                        "desktop, not on your PC. Watch or take control from its Computer panel."})
    if decision != "approved":
        raise BotComputerError("APPROVAL_" + decision.upper(), "The user did not allow this. Nothing ran; tell them.")
    if thread_id:
        _approved_threads.add(thread_id)


def _botctl(bot_id: str, args: list[str], timeout: float) -> dict[str, Any]:
    result = bot_computers().exec(bot_id, ["botctl", *args], timeout=timeout)
    text = (result.stdout or "").strip().splitlines()
    try:
        return json.loads(text[-1]) if text else {"ok": False, "error": (result.stderr or "No output.").strip()[:400]}
    except ValueError:
        return {"ok": False, "error": (result.stdout or result.stderr)[-400:]}


def run_bot_computer(action: str, url: str = "", target: str = "", text: str = "", submit: bool = False,
                     keys: str = "", command: str = "", timeout_seconds: float = 60,
                     config: RunnableConfig = None) -> str:
    thread_id = _thread_id(config)
    bot_id = bot_for_thread(thread_id)
    try:
        if not bot_id:
            raise BotComputerError("NOT_A_BOT_CHAT", "This chat is not with a bot, so there is no bot computer here.")
        _authorize(action, bot_id, thread_id)
        manager = bot_computers()
        if action == "status":
            data: dict[str, Any] = {"ok": True, **manager.status(bot_id)}
            data.pop("screen", None)
        elif action == "start":
            data = {"ok": True, **manager.start(bot_id)}
            data.pop("screen", None)
        elif action == "open":
            data = _botctl(bot_id, ["open", url], timeout_seconds)
        elif action == "page_text":
            data = _botctl(bot_id, ["text"], timeout_seconds)
        elif action in {"links", "back"}:
            data = _botctl(bot_id, [action], timeout_seconds)
        elif action == "click":
            data = _botctl(bot_id, ["click", target], timeout_seconds)
        elif action == "type":
            data = _botctl(bot_id, ["type", target, text, *(["--submit"] if submit else [])], timeout_seconds)
        elif action == "key":
            data = _botctl(bot_id, ["key", *keys.split()], timeout_seconds)
        elif action == "shell":
            result = manager.exec(bot_id, ["bash", "-lc", command], timeout=timeout_seconds)
            data = {"ok": result.returncode == 0, "exit_code": result.returncode,
                    "stdout": result.stdout[-OUTPUT_LIMIT:], "stderr": result.stderr[-4000:]}
        else:
            raise BotComputerError("UNKNOWN_ACTION", f"Unknown action {action!r}.")
    except BotComputerError as exc:
        data = {"ok": False, "error": {"code": exc.code, "message": exc.message}}
    return json.dumps(data, ensure_ascii=False)[:OUTPUT_LIMIT + 2000]


def bot_computer_tool() -> StructuredTool:
    return StructuredTool(name=TOOL_NAME, description=DESCRIPTION, args_schema=BotComputerInput,
                          func=run_bot_computer, metadata={"read_only": False})


__all__ = ["TOOL_NAME", "bot_computer_tool", "run_bot_computer"]
