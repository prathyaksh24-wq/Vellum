"""Talk to an account's app over its own stdin and stdout, one JSON message per line.

The child's pipes are read on threads (they behave the same on every event loop) and handed to the
event loop. Closing ends the whole process tree: npx and wrapper scripts start children of their own."""
from __future__ import annotations

import asyncio
import json
import os
import re
import signal
import subprocess
import threading
from collections import deque
from typing import Any, Callable

_SECRET_ENV = re.compile(r"(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|DSN|DATABASE_URL)(?:$|_)", re.I)
# Set by a surrounding Claude Code or Codex session; they'd make the app think it is nested.
_SESSION_ENV = re.compile(r"^(?:CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_|CLAUDE_EFFORT|CODEX_(?:SANDBOX|THREAD|INTERNAL))", re.I)


def child_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    """Vellum's environment without its secrets. An app signs in with its own account, so a key saved for
    Vellum must never reach it (it would be billed instead of the plan). ``extra`` is the user's own."""
    env = {k: v for k, v in os.environ.items() if not _SECRET_ENV.search(k) and not _SESSION_ENV.match(k)
           and k.upper() not in {"ANTHROPIC_BASE_URL", "OPENAI_BASE_URL", "VIRTUAL_ENV", "PYTHONPATH", "PYTHONHOME"}}
    env.update(extra or {})
    return env


class AppGone(RuntimeError):
    """The app closed, or couldn't be started."""


class RpcError(RuntimeError):
    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code


class LineProcess:
    def __init__(self, argv: list[str], *, cwd: str, env: dict[str, str], popen: Callable[..., Any] = subprocess.Popen,
                 on_line: Callable[[str], None] | None = None) -> None:
        self._loop = asyncio.get_running_loop()
        self._queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        self._errors: deque[str] = deque(maxlen=40)
        self._back: deque[dict[str, Any] | None] = deque()
        self._write_lock = threading.Lock()
        self._closed = False
        self._on_line = on_line
        try:
            self.proc = popen(argv, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              text=True, encoding="utf-8", errors="replace", start_new_session=os.name != "nt",
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, ValueError) as exc:
            raise AppGone("It couldn't be started.") from exc
        self._err_thread = threading.Thread(target=self._read_errors, daemon=True, name="account-app-err")
        self._err_thread.start()
        threading.Thread(target=self._read, daemon=True, name="account-app-out").start()

    def _emit_line(self, line: str) -> None:
        if self._on_line is None:
            return
        try:
            self._on_line(line)
        except Exception:  # noqa: BLE001 - observer errors never stop pipe reads
            pass

    def _post(self, message: dict[str, Any] | None) -> None:
        try:
            self._loop.call_soon_threadsafe(self._queue.put_nowait, message)
        except RuntimeError:
            pass  # the loop ended first

    def _read(self) -> None:
        try:
            for line in self.proc.stdout:
                try:
                    message = json.loads(line)
                except ValueError:
                    if line.strip():
                        self._emit_line(line.strip())
                    continue
                if isinstance(message, dict):
                    self._post(message)
        except (OSError, ValueError):
            pass
        self._err_thread.join(1)
        self._post(None)

    def _read_errors(self) -> None:
        try:
            for line in self.proc.stderr:
                stripped = line.strip()
                if stripped:
                    self._errors.append(stripped)
                    self._emit_line(stripped)
        except (OSError, ValueError):
            pass

    def last_error(self) -> str:
        # npm's progress notes are not the reason an app stopped.
        lines = [line for line in self._errors if not line.lower().startswith(("npm warn", "npm notice"))]
        chosen = next((line for line in reversed(lines) if "error" in line.lower()), lines[-1] if lines else "")
        return re.sub(r"\x1b\[[0-9;]*m", "", chosen)[:300]

    def _write(self, line: str) -> None:
        with self._write_lock:
            self.proc.stdin.write(line)
            self.proc.stdin.flush()

    async def send(self, message: dict[str, Any]) -> None:
        try:
            await asyncio.to_thread(self._write, json.dumps(message, ensure_ascii=False) + "\n")
        except (OSError, ValueError) as exc:
            raise AppGone(self.last_error() or "It closed unexpectedly.") from exc

    @property
    def alive(self) -> bool:
        return not self._closed and self.proc.poll() is None

    def unget(self, message: dict[str, Any] | None) -> None:
        """Put a message back to be read first: a held app's first word after a quiet spell."""
        self._back.append(message)

    async def receive(self, timeout: float) -> dict[str, Any] | None:
        """The next message, or None once the app has closed. Raises TimeoutError."""
        if self._back:
            message = self._back.popleft()
            if message is None:
                self._back.append(None)
            return message
        message = await asyncio.wait_for(self._queue.get(), timeout)
        if message is None:
            self._queue.put_nowait(None)  # stays closed for every later read
        return message

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self.proc.poll() is None:
            kill_tree(self.proc)


