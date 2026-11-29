"""Which bot a chat belongs to, so a bot's tools act on that bot's own computer."""
from __future__ import annotations

import threading

_lock = threading.Lock()
_threads: dict[str, str] = {}
_LIMIT = 2000


def bind(thread_id: str | None, bot_id: str | None) -> None:
    if not thread_id or not bot_id:
        return
    with _lock:
        _threads.pop(str(thread_id), None)
        _threads[str(thread_id)] = str(bot_id)
        while len(_threads) > _LIMIT:
            _threads.pop(next(iter(_threads)))


def bot_for_thread(thread_id: str | None) -> str | None:
    if not thread_id:
        return None
    with _lock:
        return _threads.get(str(thread_id))


def clear() -> None:
    with _lock:
        _threads.clear()
