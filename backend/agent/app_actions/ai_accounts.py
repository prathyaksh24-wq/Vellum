"""App Actions for the AI accounts in Settings, Providers: list, change, add, remove, sign in and out, update
and check them. They write the same store the page reads; the UI refreshes it from the receipt
(result.providers_changed).

What program runs for an account (its path, arguments, variables, or a command of the user's own) is changed
only by the user's own click: a request that came from a chat or an agent is refused."""
from __future__ import annotations

from typing import Any

from agent.app_actions.models import AppActionContext, AppActionDefinition
from agent.tools.registry import CapabilityAccess

LIST, UPDATE, ADD, REMOVE = "providers.list", "providers.update", "providers.add", "providers.remove"
SIGN_IN, SIGN_OUT, UPDATE_APP, CHECK, INTERVAL = "providers.sign_in", "providers.sign_out", "providers.update_app", "providers.check", "providers.interval"
ACCOUNT_ACTION_IDS = frozenset({LIST, UPDATE, ADD, REMOVE, SIGN_IN, SIGN_OUT, UPDATE_APP, CHECK, INTERVAL})
ACCOUNT_CONFIRMED_ACTION_IDS = frozenset({ADD, REMOVE, SIGN_OUT})
_PATCH = ("name", "accent", "enabled", "usage_access", "vellum_tools", "models", "config", "env")


