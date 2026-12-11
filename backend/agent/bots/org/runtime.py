"""The app's one group chat runner, wired to how a bot answers and to the model that routes Auto rooms."""
from __future__ import annotations

import asyncio
from typing import Any

from agent.bots.org.rooms import ROUTING_SYSTEM, RoomRunner, read_route, routing_prompt
from agent.bots.org.store import org_store

_runner: RoomRunner | None = None


def _bot(bot_id: str) -> dict[str, Any] | None:
    from agent.bots import BotError, bot_store
    try:
        return bot_store().get(bot_id)
    except BotError:
        return None


async def run_member_turn(bot: dict[str, Any], prompt: str, thread_id: str) -> str:
    """One turn of a bot in a group chat: on its own engine (Claude Code, Codex) or Vellum's harness as the bot."""
    from agent import api
    if api._bot_engine(bot):
        return (await api._engine_chat(bot, prompt, thread_id)).answer
    model = bot.get("model")
    if not model:
        from agent.automations.runner import active_chat_model
        model = await asyncio.to_thread(active_chat_model)
    return (await api._run_agent(prompt, thread_id, model, None, None, bot_persona=bot)).answer


async def decide_responder(group: dict[str, Any], members: list[dict[str, Any]], recent: list[dict[str, Any]], text: str):
    """Auto rooms: one small call to the memory engines' model picks who the message is for."""
    from agent.memory.learner import ask_model
    raw = await asyncio.to_thread(ask_model, ROUTING_SYSTEM, routing_prompt(group, members, recent, text), timeout=30.0)
    return read_route(raw, members)


def room_runner() -> RoomRunner:
    global _runner
    if _runner is None:
        from agent.bots.place import group_turn_seconds  # You and your bots > Limits > Stop a group turn after
        _runner = RoomRunner(org_store(), bot=_bot, run_turn=run_member_turn, decide=decide_responder,
                             turn_timeout=group_turn_seconds)
    return _runner


async def stop_rooms() -> None:
    if _runner is not None:
        await _runner.close()
