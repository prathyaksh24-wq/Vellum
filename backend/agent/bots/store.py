"""The user's own bots: what each one is called, looks like, does and runs on.

Bots live in data/bots.json beside the other workspace data. A bot's chats are ordinary
conversations tagged with its id (agent_id), and its computer is keyed by the same id, so the
id is chosen once and never changes, even when the bot is renamed.

One bot at most is the Chief of Staff. The first bot the user makes becomes it unless they
choose otherwise, and deleting the Chief leaves the place empty rather than promoting another.
Layout and behaviour follow OpenMausBot (Apache-2.0); the store itself is Vellum's.
"""
from __future__ import annotations

import json
import os
import random
import re
import threading
import time
from pathlib import Path
from typing import Any

from agent.bots.roles import ROLES, role_by_id

NAMES = ("Wren", "Juniper", "Otto", "Pip", "Sable", "Moss", "Rook", "Ivy", "Fern", "Bram", "Lark", "Nova",
         "Quill", "Hazel", "Basil", "Clover", "Indigo", "Marlo", "Tansy", "Remy")
COLORS = ("#1fb5a8", "#5b8fd6", "#f0a24a", "#e2647c", "#a084dc", "#4fae6a", "#d98b5f", "#8fc7ea")
SHAPES = 6
WORKS_ON = ("auto", "vm", "local", "browser", "off")
REASONING = ("default", "low", "medium", "high")
APPROVAL = ("ask", "full")
# What answers for the bot: Vellum's own harness, or Claude Code / Codex on this computer.
ENGINES = ("vellum", "claude", "codex")
MAX_NAME = 40
MAX_JOB = 120
MAX_INSTRUCTIONS = 8000
# Ids of Vellum's built-in agents and the helper; a user bot never takes one of them.
RESERVED_IDS = frozenset({"vellum", "books", "x", "youtube", "memory", "research", "sports", "music", "browser",
                          "calendar", "discord"})
_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")



def _new_bot_reasoning() -> str:
    try:
        from agent.bots.place import new_bot_reasoning
        value = new_bot_reasoning()
    except Exception:  # noqa: BLE001 - a new bot always gets made
        return "default"
    return value if value in REASONING else "default"

class BotError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _hash(text: str) -> int:
    value = 0
    for char in text:
        value = (value * 31 + ord(char)) & 0x7FFFFFFF
    return value


def _slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")[:30] or "bot"
    return slug if slug[0].isalnum() else "bot-" + slug


