"""App Actions for the user's own bots, so Vellum can do by request what Bots mode does by click:
make a bot ("set up a bot for my inbox"), rename it or change its job, instructions, face, model,
approval or pause state, choose the Chief of Staff, pause every bot, and delete a bot after the user
confirms. Each action writes the same store as /api/bots; the UI refreshes its roster from the
receipt (result.bots_changed)."""
from __future__ import annotations

from typing import Any

from agent.app_actions.models import AppActionContext, AppActionDefinition
from agent.tools.registry import CapabilityAccess

BOT_CREATE_ACTION_ID = "bots.create"
BOT_UPDATE_ACTION_ID = "bots.update"
BOT_CHIEF_SET_ACTION_ID = "bots.chief.set"
BOT_PAUSE_ALL_ACTION_ID = "bots.pause_all"
BOT_DELETE_ACTION_ID = "bots.delete"
BOT_LIST_ACTION_ID = "bots.list"
ENGINES_LIST_ACTION_ID = "engines.list"
ENGINES_UPDATE_ACTION_ID = "engines.update"
ENGINES_IMPORT_ACTION_ID = "engines.import"
INBOX_LIST_ACTION_ID = "inbox.list"
INBOX_MARK_ACTION_ID = "inbox.mark"
AI_PROVIDERS_LIST_ACTION_ID = "ai.providers.list"
AI_PROVIDER_INSTALL_ACTION_ID = "ai.providers.install"
AI_PROVIDER_TERMINAL_ACTION_ID = "ai.providers.terminal"
AI_PROVIDER_CLI_PATH_ACTION_ID = "ai.providers.cli_path"
AI_KEYS_LIST_ACTION_ID = "ai.keys.list"
AI_KEYS_CHECK_ACTION_ID = "ai.keys.check"
AI_ACTION_IDS = frozenset({AI_PROVIDERS_LIST_ACTION_ID, AI_PROVIDER_INSTALL_ACTION_ID, AI_PROVIDER_TERMINAL_ACTION_ID,
                           AI_PROVIDER_CLI_PATH_ACTION_ID, AI_KEYS_LIST_ACTION_ID, AI_KEYS_CHECK_ACTION_ID})

BOT_ACTION_IDS = frozenset({BOT_CREATE_ACTION_ID, BOT_UPDATE_ACTION_ID, BOT_CHIEF_SET_ACTION_ID,
                            BOT_PAUSE_ALL_ACTION_ID, BOT_DELETE_ACTION_ID, BOT_LIST_ACTION_ID,
                            ENGINES_LIST_ACTION_ID, ENGINES_UPDATE_ACTION_ID, ENGINES_IMPORT_ACTION_ID,
                            INBOX_LIST_ACTION_ID, INBOX_MARK_ACTION_ID}) | AI_ACTION_IDS
BOT_CONFIRMED_ACTION_IDS = frozenset({BOT_DELETE_ACTION_ID, AI_PROVIDER_INSTALL_ACTION_ID})
_UPDATABLE = ("name", "job", "instructions", "face", "engine", "model", "reasoning", "approval", "paused", "pinned", "role")
_ENGINE_ALIASES = {"claude": "claude", "claude code": "claude", "claude-code": "claude", "codex": "codex", "openai codex": "codex"}


