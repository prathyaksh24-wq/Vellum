"""Run the agent-desktop CLI for Vellum's computer use.

agent-desktop (vercel-labs/agent-desktop) reads and operates desktop apps through the
OS accessibility tree and prints one JSON envelope per command. Vellum exposes it to
the model as a single tool that mirrors the CLI: a command name plus its arguments.
This module owns everything Vellum adds around the CLI: finding the pinned binary,
discovering its commands, the permission tier of each call, the flags Vellum keeps
for itself (session, trace, home), and keeping the output small enough for any model.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from enum import IntEnum
from pathlib import Path
from typing import Any

PINNED_VERSION = "1.3.1"
# sha256 of agent-desktop-win32-x64.exe in the npm package agent-desktop@1.3.1.
PINNED_WIN32_X64_SHA256 = "a7ef5e539fb97287a35eb9ed49d3803b4d6bd705bc4106eb28617229f9be679e"

REPO_ROOT = Path(__file__).resolve().parents[3]
VENDOR_BINARY = REPO_ROOT / "vendor" / "agent-desktop" / "agent-desktop.exe"

OUTPUT_LIMIT = 40_000
LONG_VALUE_LIMIT = 4_000
DEFAULT_TIMEOUT_SECONDS = 120.0
MAX_TIMEOUT_SECONDS = 300.0


class Tier(IntEnum):
    """How much a call can change. Higher tiers need more permission."""

    READ = 0
    ACT = 1
    CONSEQUENTIAL = 2


READ_COMMANDS = frozenset({
    "snapshot", "find", "get", "is", "screenshot", "list-surfaces", "list-windows", "list-displays",
    "list-apps", "list-notifications", "clipboard-get", "wait", "status", "permissions", "version",
    "skills", "session", "trace",
})
ACT_COMMANDS = frozenset({
    "click", "double-click", "triple-click", "right-click", "type", "set-value", "clear", "focus", "select",
    "toggle", "check", "uncheck", "expand", "collapse", "scroll", "scroll-to", "press", "key-down", "key-up",
    "hover", "drag", "mouse-move", "mouse-click", "mouse-down", "mouse-up", "mouse-wheel", "launch",
    "focus-window", "resize-window", "move-window", "minimize", "maximize", "restore", "open-system-surface",
    "cursor-overlay",
})
CONSEQUENTIAL_COMMANDS = frozenset({
    "close-app", "dismiss-notification", "dismiss-all-notifications", "notification-action",
    "clipboard-set", "clipboard-clear", "sandbox",
})
# Not offered to the model: `mcp` serves this same CLI over stdio, `help` is `--help`.
HIDDEN_COMMANDS = frozenset({"mcp", "help"})
# Global flags Vellum sets itself. `--headed` is the tool's own `headed` argument.
RESERVED_FLAGS = frozenset({
    "--session", "--agent-id", "--trace", "--trace-strict", "--screenshot", "--debug", "--headed",
})
# Commands whose text argument may be private; the activity feed never stores it.
PRIVATE_TEXT_COMMANDS = frozenset({"type", "set-value", "clipboard-set"})


class AgentDesktopError(RuntimeError):
    """A call Vellum refused before it reached agent-desktop."""

    def __init__(self, code: str, message: str, *, suggestion: str = "") -> None:
        super().__init__(message)
        self.code = code
        self.suggestion = suggestion

    def envelope(self, command: str) -> dict[str, Any]:
        error: dict[str, Any] = {"code": self.code, "message": str(self), "disposition": {
            "delivery": "not_delivered", "retry": "unsafe"}}
        if self.suggestion:
            error["suggestion"] = self.suggestion
        return {"ok": False, "command": command, "error": error, "source": "vellum"}


@dataclass(frozen=True)
class PreparedCall:
    command: str
    args: tuple[str, ...]
    tier: Tier
    headed: bool


# ---------------------------------------------------------------------- binary

def resolve_binary() -> Path | None:
    """The agent-desktop executable: env override, the bundled copy, npm, then PATH."""

    override = os.environ.get("VELLUM_AGENT_DESKTOP_BIN", "").strip()
    if override:
        path = Path(override)
        return path if path.is_file() else None
    if VENDOR_BINARY.is_file():
        return VENDOR_BINARY
    appdata = os.environ.get("APPDATA")
    if appdata:
        native = Path(appdata) / "npm" / "node_modules" / "agent-desktop" / "bin" / "agent-desktop-win32-x64.exe"
        if native.is_file():
            return native
    found = shutil.which("agent-desktop")
    return Path(found) if found else None


def home_dir() -> Path:
    from agent.config import get_settings

    return get_settings().computer_use_screenshot_dir.parent / "agent-desktop"


_COMMANDS_CACHE: dict[tuple[str, float], tuple[str, ...]] = {}
_COMMANDS_LOCK = threading.Lock()
_COMMAND_LINE = re.compile(r"^\s{2}([a-z][a-z0-9-]*)\s{2,}\S")


def parse_commands(help_text: str) -> tuple[str, ...]:
    """Command names from `agent-desktop --help`, in the order it lists them."""

    names: list[str] = []
    inside = False
    for line in help_text.splitlines():
        if line.strip() == "Commands:":
            inside = True
            continue
        if inside and line.strip().endswith(":") and not line.startswith(" "):
            break
        match = _COMMAND_LINE.match(line) if inside else None
        if match and match.group(1) not in HIDDEN_COMMANDS:
            names.append(match.group(1))
    return tuple(names)


def available_commands(binary: Path | None = None) -> tuple[str, ...]:
    """Every command the installed binary offers, read from its own help."""

    binary = binary or resolve_binary()
    if binary is None:
        return ()
    try:
        key = (str(binary), binary.stat().st_mtime)
    except OSError:
        return ()
    with _COMMANDS_LOCK:
        cached = _COMMANDS_CACHE.get(key)
        if cached is not None:
            return cached
    try:
        completed = subprocess.run([str(binary), "--help"], capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=20, **_no_window())
    except (OSError, subprocess.SubprocessError):
        return ()
    commands = parse_commands(completed.stdout)
    with _COMMANDS_LOCK:
        _COMMANDS_CACHE[key] = commands
    return commands


# ---------------------------------------------------------------------- policy

def command_tier(command: str, args: tuple[str, ...] | list[str] = (), *, headed: bool = False) -> Tier:
    """The permission tier of one call. Unknown future commands are consequential."""

    if command == "batch":
        return max((command_tier(name, inner) for name, inner in _batch_steps(args)), default=Tier.READ)
    if command in CONSEQUENTIAL_COMMANDS:
        tier = Tier.CONSEQUENTIAL
    elif command in ACT_COMMANDS:
        tier = Tier.ACT
    elif command in READ_COMMANDS:
        tier = Tier.READ
    else:
        tier = Tier.CONSEQUENTIAL
    if command == "press" and _has_flag(args, "--force"):
        tier = Tier.CONSEQUENTIAL
    if command == "close-app" or command == "sandbox":
        tier = Tier.CONSEQUENTIAL
    if headed and tier < Tier.ACT:
        tier = Tier.ACT
    return tier


def prepare(command: str, args: list[str] | tuple[str, ...] | None, *, headed: bool = False,
            commands: tuple[str, ...] | None = None) -> PreparedCall:
    """Validate one model call against the installed CLI and Vellum's reserved flags."""

    name = str(command or "").strip().casefold()
    clean = tuple(str(arg) for arg in (args or []))
    known = commands if commands is not None else available_commands()
    if not name:
        raise AgentDesktopError("INVALID_ARGS", "Name an agent-desktop command.", suggestion="Start with `status` or `snapshot`.")
    if name in HIDDEN_COMMANDS:
        raise AgentDesktopError("INVALID_ARGS", f"`{name}` is not available here; run `<command> --help` for flags.")
    if known and name not in known:
        raise AgentDesktopError("INVALID_ARGS", f"agent-desktop has no `{name}` command.",
                                suggestion="Known commands: " + ", ".join(known))
    # Models often repeat the CLI's own words ("agent-desktop", the command) as arguments.
    while clean and clean[0].strip().casefold() in {name, "agent-desktop"}:
        clean = clean[1:]
    _reject_reserved(clean)
    if name == "batch":
        for inner, inner_args in _batch_steps(clean):
            if inner in HIDDEN_COMMANDS or inner == "batch" or (known and inner not in known):
                raise AgentDesktopError("INVALID_ARGS", f"A batch step names `{inner}`, which cannot run in a batch here.")
            _reject_reserved(inner_args)
    return PreparedCall(command=name, args=clean, tier=command_tier(name, clean, headed=headed), headed=bool(headed))


