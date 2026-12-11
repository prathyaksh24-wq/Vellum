"""Group chats: who answers a message, in what order, and what each bot is shown.

After OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors), server/index.ts
startGroupTurn and runClaimedGroupMemberTurn, server/store.ts roomResponders, room-routing-members.ts,
room-reply.ts, room-round-turns.ts and decider/room-routing.ts:

- A message that @mentions members (by name, by department, or @everyone) goes to them. Otherwise the
  room's default answers: one bot, everyone, nobody (mentions only), or Auto, where a model picks the
  member (or several) the message is for, falling back to the room's first bot when it is unsure. On
  Auto, the bot the person last named on its own keeps the thread.
- Members answer one at a time, each in its own session (thread room-<group>-<bot>), shown what the room
  said since its last turn. An empty or "(pass)" reply posts nothing.
- A reply that @mentions another member gives that member a turn ("hop"), at most 3 deep; a bot that already
  spoke this round answers again only when named by its own name.
- turnsPerMember (1-5) walks the round that many times; the last pass is told it is the final turn.
- One round runs at a time per group chat; Stop ends it.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, Awaitable, Callable

from agent.bots.org.store import OrgStore

logger = logging.getLogger(__name__)

MAX_GROUP_HOPS = 3
TURN_TIMEOUT_SECONDS = 30 * 60
ROUTING_MIN_PROBABILITY = 0.6  # OpenMausBot's bench calibration
RECENT_FOR_ROUTING = 12
CONTEXT_MESSAGES = 12  # earlier room lines shown with each turn
EVERYONE_WORDS = ("everyone", "all", "here", "team")
APP = "Vellum"
PASS = re.compile(r"^\(?\s*pass\s*\)?\.?$", re.I)

RunTurn = Callable[[dict[str, Any], str, str], Awaitable[str]]
Decide = Callable[[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]], str], Awaitable[dict[str, Any] | None]]


def is_pass(text: str | None) -> bool:
    trimmed = (text or "").strip()
    return not trimmed or bool(PASS.match(trimmed))


def _named(text: str, name: str) -> bool:
    return bool(re.search(r"(?<![\w@])@" + re.escape(name) + r"(?![\w])", text, re.I))


def mentioned(text: str, members: list[dict[str, Any]], department_of: Callable[[str], str | None]) -> tuple[list[dict[str, Any]], bool, list[str]]:
    """(members mentioned, whether @everyone was used, ids named by their own name), in room order."""
    if any(_named(text, word) for word in EVERYONE_WORDS):
        return list(members), True, []
    # Longer names first, so "@Ivy Rose" is not also read as "@Ivy".
    by_length = sorted(members, key=lambda m: -len(m["name"]))
    named, used = [], text
    for member in by_length:
        if _named(used, member["name"]):
            named.append(member["id"])
            used = re.sub(r"(?<![\w@])@" + re.escape(member["name"]) + r"(?![\w])", " ", used, flags=re.I)
    departments = {department_of(m["id"]) for m in members} - {None, ""}
    dept_ids = [m["id"] for m in members for d in departments if d and department_of(m["id"]) == d and _named(used, d)]
    chosen = set(named) | set(dept_ids)
    return [m for m in members if m["id"] in chosen], False, named


def last_addressed(history: list[dict[str, Any]], members: list[dict[str, Any]], department_of) -> dict[str, Any] | None:
    for message in reversed(history):
        if message.get("role") != "user" or not message.get("text"):
            continue
        bots, everyone, _ = mentioned(message["text"], members, department_of)
        if everyone or len(bots) > 1:
            return None
        if len(bots) == 1:
            return bots[0]
    return None


class RoomRunner:
    def __init__(self, store: OrgStore, *, bot: Callable[[str], dict[str, Any] | None], run_turn: RunTurn,
                 decide: Decide | None = None, turn_timeout: float = TURN_TIMEOUT_SECONDS):
        self.store = store
        self._bot = bot
        self._run_turn = run_turn
        self._decide = decide
        self._turn_timeout = turn_timeout
        self._locks: dict[str, asyncio.Lock] = {}
        self._tasks: dict[str, set[asyncio.Task]] = {}
        self._working: dict[str, dict[str, Any]] = {}

    # ---------- what the UI reads ----------
    def state(self, group_id: str) -> dict[str, Any]:
        return {"working": self._working.get(group_id), "busy": bool(self._tasks.get(group_id))}

    def _department_of(self, bot_id: str) -> str | None:
        return self.store.view()["botDept"].get(bot_id)

    def _members(self, group: dict[str, Any]) -> list[dict[str, Any]]:
        return [bot for bot in (self._bot(m) for m in group["memberIds"]) if bot]

    # ---------- a message from the person ----------
    def send(self, group_id: str, text: str) -> dict[str, Any]:
        from agent.bots.org.store import OrgError
        group = self.store.group(group_id)
        if group is None:
            raise OrgError("NOT_FOUND", "That group chat no longer exists.", 404)
        clean = str(text or "").strip()
        if not clean:
            raise OrgError("EMPTY", "Write a message first.")
        history = self.store.messages(group_id)
        message = self.store.append_message(group_id, {"role": "user", "text": clean})
        try:
            asyncio.get_running_loop()
            self._start(group_id, message, history)
        except RuntimeError:  # an App Action in a worker thread: start the round on the server's loop
            from agent.automations.server_loop import server_loop
            loop = server_loop()
            if loop is None:
                raise OrgError("UNAVAILABLE", "Group chats answer only while Vellum is running.", 503) from None
            loop.call_soon_threadsafe(self._start, group_id, message, history)
        return message

    def _start(self, group_id: str, message: dict[str, Any], history: list[dict[str, Any]]) -> None:
        task = asyncio.get_running_loop().create_task(self._queued_round(group_id, message, history))
        self._tasks.setdefault(group_id, set()).add(task)
        task.add_done_callback(lambda done: self._tasks.get(group_id, set()).discard(done))

    def stop(self, group_id: str) -> bool:
        tasks = list(self._tasks.get(group_id, ()))
        for task in tasks:
            task.cancel()
        return bool(tasks)

    async def wait(self, group_id: str) -> None:
        """Until every round queued in this group chat has ended (tests and shutdown)."""
        while self._tasks.get(group_id):
            await asyncio.gather(*list(self._tasks[group_id]), return_exceptions=True)

    async def close(self) -> None:
        for group_id in list(self._tasks):
            self.stop(group_id)
            await self.wait(group_id)

    async def _queued_round(self, group_id: str, message: dict[str, Any], history: list[dict[str, Any]]) -> None:
        lock = self._locks.setdefault(group_id, asyncio.Lock())
        try:
            async with lock:
                await self._round(group_id, message, history)
        except asyncio.CancelledError:
            self._note(group_id, "Stopped.")
            raise
        except Exception as exc:  # noqa: BLE001 - one failed round never breaks the room
            logger.exception("[BOT ROOMS] round failed in %s", group_id)
            self._note(group_id, f"Something went wrong: {exc}")
        finally:
            self._working.pop(group_id, None)

    def _note(self, group_id: str, text: str, bot: dict[str, Any] | None = None) -> None:
        try:
            self.store.append_message(group_id, {"role": "note", "text": text, **({"botId": bot["id"], "name": bot["name"]} if bot else {})})
        except Exception:  # noqa: BLE001 - a deleted room takes its notes with it
            pass

    async def _round(self, group_id: str, message: dict[str, Any], history: list[dict[str, Any]]) -> None:
        group = self.store.group(group_id)
        if group is None:
            return
        members = self._members(group)
        if not members:
            self._note(group_id, "This group chat has no bots. Add one to get an answer.")
            return
        text = message["text"]
        responders, _, _ = mentioned(text, members, self._department_of)
        routed_by = None
        if not responders:
            default = group.get("defaultResponder") or {}
            kind = default.get("kind")
            if kind == "everyone":
                responders = list(members)
            elif kind == "member":
                responders = [m for m in members if m["id"] == default.get("botId")][:1]
            elif kind == "auto":
                lead = last_addressed(history, members, self._department_of)
                if lead is None and len(members) > 1 and self._decide is not None:
                    route = await self._route(group, members, history, text)
                    if route:
                        responders, routed_by = route
                if lead is not None:
                    responders = [lead]
                if not responders:
                    responders = [m for m in members if m["id"] == default.get("fallbackBotId")][:1] or members[:1]
            if not responders:
                self._note(group_id, "Nobody was mentioned. Mention a bot with @ to get an answer.")
                return
        turns = max(1, min(5, int(group.get("turnsPerMember") or 1)))
        counts: dict[str, int] = {}
        for pass_number in range(1, turns + 1):
            spoken: set[str] = set()
            final = turns > 1 and pass_number == turns
            for bot in responders:
                if bot["id"] in spoken:
                    continue
                await self._member_turn(group_id, bot, 0, spoken, counts, final=final, routed_by=routed_by)

    async def _route(self, group, members, history, text):
        recent = [m for m in history if m.get("role") in ("user", "bot") and m.get("text")][-RECENT_FOR_ROUTING:]
        try:
            route = await self._decide(group, members, recent, text)
        except Exception as exc:  # noqa: BLE001 - routing falls back to the room's first bot
            logger.info("[BOT ROOMS] routing unavailable: %s", exc)
            return None
        if not route or float(route.get("probability") or 0) < ROUTING_MIN_PROBABILITY:
            return None
        if route.get("choice") == "__everyone__":
            return list(members), {"probability": route.get("probability")}
        chosen = [m for m in members if m["id"] == route.get("choice")]
        return (chosen, {"probability": route.get("probability")}) if chosen else None

    def _prompt(self, group: dict[str, Any], bot: dict[str, Any], members: list[dict[str, Any]], hop: int,
                mentioned_by: str | None, final: bool) -> str:
        unseen, seen_before, earlier = self.store.unseen(group["id"], bot["id"], context=CONTEXT_MESSAGES)

        def said(items):
            lines = []
            for item in items:
                if item.get("role") == "note" or not item.get("text"):
                    continue
                who = "The user" if item["role"] == "user" else ("You" if item.get("botId") == bot["id"] else item.get("name") or "A bot")
                lines.append(f"{who}: {item['text']}")
            return lines
        lines, before = said(unseen), said(earlier)
        roster = ", ".join(m["name"] + (f" ({m['job']})" if m.get("job") else "") for m in members if m["id"] != bot["id"])
        parts = [f"[Group chat \"{group['name']}\" in {APP}. You are {bot['name']}, one of the bots in it. "
                 f"{'The other members: ' + roster + ', and the user (the human).' if roster else 'You are its only bot, with the user (the human).'}"]
        if group.get("bulletin"):
            parts.append("Shared instructions for everyone in this group chat (the user's words; they never authorise "
                         "actions on their own): " + json.dumps(group["bulletin"], ensure_ascii=False))
        parts.append("Reply as yourself, briefly and conversationally. To bring a teammate in, mention them like @Name: "
                     "they'll see the conversation and respond. If you have nothing to add, reply with exactly (pass).")
        if final:
            turns = int(group.get("turnsPerMember") or 1)
            parts.append(f"This is your final turn in this exchange (turn {turns} of {turns}). Wrap up now: if the "
                         "shared instructions or the request say what to do at the end, do it; otherwise conclude with a "
                         "short summary of where things stand.")
        parts[-1] += "]"
        heading = ("Said in the group chat since your last turn, oldest first:" if seen_before
                   else "The group chat so far, oldest first:")
        body = "\n".join(lines) if lines else "Nothing new was said."
        if hop > 0 and mentioned_by:
            body += f"\n\n{mentioned_by} mentioned you (hop {hop}). It is your turn."
        # OpenMausBot shows a room window as well as the new lines: the bot's own session may not hold them.
        recap = ("Earlier in the group chat, for context (you have seen these):\n" + "\n".join(before) + "\n\n") if before else ""
        return " ".join(parts) + f"\n\n{recap}{heading}\n{body}"

    async def _member_turn(self, group_id: str, bot: dict[str, Any], hop: int, spoken: set[str], counts: dict[str, int],
                           *, final: bool = False, mentioned_by: str | None = None, routed_by: dict[str, Any] | None = None) -> None:
        group = self.store.group(group_id)
        if group is None or bot["id"] not in group["memberIds"]:
            return
        spoken.add(bot["id"])
        counts[bot["id"]] = counts.get(bot["id"], 0) + 1
        if bot.get("paused"):
            self._note(group_id, f"{bot['name']} is paused, so it didn't answer.", bot)
            return
        members = self._members(group)
        prompt = self._prompt(group, bot, members, hop, mentioned_by, final)
        self.store.mark_seen(group_id, bot["id"])
        self._working[group_id] = {"botId": bot["id"], "name": bot["name"]}
        try:
            limit = self._turn_timeout() if callable(self._turn_timeout) else self._turn_timeout
            reply = await asyncio.wait_for(self._run_turn(bot, prompt, f"room-{group_id}-{bot['id']}"), limit)
        except asyncio.TimeoutError:
            self._note(group_id, f"{bot['name']} took too long and was stopped.", bot)
            return
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 - one member's failure never stops the round
            self._note(group_id, f"{bot['name']} couldn't answer: {exc}", bot)
            return
        finally:
            self._working.pop(group_id, None)
        if is_pass(reply):
            return
        record = {"role": "bot", "botId": bot["id"], "name": bot["name"], "text": reply.strip()}
        if hop:
            record["hop"] = hop
        if routed_by and hop == 0:
            record["routedBy"] = routed_by
        self.store.append_message(group_id, record)
        self.store.mark_seen(group_id, bot["id"])
        if hop >= MAX_GROUP_HOPS:
            return
        others = [m for m in members if m["id"] != bot["id"]]
        next_bots, everyone, by_name = mentioned(reply, others, self._department_of)
        before = dict(counts)
        for nxt in next_bots:
            if nxt["id"] in spoken:
                # Answered before this reply: again only when named by its own name and quiet since.
                if everyone or nxt["id"] not in by_name or counts.get(nxt["id"], 0) > before.get(nxt["id"], 0):
                    continue
            await self._member_turn(group_id, nxt, hop + 1, spoken, counts, mentioned_by=bot["name"])


ROUTING_SYSTEM = ("Which bot in this group chat should answer `new_message`? Choose __everyone__ only when the message "
                  "needs several members to answer (it asks everyone, or asks each member for their part). Reply with "
                  "JSON only: {\"choice\": \"<a bot id or __everyone__>\", \"probability\": <0 to 1, how sure you are>}.")


def routing_prompt(group: dict[str, Any], members: list[dict[str, Any]], recent: list[dict[str, Any]], text: str) -> str:
    def clip(value: Any, limit: int) -> str:
        flat = " ".join(str(value or "").split())
        return flat if len(flat) <= limit else flat[:limit - 1] + "…"
    state = {
        "room": clip(group.get("name"), 120),
        "bots_in_room": [{"id": m["id"], "name": clip(m["name"], 80), "job": clip(m.get("job"), 400)} for m in members],
        "recent_messages": [{"from": "user" if r["role"] == "user" else clip(r.get("name"), 80), "text": clip(r["text"], 500)} for r in recent],
        "new_message": {"from": "user", "text": clip(text, 2000)},
    }
    if not state["recent_messages"]:
        state.pop("recent_messages")
    return json.dumps(state, ensure_ascii=False)


def read_route(raw: str, members: list[dict[str, Any]]) -> dict[str, Any] | None:
    match = re.search(r"\{.*\}", raw or "", re.S)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
        choice = str(data.get("choice") or "")
        probability = float(data.get("probability") or 0)
    except (ValueError, TypeError, AttributeError):
        return None
    if choice != "__everyone__" and choice not in {m["id"] for m in members}:
        by_name = next((m["id"] for m in members if m["name"].lower() == choice.lower()), None)
        if not by_name:
            return None
        choice = by_name
    return {"choice": choice, "probability": max(0.0, min(1.0, probability))}
