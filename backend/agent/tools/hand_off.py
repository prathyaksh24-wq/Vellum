"""The local model's way to ask a stronger cloud model to finish the task (see agent.handoffs)."""

from __future__ import annotations

from langchain_core.tools import tool


@tool
def hand_off(reason: str) -> str:
    """Hand the rest of this task to a stronger model when you can't finish it yourself.

    Use it when no skill covers the task and you're unsure how to do it, when a tool keeps failing, or when
    the task needs more reasoning than you can give. Say why in a few words, for example "no skill for
    Swiggy orders". The model the user chose (or Claude Code, Codex or a free cloud model) continues right
    away with the same tools, and the user sees the switch.
    """
    from agent import handoffs
    from agent.computer_use.model_choice import is_local_model

    if not is_local_model(None):
        return "You are already a cloud model. Continue the task yourself."
    if not handoffs.enabled():
        return "Hand-offs are turned off in Settings > Memory. Continue the task yourself, or tell the user what you could not do."
    try:
        from langgraph.config import get_config

        thread_id = str(((get_config() or {}).get("configurable") or {}).get("thread_id") or "")
    except Exception:  # noqa: BLE001 - outside a graph run
        thread_id = ""
    target = handoffs.target_model(thread_id)
    if not target:
        return ("No model is available to hand this to (sign in to Claude Code or Codex, or add an OpenRouter key). "
                "Continue the task yourself, or tell the user what you could not do.")
    return f"Handing this to {handoffs.label(target)}. It continues from here."