class BotStore:
    def __init__(self, path: Path, *, clock=time.time, rng: random.Random | None = None):
        self.path = Path(path)
        self._clock = clock
        self._rng = rng or random.Random()
        self._lock = threading.RLock()

    # ---------- storage ----------
    def _read(self) -> dict[str, Any]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {"bots": [], "chief": None}
        except (OSError, ValueError):
            # A damaged file is kept as it is for the user to recover; nothing is overwritten.
            raise BotError("UNREADABLE", "Your saved bots could not be read. Nothing was deleted.")
        bots = [bot for bot in data.get("bots", []) if isinstance(bot, dict) and _ID.match(str(bot.get("id", "")))]
        chief = data.get("chief")
        return {"bots": bots, "chief": chief if any(bot["id"] == chief for bot in bots) else None}

    def _write(self, data: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)

    def _public(self, bot: dict[str, Any], chief: str | None) -> dict[str, Any]:
        return {**bot, "chief": bot["id"] == chief}

    # ---------- reads ----------
    def list(self) -> dict[str, Any]:
        with self._lock:
            data = self._read()
            return {"bots": [self._public(bot, data["chief"]) for bot in data["bots"]], "chief": data["chief"]}

    def get(self, bot_id: str) -> dict[str, Any] | None:
        with self._lock:
            data = self._read()
            bot = next((b for b in data["bots"] if b["id"] == bot_id), None)
            return self._public(bot, data["chief"]) if bot else None

    # ---------- writes ----------
    def _new_name(self, taken: set[str]) -> str:
        free = [name for name in NAMES if name.casefold() not in taken]
        if free:
            return self._rng.choice(free)
        base = self._rng.choice(NAMES)
        n = 2
        while f"{base} {n}".casefold() in taken:
            n += 1
        return f"{base} {n}"

    def _new_id(self, name: str, taken: set[str]) -> str:
        base = _slug(name)
        candidate, n = base, 2
        while candidate in taken or candidate in RESERVED_IDS:
            candidate = f"{base[:36]}-{n}"
            n += 1
        return candidate

    def create(self, *, name: str | None = None, role: str | None = None, chief: bool | None = None,
               job: str | None = None, instructions: str | None = None) -> dict[str, Any]:
        preset = role_by_id(role) if role else None
        if role and preset is None:
            raise BotError("UNKNOWN_ROLE", "That starting role doesn't exist.")
        with self._lock:
            data = self._read()
            names = {b["name"].casefold() for b in data["bots"]}
            clean = _clean_name(name) if name and name.strip() else self._new_name(names)
            bot_id = self._new_id(clean, {b["id"] for b in data["bots"]})
            seed = _hash(bot_id)
            now = self._clock()
            bot = {
                "id": bot_id,
                "name": clean,
                "face": {"shape": seed % SHAPES, "color": COLORS[seed % len(COLORS)]},
                "job": _clip(job if job is not None else (preset["job"] if preset else ""), MAX_JOB),
                "instructions": _clip(instructions if instructions is not None else (preset["instructions"] if preset else ""), MAX_INSTRUCTIONS),
                "role": preset["id"] if preset else None,
                "engine": "vellum",
                "model": None,
                "reasoning": _new_bot_reasoning(),  # You and your bots > New bots > Effort for new bots
                "works_on": "local",
                "approval": "ask",
                "paused": False,
                "pinned": False,
                "greeted": False,
                "created_at": now,
                "updated_at": now,
            }
            data["bots"].append(bot)
            if chief or (chief is None and data["chief"] is None and len(data["bots"]) == 1):
                data["chief"] = bot_id
            self._write(data)
            return self._public(bot, data["chief"])

    def update(self, bot_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            data = self._read()
            bot = next((b for b in data["bots"] if b["id"] == bot_id), None)
            if bot is None:
                raise BotError("NOT_FOUND", "That bot doesn't exist.")
            for key, value in patch.items():
                if key == "name":
                    clean = _clean_name(value)
                    if any(b is not bot and b["name"].casefold() == clean.casefold() for b in data["bots"]):
                        raise BotError("NAME_TAKEN", f"You already have a bot called {clean}.")
                    bot["name"] = clean
                elif key == "job":
                    bot["job"] = _clip(str(value or ""), MAX_JOB)
                elif key == "instructions":
                    bot["instructions"] = _clip(str(value or ""), MAX_INSTRUCTIONS)
                elif key == "face":
                    bot["face"] = _clean_face(value)
                elif key == "model":
                    bot["model"] = str(value).strip()[:200] or None if value else None
                elif key == "engine":
                    engine = _choice(value, ENGINES, "engine")
                    if engine != bot.get("engine", "vellum") and "model" not in patch:
                        bot["model"] = None  # a model name only means something to the app that runs it
                    bot["engine"] = engine
                elif key == "reasoning":
                    bot["reasoning"] = _choice(value, REASONING, "reasoning")
                elif key == "works_on":
                    bot["works_on"] = _choice(value, WORKS_ON, "works_on")
                elif key == "approval":
                    bot["approval"] = _choice(value, APPROVAL, "approval")
                elif key in ("paused", "pinned", "greeted"):
                    bot[key] = bool(value)
                elif key == "role":
                    preset = role_by_id(value) if value else None
                    if value and preset is None:
                        raise BotError("UNKNOWN_ROLE", "That starting role doesn't exist.")
                    bot["role"] = preset["id"] if preset else None
                    # A starting point sets the bot up, without replacing words the user already wrote.
                    if preset and not bot.get("job") and "job" not in patch:
                        bot["job"] = preset["job"]
                    if preset and not bot.get("instructions") and "instructions" not in patch:
                        bot["instructions"] = preset["instructions"]
                else:
                    raise BotError("BAD_FIELD", f"{key} can't be changed.")
            bot["updated_at"] = self._clock()
            self._write(data)
            return self._public(bot, data["chief"])

    def set_chief(self, bot_id: str | None) -> dict[str, Any]:
        with self._lock:
            data = self._read()
            if bot_id is not None and not any(b["id"] == bot_id for b in data["bots"]):
                raise BotError("NOT_FOUND", "That bot doesn't exist.")
            data["chief"] = bot_id
            self._write(data)
            return {"chief": bot_id}

    def pause_all(self, paused: bool = True) -> int:
        with self._lock:
            data = self._read()
            for bot in data["bots"]:
                bot["paused"] = paused
            self._write(data)
            return len(data["bots"])

    def delete(self, bot_id: str) -> dict[str, Any]:
        with self._lock:
            data = self._read()
            bot = next((b for b in data["bots"] if b["id"] == bot_id), None)
            if bot is None:
                raise BotError("NOT_FOUND", "That bot doesn't exist.")
            data["bots"] = [b for b in data["bots"] if b["id"] != bot_id]
            was_chief = data["chief"] == bot_id
            if was_chief:
                data["chief"] = None
            self._write(data)
            return {"deleted": bot_id, "was_chief": was_chief}


def _clip(text: str, limit: int) -> str:
    return str(text or "").strip()[:limit]


def _clean_name(value: Any) -> str:
    name = re.sub(r"\s+", " ", str(value or "")).strip()
    if not name:
        raise BotError("NAME_REQUIRED", "Give the bot a name.")
    return name[:MAX_NAME]


def _clean_face(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise BotError("BAD_FACE", "A face needs a shape and a color.")
    shape = value.get("shape")
    color = str(value.get("color", ""))
    if not isinstance(shape, int) or not 0 <= shape < SHAPES or not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise BotError("BAD_FACE", "A face needs a shape and a color.")
    return {"shape": shape, "color": color.lower()}


def _choice(value: Any, options: tuple[str, ...], field: str) -> str:
    if value not in options:
        raise BotError("BAD_VALUE", f"{field} must be one of: {', '.join(options)}.")
    return value


_instance: BotStore | None = None


def bot_store() -> BotStore:
    global _instance
    if _instance is None:
        from agent.desktop_runtime import workspace_root
        _instance = BotStore(workspace_root() / "data" / "bots.json")
    return _instance


__all__ = ["BotError", "BotStore", "COLORS", "ENGINES", "NAMES", "ROLES", "SHAPES", "bot_store"]
