"""The instruction files the app answering a chat reads, as Claude Code's Activity panel shows them.

Claude Code reads CLAUDE.md (everyone on the project), .claude/rules/personal/instructions.md (only you, as the
Claude app keeps it) and the personal CLAUDE.md in its config folder. Codex and Vellum's own agent read AGENTS.md, and Codex its personal AGENTS.md in CODEX_HOME. Only
these files are read or written, never another path.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

Scope = Literal["project", "local", "personal"]
MAX_BYTES = 256 * 1024


class InstructionFile(BaseModel):
    scope: Scope
    file: str  # the file's name, as the dialog shows it under the text
    exists: bool = False
    text: str = ""
    tokens: int = 0


class ChatInstructions(BaseModel):
    app: Literal["claude", "codex", "vellum"] = "vellum"
    folder: str = ""
    name: str = ""
    files: list[InstructionFile] = []


class InstructionsError(Exception):
    pass


def _app_of(model: str) -> tuple[str, str]:
    """Which app answers with this model, and the config folder it was set up with (empty: its default)."""
    from agent.cli_engines import accounts

    if not accounts.is_account_model(model):
        return "vellum", ""
    instance, _ = accounts.split_model(model)
    try:
        rec = accounts.record(instance)
        driver = accounts.driver_for(rec).id
    except Exception:  # noqa: BLE001 - an account removed since answers as Vellum would
        return "vellum", ""
    home = str((rec.get("config") or {}).get("home_path") or "").strip()
    return ("claude" if driver == "claude" else "codex" if driver == "codex" else "vellum"), home


def _personal(app: str, home: str) -> Path | None:
    if app == "claude":
        return (Path(home).expanduser() if home else Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")) / "CLAUDE.md"
    if app == "codex":
        return (Path(home).expanduser() if home else Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")) / "AGENTS.md"
    return None


def _paths(app: str, home: str, folder: str) -> dict[str, Path]:
    places: dict[str, Path] = {}
    if folder:
        root = Path(folder)
        places["project"] = root / ("CLAUDE.md" if app == "claude" else "AGENTS.md")
        if app == "claude":
            places["local"] = root / ".claude" / "rules" / "personal" / "instructions.md"
    personal = _personal(app, home)
    if personal is not None:
        places["personal"] = personal
    return places


def _read(path: Path) -> tuple[bool, str]:
    try:
        if not path.is_file():
            return False, ""
        return True, path.read_bytes()[:MAX_BYTES].decode("utf-8", "replace")
    except OSError:
        return False, ""


def _folder(conversation_id: str) -> str:
    from agent.plugins.git_worktrees import chat_folder

    return chat_folder(conversation_id) if conversation_id else ""


def instructions(conversation_id: str, model: str) -> ChatInstructions:
    app, home = _app_of(model)
    folder = _folder(conversation_id)
    out = ChatInstructions(app=app, folder=folder, name=Path(folder).name if folder else "")
    for scope, path in _paths(app, home, folder).items():
        exists, text = _read(path)
        shown = path.name if scope == "project" else ".claude/rules/personal/instructions.md" if scope == "local" else path.as_posix()
        out.files.append(InstructionFile(scope=scope, file=shown, exists=exists, text=text, tokens=(len(text) + 3) // 4))
    return out


def save(conversation_id: str, model: str, scope: str, text: str) -> ChatInstructions:
    app, home = _app_of(model)
    path = _paths(app, home, _folder(conversation_id)).get(scope)
    if path is None:
        raise InstructionsError("This chat has no folder for project instructions." if scope != "personal" else "This app has no personal instructions file.")
    data = (text or "").replace("\r\n", "\n").encode("utf-8")
    if len(data) > MAX_BYTES:
        raise InstructionsError("Instructions are too long to save.")
    if not data.strip() and not path.exists():
        return instructions(conversation_id, model)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + ".vellum-tmp")
    temp.write_bytes(data)
    os.replace(temp, path)
    return instructions(conversation_id, model)


# ---------------------------------------------------------------- "Draft for me"

_DRAFT_SYSTEM = (
    "You write instruction files for an AI coding agent ({file}). Write concise Markdown the agent will follow: "
    "how the project is laid out, how to build, test and run it, and conventions to keep. Use short headings and "
    "bullets, at most about 40 lines. Only state what the facts given support; never invent commands. "
    "Never include secrets, tokens, emails or personal details. Reply with the file's text only."
)
_PERSONAL_SYSTEM = (
    "You write a personal instruction file for an AI coding agent: how this person likes to work in every project. "
    "Use short bullets, at most about 20 lines, based only on the preferences given. Never include secrets, emails "
    "or names. Reply with the file's text only."
)


def _facts(folder: str) -> list[str]:
    root = Path(folder)
    facts = [f"Project folder name: {root.name}"]
    try:
        names = sorted(p.name + ("/" if p.is_dir() else "") for p in root.iterdir() if not p.name.startswith(".") or p.name in (".github",))
        facts.append("Top-level entries: " + ", ".join(names[:60]))
    except OSError:
        pass
    for name, limit in (("README.md", 3000), ("package.json", 1500), ("pyproject.toml", 1500), ("Makefile", 800),
                        ("AGENTS.md", 2000), ("CLAUDE.md", 2000), ("CONTRIBUTING.md", 1200)):
        exists, text = _read(root / name)
        if exists and text.strip():
            facts.append(f"--- {name} (start) ---\n{text[:limit]}")
    return facts


def _private(pieces: list[str]) -> list[str]:
    """What may leave this computer: everything when the model runs here, else scrubbed pieces without secrets."""
    from agent.conversations import titles

    if titles._local_model():
        return pieces
    kept = []
    for piece in pieces:
        clean = titles._scrub(piece)
        if clean:
            kept.append(clean)
    return kept


def draft(conversation_id: str, model: str, scope: str) -> str:
    from agent.memory.learner import ask_model

    app, home = _app_of(model)
    file = {"claude": "CLAUDE.md", "codex": "AGENTS.md"}.get(app, "AGENTS.md")
    if scope == "personal":
        try:
            from agent.memory.runtime import get_memory_orchestrator

            saved = (get_memory_orchestrator().summary_view() or {}).get("saved_memories") or []
        except Exception:  # noqa: BLE001 - no memories: the draft starts from nothing
            saved = []
        pieces = _private([str(m.get("text") or "") for m in saved[:30] if m.get("text")])
        if not pieces:
            raise InstructionsError("Vellum hasn't saved anything about how you work yet, so there's nothing to draft from.")
        return ask_model(_PERSONAL_SYSTEM, "What this person has said about how they work:\n- " + "\n- ".join(pieces), timeout=60.0).strip()
    folder = _folder(conversation_id)
    if not folder:
        raise InstructionsError("This chat has no project folder to draft from.")
    pieces = _private(_facts(folder))
    if not pieces:
        raise InstructionsError("Nothing in this project could be used for a draft.")
    note = " These are personal notes for one person, kept out of the repository." if scope == "local" else ""
    return ask_model(_DRAFT_SYSTEM.format(file=file) + note, "Facts about the project:\n\n" + "\n\n".join(pieces), timeout=60.0).strip()