class BotActionError(ValueError):
    def __init__(self, code: str, message: str, *, unavailable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.unavailable = unavailable


def _store():
    from agent.bots import bot_store
    return bot_store()


def _find(arguments: dict[str, Any]) -> dict[str, Any]:
    """A bot by id, or by its name as the user said it."""
    store = _store()
    wanted = str(arguments.get("bot_id") or arguments.get("bot") or "").strip()
    if not wanted:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say which bot.")
    bots = store.list()["bots"]
    match = next((b for b in bots if b["id"] == wanted), None) or next((b for b in bots if b["name"].casefold() == wanted.casefold()), None)
    if match is None:
        raise BotActionError("BOT_NOT_FOUND", f"There is no bot called {wanted}.", unavailable=True)
    return match


def bot_target(arguments: dict[str, Any]) -> tuple[str, str]:
    bot = _find(arguments)
    return bot["id"], bot["name"]


def confirmation_target(action_id: str, arguments: dict[str, Any]) -> tuple[str, str, str]:
    """(target kind, target id, question) for an action that waits on the user's yes."""
    if action_id == AI_PROVIDER_INSTALL_ACTION_ID:
        provider, name = _provider_id(arguments)
        return "ai_provider", provider, f"Install {name} on this computer? Vellum runs {name}'s own installer."
    bot_id, bot_name = bot_target(arguments)
    return "bot", bot_id, f"Delete {bot_name}? Its chats go to your archive."


def bound_arguments(action_id: str, arguments: dict[str, Any], target: str) -> dict[str, Any]:
    key = "provider" if action_id == AI_PROVIDER_INSTALL_ACTION_ID else "bot_id"
    return {**arguments, key: target}


def _provider_id(arguments: dict[str, Any]) -> tuple[str, str]:
    from agent.cli_engines.providers import PROVIDERS
    wanted = str(arguments.get("provider") or "").strip().casefold()
    match = None
    if wanted:
        match = wanted if wanted in PROVIDERS else next((pid for pid, r in PROVIDERS.items() if r["name"].casefold().startswith(wanted)), None)
    if not match:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say which provider: grok, kimi, cursor, antigravity or mistral.")
    return match, PROVIDERS[match]["name"]


_KEY_CHECK_MESSAGES = {"works": "The key works.", "rejected": "The provider rejected the key.",
                       "unreachable": "Couldn't reach the provider to check it.", "saved": "Saved. This one can't be checked from here."}


def _ai_action(action_id: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """AI providers that run through your own account's app, and keys for other services."""
    from agent.cli_engines import providers
    from agent.llm import service_keys
    if action_id == AI_PROVIDERS_LIST_ACTION_ID:
        found = providers.detect_all()
        ready = [p["name"] for p in found if p["status"] == "ready"]
        return {"changed": False, "providers": found, "_target_kind": "ai_providers", "_target_id": "providers",
                "_message": ("Ready: " + ", ".join(ready) + ".") if ready else "None of these is set up yet."}
    if action_id == AI_KEYS_LIST_ACTION_ID:
        listing = service_keys.listing()
        count = sum(1 for k in listing["keys"] if k["configured"])
        return {"changed": False, **listing, "_target_kind": "ai_keys", "_target_id": "keys", "_message": f"{count} keys set."}
    if action_id == AI_KEYS_CHECK_ACTION_ID:
        key_id = str(arguments.get("key") or "")
        try:
            result = service_keys.check(key_id)
        except KeyError as exc:
            raise BotActionError("INVALID_ACTION_ARGUMENTS", "There is no key called that.") from exc
        state = (result.get("check") or {}).get("state")
        return {"changed": True, "key": result, "_target_kind": "ai_key", "_target_id": key_id,
                "_message": _KEY_CHECK_MESSAGES.get(state, "No key saved.")}
    provider, name = _provider_id(arguments)
    if action_id == AI_PROVIDER_INSTALL_ACTION_ID:
        result = providers.install(provider)
        if not result["ok"]:
            raise BotActionError("PROVIDER_INSTALL_FAILED", result["message"])
        return {"changed": True, "provider": result["provider"], "_target_kind": "ai_provider", "_target_id": provider, "_message": result["message"]}
    if action_id == AI_PROVIDER_TERMINAL_ACTION_ID:
        kind = str(arguments.get("kind") or "install")
        try:
            done = providers.open_terminal(provider, kind)
        except ValueError as exc:
            raise BotActionError("TERMINAL_UNAVAILABLE", str(exc)) from exc
        return {"changed": False, "command": done["command"], "_target_kind": "ai_provider", "_target_id": provider,
                "_message": "Terminal opened. Paste the command and press Enter."}
    try:
        found = providers.set_cli_path(provider, arguments.get("path"))
    except ValueError as exc:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", str(exc)) from exc
    return {"changed": True, "provider": found, "_target_kind": "ai_provider", "_target_id": provider,
            "_message": f"{name} now uses {found['path']}." if arguments.get("path") else f"{name} finds its CLI on its own again."}


def execute_bot_action(action_id: str, arguments: dict[str, Any], context: AppActionContext) -> dict[str, Any]:
    if action_id in (INBOX_LIST_ACTION_ID, INBOX_MARK_ACTION_ID):
        return _inbox_action(action_id, arguments)
    if action_id in (ENGINES_LIST_ACTION_ID, ENGINES_UPDATE_ACTION_ID, ENGINES_IMPORT_ACTION_ID):
        return _engine_action(action_id, arguments)
    if action_id in AI_ACTION_IDS:
        return _ai_action(action_id, arguments)
    from agent.bots import BotError
    store = _store()
    try:
        if action_id == BOT_LIST_ACTION_ID:
            listing = store.list()
            bots = [{key: bot.get(key) for key in ("id", "name", "job", "chief", "paused", "role")} for bot in listing["bots"]]
            return {"changed": False, "bots": bots, "_target_kind": "bots", "_target_id": "roster",
                    "_message": f"{len(bots)} bot{'s' if len(bots) != 1 else ''}." if bots else "No bots yet."}
        if action_id == BOT_CREATE_ACTION_ID:
            chief = arguments.get("chief")
            bot = store.create(name=arguments.get("name") or None, role=arguments.get("role") or None,
                               chief=None if chief is None else bool(chief),
                               job=arguments.get("job"), instructions=arguments.get("instructions"))
            if arguments.get("role") or arguments.get("instructions"):
                bot = store.update(bot["id"], {"greeted": True})
            note = " It is your Chief of Staff." if bot["chief"] else ""
            return _changed(bot, f"Made {bot['name']}.{note}")
        if action_id == BOT_UPDATE_ACTION_ID:
            target = _find(arguments)
            patch = {key: arguments[key] for key in _UPDATABLE if key in arguments}
            if not patch:
                raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say what to change.")
            bot = store.update(target["id"], patch)
            return _changed(bot, f"Updated {bot['name']}.")
        if action_id == BOT_CHIEF_SET_ACTION_ID:
            if arguments.get("bot_id") in (None, "") and arguments.get("bot") in (None, ""):
                store.set_chief(None)
                return {"changed": True, "bots_changed": True, "chief": None, "_target_kind": "bots", "_target_id": "chief",
                        "_message": "No bot is Chief of Staff now."}
            target = _find(arguments)
            store.set_chief(target["id"])
            return _changed({**target, "chief": True}, f"{target['name']} is now your Chief of Staff.")
        if action_id == BOT_PAUSE_ALL_ACTION_ID:
            paused = arguments.get("paused", True) is not False
            count = store.pause_all(paused)
            return {"changed": True, "bots_changed": True, "count": count, "_target_kind": "bots", "_target_id": "roster",
                    "_message": f"{'Paused' if paused else 'Resumed'} every bot."}
        if action_id == BOT_DELETE_ACTION_ID:
            target = _find(arguments)
            store.delete(target["id"])
            return {"changed": True, "bots_changed": True, "deleted": target["id"], "_target_kind": "bot", "_target_id": target["id"],
                    "_message": f"Deleted {target['name']}. Its chats stay in your archive."}
    except BotError as exc:
        raise BotActionError(exc.code, exc.message, unavailable=exc.code == "NOT_FOUND") from exc
    raise BotActionError("ACTION_UNAVAILABLE", f"{action_id} is unavailable.", unavailable=True)


def _engine_id(arguments: dict[str, Any]) -> str:
    engine = _ENGINE_ALIASES.get(str(arguments.get("engine") or "").strip().casefold())
    if engine is None:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say Claude Code or Codex.")
    return engine


def _engine_action(action_id: str, arguments: dict[str, Any]) -> dict[str, Any]:
    from agent.cli_engines.detect import APP_NAMES, detect_all, run_update
    if action_id == ENGINES_LIST_ACTION_ID:
        engines = [{key: e.get(key) for key in ("id", "status", "version", "latest", "update_available")}
                   | {"plan": (e.get("account") or {}).get("plan")} for e in detect_all()]
        lines = [f"{APP_NAMES[e['id']]}: " + ("not installed" if e["status"] == "missing" else
                 f"{e['version']}, {'signed in' if e['status'] == 'ready' else 'not signed in'}"
                 + (f", {e['latest']} is out" if e["update_available"] else "")) for e in engines]
        return {"changed": False, "engines": engines, "_target_kind": "engines", "_target_id": "this-computer",
                "_message": "; ".join(lines) + "."}
    engine = _engine_id(arguments)
    if action_id == ENGINES_UPDATE_ACTION_ID:
        result = run_update(engine)
        if not result["ok"]:
            raise BotActionError("ENGINE_UPDATE_FAILED", f"{APP_NAMES[engine]}: {result['message']}")
        return {"changed": True, "engines_changed": True, "version": (result.get("engine") or {}).get("version"),
                "_target_kind": "engine", "_target_id": engine, "_message": f"{APP_NAMES[engine]}: {result['message']}"}
    from agent.cli_engines import imports
    skills, servers = list(arguments.get("skills") or []), list(arguments.get("mcp_servers") or [])
    if arguments.get("everything"):
        have, chosen = imports.vellum_skill_names(), set(imports.imported_names(engine))
        skills = [item["name"] for item in imports.app_skills(engine) if item["name"] not in have]
        servers = [name for name in imports.app_mcp_servers(engine) if name not in chosen]
    if not skills and not servers:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say which skills or MCP servers to bring in, or everything.")
    done, failed = [], []
    for name in skills[:100]:
        try:
            imports.import_skill(engine, str(name))
            done.append(str(name))
        except imports.ImportError_ as exc:
            failed.append(str(exc))
    for name in servers[:100]:
        try:
            imports.set_mcp_imported(engine, str(name), True)
            done.append(str(name))
        except imports.ImportError_ as exc:
            failed.append(str(exc))
    if not done and failed:
        raise BotActionError("ENGINE_IMPORT_FAILED", " ".join(failed))
    message = f"Brought in {len(done)} from {APP_NAMES[engine]}: {', '.join(done)}." + (" " + " ".join(failed) if failed else "")
    return {"changed": True, "engines_changed": True, "imported": done, "_target_kind": "engine", "_target_id": engine,
            "_message": message}


def _inbox_action(action_id: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Read the Inbox or mark its lines. Approvals are never answered here: only the person allows or denies them."""
    from agent.inbox import InboxError, inbox_store, reason_of
    store = inbox_store()
    try:
        if action_id == INBOX_LIST_ACTION_ID:
            rows = [row for row in store.view()["rows"] if row["tab"] != "done"]
            lines = [{"id": row["id"], "reason": reason_of(row), "from": row["from"]["name"], "text": row["text"][:300],
                      "waits_on_you": row["tab"] == "needs-you", "unread": row["unread"]} for row in rows[:50]]
            waiting = sum(1 for row in rows if row["tab"] == "needs-you")
            return {"changed": False, "lines": lines, "_target_kind": "inbox", "_target_id": "inbox",
                    "_message": f"{len(lines)} in the Inbox, {waiting} waiting on you." if lines else "The Inbox is empty."}
        mark = str(arguments.get("mark") or "read")
        if arguments.get("all"):
            if mark != "read":
                raise BotActionError("INVALID_ACTION_ARGUMENTS", "Only read can apply to every line.")
            store.mark_all_read()
            return {"changed": True, "inbox_changed": True, "_target_kind": "inbox", "_target_id": "inbox", "_message": "Marked everything read."}
        line_id = str(arguments.get("line_id") or "")
        if not line_id:
            raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say which line, or all.")
        if mark == "done":
            store.mark_done(line_id)
        elif mark in ("read", "unread"):
            store.mark_read(line_id, mark == "read")
        else:
            raise BotActionError("INVALID_ACTION_ARGUMENTS", "mark is read, unread or done.")
        return {"changed": True, "inbox_changed": True, "_target_kind": "inbox", "_target_id": line_id, "_message": f"Marked {mark}."}
    except InboxError as exc:
        raise BotActionError(exc.code, exc.message, unavailable=exc.code == "NOT_FOUND") from exc


def _changed(bot: dict[str, Any], message: str) -> dict[str, Any]:
    return {"changed": True, "bots_changed": True, "bot": {key: bot.get(key) for key in ("id", "name", "job", "chief", "paused")},
            "_target_kind": "bot", "_target_id": bot["id"], "_message": message}


def bot_action_definitions() -> list[AppActionDefinition]:
    common = {"version": "1", "owner": "bots", "scope": "workspace", "executor_location": "server",
              "supports_undo": False, "result_schema": {"type": "object", "required": ["changed"]}, "ui_reference": "bots.roster"}
    face = {"type": "object", "properties": {"shape": {"type": "integer", "minimum": 0, "maximum": 5}, "color": {"type": "string", "pattern": "^#[0-9a-fA-F]{6}$"}}}
    bot_ref = {"bot_id": {"type": "string", "description": "The bot's id or its name."}}
    engines_common = {**common, "owner": "engines", "ui_reference": "settings.engines"}
    inbox_common = {**common, "owner": "inbox", "ui_reference": "bots.inbox"}
    ai_common = {**common, "owner": "ai_providers", "ui_reference": "settings.ai"}
    provider_arg = {"provider": {"enum": ["grok", "kimi", "cursor", "antigravity", "mistral"],
                                 "description": "Grok, Kimi, Cursor, Google Gemini (Antigravity) or Mistral (Vibe)."}}
    engine_arg = {"engine": {"enum": ["claude", "codex"], "description": "Claude Code or Codex."}}
    return [
        AppActionDefinition(id=BOT_LIST_ACTION_ID, title="List bots", description="List the user's own bots and which one is Chief of Staff.",
                            argument_schema={"type": "object", "properties": {}, "required": []}, audit_label="bots.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **common),
        AppActionDefinition(id=BOT_CREATE_ACTION_ID, title="Make a bot",
                            description="Make one of the user's own bots. With no name it names itself. role picks a ready-made start "
                                        "(chief, research, watcher, inbox, errands, analyst, books, x, youtube, memory, sports). The first bot becomes Chief of Staff unless chief is false.",
                            argument_schema={"type": "object", "required": [], "properties": {
                                "name": {"type": "string"}, "role": {"type": "string"}, "job": {"type": "string"},
                                "instructions": {"type": "string"}, "chief": {"type": "boolean"}}},
                            audit_label="bots.create", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=False, **common),
        AppActionDefinition(id=BOT_UPDATE_ACTION_ID, title="Change a bot",
                            description="Rename a bot or change its job, instructions, face, engine, model, reasoning, approval (ask or full), pinned or paused state. "
                                        "engine is what answers for the bot: vellum, claude (Claude Code on this computer) or codex; changing it clears the model.",
                            argument_schema={"type": "object", "required": ["bot_id"], "properties": {**bot_ref,
                                "name": {"type": "string"}, "job": {"type": "string"}, "instructions": {"type": "string"}, "face": face,
                                "engine": {"enum": ["vellum", "claude", "codex"]},
                                "model": {"type": ["string", "null"]}, "reasoning": {"enum": ["default", "low", "medium", "high"]},
                                "approval": {"enum": ["ask", "full"]}, "paused": {"type": "boolean"}, "pinned": {"type": "boolean"}, "role": {"type": "string"}}},
                            audit_label="bots.update", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **common),
        AppActionDefinition(id=BOT_CHIEF_SET_ACTION_ID, title="Choose the Chief of Staff",
                            description="Make a bot the user's Chief of Staff. With no bot, no bot is Chief of Staff.",
                            argument_schema={"type": "object", "required": [], "properties": bot_ref},
                            audit_label="bots.chief.set", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **common),
        AppActionDefinition(id=BOT_PAUSE_ALL_ACTION_ID, title="Pause every bot", description="Pause every bot, or resume them all with paused false.",
                            argument_schema={"type": "object", "required": [], "properties": {"paused": {"type": "boolean"}}},
                            audit_label="bots.pause_all", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **common),
        AppActionDefinition(id=ENGINES_LIST_ACTION_ID, title="Check Claude Code and Codex",
                            description="Whether Claude Code and Codex are installed on this computer, signed in, their version and whether an update is out.",
                            argument_schema={"type": "object", "properties": {}, "required": []}, audit_label="engines.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **engines_common),
        AppActionDefinition(id=ENGINES_UPDATE_ACTION_ID, title="Update Claude Code or Codex",
                            description="Update now: run Claude Code's or Codex's own updater on this computer.",
                            argument_schema={"type": "object", "required": ["engine"], "properties": engine_arg}, audit_label="engines.update",
                            access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **engines_common),
        AppActionDefinition(id=ENGINES_IMPORT_ACTION_ID, title="Bring in skills and MCP servers",
                            description="Bring skills (copied after a safety check) and MCP servers (used from the app's own settings) from Claude Code "
                                        "or Codex into Vellum. Name them in skills and mcp_servers, or set everything to bring in all that aren't in Vellum yet.",
                            argument_schema={"type": "object", "required": ["engine"], "properties": {**engine_arg,
                                "skills": {"type": "array", "items": {"type": "string"}}, "mcp_servers": {"type": "array", "items": {"type": "string"}},
                                "everything": {"type": "boolean"}}}, audit_label="engines.import",
                            access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **engines_common),
        AppActionDefinition(id=INBOX_LIST_ACTION_ID, title="Read the Inbox",
                            description="What is in the user's Inbox: approvals waiting on them, failed automations and automation reports, newest first.",
                            argument_schema={"type": "object", "properties": {}, "required": []}, audit_label="inbox.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **inbox_common),
        AppActionDefinition(id=INBOX_MARK_ACTION_ID, title="Mark Inbox lines",
                            description="Mark one Inbox line read, unread or done (line_id from inbox.list), or every line read with all true. "
                                        "It never allows or denies an approval; only the user answers those.",
                            argument_schema={"type": "object", "required": [], "properties": {
                                "line_id": {"type": "string"}, "mark": {"enum": ["read", "unread", "done"]}, "all": {"type": "boolean"}}},
                            audit_label="inbox.mark", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **inbox_common),
        AppActionDefinition(id=AI_PROVIDERS_LIST_ACTION_ID, title="Check AI providers",
                            description="Whether Grok, Kimi, Cursor, Google Gemini (Antigravity) and Mistral (Vibe) are installed on this computer and signed in, "
                                        "with each one's install and sign-in command. Claude Code and Codex are in engines.list.",
                            argument_schema={"type": "object", "properties": {}, "required": []}, audit_label="ai.providers.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **ai_common),
        AppActionDefinition(id=AI_PROVIDER_INSTALL_ACTION_ID, title="Install an AI provider here",
                            description="Install a provider's command-line app on this computer with its own installer, after the user confirms.",
                            argument_schema={"type": "object", "required": ["provider"], "properties": provider_arg}, audit_label="ai.providers.install",
                            access_class=CapabilityAccess.WRITE.value, confirmation_rule="operation_bound", idempotent=True, **ai_common),
        AppActionDefinition(id=AI_PROVIDER_TERMINAL_ACTION_ID, title="Open a provider's install or sign-in in Terminal",
                            description="Open a terminal for the user and give them the install or sign-in command to paste. It runs nothing itself.",
                            argument_schema={"type": "object", "required": ["provider"], "properties": {**provider_arg, "kind": {"enum": ["install", "sign_in"]}}},
                            audit_label="ai.providers.terminal", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **ai_common),
        AppActionDefinition(id=AI_PROVIDER_CLI_PATH_ACTION_ID, title="Set a provider's CLI path",
                            description="Use this executable for a provider when Vellum doesn't find it. An empty path goes back to finding it automatically.",
                            argument_schema={"type": "object", "required": ["provider"], "properties": {**provider_arg, "path": {"type": ["string", "null"]}}},
                            audit_label="ai.providers.cli_path", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **ai_common),
        AppActionDefinition(id=AI_KEYS_LIST_ACTION_ID, title="List keys for AI and other services",
                            description="Which keys are set for AI providers, model servers, voices, computers, apps and helpers, and whether each works. Never the keys themselves.",
                            argument_schema={"type": "object", "properties": {}, "required": []}, audit_label="ai.keys.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **ai_common),
        AppActionDefinition(id=AI_KEYS_CHECK_ACTION_ID, title="Check a saved key",
                            description="Check a saved key with a read-only call to its own provider. Saving or clearing a key is provider.credential.configure.",
                            argument_schema={"type": "object", "required": ["key"], "properties": {"key": {"type": "string"}}}, audit_label="ai.keys.check",
                            access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **ai_common),
        AppActionDefinition(id=BOT_DELETE_ACTION_ID, title="Delete a bot",
                            description="Delete one of the user's bots after they confirm. Its chats go to the archive; its computer's files are kept.",
                            argument_schema={"type": "object", "required": ["bot_id"], "properties": bot_ref},
                            audit_label="bots.delete", access_class=CapabilityAccess.DESTRUCTIVE.value, confirmation_rule="operation_bound", idempotent=False, **common),
    ]
