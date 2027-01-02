"""The AI accounts Vellum can answer with through their own apps on this computer, after T3 Code's providers.

Each account is an *instance* of a *driver* (Claude, Codex, or an agent that speaks ACP), so one driver can
hold several accounts. This module keeps the instances (``data/engines/accounts.json``), checks them (installed,
signed in, version, models) and turns one into the program to start. A check's result is kept on disk, so the
Providers page and the model picker open at once; older results are refreshed in the background.

The apps sign in themselves. Vellum keeps no sign-in tokens, and values of sensitive variables stay in the
system's credential store."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from agent.cli_engines import acp_registry, detect, protocols
from agent.cli_engines.device import device_info
from agent.cli_engines.process import child_env
from agent.cli_engines.protocols import App
from agent.contracts.ai_providers import AccountAuth, AccountEnvVar, AccountInstance, AccountModel, ConfigField, DriverInfo, EffortOption, ProvidersView

_LOG = logging.getLogger(__name__)
MODEL_PREFIX = "cli/"
KEYRING_SERVICE = "vellum.accounts.env"
DEFAULT_INTERVAL = 300
_ID = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,40}$")
_ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,80}$")
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


class AccountError(ValueError):
    """A sentence for the user."""


@dataclass(frozen=True)
class Driver:
    id: str
    name: str
    icon: str
    protocol: str
    registry: str = ""          # the ACP registry's id for it
    bins: tuple[str, ...] = ()  # its own program, used when it is installed
    args: tuple[str, ...] = ()  # what makes that program speak ACP
    home_env: str = ""
    sign_in: tuple[str, ...] = ()
    sign_out: tuple[str, ...] = ()
    install: str = ""
    docs: str = ""
    badge: str = ""
    more: bool = False
    fields: tuple[ConfigField, ...] = field(default_factory=tuple)


def _fields(binary: str, home: ConfigField | None, launch: str, example: str = "") -> tuple[ConfigField, ...]:
    rows = [ConfigField(key="binary_path", label="Binary path", help=f"Path to the {binary} program.", placeholder=binary)]
    if home:
        rows.append(home)
    rows.append(ConfigField(key="launch_args", label="Launch arguments", help=launch, placeholder=example))
    return tuple(rows)


_ANTIGRAVITY_AUTH_OPTIONS = (
    EffortOption(id="oauth-personal", label="Google account"),
    EffortOption(id="oauth-business", label="Gemini Enterprise"),
    EffortOption(id="gemini-api-key", label="Gemini API key"),
    EffortOption(id="agent-platform", label="Agent Platform"),
)
_ANTIGRAVITY_AUTH_IDS = frozenset(o.id for o in _ANTIGRAVITY_AUTH_OPTIONS)
_ANTIGRAVITY_FIELDS = (
    ConfigField(key="auth_method", label="Authentication", help="How this Antigravity instance signs in.", placeholder="oauth-personal", options=list(_ANTIGRAVITY_AUTH_OPTIONS)),
    ConfigField(key="gcp_project", label="Google Cloud project", help="Required for Gemini Enterprise; optional for Agent Platform.", placeholder="my-gcp-project"),
    ConfigField(key="gcp_location", label="Google Cloud region", help="Required for Gemini Enterprise; optional for Agent Platform.", placeholder="us-central1"),
    *_fields("agy", None, "Additional arguments passed to Antigravity when it starts."),
)


def _acp(id: str, name: str, icon: str, registry: str, bins: tuple[str, ...], args: tuple[str, ...], docs: str, **extra: Any) -> Driver:
    fields = extra.pop("fields", _fields(bins[0], None, f"Additional arguments passed to {name} when it starts."))
    return Driver(id=id, name=name, icon=icon, protocol="acp", registry=registry, bins=bins, args=args, docs=docs,
                  fields=fields, **extra)


DRIVERS: dict[str, Driver] = {d.id: d for d in (
    Driver("codex", "Codex", "openai.svg", "codex", bins=("codex",), home_env="CODEX_HOME", sign_in=("login",), sign_out=("logout",),
           install="npm install -g @openai/codex", docs="https://developers.openai.com/codex/cli",
           fields=_fields("codex", ConfigField(key="home_path", label="CODEX_HOME path", placeholder="~/.codex",
                          help="Codex's home folder. Give a second account its own, so each keeps its own sign-in."),
                          "Additional CLI arguments passed to codex app-server on session start.")),
    Driver("claude", "Claude", "claude-color.svg", "claude", bins=("claude",), home_env="CLAUDE_CONFIG_DIR", sign_in=("auth", "login"), sign_out=("auth", "logout"),
           install="npm install -g @anthropic-ai/claude-code", docs="https://docs.claude.com/en/docs/claude-code",
           fields=_fields("claude", ConfigField(key="home_path", label="CLAUDE_CONFIG_DIR path", placeholder="~/.claude",
                          help="Custom Claude home and config directory. Give a second account its own, so each keeps its own sign-in."),
                          "Additional CLI arguments passed on session start.", "e.g. --chrome")),
    _acp("grok", "Grok Build", "grok.svg", "grok-build", ("grok",), ("agent", "stdio"), "https://x.ai/cli"),
    _acp("opencode", "OpenCode", "opencode.svg", "opencode", ("opencode",), ("acp",), "https://opencode.ai"),
    _acp("antigravity", "Antigravity", "antigravity-color.svg", "antigravity-acp", ("agy", "antigravity", "agy_acp_server"), ("acp",), "https://antigravity.google", fields=_ANTIGRAVITY_FIELDS),
    _acp("muse", "Muse Code", "meta-color.svg", "muse-code", ("muse",), ("acp",), "https://agentclientprotocol.com"),
    _acp("pi", "Pi", "", "pi-acp", ("pi-acp",), (), "https://pi.dev"),
    _acp("kiro", "Kiro", "kiro-color.svg", "kiro", ("kiro-cli",), ("acp",), "https://kiro.dev/cli", badge="Early Access", more=True),
)}
ACP = Driver("acp", "ACP agent", "", "acp", docs="https://agentclientprotocol.com",
             fields=(ConfigField(key="command", label="Command", help="The program to start and its arguments. It must speak the Agent Client Protocol.", placeholder="my-agent acp"),))
REGISTRY_FIELDS = (ConfigField(key="launch_args", label="Launch arguments", help="Additional arguments passed to this agent when it starts."),)
_FIXED = ("claude", "codex")  # always listed, one instance each, on by default

_lock = threading.RLock()
_checks: dict[str, dict[str, Any]] | None = None
_checking: set[str] = set()
_installs: dict[str, dict[str, Any]] = {}
_auth_urls: dict[str, str] = {}


def driver_for(record: dict[str, Any]) -> Driver:
    return DRIVERS.get(record.get("driver", ""), ACP)


# ---------------------------------------------------------------- what is saved

def _path() -> Path:
    return acp_registry.data_dir() / "accounts.json"


def _checks_path() -> Path:
    return acp_registry.data_dir() / "account-status.json"


# The context window each account model last reported (Claude Code, Codex and ACP agents say it during a turn),
# so the picker and the context meter show the model's own size from then on.
_windows_lock = threading.Lock()


def _windows_path() -> Path:
    return acp_registry.data_dir() / "account-context.json"


def context_windows() -> dict[str, int]:
    try:
        data = json.loads(_windows_path().read_text(encoding="utf-8"))
        return {str(k): int(v) for k, v in data.items() if int(v) > 0} if isinstance(data, dict) else {}
    except (OSError, ValueError, TypeError):
        return {}


def remember_context_window(model_id: str, window: int) -> None:
    if not model_id or window <= 0:
        return
    with _windows_lock:
        known = context_windows()
        if known.get(model_id) == window:
            return
        known[model_id] = int(window)
        path = _windows_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(known, indent=2), encoding="utf-8")


def _read(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _write(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def _load() -> dict[str, Any]:
    data = _read(_path())
    saved = {k: v for k, v in (data.get("instances") or {}).items() if _ID.match(str(k)) and isinstance(v, dict)}
    fixed = {name: {"driver": name, **saved.get(name, {})} for name in _FIXED}
    return {"health_interval": data.get("health_interval", DEFAULT_INTERVAL), "instances": {**fixed, **saved}}


def records() -> dict[str, dict[str, Any]]:
    with _lock:
        return _load()["instances"]


def record(instance_id: str) -> dict[str, Any]:
    found = records().get(str(instance_id or ""))
    if found is None:
        raise AccountError("That provider isn't set up in Vellum.")
    return found


def _save(instance_id: str, value: dict[str, Any] | None) -> None:
    with _lock:
        data = _load()
        if value is None:
            data["instances"].pop(instance_id, None)
        else:
            data["instances"][instance_id] = value
        _write(_path(), {"version": 1, **data})


def _status() -> dict[str, dict[str, Any]]:
    global _checks
    with _lock:
        if _checks is None:
            _checks = {k: v for k, v in _read(_checks_path()).items() if isinstance(v, dict)}
        return _checks


def _set_status(instance_id: str, value: dict[str, Any] | None) -> None:
    with _lock:
        saved = _status()
        if value is None:
            saved.pop(instance_id, None)
        else:
            saved[instance_id] = value
        _write(_checks_path(), saved)


def forget_cache() -> None:
    """Read everything from disk again (tests, and a workspace that changed underneath)."""
    global _checks
    with _lock:
        _checks = None
        _checking.clear()
        _installs.clear()
        _auth_urls.clear()


# ---------------------------------------------------------------- the program for an account

def _keyring():
    import keyring
    return keyring


def _secret(instance_id: str, name: str) -> str:
    try:
        return _keyring().get_password(KEYRING_SERVICE, f"{instance_id}:{name}") or ""
    except Exception:  # noqa: BLE001 - no credential store: the variable is simply unset
        _LOG.warning("A saved variable for %s could not be read.", instance_id)
        return ""


def _forget_secret(instance_id: str, name: str) -> None:
    try:
        _keyring().delete_password(KEYRING_SERVICE, f"{instance_id}:{name}")
    except Exception:  # noqa: BLE001 - already gone
        pass


def split_args(text: str) -> list[str]:
    """Arguments as typed: spaces separate, double quotes keep a path with spaces together."""
    return [part.replace('"', "") for part in re.findall(r'(?:[^\s"]|"[^"]*")+', text or "")]


def _program(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    candidates = [detect.home() / ".local" / "bin" / f"{name}.exe", detect.home() / ".local" / "bin" / name]
    if sys.platform == "win32" and name == "agy":
        local = Path(os.environ.get("LOCALAPPDATA") or detect.home() / "AppData" / "Local")
        candidates.insert(0, local / "agy" / "bin" / "agy.exe")
    return next((str(p) for p in candidates if p.is_file()), None)


def _driver_args(driver: Driver, binary: str) -> list[str]:
    if driver.id == "antigravity" and Path(binary).stem.casefold() == "agy_acp_server":
        return []
    return list(driver.args)


def _antigravity_profile(instance_id: str) -> Path:
    folder = acp_registry.data_dir() / "providers" / "antigravity" / instance_id
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def find_program(instance_id: str, rec: dict[str, Any]) -> tuple[list[str], dict[str, str]]:
    """(command, extra environment), or AccountError when the app isn't on this computer."""
    driver, config = driver_for(rec), rec.get("config") or {}
    custom = str(config.get("binary_path") or "").strip()
    if custom:
        found = str(Path(custom).expanduser()) if Path(custom).expanduser().is_file() else shutil.which(custom)
        if not found:
            raise AccountError(f"There's no program at {custom}.")
        return [found, *_driver_args(driver, found)], {}
    if driver.protocol in detect.ENGINES:
        found = detect.find_binary(driver.id)
        if not found:
            raise AccountError(f"{driver.name} isn't installed on this computer.")
        return [found], {}
    if driver is ACP and not rec.get("agent"):
        argv = split_args(str(config.get("command") or ""))
        found = shutil.which(argv[0]) or (argv[0] if Path(argv[0]).is_file() else None) if argv else None
        if not found:
            raise AccountError(f"There's no program called {argv[0]} on this computer." if argv else "This provider has no command yet.")
        return [found, *argv[1:]], {}
    own = next((p for name in driver.bins if (p := _program(name))), None)
    if own:
        return [own, *_driver_args(driver, own)], {}
    agent = rec.get("agent") or {}
    if not agent.get("distribution"):
        raise AccountError(f"{driver.name} isn't installed on this computer.")
    try:
        return acp_registry.installed_command(agent)
    except acp_registry.RegistryError as exc:
        raise AccountError(str(exc)) from exc


