"""One chat reply from an account's own app: which session to resume, what it hasn't seen yet, and Vellum's
approval questions. Each chat has its own folder and its own session in each account, so the app remembers the
conversation; messages another model answered in between are passed along in the next prompt."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import threading
from pathlib import Path
from typing import Any, AsyncIterator

from agent.cli_engines import accounts, acp_registry, protocols, turn_changes
from agent.cli_engines.process import AppGone, RpcError
from agent.cli_engines.protocols import Turn
from agent.contracts.ai_providers import TurnEvent

_LOG = logging.getLogger(__name__)
HISTORY_CHARS = 24_000
MAX_SESSIONS = 2000
# Vellum's effort names, and what the apps call them, lowest first.
_EFFORTS = {"light": "low", "low": "low", "medium": "medium", "high": "high", "extra high": "xhigh", "xhigh": "xhigh", "max": "max", "ultra": "max"}
_LEVELS = ("low", "medium", "high", "xhigh", "max")
_SIGNED_OUT = re.compile(r"failed to authenticate|oauth (?:session|token)|not (?:logged|signed) in|please run /?login|401|authentication required|invalid api key", re.I)
_lock = threading.Lock()


def effort_for(mode: str | None, offered: list[str]) -> str:
    """The app's own effort for Vellum's setting: the same one, or the nearest lower it has. Empty: its default."""
    wanted = _EFFORTS.get(str(mode or "").strip().casefold(), "")
    if not wanted or not offered:
        return ""
    if wanted in offered:
        return wanted
    lower = [level for level in _LEVELS[: _LEVELS.index(wanted)] if level in offered]
    return lower[-1] if lower else ""


def thread_folder(thread_id: str) -> Path:
    from agent.plugins.git_worktrees import chat_folder

    worktree = chat_folder(thread_id)
    if worktree:
        return Path(worktree)
    folder = acp_registry.data_dir() / "threads" / hashlib.sha256(thread_id.encode()).hexdigest()[:16]
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _sessions_path() -> Path:
    return acp_registry.data_dir() / "account-sessions.json"


def _sessions() -> dict[str, dict[str, Any]]:
    try:
        data = json.loads(_sessions_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def get_session(instance_id: str, thread_id: str) -> dict[str, Any]:
    with _lock:
        return _sessions().get(f"{instance_id}:{thread_id}") or {}


def set_session(instance_id: str, thread_id: str, session: str, seen: int) -> None:
    with _lock:
        data = _sessions()
        key = f"{instance_id}:{thread_id}"
        data.pop(key, None)
        data[key] = {"session": session, "seen": seen}
        path = _sessions_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(list(data.items())[-MAX_SESSIONS:])), encoding="utf-8")
        os.replace(tmp, path)


def transcript(history: list[tuple[str, str]]) -> str:
    """Messages the app hasn't seen, newest kept when there are too many."""
    lines: list[str] = []
    size = 0
    for role, text in reversed(history):
        line = f"{'User' if role == 'user' else 'Assistant'}: {text.strip()}"
        size += len(line)
        if size > HISTORY_CHARS and lines:
            break
        lines.append(line[:HISTORY_CHARS])
    if not lines:
        return ""
    return "<conversation_so_far>\n" + "\n\n".join(reversed(lines)) + "\n</conversation_so_far>\n\n"


async def _ask(stop: threading.Event, title: str, details: dict[str, Any]) -> bool:
    from agent.harness import get_harness
    from agent.terminal.approval import get_mode, runs_without_asking

    mode = await asyncio.to_thread(get_mode)  # now, not when the turn began: "Always allow" covers the rest of it
    if mode == "full":
        return True
    command = str(details.get("command") or "")
    # Several lines, or a & that starts another program, are never taken as only reading.
    if details.get("kind") == "terminal" and not any(mark in command for mark in "\n\r&") and await asyncio.to_thread(runs_without_asking, command, mode=mode):
        return True
    harness = await asyncio.to_thread(get_harness)
    return await asyncio.to_thread(lambda: harness.request_approval(title, details, stop=stop)) == "approved"


