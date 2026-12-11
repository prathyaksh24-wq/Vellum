"""Sending on the person's behalf, after OpenMausBot's outbound rule (packages/phone-protocol/src/outbound.ts,
Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors).

A bot's app or MCP tool that sends something to someone (an email, a message, a post, an invite) or moves money
waits for the person's OK, unless the bot's "Sending on your behalf" rule sends without asking. Reading and drafting
don't count. With no rule of its own a bot asks, except at Full access, where it sends.
"""
from __future__ import annotations

import json
import re
from typing import Any

SEND_VERBS = {"SEND", "SENDS", "REPLY", "RESPOND", "FORWARD", "POST", "PUBLISH", "TWEET", "RETWEET", "BROADCAST",
              "INVITE", "SHARE", "REFUND", "CHARGE", "PAY", "PAYOUT", "TRANSFER", "BUY", "PURCHASE", "DIAL"}
# Creating one of these is sending it: a created comment is one someone reads.
CREATE_VERBS = {"CREATE", "CREATION", "ADD", "NEW", "MAKE"}
SENT_NOUNS = {"MESSAGE", "COMMENT", "POST", "EMAIL", "MAIL", "INVOICE", "PAYMENT", "REFUND", "REPLY", "TWEET", "DM", "CALL"}
# A read verb first means the rest is what is read: REDDIT_GET_POST fetches a post, it does not post.
READ_VERBS = {"GET", "LIST", "FETCH", "SEARCH", "READ", "FIND", "RETRIEVE", "LOOKUP", "DOWNLOAD", "VIEW", "CHECK", "COUNT"}
KNOWN_READ_SLUGS = {"GMAIL_FETCH_EMAILS", "GMAIL_GET_PROFILE", "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
                    "GMAIL_FETCH_MESSAGE_BY_THREAD_ID", "GOOGLECALENDAR_EVENTS_LIST", "GOOGLECALENDAR_EVENTS_GET",
                    "GOOGLECALENDAR_FIND_EVENT", "GOOGLECALENDAR_LIST_CALENDARS"}
_COMPOSIO = re.compile(r"^(?:[A-Z][A-Z0-9]*|_[A-Z0-9]+)_[A-Z0-9_]+$")


def action_tokens(name: str) -> list[str]:
    """The action part of a tool name as upper-case words: a Composio TOOLKIT_ACTION drops its toolkit, an MCP
    server's mcp__server__action drops its server."""
    action = str(name or "")
    if action.startswith("mcp__"):
        action = "_".join(action.split("__")[2:])
    elif _COMPOSIO.match(action):
        start = 1 if action.startswith("_") else 0
        action = action[action.index("_", start) + 1:]
    action = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", action).upper()
    return [token for token in re.split(r"[^A-Z0-9]+", action) if token]


def is_read_only(name: str) -> bool:
    if name in KNOWN_READ_SLUGS:
        return True
    tokens = action_tokens(name)
    return bool(tokens) and tokens[0] in READ_VERBS


def is_outbound(name: str) -> bool:
    """Does this tool send something to someone, or move money?"""
    tokens = action_tokens(name)
    if not tokens or is_read_only(name):
        return False
    if any(token in SEND_VERBS for token in tokens):
        return True
    if "DRAFT" in tokens:
        return False
    return any(t in CREATE_VERBS for t in tokens) and any(t in SENT_NOUNS for t in tokens)


def policy(bot: dict[str, Any], settings: dict[str, Any]) -> str:
    """The bot's rule: its own, or without one, sending freely at Full access and asking otherwise."""
    rule = settings.get("outbound")
    if isinstance(rule, dict):
        rule = rule.get("policy")
    if rule in {"ask", "allow"}:
        return rule
    return "allow" if bot.get("approval") == "full" else "ask"


def _thread_id() -> str | None:
    """The chat this tool call runs in, so the app shows the card in that conversation."""
    try:
        from langchain_core.runnables.config import ensure_config
        value = (ensure_config().get("configurable") or {}).get("thread_id")
        return str(value) if value else None
    except Exception:  # noqa: BLE001 - outside a run there is no chat
        return None


def _phrase(tool: str) -> str:
    return " ".join(action_tokens(tool)).lower() or tool


def confirm(bot: dict[str, Any], settings: dict[str, Any], calls: list[dict[str, Any]], app: str) -> str | None:
    """Wait for the person's OK on the sends among ``calls`` ({tool, arguments}). None when they may go out,
    otherwise the reason for the model. A tool on the bot's alwaysAllow list never asks."""
    always = set(settings.get("alwaysAllow") or [])
    sends = [c for c in calls if is_outbound(c["tool"]) and c["tool"] not in always]
    if not sends or policy(bot, settings) == "allow":
        return None
    from agent.harness import get_harness
    shown = []
    for call in sends[:5]:
        args = json.dumps(call.get("arguments") or {}, ensure_ascii=False, indent=1)
        shown.append({"tool": call["tool"], "action": _phrase(call["tool"]), "arguments": args[:1500]})
    name = bot.get("name") or "Your bot"
    what = ", ".join(s["action"] for s in shown) + (f" (+{len(sends) - 5} more)" if len(sends) > 5 else "")
    decision = get_harness().request_approval(f"Send to {app}?" if app else "Send on your behalf?", {
        "kind": "bot_send", "bot_id": bot.get("id"), "bot_name": name, "app": app, "action": "send",
        "calls": shown, "more": max(0, len(sends) - 5), "thread_id": _thread_id(),
        # "Always allow" stops this bot asking about these tools (its alwaysAllow list, OMB allowKey).
        "allow_keys": sorted({c["tool"] for c in sends}),
        "description": f"{name} wants to {what} through {app or 'a connected app'}. Nothing is sent until you approve."})
    if decision == "approved":
        return None
    return ("The user did not approve sending this, so nothing was sent. Tell them, and don't try to send it another "
            "way." if decision == "denied" else "Nobody answered the send approval in time, so nothing was sent. Tell the user.")