def _antigravity_auth_method(rec: dict[str, Any]) -> str:
    chosen = str((rec.get("config") or {}).get("auth_method") or "oauth-personal").strip()
    return chosen if chosen in _ANTIGRAVITY_AUTH_IDS else "oauth-personal"


def _antigravity_config_issue(instance_id: str, rec: dict[str, Any]) -> str | None:
    method = _antigravity_auth_method(rec)
    config = rec.get("config") or {}
    project = str(config.get("gcp_project") or "").strip()
    location = str(config.get("gcp_location") or "").strip()
    env_names = {str(e.get("name") or "").upper() for e in rec.get("env") or []
                 if (e.get("sensitive") and _secret(instance_id, e["name"])) or (not e.get("sensitive") and str(e.get("value") or "").strip())}
    if method == "oauth-business" and not (project and location):
        return "Gemini Enterprise needs a Google Cloud project and region in Runtime settings."
    if method == "gemini-api-key" and "GEMINI_API_KEY" not in env_names:
        return "Add a GEMINI_API_KEY variable under Environment."
    if method == "agent-platform" and "GOOGLE_API_KEY" not in env_names and not (project and location):
        return "Agent Platform needs a GOOGLE_API_KEY variable under Environment, or a Google Cloud project and region."
    return None


def _write_antigravity_settings(profile: Path, rec: dict[str, Any]) -> None:
    method = _antigravity_auth_method(rec)
    config = rec.get("config") or {}
    gcp = {k: v for k, v in (("project", str(config.get("gcp_project") or "").strip()), ("location", str(config.get("gcp_location") or "").strip())) if v}
    payload: dict[str, Any] = {"auth": {"type": method}}
    if gcp:
        payload["gcp"] = gcp
    path = profile / "settings.json"
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def app_for(instance_id: str, rec: dict[str, Any], cwd: str) -> App:
    driver, config = driver_for(rec), rec.get("config") or {}
    command, extra = find_program(instance_id, rec)
    env = dict(extra)
    auth_method = ""
    if driver.id == "antigravity":
        auth_method = _antigravity_auth_method(rec)
        profile = _antigravity_profile(instance_id)
        _write_antigravity_settings(profile, rec)
        env.setdefault("GEMINI_HOME", str(profile))
        env.setdefault("AGY_ACP_FORCE_FILE_STORAGE", "1")
        if auth_method in ("oauth-personal", "oauth-business"):
            env.setdefault("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "1")
        env.setdefault("AGY_CLI_DISABLE_AUTO_UPDATE", "true")
        env.setdefault("PYTHONUNBUFFERED", "1")
        env.setdefault("ELECTRON_RUN_AS_NODE", "1")
        command = [arg for arg in command if arg != "--process-per-session"]
        if len(command) >= 2 and command[1] == "acp" and "--gemini-dir" not in command:
            command = [*command, "--gemini-dir", str(profile), "--app-data-dir", "antigravity-acp"]
    home = str(config.get("home_path") or "").strip()
    if driver.home_env and home:
        folder = Path(home).expanduser()
        folder.mkdir(parents=True, exist_ok=True)
        env[driver.home_env] = str(folder)
    for item in rec.get("env") or []:
        value = _secret(instance_id, item["name"]) if item.get("sensitive") else str(item.get("value") or "")
        if value:
            env[item["name"]] = value
    return App(command=command, env=child_env(env), cwd=cwd, launch_args=split_args(str(config.get("launch_args") or "")),
               driver=driver.id, auth_method=auth_method)


# ---------------------------------------------------------------- checking

def _scratch() -> str:
    folder = acp_registry.data_dir() / "check"
    folder.mkdir(parents=True, exist_ok=True)
    return str(folder)


async def _check(instance_id: str, rec: dict[str, Any], *, latest: bool = True) -> dict[str, Any]:
    driver = driver_for(rec)
    before = _status().get(instance_id) or {}
    out: dict[str, Any] = {"installed": False, "version": "", "latest": "", "status": "error", "message": "", "auth": AccountAuth().model_dump(),
                           "models": before.get("models") or [], "sign_in": [], "checked_at": time.time()}
    try:
        app = app_for(instance_id, rec, _scratch())
    except (AccountError, OSError) as exc:
        return out | {"message": str(exc), "models": []}
    out["installed"] = True
    if driver.id == "antigravity":
        issue = _antigravity_config_issue(instance_id, rec)
        if issue:
            return out | {"status": "warning", "message": issue, "auth": AccountAuth(status="unauthenticated", label=protocols._antigravity_auth_label(_antigravity_auth_method(rec))).model_dump(), "models": []}
    if driver.protocol in detect.ENGINES:
        out["version"] = await asyncio.to_thread(lambda: detect.parse_version(detect._run([app.command[0], "--version"]))) or ""
        out["latest"] = (await asyncio.to_thread(detect.latest_version, driver.id) or "") if latest else ""
    elif rec.get("agent"):
        out["version"] = str(rec["agent"].get("version") or "")
        newer = await asyncio.to_thread(acp_registry.find, str(rec["agent"].get("id"))) if latest else None
        out["latest"] = str((newer or {}).get("version") or "")
    try:
        probe = await asyncio.wait_for(protocols.PROBES[driver.protocol](app), 240)
    except (TimeoutError, OSError, RuntimeError) as exc:
        _LOG.info("Checking %s failed: %s", instance_id, type(exc).__name__)
        reason = "It didn't answer in time." if isinstance(exc, TimeoutError) else str(exc)[:240]
        return out | {"status": "error", "message": reason or "It couldn't be checked."}
    out["version"] = probe.version or out["version"]
    out["auth"], out["models"], out["sign_in"] = probe.auth.model_dump(), probe.models, probe.sign_in
    if probe.auth.status == "unauthenticated":
        return out | {"status": "warning", "message": "Not signed in.", "models": []}
    return out | {"status": "ready", "message": probe.message}


def _installing_now(instance_id: str) -> bool:
    with _lock:
        return (_installs.get(instance_id) or {}).get("state") in ("downloading", "verifying")


def check_now(ids: list[str] | None = None, *, latest: bool = True) -> None:
    """Check these accounts (or every enabled one) and wait. Each runs on its own thread and event loop."""
    wanted = {i: r for i, r in records().items() if (ids is None or i in ids) and r.get("enabled", True) and not _installing_now(i)}
    if not wanted:
        return

    def run(item: tuple[str, dict[str, Any]]) -> None:
        instance_id, rec = item
        with _lock:
            if instance_id in _checking:
                return
            _checking.add(instance_id)
        try:
            result = asyncio.run(_check(instance_id, rec, latest=latest))
            if instance_id in records():  # not removed meanwhile
                _set_status(instance_id, result)
        except Exception:  # noqa: BLE001 - one account's failure never hides the others
            _LOG.warning("Checking %s failed.", instance_id, exc_info=True)
        finally:
            with _lock:
                _checking.discard(instance_id)

    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="account-check") as pool:
        list(pool.map(run, wanted.items()))