async def _question(stop: threading.Event, thread_id: str, details: dict[str, Any]) -> str | None:
    from agent.tools.ask_user import ask_question

    return await asyncio.to_thread(ask_question, str(details.get("question") or ""), details.get("options"), str(details.get("header") or ""),
                                   thread_id=thread_id, stop=stop)


# ADR 0012: a chat follows the pull request its agent opens. `gh pr create` is noticed on its own; any other way needs a word.
PULL_REQUEST_NOTE = ("When you open a pull request for this chat's work in any way other than `gh pr create` (the GitHub tools, the web, "
                     "another command), link it to this chat right after: Vellum's app_action tool, action github.chat.link, with repo "
                     "(owner/name) and number. Do the same when the user asks this chat to work on an existing pull request. The chat's "
                     "sidebar icon, pull-request bar and Auto-fix then follow it.")


async def stream_turn(model: str, message: str, thread_id: str, *, history: list[tuple[str, str]], persona: str = "", effort: str | None = None,
                      images: list[tuple[str, str]] | None = None, mcp: dict[str, str] | None = None, asked: str = "") -> AsyncIterator[TurnEvent]:
    from agent.terminal.approval import get_mode

    try:
        instance_id, rec, slug = accounts.account_for_model(model)
        folder = str(thread_folder(thread_id))
        app = accounts.app_for(instance_id, rec, folder)
        from agent.plugins.git_worktrees import chat_extra_folders
        added = tuple(chat_extra_folders(thread_id))
    except (accounts.AccountError, OSError) as exc:
        yield TurnEvent(kind="error", text=str(exc))
        return
    # Claude Code and Codex threads in a project read its goal, instructions, context and memory too.
    from agent.conversations.project_workspace import project_prompt_for_thread
    project_section = await asyncio.to_thread(project_prompt_for_thread, thread_id)
    if project_section:
        persona = (persona + "\n\n" + project_section).strip()
    if added:
        persona = (persona + "\n\nBesides " + folder + ", the user added these folders to this chat; you can read and work in them too:\n"
                   + "\n".join("- " + path for path in added)).strip()
    if mcp and rec.get("vellum_tools", True) and os.path.exists(os.path.join(folder, ".git")):
        persona = (persona + "\n\n" + PULL_REQUEST_NOTE).strip()
    driver, shown = accounts.driver_for(rec), accounts.public(instance_id, rec)
    offered = next(([e.id for e in m.efforts] for m in shown.models if m.slug == slug), [])
    saved = get_session(instance_id, thread_id)
    session, access, stop = str(saved.get("session") or ""), get_mode(), threading.Event()
    changes = turn_changes.Recorder(folder)
    from agent.plugins.github_autofix import OpenedPulls, link_opened

    opened = OpenedPulls()  # a `gh pr create` in this reply: its pull request becomes the chat's
    try:
        await asyncio.to_thread(changes.watch)
    except OSError:
        pass
    if history and int(saved.get("seen") or 0) > len(history):
        session = ""  # the chat was cut back since: begin again from what it says now

    def prompt(resumed: bool) -> str:
        return transcript(history[int(saved.get("seen") or 0):] if resumed else history) + message

    from agent.graph.steering import get_steering_inbox

    def steers() -> list[dict[str, str]]:
        return [{"id": str(m.id), "text": m.text} for m in get_steering_inbox().drain(thread_id)]

    kept = False
    ask_prompt, later = prompt, []  # later: messages sent mid-reply that it read only after this reply
    try:
        attempt = 0
        while True:
            turn = Turn(app=app, model="" if slug == "default" else slug, prompt=ask_prompt, ask=lambda t, d: _ask(stop, t, d), question=lambda d: _question(stop, thread_id, d), effort=effort_for(effort, offered),
                        persona=persona, session=session, access=access, images=images or [], mcp=mcp if rec.get("vellum_tools", True) else None,
                        hold=_hold_key(instance_id, thread_id) if driver.protocol in HOLDS else "", folders=added, steers=steers)
            said, problem = False, ""
            try:
                async for kind, value in protocols.TURNS[driver.protocol](turn):
                    if kind == "session":
                        if value:
                            session = value
                            set_session(instance_id, thread_id, value, len(history) + 2)
                    elif kind == "changes":
                        await asyncio.to_thread(changes.event, value)
                    elif kind == "error":
                        problem = value
                    else:
                        said = True
                        if kind == "tool" and isinstance(value, dict) and (pull := opened.see(value)):
                            await asyncio.to_thread(link_opened, thread_id, *pull)
                        yield TurnEvent(kind=kind, tool=value) if kind in ("tool", "plan", "usage", "steer") else TurnEvent(kind=kind, text=value)
            except TimeoutError:
                problem = "It stopped answering."
            except (AppGone, RpcError, OSError) as exc:
                _LOG.info("A %s turn ended early (%s).", instance_id, type(exc).__name__)
                problem = str(exc) or "It stopped unexpectedly."
            if problem and session and not said and attempt == 0 and any(w in problem.casefold() for w in ("session", "conversation", "resume")):
                session, attempt = "", 1  # the app no longer has this chat: begin again with Vellum's copy of it
                yield TurnEvent(kind="status", text=f"Starting a new {shown.name} session")
                continue
            if problem and _SIGNED_OUT.search(problem):
                accounts.check_soon(instance_id)
                problem = f"{shown.name} is signed out on this computer. Sign in again in Settings, Providers."
            if problem:
                yield TurnEvent(kind="error", text=problem)
                return
            # Sent while it worked but read only now (an app that can't take them mid-reply, or just too late):
            # the same reply carries on with them, in the app's own session, as T3 Code does.
            if not session:
                break  # nothing to carry on in; anything sent meanwhile goes as the next message
            later = turn.leftover + steers()
            if not later:
                break
            for steer in later:
                yield TurnEvent(kind="steer", tool=steer)
            text = "\n\n".join(steer["text"] for steer in later)
            ask_prompt, images, attempt = (lambda _resumed, text=text: text), [], 1
        # What the reply changed in files, kept for the Diff tab and shown at its end ("View changes").
        kept = True
        if (summary := await _keep_changes(thread_id, asked or message, changes)) is not None:
            yield TurnEvent(kind="changes", tool=summary)
    finally:
        stop.set()
        if not kept:
            await _keep_changes(thread_id, asked or message, changes)
        await _close_task_browser(thread_id)


