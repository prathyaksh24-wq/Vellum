"""Find the AI apps on this computer that bots can run on: Claude Code and Codex.

For each: whether it is installed (and where), its version, the newest released version, and the
account it is signed in with (email, organisation, plan), read from the app's own files. Approach
after OpenMausBot (Apache-2.0). Secrets are never returned: only the facts above leave this module.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Callable

ENGINES = ("claude", "codex")
NAMES = {"claude": "Claude", "codex": "Codex"}
APP_NAMES = {"claude": "Claude Code", "codex": "Codex"}
NPM_PACKAGES = {"claude": "@anthropic-ai/claude-code", "codex": "@openai/codex"}
LATEST_TTL = 6 * 3600
_latest_cache: dict[str, tuple[float, str | None]] = {}
_lock = threading.Lock()


def home() -> Path:
    return Path(os.environ.get("VELLUM_CLI_HOME") or Path.home())


def find_binary(engine: str) -> str | None:
    """The CLI on PATH, or where its own installer puts it."""
    found = shutil.which(engine)
    if found:
        return found
    h = home()
    candidates = {
        "claude": [h / ".local" / "bin" / "claude.exe", h / ".local" / "bin" / "claude", h / ".claude" / "local" / "claude"],
        "codex": [h / "AppData" / "Local" / "Programs" / "OpenAI" / "Codex" / "bin" / "codex.exe",
                  h / "AppData" / "Local" / "Programs" / "OpenAI" / "Codex" / "bin" / "codex"],
    }.get(engine, [])
    npm = Path(os.environ.get("APPDATA", "")) / "npm"
    candidates += [npm / f"{engine}.cmd", npm / engine]
    return next((str(path) for path in candidates if path.is_file()), None)


def _run(argv: list[str], timeout: float = 15.0) -> str:
    try:
        done = subprocess.run(argv, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace",
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return (done.stdout or "") + (done.stderr or "")


def parse_version(text: str) -> str | None:
    match = re.search(r"(\d+\.\d+\.\d+)", text or "")
    return match.group(1) if match else None


def version_tuple(version: str | None) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split(".")) if version else ()


def latest_version(engine: str, *, fetch: Callable[[str], str] | None = None, now: Callable[[], float] = time.time) -> str | None:
    """The newest release on npm, cached for six hours. None when it can't be checked."""
    with _lock:
        cached = _latest_cache.get(engine)
        if cached and now() - cached[0] < LATEST_TTL:
            return cached[1]
    url = f"https://registry.npmjs.org/{NPM_PACKAGES[engine]}/latest"
    try:
        body = (fetch or _fetch_text)(url)
        version = parse_version(str(json.loads(body).get("version") or ""))
    except Exception:  # noqa: BLE001 — offline or the registry changed: no update hint, nothing breaks
        version = None
    with _lock:
        _latest_cache[engine] = (now(), version)
    return version


def _fetch_text(url: str) -> str:
    request = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "vellum-desktop"})
    with urllib.request.urlopen(request, timeout=8) as response:  # noqa: S310 — fixed https URL
        return response.read().decode("utf-8")