def _reject_reserved(args: tuple[str, ...] | list[str]) -> None:
    for arg in args:
        flag = str(arg).split("=", 1)[0]
        if flag in RESERVED_FLAGS:
            if flag == "--headed":
                raise AgentDesktopError("INVALID_ARGS", "Pass headed=true instead of the --headed flag.")
            raise AgentDesktopError("INVALID_ARGS", f"Vellum sets {flag} itself; leave it out.")


def _has_flag(args: tuple[str, ...] | list[str], flag: str) -> bool:
    return any(str(arg).split("=", 1)[0] == flag for arg in args)


def _batch_steps(args: tuple[str, ...] | list[str]) -> list[tuple[str, tuple[str, ...]]]:
    for arg in args:
        text = str(arg).strip()
        if not text.startswith("["):
            continue
        try:
            steps = json.loads(text)
        except ValueError as exc:
            raise AgentDesktopError("INVALID_ARGS", "The batch JSON is not valid JSON.") from exc
        if not isinstance(steps, list):
            raise AgentDesktopError("INVALID_ARGS", "A batch is a JSON array of {command, args} objects.")
        parsed: list[tuple[str, tuple[str, ...]]] = []
        for step in steps:
            if not isinstance(step, dict):
                raise AgentDesktopError("INVALID_ARGS", "Each batch step is an object with command and args.")
            inner_args = step.get("args") or []
            if isinstance(inner_args, dict):
                inner_args = [str(value) for value in inner_args.values()]
            parsed.append((str(step.get("command") or "").strip().casefold(), tuple(str(a) for a in inner_args)))
        return parsed
    return []


