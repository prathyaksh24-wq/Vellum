"""Vellum's built-in browser: one worker that owns the session and its actions.

Pages are accessibility trees with refs; a snapshot over BROWSER_SNAPSHOT_BUDGET
characters is truncated and saved whole in the browser cache. Idle sessions close after
BROWSER_INACTIVITY_TIMEOUT seconds. Actions that change a page (click, type, press,
select, hover, dialog) require BROWSER_ALLOW_MUTATIONS=true.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import logging
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from agent.config import _resolve_against_repo, get_settings

logger = logging.getLogger(__name__)

# What the person does in the browser panel that makes the session theirs (status polls and frames don't count).
_PERSON_BROWSES = {"navigate", "new_tab", "select_tab", "close_tab", "reopen_tab", "take_over", "pause", "back", "forward"}
MUTATING_ACTIONS = {"click", "type", "press_key", "select_option", "hover", "drag", "fill_form", "evaluate", "dialog", "cdp"}


def _mutations_allowed() -> bool:
    return get_settings().browser_allow_mutations


def _action_name(params: dict[str, Any]) -> str:
    return str(params.get("action") or "snapshot").strip().casefold().replace("-", "_")


def _cache_root() -> Path:
    return _resolve_against_repo(get_settings().browser_cache_dir)


def _cleanup_cache(directory: Path, older_than_seconds: float) -> None:
    try:
        now = time.time()
        for path in directory.glob("*"):
            try:
                if now - path.stat().st_mtime > older_than_seconds:
                    path.unlink()
            except OSError:
                continue
    except OSError:
        pass


def _write_snapshot_cache(text: str) -> Path:
    cache = _cache_root() / "web"
    cache.mkdir(parents=True, exist_ok=True)
    _cleanup_cache(cache, older_than_seconds=24 * 3600)
    path = cache / f"snapshot-{datetime.now():%Y%m%d-%H%M%S-%f}.txt"
    path.write_text(text, encoding="utf-8")
    return path


def _decorate_snapshot(text: str) -> str:
    """Enforce the per-page snapshot budget."""
    if not text:
        return text
    budget = max(int(get_settings().browser_snapshot_budget), 1000)
    if len(text) <= budget:
        return text
    full_path = _write_snapshot_cache(text)
    cut = text[:budget]
    note = (
        f"\n\n[Snapshot truncated at {budget} characters — the same per-page budget Hermes uses. "
        f"Full snapshot saved to {full_path}. Call read_file with path \"{full_path}\" to page "
        f"through the complete accessibility tree, including element refs beyond the cut.]"
    )
    return cut + note


class _BrowserClient:
    def __init__(self) -> None:
        self._lock: asyncio.Lock | None = None
        self._lock_loop: asyncio.AbstractEventLoop | None = None
        self._last_activity = time.monotonic()
        self._busy = False
        self._dedicated: Any | None = None
        # A session the agent started for a task closes when the turn ends, unless a call asked to keep it open.
        self._agent_session = False
        self._keep_open = False

    def _lock_for_current_loop(self) -> asyncio.Lock:
        loop = asyncio.get_running_loop()
        if self._lock is None or self._lock_loop is not loop:
            self._lock = asyncio.Lock()
            self._lock_loop = loop
        return self._lock

    async def reap_if_idle(self) -> None:
        """Close the browser session after BROWSER_INACTIVITY_TIMEOUT idle."""
        if self._dedicated is None or self._dedicated.context is None or self._busy:
            return
        # Tabs the person opened stay open, like in any browser. Only a session the
        # agent started in the background is cleaned up.
        if getattr(self._dedicated, "presentation_requested", False) and getattr(self._dedicated, "_native", None) is not None:
            return
        idle = time.monotonic() - self._last_activity
        timeout = float(get_settings().browser_inactivity_timeout)
        if idle >= timeout:
            async with self._lock_for_current_loop():
                # UI controls and frame reads share this lock. Recheck after
                # waiting so cleanup cannot race a session being reopened.
                if time.monotonic() - self._last_activity >= timeout:
                    logger.info("[BROWSER] Closing idle browser session after %.0fs idle.", idle)
                    await self.close()

    async def call(self, params: dict[str, Any]) -> str:
        from agent.mcp.dedicated_browser import DedicatedBrowser, browser_readiness

        params = dict(params)
        keep_open = bool(params.pop("keep_open", False))
        action = _action_name(params)
        if action in MUTATING_ACTIONS and not _mutations_allowed():
            return f"Browser action '{action}' requires BROWSER_ALLOW_MUTATIONS=true."
        async with self._lock_for_current_loop():
            self._busy = True
            self._last_activity = time.monotonic()
            try:
                fresh = self._dedicated is None or getattr(self._dedicated, "context", None) is None
                if action == "close":
                    self._agent_session = self._keep_open = False
                elif fresh:
                    self._agent_session, self._keep_open = True, False
                self._keep_open = self._keep_open or keep_open
                if fresh:
                    if action in {"close", "close_tab"}:
                        return "Dedicated browser closed."
                    ready, reason = browser_readiness()
                    if not ready:
                        return f"Browser action unavailable. {reason}"
                    # A session object can exist while closed: closed at the end of the last task, or made by a
                    # background read (YouTube history) that never opened it. Open it and take the agent's turn
                    # either way, or the call fails with "the browser is paused".
                    browser = self._dedicated or DedicatedBrowser()
                    await browser.request_agent_control()
                    self._dedicated = browser
                text = await self._dedicated.tool(params)
                return _decorate_snapshot(text) if action == "snapshot" else text
            except Exception as exc:
                from agent.mcp.dedicated_browser import BrowserSessionError

                logger.warning("[BROWSER] %s failed: %s", action, type(exc).__name__)
                if isinstance(exc, BrowserSessionError) and str(exc):
                    # Its messages are written to be read: the model can correct the call instead of repeating it.
                    return f"Browser action unavailable: {exc}"
                return "Browser action unavailable. Review the browser panel before retrying."
            finally:
                self._busy = False

    async def close(self) -> None:
        if self._dedicated is not None:
            await self._dedicated.close()

    def _note_owner(self, operation: str, arguments: dict[str, Any] | None) -> None:
        """Whose session this is: the Browser agent starting one makes it the agent's, the person browsing makes it theirs."""
        if operation == "control" and (arguments or {}).get("operation") in _PERSON_BROWSES:
            self._agent_session = False
        if operation == "agent_open" and (self._dedicated is None or getattr(self._dedicated, "context", None) is None):
            self._agent_session, self._keep_open = True, False

    async def finish_agent_turn(self, owner: str = "") -> bool:
        """Close the session the agent opened for this turn's task, unless it was asked to stay or the person took over.
        For a chat (owner), only that chat's tabs from this reply close; other chats' tabs stay."""
        started, keep = self._agent_session, self._keep_open
        self._agent_session = self._keep_open = False
        browser = self._dedicated
        if owner and browser is not None and getattr(browser, "context", None) is not None and hasattr(browser, "finish_owner_turn"):
            async with self._lock_for_current_loop():
                return await browser.finish_owner_turn(owner, keep=keep, close_browser=started)
        # Taking over or browsing in it already made it the person's (see _PERSON_BROWSES); the agent handing it back
        # when its task ends (release) does not.
        if not started or keep or browser is None or getattr(browser, "context", None) is None:
            return False
        async with self._lock_for_current_loop():
            await browser.close()
        return True

    async def shutdown(self) -> None:
        """Release transport selection when its owning worker ends, not on UI close."""
        try:
            await self.close()
        finally:
            self._dedicated = None

    async def session(self, operation: str, arguments: dict[str, Any] | None = None) -> Any:
        from agent.contracts.browser import BrowserControl, BrowserStatus, BrowserSettingsCommand
        from agent.mcp.dedicated_browser import DedicatedBrowser, browser_readiness

        if operation == "suggestions":
            reader = self._dedicated.session_address_suggestions if self._dedicated is not None else DedicatedBrowser.address_suggestions
            result = await asyncio.to_thread(reader, str((arguments or {}).get("query", "")))
            if (arguments or {}).get("with_preferences"):
                preferences = self._dedicated._browser_preferences() if self._dedicated is not None else DedicatedBrowser.read_preferences()
                return result, preferences
            return result
        # A running page action must not freeze its already available live view.
        # Read cached pixels only; lifecycle/viewport setup remains serialized.
        if operation == "frame" and self._dedicated is not None and self._lock_for_current_loop().locked():
            cached = self._dedicated.cached_frame()
            if cached is not None:
                return cached
        async with self._lock_for_current_loop():
            if operation == "step_preview":
                # A picture of the page after an agent browser step, for the chat.
                return None if self._dedicated is None else await self._dedicated.step_preview()
            if operation == "youtube_history" and self._busy:
                return {"status": "browser_busy"}
            if operation == "agent_release":
                if self._dedicated is not None and self._dedicated._native is not None and self._dedicated.context is not None:
                    await self._dedicated.release_agent()
                return {}
            if self._dedicated is None and (operation in {"status", "agent_status"} or
                    operation == "control" and (arguments or {}).get("operation") == "close"):
                ready, reason = browser_readiness()
                return BrowserStatus(available=ready, reason=reason, preferences=DedicatedBrowser.read_preferences())
            self._note_owner(operation, arguments)
            if self._dedicated is None:
                if operation not in {"youtube_history", "settings", "manage", "agent_open"} and (operation != "control" or (arguments or {}).get("operation") not in {"open", "preferences"}):
                    raise ValueError("Open the dedicated browser first.")
                await self.close()
                self._dedicated = DedicatedBrowser()
            self._last_activity = time.monotonic()
            if operation == "settings":
                return await self._dedicated.settings_view()
            if operation == "manage":
                return await self._dedicated.manage_settings(BrowserSettingsCommand.model_validate(arguments or {}))
            if operation == "agent_open":
                return await self._dedicated.request_agent_control()
            if operation == "permission":
                from agent.mcp.browser_settings import site_origin
                from urllib.parse import urlsplit
                url = str((arguments or {}).get("url") or "about:blank")
                parsed = urlsplit(url)
                origin = site_origin(parsed.scheme + "://" + parsed.netloc) if url != "about:blank" else url
                policy = self._dedicated.agent_policy(url)
                if policy == "ask" and origin in self._dedicated._approved_origins:
                    policy = "allow"
                return {"permission":policy}
            if operation == "confirmed_navigation":
                from agent.mcp.dedicated_browser import navigation_url
                from agent.mcp.browser_settings import site_origin
                from urllib.parse import urlsplit
                from agent.contracts.browser import BrowserNavigationApproval
                payload = BrowserNavigationApproval.model_validate(arguments or {})
                if not payload.confirm:
                    raise ValueError("Browsing this site requires explicit confirmation.")
                url = navigation_url(payload.url)
                if self._dedicated.control != "agent" or payload.snapshot_id != self._dedicated.snapshot_id or payload.session_id != self._dedicated.session_id:
                    raise ValueError("The browser changed. Read the page again.")
                if self._dedicated.agent_policy(url) == "block":
                    raise ValueError("Agents are blocked from this site in Browser settings.")
                parsed = urlsplit(url)
                self._dedicated._approved_origins.add(site_origin(parsed.scheme + "://" + parsed.netloc))
                return await self._dedicated.tool({"action":"navigate", "url":url})
            if operation == "youtube_history":
                if self._dedicated._browser_preferences().agent_history == "block":
                    return {"status":"history_access_blocked"}
                payload = arguments or {}
                options = {"day_label":payload['day_label']} if payload.get('day_label') else {}
                return await self._dedicated.youtube_history(url=payload.get("url"), **options)
            if operation == "status":
                chat = str((arguments or {}).get("chat") or "")
                return await self._dedicated.status(owner=chat, viewer=bool(chat)) if chat else await self._dedicated.status()
            if operation == "agent_status":
                if self._dedicated._native is not None and self._dedicated.context is not None:
                    self._dedicated._take_agent_turn()
                return await self._dedicated.status(agent=True)
            if operation == "frame":
                return await self._dedicated.frame()
            if operation in {"confirmed", "routine"}:
                payload = arguments or {}
                if not _mutations_allowed():
                    raise ValueError("Enable BROWSER_ALLOW_MUTATIONS for confirmed browser interactions.")
                if not payload.get("snapshot_id") or payload["snapshot_id"] != self._dedicated.snapshot_id:
                    if operation == "routine":
                        from agent.mcp.dedicated_browser import BrowserTargetChanged
                        raise BrowserTargetChanged("The page changed. Read it again.")
                    raise ValueError("The browser page changed since confirmation was prepared. Read the page again.")
                params = dict(payload.get("params") or {})
                if params.get("action") not in {"click", "type", "press_key"}:
                    raise ValueError("Unsupported confirmed browser interaction.")
                if operation == "routine":
                    if self._dedicated._browser_preferences().agent_interactions != "allow":
                        raise ValueError("Routine browser interactions require approval in Browser settings.")
                    await self._dedicated.verify_routine_target(params)
                    if await self._dedicated.sensitive_interaction(params):
                        return {"requires_confirmation":True}
                    return {"observation":await self._dedicated.tool(params)}
                await self._dedicated.verify_snapshot()
                return await self._dedicated.tool(params)
            return await self._dedicated.ui_control(BrowserControl.model_validate(arguments or {}))