def _read_json(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _jwt_claims(token: str | None) -> dict[str, Any]:
    try:
        part = str(token).split(".")[1]
        part += "=" * (-len(part) % 4)
        claims = json.loads(base64.urlsafe_b64decode(part))
    except (IndexError, ValueError, TypeError):
        return {}
    return claims if isinstance(claims, dict) else {}


def _plan_label(value: Any) -> str | None:
    text = str(value or "").strip().replace("_", " ")
    return text[:1].upper() + text[1:] if text and len(text) < 40 else None


def claude_account() -> dict[str, Any] | None:
    h = home()
    oauth = (_read_json(h / ".claude" / ".credentials.json").get("claudeAiOauth") or {})
    if not oauth.get("accessToken"):
        return None
    account = _read_json(h / ".claude.json").get("oauthAccount") or {}
    return {"email": account.get("emailAddress"), "organization": account.get("organizationName"),
            "plan": _plan_label(oauth.get("subscriptionType")), "expired": _expired_ms(oauth.get("expiresAt"))}


def codex_account() -> dict[str, Any] | None:
    auth = _read_json(home() / ".codex" / "auth.json")
    tokens = auth.get("tokens") or {}
    if tokens.get("access_token"):
        claims = _jwt_claims(tokens.get("id_token"))
        openai = claims.get("https://api.openai.com/auth") or {}
        return {"email": claims.get("email"), "organization": None, "plan": _plan_label(openai.get("chatgpt_plan_type")),
                "kind": "chatgpt", "expired": False}
    if auth.get("OPENAI_API_KEY"):
        return {"email": None, "organization": None, "plan": "API key", "kind": "api_key", "expired": False}
    return None


def _expired_ms(value: Any) -> bool:
    try:
        return float(value) / 1000 < time.time()
    except (TypeError, ValueError):
        return False


def detect(engine: str, *, check_latest: bool = True) -> dict[str, Any]:
    binary = find_binary(engine)
    version = parse_version(_run([binary, "--version"])) if binary else None
    latest = latest_version(engine) if (binary and check_latest) else None
    account = (claude_account() if engine == "claude" else codex_account()) if binary else None
    update = bool(version and latest and version_tuple(latest) > version_tuple(version))
    status = "missing" if not binary else "signed_out" if not account else "expired" if account.get("expired") else "ready"
    return {"id": engine, "name": NAMES[engine], "installed": bool(binary), "path": binary, "version": version,
            "latest": latest, "update_available": update, "account": account, "status": status,
            "update_command": f"{engine} update"}


def detect_all(*, check_latest: bool = True) -> list[dict[str, Any]]:
    return [detect(engine, check_latest=check_latest) for engine in ENGINES]


CLAUDE_MODELS = [{"id": "opus", "label": "Opus"}, {"id": "sonnet", "label": "Sonnet"}, {"id": "haiku", "label": "Haiku"}]
_CLAUDE_ID = re.compile(rb"claude-(opus|sonnet|haiku)-(\d{1,2})-(\d{1,2})(?!\d)")
_versions_cache: dict[tuple[str, int, int], dict[str, str]] = {}


def claude_model_versions(binary: str | None = None) -> dict[str, str]:
    """The newest version of each Claude family this Claude Code knows, e.g. {"opus": "5.5"}: what its
    aliases point to. Read from the installed program's model ids, so the names follow its updates;
    kept until the program changes. Empty when it can't be read."""
    path = binary or find_binary("claude")
    try:
        stat = os.stat(path) if path else None
    except OSError:
        stat = None
    if not stat or Path(path).suffix.lower() == ".cmd":
        return {}
    key = (str(path), int(stat.st_mtime), stat.st_size)
    if key in _versions_cache:
        return _versions_cache[key]
    best: dict[str, tuple[int, int]] = {}
    try:
        with open(path, "rb") as handle:
            tail = b""
            while chunk := handle.read(8 << 20):
                for match in _CLAUDE_ID.finditer(tail + chunk):
                    family, version = match.group(1).decode(), (int(match.group(2)), int(match.group(3)))
                    if version > best.get(family, (0, 0)):
                        best[family] = version
                tail = chunk[-40:]
    except OSError:
        return {}
    versions = {family: f"{major}.{minor}" for family, (major, minor) in best.items()}
    _versions_cache[key] = versions
    return versions


def engine_models(engine: str) -> list[dict[str, str]]:
    """Models a bot on this app can use: Claude Code's aliases named with their version (Opus 5.5), or
    the models Codex lists for this account."""
    if engine == "claude":
        versions = claude_model_versions()
        return [{**m, "label": f"{m['label']} {versions[m['id']]}" if m["id"] in versions else m["label"]} for m in CLAUDE_MODELS]
    data = _read_json(home() / ".codex" / "models_cache.json")
    models = [m for m in data.get("models") or [] if isinstance(m, dict) and m.get("slug") and m.get("visibility") == "list"]
    models.sort(key=lambda m: m.get("priority") if isinstance(m.get("priority"), (int, float)) else 999)
    return [{"id": str(m["slug"]), "label": str(m.get("display_name") or m["slug"])} for m in models]


_updating: set[str] = set()


def run_update(engine: str, *, run: Callable[..., Any] = subprocess.run) -> dict[str, Any]:
    """Update now: the app's own updater (`claude update`, `codex update`), then the version it now has."""
    binary = find_binary(engine)
    if not binary:
        return {"ok": False, "message": f"{APP_NAMES[engine]} isn't installed.", "engine": detect(engine)}
    with _lock:
        if engine in _updating:
            return {"ok": False, "message": "It's already updating.", "engine": None}
        _updating.add(engine)
    try:
        before = parse_version(_run([binary, "--version"]))
        try:
            done = run([binary, "update"], capture_output=True, text=True, timeout=600, encoding="utf-8", errors="replace",
                       stdin=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            output, code = ((done.stdout or "") + (done.stderr or "")).strip(), done.returncode
        except subprocess.TimeoutExpired:
            output, code = "The update took longer than 10 minutes.", -1
        except OSError:
            logging.getLogger(__name__).warning("Couldn't run the %s updater.", engine, exc_info=True)
            output, code = "Couldn't run the updater.", -1
        with _lock:
            _latest_cache.pop(engine, None)
        after = detect(engine)
        ok = code == 0
        message = (f"Updated to {after['version']}." if after.get("version") != before else "Already up to date.") if ok else (output.splitlines()[-1][:300] if output else "The update didn't finish.")
        return {"ok": ok, "before": before, "engine": after, "message": message}
    finally:
        with _lock:
            _updating.discard(engine)


def default_model(engine: str, models: list[dict[str, str]] | None = None) -> dict[str, str] | None:
    """The model the app uses when a bot doesn't pick one, so the composer can name it.

    Claude Code: the model in its settings, else its plan's default (Opus on Max, Sonnet otherwise).
    Codex: the model Vellum fell back to after the account refused Codex's own default, else the
    model in its config when this account lists it, else the first model it lists (what a bot gets)."""
    listed = engine_models(engine) if models is None else models
    by_id = {m["id"]: m for m in listed}
    if engine == "claude":
        chosen = str(_read_json(home() / ".claude" / "settings.json").get("model") or "").strip()
        if not chosen:
            plan = str((claude_account() or {}).get("plan") or "").casefold()
            chosen = "opus" if plan.startswith("max") else "sonnet"
        return by_id.get(chosen) or {"id": chosen, "label": chosen[:1].upper() + chosen[1:]}
    from agent.cli_engines.runner import _FALLBACK_KEY, get_session
    remembered = get_session(*_FALLBACK_KEY, "codex")
    if remembered:
        return by_id.get(remembered) or {"id": remembered, "label": remembered}
    try:
        import tomllib
        configured = str(tomllib.loads((Path(os.environ.get("CODEX_HOME") or home() / ".codex") / "config.toml")
                                       .read_text(encoding="utf-8")).get("model") or "")
    except (OSError, ValueError):
        configured = ""
    if configured in by_id:
        return by_id[configured]
    return listed[0] if listed else ({"id": configured, "label": configured} if configured else None)