def kill_tree(proc: Any) -> None:
    if os.name == "nt":
        try:
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, timeout=10,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.TimeoutExpired):
            pass
    else:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (OSError, AttributeError):
            pass
    if proc.poll() is None:
        proc.kill()


class RpcPeer:
    """JSON-RPC over a LineProcess. Requests the app makes, and its notifications, arrive from events()."""

    def __init__(self, process: LineProcess, *, version_field: bool = True) -> None:
        self.process = process
        self._version = {"jsonrpc": "2.0"} if version_field else {}
        self._next = 0
        self._waiting: dict[Any, asyncio.Future] = {}
        self._incoming: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        self._front: deque[dict[str, Any]] = deque()  # put back to be read first (a held app's first word after a quiet spell)
        self._pump = asyncio.create_task(self._run())

    async def _run(self) -> None:
        while True:
            try:
                message = await self.process.receive(3600)
            except TimeoutError:
                continue
            if message is None:
                break
            if "method" in message:
                self._incoming.put_nowait(message)
                continue
            waiting = self._waiting.pop(message.get("id"), None)
            if waiting is None or waiting.done():
                continue
            error = message.get("error")
            if isinstance(error, dict):
                detail = error.get("data") if isinstance(error.get("data"), str) else (error.get("data") or {}).get("details") if isinstance(error.get("data"), dict) else ""
                text = str(error.get("message") or "The app reported an error.")
                waiting.set_exception(RpcError(int(error.get("code") or 0), f"{text} {detail}".strip() if detail and str(detail) not in text else text))
            else:
                waiting.set_result(message.get("result") or {})
        gone = AppGone(self.process.last_error() or "It closed unexpectedly.")
        for waiting in self._waiting.values():
            if not waiting.done():
                waiting.set_exception(gone)
        self._waiting.clear()
        self._incoming.put_nowait(None)

    async def start(self, method: str, params: dict[str, Any]) -> asyncio.Future:
        if self._pump.done():
            raise AppGone(self.process.last_error() or "It closed unexpectedly.")
        ident, self._next = self._next, self._next + 1
        future: asyncio.Future = asyncio.get_running_loop().create_future()
        future.add_done_callback(lambda f: f.cancelled() or f.exception())  # never warn about an unread failure
        self._waiting[ident] = future
        await self.process.send({**self._version, "id": ident, "method": method, "params": params})
        return future

    async def call(self, method: str, params: dict[str, Any], timeout: float = 60) -> dict[str, Any]:
        result = await asyncio.wait_for(await self.start(method, params), timeout)
        return result if isinstance(result, dict) else {}

    async def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        await self.process.send({**self._version, "method": method, **({"params": params} if params is not None else {})})

    async def reply(self, ident: Any, result: dict[str, Any]) -> None:
        await self.process.send({**self._version, "id": ident, "result": result})

    async def refuse(self, ident: Any, message: str, code: int = -32601) -> None:
        await self.process.send({**self._version, "id": ident, "error": {"code": code, "message": message}})

    @property
    def closed(self) -> bool:
        return self._pump.done()

    def unget(self, message: dict[str, Any]) -> None:
        self._front.append(message)

    async def incoming(self, timeout: float) -> dict[str, Any] | None:
        if self._front:
            return self._front.popleft()
        message = await asyncio.wait_for(self._incoming.get(), timeout)
        if message is None:
            self._incoming.put_nowait(None)
        return message

    def post(self, message: dict[str, Any]) -> None:
        self._incoming.put_nowait(message)

    def drain(self) -> list[dict[str, Any]]:
        out = []
        while not self._incoming.empty():
            message = self._incoming.get_nowait()
            if message is None:
                self._incoming.put_nowait(None)
                break
            out.append(message)
        return out

    def close_now(self) -> None:
        """Close without waiting: for an app kept open between replies, closed from ordinary code."""
        self._pump.cancel()
        self.process.close()

    async def close(self) -> None:
        self._pump.cancel()
        await asyncio.gather(self._pump, return_exceptions=True)
        await asyncio.to_thread(self.process.close)
