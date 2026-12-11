"""Computer-use tool for Vellum's visible workspace and its browser."""

from __future__ import annotations

import json
from typing import Any

from langchain_core.tools import tool

from agent.computer_use_runtime import computer_use_runtime
from agent.computer_use_workspace import WorkspaceActionError, workspace_worker
from agent.mcp.browser_runtime import run_tool as browser_run


def _put(params: dict[str, Any], key: str, value: Any) -> None:
    if value not in (None, ""):
        params[key] = value


def _browser_params(
    *,
    action: str,
    target: str,
    ref: str,
    element: str,
    text: str,
    key: str,
    url: str,
    tab_action: str,
    index: str,
    width: int,
    height: int,
    filename: str,
    full_page: bool,
    level: str,
    function: str,
    fields_json: str,
    start_target: str,
    end_target: str,
    start_element: str,
    end_element: str,
) -> dict[str, Any]:
    params: dict[str, Any] = {"action": "snapshot" if action == "observe" else action}
    _put(params, "target", target or ref)
    _put(params, "element", element)
    _put(params, "text", text)
    _put(params, "key", key)
    _put(params, "url", url)
    _put(params, "tab_action", tab_action)
    _put(params, "index", index)
    if action == "resize":
        params["width"] = width
        params["height"] = height
    _put(params, "filename", filename)
    if action == "screenshot" and full_page:
        params["full_page"] = True
    if action in {"console", "console_messages"}:
        params["level"] = level
    _put(params, "function", function)
    _put(params, "fields_json", fields_json)
    _put(params, "start_target", start_target)
    _put(params, "end_target", end_target)
    _put(params, "start_element", start_element)
    _put(params, "end_element", end_element)
    return params


def _workspace_params(
    *,
    action: str,
    url: str,
    target: str,
    element: str,
    text: str,
    command: str,
    filename: str,
    amount: int,
    submit: bool,
) -> dict[str, Any]:
    params: dict[str, Any] = {"action": action}
    _put(params, "url", url)
    _put(params, "target", target)
    _put(params, "element", element)
    _put(params, "text", text)
    _put(params, "command", command or text)
    _put(params, "filename", filename)
    if amount:
        params["amount"] = amount
    if submit:
        params["submit"] = True
    return params


@tool
def computer_use(
    mode: str = "workspace",
    action: str = "screenshot",
    target: str = "",
    ref: str = "",
    element: str = "",
    text: str = "",
    key: str = "",
    url: str = "",
    tab_action: str = "",
    index: str = "",
    width: int = 0,
    height: int = 0,
    amount: int = 0,
    filename: str = "",
    command: str = "",
    submit: bool = False,
    full_page: bool = False,
    level: str = "info",
    function: str = "",
    fields_json: str = "",
    start_target: str = "",
    end_target: str = "",
    start_element: str = "",
    end_element: str = "",
    keep_open: bool = False,
) -> str:
    """Control Vellum's visible workspace or its persistent browser.

    Use mode='workspace' for visible tasks inside Vellum's workspace:
    browser.open/browser.navigate, input.click/input.type, input.scroll,
    terminal.run, and screen.screenshot. Use mode='browser' for direct
    browser page automation. For desktop apps on the user's computer
    (windows, the taskbar, notifications, the clipboard) use agent_desktop.
    A browser Vellum opens for a task closes on its own when the task is done;
    pass keep_open=True when the user asked to open, show or keep the page.
    """

    selected_mode = mode.strip().casefold()
    if selected_mode == "workspace":
        params = _workspace_params(
            action=action,
            url=url,
            target=target or ref,
            element=element,
            text=text,
            command=command,
            filename=filename,
            amount=amount,
            submit=submit,
        )
        computer_use_runtime.record_event(
            "tool_start",
            f"computer_use workspace {action} started.",
            tool="computer_use",
            data={"mode": "workspace", "action": action, "params": _public_params(params)},
        )
        try:
            workspace_result = workspace_worker.run(params)
        except WorkspaceActionError as exc:
            message = str(exc)
            computer_use_runtime.record_event(
                "tool_error",
                message,
                tool="computer_use",
                data={"mode": "workspace", "action": action},
            )
            return message
        computer_use_runtime.record_event(
            "tool_result",
            f"computer_use workspace {action} finished.",
            tool="computer_use",
            data={"mode": "workspace", "action": action, "result": workspace_result.data},
        )
        return workspace_result.message
    if selected_mode == "browser":
        action = _browser_action(action)
        params = _browser_params(
            action=action,
            target=target,
            ref=ref,
            element=element,
            text=text,
            key=key,
            url=url,
            tab_action=tab_action,
            index=index,
            width=width,
            height=height,
            filename=filename,
            full_page=full_page,
            level=level,
            function=function,
            fields_json=fields_json,
            start_target=start_target,
            end_target=end_target,
            start_element=start_element,
            end_element=end_element,
        )
        if keep_open:
            params["keep_open"] = True
        if params.get("fields_json"):
            try:
                json.loads(str(params["fields_json"]))
            except json.JSONDecodeError:
                return "computer_use fields_json must be valid JSON."
        computer_use_runtime.record_event(
            "tool_start",
            f"computer_use browser {action} started.",
            tool="computer_use",
            data={"mode": "browser", "action": action, "params": _public_params(params)},
        )
        result = browser_run(params)
        computer_use_runtime.record_event(
            "tool_result",
            f"computer_use browser {action} finished.",
            tool="computer_use",
            data={"mode": "browser", "action": action, "result": result},
        )
        return result
    return "computer_use mode must be workspace or browser. Use agent_desktop for desktop apps."


def _browser_action(action: str) -> str:
    """Workspace names used in browser mode ("browser.open", "browser.navigate") mean the browser's own action."""
    name = action.strip()
    if name.casefold().startswith("browser."):
        name = name[len("browser."):]
    return {"open": "navigate", "goto": "navigate", "go_to": "navigate", "open_url": "navigate"}.get(name.casefold(), name)


def _public_params(params: dict[str, Any]) -> dict[str, Any]:
    redacted = dict(params)
    for key in ("text", "command", "fields_json"):
        if key in redacted and redacted[key]:
            redacted[key] = "[redacted]"
    return redacted
