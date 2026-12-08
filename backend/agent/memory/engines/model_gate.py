"""Background work shares the local model with chat, and chat always goes first.

A local model runs one call at a time. A memory engine's call can generate for
more than a minute, and a message sent meanwhile waited for all of it. Calls
made through this gate wait while a chat turn runs. If one is already running
when a turn starts, its connection is closed, which makes Ollama stop at once,
and the same call is made again when the chat is quiet.
"""
from __future__ import annotations

import asyncio
import threading
import time
from collections.abc import Awaitable, Callable
from contextlib import contextmanager
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request, Response

from agent.memory.engines.embeddings_route import LOOPBACK_HOSTS

# Reading a reply usually comes before the next message, so engine work, which can
# run for minutes, starts only after the chat has been quiet this long.
ENGINE_QUIET_SECONDS = 45.0
POLL_SECONDS = 0.2
_PATHS = {"v1/chat/completions", "v1/models", "api/chat", "api/show", "api/tags"}

router = APIRouter()

# (is a turn running, when the last one ended on time.monotonic()); set by the API.
_chat_activity: Callable[[], tuple[bool, float]] = lambda: (False, float("-inf"))


def set_chat_activity(probe: Callable[[], tuple[bool, float]]) -> None:
    global _chat_activity
    _chat_activity = probe


_answers_wanted = 0
_answers_lock = threading.Lock()


@contextmanager
def chat_waits_for_engine():
    """A chat turn is asking an engine a question: holding its model call would hold the turn."""
    global _answers_wanted
    with _answers_lock:
        _answers_wanted += 1
    try:
        yield
    finally:
        with _answers_lock:
            _answers_wanted -= 1


def _chat_active() -> bool:
    return _chat_activity()[0] and not _answers_wanted


def _chat_quiet(seconds: float) -> bool:
    if _answers_wanted:
        return True
    active, ended = _chat_activity()
    return not active and time.monotonic() - ended >= seconds


async def _cancel(task: asyncio.Task) -> None:
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)


async def yielding_request(send: Callable[[], Awaitable[Any]], *, quiet: float = 0.0,
                           give_up: Callable[[], Awaitable[bool]] | None = None) -> Any:
    """Run ``send`` while no chat turn is running, starting over when one interrupts it."""
    while True:
        while not _chat_quiet(quiet):
            if give_up and await give_up():
                return None
            await asyncio.sleep(POLL_SECONDS)
        task = asyncio.ensure_future(send())
        try:
            while True:
                done, _ = await asyncio.wait({task}, timeout=POLL_SECONDS)
                if done:
                    return task.result()
                if give_up and await give_up():
                    await _cancel(task)
                    return None
                if _chat_active():
                    await _cancel(task)
                    break
        except asyncio.CancelledError:
            await _cancel(task)
            raise


def post_json(url: str, body: dict[str, Any], *, timeout: float, max_wait: float = 600.0) -> httpx.Response:
    """Blocking POST to the local model that gives way to chat. Not for work a chat turn waits on."""
    async def run() -> httpx.Response:
        async def send() -> httpx.Response:
            async with httpx.AsyncClient(timeout=timeout) as client:
                return await client.post(url, json=body)
        try:
            return await asyncio.wait_for(yielding_request(send), timeout + max_wait)
        except asyncio.TimeoutError as exc:
            raise httpx.ReadTimeout("the local model stayed busy with chat") from exc

    # A thread of its own: callers may already be inside an event loop.
    result: dict[str, Any] = {}

    def work() -> None:
        try:
            result["response"] = asyncio.run(run())
        except BaseException as exc:  # noqa: BLE001 - re-raised for the caller below
            result["error"] = exc

    thread = threading.Thread(target=work, name="vellum-background-model", daemon=True)
    thread.start()
    thread.join()
    if "error" in result:
        raise result["error"]
    return result["response"]


@router.api_route("/memory-llm/{path:path}", methods=["GET", "POST"], include_in_schema=False)
async def engine_model_call(path: str, request: Request) -> Response:
    """The memory engines' way to Ollama (loopback only)."""
    host = request.client.host if request.client else ""
    if host not in LOOPBACK_HOSTS or request.headers.get("origin"):
        raise HTTPException(status_code=403, detail="Only Vellum's memory engines can use this.")
    if path not in _PATHS:
        raise HTTPException(status_code=404, detail="Not available.")
    from agent.config import get_settings

    root = str(get_settings().ollama_base_url or "http://127.0.0.1:11434").rstrip("/").removesuffix("/v1")
    body = await request.body()

    async def send() -> httpx.Response:
        # The engine's own timeout ends a call that takes too long.
        async with httpx.AsyncClient(timeout=httpx.Timeout(None, connect=10.0)) as client:
            return await client.request(request.method, f"{root}/{path}", content=body,
                                        headers={"Content-Type": "application/json"})

    try:
        if request.method == "GET" or path == "api/show":
            answer = await send()
        else:
            answer = await yielding_request(send, quiet=ENGINE_QUIET_SECONDS, give_up=request.is_disconnected)
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail=f"local model unavailable: {type(exc).__name__}") from exc
    if answer is None:
        return Response(status_code=499)
    return Response(content=answer.content, status_code=answer.status_code,
                    media_type=answer.headers.get("content-type", "application/json"))