_client = _BrowserClient()


async def _reaper_loop() -> None:
    interval = max(float(get_settings().browser_cleanup_interval), 5.0)
    try:
        while True:
            await asyncio.sleep(interval)
            await _client.reap_if_idle()
    except asyncio.CancelledError:
        pass


class _BrowserWorker:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._ready = threading.Event()
        self._reaper: asyncio.Task | None = None

    def submit(self, coro: Any) -> concurrent.futures.Future:
        loop = self._ensure_loop()
        return asyncio.run_coroutine_threadsafe(coro, loop)

    async def shutdown_async(self) -> None:
        loop = self._loop
        thread = self._thread
        if loop is None or thread is None:
            return
        future = asyncio.run_coroutine_threadsafe(_client.close(), loop)
        await asyncio.wrap_future(future)
        loop.call_soon_threadsafe(loop.stop)
        thread.join(timeout=5)
        with self._lock:
            if self._loop is loop:
                self._loop = None
                self._thread = None
                self._ready.clear()

    def shutdown(self) -> None:
        loop = self._loop
        thread = self._thread
        if loop is None or thread is None:
            return
        future = asyncio.run_coroutine_threadsafe(_client.close(), loop)
        future.result(timeout=get_settings().mcp_timeout_seconds)
        loop.call_soon_threadsafe(loop.stop)
        thread.join(timeout=5)
        with self._lock:
            if self._loop is loop:
                self._loop = None
                self._thread = None
                self._ready.clear()

    def _ensure_loop(self) -> asyncio.AbstractEventLoop:
        with self._lock:
            if self._loop is not None and self._thread is not None and self._thread.is_alive():
                return self._loop
            self._ready.clear()
            self._thread = threading.Thread(target=self._run_loop, name="vellum-browser", daemon=True)
            self._thread.start()
        self._ready.wait(timeout=10)
        if self._loop is None:
            raise RuntimeError("Browser worker loop did not start.")
        return self._loop

    def _run_loop(self) -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self._loop = loop
        self._ready.set()
        try:
            self._reaper = loop.create_task(_reaper_loop())
            loop.run_forever()
        finally:
            if self._reaper is not None:
                self._reaper.cancel()
            if self._reaper is not None:
                loop.run_until_complete(
                    asyncio.gather(self._reaper, _client.shutdown(), return_exceptions=True)
                )
            else:
                loop.run_until_complete(_client.shutdown())
            loop.close()


