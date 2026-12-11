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
ROUTINES_LIST_ACTION_ID = "bots.routines.list"
ROUTINES_CREATE_ACTION_ID = "bots.routines.create"
ROUTINES_UPDATE_ACTION_ID = "bots.routines.update"
ROUTINES_RUN_ACTION_ID = "bots.routines.run"
ROUTINES_DELETE_ACTION_ID = "bots.routines.delete"
ROUTINE_ACTION_IDS = frozenset({ROUTINES_LIST_ACTION_ID, ROUTINES_CREATE_ACTION_ID, ROUTINES_UPDATE_ACTION_ID,
                                ROUTINES_RUN_ACTION_ID, ROUTINES_DELETE_ACTION_ID})
ORG_LIST_ACTION_ID = "bots.org.list"
DEPT_CREATE_ACTION_ID = "bots.departments.create"
DEPT_UPDATE_ACTION_ID = "bots.departments.update"
DEPT_DELETE_ACTION_ID = "bots.departments.delete"
DEPT_MOVE_BOT_ACTION_ID = "bots.departments.move_bot"
GROUP_CREATE_ACTION_ID = "bots.groups.create"
GROUP_UPDATE_ACTION_ID = "bots.groups.update"
GROUP_DELETE_ACTION_ID = "bots.groups.delete"
GROUP_SEND_ACTION_ID = "bots.groups.send"
SETTINGS_GET_ACTION_ID = "bots.settings.get"
SETTINGS_UPDATE_ACTION_ID = "bots.settings.update"
SETTINGS_ACTION_IDS = frozenset({SETTINGS_GET_ACTION_ID, SETTINGS_UPDATE_ACTION_ID})
ORG_ACTION_IDS = frozenset({ORG_LIST_ACTION_ID, DEPT_CREATE_ACTION_ID, DEPT_UPDATE_ACTION_ID, DEPT_DELETE_ACTION_ID,
                            DEPT_MOVE_BOT_ACTION_ID, GROUP_CREATE_ACTION_ID, GROUP_UPDATE_ACTION_ID, GROUP_DELETE_ACTION_ID,
                            GROUP_SEND_ACTION_ID})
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
                            INBOX_LIST_ACTION_ID, INBOX_MARK_ACTION_ID}) | AI_ACTION_IDS | ROUTINE_ACTION_IDS | ORG_ACTION_IDS | SETTINGS_ACTION_IDS
BOT_CONFIRMED_ACTION_IDS = frozenset({BOT_DELETE_ACTION_ID, AI_PROVIDER_INSTALL_ACTION_ID, GROUP_DELETE_ACTION_ID})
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
    if action_id in ROUTINE_ACTION_IDS:
        return _routine_action(action_id, arguments, context)
    if action_id in ORG_ACTION_IDS:
        return _org_action(action_id, arguments)
    if action_id in (INBOX_LIST_ACTION_ID, INBOX_MARK_ACTION_ID):
        return _inbox_action(action_id, arguments)
    if action_id in (ENGINES_LIST_ACTION_ID, ENGINES_UPDATE_ACTION_ID, ENGINES_IMPORT_ACTION_ID):
        return _engine_action(action_id, arguments)
    if action_id in AI_ACTION_IDS:
        return _ai_action(action_id, arguments)
    if action_id in SETTINGS_ACTION_IDS:
        return _settings_action(action_id, arguments)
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
            from agent.bots.routines import routine_store
            routine_store().delete_for_bot(target["id"])  # its routines and runs go with it
            from agent.bots.org import org_store
            org_store().forget_bot(target["id"])  # and it leaves its department and group chats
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