def checking() -> bool:
    with _lock:
        return bool(_checking) or any(i not in _status() for i, r in _load()["instances"].items() if r.get("enabled", True))


def check_in_background(*, now: Callable[[], float] = time.time) -> bool:
    """Start a check of every account whose last one is older than the health check interval."""
    with _lock:
        data, saved = _load(), _status()
        interval = data["health_interval"]
        due = [i for i, r in data["instances"].items() if r.get("enabled", True) and i not in _checking
               and (i not in saved or (interval and now() - saved[i].get("checked_at", 0) > interval))]
    if due:
        threading.Thread(target=check_now, args=(due,), daemon=True, name="account-checks").start()
    return bool(due)


# ---------------------------------------------------------------- what the app shows

def model_id(instance_id: str, slug: str) -> str:
    return f"{MODEL_PREFIX}{instance_id}/{slug}"


def is_account_model(model: str | None) -> bool:
    return str(model or "").startswith(MODEL_PREFIX)


def split_model(model: str) -> tuple[str, str]:
    instance_id, _, slug = model.removeprefix(MODEL_PREFIX).partition("/")
    return instance_id, slug


def _models(instance_id: str, rec: dict[str, Any], status: dict[str, Any], name: str) -> list[AccountModel]:
    prefs = rec.get("models") or {}
    hidden, favorites, order = set(prefs.get("hidden") or []), set(prefs.get("favorites") or []), list(prefs.get("order") or [])
    rows = list(status.get("models") or [])
    if not rows and driver_for(rec).protocol == "acp" and status.get("status") == "ready":
        rows = [{"slug": "default", "name": name, "description": "The model this agent chooses.", "is_default": True}]
    known = {r["slug"] for r in rows}
    efforts = rows[0].get("efforts") or [] if rows else []
    rows += [{"slug": s, "name": s, "custom": True, "efforts": efforts} for s in prefs.get("custom") or [] if s not in known]
    models = [AccountModel(id=model_id(instance_id, r["slug"]), **{k: v for k, v in r.items() if k in AccountModel.model_fields and k != "id"},
                           hidden=r["slug"] in hidden, favorite=r["slug"] in favorites) for r in rows]
    rank = {slug: i for i, slug in enumerate(order)}
    return sorted(models, key=lambda m: rank.get(m.slug, len(rank)))