# ---------------------------------------------------------------------- running

def session_name(thread_id: str | None) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9_-]", "-", str(thread_id or "default"))
    return ("vellum-" + cleaned)[:64]


_SESSION_LOCK = threading.Lock()


def ensure_session(thread_id: str | None, binary: Path, env: dict[str, str]) -> str:
    """The agent-desktop session for one Vellum chat, started once with tracing on.

    agent-desktop creates its home and session folders itself with private permissions
    and refuses trace files it did not create, so Vellum never makes those folders or
    passes --trace; `session start` traces every later command in that session.
    """

    home = Path(env["AGENT_DESKTOP_HOME"])
    label = session_name(thread_id)
    index_path = home / "vellum-sessions.json"
    with _SESSION_LOCK:
        try:
            index = json.loads(index_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            index = {}
        known = index.get(label) if isinstance(index, dict) else None
        if isinstance(known, str) and (home / "sessions" / known).is_dir():
            return known
        try:
            completed = subprocess.run([str(binary), "session", "start", "--name", label], capture_output=True,
                                       text=True, encoding="utf-8", errors="replace", timeout=30, env=env,
                                       **_no_window())
            started = parse_envelope("session", completed.stdout, completed.stderr, completed.returncode)
        except (OSError, subprocess.SubprocessError):
            return label
        session_id = str(((started.get("data") or {}) if started.get("ok") else {}).get("session_id") or "")
        if not session_id:
            return label
        index = index if isinstance(index, dict) else {}
        index[label] = session_id
        try:
            index_path.write_text(json.dumps(index, indent=2), encoding="utf-8")
        except OSError:
            pass
        return session_id


def build_argv(call: PreparedCall, binary: Path, *, session: str, screenshot_dir: Path) -> list[str]:
    argv = [str(binary), "--session", session]
    if call.headed:
        argv.append("--headed")
    argv.append(call.command)
    args = list(call.args)
    if call.command == "screenshot":
        args = _screenshot_args(args, screenshot_dir)
    argv.extend(args)
    return argv


_SCREENSHOT_VALUE_FLAGS = frozenset({"--app", "--window-id", "--screen"})


def _screenshot_args(args: list[str], screenshot_dir: Path) -> list[str]:
    """Save every screenshot under Vellum's folder instead of returning base64."""

    result: list[str] = []
    skip_value = False
    positional_seen = False
    target = screenshot_dir / f"screenshot-{int(time.time() * 1000)}.png"
    for arg in args:
        if skip_value:
            result.append(arg)
            skip_value = False
            continue
        if arg.startswith("-"):
            result.append(arg)
            skip_value = "=" not in arg and arg in _SCREENSHOT_VALUE_FLAGS
            continue
        if not positional_seen:
            positional_seen = True
            name = Path(arg).name or target.name
            target = screenshot_dir / (name if name.lower().endswith(".png") else name + ".png")
            continue
        result.append(arg)
    screenshot_dir.mkdir(parents=True, exist_ok=True)
    result.append(str(target))
    return result


def run(call: PreparedCall, *, thread_id: str | None = None, stdin: str = "",
        timeout: float = DEFAULT_TIMEOUT_SECONDS) -> dict[str, Any]:
    """Run one prepared call and return its JSON envelope."""

    binary = resolve_binary()
    if binary is None:
        raise AgentDesktopError(
            "NOT_INSTALLED", "agent-desktop is not installed on this computer.",
            suggestion=f"Install it with `npm install -g agent-desktop@{PINNED_VERSION}`, or update Vellum.")
    home = home_dir()
    env = {**os.environ, "AGENT_DESKTOP_HOME": str(home)}
    env.pop("AGENT_DESKTOP_SESSION", None)
    session = ensure_session(thread_id, binary, env)
    argv = build_argv(call, binary, session=session, screenshot_dir=home / "screenshots")
    try:
        completed = subprocess.run(argv, input=stdin or None, capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=min(max(timeout, 1.0), MAX_TIMEOUT_SECONDS),
                                   cwd=str(home) if home.is_dir() else None, env=env, **_no_window())
    except subprocess.TimeoutExpired:
        return {"ok": False, "command": call.command, "source": "vellum", "error": {
            "code": "TIMEOUT", "message": "agent-desktop did not answer in time.",
            "disposition": {"delivery": "unknown", "retry": "unsafe"},
            "suggestion": "Read the live state with snapshot, get or is before trying again."}}
    except OSError as exc:
        raise AgentDesktopError("NOT_INSTALLED", f"agent-desktop could not start: {exc}") from exc
    return parse_envelope(call.command, completed.stdout, completed.stderr, completed.returncode)


def parse_envelope(command: str, stdout: str, stderr: str, returncode: int) -> dict[str, Any]:
    text = (stdout or "").strip()
    for candidate in (text, text.splitlines()[-1] if text else ""):
        if candidate.startswith("{"):
            try:
                envelope = json.loads(candidate)
            except ValueError:
                continue
            if isinstance(envelope, dict):
                envelope.pop("version", None)
                return envelope
    message = text or (stderr or "").strip() or f"agent-desktop exited with status {returncode}."
    if returncode == 0:
        return {"ok": True, "command": command, "data": {"text": message}}
    return {"ok": False, "command": command, "error": {
        "code": "INVALID_ARGS" if returncode == 2 else "ACTION_FAILED", "message": message,
        "disposition": {"delivery": "not_delivered", "retry": "safe" if returncode == 2 else "unsafe"}}}


SNAPSHOT_LIMIT = 16_000
_NARROW_FLAGS = ("--skeleton", "--root", "--surface")


def run_snapshot(call: PreparedCall, *, thread_id: str | None = None, timeout: float = DEFAULT_TIMEOUT_SECONDS,
                 limit: int = SNAPSHOT_LIMIT) -> dict[str, Any]:
    """A snapshot that fits the model: when the full tree is too big, return agent-desktop's
    own skeleton map of the same target instead of cutting the tree (which would drop refs)."""

    envelope = run(call, thread_id=thread_id, timeout=timeout)
    if (not envelope.get("ok") or any(str(arg).split("=", 1)[0] in _NARROW_FLAGS for arg in call.args)
            or len(json.dumps(_shrink(envelope), separators=(",", ":"))) <= limit):
        return envelope
    extra = [flag for flag in ("--skeleton", "-i", "--compact") if flag not in call.args]
    has_depth = any(str(arg).split("=", 1)[0] == "--max-depth" for arg in call.args)
    skeleton: dict[str, Any] = {}
    # Shallower maps until one fits; collapsed branches keep children_count for drilling.
    for depth in ((None,) if has_depth else (None, 4, 2)):
        args = (*call.args, *extra, *(("--max-depth", str(depth)) if depth else ()))
        candidate = run(PreparedCall(call.command, args, call.tier, call.headed), thread_id=thread_id, timeout=timeout)
        if not candidate.get("ok"):
            break
        skeleton = candidate
        if len(json.dumps(_shrink(candidate), separators=(",", ":"))) <= limit:
            break
    if not skeleton:
        return envelope
    skeleton["vellum_hint"] = ("The full tree was too large, so this is the skeleton map of the same window "
                               "(children_count marks collapsed branches). Drill into the region you need with "
                               "snapshot --root <ref_id> -i --compact; refs from this map stay valid.")
    return skeleton


def compact_output(envelope: dict[str, Any], *, limit: int = OUTPUT_LIMIT) -> str:
    """The envelope as compact JSON, with base64 blobs dropped and a hard size cap."""

    text = json.dumps(_shrink(envelope), ensure_ascii=False, separators=(",", ":"))
    if len(text) <= limit:
        return text
    return (text[:limit] + f"…[truncated {len(text) - limit} characters. Narrow the read: snapshot --skeleton "
            "-i --compact, then --root on one region, or use find.]")


def _shrink(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _shrink(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_shrink(item) for item in value]
    if isinstance(value, str) and len(value) > LONG_VALUE_LIMIT and re.fullmatch(r"[A-Za-z0-9+/=\s]+", value[:200]):
        return f"[binary data omitted, {len(value)} characters]"
    return value


_GLOBAL_OPTION = re.compile(r"^\s+(?:-v, --verbose|--debug|--screenshot|--session|--agent-id|--trace|--trace-strict|"
                            r"--headed|-w, --wait-for|--wait-for-gone|--wait-timeout|-h, --help)\b")
_USAGE_CACHE: dict[str, str] = {}
_REF_ERROR = re.compile(r"snapshot_id|\bref\b|@s|STALE_REF|SNAPSHOT_NOT_FOUND", re.IGNORECASE)


def usage(command: str, *, limit: int = 1800) -> str:
    """A command's own usage line, arguments and command-specific flags from `--help`."""

    if command in _USAGE_CACHE:
        return _USAGE_CACHE[command]
    binary = resolve_binary()
    if binary is None:
        return ""
    try:
        completed = subprocess.run([str(binary), command, "--help"], capture_output=True, text=True, encoding="utf-8",
                                   errors="replace", timeout=20, **_no_window())
    except (OSError, subprocess.SubprocessError):
        return ""
    lines = []
    for line in completed.stdout.splitlines():
        if not line.strip() or _GLOBAL_OPTION.match(line):
            continue
        lines.append(line.replace(binary.name, "agent-desktop").rstrip())
    text = "\n".join(lines)[:limit]
    _USAGE_CACHE[command] = text
    return text


def add_recovery_hints(envelope: dict[str, Any], command: str, args: tuple[str, ...] = ()) -> dict[str, Any]:
    """Help any model correct a refused call: attach the command's usage, and point
    ref problems at a fresh snapshot. agent-desktop's own fields are left as they are."""

    if envelope.get("ok"):
        return _success_hints(envelope, command, args)
    error = envelope.get("error")
    if not isinstance(error, dict) or envelope.get("source") == "vellum":
        return envelope
    text = f"{error.get('code', '')} {error.get('message', '')}"
    hints = []
    if _REF_ERROR.search(text):
        hints.append("Refs come only from a snapshot or find result in this chat. Take one now, for example "
                      "snapshot --app <app> -i --compact, and pass a ref_id from it exactly as written: the "
                      "snapshot id and the eN number must come from the same, latest result.")
    if error.get("code") == "AMBIGUOUS_TARGET":
        hints.append("Several elements match. Narrow it with find --app <app> --role <role> --name <exact name>, "
                     "or use the app's keyboard shortcut with press <combo> --app <app> (for a new chat in most "
                     "chat apps: ctrl+n or ctrl+shift+o).")
    if error.get("code") == "APP_NOT_FOUND" and command == "launch":
        hints.append("launch also opens apps by the name the Start menu shows (ChatGPT, Calculator, Spotify). "
                     "If that name was not found, the app is likely not installed: tell the user instead of "
                     "searching the Start menu or running shell commands.")
    if error.get("code") == "INVALID_ARGS" and command not in {"batch"}:
        help_text = usage(command)
        if help_text:
            envelope["usage"] = help_text
    if hints:
        envelope["vellum_hint"] = " ".join(hints)
    return envelope


_TARGET_FLAGS = ("--app", "--root", "--surface", "--window-id", "--pid", "--process-instance")


def _success_hints(envelope: dict[str, Any], command: str, args: tuple[str, ...]) -> dict[str, Any]:
    data = envelope.get("data")
    if command in {"snapshot", "find"} and isinstance(data, dict) and not any(
            str(arg).split("=", 1)[0] in _TARGET_FLAGS for arg in args):
        app = data.get("app") or ""
        envelope["vellum_hint"] = (f"With no --app this read the focused window{f' ({app})' if app else ''}. "
                                   "To read another app, pass --app with its app_name from list-windows.")
    elif command == "launch":
        envelope["vellum_hint"] = ("Next, run list-windows to find the window it opened: a launcher can open a window "
                                   "under another process name (calc opens CalculatorApp.exe). Use that app_name "
                                   "with --app.")
    return envelope


def public_args(call: PreparedCall) -> list[str]:
    """Arguments safe for the activity feed: private text is replaced."""

    if call.command not in PRIVATE_TEXT_COMMANDS:
        return list(call.args)
    return [arg if arg.startswith(("-", "@")) else "[text]" for arg in call.args]


def _no_window() -> dict[str, Any]:
    if os.name == "nt":
        return {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)}
    return {}
