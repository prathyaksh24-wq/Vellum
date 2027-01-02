"""How Vellum talks to each account's own app, as T3 Code does: Claude through Claude Code's stream-JSON
control protocol, Codex through `codex app-server`, everything else through the Agent Client Protocol (ACP).

Each protocol has a ``probe`` (signed in? which models?) and a ``turn`` (one reply, streamed). The app signs
in and calls its provider itself; Vellum never reads or uses its tokens. What the app wants to change on this
computer is asked through ``Turn.ask``, following the composer's approval setting (ask, auto, full)."""
from __future__ import annotations

import asyncio
import contextlib
import json
import re
import shlex
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Awaitable, Callable

from agent.cli_engines.plans import ClaudePlan
from agent.cli_engines.process import AppGone, LineProcess, RpcError, RpcPeer
from agent.contracts.ai_providers import AccountAuth
from agent.tools.task_plan import plan_steps

IDLE_SECONDS = 15 * 60
PROBE_SECONDS = 45
CLIENT = {"name": "vellum", "title": "Vellum", "version": "1.0.0"}
EFFORT_LABELS = {"none": "None", "minimal": "Minimal", "low": "Low", "medium": "Medium", "high": "High",
                 "xhigh": "Extra High", "max": "Max", "ultra": "Ultra"}
Event = tuple[str, Any]
Ask = Callable[[str, dict[str, Any]], Awaitable[bool]]
Question = Callable[[dict[str, Any]], Awaitable["str | None"]]  # {question, header, options} -> the answer, or None


@dataclass
class App:
    """The program to start for an account: its command, extra arguments and environment."""
    command: list[str]
    env: dict[str, str]
    cwd: str
    launch_args: list[str] = field(default_factory=list)
    driver: str = ""
    auth_method: str = ""


@dataclass
class Turn:
    app: App
    model: str
    prompt: Callable[[bool], str]  # given whether the app resumed its own session
    ask: Ask
    effort: str = ""
    persona: str = ""
    session: str = ""
    access: str = "ask"
    images: list[tuple[str, str]] = field(default_factory=list)  # (mime type, base64)
    mcp: dict[str, str] | None = None  # {"url", "token"}: Vellum's own tools
    allowed: set[tuple[str, str]] = field(default_factory=set)  # commands the user already said yes to
    hold: str = ""  # keep the app open after this reply under this key (one per account and chat)
    folders: tuple[str, ...] = ()  # folders the user added to the chat besides its own
    question: Question | None = None  # asks the user in their chat, with the options as buttons
    steers: Callable[[], list[dict[str, str]]] | None = None  # takes what the user sent while this reply runs ({id, text})
    leftover: list[dict[str, str]] = field(default_factory=list)  # steers that couldn't join the running reply

    def allows(self, kind: str) -> bool:
        return self.access == "full" or kind == "read" or (self.access == "auto" and kind == "edit")


@dataclass
class Probe:
    auth: AccountAuth
    models: list[dict[str, Any]] = field(default_factory=list)
    message: str = ""
    version: str = ""
    sign_in: list[dict[str, Any]] = field(default_factory=list)  # ACP sign-in methods


def effort_options(values: list[str]) -> list[dict[str, str]]:
    return [{"id": v, "label": EFFORT_LABELS.get(v, v[:1].upper() + v[1:])} for v in values]


def _clip(value: Any, limit: int = 4000) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    return text[:limit] + ("…" if len(text) > limit else "")


class _Paragraphs:
    """Separate one message from the next with a blank line, as the app's own window does."""

    def __init__(self) -> None:
        self._last: Any = None
        self._any = False

    def add(self, block: Any, delta: str) -> str:
        gap = "\n\n" if self._any and block != self._last else ""
        self._last, self._any = block, True
        return gap + delta


# ---------------------------------------------------------------- Claude Code

_CLAUDE_READ = {"Read", "Glob", "Grep", "LS", "WebSearch", "WebFetch", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "Task", "Agent", "Skill", "ToolSearch", "NotebookRead"}
_CLAUDE_EDIT = {"Edit", "Write", "MultiEdit", "NotebookEdit"}


def claude_tool_kind(name: str) -> str:
    if name in _CLAUDE_READ or name.startswith("mcp__vellum__"):
        return "read"
    return "edit" if name in _CLAUDE_EDIT else "run"