def _can_download(rec: dict[str, Any], driver: Driver) -> bool:
    if (rec.get("config") or {}).get("binary_path"):
        return False
    agent = rec.get("agent")
    if isinstance(agent, dict) and agent.get("distribution"):
        return acp_registry.how(agent) == "download"
    return driver.id == "antigravity"


def public(instance_id: str, rec: dict[str, Any] | None = None) -> AccountInstance:
    rec = record(instance_id) if rec is None else rec
    driver, status = driver_for(rec), _status().get(instance_id) or {}
    agent = rec.get("agent") or {}
    driver_name = str(agent.get("name") or driver.name)
    name = str(rec.get("name") or driver_name)
    enabled = rec.get("enabled", True)
    icon = driver.icon or (acp_registry.ICON_URL.format(id=agent["id"]) if agent.get("id") else "")
    version, latest = str(status.get("version") or ""), str(status.get("latest") or "")
    signed_in = (status.get("auth") or {}).get("status") == "authenticated"
    fixed = driver.protocol in detect.ENGINES
    with _lock:
        inst = dict(_installs.get(instance_id) or {})
        auth_url = _auth_urls.get(instance_id, "")
    inst_state = str(inst.get("state") or "")
    downloaded = inst.get("downloaded")
    total = inst.get("total")
    progress = min(100, round(downloaded / total * 100)) if inst_state == "downloading" and isinstance(downloaded, int) and isinstance(total, int) and total > 0 else None
    dl_mb = round(downloaded / 1e6, 1) if inst_state in ("downloading", "verifying") and isinstance(downloaded, int) else None
    tot_mb = round(total / 1e6, 1) if inst_state in ("downloading", "verifying") and isinstance(total, int) and total > 0 else None
    inst_msg = str(inst.get("message") or "")
    if not enabled:
        effective_status = "disabled"
        effective_message = str(status.get("message") or "")
    elif inst_state == "downloading":
        effective_status = "checking"
        effective_message = f"Downloading {name} ({dl_mb:.1f} MB of {tot_mb:.1f} MB)…" if dl_mb is not None and tot_mb is not None else f"Downloading {name}…"
    elif inst_state == "verifying":
        effective_status = "checking"
        effective_message = f"Verifying {name}…"
    elif inst_state == "failed":
        effective_status = "error"
        effective_message = inst_msg or f"{name} couldn't be downloaded."
    else:
        effective_status = status.get("status") or "checking"
        effective_message = str(status.get("message") or "")
    can_install = _can_download(rec, driver) and not bool(status.get("installed"))
    ag_browser_auth = driver.id == "antigravity" and _antigravity_auth_method(rec) in ("oauth-personal", "oauth-business")
    return AccountInstance(
        id=instance_id, driver=driver.id, driver_name=driver_name, name=name, icon=icon, accent=str(rec.get("accent") or ""), enabled=enabled,
        default=instance_id in _FIXED, installed=bool(status.get("installed")), version=version, latest=latest,
        update_available=bool(version and latest and version != latest and (not fixed or detect.version_tuple(latest) > detect.version_tuple(version))),
        status=effective_status, message=effective_message,
        auth=AccountAuth(**(status.get("auth") or {})), can_sign_in=bool(status.get("installed") and (driver.sign_in or ag_browser_auth or (driver.id != "antigravity" and status.get("sign_in")))),
        can_sign_out=bool(driver.sign_out and signed_in), can_install=can_install,
        install_state=inst_state, install_progress=progress, install_downloaded_mb=dl_mb, install_total_mb=tot_mb, install_message=inst_msg,
        auth_url=auth_url, install_command="" if status.get("installed") else driver.install, docs=driver.docs,
        usage_access=rec.get("usage_access", True), vellum_tools=rec.get("vellum_tools", True), config={k: str(v) for k, v in (rec.get("config") or {}).items()},
        fields=list(REGISTRY_FIELDS if driver is ACP and agent else driver.fields),
        env=[AccountEnvVar(name=e["name"], value="" if e.get("sensitive") else str(e.get("value") or ""), sensitive=bool(e.get("sensitive"))) for e in rec.get("env") or []],
        models=_models(instance_id, rec, status, name), checked_at=status.get("checked_at") or 0)