def _when_ms(value: Any) -> int:
    """A time as epoch ms: a number, or an ISO date-time (without a zone it is this computer's time)."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return int(value if value > 10_000_000_000 else value * 1000)
    from datetime import datetime
    try:
        moment = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    except ValueError:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Give the time as a date and time, like 2026-12-11T09:00.") from None
    return int((moment if moment.tzinfo else moment.astimezone()).timestamp() * 1000)


_DAY_NAMES = {"sun": 0, "mon": 1, "tue": 2, "wed": 3, "thu": 4, "fri": 5, "sat": 6}


def _schedule_arg(value: Any) -> dict[str, Any]:
    """The model's schedule argument as the routine store's shape."""
    if not isinstance(value, dict):
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say when the routine runs.")
    kind = value.get("type")
    schedule = dict(value)
    if "weekdays" in schedule and isinstance(schedule["weekdays"], list):
        schedule["weekdays"] = [_DAY_NAMES.get(str(day)[:3].casefold(), day) if isinstance(day, str) else day for day in schedule["weekdays"]]
    if kind == "once":
        schedule["at"] = _when_ms(value.get("at"))
    elif kind == "daily":
        schedule.setdefault("weekdays", [0, 1, 2, 3, 4, 5, 6])
    elif kind == "interval":
        schedule["anchorAt"] = _when_ms(value["anchorAt"]) if value.get("anchorAt") is not None else _now_ms()
        if value.get("endsAt") is not None:
            schedule["endsAt"] = _when_ms(value["endsAt"])
    elif kind == "cron":
        schedule.setdefault("choice", "cron")
        if not schedule.get("timeZone"):
            try:  # tzlocal comes with APScheduler; without it the rule reads this computer's clock
                from tzlocal import get_localzone_name
                schedule["timeZone"] = get_localzone_name()
            except Exception:  # noqa: BLE001
                schedule["timeZone"] = None
    return schedule


def _now_ms() -> int:
    import time
    return int(time.time() * 1000)


def _routine_brief(routine: dict[str, Any]) -> dict[str, Any]:
    return {"id": routine["id"], "name": routine["name"], "bot_id": routine["botId"], "enabled": routine["enabled"],
            "schedule": routine["schedule"], "next_run_at": routine.get("nextRunAt"), "instructions": routine.get("description", "")[:300]}


def _find_routine(arguments: dict[str, Any], routines: list[dict[str, Any]]) -> dict[str, Any]:
    wanted = str(arguments.get("routine_id") or arguments.get("routine") or "").strip()
    if not wanted:
        raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say which routine.")
    match = next((r for r in routines if r["id"] == wanted), None) or \
        next((r for r in routines if r["name"].casefold() == wanted.casefold()), None)
    if match is None:
        raise BotActionError("NOT_FOUND", f"There is no routine called {wanted}.", unavailable=True)
    return match


def _routine_action(action_id: str, arguments: dict[str, Any], context: AppActionContext) -> dict[str, Any]:
    """A bot's routines, as Grok Bot lets you change them by asking in chat. Changes apply at once."""
    from agent.bots.routines import RoutineError, routine_store
    from agent.bots.routines.runtime import routine_scheduler
    store = routine_store()
    try:
        bot = _find(arguments) if (arguments.get("bot_id") or arguments.get("bot")) else None
        routines = [r for r in store.routines() if not bot or r["botId"] == bot["id"]]
        if action_id == ROUTINES_LIST_ACTION_ID:
            lines = [_routine_brief(r) for r in routines]
            return {"changed": False, "routines": lines, "_target_kind": "routines", "_target_id": bot["id"] if bot else "all",
                    "_message": f"{len(lines)} routine{'s' if len(lines) != 1 else ''}." if lines else "No routines yet."}
        if action_id == ROUTINES_CREATE_ACTION_ID:
            if bot is None:
                raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say which bot the routine belongs to.")
            payload = {"botId": bot["id"], "name": arguments.get("name"), "description": arguments.get("instructions") or "",
                       "schedule": _schedule_arg(arguments.get("schedule"))}
            for key in ("overlap", "timeoutMinutes", "continuity", "runOnStartup"):
                if key in arguments:
                    payload[key] = arguments[key]
            routine = store.create(payload)
            routine_scheduler().poke()
            return {"changed": True, "routines_changed": True, "routine": _routine_brief(routine), "_target_kind": "routine",
                    "_target_id": routine["id"], "_message": f"Added the routine “{routine['name']}” for {bot['name']}."}
        routine = _find_routine(arguments, routines)
        if action_id == ROUTINES_UPDATE_ACTION_ID:
            patch: dict[str, Any] = {}
            if "name" in arguments:
                patch["name"] = arguments["name"]
            if "instructions" in arguments:
                patch["description"] = arguments["instructions"]
            if "schedule" in arguments:
                patch["schedule"] = _schedule_arg(arguments["schedule"])
            if "enabled" in arguments:
                patch["enabled"] = bool(arguments["enabled"])
            for key in ("overlap", "timeoutMinutes", "continuity", "runOnStartup"):
                if key in arguments:
                    patch[key] = arguments[key]
            if not patch:
                raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say what to change.")
            updated = store.update(routine["id"], patch)
            routine_scheduler().poke()
            verb = "Paused" if patch.get("enabled") is False else "Turned on" if patch.get("enabled") is True else "Updated"
            return {"changed": True, "routines_changed": True, "routine": _routine_brief(updated), "_target_kind": "routine",
                    "_target_id": updated["id"], "_message": f"{verb} “{updated['name']}”."}
        if action_id == ROUTINES_RUN_ACTION_ID:
            run = routine_scheduler().run_now(routine["id"])
            return {"changed": True, "routines_changed": True, "run_id": (run or {}).get("id"), "_target_kind": "routine",
                    "_target_id": routine["id"], "_message": f"Started “{routine['name']}”. Its report comes to the bot's chat."}
        if action_id == ROUTINES_DELETE_ACTION_ID:
            store.delete(routine["id"])
            return {"changed": True, "routines_changed": True, "deleted": routine["id"], "_target_kind": "routine",
                    "_target_id": routine["id"], "_message": f"Deleted “{routine['name']}”."}
    except RoutineError as exc:
        raise BotActionError(exc.code, exc.message, unavailable=exc.code == "NOT_FOUND") from exc
    raise BotActionError("ACTION_UNAVAILABLE", f"{action_id} is unavailable.", unavailable=True)


