"""The local model's way to ask a stronger cloud model to finish the task (see agent.handoffs)."""

from __future__ import annotations

from langchain_core.tools import tool


@tool
def hand_off(reason: str) -> str:
    """Hand the rest of this task to a stronger cloud model when you can't finish it yourself.

    Use it when no skill covers the task and you're unsure how to do it, when a tool keeps failing, or when
    the task needs more reasoning than you can give. Say why in a few words, for example "no skill for
    Swiggy orders". The cloud model continues right away with the same tools and the user sees the switch.
    """
    from agent import handoffs
    from agent.computer_use.model_choice import is_local_model, model_label

    if not is_local_model(None):
        return "You are already a cloud model. Continue the task yourself."
    if not handoffs.enabled():
        return "Hand-offs are turned off in Settings > Memory. Continue the task yourself, or tell the user what you could not do."
    target = handoffs.target_model()
    if not target:
        return "No cloud model is available (an OpenRouter key is needed). Continue the task yourself, or tell the user what you could not do."
    return f"Handing this to {model_label(target) or target}. It continues from here."
