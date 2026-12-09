"""Replies that run on the server, not on the open page, as T3 Code does.

A reply from the user's own AI account (Claude Code, Codex, an ACP agent) runs as a task of its own. Every
stream event it makes is numbered per chat and kept, so a page that went away and came back, or reloaded,
asks for what came after the last number it saw and carries on without starting the reply over. Leaving a
chat never stops a reply; only Stop does.

A chat's log also holds the replies an app starts by itself: Claude Code answering again once work it left
running in the background has finished ("wake" replies). Those are kept until a page has shown them.

Kept in memory for the life of the backend: the apps' own processes end with it too."""
from __future__ import annotations

import asyncio
import contextlib
import itertools
import json
import logging
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, AsyncIterator

_LOG = logging.getLogger(__name__)
RUNS_PER_CHAT = 3
CHATS = 60
DONE = ("completed", "failed", "cancelled")
_ids = itertools.count(1)


def frame(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload)}\n\n"


@dataclass
class Run:
    id: str
    thread_id: str
    kind: str  # "turn" (the user asked) or "wake" (the app answered again by itself)
    start_seq: int
    started_at: float = field(default_factory=time.time)
    status: str = "running"
    frames: list[tuple[int, str]] = field(default_factory=list)
    claimed: bool = True  # a wake reply waits here until a page has shown it
    detail: str = ""
    task: asyncio.Task | None = None
    changed: asyncio.Event = field(default_factory=asyncio.Event)

    @property
    def last_seq(self) -> int:
        return self.frames[-1][0] if self.frames else self.start_seq - 1

    def public(self) -> dict[str, Any]:
        return {"run_id": self.id, "kind": self.kind, "status": self.status, "start_seq": self.start_seq, "last_seq": self.last_seq,
                "started_at": self.started_at, "claimed": self.claimed, "detail": self.detail}


@dataclass
class _Chat:
    seq: int = 0
    runs: list[Run] = field(default_factory=list)
    waiting: list[str] = field(default_factory=list)  # background work an app is still doing for this chat
    changed: asyncio.Event = field(default_factory=asyncio.Event)

    def bump(self) -> None:
        self.changed.set()
        self.changed = asyncio.Event()


