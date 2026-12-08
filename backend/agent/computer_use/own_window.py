"""Keep the model's keystrokes out of Vellum's own window.

Keys with no target go to whatever window is in front. During a chat that is usually
Vellum, so "close the tab" (ctrl+w) closed Vellum itself in the middle of the task.
"""
from __future__ import annotations

import os
from pathlib import Path

from agent.computer_use.agent_desktop import AgentDesktopError

KEY_COMMANDS = frozenset({"press", "key-down", "key-up"})
_TARGETS = ("--app", "--window-id")


def foreground_window() -> tuple[str, str]:
    """(executable name, title) of the window in front; empty when unknown."""
    if os.name != "nt":
        return "", ""
    try:
        import ctypes
        from ctypes import wintypes

        user32, kernel32 = ctypes.WinDLL("user32"), ctypes.WinDLL("kernel32")
        user32.GetForegroundWindow.restype = wintypes.HWND
        user32.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
        user32.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
        kernel32.OpenProcess.restype = wintypes.HANDLE
        kernel32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        kernel32.QueryFullProcessImageNameW.argtypes = (wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                                        ctypes.POINTER(wintypes.DWORD))
        kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
        window = user32.GetForegroundWindow()
        if not window:
            return "", ""
        title = ctypes.create_unicode_buffer(512)
        user32.GetWindowTextW(window, title, 512)
        process = wintypes.DWORD()
        user32.GetWindowThreadProcessId(window, ctypes.byref(process))
        handle = kernel32.OpenProcess(0x1000, False, process.value)
        if not handle:
            return "", title.value
        try:
            path, size = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
            ok = kernel32.QueryFullProcessImageNameW(handle, 0, path, ctypes.byref(size))
            return (Path(path.value).name if ok else ""), title.value
        finally:
            kernel32.CloseHandle(handle)
    except Exception:  # noqa: BLE001 - never block the tool because Windows would not say
        return "", ""


def is_vellum(executable: str, title: str) -> bool:
    name = executable.casefold().removesuffix(".exe")
    return name == "vellum" or (name == "electron" and title.casefold().startswith("vellum"))


def _value(args, flag: str) -> str:
    for index, arg in enumerate(args):
        head, separator, inline = str(arg).partition("=")
        if head == flag:
            return inline if separator else str(args[index + 1]) if index + 1 < len(args) else ""
    return ""


def protect(command: str, args, front=foreground_window) -> None:
    """Raise instead of sending keys to, or closing, the Vellum the user is talking to."""
    args = list(args)
    if command == "close-app":
        target = next((str(arg) for arg in args if not str(arg).startswith("-")), "") or _value(args, "--app")
        if is_vellum(target, ""):
            raise AgentDesktopError("OWN_WINDOW", "That would close Vellum, which is running this chat.",
                                    suggestion="Name the app the user wants closed.")
        return
    if command == "batch":
        from agent.computer_use.agent_desktop import _batch_steps

        for inner, inner_args in _batch_steps(tuple(args)):
            protect(inner, inner_args, front)
        return
    if command not in KEY_COMMANDS:
        return
    app = _value(args, "--app")
    targeted = any(str(arg).split("=", 1)[0] in _TARGETS for arg in args)
    if is_vellum(app, "") or (not targeted and is_vellum(*front())):
        raise AgentDesktopError(
            "OWN_WINDOW", "Vellum's own window would get those keys (ctrl+w would close Vellum).",
            suggestion="Nothing was pressed. Run list-windows and add --app <app_name> for the app you mean, "
                       "for example press ctrl+w --app chrome.")