class AccountActionError(ValueError):
    def __init__(self, code: str, message: str, *, unavailable: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.unavailable = unavailable


def _find(arguments: dict[str, Any]) -> tuple[str, str]:
    """(id, name) of an account by its id, or by its name as the user said it."""
    from agent.cli_engines import accounts
    wanted = str(arguments.get("provider") or "").strip()
    if not wanted:
        raise AccountActionError("INVALID_ACTION_ARGUMENTS", "Say which provider.")
    rows = accounts.view(background=False).instances
    match = next((r for r in rows if r.id == wanted), None) or next((r for r in rows if wanted.casefold() in (r.name.casefold(), r.driver_name.casefold())), None)
    if match is None:
        raise AccountActionError("PROVIDER_NOT_FOUND", f"There is no provider called {wanted}.", unavailable=True)
    return match.id, match.name


def _only_by_hand(arguments: dict[str, Any], context: AppActionContext) -> None:
    if context.source != "ui" and any(arguments.get(key) for key in ("config", "env")):
        raise AccountActionError("USER_ONLY", "Only you can change what program a provider runs. Do it in Settings, Providers.")


def confirmation_target(action_id: str, arguments: dict[str, Any], context: AppActionContext) -> tuple[str, str, str]:
    """(target kind, target id, question) for an action that waits on the user's yes."""
    from agent.cli_engines import accounts
    _only_by_hand(arguments, context)
    if action_id == ADD:
        try:
            target, question = accounts.add_target(arguments)
        except accounts.AccountError as exc:
            raise AccountActionError("INVALID_ACTION_ARGUMENTS", str(exc)) from exc
        return "ai_account", target, question
    instance_id, name = _find(arguments)
    if action_id == SIGN_OUT:
        return "ai_account", instance_id, f"Sign out of {name} on this computer? Its own app is signed out too."
    return "ai_account", instance_id, f"Remove {name} from Vellum? Its app stays installed and signed in."


def bound_arguments(action_id: str, arguments: dict[str, Any], target: str) -> dict[str, Any]:
    return dict(arguments) if action_id == ADD else {**arguments, "provider": target}


def execute_account_action(action_id: str, arguments: dict[str, Any], context: AppActionContext) -> dict[str, Any]:
    from agent.cli_engines import accounts
    _only_by_hand(arguments, context)
    try:
        return _run(action_id, arguments)
    except accounts.AccountError as exc:
        raise AccountActionError("PROVIDER_FAILED", str(exc)) from exc


def _done(target: str, message: str, *, changed: bool = True, **more: Any) -> dict[str, Any]:
    return {"changed": changed, "providers_changed": True, **more, "_target_kind": "ai_account", "_target_id": target, "_message": message}


def _run(action_id: str, arguments: dict[str, Any]) -> dict[str, Any]:
    from agent.cli_engines import accounts
    if action_id == LIST:
        view = accounts.view(background=False)
        rows = [{"id": r.id, "name": r.name, "enabled": r.enabled, "status": r.status, "version": r.version, "update_available": r.update_available, "plan": r.auth.label,
                 "models": [m.name for m in r.models if not m.hidden]} for r in view.instances]
        lines = [f"{r['name']}: " + (r["plan"] or "ready" if r["status"] == "ready" else "off" if not r["enabled"] else "needs attention") for r in rows]
        return {"changed": False, "device": view.device.name, "providers": rows, "_target_kind": "ai_accounts", "_target_id": "providers",
                "_message": f"On {view.device.name}. " + "; ".join(lines) + "."}
    if action_id == ADD:
        added = accounts.add(arguments)
        return _done(added.id, f"Added {added.name}.", provider=added.id)
    if action_id == INTERVAL:
        seconds = accounts.set_interval(arguments.get("seconds") or 0)
        return _done("health", f"Providers are checked every {seconds} seconds." if seconds else "Providers aren't checked in the background.", seconds=seconds)
    if action_id == CHECK and not arguments.get("provider"):
        accounts.check_now()
        return _done("providers", "Checked your providers.", changed=False)
    if action_id == UPDATE_APP and not arguments.get("provider"):
        due = [r for r in accounts.view(background=False).instances if r.enabled and r.update_available]
        said, failed = [], []
        for row in due:
            try:
                said.append(accounts.update_app(row.id))
            except accounts.AccountError as exc:
                failed.append(str(exc))
        if failed and not said:
            raise accounts.AccountError(" ".join(failed))
        return _done("providers", " ".join(said + failed) or "Every provider is up to date.", changed=bool(said))
    instance_id, name = _find(arguments)
    if action_id == UPDATE:
        patch = {key: arguments[key] for key in _PATCH if key in arguments}
        if not patch:
            raise AccountActionError("INVALID_ACTION_ARGUMENTS", "Say what to change.")
        accounts.update(instance_id, patch)
        message = f"{name} is {'on' if patch['enabled'] else 'off'}." if set(patch) == {"enabled"} else f"Updated {name}."
    elif action_id == REMOVE:
        accounts.remove(instance_id)
        message = f"Removed {name}."
    elif action_id == SIGN_IN:
        message = accounts.sign_in(instance_id)
    elif action_id == SIGN_OUT:
        message = accounts.sign_out(instance_id)
    elif action_id == UPDATE_APP:
        message = accounts.update_app(instance_id)
    elif action_id == CHECK:
        accounts.check_now([instance_id])
        message = f"Checked {name}."
    else:
        raise AccountActionError("ACTION_UNAVAILABLE", f"{action_id} is unavailable.", unavailable=True)
    return _done(instance_id, message, provider=instance_id)


def account_action_definitions() -> list[AppActionDefinition]:
    common = {"version": "1", "owner": "ai_accounts", "scope": "workspace", "executor_location": "server", "supports_undo": False,
              "result_schema": {"type": "object", "required": ["changed"]}, "ui_reference": "settings.providers"}
    which = {"provider": {"type": "string", "description": "The provider's id or name, such as claude or codex."}}
    flag, text = {"type": "boolean"}, {"type": "string"}
    names = {"type": "array", "items": text}
    read, write, destroy = CapabilityAccess.READ.value, CapabilityAccess.WRITE.value, CapabilityAccess.DESTRUCTIVE.value

    def action(id: str, title: str, description: str, properties: dict[str, Any], required: list[str], access: str, *, confirm: bool = False, idempotent: bool = True) -> AppActionDefinition:
        return AppActionDefinition(id=id, title=title, description=description, argument_schema={"type": "object", "required": required, "properties": properties}, audit_label=id,
                                   access_class=access, confirmation_rule="operation_bound" if confirm else "none", idempotent=idempotent, **common)

    return [
        action(LIST, "List the AI accounts Vellum can answer with",
               "The user's own AI subscriptions on this computer (Claude, ChatGPT through Codex, other agents): which are on, signed in and up to date, their models, and this computer's name.",
               {}, [], read),
        action(UPDATE, "Change an AI account",
               "Turn one of the user's AI accounts on or off, rename it, give it a color, or choose its models (hidden, favorites, order, custom: lists of the provider's own model names). "
               "config and env decide what program runs and only the user changes them, in Settings.",
               {**which, "name": text, "accent": text, "enabled": flag, "usage_access": flag, "vellum_tools": flag, "config": {"type": "object"},
                "env": {"type": "array", "items": {"type": "object"}},
                "models": {"type": "object", "properties": {"hidden": names, "favorites": names, "order": names, "custom": names}}}, ["provider"], write),
        action(ADD, "Add an AI account",
               "Add a provider after the user confirms: driver (codex, claude, grok, opencode, antigravity, muse, pi, kiro), or agent, an id from the ACP Registry.",
               {"driver": text, "agent": text, "id": text, "name": text, "accent": text, "config": {"type": "object"}}, [], write, confirm=True, idempotent=False),
        action(REMOVE, "Remove an AI account", "Take a provider out of Vellum after the user confirms. Its app stays on the computer.", which, ["provider"], destroy, confirm=True, idempotent=False),
        action(SIGN_IN, "Sign in to an AI account", "Open the provider's own sign-in for the user to finish.", which, ["provider"], write),
        action(SIGN_OUT, "Sign out of an AI account", "Sign the provider's app out on this computer after the user confirms.", which, ["provider"], write, confirm=True),
        action(UPDATE_APP, "Update an AI account's app", "Update a provider's app with its own updater. With no provider, update every one that has an update.", which, [], write),
        action(CHECK, "Check the AI accounts", "Check now whether a provider (or all of them) is installed and signed in, and which models it has.", which, [], write),
        action(INTERVAL, "Set how often AI accounts are checked", "Seconds between background checks of the providers; 0 turns them off.",
               {"seconds": {"type": "integer", "minimum": 0, "maximum": 86400}}, ["seconds"], write),
    ]