async def _close_task_browser(thread_id: str = "") -> None:
    """A browser the reply opened for its task closes with it, unless asked to stay open (like Vellum's own turns)."""
    try:
        from agent.mcp.browser_runtime import finish_agent_turn
        await asyncio.to_thread(finish_agent_turn, thread_id)
    except Exception:  # noqa: BLE001 - tidying up never fails the reply
        _LOG.debug("Couldn't close the task browser.", exc_info=True)


async def _keep_changes(thread_id: str, prompt: str, changes: turn_changes.Recorder) -> dict[str, Any] | None:
    try:
        files = await asyncio.to_thread(changes.files)
        number = await asyncio.to_thread(turn_changes.save, thread_id, prompt, files, changes.source)
    except Exception:  # noqa: BLE001 - the reply matters more than its Diff tab record
        _LOG.warning("Couldn't keep a turn's changes.", exc_info=True)
        return None
    if not number:
        return None
    return {"number": number, "additions": sum(f.additions for f in files), "deletions": sum(f.deletions for f in files),
            "files": [{"path": f.path, "status": f.status, "additions": f.additions, "deletions": f.deletions} for f in files[:50]],
            "count": len(files)}


# ---------------------------------------------------------------- held apps and wakes

# Apps kept open between a chat's replies, as T3 Code keeps its provider sessions.
HOLDS = ("claude", "codex", "acp")

