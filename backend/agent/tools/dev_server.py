"""Development servers the agent starts for the user and shows in the built-in browser.

A server is a terminal command that keeps running, so starting one follows the same
approval the user picked for terminal commands. Servers stop when asked, or with Vellum.
"""

from __future__ import annotations

import atexit
import json
import os
import re
import socket
import subprocess
import threading
import time
from typing import Any, Literal
from urllib.parse import urlsplit
from uuid import uuid4

from langchain_core.tools import tool

from agent.app_actions.terminal_commands import (
    TerminalCommandError,
    _argv,
    _Capture,
    _kill_tree,
    _read_stream,
    confirmation_message,
    normalize_arguments,
)

MAX_SERVERS = 4
START_TIMEOUT_SECONDS = 60
_URL = re.compile(r"https?://(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d{2,5})?(?:/[^\s'\"<>)\]]*)?", re.IGNORECASE)


def find_url(output: str) -> str:
    """The first local address a server printed, as an address a browser can open."""
    match = _URL.search(output)
    if match is None:
        return ""
    return re.sub(r"://(?:0\.0\.0\.0|\[::1?\])", "://localhost", match.group(0)).rstrip(".,;")


def _answers(port: int) -> bool:
    for host in ("127.0.0.1", "::1"):
        try:
            with socket.create_connection((host, port), timeout=0.5):
                return True
        except OSError:
            continue
    return False


class DevServer:
    def __init__(self, arguments: dict[str, Any]) -> None:
        self.id = uuid4().hex[:8]
        self.command, self.cwd = arguments["command"], arguments["cwd"]
        self.url = ""
        self.capture = _Capture()
        self.process = subprocess.Popen(
            _argv(arguments["shell"], self.command), cwd=self.cwd, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            # BROWSER=none: the page belongs in Vellum's browser, not a new window elsewhere.
            env={**os.environ, "PYTHONUNBUFFERED": "1", "PYTHONIOENCODING": "utf-8", "NO_COLOR": "1", "BROWSER": "none"},
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0,
            start_new_session=os.name != "nt",
        )
        for name, pipe in (("stdout", self.process.stdout), ("stderr", self.process.stderr)):
            threading.Thread(target=_read_stream, args=(pipe, name, self.capture), daemon=True).start()

    @property
    def running(self) -> bool:
        return self.process.poll() is None

    def view(self) -> dict[str, Any]:
        return {"server_id": self.id, "command": self.command, "cwd": self.cwd, "url": self.url,
                "status": "running" if self.running else "stopped"}

    def wait_until_ready(self, port: int, stop: threading.Event | None = None, on_output=None) -> bool:
        deadline, shown = time.monotonic() + START_TIMEOUT_SECONDS, 0
        while time.monotonic() < deadline and self.running and not (stop and stop.is_set()):
            if on_output and self.capture.version != shown:
                shown = self.capture.version
                on_output(self.capture.live())
            url = f"http://localhost:{port}/" if port else find_url(self.capture.live())
            parsed = urlsplit(url) if url else None
            if parsed and _answers(parsed.port or (443 if parsed.scheme == "https" else 80)):
                # Something else may already own the port; a server that could not bind exits at once.
                time.sleep(0.3)
                if self.running:
                    self.url = url
                    return True
            time.sleep(0.25)
        return False

    def stop(self) -> None:
        if not self.running:
            return
        _kill_tree(self.process)
        # Killing returns before the tree is gone: "stopped" means its address no longer answers.
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass
        port, deadline = urlsplit(self.url).port, time.monotonic() + 3
        while port and _answers(port) and time.monotonic() < deadline:
            time.sleep(0.05)


_SERVERS: dict[str, DevServer] = {}
_LOCK = threading.Lock()


@atexit.register
def stop_all() -> None:
    with _LOCK:
        servers = list(_SERVERS.values())
        _SERVERS.clear()
    for server in servers:
        server.stop()


def _open_in_browser(url: str) -> bool:
    """Show the running site beside the chat and leave it loaded for the step's picture."""
    from agent.mcp.browser_runtime import browser_session

    try:
        status = browser_session("status")
        if not status.available or not status.preferences.agent_enabled:
            return False
        browser_session("agent_open")
        if browser_session("permission", {"url": url}).get("permission") == "block":
            return False
        browser_session("control", {"operation": "new_tab", "url": url})
        browser_session("agent_open")
        for _ in range(20):
            active = next((tab for tab in browser_session("status").tabs if tab.active), None)
            if active and active.url.startswith("http") and not active.loading:
                time.sleep(0.5)
                return True
            time.sleep(0.25)
        return True
    except Exception:
        return False