def _claude_argv(app: App, *extra: str) -> list[str]:
    return [*app.command, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--permission-prompt-tool", "stdio", *extra, *app.launch_args]



CODEX_OWN_BROWSERS = ("browser@openai-bundled", "unified-computer-use@openai-bundled")

async def claude_probe(app: App) -> Probe:
    process = LineProcess(_claude_argv(app), cwd=app.cwd, env=app.env)
    try:
        await process.send({"type": "control_request", "request_id": "init", "request": {"subtype": "initialize"}})
        while True:
            message = await process.receive(PROBE_SECONDS)
            if message is None:
                raise AppGone(process.last_error() or "Claude Code closed before answering.")
            if message.get("type") == "control_response":
                break
    finally:
        await asyncio.to_thread(process.close)
    response = message.get("response") or {}
    if response.get("subtype") == "error":
        raise AppGone(str(response.get("error") or "Claude Code reported an error."))
    return claude_probe_result(response.get("response") or {})


def claude_probe_result(body: dict[str, Any]) -> Probe:
    account = body.get("account") or {}
    default = next((m.get("resolvedModel") for m in body.get("models") or [] if m.get("value") == "default"), None)
    models, seen = [], set()
    for entry in body.get("models") or []:
        slug = str(entry.get("resolvedModel") or entry.get("value") or "")
        if entry.get("value") == "default" or not slug or slug in seen:
            continue
        seen.add(slug)
        name = str(entry.get("displayName") or slug)
        models.append({"slug": slug, "name": name if name.casefold().startswith("claude") else f"Claude {name}",
                       "description": str(entry.get("description") or ""),
                       "efforts": effort_options([str(e) for e in entry.get("supportedEffortLevels") or []]), "default_effort": "",
                       "is_default": slug == default, "legacy": bool(entry.get("overflow"))})
    plan = str(account.get("subscriptionType") or "")
    label = f"{plan} Subscription" if plan else "API key" if account.get("apiKeySource") not in (None, "", "none") else ""
    signed_in = bool(account.get("email") or label)
    return Probe(AccountAuth(status="authenticated" if signed_in else "unauthenticated", email=str(account.get("email") or ""), label=label), models)


# An account's app stays open between the replies of a chat, as T3 Code keeps its provider sessions (Claude Code,
# Codex and ACP agents). The next reply goes to the same process, so it starts faster and keeps its own state. Work the
# app left running in the background (a long test run, a dev server, an image still being made) keeps going after
# the reply ends, and when it finishes the app may answer again by itself (a "wake"). Each protocol says what its
# background work is; the rest is shared. The app closes after a quiet spell, when the reply's settings change, or
# when a reply is stopped.
# T3 Code's timers: an idle app that can resume its session closes after 2 minutes, one that can't after 30;
# background work keeps it open for up to 4 hours.
HOLD_IDLE_SECONDS = 120
HOLD_UNRESUMABLE_SECONDS = 30 * 60
HOLD_BACKGROUND_SECONDS = 4 * 3600
INTERRUPT_SECONDS = 8  # Stop asks the app to end its turn; one that hasn't within this long is closed
WAKE_START_SECONDS = 45  # a word from the app that doesn't begin a reply within this long isn't one
# "…moved to the background (ID: bg0zrp7i3)", "Command running in background with ID: b12": Claude Code's own words.
_BACKGROUND_ID = re.compile(r"\bbackground\b[^\n]{0,80}?\bID:?\s*\(?([A-Za-z0-9_-]{3,})", re.I)


@dataclass
class _Held:
    link: Any  # Claude Code: its LineProcess. Codex: the RpcPeer over its app-server.
    signature: tuple
    cleanup: contextlib.ExitStack
    turn: Turn
    tasks: dict[str, str] = field(default_factory=dict)  # background work id -> what it is
    busy: bool = False
    taken: asyncio.Event = field(default_factory=asyncio.Event)
    protocol: str = "claude"
    thread: str = ""  # Codex: the app's own thread for this chat
    extra: dict[str, Any] = field(default_factory=dict)  # ACP: what the agent can do, and how it picks models
    resumable: bool = True  # can pick its session up again after closing (sets how long it stays open idle)

    @property
    def process(self) -> LineProcess:
        return self.link.process if isinstance(self.link, RpcPeer) else self.link

    @property
    def alive(self) -> bool:
        return self.process.alive and not (isinstance(self.link, RpcPeer) and self.link.closed)

    async def receive(self, timeout: float) -> dict[str, Any] | None:
        return await (self.link.incoming(timeout) if isinstance(self.link, RpcPeer) else self.link.receive(timeout))

    def unget(self, message: dict[str, Any]) -> None:
        self.link.unget(message)

    def wakes(self, message: dict[str, Any]) -> bool:
        """Whether a word from the idle app begins something the chat should hear."""
        if self.protocol == "acp":
            return False  # ACP agents only answer prompts: nothing they say between replies begins one
        if self.protocol != "codex":
            return True  # Claude Code only speaks between replies to answer again
        params = message.get("params") or {}
        if "id" in message or message.get("method") == "turn/started":
            return params.get("threadId") in (None, self.thread)
        item = params.get("item") or {}
        return message.get("method") == "item/completed" and str(item.get("id")) in self.tasks

    def close(self) -> None:
        self.taken.set()
        if isinstance(self.link, RpcPeer):
            self.link.close_now()
        else:
            self.link.close()
        self.cleanup.close()


_HELD: dict[str, _Held] = {}
_LOST: dict[str, list[str]] = {}  # background work that ended because its app closed, until the chat is told


def release(key: str) -> None:
    """Close the app held for ``key``: its background work ends with it (T3 Code's background_work.lost)."""
    held = _HELD.pop(key, None)
    if held is not None:
        if held.tasks and held.alive:
            _LOST[key] = list(held.tasks.values())
        held.close()
        from agent.cli_engines import vellum_tools
        vellum_tools.release(key)


def release_all() -> None:
    for key in list(_HELD):
        release(key)


def take_lost(key: str) -> list[str]:
    """Background work that ended unfinished because the app held for ``key`` closed; told once."""
    return _LOST.pop(key, [])


def background(key: str) -> list[str]:
    """What the app held for ``key`` is still doing in the background."""
    held = _HELD.get(key)
    return list(held.tasks.values()) if held is not None and held.alive else []


def held_open(key: str) -> bool:
    held = _HELD.get(key)
    return held is not None and held.alive


async def _take(turn: Turn, protocol: str, signature: tuple) -> _Held | None:
    """The app already open for this chat, when this reply can go to it; else None (any other is closed)."""
    held = _HELD.get(turn.hold) if turn.hold else None
    waited = 0.0
    while held is not None and held.busy and held.alive and waited < IDLE_SECONDS:
        await asyncio.sleep(0.25)  # the app is still answering by itself: this reply goes next, not over it
        waited += 0.25
        held = _HELD.get(turn.hold)
    if held is not None and (held.busy or not held.alive or held.protocol != protocol or not turn.session
                             or (held.thread and held.thread != turn.session) or held.signature != signature):
        release(turn.hold)
        held = None
    if held is not None:
        held.taken.set()  # a wait for a wake lets go: this reply takes the app
        held.taken = asyncio.Event()
    return held


def _keep(turn: Turn, held: _Held) -> None:
    held.turn, held.busy = turn, True
    if turn.hold:
        _HELD[turn.hold] = held


async def _finish(turn: Turn, held: _Held, finished: bool) -> None:
    """After a reply. Stopped, the app is asked to end its turn and stays open with its background work, as T3
    Code interrupts a turn; an app that doesn't end it in time, or broke, is closed."""
    kept = _HELD.get(turn.hold) is held if turn.hold else False
    if not finished and kept and held.alive:
        try:
            finished = await asyncio.wait_for(_interrupt(held), INTERRUPT_SECONDS)
        except BaseException:  # noqa: BLE001 - it could not be stopped cleanly: close it
            finished = False
    held.busy = False
    if not finished or not kept:
        if kept:
            release(turn.hold)
        else:
            held.close()


async def _interrupt(held: _Held) -> bool:
    """Ask the app to end the turn it is in, and read until it has. True once it did."""
    if held.protocol == "claude":
        await held.process.send({"type": "control_request", "request_id": "interrupt", "request": {"subtype": "interrupt"}})
        ended = lambda m: m.get("type") == "result"  # noqa: E731
    elif held.protocol == "codex":
        if held.extra.get("turn_id"):
            await held.link.start("turn/interrupt", {"threadId": held.thread, "turnId": held.extra["turn_id"]})
        ended = lambda m: m.get("method") == "turn/completed" and (m.get("params") or {}).get("threadId") in (None, held.thread)  # noqa: E731
    else:
        await held.link.notify("session/cancel", {"sessionId": held.thread})
        ended = lambda m: m.get("method") == _PROMPT_DONE  # noqa: E731
    while True:
        message = await held.receive(INTERRUPT_SECONDS)
        if message is None:
            return False
        if "id" in message and "method" in message and isinstance(held.link, RpcPeer):
            await held.link.refuse(message["id"], "The turn was stopped.")  # a question asked as it stopped
            continue
        if ended(message):
            return True


async def wait_wake(key: str) -> bool:
    """Wait until the app held for ``key`` begins something by itself. False once it closed, stayed quiet too long
    (then it is closed), or the next reply in the chat took it."""
    held = _HELD.get(key)
    if held is None or held.busy or not held.alive:
        return False
    loop = asyncio.get_running_loop()
    deadline = loop.time() + (HOLD_BACKGROUND_SECONDS if held.tasks else HOLD_IDLE_SECONDS if held.resumable else HOLD_UNRESUMABLE_SECONDS)
    while True:
        left = deadline - loop.time()
        if left <= 0:
            if _HELD.get(key) is held and not held.busy:
                release(key)
            return False
        receive = asyncio.ensure_future(held.receive(left))
        taken = asyncio.ensure_future(held.taken.wait())
        try:
            await asyncio.wait({receive, taken}, return_when=asyncio.FIRST_COMPLETED)
        finally:
            for waiter in (receive, taken):
                if not waiter.done():
                    waiter.cancel()
            await asyncio.gather(receive, taken, return_exceptions=True)
        if receive.cancelled():
            return False
        try:
            message = receive.result()
        except TimeoutError:
            continue
        if message is None or _HELD.get(key) is not held:
            if _HELD.get(key) is held:
                release(key)
            return False
        if not held.wakes(message):
            continue  # Codex's idle chatter (rate limits, token counts): nothing for the chat
        held.unget(message)
        if held.busy or taken.done() and not taken.cancelled():
            return False  # a reply took it at the same moment: the message is its to read
        held.busy = True
        return True


async def wake(key: str, ask: Ask) -> AsyncIterator[Event]:
    """What the held app began by itself, after wait_wake said it did."""
    held = _HELD.get(key)
    if held is None:
        return
    import dataclasses
    turn = held.turn = dataclasses.replace(held.turn, ask=ask, images=[], hold=key)
    finished = False
    try:
        events = _codex_events(held, turn, wake=True) if held.protocol == "codex" else _claude_events(held, turn, wake=True)
        async for event in events:
            yield event
        finished = True
    finally:
        await _finish(turn, held, finished)


def _claude_signature(turn: Turn) -> tuple:
    return (tuple(turn.app.command), tuple(turn.app.launch_args), turn.app.cwd, turn.model, turn.effort, turn.persona, turn.access,
            (turn.mcp or {}).get("token", ""), turn.folders)


def _claude_spawn(turn: Turn) -> tuple[LineProcess, contextlib.ExitStack]:
    extra = ["--include-partial-messages", "--permission-mode", "acceptEdits" if turn.access in ("auto", "full") else "default"]
    if turn.model:
        extra += ["--model", turn.model]
    if turn.effort:
        extra += ["--effort", turn.effort]
    if turn.persona:
        extra += ["--append-system-prompt", turn.persona]
    if turn.session:
        extra += ["--resume", turn.session]
    for folder in turn.folders:
        extra += ["--add-dir", folder]
    cleanup = contextlib.ExitStack()
    try:
        if turn.mcp:
            # In a file, not on the command line: other programs can read a running command's arguments.
            folder = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="vellum-mcp-", ignore_cleanup_errors=True)))
            config = folder / "mcp.json"
            config.write_text(json.dumps({"mcpServers": {"vellum": {"type": "http", "url": turn.mcp["url"],
                              "headers": {"Authorization": f"Bearer {turn.mcp['token']}"}}}}), encoding="utf-8")
            extra += ["--mcp-config", str(config)]
        return LineProcess(_claude_argv(turn.app, *extra), cwd=turn.app.cwd, env=turn.app.env), cleanup
    except BaseException:
        cleanup.close()
        raise