_worker = _BrowserWorker()


async def _run_tool_inner(params: dict[str, Any]) -> str:
    return await _client.call(params)


async def run_tool_async(params: dict[str, Any]) -> str:
    timeout = get_settings().mcp_timeout_seconds
    future: concurrent.futures.Future | None = None
    try:
        future = _worker.submit(_run_tool_inner(params))
        return await asyncio.wait_for(asyncio.wrap_future(future), timeout=timeout)
    except TimeoutError:
        if future is not None:
            future.cancel()
        await _worker.shutdown_async()
        return f"Browser timed out after {timeout} seconds."
    except Exception as exc:
        logger.error("[BROWSER] Error: %s", exc)
        await _worker.shutdown_async()
        return f"Browser failed: {exc}"


def run_tool(params: dict[str, Any]) -> str:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        timeout = get_settings().mcp_timeout_seconds
        future = _worker.submit(_run_tool_inner(params))
        try:
            return future.result(timeout=timeout)
        except TimeoutError:
            future.cancel()
            _worker.shutdown()
            return f"Browser timed out after {timeout} seconds."
        except Exception as exc:
            logger.error("[BROWSER] Error: %s", exc)
            _worker.shutdown()
            return f"Browser failed: {exc}"
    raise RuntimeError("browser_runtime.run_tool cannot run inside an active event loop; use run_tool_async.")


async def shutdown_async() -> None:
    await _worker.shutdown_async()


def shutdown() -> None:
    _worker.shutdown()


def finish_agent_turn(owner: str = "") -> bool:
    """At the end of a turn: close the browser the agent opened for it, or for a chat (owner) the tabs it opened
    (see _BrowserClient.finish_agent_turn)."""
    used = owner and owner in getattr(_client._dedicated, "_turn_tabs", {})
    if not _client._agent_session and not used:
        return False
    future = _worker.submit(_client.finish_agent_turn(owner))
    try:
        return bool(future.result(timeout=get_settings().mcp_timeout_seconds))
    except Exception as exc:  # noqa: BLE001 - tidying up never fails the turn
        logger.debug("[BROWSER] Closing after the turn failed: %s", type(exc).__name__)
        return False


def browser_session(operation: str, arguments: dict[str, Any] | None = None) -> Any:
    """Read/control the same session used by browser tools, never a second worker."""
    future = _worker.submit(_client.session(operation, arguments))
    try:
        return future.result(timeout=get_settings().mcp_timeout_seconds)
    except concurrent.futures.TimeoutError:
        future.cancel()
        raise ValueError("Browser operation timed out. Refresh the panel before retrying.") from None
