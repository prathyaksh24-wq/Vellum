"""Each bot's own settings, kept by the backend (after OpenMausBot's Bot record).

Before this the bot panel kept them in the browser's localStorage, so a bot's Access switches never
reached the model. They live in data/bots/settings.json, one record per bot id (the user's bots and
the built-in ones alike). Name, job, face, instructions (SOUL), model, engine, works_on and approval
stay in the bot store; this file holds the rest of the panel.
"""
from __future__ import annotations

import json
import os
import threading
from pathlib import Path
from typing import Any

# What the panel may save. Memory text is not here: it is files in the bot's folder (agent.bots.memory).
KEYS = frozenset({
    "folder", "browser", "apps", "appsOnly", "mcpServers", "toolsOff", "alwaysAllow", "approvalExtra", "memoryEnabled", "memoryUpkeep",
    "upkeepModel", "learnRooms", "aboutMe", "lastTidy", "replyStyle", "readAloud", "voiceNotes", "voiceSpeed",
    "voiceProvider", "voice", "outbound", "notifications", "recordSteps", "checkWork", "backups", "skills",
    "history", "routines",
})
TOOL_GROUPS = ("meetings", "data", "pages", "images", "email")
MAX_BYTES = 256_000


class SettingsError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def _clean(key: str, value: Any) -> Any:
    if key in {"browser", "apps", "memoryEnabled", "memoryUpkeep", "learnRooms", "aboutMe", "readAloud",
               "voiceNotes", "recordSteps", "checkWork", "backups"}:
        if not isinstance(value, bool):
            raise SettingsError("BAD_VALUE", f"{key} must be true or false.")
        return value
    if key == "toolsOff":
        if not isinstance(value, list) or not all(v in TOOL_GROUPS for v in value):
            raise SettingsError("BAD_VALUE", "toolsOff lists tool groups: " + ", ".join(TOOL_GROUPS) + ".")
        return [group for group in TOOL_GROUPS if group in value]
    if key == "alwaysAllow":
        if not isinstance(value, list) or not all(isinstance(v, str) and 0 < len(v) <= 128 for v in value):
            raise SettingsError("BAD_VALUE", "alwaysAllow lists tool names.")
        return list(dict.fromkeys(value))
    if key == "mcpServers":
        if not isinstance(value, list) or not all(isinstance(v, str) and 0 < len(v) <= 48 for v in value):
            raise SettingsError("BAD_VALUE", "mcpServers lists MCP server names.")
        return list(dict.fromkeys(value))
    if key == "outbound":
        if isinstance(value, dict):
            value = value.get("policy")
        if value not in {"ask", "allow"}:
            raise SettingsError("BAD_VALUE", "outbound is ask or allow.")
        return value
    if key == "appsOnly":
        if not isinstance(value, list) or not all(isinstance(v, str) and 0 < len(v) <= 64 for v in value):
            raise SettingsError("BAD_VALUE", "appsOnly lists app slugs, such as gmail or slack.")
        from agent.bots.apps import canonical
        return list(dict.fromkeys(canonical(v) for v in value))
    if key == "folder":
        if not isinstance(value, str) or len(value) > 1024:
            raise SettingsError("BAD_VALUE", "folder must be a path.")
        return value.strip()
    if key == "replyStyle" and value not in {"default", "conversational"}:
        raise SettingsError("BAD_VALUE", "replyStyle is default or conversational.")
    return value


class BotSettingsStore:
    def __init__(self, path: Path):
        self.path = path
        self._lock = threading.Lock()

    def _read(self) -> dict[str, dict[str, Any]]:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    def _write(self, data: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temp = self.path.with_suffix(".tmp")
        temp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(temp, self.path)

    def get(self, bot_id: str) -> dict[str, Any]:
        record = self._read().get(str(bot_id))
        return dict(record) if isinstance(record, dict) else {}

    def patch(self, bot_id: str, patch: dict[str, Any]) -> dict[str, Any]:
        """Merge patch into the bot's settings; a null value removes the key."""
        if not isinstance(patch, dict):
            raise SettingsError("BAD_VALUE", "Send an object of settings.")
        unknown = sorted(set(patch) - KEYS)
        if unknown:
            raise SettingsError("UNKNOWN_SETTING", "Unknown setting: " + ", ".join(unknown) + ".")
        with self._lock:
            data = self._read()
            record = dict(data.get(str(bot_id)) or {})
            for key, value in patch.items():
                if value is None:
                    record.pop(key, None)
                else:
                    record[key] = _clean(key, value)
            if len(json.dumps(record, ensure_ascii=False)) > MAX_BYTES:
                raise SettingsError("TOO_LARGE", "These settings are too large to save.")
            data[str(bot_id)] = record
            self._write(data)
            return dict(record)

    def forget(self, bot_id: str) -> None:
        with self._lock:
            data = self._read()
            if data.pop(str(bot_id), None) is not None:
                self._write(data)


_instance: BotSettingsStore | None = None


def settings_store() -> BotSettingsStore:
    global _instance
    if _instance is None:
        from agent.desktop_runtime import workspace_root
        _instance = BotSettingsStore(workspace_root() / "data" / "bots" / "settings.json")
    return _instance