_STEER_SLICE = 0.5


async def _receive(get: Callable[[float], Awaitable[Any]], timeout: float, turn: Turn | None) -> tuple[list[dict[str, str]], Any]:
    """The app's next message, or, first, anything the user sent meanwhile (steers): ([steers], None) or ([], message).
    Raises TimeoutError after ``timeout`` with neither."""
    if turn is None or turn.steers is None:
        return [], await get(timeout)
    waited = 0.0
    while True:
        taken = turn.steers()
        if taken:
            return taken, None
        try:
            return [], await get(min(_STEER_SLICE, max(0.01, timeout - waited)))
        except TimeoutError:
            waited += _STEER_SLICE
            if waited >= timeout:
                raise


async def claude_turn(turn: Turn) -> AsyncIterator[Event]:
    signature = _claude_signature(turn)
    held = await _take(turn, "claude", signature)
    fresh = held is None
    if held is None:
        process, cleanup = _claude_spawn(turn)
        held = _Held(process, signature, cleanup, turn)
    _keep(turn, held)
    finished = False
    try:
        if fresh:
            await held.process.send({"type": "control_request", "request_id": "init", "request": {"subtype": "initialize"}})
        content: list[dict[str, Any]] = [{"type": "image", "source": {"type": "base64", "media_type": mime, "data": data}} for mime, data in turn.images]
        content.append({"type": "text", "text": turn.prompt(bool(turn.session))})
        await held.process.send({"type": "user", "session_id": "", "parent_tool_use_id": None, "message": {"role": "user", "content": content}})
        async for event in _claude_events(held, turn):
            yield event
        finished = True
    finally:
        await _finish(turn, held, finished)


async def _claude_events(held: _Held, turn: Turn, *, wake: bool = False) -> AsyncIterator[Event]:
    process = held.process
    paragraphs, block, streamed, plan, editing = _Paragraphs(), 0, False, ClaudePlan(), {}
    started, commands, last_usage, drafting, steered = not wake, {}, {}, {}, False
    while True:
        try:
            taken, message = await _receive(process.receive, IDLE_SECONDS if started else WAKE_START_SECONDS, turn if started else None)
        except TimeoutError:
            if started:
                raise
            return  # only a notice, and no reply came of it
        if taken:
            # What the user sent while Claude works joins the running session, as typing into Claude Code does.
            for steer in taken:
                await process.send({"type": "user", "session_id": "", "parent_tool_use_id": None,
                                    "message": {"role": "user", "content": [{"type": "text", "text": steer["text"]}]}})
                yield ("steer", steer)
            steered = True
            continue
        if message is None:
            raise AppGone(process.last_error() or "Claude Code closed before finishing.")
        kind = message.get("type")
        if kind in ("stream_event", "assistant", "result"):
            started = True
        if kind == "assistant" and isinstance((message.get("message") or {}).get("usage"), dict):
            last_usage = message["message"]["usage"]
        if kind == "control_request":
            request = message.get("request") or {}
            if request.get("subtype") == "can_use_tool":
                answer = await _claude_permission(turn, request)
                reply = {"subtype": "success", "request_id": message.get("request_id"), "response": answer}
            else:
                reply = {"subtype": "error", "request_id": message.get("request_id"), "error": "Not supported."}
            await process.send({"type": "control_response", "response": reply})
            continue
        if kind == "system" and message.get("subtype") == "init" and message.get("session_id"):
            yield ("session", str(message["session_id"]))
        if kind == "system" and message.get("task_id"):
            task = str(message["task_id"])
            if message.get("subtype") == "task_started" and not message.get("parent_tool_use_id"):
                held.tasks.setdefault(task, str(message.get("description") or message.get("summary") or "Background task")[:160])
            elif message.get("subtype") == "task_notification":
                was = held.tasks.pop(task, "")
                if wake and (was or message.get("summary")):
                    yield ("notice", str(message.get("summary") or f"{was} finished")[:300])
        if message.get("parent_tool_use_id"):
            continue  # a subagent's own conversation
        if kind == "stream_event":
            inner = message.get("event") or {}
            delta = inner.get("delta") or {}
            if inner.get("type") == "content_block_start":
                block += 1
                started_block = inner.get("content_block") or {}
                if started_block.get("type") == "tool_use" and not plan.owns(str(started_block.get("name") or "")):
                    drafting[inner.get("index")] = {"id": str(started_block.get("id")), "name": str(started_block.get("name") or ""), "json": ""}
            elif delta.get("type") == "input_json_delta" and inner.get("index") in drafting:
                # A long write takes a while to generate: show which file as soon as its path has streamed.
                draft = drafting[inner.get("index")]
                draft["json"] += str(delta.get("partial_json") or "")
                if early := _early_file(draft):
                    yield early
            elif delta.get("type") == "text_delta" and delta.get("text"):
                streamed = True
                yield ("text", paragraphs.add(block, delta["text"]))
            elif delta.get("type") == "thinking_delta" and delta.get("thinking"):
                yield ("thought", delta["thinking"])
        elif kind == "assistant" and message.get("error"):
            continue  # signed out, out of quota: the result says it once
        elif kind == "assistant":
            had_text = False
            for part in (message.get("message") or {}).get("content") or []:
                if not isinstance(part, dict):
                    continue
                if part.get("type") == "tool_use" and plan.owns(str(part.get("name") or "")):
                    shown = plan.use(str(part.get("id")), str(part.get("name")), part.get("input") or {})
                    if shown:
                        yield ("plan", shown)
                elif part.get("type") == "tool_use":
                    target = claude_edit_target(str(part.get("name") or ""), part.get("input"))
                    if target:
                        editing[str(part.get("id"))] = target
                        yield ("changes", {"before": [target]})
                    given = part.get("input") if isinstance(part.get("input"), dict) else {}
                    commands[str(part.get("id"))] = str(given.get("description") or given.get("command") or part.get("name") or "Background task")[:160]
                    yield ("tool", {"id": str(part.get("id")), "name": str(part.get("name") or "tool").removeprefix("mcp__vellum__"),
                                    "status": "in_progress", "input": _clip(part.get("input") or {})})
                elif part.get("type") == "text" and part.get("text"):
                    had_text = True
                    if not streamed:
                        block += 1
                        yield ("text", paragraphs.add(block, part["text"]))
            if had_text:
                streamed = False
        elif kind == "user":
            parts = (message.get("message") or {}).get("content")
            for part in parts if isinstance(parts, list) else []:
                if isinstance(part, dict) and part.get("type") == "tool_result" and plan.knows(str(part.get("tool_use_id"))):
                    shown = plan.result(str(part.get("tool_use_id")), _result_text(part.get("content")))
                    if shown:
                        yield ("plan", shown)
                elif isinstance(part, dict) and part.get("type") == "tool_result":
                    target = editing.pop(str(part.get("tool_use_id")), "")
                    if target and not part.get("is_error"):
                        yield ("changes", {"after": [target]})
                    output = _result_text(part.get("content"))
                    background = _BACKGROUND_ID.search(output[:600])
                    if background and not part.get("is_error"):
                        held.tasks.setdefault(background[1], commands.get(str(part.get("tool_use_id")), "Background task"))
                    yield ("tool", {"id": str(part.get("tool_use_id")), "status": "failed" if part.get("is_error") else "completed",
                                    "output": _clip(output)})
        elif kind == "result":
            if message.get("session_id"):
                yield ("session", str(message["session_id"]))
            if usage := _claude_usage(message, last_usage):
                yield usage
            if message.get("is_error") or message.get("subtype") not in (None, "success"):
                reasons = message.get("errors") or []
                yield ("error", str(message.get("result") or (reasons[0] if reasons else "") or "Claude Code stopped with an error."))
                return
            if steered:
                # Claude may answer a message sent mid-reply as a reply of its own, right after this one.
                steered = False
                try:
                    after = await process.receive(4.0)
                except TimeoutError:
                    return
                if after is None:
                    return
                process.unget(after)
                continue
            return


