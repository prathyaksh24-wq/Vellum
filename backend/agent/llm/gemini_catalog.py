"""Gemini chat models offered to the user's own Google AI Studio key.

Gemini is reached through Google's OpenAI-compatible endpoint. Which models a key
can use (including free-tier ones) is only known from the live list, so Vellum
reads it with the key and caches it briefly. Google's free tier may use prompts and
responses to improve its products and lets human reviewers read them; every Gemini
model is labelled with that, and the disclosure receipts record it.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
import urllib.request
from typing import Any, Callable

GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
TRAINING_NOTICE = "Google may train on and review these chats"
_CACHE_SECONDS = 600
_SKIP = ("embedding", "imagen", "image", "tts", "audio", "live", "veo", "aqa", "learnlm", "robotics")
_lock = threading.Lock()
_cache: dict[str, tuple[float, tuple[str, ...]]] = {}


def _api_key() -> str:
    from agent.config import get_settings

    return str(getattr(get_settings(), "google_api_key", "") or "").strip()


def _fetch_ids(key: str) -> tuple[str, ...]:
    request = urllib.request.Request(GEMINI_BASE_URL + "models", headers={"Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(request, timeout=10) as response:  # noqa: S310 - fixed https URL
        payload = json.load(response)
    ids = []
    for item in payload.get("data") or []:
        model_id = str(item.get("id") or "").removeprefix("models/")
        lowered = model_id.casefold()
        if "gemini" in lowered and not any(part in lowered for part in _SKIP):
            ids.append(model_id)
    return tuple(sorted(set(ids), reverse=True))


def live_model_ids() -> tuple[str, ...]:
    """Vellum ids (``gemini/<model>``) the configured key can use; empty without a key."""

    key = _api_key()
    if not key:
        return ()
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    with _lock:
        cached = _cache.get(digest)
        if cached and time.monotonic() - cached[0] < _CACHE_SECONDS:
            return cached[1]
    try:
        ids = tuple("gemini/" + model_id for model_id in _fetch_ids(key))
    except Exception:
        ids = cached[1] if cached else ()
    with _lock:
        _cache[digest] = (time.monotonic(), ids)
    return ids


def _label(model_id: str) -> str:
    name = model_id.removeprefix("gemini/").replace("-", " ").title().replace("Gemini", "Gemini")
    return f"{name} ({TRAINING_NOTICE})"


def live_gemini_models(entry_type: Callable[..., Any]) -> list[Any]:
    return [entry_type(model_id, _label(model_id), "gemini", 1_048_576,
                       "fast" if any(word in model_id for word in ("flash", "lite")) else "flagship", False,
                       ("completion", "tools"), "compatible")
            for model_id in live_model_ids()]


def reset_cache() -> None:
    with _lock:
        _cache.clear()
