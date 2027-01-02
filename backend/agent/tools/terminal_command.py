"""Model access to terminal commands, under the approval mode the user picked.

In a live chat the command runs inside the turn: when the mode asks, the user answers
a dialog naming the exact command, the output streams into the chat, and the agent
carries on with the result. Where nobody is watching the chat (a scheduled run), the
first call prepares a confirmation card instead, and calling again with the same
arguments after the user confirms returns that run's output.
"""

from __future__ import annotations

import json
import threading
from typing import Any, Literal
from uuid import uuid4

from langchain_core.tools import tool

from agent.app_actions.terminal_commands import (
    TERMINAL_COMMAND_RUN_ACTION_ID,
    TerminalCommandError,
    command_key,
    normalize_arguments,
    terminal_results,
)


def _user_can_answer() -> bool:
    """Someone has this chat's reply on screen, so a dialog can be answered within the turn."""
    from agent.harness import get_harness
    from agent.observability.activity import activity_observed

    return activity_observed() and get_harness().has_viewers()


def _run_live(arguments: dict[str, Any], session, conversation_id: str, *, ask: bool) -> dict[str, Any]:
    from agent.app_actions.models import AppActionContext
    from agent.app_actions.terminal_commands import command_runs, confirmation_message, execute_terminal_action
    from agent.observability.activity import emit_activity

    item_id = "terminal-" + uuid4().hex

    def show(phase: str, status: str = "in_progress", **extra) -> None:
        emit_activity("terminal_command", "run_command", item_id=item_id, label="Running a command", status=status,
                      command=arguments["command"], cwd=arguments["cwd"], shell=arguments["shell"], phase=phase, **extra)

    with command_runs().track(conversation_id) as stop:
        if ask:
            try:
                message = confirmation_message(arguments)
            except TerminalCommandError as exc:
                return {"status": "failed", "message": str(exc)}
            show("approval")
            outcome = _ask(message, arguments, conversation_id, stop)
            decision = outcome.get("status") if isinstance(outcome, dict) else outcome
            feedback = str(outcome.get("answer") or "").strip() if isinstance(outcome, dict) else ""
            if decision != "approved":
                show("denied" if decision == "denied" else "expired", status="cancelled")
                msg_text = (f"The user did not approve this command and said: {feedback}"
                            if decision == "denied" and feedback
                            else "The user did not approve this command, so nothing ran. Do not retry it unless they ask.")
                return {"status": "denied" if decision == "denied" else "not_approved", "command": arguments["command"],
                        "message": msg_text}
        if stop.is_set():
            return {"status": "stopped", "message": "The user stopped the reply, so nothing ran."}
        show("running")
        try:
            result = execute_terminal_action(
                TERMINAL_COMMAND_RUN_ACTION_ID, arguments,
                getattr(session, "context", None) or AppActionContext(source="nlp"),
                on_output=lambda text: show("running", output=text), stop=stop)
        except TerminalCommandError as exc:
            show("finished", status="failed", output=str(exc))
            return {"status": "failed", "message": str(exc)}
    terminal_results().take(command_key(conversation_id, arguments))  # already returned here
    show("stopped" if result.get("stopped") else "finished",
         status="cancelled" if result.get("stopped") else "completed",
         exit_code=result["exit_code"], timed_out=result["timed_out"], duration_seconds=result["duration_seconds"],
         # A skill install prints nothing while it runs.
         **({"output": result["stdout"] or result["stderr"]} if result.get("skill_identifier") else {}))
    return {"status": "stopped" if result.get("stopped") else "completed",
            "approved_by": "user" if ask else "approval mode",
            **{k: v for k, v in result.items() if not k.startswith("_") and k not in {"changed", "stopped"}}}


def _ask(message: str, arguments: dict[str, Any], conversation_id: str, stop: threading.Event) -> dict[str, Any]:
    from agent.harness import get_harness
    from agent.terminal.approval import command_prefix

    return get_harness().request_approval_result("Run this command?", {
        "kind": "terminal", "command": arguments["command"], "prefix": command_prefix(arguments["command"]),
        "cwd": arguments["cwd"], "shell": arguments["shell"],
        "description": message.split("\n\n", 1)[0], "thread_id": conversation_id}, stop=stop)


@tool
def run_command(
    command: str,
    cwd: str = "",
    shell: Literal["powershell", "cmd", "bash", ""] = "",
    timeout_seconds: int = 120,
) -> str:
    """Run a shell command in the terminal on the user's computer and return its exit code and output. PowerShell by default on Windows.

    Use it whenever the user asks you to run, check, build, install or inspect something
    from the command line. Vellum asks the user for approval itself when needed and shows
    the output live, so do not ask for permission first: call it, read the result, and
    keep going with more commands until the task is done. Status "completed" has the
    output (a non-zero exit_code means the command failed: read stderr and fix it).
    Status "denied" means the user said no: do not retry it. Status
    "awaiting_confirmation" means a card is waiting for the user: say so and stop.

    Use an absolute `cwd`; it defaults to this chat's git worktree when it
    has one, otherwise the user's home folder. Commands cannot read
    keyboard input, so pass flags such as --yes. Never use this to read or print secrets,
    passwords or keys. If the user pastes a skill install command (`npx skills add ...`,
    `clawhub install ...`), pass it unchanged: Vellum installs that skill into its own
    skills folder.
    """
    from agent.tools.app_actions import _SESSION, app_action

    session = _SESSION.get()
    conversation_id = str(getattr(getattr(session, "context", None), "invocation_conversation_id", "") or "")
    if not cwd.strip() and conversation_id:
        from agent.plugins.git_worktrees import chat_folder

        cwd = chat_folder(conversation_id)
    arguments = {"command": command, "cwd": cwd, "shell": shell, "timeout_seconds": timeout_seconds}
    try:
        normalized = normalize_arguments(arguments)
    except TerminalCommandError as exc:
        return json.dumps({"status": "failed", "message": str(exc)})
    finished = terminal_results().take(command_key(conversation_id, normalized))
    if finished is not None:
        return json.dumps({"status": "completed", **finished})
    from agent.terminal.approval import runs_without_asking

    allowed = runs_without_asking(normalized["command"], thread_id=conversation_id)
    if allowed or _user_can_answer():
        # The user chose Approve for me (read-only commands) or Full access, or is here to answer.
        return json.dumps(_run_live(normalized, session, conversation_id, ask=not allowed), ensure_ascii=False)
    receipt = json.loads(app_action.invoke({
        "operation": "execute",
        "action_id": TERMINAL_COMMAND_RUN_ACTION_ID,
        "arguments": normalized,
    }))
    if receipt.get("status") == "confirmation_required":
        return json.dumps({
            "status": "awaiting_confirmation",
            "command": normalized["command"],
            "cwd": normalized["cwd"],
            "shell": normalized["shell"],
            "message": ("The user was asked to confirm this command in Vellum. Stop here: say what it will do. "
                        "After they confirm and ask you to continue, call run_command again with the same "
                        "arguments to read its output."),
        })
    return json.dumps({"status": receipt.get("status", "failed"),
                       "message": receipt.get("message") or "The command could not be prepared."})