def _next_id(driver: str, taken: set[str]) -> str:
    base = re.sub(r"[^A-Za-z0-9_-]", "_", driver)
    base = base if _ID.match(base) else f"agent_{base}"[:40]
    if base not in taken:
        return base
    number = 2
    while f"{base}_{number}" in taken:
        number += 1
    return f"{base}_{number}"


def view(*, background: bool = True) -> ProvidersView:
    if background:
        check_in_background()
    with _lock:
        data = _load()
    rows = [public(i, r) for i, r in data["instances"].items()]
    taken = set(data["instances"])
    drivers = [DriverInfo(id=d.id, name=d.name, icon=d.icon, badge=d.badge, more=d.more, fields=list(d.fields), next_id=_next_id(d.id, taken)) for d in DRIVERS.values()]
    drivers.append(DriverInfo(id=ACP.id, name=ACP.name, fields=list(ACP.fields), next_id=_next_id("agent", taken), more=True))
    return ProvidersView(device=device_info(), instances=rows, drivers=drivers, health_interval=data["health_interval"],
                         checked_at=max([r.checked_at for r in rows if r.enabled], default=0))


def usable(instance: AccountInstance) -> bool:
    # A signed-in account stays usable while it is being checked again: its chats must not jump to another model.
    return instance.enabled and instance.status in ("ready", "checking") and instance.auth.status == "authenticated"


def picker_sources() -> list[dict[str, Any]]:
    """Every account that is on and installed, for the model picker, with the models left on. One that can't chat yet
    (signed out, say) has none and is shown with a way to connect it. No email leaves this."""
    out, windows = [], context_windows()
    for instance in view().instances:
        models = [m for m in instance.models if not m.hidden] if usable(instance) else []
        if models or (instance.enabled and instance.installed and not usable(instance)):
            out.append({"value": f"cli:{instance.id}", "label": instance.name, "icon": instance.icon, "accent": instance.accent, "driver": instance.driver,
                        "can_sign_in": instance.can_sign_in and instance.auth.status != "authenticated",
                        "models": [{"id": m.id, "label": m.name, "provider": f"cli:{instance.id}", "open_weights": False, "capabilities": ["tools"], "context": windows.get(m.id, 0),
                                    "tier": "", "tool_calling_compatibility": "native", "efforts": [e.model_dump() for e in m.efforts], "default_effort": m.default_effort,
                                    "favorite": m.favorite, "legacy": m.legacy, "description": m.description} for m in models],
                        "default": next((m.id for m in models if m.is_default), models[0].id if models else "")})
    return out


def find_model(wanted: str) -> dict[str, Any] | None:
    """A model by its id, or by the name the user said ("Claude Opus 5.5"), among the accounts ready to chat."""
    text = wanted.strip().casefold()
    rows = [m for s in picker_sources() for m in s["models"]]
    return next((m for m in rows if m["id"].casefold() == text), None) or (next((m for m in rows if m["label"].casefold() == text), None) if text else None)


def account_for_model(model: str) -> tuple[str, dict[str, Any], str]:
    """(instance id, record, model slug) for a chat turn; AccountError says what the user can do about it."""
    instance_id, slug = split_model(model)
    rec = records().get(instance_id)
    if rec is None:
        raise AccountError("That provider was removed. Choose another model.")
    if not rec.get("enabled", True):
        raise AccountError(f"{public(instance_id, rec).name} is turned off. Turn it on in Settings, Providers.")
    return instance_id, rec, slug


