"""Which model drives computer use when the chat runs on a local model.

Small local models (Gemma 4 12B, Qwen 9B) loop on desktop tool calls: they
re-take snapshots, reuse stale refs and give up. Once a turn starts using the
computer, Vellum hands the rest of that turn to a capable free OpenRouter model
(the user asked for this on 2026-12-02), never a paid one. Chats that never
touch the computer stay on the user's local model.
"""

from __future__ import annotations

import os
from typing import Any

COMPUTER_TOOLS = frozenset({"agent_desktop", "computer_use"})
# Strongest free tool-calling models first; openrouter/free picks any free model.
PREFERRED_FREE_MODELS = (
    "nvidia/nemotron-3-ultra-550b-a55b:free",
    "nvidia/nemotron-3.5-super-vl:free",
    "google/gemma-4-31b-it:free",
    "openrouter/free",
)


def is_local_model(model_id: str | None) -> bool:
    from agent.llm.providers import get_provider_registry

    registry = get_provider_registry()
    model_id = str(model_id or "").strip()
    if not model_id:
        try:
            entry = registry.current_model()
        except Exception:
            return False
        return entry.provider in {"ollama", "local", "lmstudio", "llamacpp"}
    if model_id.startswith(("ollama/", "local/")):
        return True
    entry = registry._find_by_id(model_id)  # noqa: SLF001 - read-only lookup
    return bool(entry and entry.provider in {"ollama", "local", "lmstudio", "llamacpp"})


def computer_use_model() -> str | None:
    """A free OpenRouter model for computer use, or None without an OpenRouter key."""
    return free_cloud_model("VELLUM_COMPUTER_USE_MODEL")


def free_cloud_model(override_env: str = "") -> str | None:
    """The strongest available free OpenRouter model, or None without an OpenRouter key.

    Never a paid model. ``override_env`` names an env var that may pin one.
    """
    override = os.environ.get(override_env, "").strip() if override_env else ""
    from agent.llm.providers import available_models, configured_provider_keys

    if not configured_provider_keys().get("openrouter"):
        return None
    ids = {entry.id for entry in available_models()}
    if override and override in ids:
        return override
    for model_id in PREFERRED_FREE_MODELS:
        if model_id in ids:
            return model_id
    return next((model_id for model_id in sorted(ids) if model_id.endswith(":free")), None)


def model_label(model_id: str | None) -> str:
    if not model_id:
        return ""
    try:
        from agent.llm.providers import available_models

        entry = next((m for m in available_models() if m.id == model_id), None)
    except Exception:  # noqa: BLE001 - catalog unavailable: show the id
        entry = None
    return str(getattr(entry, "label", "") or model_id)


def computer_used_this_turn(messages: list[Any]) -> bool:
    for message in reversed(list(messages or [])):
        kind = getattr(message, "type", "")
        if kind in {"human", "user"} and not str(getattr(message, "id", "") or "").startswith("steer-"):
            return False
        for call in getattr(message, "tool_calls", None) or []:
            name = call.get("name")
            if name == "tool_call" and isinstance(call.get("args"), dict):
                name = call["args"].get("name") or call["args"].get("tool_name")
            if name in COMPUTER_TOOLS:
                return True
    return False