RESPONDER_WORDS = {"auto": "Auto (a model picks who the message is for)", "everyone": "everyone", "mentions": "only bots that are mentioned"}


def _find_department(org: dict[str, Any], value: Any) -> dict[str, Any]:
    text = str(value or "").strip().lower()
    found = next((d for d in org["departments"] if d["name"].lower() == text), None)
    if found is None:
        raise BotActionError("NOT_FOUND", f"There is no department called {value}.", unavailable=True)
    return found


def _find_group(org: dict[str, Any], value: Any) -> dict[str, Any]:
    text = str(value or "").strip()
    found = next((g for g in org["groups"] if g["id"] == text), None) or next((g for g in org["groups"] if g["name"].lower() == text.lower()), None)
    if found is None:
        raise BotActionError("NOT_FOUND", f"There is no group chat called {value}.", unavailable=True)
    return found


def _bot_ids(values: Any) -> list[str]:
    return [_find({"bot_id": value})["id"] for value in values or []]


def _org_action(action_id: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Departments, group chats and who answers in them, as the Bots sidebar and Team map change them."""
    from agent.bots import bot_store
    from agent.bots.org import OrgError, org_store
    store = org_store()
    try:
        org = store.view()
        names = {b["id"]: b["name"] for b in bot_store().list()["bots"]}
        if action_id == ORG_LIST_ACTION_ID:
            departments = [{"name": d["name"], "bots": [names.get(i, i) for i, dept in org["botDept"].items() if dept == d["name"]],
                            "shared_instructions": d.get("instructions") or ""} for d in org["departments"]]
            groups = []
            for g in org["groups"]:
                answers = g.get("defaultResponder") or {}
                groups.append({"id": g["id"], "name": g["name"], "department": g.get("section") or "General",
                               "bots": [names.get(i, i) for i in g["memberIds"]], "turns_per_member": g.get("turnsPerMember", 1),
                               "answers": names.get(answers.get("botId"), "") if answers.get("kind") == "member" else RESPONDER_WORDS.get(answers.get("kind"), "")})
            general = [names[i] for i in names if i not in org["botDept"]]
            return {"changed": False, "departments": departments, "general_bots": general, "group_chats": groups,
                    "_target_kind": "bots_org", "_target_id": "all",
                    "_message": f"{len(departments)} department{'s' if len(departments) != 1 else ''}, {len(groups)} group chat{'s' if len(groups) != 1 else ''}."}
        if action_id == DEPT_CREATE_ACTION_ID:
            record = store.add_department(arguments.get("name"), _bot_ids(arguments.get("bots")), arguments.get("shared_instructions") or "")
            return {"changed": True, "org_changed": True, "_target_kind": "department", "_target_id": record["name"],
                    "_message": f"Made the {record['name']} department."}
        if action_id == DEPT_UPDATE_ACTION_ID:
            dept = _find_department(org, arguments.get("department"))
            name = dept["name"]
            if "new_name" in arguments or "shared_instructions" in arguments:
                name = store.update_department(name, new_name=arguments.get("new_name"), instructions=arguments.get("shared_instructions"))["name"]
            if "bots" in arguments:
                store.set_department_bots(name, _bot_ids(arguments["bots"]))
            return {"changed": True, "org_changed": True, "_target_kind": "department", "_target_id": name,
                    "_message": f"Updated the {name} department."}
        if action_id == DEPT_DELETE_ACTION_ID:
            dept = _find_department(org, arguments.get("department"))
            store.delete_department(dept["name"])
            return {"changed": True, "org_changed": True, "_target_kind": "department", "_target_id": dept["name"],
                    "_message": f"Deleted the {dept['name']} department. Its bots and group chats moved to General."}
        if action_id == DEPT_MOVE_BOT_ACTION_ID:
            bot = _find(arguments)
            target = str(arguments.get("department") or "").strip()
            dept = _find_department(org, target)["name"] if target and target.lower() != "general" else None
            store.move_bot(bot["id"], dept)
            return {"changed": True, "org_changed": True, "_target_kind": "bot", "_target_id": bot["id"],
                    "_message": f"Moved {bot['name']} to {dept or 'General'}."}
        if action_id == GROUP_CREATE_ACTION_ID:
            ids = _bot_ids(arguments.get("bots"))
            section = _find_department(org, arguments["department"])["name"] if arguments.get("department") else ""
            group = store.add_group(ids, name=arguments.get("name"), section=section, member_names=[names.get(i, i) for i in ids])
            return {"changed": True, "org_changed": True, "group_id": group["id"], "_target_kind": "group_chat", "_target_id": group["id"],
                    "_message": f"Made the group chat {group['name']}."}
        group = _find_group(org, arguments.get("group_id"))
        if action_id == GROUP_UPDATE_ACTION_ID:
            patch: dict[str, Any] = {}
            if "name" in arguments:
                patch["name"] = arguments["name"]
            if "department" in arguments:
                target = str(arguments["department"] or "").strip()
                patch["section"] = _find_department(org, target)["name"] if target and target.lower() != "general" else ""
            if "bots" in arguments:
                patch["memberIds"] = _bot_ids(arguments["bots"])
            if "answers" in arguments:
                answers = str(arguments["answers"] or "").strip()
                patch["defaultResponder"] = ({"kind": answers.lower()} if answers.lower() in ("everyone", "mentions")
                                             else {"kind": "auto", "fallbackBotId": (patch.get("memberIds") or group["memberIds"])[0]} if answers.lower() == "auto"
                                             else {"kind": "member", "botId": _find({"bot_id": answers})["id"]})
            if "turns_per_member" in arguments:
                patch["turnsPerMember"] = arguments["turns_per_member"]
            if "shared_instructions" in arguments:
                patch["bulletin"] = arguments["shared_instructions"]
            if not patch:
                raise BotActionError("INVALID_ACTION_ARGUMENTS", "Say what to change.")
            updated = store.update_group(group["id"], patch)
            return {"changed": True, "org_changed": True, "_target_kind": "group_chat", "_target_id": updated["id"],
                    "_message": f"Updated the group chat {updated['name']}."}
        if action_id == GROUP_DELETE_ACTION_ID:
            from agent.bots.org.runtime import room_runner
            room_runner().stop(group["id"])
            store.delete_group(group["id"])
            return {"changed": True, "org_changed": True, "deleted": group["id"], "_target_kind": "group_chat", "_target_id": group["id"],
                    "_message": f"Deleted the group chat {group['name']}."}
        if action_id == GROUP_SEND_ACTION_ID:
            from agent.bots.org.runtime import room_runner
            room_runner().send(group["id"], str(arguments.get("text") or ""))
            return {"changed": True, "org_changed": True, "_target_kind": "group_chat", "_target_id": group["id"],
                    "_message": f"Posted in {group['name']}. Its bots answer there in turn."}
    except OrgError as exc:
        raise BotActionError(exc.code, exc.message, unavailable=exc.code == "NOT_FOUND") from exc
    raise BotActionError("ACTION_UNAVAILABLE", f"{action_id} is unavailable.", unavailable=True)


def _settings_action(action_id: str, arguments: dict[str, Any]) -> dict[str, Any]:
    # Bots Settings shared by every bot on this computer (the same store the Settings page saves to).
    from agent.bots.place import PlaceError, place_store
    store = place_store()
    if action_id == SETTINGS_GET_ACTION_ID:
        settings = store.get()
        settings["profile"] = {**settings["profile"], "photo": bool(settings["profile"].get("photo"))}
        return {"changed": False, "settings": settings, "_target_kind": "bots_settings", "_target_id": "this_computer",
                "_message": "Bots Settings for this computer."}
    patch = arguments.get("settings")
    if not isinstance(patch, dict) or not patch:
        raise BotActionError("BAD_VALUE", "Send the settings to change, by section.")
    if "photo" in (patch.get("profile") or {}):
        raise BotActionError("BAD_VALUE", "Your photo is chosen in Settings, not here.")
    try:
        saved = store.patch(patch)
    except PlaceError as error:
        raise BotActionError(error.code, str(error)) from error
    if "computer" in patch:
        from agent.bots.this_computer import apply_place
        apply_place(saved)
    changed = ", ".join(f"{section}.{key}" for section, fields in patch.items() for key in fields)
    return {"changed": True, "_target_kind": "bots_settings", "_target_id": "this_computer", "_message": f"Saved {changed}."}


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
    routines_common = {**common, "owner": "bots", "ui_reference": "bots.automations"}
    routine_ref = {"routine_id": {"type": "string", "description": "The routine's id or its name."}}
    org_common = {**common, "owner": "bots", "ui_reference": "bots.organisation"}
    settings_common = {**common, "owner": "bots", "ui_reference": "settings"}
    bot_list = {"type": "array", "items": {"type": "string"}, "description": "Bot names or ids."}
    group_ref = {"group_id": {"type": "string", "description": "The group chat's id or its name."}}
    schedule = {"type": "object", "required": ["type"], "properties": {
        "type": {"enum": ["once", "daily", "interval", "cron"]},
        "at": {"type": "string", "description": "once: the date and time, like 2026-12-11T09:00 (this computer's time)."},
        "time": {"type": "string", "description": "daily: the time, HH:MM."},
        "weekdays": {"type": "array", "items": {"type": "integer", "minimum": 0, "maximum": 6}, "description": "daily or interval: days it runs, 0 = Sunday. Daily defaults to every day."},
        "everyMinutes": {"type": "integer", "minimum": 5, "maximum": 1440, "description": "interval: minutes between runs."},
        "window": {"type": "object", "properties": {"start": {"type": "string"}, "end": {"type": "string"}}, "description": "interval: hours it runs, HH:MM to HH:MM."},
        "expression": {"type": "string", "description": "cron: five fields, minute hour day-of-month month day-of-week; L, W and # allowed."},
        "timeZone": {"type": "string", "description": "cron: an IANA zone like Asia/Kolkata; defaults to this computer's."}}}
    schedule_help = ("schedule: once {at}; daily {time, weekdays}; interval {everyMinutes, weekdays?, window?}; "
                     "cron {expression, timeZone} for monthly, yearly or anything else. For a single reminder use once.")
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
        AppActionDefinition(id=ROUTINES_LIST_ACTION_ID, title="List a bot's routines",
                            description="The routines of one bot (bot_id) or of every bot: name, schedule, whether it is on and when it runs next.",
                            argument_schema={"type": "object", "required": [], "properties": bot_ref}, audit_label="bots.routines.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **routines_common),
        AppActionDefinition(id=ROUTINES_CREATE_ACTION_ID, title="Add a routine to a bot",
                            description="Give a bot work it does on its own on a schedule; each run's report is posted in the bot's chat. "
                                        "Use this for repeating work; at most 50 per bot, runs at least 5 minutes apart. "
                                        + schedule_help,
                            argument_schema={"type": "object", "required": ["bot_id", "name", "instructions", "schedule"], "properties": {
                                **bot_ref, "name": {"type": "string", "description": "A short title."},
                                "instructions": {"type": "string", "description": "What the bot does on each run, in full."},
                                "schedule": schedule, "overlap": {"enum": ["skip", "queue"]},
                                "timeoutMinutes": {"type": "integer", "minimum": 5, "maximum": 1440},
                                "continuity": {"type": "boolean", "description": "Each run starts with the previous run's report."},
                                "runOnStartup": {"type": "boolean"}}},
                            audit_label="bots.routines.create", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=False, **routines_common),
        AppActionDefinition(id=ROUTINES_UPDATE_ACTION_ID, title="Change, pause or resume a routine",
                            description="Rename a routine, change its instructions or schedule, or pause it (enabled false) or turn it back on (enabled true). "
                                        + schedule_help,
                            argument_schema={"type": "object", "required": ["routine_id"], "properties": {
                                **bot_ref, **routine_ref, "name": {"type": "string"}, "instructions": {"type": "string"}, "schedule": schedule,
                                "enabled": {"type": "boolean"}, "overlap": {"enum": ["skip", "queue"]},
                                "timeoutMinutes": {"type": "integer", "minimum": 5, "maximum": 1440},
                                "continuity": {"type": "boolean"}, "runOnStartup": {"type": "boolean"}}},
                            audit_label="bots.routines.update", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **routines_common),
        AppActionDefinition(id=ROUTINES_RUN_ACTION_ID, title="Run a routine now",
                            description="Run a routine once now (a test run: it does real work). Its report is posted in the bot's chat.",
                            argument_schema={"type": "object", "required": ["routine_id"], "properties": {**bot_ref, **routine_ref}},
                            audit_label="bots.routines.run", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=False, **routines_common),
        AppActionDefinition(id=ROUTINES_DELETE_ACTION_ID, title="Delete a routine",
                            description="Delete a routine and its run history. It applies at once.",
                            argument_schema={"type": "object", "required": ["routine_id"], "properties": {**bot_ref, **routine_ref}},
                            audit_label="bots.routines.delete", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **routines_common),
        AppActionDefinition(id=SETTINGS_GET_ACTION_ID, title="Read Bots Settings",
                            description="Settings shared by every bot on this computer: About you and Rules for every bot, effort for new bots, limits, "
                                        "data cleanup, this computer's name, keep awake and always-on home.",
                            argument_schema={"type": "object", "required": [], "properties": {}}, audit_label="bots.settings.get",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **settings_common),
        AppActionDefinition(id=SETTINGS_UPDATE_ACTION_ID, title="Change Bots Settings",
                            description="Change settings shared by every bot, by section: profile {name, email, aboutMe, rules}; newBots {effort: null, low, "
                                        "medium or high}; limits {groupTurnMinutes 1-120, toolMinutes 1-120, parallel 1-32}; data {deleteOldLogs, limitLogs}; "
                                        "computer {name, keepAwake, alwaysOn}. Only the fields sent change.",
                            argument_schema={"type": "object", "required": ["settings"], "properties": {"settings": {"type": "object", "properties": {
                                "profile": {"type": "object", "properties": {"name": {"type": "string"}, "email": {"type": "string"},
                                            "aboutMe": {"type": "string"}, "rules": {"type": "string"}}},
                                "newBots": {"type": "object", "properties": {"effort": {"enum": [None, "low", "medium", "high"]}}},
                                "limits": {"type": "object", "properties": {"groupTurnMinutes": {"type": "integer", "minimum": 1, "maximum": 120},
                                           "toolMinutes": {"type": "integer", "minimum": 1, "maximum": 120},
                                           "parallel": {"type": "integer", "minimum": 1, "maximum": 32}}},
                                "data": {"type": "object", "properties": {"deleteOldLogs": {"type": "boolean"}, "limitLogs": {"type": "boolean"}}},
                                "computer": {"type": "object", "properties": {"name": {"type": "string"}, "keepAwake": {"type": "boolean"},
                                             "alwaysOn": {"type": "boolean"}}}}}}},
                            audit_label="bots.settings.update", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **settings_common),
        AppActionDefinition(id=ORG_LIST_ACTION_ID, title="List departments and group chats",
                            description="The user's bot departments (their bots and shared instructions), the bots in General, and every group chat: its bots, department and who answers a plain message.",
                            argument_schema={"type": "object", "required": [], "properties": {}}, audit_label="bots.org.list",
                            access_class=CapabilityAccess.READ.value, confirmation_rule="none", idempotent=True, **org_common),
        AppActionDefinition(id=DEPT_CREATE_ACTION_ID, title="Make a department",
                            description="Group bots into a department. Every bot in it reads the department's shared instructions in every chat.",
                            argument_schema={"type": "object", "required": ["name"], "properties": {
                                "name": {"type": "string"}, "bots": bot_list, "shared_instructions": {"type": "string"}}},
                            audit_label="bots.departments.create", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=False, **org_common),
        AppActionDefinition(id=DEPT_UPDATE_ACTION_ID, title="Change a department",
                            description="Rename a department, change its shared instructions, or set exactly which bots are in it (bots).",
                            argument_schema={"type": "object", "required": ["department"], "properties": {
                                "department": {"type": "string", "description": "The department's name."}, "new_name": {"type": "string"},
                                "shared_instructions": {"type": "string"}, "bots": bot_list}},
                            audit_label="bots.departments.update", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **org_common),
        AppActionDefinition(id=DEPT_DELETE_ACTION_ID, title="Delete a department",
                            description="Delete a department. Its bots and group chats move to General; no bot or chat is deleted.",
                            argument_schema={"type": "object", "required": ["department"], "properties": {"department": {"type": "string"}}},
                            audit_label="bots.departments.delete", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **org_common),
        AppActionDefinition(id=DEPT_MOVE_BOT_ACTION_ID, title="Move a bot to a department",
                            description="Move one bot into a department, or to General with department \"General\".",
                            argument_schema={"type": "object", "required": ["bot_id", "department"], "properties": {**bot_ref, "department": {"type": "string"}}},
                            audit_label="bots.departments.move_bot", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **org_common),
        AppActionDefinition(id=GROUP_CREATE_ACTION_ID, title="Make a group chat",
                            description="Make a group chat with some of the user's bots. A plain message goes to a bot a model picks (Auto); @mentions pick who answers.",
                            argument_schema={"type": "object", "required": ["bots"], "properties": {
                                "bots": bot_list, "name": {"type": "string", "description": "Optional; named after its bots otherwise."},
                                "department": {"type": "string"}}},
                            audit_label="bots.groups.create", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=False, **org_common),
        AppActionDefinition(id=GROUP_UPDATE_ACTION_ID, title="Change a group chat",
                            description="Rename a group chat, move it to a department, set its bots, who answers a plain message (a bot's name, auto, everyone or mentions), turns each bot takes per message (1-5), or its shared instructions.",
                            argument_schema={"type": "object", "required": ["group_id"], "properties": {
                                **group_ref, "name": {"type": "string"}, "department": {"type": "string"}, "bots": bot_list,
                                "answers": {"type": "string"}, "turns_per_member": {"type": "integer", "minimum": 1, "maximum": 5},
                                "shared_instructions": {"type": "string"}}},
                            audit_label="bots.groups.update", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=True, **org_common),
        AppActionDefinition(id=GROUP_DELETE_ACTION_ID, title="Delete a group chat",
                            description="Delete a group chat and its messages after the user confirms. The bots are not deleted.",
                            argument_schema={"type": "object", "required": ["group_id"], "properties": group_ref},
                            audit_label="bots.groups.delete", access_class=CapabilityAccess.DESTRUCTIVE.value, confirmation_rule="operation_bound", idempotent=False, **org_common),
        AppActionDefinition(id=GROUP_SEND_ACTION_ID, title="Post in a group chat",
                            description="Post a message in a group chat as the user; the bots it is for answer there in turn (mention them with @Name).",
                            argument_schema={"type": "object", "required": ["group_id", "text"], "properties": {**group_ref, "text": {"type": "string"}}},
                            audit_label="bots.groups.send", access_class=CapabilityAccess.WRITE.value, confirmation_rule="none", idempotent=False, **org_common),
        AppActionDefinition(id=BOT_DELETE_ACTION_ID, title="Delete a bot",
                            description="Delete one of the user's bots after they confirm. Its chats go to the archive; its computer's files are kept.",
                            argument_schema={"type": "object", "required": ["bot_id"], "properties": bot_ref},
                            audit_label="bots.delete", access_class=CapabilityAccess.DESTRUCTIVE.value, confirmation_rule="operation_bound", idempotent=False, **common),
    ]
