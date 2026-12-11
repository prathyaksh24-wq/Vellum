"""Run one bot turn on Claude Code or Codex and stream its reply.

The bot's identity and instructions go in as Claude Code's appended system prompt, or at the start of
Codex's first prompt in a thread. Each Vellum thread keeps one app session (resumed on later turns),
so the app remembers the conversation the way it does in its own window. Each bot works in its own
folder in Vellum's workspace. "Ask before acting" maps to Claude Code's default permission mode and
Codex's read-only sandbox; "Full" to acceptEdits and workspace-write. Approach after OpenMausBot's
drivers (Apache-2.0).

The CLI runs in a worker thread (subprocess pipes work the same on every event loop), and the
process is killed when the reader stops, e.g. when the user stops the turn or closes the chat.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import subprocess
import threading
from pathlib import Path
from typing import Any, AsyncIterator, Callable

from agent.cli_engines.detect import engine_models, find_binary

_LOGGER = logging.getLogger(__name__)
IDLE_TIMEOUT = 15 * 60
# The Codex model that worked after the account refused Codex's own default (kept with the sessions).
_FALLBACK_KEY = ("_engine", "codex-model")
_sessions_lock = threading.Lock()


def workspace_dir(bot_id: str) -> Path:
    from agent.desktop_runtime import workspace_root
    folder = workspace_root() / "data" / "bots" / bot_id / "workspace"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def bot_workdir(bot_id: str) -> Path:
    """Where the bot runs its shell and file tools: the working folder chosen in its Access settings, or its
    own folder (which also holds its MEMORY.md)."""
    try:
        from agent.bots.settings import settings_store
        chosen = str(settings_store().get(bot_id).get("folder") or "").strip()
    except Exception:  # noqa: BLE001 - unreadable settings fall back to the bot's own folder
        chosen = ""
    if chosen and Path(chosen).expanduser().is_dir():
        return Path(chosen).expanduser()
    return workspace_dir(bot_id)


def _sessions_path() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root() / "data" / "bots" / "engine_sessions.json"


def get_session(bot_id: str, thread_id: str, engine: str, path: Path | None = None) -> str | None:
    with _sessions_lock:
        try:
            data = json.loads((path or _sessions_path()).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
    entry = data.get(f"{bot_id}:{thread_id}") if isinstance(data, dict) else None
    return entry.get("session") if isinstance(entry, dict) and entry.get("engine") == engine else None


def set_session(bot_id: str, thread_id: str, engine: str, session: str, path: Path | None = None) -> None:
    target = path or _sessions_path()
    with _sessions_lock:
        try:
            data = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        data[f"{bot_id}:{thread_id}"] = {"engine": engine, "session": session}
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
        os.replace(tmp, target)


def claude_argv(binary: str, persona: str, approval: str, session: str | None, model: str | None = None) -> list[str]:
    argv = [binary, "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
            "--permission-mode", "acceptEdits" if approval == "full" else "default"]
    if model:
        argv += ["--model", model]
    if persona:
        argv += ["--append-system-prompt", persona]
    if session:
        argv += ["--resume", session]
    return argv


def codex_argv(binary: str, workdir: Path, approval: str, session: str | None, model: str | None = None) -> list[str]:
    sandbox = "workspace-write" if approval == "full" else "read-only"
    common = ["--json", "--skip-git-repo-check", "-c", f'sandbox_mode="{sandbox}"', *(["-m", model] if model else [])]
    if session:
        return [binary, "exec", "resume", session, *common, "-"]
    return [binary, "exec", *common, "-C", str(workdir), "--sandbox", sandbox, "-"]


class ClaudeParser:
    """Claude Code stream-json lines -> ('text', delta) | ('session', id) | ('error', message)."""

    def __init__(self) -> None:
        self.streamed = False

    def feed(self, event: dict[str, Any]) -> list[tuple[str, str]]:
        kind, out = event.get("type"), []
        if event.get("session_id") and kind in ("system", "result"):
            out.append(("session", str(event["session_id"])))
        if kind == "stream_event":
            inner = event.get("event") or {}
            delta = inner.get("delta") or {}
            if inner.get("type") == "content_block_delta" and delta.get("type") == "text_delta" and delta.get("text"):
                self.streamed = True
                out.append(("text", delta["text"]))
        elif kind == "assistant" and not self.streamed:
            for block in (event.get("message") or {}).get("content") or []:
                if isinstance(block, dict) and block.get("type") == "text" and block.get("text"):
                    out.append(("text", block["text"]))
        elif kind == "assistant":
            # A new assistant message (after a tool call) starts on its own paragraph.
            self.streamed = True
        elif kind == "result" and event.get("is_error"):
            out.append(("error", str(event.get("result") or "Claude Code stopped with an error.")))
        return out


class CodexParser:
    """Codex exec --json lines -> ('text', text) | ('session', id) | ('error', message)."""

    def __init__(self) -> None:
        self.messages = 0

    def feed(self, event: dict[str, Any]) -> list[tuple[str, str]]:
        kind, out = event.get("type"), []
        if kind == "thread.started" and event.get("thread_id"):
            out.append(("session", str(event["thread_id"])))
        elif kind == "item.completed":
            item = event.get("item") or {}
            if item.get("type") in ("agent_message", "assistant_message") and item.get("text"):
                out.append(("text", ("\n\n" if self.messages else "") + item["text"]))
                self.messages += 1
        elif kind in ("turn.failed", "error"):
            error = event.get("error") if isinstance(event.get("error"), dict) else {}
            out.append(("error", str(error.get("message") or event.get("message") or "Codex stopped with an error.")))
        return out


async def stream_turn(engine: str, bot: dict[str, Any], message: str, thread_id: str, persona: str,
                      *, popen: Callable[..., Any] = subprocess.Popen) -> AsyncIterator[tuple[str, str]]:
    """Yields ('text', delta), ('note', message), ('error', message) and finally ('done', full_text).

    When Codex refuses the model its own config picks (a ChatGPT plan can't use every model), the turn
    is tried once more on the first model Codex lists for this account, and the reply says so. That model
    is remembered, so later turns use it straight away and say nothing until it stops working too."""
    explicit = bot.get("model") or None
    remembered = None if explicit or engine != "codex" else get_session(*_FALLBACK_KEY, "codex")
    model = explicit or remembered
    retry_model = None
    async for kind, value in _stream_once(engine, bot, message, thread_id, persona, model, popen):
        if kind == "error" and engine == "codex" and not explicit and "not supported" in value.lower():
            listed = [m["id"] for m in engine_models("codex") if m["id"] != model]
            retry_model = listed[0] if listed else None
            if retry_model:
                break
        yield kind, value
    if retry_model:
        yield ("note", f"Your Codex default model isn't available on this account, so this reply uses {retry_model}.")
        ok = False
        async for kind, value in _stream_once(engine, bot, message, thread_id, persona, retry_model, popen, fresh=True):
            ok = ok or kind == "text"
            yield kind, value
        if ok:
            set_session(*_FALLBACK_KEY, "codex", retry_model)


async def _stream_once(engine: str, bot: dict[str, Any], message: str, thread_id: str, persona: str, model: str | None,
                       popen: Callable[..., Any], *, fresh: bool = False) -> AsyncIterator[tuple[str, str]]:
    binary = find_binary(engine)
    if not binary:
        yield ("error", f"{'Claude Code' if engine == 'claude' else 'Codex'} isn't installed on this computer.")
        yield ("done", "")
        return
    workdir = bot_workdir(bot["id"])
    approval = bot.get("approval") or "ask"
    session = None if fresh else get_session(bot["id"], thread_id, engine)
    if engine == "claude":
        argv, prompt, parser = claude_argv(binary, persona, approval, session, model), message, ClaudeParser()
    else:
        argv, parser = codex_argv(binary, workdir, approval, session, model), CodexParser()
        prompt = message if session or not persona else f"{persona}\n\n---\n\n{message}"
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue = asyncio.Queue()
    try:
        proc = popen(argv, cwd=str(workdir), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                     text=True, encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except OSError:
        _LOGGER.warning("Couldn't start %s for a bot turn.", engine, exc_info=True)
        yield ("error", f"Couldn't start {'Claude Code' if engine == 'claude' else 'Codex'}. Check that it's installed, then try again.")
        yield ("done", "")
        return

    def pump() -> None:
        try:
            proc.stdin.write(prompt)
            proc.stdin.close()
        except OSError:
            pass
        for line in proc.stdout:
            loop.call_soon_threadsafe(queue.put_nowait, ("line", line))
        err = proc.stderr.read() if proc.stderr else ""
        loop.call_soon_threadsafe(queue.put_nowait, ("exit", (proc.wait(), err)))

    threading.Thread(target=pump, daemon=True, name=f"bot-{engine}").start()
    text, errors = [], []
    try:
        while True:
            kind, value = await asyncio.wait_for(queue.get(), timeout=IDLE_TIMEOUT)
            if kind == "exit":
                code, err = value
                if code and not text and not errors:
                    errors.append((err or "").strip().splitlines()[-1][:300] if (err or "").strip() else f"{engine} exited with code {code}.")
                break
            try:
                event = json.loads(value)
            except ValueError:
                continue
            for out_kind, out_value in parser.feed(event if isinstance(event, dict) else {}):
                if out_kind == "session":
                    set_session(bot["id"], thread_id, engine, out_value)
                elif out_kind == "text":
                    text.append(out_value)
                    yield ("text", out_value)
                elif out_kind == "error":
                    errors.append(out_value)
    except asyncio.TimeoutError:
        errors.append(f"{engine} stopped answering.")
    finally:
        if proc.poll() is None:
            proc.kill()
    for error in dict.fromkeys(errors):
        yield ("error", error)
    yield ("done", "".join(text))