# ---------------------------------------------------------------- changing

def _text(value: Any, limit: int = 500) -> str:
    text = str(value or "").strip()
    if len(text) > limit or "\n" in text or "\0" in text:
        raise AccountError("That value is too long or has line breaks.")
    return text


def _clean_config(driver: Driver, given: dict[str, Any], agent: bool) -> dict[str, str]:
    fields = REGISTRY_FIELDS if driver is ACP and agent else driver.fields
    out = {f.key: _text(given.get(f.key)) for f in fields if f.key in given}
    path = out.get("binary_path")
    if path and not Path(path).expanduser().is_file() and not shutil.which(path):
        raise AccountError(f"There's no program at {path}.")
    return {k: v for k, v in out.items() if v}


def _clean_models(given: dict[str, Any]) -> dict[str, list[str]]:
    out = {}
    for key in ("hidden", "favorites", "order", "custom"):
        values = given.get(key) or []
        if not isinstance(values, list) or len(values) > 500:
            raise AccountError("That list of models isn't valid.")
        out[key] = list(dict.fromkeys(t for v in values if (t := _text(v, 200))))
    return out


SETUP_KEYS = frozenset({"config", "env"})  # decide what program runs, so only the user changes them


def update(instance_id: str, patch: dict[str, Any]) -> AccountInstance:
    rec = dict(record(instance_id))
    driver = driver_for(rec)
    if "name" in patch:
        rec["name"] = _text(patch["name"], 60)
    if "accent" in patch:
        accent = _text(patch["accent"], 7)
        if accent and not _COLOR.match(accent):
            raise AccountError("Choose a color like #3d7be0.")
        rec["accent"] = accent
    for key in ("enabled", "usage_access", "vellum_tools"):
        if key in patch:
            rec[key] = bool(patch[key])
    if "config" in patch:
        rec["config"] = {**(rec.get("config") or {}), **{k: "" for k in patch["config"] or {}}, **_clean_config(driver, patch["config"] or {}, bool(rec.get("agent")))}
        rec["config"] = {k: v for k, v in rec["config"].items() if v}
    if "env" in patch:
        rec["env"] = _clean_env(instance_id, rec.get("env") or [], patch["env"] or [])
    if "models" in patch:
        rec["models"] = {**(rec.get("models") or {}), **{k: v for k, v in _clean_models(patch["models"] or {}).items() if k in (patch["models"] or {})}}
    _save(instance_id, rec)
    if SETUP_KEYS & set(patch) or patch.get("enabled"):
        check_soon(instance_id)
    return public(instance_id)