_FILE_FIELD = re.compile(r'"(?:file_path|notebook_path|path)"\s*:\s*"((?:[^"\\]|\\.)*)"')


def _early_file(draft: dict[str, Any]) -> Event | None:
    """The step for a file tool whose input is still streaming, once its path is known (once per call)."""
    if draft.get("shown") or not draft.get("name"):
        return None
    found = _FILE_FIELD.search(draft["json"])
    if not found:
        return None
    draft["shown"] = True
    try:
        path = json.loads('"' + found.group(1) + '"')
    except ValueError:
        return None
    return ("tool", {"id": draft["id"], "name": draft["name"].removeprefix("mcp__vellum__"), "status": "in_progress",
                     "input": json.dumps({"file_path": path})})


def _usage(window: Any, used: Any) -> Event | None:
    """("usage", {"window", "used"}): how full the agent's own context window is, as the agent reports it."""
    try:
        window, used = int(window or 0), int(used or 0)
    except (TypeError, ValueError):
        return None
    return ("usage", {"window": window, "used": max(0, used)}) if window > 0 else None


def _claude_usage(message: dict[str, Any], last: dict[str, Any]) -> Event | None:
    """Claude Code's window from its turn result; what fills it from the last call's input."""
    models = message.get("modelUsage") if isinstance(message.get("modelUsage"), dict) else {}
    window = max((int((entry or {}).get("contextWindow") or 0) for entry in models.values() if isinstance(entry, dict)), default=0)
    used = sum(int(last.get(key) or 0) for key in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
    return _usage(window, used)


def claude_edit_target(name: str, given: Any) -> str:
    """The file a Claude Code edit tool changes, or empty."""
    if name not in _CLAUDE_EDIT or not isinstance(given, dict):
        return ""
    return str(given.get("file_path") or given.get("notebook_path") or "")


def _result_text(content: Any) -> str:
    if isinstance(content, list):
        return "\n".join(str(p.get("text") or f"[{p.get('type')}]") for p in content if isinstance(p, dict))
    return str(content or "")


async def _claude_permission(turn: Turn, request: dict[str, Any]) -> dict[str, Any]:
    name = str(request.get("tool_name") or "a tool")
    given = request.get("input") if isinstance(request.get("input"), dict) else {}
    if name == "AskUserQuestion":
        return await _claude_questions(turn, given)
    allowed = turn.allows(claude_tool_kind(name))
    if not allowed:
        command = given.get("command")
        if command:
            details = {"kind": "terminal", "command": str(command), "cwd": turn.app.cwd, "shell": name}
        else:
            reason = str(request.get("decision_reason") or request.get("description") or f"Claude wants to use {name}.")
            details = {"kind": "provider", "description": reason, "patch": _clip(given, 3000)}
        allowed = await turn.ask(f"Claude wants to {'run a command' if command else 'use ' + name}", details)
    if allowed:
        return {"behavior": "allow", "updatedInput": given}
    return {"behavior": "deny", "message": "The user said no. Don't try it another way; say what you couldn't do."}


def _question_options(options: Any) -> list[dict[str, str]]:
    return [{"label": str(o["label"]), "description": str(o.get("description") or "")}
            for o in options or [] if isinstance(o, dict) and o.get("label")]


async def _claude_questions(turn: Turn, given: dict[str, Any]) -> dict[str, Any]:
    """Claude Code's own question tool: each question is asked in the user's chat with its options as buttons,
    and the picks go back as its answers (keyed by question text, as Claude Code expects)."""
    answers: dict[str, str] = {}
    for item in given.get("questions") or []:
        if not isinstance(item, dict) or not item.get("question"):
            continue
        picked = await turn.question({"question": str(item["question"]), "header": str(item.get("header") or ""),
                                      "options": _question_options(item.get("options"))}) if turn.question else None
        if picked is None:
            return {"behavior": "deny", "message": "The user skipped the question. Go on with your best judgment and say which way you went."}
        answers[str(item["question"])] = picked
    return {"behavior": "allow", "updatedInput": {**given, "answers": answers}}


# ---------------------------------------------------------------- Codex

_CODEX_PLANS = {"free": "Free", "go": "Go", "plus": "Plus", "pro": "Pro", "prolite": "Pro Lite", "team": "Team",
                "business": "Business", "enterprise": "Enterprise", "edu": "Edu"}


@contextlib.asynccontextmanager
async def _codex(app: App):
    peer = RpcPeer(LineProcess([*app.command, "app-server", *app.launch_args], cwd=app.cwd, env=app.env), version_field=False)
    try:
        await peer.call("initialize", {"clientInfo": CLIENT, "capabilities": None}, PROBE_SECONDS)
        await peer.notify("initialized")
        yield peer
    finally:
        await peer.close()


def codex_auth(read: dict[str, Any]) -> AccountAuth:
    account = read.get("account") or {}
    kind = account.get("type")
    if kind == "chatgpt":
        plan = str(account.get("planType") or "")
        label = " ".join(f"ChatGPT {_CODEX_PLANS.get(plan, plan.replace('_', ' ').title())} Subscription".split())
        return AccountAuth(status="authenticated", email=str(account.get("email") or ""), label=label)
    if kind:
        return AccountAuth(status="authenticated", label="OpenAI API Key" if kind == "apiKey" else str(kind))
    return AccountAuth(status="unauthenticated" if read.get("requiresOpenaiAuth", True) else "authenticated")


def codex_model(entry: dict[str, Any]) -> dict[str, Any]:
    name = str(entry.get("displayName") or entry.get("id"))
    return {"slug": str(entry.get("model") or entry.get("id")), "name": name.replace("-", " ").replace("GPT ", "GPT-", 1),
            "description": str(entry.get("description") or ""), "is_default": bool(entry.get("isDefault")), "legacy": False,
            "efforts": effort_options([str(e.get("reasoningEffort")) for e in entry.get("supportedReasoningEfforts") or []]),
            "default_effort": str(entry.get("defaultReasoningEffort") or "")}


async def codex_probe(app: App) -> Probe:
    async with _codex(app) as peer:
        auth = codex_auth(await peer.call("account/read", {"refreshToken": False}, PROBE_SECONDS))
        models: list[dict[str, Any]] = []
        cursor = None
        for _page in range(5):
            listed = await peer.call("model/list", {"cursor": cursor} if cursor else {}, PROBE_SECONDS)
            models += [codex_model(entry) for entry in listed.get("data") or [] if not entry.get("hidden")]
            cursor = listed.get("nextCursor")
            if not cursor:
                break
        return Probe(auth, models)


# T3 Code's access modes: approval policy and sandbox.
_CODEX_ACCESS = {"ask": ("untrusted", "read-only"), "auto": ("on-request", "workspace-write"), "full": ("never", "danger-full-access")}


def _codex_signature(turn: Turn) -> tuple:
    # The model and effort go with each reply (turn/start); the rest is fixed when Codex's thread begins.
    return (tuple(turn.app.command), tuple(turn.app.launch_args), turn.app.cwd, turn.persona, turn.access, (turn.mcp or {}).get("token", ""), turn.folders)


async def codex_turn(turn: Turn) -> AsyncIterator[Event]:
    approval, sandbox = _CODEX_ACCESS.get(turn.access, _CODEX_ACCESS["ask"])
    signature = _codex_signature(turn)
    held = await _take(turn, "codex", signature)
    fresh = held is None
    if held is None:
        peer = RpcPeer(LineProcess([*turn.app.command, "app-server", *turn.app.launch_args], cwd=turn.app.cwd, env=turn.app.env), version_field=False)
        held = _Held(peer, signature, contextlib.ExitStack(), turn, protocol="codex")
    _keep(turn, held)
    peer, finished, resumed = held.link, False, True
    try:
        if fresh:
            await peer.call("initialize", {"clientInfo": CLIENT, "capabilities": None}, PROBE_SECONDS)
            await peer.notify("initialized")
            setup: dict[str, Any] = {"cwd": turn.app.cwd, "approvalPolicy": approval, "sandbox": sandbox}
            if turn.model:
                setup["model"] = turn.model
            if turn.persona:
                setup["developerInstructions"] = turn.persona
            if turn.mcp:
                setup["config"] = {"mcp_servers": {"vellum": {"url": turn.mcp["url"], "default_tools_approval_mode": "approve",
                                                             "http_headers": {"Authorization": f"Bearer {turn.mcp['token']}"}}}}
            if turn.folders:
                setup.setdefault("config", {})["sandbox_workspace_write"] = {"writable_roots": list(turn.folders)}
            if turn.mcp:
                # In Vellum's chats the browser is Vellum's (the vellum browser_* tools, shown beside the chat).
                # Codex's own browser and computer-use plugins would open a second one Vellum can't show; this
                # thread leaves them off, the user's Codex app keeps them.
                setup.setdefault("config", {})["plugins"] = {name: {"enabled": False} for name in CODEX_OWN_BROWSERS}
            resumed, started = False, {}
            if turn.session:
                try:
                    started = await peer.call("thread/resume", {"threadId": turn.session, **setup})
                    resumed = True
                except RpcError:
                    pass  # its saved session is gone: start again with the chat so far
            if not resumed:
                started = await peer.call("thread/start", setup)
            held.thread = str((started.get("thread") or {}).get("id") or turn.session)
        yield ("session", held.thread)
        entries: list[dict[str, Any]] = [{"type": "text", "text": turn.prompt(resumed), "text_elements": []}]
        entries += [{"type": "image", "url": f"data:{mime};base64,{data}"} for mime, data in turn.images]
        begin: dict[str, Any] = {"threadId": held.thread, "input": entries}
        if turn.model:
            begin["model"] = turn.model
        if turn.effort:
            begin["effort"] = turn.effort
        begun = await peer.call("turn/start", begin) or {}
        held.extra["turn_id"] = str((begun.get("turn") or {}).get("id") or "")
        if held.extra["turn_id"]:
            yield ("changes", {"turn": held.extra["turn_id"]})  # so Codex's own log of this reply isn't added twice
        async for event in _codex_events(held, turn):
            yield event
        finished = True
    finally:
        await _finish(turn, held, finished)


async def _codex_events(held: _Held, turn: Turn, *, wake: bool = False) -> AsyncIterator[Event]:
    """One Codex turn's events. Images it is still making when the turn ends are background work; a wake is
    Codex beginning a turn by itself, or one of those images being ready."""
    peer, thread = held.link, held.thread
    paragraphs, streamed, error, making = _Paragraphs(), set(), "", {}
    in_turn = not wake
    while True:
        try:
            taken, message = await _receive(peer.incoming, IDLE_SECONDS if in_turn else WAKE_START_SECONDS, turn if in_turn else None)
        except TimeoutError:
            if in_turn:
                raise
            return  # nothing more came of it
        if taken:
            # Codex's own turn/steer: the running reply reads it at its next step.
            for steer in taken:
                try:
                    await peer.call("turn/steer", {"threadId": thread, "expectedTurnId": held.extra.get("turn_id") or "",
                                                   "input": [{"type": "text", "text": steer["text"], "text_elements": []}]})
                except RpcError:
                    turn.leftover.append(steer)  # it couldn't join this reply: it goes as the next one
                    continue
                yield ("steer", steer)
            continue
        if message is None:
            raise AppGone(peer.process.last_error() or "Codex closed before finishing.")
        method, params = str(message["method"]), message.get("params") or {}
        if "id" in message:
            await _codex_request(peer, turn, message["id"], method, params)
            continue
        if params.get("threadId") not in (None, thread):
            continue
        if method == "turn/started":
            in_turn = True
            held.extra["turn_id"] = str((params.get("turn") or {}).get("id") or held.extra.get("turn_id") or "")
            if wake and held.extra["turn_id"]:
                yield ("changes", {"turn": held.extra["turn_id"]})  # a turn Codex began itself: its Diff tab record
        elif method == "item/agentMessage/delta" and params.get("delta"):
            streamed.add(params.get("itemId"))
            yield ("text", paragraphs.add(params.get("itemId"), str(params["delta"])))
        elif method in ("item/reasoning/summaryTextDelta", "item/reasoning/textDelta") and params.get("delta"):
            yield ("thought", str(params["delta"]))
        elif method == "item/reasoning/summaryPartAdded":
            yield ("thought", "\n\n")
        elif method in ("item/started", "item/completed"):
            item = params.get("item") or {}
            done = method == "item/completed"
            if item.get("type") == "imageGeneration" and item.get("id"):
                ident = str(item["id"])
                if not done:
                    making[ident] = str(item.get("revisedPrompt") or "an image")[:120]
                else:
                    making.pop(ident, None)
                    was = held.tasks.pop(ident, "")
                    if was:
                        yield ("notice", f"Finished making {was}" if was != "an image" else "The image is ready")
            if done and item.get("type") == "agentMessage" and item.get("text") and item.get("id") not in streamed:
                yield ("text", paragraphs.add(item.get("id"), str(item["text"])))
            changed = codex_changes(item, done=done)
            if changed:
                yield ("changes", changed)
            tool = codex_tool(item, done=done)
            if tool:
                yield ("tool", tool)
            if wake and not in_turn and not held.tasks:
                return  # what it was finishing in the background is done, and no new turn began
        elif method == "turn/plan/updated" and plan_steps(params.get("plan")):
            yield ("plan", {"intro": str(params.get("explanation") or ""), "steps": plan_steps(params.get("plan"))})
        elif method == "thread/tokenUsage/updated":
            spent = params.get("tokenUsage") or {}
            if usage := _usage(spent.get("modelContextWindow"), (spent.get("last") or {}).get("totalTokens")):
                yield usage
        elif method == "error" and not params.get("willRetry"):
            error = str((params.get("error") or {}).get("message") or "")
        elif method == "turn/completed":
            finished = params.get("turn") or {}
            for ident, what in making.items():
                held.tasks.setdefault(ident, what)  # still being made after the reply: background work
            if finished.get("status") == "failed":
                yield ("error", str((finished.get("error") or {}).get("message") or error or "Codex stopped with an error."))
            return


def codex_changes(item: dict[str, Any], *, done: bool) -> dict[str, Any] | None:
    """The files a Codex file change is about to change, or has: Vellum reads them before and after."""
    if item.get("type") != "fileChange":
        return None
    paths: list[str] = []
    patches: list[dict[str, str]] = []
    for change in item.get("changes") or []:
        kind = change.get("kind") if isinstance(change.get("kind"), dict) else {}
        paths += [str(p) for p in (change.get("path"), kind.get("move_path") or kind.get("movePath")) if p]
        if change.get("path") and isinstance(change.get("diff"), str):
            patches.append({"path": str(change["path"]), "kind": str(kind.get("type") or ""), "diff": change["diff"]})
    if not paths or (done and item.get("status") in ("failed", "declined")):
        return None
    # Its own diff counts when Vellum didn't see the file before the change.
    return {"after": paths, "patches": patches} if done else {"before": paths}


def codex_tool(item: dict[str, Any], *, done: bool) -> dict[str, Any] | None:
    kind = item.get("type")
    if kind == "commandExecution":
        name, given, output = "command", item.get("command"), item.get("aggregatedOutput")
    elif kind == "fileChange":
        name, given, output = "file change", [{"path": c.get("path"), "kind": c.get("kind")} for c in item.get("changes") or []], ""
    elif kind == "mcpToolCall":
        tool = str(item.get("tool"))
        name, given, output = tool if item.get("server") == "vellum" else f"{item.get('server')}: {tool}", item.get("arguments"), item.get("error") or ""
    elif kind == "webSearch":
        name, given, output = "web search", item.get("query"), ""
    else:
        return None
    status = "in_progress" if not done else "failed" if item.get("status") in ("failed", "declined") else "completed"
    return {"id": str(item.get("id") or ""), "name": name, "status": status,
            **({"output": _clip(output or "")} if done else {"input": _clip(given or "")})}


_SHELLS = {"powershell": "PowerShell", "pwsh": "PowerShell", "bash": "Bash", "sh": "a shell", "zsh": "Zsh", "cmd": "Command Prompt"}


def codex_command(command: Any) -> tuple[str, str]:
    """What a Codex command really runs: the script inside `powershell -Command "…"`, and the shell's name."""
    try:
        words = [str(w) for w in command] if isinstance(command, list) else shlex.split(str(command))
    except ValueError:
        words = []
    shell = _SHELLS.get(words[0].replace("\\", "/").rsplit("/", 1)[-1].casefold().removesuffix(".exe")) if words else None
    if shell and len(words) > 2 and all(w[:1] in "-/" for w in words[1:-1]) and words[-2].casefold() in ("-command", "-c", "-lc", "/c"):
        return words[-1], shell
    return (" ".join(words) if isinstance(command, list) else str(command)), "Codex"


async def _codex_request(peer: RpcPeer, turn: Turn, ident: Any, method: str, params: dict[str, Any]) -> None:
    if method in ("item/commandExecution/requestApproval", "execCommandApproval"):
        command, shell = codex_command(params.get("command") or "")
        details = {"kind": "terminal", "command": command or str(params.get("reason") or ""), "cwd": str(params.get("cwd") or turn.app.cwd), "shell": shell}
        # Codex asks again for the same command when its own sandbox stopped it: one yes is enough.
        same = (str(params.get("itemId") or ""), command)
        allowed = turn.allows("run") or (bool(same[0]) and same in turn.allowed) or await turn.ask("Codex wants to run a command", details)
        if allowed:
            turn.allowed.add(same)
    elif method in ("item/fileChange/requestApproval", "applyPatchApproval"):
        details = {"kind": "provider", "description": str(params.get("reason") or f"In {turn.app.cwd}.")}
        allowed = turn.allows("edit") or await turn.ask("Codex wants to change files", details)
    elif method == "mcpServer/elicitation/request":
        # Vellum's own tools ask Vellum's own questions. Anything else needs the user in that app.
        ours = params.get("serverName") == "vellum"
        await peer.reply(ident, {"action": "accept" if ours else "decline", "content": {} if ours else None})
        return
    elif method == "item/tool/requestUserInput":
        # Codex's own question tool: each question in the user's chat, the answers back by question id.
        answers: dict[str, Any] = {}
        for item in params.get("questions") or []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            picked = await turn.question({"question": str(item.get("question") or ""), "header": str(item.get("header") or ""),
                                          "options": _question_options(item.get("options"))}) if turn.question and not item.get("isSecret") else None
            answers[str(item["id"])] = {"answers": [picked] if picked else []}
        await peer.reply(ident, {"answers": answers})
        return
    elif method == "item/permissions/requestApproval":
        await peer.reply(ident, {"permissions": {}, "scope": "turn"})
        return
    else:
        await peer.refuse(ident, "Vellum doesn't support this request.")
        return
    old = method in ("execCommandApproval", "applyPatchApproval")
    await peer.reply(ident, {"decision": ("approved" if old else "accept") if allowed else ("denied" if old else "decline")})


# ---------------------------------------------------------------- ACP

AUTH_REQUIRED = -32000
_ACP_KINDS = {"read": "read", "search": "read", "fetch": "read", "think": "read", "edit": "edit", "move": "edit"}
_PROMPT_DONE = "$/vellum/prompt_done"
_ANTIGRAVITY_AUTH_PREFIX = "Open the following link to authenticate the ACP server: "


_GENERIC_AUTH_URL = re.compile(r"https://[^\s\"'<>]+")


def _antigravity_auth_url(line: str) -> str | None:
    if not line.startswith(_ANTIGRAVITY_AUTH_PREFIX):
        return None
    url = line[len(_ANTIGRAVITY_AUTH_PREFIX):].strip()
    if url.startswith("https://accounts.google.com/o/oauth2/") and not any(ch.isspace() for ch in url) and len(url) <= 16384:
        return url
    return None


def _acp_auth_url(line: str, driver: str) -> str | None:
    if driver == "antigravity":
        return _antigravity_auth_url(line)
    lower = line.casefold()
    if any(word in lower for word in ("http", "auth", "login", "sign in", "browser", "open")):
        match = _GENERIC_AUTH_URL.search(line)
        if match and len(match.group(0)) <= 16384:
            return match.group(0).rstrip(".,);")
    return None


def _antigravity_auth_method(hello: dict[str, Any], preferred: str = "") -> str:
    methods = [str(m.get("id") or "") for m in hello.get("authMethods") or [] if isinstance(m, dict) and m.get("id")]
    wanted = preferred or "oauth-personal"
    if wanted == "oauth-business" and methods and wanted not in methods and "oauth-personal" in methods:
        return "oauth-personal"
    if wanted in methods or not methods:
        return wanted
    return "oauth-personal" if "oauth-personal" in methods else methods[0]


def _antigravity_auth_label(method: str) -> str:
    return {
        "oauth-personal": "Google account",
        "oauth-business": "Gemini Enterprise",
        "gemini-api-key": "Gemini API key",
        "agent-platform": "Agent Platform",
    }.get(method or "oauth-personal", "Google account")


def _acp_env(app: App, *, interactive: bool = False) -> dict[str, str]:
    env = dict(app.env)
    if app.driver == "antigravity" and (app.auth_method or "oauth-personal") in ("oauth-personal", "oauth-business"):
        if interactive:
            # Interactive sign-in must allow Antigravity to launch the local browser directly.
            env.pop("SSH_CONNECTION", None)
        else:
            # Non-interactive probes and turns must never pop a browser window when signed out.
            env.setdefault("SSH_CONNECTION", "127.0.0.1 0 127.0.0.1 0")
    return env


@contextlib.asynccontextmanager
async def _acp(app: App, *, on_line: Callable[[str], None] | None = None, interactive: bool = False):
    peer = RpcPeer(LineProcess([*app.command, *app.launch_args], cwd=app.cwd, env=_acp_env(app, interactive=interactive), on_line=on_line))
    try:
        # A first npx run downloads the agent, so starting gets longer than a normal answer.
        hello = await peer.call("initialize", {"protocolVersion": 1, "clientInfo": CLIENT,
                                               "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False}}, 180)
        yield peer, hello
    finally:
        await peer.close()


def _flat(options: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for option in options or []:
        if isinstance(option, dict):
            out.extend(_flat(option["options"]) if isinstance(option.get("options"), list) else [option])
    return out


def acp_models(session: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, str]]:
    """(models, how to choose them) from a new session: its model option, or the older models list."""
    options = [o for o in session.get("configOptions") or [] if isinstance(o, dict) and o.get("type", "select") == "select"]
    by_kind = {str(o.get("category") or o.get("id")): o for o in options}
    effort = by_kind.get("thought_level") or {}
    efforts = [{"id": str(v.get("value")), "label": str(v.get("name") or v.get("value"))} for v in _flat(effort.get("options"))]
    config = {"effort": str(effort.get("id") or "")}
    chosen = by_kind.get("model")
    if chosen:
        config["model"] = str(chosen.get("id"))
        rows = [(str(v.get("value")), str(v.get("name") or v.get("value")), str(v.get("description") or "")) for v in _flat(chosen.get("options"))]
        current = chosen.get("currentValue")
    else:
        older = session.get("models") or {}
        rows = [(str(m.get("modelId")), str(m.get("name") or m.get("modelId")), str(m.get("description") or "")) for m in older.get("availableModels") or []]
        current = older.get("currentModelId")
    models = [{"slug": slug, "name": name, "description": about[:200], "is_default": slug == current, "legacy": False, "efforts": efforts,
               "default_effort": str(effort.get("currentValue") or "")} for slug, name, about in rows if slug]
    return models, config


def _needs_sign_in(exc: RpcError) -> bool:
    return exc.code == AUTH_REQUIRED or any(word in str(exc).casefold() for word in ("auth", "sign in", "log in", "login", "api key", "no browser is available", "unauthenticated"))


def _sign_in_method(entry: dict[str, Any]) -> dict[str, Any]:
    env = entry.get("env")
    return {"id": str(entry.get("id")), "name": str(entry.get("name") or entry.get("id")), "type": str(entry.get("type") or "agent"),
            "args": [str(a) for a in entry.get("args") or []],
            "env": {str(k): str(v) for k, v in env.items()} if isinstance(env, dict) else {}}


async def acp_probe(app: App) -> Probe:
    loop = asyncio.get_running_loop()
    auth_prompted = asyncio.Event()

    def watch(line: str) -> None:
        if app.driver == "antigravity" and _antigravity_auth_url(line):
            loop.call_soon_threadsafe(auth_prompted.set)

    async with _acp(app, on_line=watch if app.driver == "antigravity" else None) as (peer, hello):
        methods = [_sign_in_method(m) for m in hello.get("authMethods") or [] if isinstance(m, dict)]
        version = str((hello.get("agentInfo") or {}).get("version") or "")
        label = _antigravity_auth_label(app.auth_method) if app.driver == "antigravity" else ""
        if app.driver == "antigravity":
            auth_task = asyncio.create_task(peer.call("authenticate", {"methodId": _antigravity_auth_method(hello, app.auth_method)}, PROBE_SECONDS))
            wait_task = asyncio.create_task(auth_prompted.wait())
            done, pending = await asyncio.wait({auth_task, wait_task}, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            if wait_task in done and auth_prompted.is_set():
                return Probe(AccountAuth(status="unauthenticated", label=label), message="Not signed in.", version=version, sign_in=methods)
            try:
                await auth_task
            except RpcError as exc:
                if _needs_sign_in(exc):
                    return Probe(AccountAuth(status="unauthenticated", label=label), message=str(exc)[:200], version=version, sign_in=methods)
                raise
        try:
            session = await peer.call("session/new", {"cwd": app.cwd, "mcpServers": []}, PROBE_SECONDS)
        except RpcError as exc:
            if _needs_sign_in(exc):
                return Probe(AccountAuth(status="unauthenticated", label=label), message=str(exc)[:200], version=version, sign_in=methods)
            raise
        models, _config = acp_models(session)
        return Probe(AccountAuth(status="authenticated", label=label), models, version=version, sign_in=methods)


async def acp_sign_in(app: App, method: str, *, on_auth_url: Callable[[str], None] | None = None) -> None:
    seen = False

    def watch(line: str) -> None:
        nonlocal seen
        if seen or on_auth_url is None:
            return
        url = _acp_auth_url(line, app.driver)
        if url:
            seen = True
            on_auth_url(url)

    async with _acp(app, on_line=watch, interactive=True) as (peer, _hello):
        await peer.call("authenticate", {"methodId": method}, 600)


# For an ACP agent that only starts MCP servers itself (stdio, which every ACP agent supports): it passes each
# message on to Vellum's tools address and writes back the answer. The address and token come in its
# environment, not its arguments, which other programs can read.
_TOOLS_RELAY = r"""const readline = require("readline");
const url = process.env.VELLUM_TOOLS_URL, token = process.env.VELLUM_TOOLS_TOKEN;
const say = message => process.stdout.write(JSON.stringify(message) + "\n");
readline.createInterface({input: process.stdin}).on("line", async line => {
  if (!line.trim()) return;
  let id;
  try { id = JSON.parse(line).id; } catch { return; }
  try {
    const answer = await fetch(url, {method: "POST", body: line,
      headers: {"Content-Type": "application/json", "Authorization": "Bearer " + token}});
    if (answer.status === 202) return;
    if (answer.ok) return say(await answer.json());
    if (id !== undefined) say({jsonrpc: "2.0", id, error: {code: -32000, message: "Vellum answered " + answer.status}});
  } catch {
    if (id !== undefined) say({jsonrpc: "2.0", id, error: {code: -32000, message: "Vellum is not reachable"}});
  }
});
"""


def _acp_tools_servers(turn: Turn, able: dict[str, Any], cleanup: contextlib.ExitStack) -> list[dict[str, Any]]:
    """Vellum's tools for an ACP agent: over HTTP when it can, else through a small stdio relay run with Node,
    which an agent started with npx already has."""
    if not turn.mcp:
        return []
    if (able.get("mcpCapabilities") or {}).get("http"):
        return [{"type": "http", "name": "vellum", "url": turn.mcp["url"],
                 "headers": [{"name": "Authorization", "value": f"Bearer {turn.mcp['token']}"}]}]
    import shutil
    node = shutil.which("node")
    if not node:
        return []
    folder = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="vellum-mcp-", ignore_cleanup_errors=True)))
    relay = folder / "vellum-tools.js"
    relay.write_text(_TOOLS_RELAY, encoding="utf-8")
    return [{"name": "vellum", "command": node, "args": [str(relay)],
             "env": [{"name": "VELLUM_TOOLS_URL", "value": turn.mcp["url"]}, {"name": "VELLUM_TOOLS_TOKEN", "value": turn.mcp["token"]}]}]


def _acp_signature(turn: Turn) -> tuple:
    # The model and effort are set on the session before each reply; the rest is fixed when the session opens.
    return (tuple(turn.app.command), tuple(turn.app.launch_args), turn.app.cwd, turn.persona, turn.access, (turn.mcp or {}).get("token", ""), turn.folders)


async def acp_turn(turn: Turn) -> AsyncIterator[Event]:
    signature = _acp_signature(turn)
    held = await _take(turn, "acp", signature)
    fresh = held is None
    loop = asyncio.get_running_loop()
    auth_prompted = asyncio.Event()

    def watch(line: str) -> None:
        if turn.app.driver == "antigravity" and _antigravity_auth_url(line):
            loop.call_soon_threadsafe(auth_prompted.set)

    if held is None:
        held = _Held(RpcPeer(LineProcess([*turn.app.command, *turn.app.launch_args], cwd=turn.app.cwd, env=_acp_env(turn.app),
                                         on_line=watch if turn.app.driver == "antigravity" else None)),
                     signature, contextlib.ExitStack(), turn, protocol="acp")
    _keep(turn, held)
    peer, finished, resumed = held.link, False, True
    try:
        if fresh:
            # A first npx run downloads the agent, so starting gets longer than a normal answer.
            hello = await peer.call("initialize", {"protocolVersion": 1, "clientInfo": CLIENT,
                                                   "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}, "terminal": False}}, 180)
            if turn.app.driver == "antigravity":
                auth_task = asyncio.create_task(peer.call("authenticate", {"methodId": _antigravity_auth_method(hello, turn.app.auth_method)}, 60))
                wait_task = asyncio.create_task(auth_prompted.wait())
                done, pending = await asyncio.wait({auth_task, wait_task}, return_when=asyncio.FIRST_COMPLETED)
                for task in pending:
                    task.cancel()
                if wait_task in done and auth_prompted.is_set():
                    raise RpcError(AUTH_REQUIRED, "Sign in to Antigravity in Settings, Providers.")
                await auth_task
            able = hello.get("agentCapabilities") or {}
            place = {"cwd": turn.app.cwd, "mcpServers": _acp_tools_servers(turn, able, held.cleanup)}
            session, resumed, opened = turn.session, False, {}
            method = "session/resume" if "resume" in (able.get("sessionCapabilities") or {}) else "session/load" if able.get("loadSession") else ""
            if session and method:
                try:
                    opened = await peer.call(method, {"sessionId": session, **place}, 120)
                    resumed = True
                except (RpcError, TimeoutError):
                    pass  # its saved session is gone: start again with the chat so far
            if not resumed:
                opened = await peer.call("session/new", place, 120)
                session = str(opened.get("sessionId") or "")
            models, config = acp_models(opened)
            held.thread, held.extra, held.resumable = session, {"able": able, "models": models, "config": config}, bool(method)
        session, able, models, config = held.thread, held.extra["able"], held.extra["models"], held.extra["config"]
        yield ("session", session)
        if turn.model and turn.model != "default":
            if config.get("model"):
                await peer.call("session/set_config_option", {"sessionId": session, "configId": config["model"], "value": turn.model})
            elif any(m["slug"] == turn.model for m in models):
                await peer.call("session/set_model", {"sessionId": session, "modelId": turn.model})
        if turn.effort and config.get("effort"):
            with contextlib.suppress(RpcError):  # some models have fewer levels
                await peer.call("session/set_config_option", {"sessionId": session, "configId": config["effort"], "value": turn.effort})
        for message in peer.drain():  # a loaded session replays its history first
            if "id" in message:
                await peer.refuse(message["id"], "Vellum isn't in a turn yet.")
        text = turn.prompt(resumed)
        if turn.persona and not resumed:
            text = f"<instructions>\n{turn.persona}\n</instructions>\n\n{text}"
        content: list[dict[str, Any]] = [{"type": "text", "text": text}]
        if (able.get("promptCapabilities") or {}).get("image"):
            content += [{"type": "image", "mimeType": mime, "data": data} for mime, data in turn.images]
        done = await peer.start("session/prompt", {"sessionId": session, "prompt": content})
        # Queued behind every update the agent sent before its answer, so none is lost.
        done.add_done_callback(lambda _: peer.post({"method": _PROMPT_DONE}))
        async for event in _acp_events(peer, turn, session, done):
            yield event
        finished = True
    finally:
        await _finish(turn, held, finished)


async def _acp_events(peer: RpcPeer, turn: Turn, session: str, done: asyncio.Future) -> AsyncIterator[Event]:
    paragraphs, block, seen = _Paragraphs(), 0, set()
    while True:
        message = await peer.incoming(IDLE_SECONDS)
        if message is None and not done.done():
            raise AppGone(peer.process.last_error() or "It closed before finishing.")
        if message is None or message["method"] == _PROMPT_DONE:
            if (done.result() or {}).get("stopReason") == "refusal":
                yield ("error", "It declined to answer.")
            return
        params = message.get("params") or {}
        if "id" in message:
            await _acp_request(peer, turn, message["id"], str(message["method"]), params)
            continue
        update = params.get("update") or {}
        if message["method"] != "session/update" or params.get("sessionId") != session:
            continue
        kind = update.get("sessionUpdate")
        if kind in ("agent_message_chunk", "agent_thought_chunk"):
            piece = str((update.get("content") or {}).get("text") or "")
            if piece and kind == "agent_message_chunk":
                yield ("text", paragraphs.add(block, piece))
            elif piece:
                yield ("thought", piece)
        elif kind == "plan" and plan_steps(update.get("entries")):
            yield ("plan", {"intro": "", "steps": plan_steps(update.get("entries"))})
        elif kind == "usage_update":
            if usage := _usage(update.get("size"), update.get("used")):
                yield usage
        elif kind in ("tool_call", "tool_call_update"):
            changed = acp_changes(update)
            if changed:
                yield ("changes", changed)
            tool = _acp_tool(update, seen)
            if tool:
                block += 1
                yield ("tool", tool)


def acp_changes(update: dict[str, Any]) -> dict[str, Any] | None:
    """Both texts of each file an ACP tool call reports it changed."""
    if update.get("status") == "failed":
        return None
    given = [{"path": str(c["path"]), "old": c.get("oldText"), "new": c.get("newText")} for c in update.get("content") or []
             if isinstance(c, dict) and c.get("type") == "diff" and c.get("path") and isinstance(c.get("newText"), str)]
    return {"given": given} if given else None


_ACP_TOOL_NAMES = {"execute": "command", "read": "Read", "edit": "Edit", "delete": "Edit", "move": "Edit",
                   "search": "Grep", "fetch": "WebFetch"}


def _acp_tool(update: dict[str, Any], seen: set[str]) -> dict[str, Any] | None:
    ident = str(update.get("toolCallId") or "")
    status = {"completed": "completed", "failed": "failed"}.get(str(update.get("status") or ""), "in_progress")
    first = ident not in seen
    if not first and status == "in_progress":
        return None
    seen.add(ident)
    tool: dict[str, Any] = {"id": ident, "status": status}
    if first:
        # By what it does, as Claude Code names its tools, so the chat labels an ACP agent's steps the same way
        # ("Ran npm test", "Read app.js"); its own title stays as the description.
        raw = update.get("rawInput") if isinstance(update.get("rawInput"), dict) else {}
        title = str(update.get("title") or "")
        name = _ACP_TOOL_NAMES.get(str(update.get("kind") or ""))
        given: Any = ({**raw, **({"description": title} if title and not raw.get("command") else {})} if name
                      else update.get("rawInput") or "")
        tool |= {"name": name or (title or str(update.get("kind") or "tool"))[:120], "input": _clip(given)}
    if status != "in_progress":
        parts = [str((c.get("content") or {}).get("text") or "") for c in update.get("content") or []
                 if isinstance(c, dict) and isinstance(c.get("content"), dict)]
        tool["output"] = _clip("\n".join(p for p in parts if p) or update.get("rawOutput") or "")
    return tool


async def _acp_request(peer: RpcPeer, turn: Turn, ident: Any, method: str, params: dict[str, Any]) -> None:
    if method != "session/request_permission":
        await peer.refuse(ident, "Method not found")
        return
    call = params.get("toolCall") or {}
    options = [o for o in params.get("options") or [] if isinstance(o, dict)]
    raw = call.get("rawInput") if isinstance(call.get("rawInput"), dict) else {}
    kind = _ACP_KINDS.get(str(call.get("kind") or ""), "run")
    command = raw.get("command") if kind == "run" else None
    command = " ".join(map(str, command)) if isinstance(command, list) else command
    allowed = turn.allows(kind)
    if not allowed and command:
        allowed = await turn.ask("An agent wants to run a command", {"kind": "terminal", "command": str(command), "cwd": str(raw.get("cwd") or turn.app.cwd), "shell": "this agent"})
    elif not allowed:
        allowed = await turn.ask("An agent wants to make a change", {"kind": "provider", "description": str(call.get("title") or "Use a tool")[:160],
                                                                  **({"patch": _clip(raw, 3000)} if raw else {})})
    # One-time answers first: "always" is remembered by the agent, out of the user's sight.
    wanted = ("allow_once", "allow_always") if allowed else ("reject_once", "reject_always")
    chosen = next((o for w in wanted for o in options if o.get("kind") == w), None)
    await peer.reply(ident, {"outcome": {"outcome": "selected", "optionId": chosen["optionId"]} if chosen else {"outcome": "cancelled"}})


PROBES = {"claude": claude_probe, "codex": codex_probe, "acp": acp_probe}
TURNS = {"claude": claude_turn, "codex": codex_turn, "acp": acp_turn}
