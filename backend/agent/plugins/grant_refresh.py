"""Keep connector sign-ins alive without asking the user again.

Most providers rotate the refresh token on every use, so spending one twice (two
threads, or the app beside another Vellum process) ends the sign-in. Everything
that renews a grant therefore does it under one lock per connector, shared by
every process on this device, and re-reads the saved grant inside that lock.

Refresh tokens also lapse when nobody uses them, so the running app renews idle
grants in the background.
"""
from __future__ import annotations

from contextlib import contextmanager
from importlib import import_module
import logging
import os
from pathlib import Path
import threading
import time

import httpx

logger = logging.getLogger(__name__)

# plugin id -> (module, factory) for every grant Vellum can renew by itself.
SERVICES = {name: (f"agent.plugins.{module}", f"{name}_service") for name, module in {
    "notion": "notion", "airtable": "airtable", "slack": "slack", "linear": "linear",
    **{name: f"{name}_connection" for name in (
        "district", "swiggy", "zomato", "asana", "clickup", "hubspot", "supabase",
        "vercel", "exa", "firecrawl", "apify", "tavily")},
}.items()}
# Idle grants are renewed this often; ones in use renew themselves on demand.
IDLE_RENEWAL_SECONDS = 12 * 3600
CHECK_EVERY_SECONDS = 30 * 60
LOCK_WAIT_SECONDS = 60


def _try_lock(handle) -> bool:
    try:
        if os.name == "nt":
            import msvcrt
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return True
    except OSError:
        return False


class GrantBusy(RuntimeError):
    pass


@contextmanager
def grant_lock(name: str, wait: float = LOCK_WAIT_SECONDS):
    """Exclusive right, across processes, to spend this connector's refresh token."""
    folder = Path(os.environ.get("VELLUM_GRANT_LOCKS") or Path.home() / ".vellum" / "locks")
    folder.mkdir(parents=True, exist_ok=True)
    with open(folder / f"{name}.lock", "a+b") as handle:
        deadline = time.monotonic() + wait
        while not _try_lock(handle):
            if time.monotonic() > deadline:
                raise GrantBusy(name)
            time.sleep(0.1)
        try:
            yield
        finally:
            if os.name == "nt":
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def save_renewed(save, data) -> None:
    """Save a renewed grant, trying hard: the previous refresh token is spent."""
    for pause in (0.2, 1.0, None):
        try:
            return save(data)
        except Exception:
            if pause is None:
                raise
            time.sleep(pause)


def unauthorized(error: BaseException) -> bool:
    """True if a provider answered HTTP 401, however deeply it is wrapped. A 401
    is refused before anything runs, so repeating the request is safe."""
    pending, seen = [error], set()
    while pending and len(seen) < 32:
        item = pending.pop()
        if id(item) in seen:
            continue
        seen.add(id(item))
        if isinstance(item, httpx.HTTPStatusError) and item.response.status_code == 401:
            return True
        pending.extend(getattr(item, "exceptions", ()) or ())
        pending.extend(link for link in (item.__cause__, item.__context__) if link is not None)
    return False


def service_for(plugin_id: str):
    entry = SERVICES.get(plugin_id)
    return getattr(import_module(entry[0]), entry[1])() if entry else None


def renew_rejected(plugin_id: str, headers: dict | None) -> bool:
    """After a 401: True when a different, renewed access token is now saved."""
    service = service_for(plugin_id)
    used = str((headers or {}).get("Authorization") or "").removeprefix("Bearer ").strip()
    if service is None or not used or not hasattr(service, "renew"):
        return False
    try:
        return service.renew(used)
    except Exception as exc:  # noqa: BLE001 - the original 401 is what gets reported
        logger.warning("Connector renewal failed: plugin=%s error_type=%s", plugin_id, type(exc).__name__)
        return False


def keep_alive_once(services=None) -> dict[str, str]:
    """Renew every idle grant. One provider's failure never affects another."""
    outcome = {}
    for name in services if services is not None else SERVICES:
        try:
            service = service_for(name)
            outcome[name] = service.keep_alive(IDLE_RENEWAL_SECONDS) if service.enabled() else "disabled"
        except Exception as exc:  # noqa: BLE001
            outcome[name] = "failed"
            logger.warning("Connector keep-alive failed: plugin=%s error_type=%s", name, type(exc).__name__)
    return outcome


def start_keep_alive() -> threading.Event:
    """Background renewal for the running app. Set the returned event to stop it."""
    stop = threading.Event()

    def loop():
        # Leave startup to the chat; nothing here is urgent.
        delay = 90
        while not stop.wait(delay):
            keep_alive_once()
            delay = CHECK_EVERY_SECONDS

    threading.Thread(target=loop, daemon=True, name="vellum-connector-keep-alive").start()
    return stop
