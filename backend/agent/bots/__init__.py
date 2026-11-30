"""The user's own bots (see store.py), their ready-made roles and their persona in chat."""
from agent.bots.persona import bot_instructions, bot_scope, current_bot
from agent.bots.roles import ROLES, public_roles, role_by_id
from agent.bots.store import BotError, BotStore, bot_store

__all__ = ["BotError", "BotStore", "ROLES", "bot_instructions", "bot_scope", "bot_store", "current_bot", "public_roles", "role_by_id"]