class RunRegistry:
    def __init__(self) -> None:
        self._chats: OrderedDict[str, _Chat] = OrderedDict()

    def _chat(self, thread_id: str) -> _Chat:
        chat = self._chats.get(thread_id)
        if chat is None:
            chat = self._chats[thread_id] = _Chat()
            while len(self._chats) > CHATS:
                oldest = next(iter(self._chats))
                if any(r.status == "running" for r in self._chats[oldest].runs):
                    self._chats.move_to_end(oldest)
                    break
                self._chats.pop(oldest)
        self._chats.move_to_end(thread_id)
        return chat

    def _append(self, run: Run, text: str) -> None:
        chat = self._chat(run.thread_id)
        chat.seq += 1
        run.frames.append((chat.seq, text))
        run.changed.set()
        run.changed = asyncio.Event()

    def start(self, thread_id: str, events: AsyncIterator[str], *, kind: str = "turn", detail: str = "") -> Run:
        """Run ``events`` (SSE frames) to the end whoever is listening. Returns at once."""
        chat = self._chat(thread_id)
        run = Run(id=f"run_{next(_ids)}_{int(time.time() * 1000)}", thread_id=thread_id, kind=kind, start_seq=chat.seq + 1,
                  claimed=kind != "wake", detail=detail)
        chat.runs.append(run)
        finished = [r for r in chat.runs if r.status in DONE and r.claimed]
        for old in finished[: max(0, len(chat.runs) - RUNS_PER_CHAT)]:
            chat.runs.remove(old)
        self._append(run, frame("run.started", {"run_id": run.id, "kind": kind, "thread_id": thread_id, "detail": detail}))
        run.task = asyncio.get_running_loop().create_task(self._drive(run, events), name=f"reply-{thread_id[:24]}")
        chat.bump()
        return run

    async def _drive(self, run: Run, events: AsyncIterator[str]) -> None:
        status = "completed"
        try:
            async for text in events:
                if isinstance(text, bytes):
                    text = text.decode("utf-8", "replace")
                if text:
                    self._append(run, text)
                    if text.startswith(("event: error\n", "event: response.failed\n")):
                        status = "failed"
        except asyncio.CancelledError:
            status = "cancelled"
            self._append(run, frame("run.cancelled", {"run_id": run.id, "thread_id": run.thread_id}))
        except Exception as exc:  # noqa: BLE001 - the page is told; the server keeps going
            _LOG.warning("A reply stopped with an error (%s).", type(exc).__name__)
            status = "failed"
            self._append(run, frame("error", {"error": "The reply stopped unexpectedly. Any text already shown stays in this chat."}))
        finally:
            close = getattr(events, "aclose", None)
            if close is not None:
                with contextlib.suppress(Exception):
                    await close()
            run.status = status
            self._append(run, frame("run.ended", {"run_id": run.id, "status": status, "thread_id": run.thread_id}))
            self._chat(run.thread_id).bump()

    def find(self, thread_id: str, run_id: str | None = None) -> Run | None:
        chat = self._chats.get(thread_id)
        if chat is None:
            return None
        if run_id:
            return next((r for r in chat.runs if r.id == run_id), None)
        return next((r for r in reversed(chat.runs) if r.status == "running"), chat.runs[-1] if chat.runs else None)

    def status(self, thread_id: str) -> dict[str, Any]:
        chat = self._chats.get(thread_id)
        if chat is None:
            return {"thread_id": thread_id, "seq": 0, "active": None, "waiting": [], "unclaimed": []}
        active = next((r for r in reversed(chat.runs) if r.status == "running"), None)
        return {"thread_id": thread_id, "seq": chat.seq, "active": active.public() if active else None, "waiting": list(chat.waiting),
                "unclaimed": [r.public() for r in chat.runs if not r.claimed]}

    def claim(self, thread_id: str, run_id: str) -> None:
        run = self.find(thread_id, run_id)
        if run is not None:
            run.claimed = True

    def set_waiting(self, thread_id: str, tasks: list[str]) -> None:
        chat = self._chat(thread_id)
        if chat.waiting != tasks:
            chat.waiting = list(tasks)
            chat.bump()

    async def subscribe(self, thread_id: str, *, after: int | None = None, run_id: str | None = None) -> AsyncIterator[str]:
        """One reply's frames after ``after`` (everything when None), then live ones until it ends. Each frame
        carries its number as the SSE id, so a page that lost the stream asks again from there."""
        run = self.find(thread_id, run_id)
        if run is None:
            yield frame("run.missing", {"thread_id": thread_id, "run_id": run_id})
            return
        seen = run.start_seq - 1 if after is None else after
        while True:
            waiter = run.changed
            for seq, text in run.frames:
                if seq > seen:
                    seen = seq
                    yield f"id: {seq}\n{text}"
            if run.status in DONE and seen >= run.last_seq:
                return
            try:
                await asyncio.wait_for(waiter.wait(), 15)
            except TimeoutError:
                yield ": keep-alive\n\n"  # keeps proxies and the page's reader from giving up on a long tool call

    async def next_run(self, thread_id: str, after: int, timeout: float) -> dict[str, Any]:
        """Wait for a reply that starts after ``after``: what a page holding a chat open listens for while the
        app finishes background work. ``idle`` once no work is left and nothing new started."""
        deadline = time.monotonic() + timeout
        while True:
            chat = self._chat(thread_id)
            run = next((r for r in chat.runs if r.start_seq > after), None)
            if run is not None:
                return {**run.public(), "status": "started", "run_status": run.status}
            if not chat.waiting and not any(r.status == "running" for r in chat.runs):
                return {"status": "idle", "seq": chat.seq}
            left = deadline - time.monotonic()
            if left <= 0:
                return {"status": "waiting", "seq": chat.seq, "waiting": list(chat.waiting)}
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(chat.changed.wait(), left)

    async def stop(self, thread_id: str, run_id: str | None = None) -> bool:
        run = self.find(thread_id, run_id)
        if run is None or run.task is None or run.task.done():
            return False
        run.task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await asyncio.wait_for(asyncio.shield(run.task), 10)
        return True

    async def wait(self, run: Run) -> None:
        if run.task is not None:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await asyncio.shield(run.task)


_registry: RunRegistry | None = None


def registry() -> RunRegistry:
    global _registry
    if _registry is None:
        _registry = RunRegistry()
    return _registry
