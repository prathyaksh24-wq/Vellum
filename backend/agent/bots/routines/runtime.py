"""The app's one routine scheduler, wired to how a bot answers and where its chat lives.

A run is a turn of the bot on its own engine: Claude Code or Codex for a bot that runs on one, else
Vellum's harness with the bot's persona (the bot's model, or the composer's when it has none). The
report is posted into the bot's chat: the routine's chosen results chat, else the bot's newest chat,
else a new one. It is also added to that chat's history, so replying to it continues from it.
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from agent.bots.routines.scheduler import RoutineScheduler
from agent.bots.routines.store import routine_store

logger = logging.getLogger(__name__)
_scheduler: RoutineScheduler | None = None


def _bot(bot_id: str) -> dict[str, Any] | None:
    from agent.bots import BotError, bot_store
    try:
        return bot_store().get(bot_id)
    except BotError:
        return None


async def run_bot_turn(bot: dict[str, Any], routine: dict[str, Any], prompt: str, thread_id: str) -> str:
    from agent import api
    if api._bot_engine(bot):
        response = await api._engine_chat(bot, prompt, thread_id)
        return response.answer
    model = routine.get("model") or bot.get("model")
    if not model:
        from agent.automations.runner import active_chat_model
        model = await asyncio.to_thread(active_chat_model)
    response = await api._run_agent(prompt, thread_id, model, None, None, bot_persona=bot)
    return response.answer


def _bot_chat(lifecycle, bot_id: str, wanted: str | None) -> dict[str, Any] | None:
    chats = [chat for chat in lifecycle.list_view() if str(chat.get("agent_id") or "") == bot_id and not chat.get("archived")]
    if wanted:
        chosen = next((chat for chat in chats if chat.get("id") == wanted or chat.get("thread_id") == wanted), None)
        if chosen:
            return chosen
    return max(chats, key=lambda chat: str(chat.get("updated_at") or ""), default=None)


async def post_report(bot: dict[str, Any], routine: dict[str, Any], run: dict[str, Any], text: str) -> dict[str, Any] | None:
    from uuid import uuid4

    from agent import api
    from agent.conversations.lifecycle import ConversationLifecycle

    lifecycle = ConversationLifecycle(path=api._UI_CONVERSATIONS_PATH)
    message = {"role": "assistant", "text": text, "id": run["id"],
               "routine": {"id": routine["id"], "name": routine["name"], "runId": run["id"]}}

    def save() -> dict[str, Any]:
        chat = _bot_chat(lifecycle, bot["id"], routine.get("resultsThreadId"))
        if chat is None:
            chat_id = f"bot-{bot['id']}-{uuid4().hex[:10]}"
            chat = {"id": chat_id, "thread_id": chat_id, "title": bot.get("name") or "Chat", "agent_id": bot["id"], "messages": []}
        messages = list(chat.get("messages") or [])
        if not any(m.get("id") == run["id"] for m in messages if isinstance(m, dict)):
            messages.append(message)
        lifecycle.save(str(chat["id"]), {**chat, "messages": messages})
        return chat

    chat = await asyncio.to_thread(save)
    thread_id = str(chat.get("thread_id") or chat["id"])
    try:
        await api._checkpoint_specialist_exchange(None, f"**{routine['name']}**\n\n{text}", thread_id, bot.get("model"))
    except Exception as exc:  # noqa: BLE001 - the chat shows it either way
        logger.warning("[BOT ROUTINES] couldn't add the report to the chat's history: %s", exc)
    return {"threadId": str(chat["id"]), "messageId": run["id"]}


def routine_scheduler() -> RoutineScheduler:
    global _scheduler
    if _scheduler is None:
        _scheduler = RoutineScheduler(routine_store(), bots=_bot, run_turn=run_bot_turn, deliver=post_report)
    return _scheduler


async def start_routines() -> None:
    try:
        await routine_scheduler().start()
    except Exception:  # noqa: BLE001 - routines never stop the app from starting
        logger.exception("[BOT ROUTINES] scheduler didn't start")


async def stop_routines() -> None:
    if _scheduler is not None:
        await _scheduler.stop()


__all__ = ["post_report", "routine_scheduler", "run_bot_turn", "start_routines", "stop_routines"]
