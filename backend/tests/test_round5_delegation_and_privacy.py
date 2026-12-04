"""Round 5: parallel specialist checks, the routing pool lock and connector privacy."""
from __future__ import annotations

import asyncio
import threading
import time
from types import SimpleNamespace

import pytest

from agent.master import runtime as runtime_module
from agent.mcp.plugin_runtime import PluginMcpRuntimeError, _privacy_safe_arguments


def _binding(*tools):
    return SimpleNamespace(profile=SimpleNamespace(tools=SimpleNamespace(allow=list(tools))))


def test_names_and_ordinary_text_reach_connected_apps():
    args = {"channel": "C123", "text": "Vellum Integration failed to add the note for Priya in Notion."}
    assert _privacy_safe_arguments(args) == args


def test_hard_secrets_are_withheld_with_a_reason():
    with pytest.raises(PluginMcpRuntimeError, match="Withheld"):
        _privacy_safe_arguments({"text": "my card is 4111 1111 1111 1111"})


def test_specialist_slots_cap_parallel_work_and_serialize_the_screen():
    active, screen_active, peak, screen_peak = [0], [0], [0], [0]
    lock = threading.Lock()

    def run(binding):
        with runtime_module._delegation_slot(binding):
            screen = runtime_module.uses_screen(binding)
            with lock:
                active[0] += 1; peak[0] = max(peak[0], active[0])
                if screen:
                    screen_active[0] += 1; screen_peak[0] = max(screen_peak[0], screen_active[0])
            time.sleep(0.05)
            with lock:
                active[0] -= 1
                if screen:
                    screen_active[0] -= 1

    bindings = [_binding("browser_navigate"), _binding("browser.session.open"), _binding("books.discover"),
                _binding("calendar.events"), _binding("youtube.watch_history"), _binding("sports.scoreboard")]
    threads = [threading.Thread(target=run, args=(b,)) for b in bindings]
    for t in threads: t.start()
    for t in threads: t.join(5)
    assert peak[0] == runtime_module.MAX_PARALLEL_SPECIALISTS
    assert screen_peak[0] == 1


def test_a_nested_delegation_never_waits_for_its_own_slot():
    done = []
    def run():
        with runtime_module._delegation_slot(_binding("browser_navigate")):
            with runtime_module._delegation_slot(_binding("browser_navigate")):
                done.append(True)
    t = threading.Thread(target=run); t.start(); t.join(2)
    assert done == [True]


def test_the_credential_pool_leases_from_several_event_loops(tmp_path):
    # Each synchronous specialist model call runs its own asyncio.run loop.
    from agent.llm.routing.pool import CredentialPool
    from agent.llm.routing.store import RoutingStore
    from tests.test_credential_pool import add_credential
    store = RoutingStore(tmp_path / "routing.db")
    add_credential(store, "one")
    pool = CredentialPool(store)
    errors = []
    def lease():
        try:
            asyncio.run(pool.lease("openrouter", "some/model"))
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
    asyncio.run(pool.lease("openrouter", "some/model"))
    threads = [threading.Thread(target=lease, daemon=True) for _ in range(4)]
    for t in threads: t.start()
    for t in threads: t.join(5)
    assert not any(t.is_alive() for t in threads), "a lease hung across event loops"
    assert not [e for e in errors if "event loop" in str(e)]