def _hold_key(instance_id: str, thread_id: str) -> str:
    return f"{instance_id}:{thread_id}"


def hold_key(model: str, thread_id: str) -> str:
    """The key an account's app is kept open under for this chat, or "" when its app isn't kept open."""
    try:
        instance_id, rec, _slug = accounts.account_for_model(model)
    except accounts.AccountError:
        return ""
    return _hold_key(instance_id, thread_id) if accounts.driver_for(rec).protocol in HOLDS else ""


def background(model: str, thread_id: str) -> list[str]:
    """What the chat's open app is still doing in the background."""
    key = hold_key(model, thread_id)
    return protocols.background(key) if key else []


async def wait_wake(model: str, thread_id: str) -> bool:
    """Wait for the chat's open app to begin a reply by itself. False once there is nothing more to wait for."""
    key = hold_key(model, thread_id)
    return bool(key) and await protocols.wait_wake(key)


async def wake_turn(model: str, thread_id: str) -> AsyncIterator[TurnEvent]:
    """The reply the app began by itself (after wait_wake). Vellum's copy of the chat gains it as an answer the
    app has seen, so the next prompt doesn't repeat it."""
    key, stop = hold_key(model, thread_id), threading.Event()
    instance_id = key.split(":", 1)[0]
    seen = int(get_session(instance_id, thread_id).get("seen") or 0) + 1  # its own reply, once, however often it names the session
    held = protocols._HELD.get(key)
    changes = turn_changes.Recorder(held.turn.app.cwd) if held is not None else None
    try:
        async for kind, value in protocols.wake(key, lambda t, d: _ask(stop, t, d)):
            if kind == "session":
                if value:
                    set_session(instance_id, thread_id, value, seen)
            elif kind == "changes":
                if changes is not None:
                    await asyncio.to_thread(changes.event, value)
            else:
                yield TurnEvent(kind=kind, tool=value) if kind in ("tool", "plan", "usage") else TurnEvent(kind=kind, text=value)
    except TimeoutError:
        yield TurnEvent(kind="error", text="It stopped answering.")
    except (AppGone, RpcError, OSError) as exc:
        yield TurnEvent(kind="error", text=str(exc) or "It stopped unexpectedly.")
    finally:
        stop.set()
        if changes is not None:
            try:  # what it changed on its own shows in the Diff tab like any reply's changes
                await asyncio.to_thread(lambda: turn_changes.save(thread_id, "Finished background work", changes.files(), changes.source))
            except Exception:  # noqa: BLE001 - the reply matters more than its Diff tab record
                _LOG.warning("Couldn't keep a turn's changes.", exc_info=True)


def startup(model: str, thread_id: str) -> str:
    """What the app is doing before its first word, as T3 Code says it: "Starting Claude", "Resuming Claude session"."""
    try:
        instance_id, rec, _slug = accounts.account_for_model(model)
        name = accounts.public(instance_id, rec).name
    except (accounts.AccountError, OSError):
        return ""
    key = _hold_key(instance_id, thread_id) if accounts.driver_for(rec).protocol in HOLDS else ""
    if key and protocols.held_open(key):
        return f"Sending to {name}"
    return f"Resuming {name} session" if get_session(instance_id, thread_id).get("session") else f"Starting {name}"


def held(model: str, thread_id: str) -> bool:
    """Whether the chat's app is open."""
    key = hold_key(model, thread_id)
    return bool(key) and protocols.held_open(key)


def lost(model: str, thread_id: str) -> list[str]:
    """Background work that ended unfinished because the chat's app closed (told once)."""
    key = hold_key(model, thread_id)
    return protocols.take_lost(key) if key else []


def release(model: str, thread_id: str) -> None:
    key = hold_key(model, thread_id)
    if key:
        protocols.release(key)
