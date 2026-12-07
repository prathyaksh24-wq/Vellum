"""The `agent_desktop` tool: Vellum's computer use through the agent-desktop CLI.

One tool mirrors the whole CLI. The model names a command and passes its arguments
exactly as agent-desktop documents them; Vellum adds the session, trace and home,
checks the permission tier, and returns agent-desktop's own JSON envelope.
"""

from __future__ import annotations

from typing import Any, Literal, Optional

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field, create_model

from agent.computer_use import agent_desktop as cli
from agent.computer_use.session import computer_use_session
from agent.computer_use_runtime import computer_use_runtime

TOOL_NAME = "agent_desktop"

DESCRIPTION = (
    "Use the user's computer: see and operate any desktop app (windows, buttons, menus, forms, the taskbar, "
    "Start menu, notifications, clipboard) through the agent-desktop CLI, which reads the OS accessibility tree "
    "instead of screenshots. `command` is an agent-desktop command and `args` are its arguments and flags exactly "
    "as the CLI takes them, one list item each (no shell, so refs like @s1abc:e4 need no quoting). Before the first "
    "desktop action in a chat, read the guide with command='skills', args=['get','desktop'], then args=['get','platform']; "
    "for one command's flags use args=['--help']. When the user asks you to do something in an app (type numbers "
    "into Calculator, write in Notepad), do it in that app and report what it shows, even if you know the answer. Loop: snapshot (or find), act on a ref, then re-read to verify. "
    "A ref such as @s3co8tb50hsd27:e4 exists only in a snapshot or find result from this chat; never make one up. "
    "Retry an action only when its disposition.retry is 'safe'. Ref actions are headless and do not move the user's "
    "mouse; set headed=true only for input that needs the real mouse or keyboard (type, focus, double-click, hover, "
    "drag, notifications with the Action Center closed). Put text you type or set in `stdin` with the command's "
    "--stdin flag when it is private. Reading is always allowed. Acting asks the user once per chat to let Vellum use "
    "the computer. To open any installed app, use command='launch' with the name the Start menu shows (args=['ChatGPT'], "
    "args=['Calculator']); never search the Start menu by hand or with a shell. Keys always need their app: press ctrl+w --app chrome.  Closing apps, notification actions and clipboard writes ask each time, unless the user turned "
    "on full access in Settings > Computer use. If a result says the user stood computer use down, stop and tell them."
)


def _schema(commands: tuple[str, ...]) -> type[BaseModel]:
    command_type: Any = Literal[commands] if commands else str  # type: ignore[valid-type]
    return create_model(
        "AgentDesktopInput",
        command=(command_type, Field(description="The agent-desktop command, for example snapshot, click, launch.")),
        args=(Optional[list[str]], Field(default=None, description="The command's arguments and flags, one per item.")),
        stdin=(str, Field(default="", description="Text sent on standard input, for --stdin flags.")),
        headed=(bool, Field(default=False, description="Allow physical mouse and keyboard input for this call.")),
        timeout_seconds=(float, Field(default=cli.DEFAULT_TIMEOUT_SECONDS, description="Wall-clock limit for the call.")),
    )


def _thread_id(config: RunnableConfig | None) -> str | None:
    configurable = (config or {}).get("configurable") or {}
    value = configurable.get("thread_id")
    return str(value) if value else None


def _approval(title: str, description: str, call: cli.PreparedCall) -> str:
    from agent.harness import get_harness

    details = {"kind": "computer_use", "description": description, "command": call.command,
               "args": cli.public_args(call), "headed": call.headed}
    return get_harness().request_approval(title, details)


