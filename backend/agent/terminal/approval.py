"""How terminal commands are approved, chosen in the composer.

- ``ask``  (Ask for approval): every command waits for the user's click.
- ``auto`` (Approve for me): read-only commands run at once; anything that could
  change files, settings, processes or the network still asks.
- ``full`` (Full access): every command runs without asking.

Only the user can change the mode (from the UI); the agent cannot raise its own access.
"""

from __future__ import annotations

import json
from pathlib import Path
import re
import threading

MODES = ("ask", "auto", "full")
DEFAULT_MODE = "ask"
_LOCK = threading.Lock()
_SESSION_ALLOW: dict[str, set[str]] = {}


def _path() -> Path:
    from agent.config import REPO_ROOT

    return Path(REPO_ROOT) / "data" / "terminal-approval.json"


def _read_config() -> dict:
    try:
        data = json.loads(_path().read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError, AttributeError):
        return {}


def _write_config(data: dict) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def get_mode() -> str:
    mode = _read_config().get("mode")
    return mode if mode in MODES else DEFAULT_MODE


def set_mode(mode: str) -> str:
    if mode not in MODES:
        raise ValueError(f"mode must be one of {', '.join(MODES)}")
    with _LOCK:
        data = _read_config()
        data["mode"] = mode
        _write_config(data)
    return mode


_CHAIN_TOKENS = re.compile(r"(?:&&|\|\||[;|\n]|`|\$\()")


def command_prefix(command: str) -> str:
    """Short, safe prefix for 'always allow' matching (binary + subcommand when simple)."""
    text = " ".join(str(command or "").strip().split())
    if not text:
        return ""
    if _CHAIN_TOKENS.search(text):
        return text
    parts = text.split(" ")
    if len(parts) <= 2:
        return text
    head = parts[0].casefold().removesuffix(".exe").removesuffix(".cmd")
    # Preserve `python -m <mod>` or `<tool> <subcommand>` when subcommand is a plain word.
    if head in {"python", "py", "python3"} and parts[1] == "-m" and len(parts) >= 3:
        return " ".join(parts[:3])
    if not parts[1].startswith("-"):
        return " ".join(parts[:2])
    return parts[0]


def get_always_allow() -> list[str]:
    raw = _read_config().get("always_allow")
    if not isinstance(raw, list):
        return []
    return [str(item).strip() for item in raw if isinstance(item, str) and item.strip()]


def allow_prefix(prefix: str, *, scope: str = "always", thread_id: str | None = None) -> str:
    cleaned = " ".join(str(prefix or "").strip().split())
    if not cleaned:
        return ""
    if scope == "session":
        key = str(thread_id or "*")
        with _LOCK:
            _SESSION_ALLOW.setdefault(key, set()).add(cleaned)
        return cleaned
    with _LOCK:
        data = _read_config()
        existing = [str(item).strip() for item in (data.get("always_allow") or []) if isinstance(item, str) and item.strip()]
        if cleaned not in existing:
            existing.append(cleaned)
        data["always_allow"] = existing
        if "mode" not in data:
            data["mode"] = DEFAULT_MODE
        _write_config(data)
    return cleaned


def _matches_allowed(command: str, allowed: str) -> bool:
    cmd = " ".join(str(command or "").strip().split())
    pref = " ".join(str(allowed or "").strip().split())
    if not cmd or not pref:
        return False
    if cmd == pref:
        return True
    if _CHAIN_TOKENS.search(pref) or _CHAIN_TOKENS.search(cmd):
        return False
    return cmd.startswith(pref + " ")


# Commands that only read. Anything else (or any of these with redirection,
# chaining into another command, or a destructive flag) is "potentially unsafe".
_READ_ONLY = {
    "get-childitem", "gci", "ls", "dir", "get-content", "gc", "cat", "type", "echo", "write-output",
    "pwd", "get-location", "cd", "set-location", "where", "where.exe", "which", "whoami", "hostname",
    "date", "get-date", "test-path", "select-string", "findstr", "sort", "sort-object", "measure-object",
    "select-object", "where-object", "format-table", "format-list", "out-string", "get-item", "get-process",
    "get-service", "get-command", "get-help", "get-netipconfiguration", "ipconfig", "systeminfo", "tree",
    "grep", "rg", "head", "tail", "wc", "uname", "env", "printenv", "get-childitem", "resolve-path",
    "get-filehash", "get-itemproperty", "get-computerinfo", "ver", "node", "python", "py", "npm", "pip",
    "git", "dotnet", "java", "go", "cargo", "rustc", "ollama",
}
_READ_ONLY_SUBCOMMANDS = {
    "git": {"status", "log", "diff", "show", "branch", "remote", "rev-parse", "describe", "ls-files", "blame", "tag"},
    "npm": {"ls", "list", "view", "outdated", "--version", "-v", "config"},
    "pip": {"list", "show", "freeze", "--version"},
    "node": {"--version", "-v", "-e", "-p"},
    "python": {"--version", "-v", "-V"},
    "py": {"--version", "-V", "--list"},
    "dotnet": {"--version", "--info", "--list-sdks"},
    "java": {"-version", "--version"},
    "go": {"version", "env"},
    "cargo": {"--version", "tree"},
    "rustc": {"--version"},
    "ollama": {"list", "ps", "show", "--version"},
}
_UNSAFE_TOKENS = re.compile(
    r"(>|>>|\b(rm|rmdir|del|erase|remove-item|ri|move-item|mv|copy-item|cp|rename-item|ren|set-content|"
    r"add-content|out-file|new-item|ni|mkdir|md|stop-process|kill|taskkill|shutdown|restart-computer|"
    r"format|diskpart|reg|set-itemproperty|invoke-webrequest|iwr|curl|wget|invoke-expression|iex|start-process|"
    r"sudo|chmod|chown|install|uninstall|-delete|-exec)\b)",
    re.IGNORECASE,
)


def is_read_only(command: str) -> bool:
    """A conservative check: True only for commands made of known read-only parts."""
    text = command.strip()
    if not text or _UNSAFE_TOKENS.search(text) or "`" in text or "$(" in text:
        return False
    for segment in re.split(r"\|\||&&|;|\|", text):
        words = segment.strip().split()
        if not words:
            continue
        head = words[0].casefold().removesuffix(".exe")
        if head not in _READ_ONLY:
            return False
        allowed = _READ_ONLY_SUBCOMMANDS.get(head)
        if allowed is not None:
            if len(words) < 2 or words[1].casefold() not in allowed:
                return False
            if head == "node" and words[1] in {"-e", "-p"}:
                return False  # arbitrary code
    return True


def runs_without_asking(command: str, *, mode: str | None = None, thread_id: str | None = None) -> bool:
    mode = mode or get_mode()
    if mode == "full":
        return True
    with _LOCK:
        session_prefixes = set(_SESSION_ALLOW.get(str(thread_id or "*"), ())) | set(_SESSION_ALLOW.get("*", ()))
    if any(_matches_allowed(command, pref) for pref in session_prefixes):
        return True
    if any(_matches_allowed(command, pref) for pref in get_always_allow()):
        return True
    if mode == "auto":
        from agent.app_actions.skill_install_commands import SkillInstallCommandError, skill_install_identifier

        try:
            if skill_install_identifier(command):
                return False  # installing something always asks in this mode
        except SkillInstallCommandError:
            return False
        return is_read_only(command)
    return False