def _start(command: str, cwd: str, port: int) -> dict[str, Any]:
    from agent.app_actions.terminal_commands import command_runs
    from agent.observability.activity import emit_activity
    from agent.terminal.approval import runs_without_asking
    from agent.tools.app_actions import _SESSION
    from agent.tools.terminal_command import _ask, _user_can_answer

    arguments = normalize_arguments({"command": command, "cwd": cwd})
    with _LOCK:
        for key in [key for key, server in _SERVERS.items() if not server.running]:
            _SERVERS.pop(key)
        existing = next((server for server in _SERVERS.values()
                         if server.command == arguments["command"] and server.cwd == arguments["cwd"] and server.url), None)
        full = len(_SERVERS) >= MAX_SERVERS
    if existing:
        return {**existing.view(), "reused": True, "opened_in_browser": _open_in_browser(existing.url)}
    if full:
        return {"status": "failed", "message": f"{MAX_SERVERS} servers are already running. Stop one first."}
    if port and _answers(port):
        return {"status": "failed", "message": f"Port {port} is already in use. Choose another port."}
    allowed = runs_without_asking(arguments["command"])
    if not allowed and not _user_can_answer():
        return {"status": "denied", "message": "Starting a server needs the user's approval, and they are not here to give it."}
    context = getattr(_SESSION.get(), "context", None)
    conversation_id = str(getattr(context, "invocation_conversation_id", "") or "")
    item_id = "terminal-" + uuid4().hex

    def show(phase: str, status: str = "in_progress", **extra) -> None:
        emit_activity("terminal_command", "dev_server", item_id=item_id, label="Starting a server", status=status,
                      command=arguments["command"], cwd=arguments["cwd"], shell=arguments["shell"], phase=phase, **extra)

    with command_runs().track(conversation_id) as stop:
        if not allowed:
            show("approval")
            decision = _ask(confirmation_message(arguments), arguments, conversation_id, stop)
            if decision != "approved":
                show("denied" if decision == "denied" else "expired", status="cancelled")
                return {"status": "denied", "message": "The user did not approve this, so nothing started. Do not retry it unless they ask."}
        if stop.is_set():
            return {"status": "stopped", "message": "The user stopped the reply, so nothing started."}
        show("running")
        try:
            server = DevServer(arguments)
        except OSError as exc:
            show("finished", status="failed", output=str(exc))
            return {"status": "failed", "message": f"The server could not start: {exc}"}
        ready = server.wait_until_ready(port, stop, lambda text: show("running", output=text))
    log = server.capture.live()
    if not ready:
        exited = None if server.running else server.process.returncode
        server.stop()
        show("finished", status="cancelled" if stop.is_set() else "failed", output=log)
        return {"status": "failed", "exit_code": exited, "log": log[-4000:],
                "message": "The server exited before it was ready." if exited is not None
                else f"No page answered within {START_TIMEOUT_SECONDS} seconds. If it uses a fixed port, pass it as port."}
    with _LOCK:
        _SERVERS[server.id] = server
    show("finished", status="completed", output=(log.rstrip() + f"\n\nRunning at {server.url}").strip())
    return {**server.view(), "opened_in_browser": _open_in_browser(server.url), "log": log[-2000:]}


@tool
def dev_server(
    action: Literal["start", "stop", "logs", "list"] = "list",
    command: str = "",
    cwd: str = "",
    port: int = 0,
    server_id: str = "",
) -> str:
    """Start, stop and read the logs of a local development server, and show it in Vellum's browser.

    Use this, not run_command, for anything that keeps running: `npm run dev`, `vite`,
    `python -m http.server 8080`, `uvicorn app:app`. action="start" needs `command` and an
    absolute `cwd`; pass `port` when the server does not print its address. Vellum asks for
    approval itself, waits until the site answers, opens it in the browser beside the chat
    and puts a screenshot in the reply. Then use the browser to check the page works.
    action="logs" returns a server's recent output, "stop" ends it ("stop" with no server_id
    ends the only one running), "list" shows what is running.
    """
    try:
        if action == "start":
            if not 0 <= port <= 65535:
                return json.dumps({"status": "failed", "message": "Choose a port between 1 and 65535."})
            return json.dumps(_start(command, cwd, port), ensure_ascii=False)
        with _LOCK:
            servers = list(_SERVERS.values())
        if action == "list":
            return json.dumps({"servers": [server.view() for server in servers]}, ensure_ascii=False)
        chosen = next((server for server in servers if server.id == server_id), None)
        if chosen is None and not server_id and len(servers) == 1:
            chosen = servers[0]
        if chosen is None:
            return json.dumps({"status": "failed", "message": "Choose a running server.", "servers": [server.view() for server in servers]})
        if action == "logs":
            return json.dumps({**chosen.view(), "log": chosen.capture.live()}, ensure_ascii=False)
        chosen.stop()
        with _LOCK:
            _SERVERS.pop(chosen.id, None)
        return json.dumps({**chosen.view(), "status": "stopped"}, ensure_ascii=False)
    except TerminalCommandError as exc:
        return json.dumps({"status": "failed", "message": str(exc)})