def authorize(call: cli.PreparedCall, *, thread_id: str | None) -> None:
    """Raise AgentDesktopError unless this call may run now."""

    if call.tier == cli.Tier.READ:
        return
    state = computer_use_runtime.status()
    full_access = bool(state.get("full_access"))
    if state.get("enabled") and state.get("paused"):
        raise cli.AgentDesktopError("PAUSED", "Computer use is paused.",
                                    suggestion="Tell the user; they resume it in Settings > Computer use.")
    approved_this_call = False
    # Permission Vellum asked for itself covers one chat; the user's own Enable covers every chat.
    other_chat = (state.get("enabled") and state.get("source") == "agent" and thread_id
                  and state.get("thread_id") not in (None, thread_id))
    if other_chat:
        state = {**state, "enabled": False}
    if not state.get("enabled"):
        if state.get("stopped_by_user"):
            raise cli.AgentDesktopError("STOPPED_BY_USER", "The user stood computer use down.",
                                        suggestion="Do not continue on the desktop. Tell the user what was left undone.")
        if not full_access:
            decision = _approval(
                "Let Vellum use your computer",
                "Vellum wants to operate apps on this computer for this chat, starting with "
                f"`{call.command}`. It acts through accessibility calls and leaves your mouse alone unless an "
                "action needs it. Stand it down any time in Settings > Computer use.",
                call)
            if decision != "approved":
                raise cli.AgentDesktopError("APPROVAL_" + decision.upper(), "The user did not let Vellum use the computer.",
                                            suggestion="Nothing ran. Tell the user and do not retry unless they ask.")
            approved_this_call = True
        computer_use_session.start(source="agent", thread_id=thread_id)
    if call.tier == cli.Tier.CONSEQUENTIAL and not full_access and not approved_this_call:
        decision = _approval(f"Allow agent-desktop {call.command}",
                             f"Vellum wants to run `{call.command}`, which can close an app, act on a notification "
                             "or change the clipboard.", call)
        if decision != "approved":
            raise cli.AgentDesktopError("APPROVAL_" + decision.upper(), f"The user did not allow `{call.command}`.",
                                        suggestion="Nothing ran. Tell the user and do not retry unless they ask.")


def run_agent_desktop(command: str, args: list[str] | None = None, stdin: str = "", headed: bool = False,
                      timeout_seconds: float = cli.DEFAULT_TIMEOUT_SECONDS,
                      config: RunnableConfig = None) -> str:
    thread_id = _thread_id(config)
    name = str(command or "").strip().casefold()
    try:
        from agent.computer_use.arg_fix import normalize_args
        from agent.computer_use.own_window import protect

        call = cli.prepare(name, normalize_args(name, args), headed=headed)
        computer_use_runtime.record_event("tool_start", f"agent-desktop {call.command}", tool=TOOL_NAME,
                                          data={"command": call.command, "args": cli.public_args(call),
                                                "headed": call.headed, "tier": call.tier.name.lower()})
        protect(call.command, call.args)
        authorize(call, thread_id=thread_id)
        if call.command == "snapshot":
            result = cli.run_snapshot(call, thread_id=thread_id, timeout=timeout_seconds)
        else:
            result = cli.run(call, thread_id=thread_id, stdin=stdin, timeout=timeout_seconds)
            if not call.headed and _needs_mouse(result) and call.command in {"click", "double-click", "triple-click", "right-click", "select", "toggle"}:
                # Nothing was delivered: this control only answers to the real mouse.
                call = cli.prepare(name, list(call.args), headed=True)
                result = cli.run(call, thread_id=thread_id, stdin=stdin, timeout=timeout_seconds)
            if call.command == "launch" and not result.get("ok") and _launch_target(call.args):
                # A display name ("ChatGPT", "Calculator"): open it the way the Start menu does.
                from agent.computer_use.start_apps import open_start_app

                result = open_start_app(_launch_target(call.args))
        envelope = result if result.get("vellum_hint") else cli.add_recovery_hints(result, call.command, call.args)
    except cli.AgentDesktopError as exc:
        envelope = exc.envelope(name)
    computer_use_runtime.record_event(
        "tool_result" if envelope.get("ok") else "tool_error", f"agent-desktop {name} "
        + ("finished" if envelope.get("ok") else "failed"), tool=TOOL_NAME,
        data={"command": name, "ok": bool(envelope.get("ok")),
              "code": (envelope.get("error") or {}).get("code") if isinstance(envelope.get("error"), dict) else None})
    return cli.compact_output(envelope)


def _needs_mouse(result: dict[str, Any]) -> bool:
    error = result.get("error")
    return isinstance(error, dict) and error.get("code") == "POLICY_DENIED" and "physical" in str(error.get("message", "")).casefold()


def _launch_target(args: tuple[str, ...] | list[str]) -> str:
    words = [str(arg) for arg in args or () if not str(arg).startswith("-")]
    target = " ".join(words).strip()
    return "" if ("\\" in target or "/" in target) else target


def agent_desktop_tool() -> StructuredTool:
    """Build the tool with the installed binary's command list as the `command` enum."""

    return StructuredTool(name=TOOL_NAME, description=DESCRIPTION, args_schema=_schema(cli.available_commands()),
                          func=run_agent_desktop, metadata={"read_only": False})


def status() -> dict[str, Any]:
    binary = cli.resolve_binary()
    return {"installed": binary is not None, "binary": str(binary) if binary else None,
            "pinned_version": cli.PINNED_VERSION, "commands": list(cli.available_commands(binary))}


__all__ = ["TOOL_NAME", "agent_desktop_tool", "authorize", "run_agent_desktop", "status"]