def _clean_env(instance_id: str, before: list[dict[str, Any]], given: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for item in given[:40]:
        name = _text(item.get("name"), 80)
        if not _ENV_NAME.match(name):
            raise AccountError(f"{name or 'That'} isn't a valid variable name.")
        if any(e["name"] == name for e in out):
            raise AccountError(f"{name} is listed twice.")
        sensitive = bool(item.get("sensitive"))
        # A sensitive value never comes through here: set_secret writes it.
        out.append({"name": name, "sensitive": sensitive, "value": "" if sensitive else _text(item.get("value"), 4000)})
    kept = {e["name"] for e in out if e["sensitive"]}
    for old in before:
        if old.get("sensitive") and old["name"] not in kept:
            _forget_secret(instance_id, old["name"])
    return out


def set_secret(instance_id: str, name: str, value: str) -> AccountInstance:
    rec = dict(record(instance_id))
    entry = next((e for e in rec.get("env") or [] if e["name"] == name and e.get("sensitive")), None)
    if entry is None:
        raise AccountError("Add the variable first.")
    try:
        _keyring().set_password(KEYRING_SERVICE, f"{instance_id}:{name}", str(value)[:8000])
    except Exception as exc:  # noqa: BLE001 - no store: say so instead of saving it in the open
        raise AccountError("This computer's credential store couldn't save it.") from exc
    check_soon(instance_id)
    return public(instance_id)


def set_interval(seconds: int) -> int:
    value = max(0, min(86400, int(seconds)))
    if 0 < value < 30:
        value = 30
    with _lock:
        data = _load()
        _write(_path(), {"version": 1, **data, "health_interval": value})
    return value


def check_soon(instance_id: str) -> None:
    with _lock:
        saved = _status().get(instance_id)
        if saved:
            _set_status(instance_id, {**saved, "status": "checking", "message": ""})
    threading.Thread(target=check_now, args=([instance_id],), daemon=True, name="account-check").start()


def add_target(arguments: dict[str, Any]) -> tuple[str, str]:
    """(what is added, the question to confirm)."""
    agent_id, driver_id = _text(arguments.get("agent"), 60), _text(arguments.get("driver"), 40)
    if agent_id:
        agent = acp_registry.find(agent_id)
        if agent is None:
            raise AccountError("That agent isn't in the ACP Registry.")
        name = str(agent.get("name") or agent_id)
        if acp_registry.how(agent) == "download":
            target = agent["distribution"]["binary"][acp_registry.platform_key()]
            checked = "and checks it against the registry's checksum" if target.get("sha256") else "which has no published checksum"
            return agent_id, f"Add {name}? Vellum downloads its program, {checked}. It runs on this computer."
        return agent_id, f"Add {name}? Vellum downloads and runs its package on this computer."
    if driver_id == ACP.id:
        command = _text((arguments.get("config") or {}).get("command"))
        if not command:
            raise AccountError("Type the command that starts the agent.")
        return "command", f"Add this agent? Vellum runs “{command}” on this computer."
    if driver_id not in DRIVERS:
        raise AccountError("Choose a provider to add.")
    return driver_id, f"Add {DRIVERS[driver_id].name}? It runs on this computer with your own account."


def install_soon(instance_id: str, agent: dict[str, Any] | None = None) -> bool:
    """Download a registry agent's runtime in the background, reporting progress on the instance."""
    with _lock:
        if (_installs.get(instance_id) or {}).get("state") in ("downloading", "verifying"):
            return False
        _installs[instance_id] = {"state": "downloading", "downloaded": 0, "total": None, "message": ""}

    def run() -> None:
        last_update = 0.0

        def progress(phase: str, downloaded: int, total: int | None) -> None:
            nonlocal last_update
            now = time.monotonic()
            if phase == "downloading" and downloaded > 0 and now - last_update < 0.2:
                return
            last_update = now
            with _lock:
                if instance_id in _installs:
                    _installs[instance_id] = {"state": phase, "downloaded": downloaded, "total": total, "message": ""}

        try:
            rec = records().get(instance_id)
            if rec is None:
                return
            driver = driver_for(rec)
            target = agent or rec.get("agent")
            if not target:
                agent_id = driver.registry
                target = acp_registry.find(agent_id) if agent_id else None
            if not target:
                raise acp_registry.RegistryError(f"{driver.name} isn't in the ACP Registry right now. Check your internet connection and try again.")
            acp_registry.install(target, on_progress=progress)
            with _lock:
                current = records().get(instance_id)
                if current is not None:
                    _save(instance_id, {**current, "agent": target})
                _installs.pop(instance_id, None)
            if instance_id in records():
                check_now([instance_id], latest=False)
        except Exception as exc:  # noqa: BLE001 - surface download failure on the instance
            _LOG.warning("Downloading runtime for %s failed: %s", instance_id, exc)
            with _lock:
                if instance_id in records():
                    _installs[instance_id] = {"state": "failed", "downloaded": 0, "total": None, "message": str(exc) or "The runtime couldn't be downloaded."}
                else:
                    _installs.pop(instance_id, None)

    threading.Thread(target=run, daemon=True, name=f"account-install-{instance_id}").start()
    return True


def add(arguments: dict[str, Any]) -> AccountInstance:
    what, _question = add_target(arguments)
    agent_id = _text(arguments.get("agent"), 60)
    driver = ACP if agent_id else DRIVERS.get(what, ACP)
    agent = acp_registry.find(agent_id or driver.registry) if agent_id or driver.registry else None
    config = _clean_config(driver, arguments.get("config") or {}, bool(agent_id))
    rec: dict[str, Any] = {"driver": driver.id, "enabled": True, "config": config}
    deferred_download = False
    if agent is not None:
        rec["agent"] = agent
        if not config.get("binary_path") and not any(_program(name) for name in driver.bins):
            if acp_registry.how(agent) == "download":
                try:
                    acp_registry.installed_command(agent)
                except acp_registry.RegistryError:
                    deferred_download = True
            else:
                try:
                    acp_registry.install(agent)
                except (acp_registry.RegistryError, OSError) as exc:
                    raise AccountError(str(exc) or "The agent couldn't be downloaded.") from exc
    with _lock:
        taken = set(records())
        instance_id = _text(arguments.get("id"), 41) or _next_id(agent_id or ("agent" if driver is ACP else driver.id), taken)
        if not _ID.match(instance_id):
            raise AccountError("Use letters, digits, '-' or '_' for the instance ID, starting with a letter.")
        if instance_id in taken:
            raise AccountError(f"{instance_id} is already in use.")
        rec["name"], accent = _text(arguments.get("name"), 60), _text(arguments.get("accent"), 7)
        rec["accent"] = accent if _COLOR.match(accent) else ""
        if not deferred_download:
            find_program(instance_id, rec)  # says now, not later, that it can't start
        _save(instance_id, rec)
    if deferred_download:
        install_soon(instance_id, agent)
    else:
        check_soon(instance_id)
    return public(instance_id)


def remove(instance_id: str) -> None:
    rec = record(instance_id)
    if instance_id in _FIXED:
        raise AccountError(f"{driver_for(rec).name} stays in the list. Turn it off instead.")
    for item in rec.get("env") or []:
        if item.get("sensitive"):
            _forget_secret(instance_id, item["name"])
    with _lock:
        _installs.pop(instance_id, None)
        _auth_urls.pop(instance_id, None)
    _save(instance_id, None)
    _set_status(instance_id, None)


# ---------------------------------------------------------------- signing in and out, updating

def _open_console(argv: list[str], env: dict[str, str], *, popen: Callable[..., Any] = subprocess.Popen) -> None:
    """The app's own sign-in, in a window the user can see: it opens the browser and may ask for a code."""
    if sys.platform == "win32":
        popen(argv, cwd=str(detect.home()), env=env, creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
        return
    if sys.platform == "darwin":
        import shlex
        quoted = " ".join(shlex.quote(a) for a in argv).replace("\\", "\\\\").replace('"', '\\"')
        popen(["osascript", "-e", f'tell application "Terminal" to do script "{quoted}"', "-e", 'tell application "Terminal" to activate'], env=env)
        return
    terminal = shutil.which("x-terminal-emulator") or shutil.which("gnome-terminal")
    if not terminal:
        raise AccountError("No terminal app was found to sign in with.")
    popen([terminal, "--", *argv] if terminal.endswith("gnome-terminal") else [terminal, "-e", *argv], env=env)


def sign_in(instance_id: str, *, popen: Callable[..., Any] = subprocess.Popen,
            open_browser: Callable[[str], Any] = webbrowser.open) -> str:
    rec = record(instance_id)
    driver, app = driver_for(rec), app_for(instance_id, rec, _scratch())
    name = public(instance_id, rec).name
    if driver.sign_in:
        _open_console([*app.command, *driver.sign_in], app.env, popen=popen)
        return f"Finish signing in to {name} in the window that opened."
    methods = (_status().get(instance_id) or {}).get("sign_in") or []
    if driver.id == "antigravity":
        wanted_auth = _antigravity_auth_method(rec)
        if wanted_auth not in ("oauth-personal", "oauth-business"):
            raise AccountError(f"{name} is set to {protocols._antigravity_auth_label(wanted_auth)}. Add its key under Environment instead of signing in.")
        if not methods:
            methods = [{"id": wanted_auth, "name": protocols._antigravity_auth_label(wanted_auth), "type": "agent", "args": [], "env": {}}]
    if not methods:
        raise AccountError(f"{name} has no sign-in here. Add its API key under Environment.")
    if driver.id == "antigravity":
        wanted_auth = _antigravity_auth_method(rec)
        method = next((m for m in methods if m.get("id") == wanted_auth), next((m for m in methods if m.get("id") == "oauth-personal"), methods[0]))
    else:
        method = methods[0]
    if method.get("type") == "terminal" or method.get("args"):
        _open_console([*app.command, *method.get("args", [])], {**app.env, **method.get("env", {})}, popen=popen)
        return f"Finish signing in to {name} in the window that opened."

    with _lock:
        _auth_urls.pop(instance_id, None)

    def on_auth_url(url: str) -> None:
        with _lock:
            _auth_urls[instance_id] = url
        try:
            open_browser(url)
        except Exception:  # noqa: BLE001 - user can still click the link in Settings
            pass

    def run() -> None:
        try:
            asyncio.run(protocols.acp_sign_in(app, method["id"], on_auth_url=on_auth_url))
        except Exception:  # noqa: BLE001 - the check below says whether it worked
            _LOG.info("Signing in to %s didn't finish.", instance_id, exc_info=True)
        finally:
            with _lock:
                _auth_urls.pop(instance_id, None)
        check_now([instance_id])

    threading.Thread(target=run, daemon=True, name="account-sign-in").start()
    return f"Finish signing in to {name} in your browser."


_RAW_CODE = re.compile(r"^[\w./~-]{1,2048}$")


def _validated_callback_url(auth_url: str, response: str) -> str:
    """Validate a pasted redirect URL or raw authorization code against the pending loopback OAuth request."""
    text = str(response or "").strip()
    if not text or len(text) > 16384 or any(ch.isspace() for ch in text):
        raise AccountError("Paste the full redirect URL or the code from the Google sign-in page.")
    parsed_auth = urllib.parse.urlparse(auth_url)
    auth_qs = urllib.parse.parse_qs(parsed_auth.query, keep_blank_values=False)
    expected_state = (auth_qs.get("state") or [""])[0]
    expected_redirect = (auth_qs.get("redirect_uri") or [""])[0]
    parsed_redirect = urllib.parse.urlparse(expected_redirect)
    if parsed_redirect.scheme != "http" or parsed_redirect.hostname != "127.0.0.1" or not parsed_redirect.port or parsed_redirect.port < 1024 or not expected_state:
        raise AccountError("This sign-in flow cannot accept a pasted callback URL.")
    if _RAW_CODE.match(text):
        query = urllib.parse.urlencode({"state": expected_state, "code": text})
        return f"{expected_redirect}?{query}"
    pasted = urllib.parse.urlparse(text)
    base = f"{pasted.scheme}://{pasted.netloc}{pasted.path}"
    qs = urllib.parse.parse_qs(pasted.query, keep_blank_values=False)
    if base != expected_redirect or qs.get("state") != [expected_state] or len(qs.get("code") or []) != 1 or not qs["code"][0]:
        raise AccountError("That redirect URL doesn't match the current Google sign-in request.")
    return text


def submit_auth_callback(instance_id: str, value: str, *, fetch: Callable[[str], Any] | None = None) -> AccountInstance:
    """Deliver a pasted OAuth redirect URL or code to the waiting local loopback sign-in listener."""
    record(instance_id)
    with _lock:
        auth_url = _auth_urls.get(instance_id, "")
    if not auth_url:
        raise AccountError("Start Sign in first before pasting a callback URL or code.")
    target = _validated_callback_url(auth_url, value)
    try:
        if fetch is not None:
            fetch(target)
        else:
            request = urllib.request.Request(target, headers={"User-Agent": "vellum-desktop"})
            with urllib.request.urlopen(request, timeout=15):  # noqa: S310 - validated 127.0.0.1 loopback URL
                pass
    except Exception as exc:  # noqa: BLE001 - loopback listener may have closed or timed out
        raise AccountError("Couldn't reach the local sign-in listener. Try clicking Sign in again.") from exc
    return public(instance_id)


def sign_out(instance_id: str, *, run: Callable[..., Any] = subprocess.run) -> str:
    rec = record(instance_id)
    driver, name = driver_for(rec), public(instance_id, rec).name
    if not driver.sign_out:
        raise AccountError(f"Sign out of {name} in its own app.")
    app = app_for(instance_id, rec, _scratch())
    try:
        done = run([*app.command, *driver.sign_out], env=app.env, cwd=app.cwd, capture_output=True, text=True, timeout=60, encoding="utf-8", errors="replace",
                   stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise AccountError(f"{name} couldn't be signed out.") from exc
    if done.returncode:
        raise AccountError(f"{name} couldn't be signed out.")
    check_now([instance_id])
    return f"Signed out of {name}."


def update_app(instance_id: str) -> str:
    rec = record(instance_id)
    driver, name = driver_for(rec), public(instance_id, rec).name
    if driver.protocol in detect.ENGINES:
        result = detect.run_update(driver.id)
        if not result["ok"]:
            raise AccountError(f"{name}: {result['message']}")
        message = result["message"]
    else:
        agent_id = str((rec.get("agent") or {}).get("id") or driver.registry)
        agent = next((a for a in acp_registry.agents(fresh=True)[0] if a["id"] == agent_id), None)
        if agent is None:
            raise AccountError(f"{name} updates itself.")
        if acp_registry.how(agent) == "download":
            install_soon(instance_id, agent)
            return f"Downloading {name}…"
        try:
            acp_registry.install(agent)
        except (acp_registry.RegistryError, OSError) as exc:
            raise AccountError(str(exc)) from exc
        _save(instance_id, {**rec, "agent": agent})
        message = f"Now on {agent.get('version')}."
    check_now([instance_id])
    return f"{name}: {message}"

