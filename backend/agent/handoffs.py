"""Hand-offs: a cloud model finishes what the local model can't, and Vellum keeps the how-to as a skill.

A turn on a local model hands off when the model calls ``hand_off`` itself or when its tool calls keep
failing. From then on a free cloud model drives the rest of that turn with the same tools. Afterwards the
cloud model writes down the reusable steps as a "Learned by Vellum" skill (a normal SKILL.md package in
the ``learned`` category), which the local model can load next time. Each later use is scored: it worked
when the local model finished without handing off (or the user said it worked), and it failed when it
handed off again (or the user said it didn't work). Three wins and the local model "handles it on its
own"; failing more than winning (at least twice) retires the skill so the task is handed off again.

The chat shows all of this through activity items: ``handoff`` (who took over, why, what was shared) and
``skill_used`` (which learned skill shaped the answer, with Worked / Didn't work).
"""

from __future__ import annotations

from contextlib import closing
from datetime import datetime, timedelta, timezone
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import threading
from typing import Any, Callable
from uuid import uuid4

from contextvars import ContextVar

from agent.config import REPO_ROOT

logger = logging.getLogger(__name__)

HANDOFF_TOOL = "hand_off"
FAILURES_BEFORE_HANDOFF = 2
WINS_TO_GRADUATE = 3
FAILURES_TO_RETIRE = 2
LEARNED_CATEGORY = "learned"
DB_PATH = REPO_ROOT / "data" / "memory" / "handoffs.db"
SKILLS_ROOT = REPO_ROOT / ".skills"
_LOCK = threading.RLock()
# Set while a cloud coding agent (Claude Code, Codex, ACP) calls Vellum's tools: private learned skills stay hidden.
CODING_AGENT: ContextVar[bool] = ContextVar("vellum_coding_agent", default=False)

LEARN_SYSTEM = """You just finished a task that a smaller local model could not do. Write down how to do it
again as a reusable skill the smaller model can follow.

Return only JSON: {"skip": false, "name": "kebab-case-name", "title": "Short title", "app": "app or site name or empty",
"description": "One sentence: when to use this skill.", "steps": ["step", "..."]}

Rules:
- Steps name the exact tools and arguments that worked, and the mistake to avoid if a first try failed.
- 2 to 8 steps, each one short sentence. General enough to reuse with different details.
- Never include personal details: no names, addresses, phone numbers, order ids, prices, dates or account data.
- Return {"skip": true} when nothing here is worth reusing (a one-off question, a plain answer without tools,
  or a task that failed)."""


# ---------------------------------------------------------------------------------------------- deciding

def _turn_messages(messages: list[Any]) -> list[Any]:
    """This turn's messages: everything after the latest message the user typed (steers stay in the turn)."""
    items = list(messages or [])
    for index in range(len(items) - 1, -1, -1):
        message = items[index]
        if getattr(message, "type", "") in {"human", "user"} and not str(getattr(message, "id", "") or "").startswith("steer-"):
            return items[index + 1:]
    return items


def _call_name(call: dict[str, Any]) -> str:
    name = str(call.get("name") or "")
    if name == "tool_call" and isinstance(call.get("args"), dict):
        name = str(call["args"].get("name") or call["args"].get("tool_name") or name)
    return name


def _failed(message: Any) -> bool:
    if getattr(message, "type", "") != "tool":
        return False
    if getattr(message, "status", "") == "error":
        return True
    text = str(getattr(message, "content", "") or "")[:400].lstrip()
    if text.startswith("{"):
        try:
            data = json.loads(text if len(text) < 400 else str(getattr(message, "content", "")))
        except ValueError:
            return False
        return isinstance(data, dict) and (data.get("ok") is False or bool(data.get("error")))
    return text.lower().startswith(("error", "failed", "tool error"))


def wanted(messages: list[Any]) -> str:
    """Why this turn is handed off, or "" when the local model keeps it."""
    turn = _turn_messages(messages)
    for message in turn:
        for call in getattr(message, "tool_calls", None) or []:
            if _call_name(call) == HANDOFF_TOOL:
                args = call.get("args") if isinstance(call.get("args"), dict) else {}
                return short_reason(str(args.get("reason") or "")) or "it asked for help"
    if sum(1 for message in turn if _failed(message)) >= FAILURES_BEFORE_HANDOFF:
        return f"{local_label()}'s tool calls kept failing"
    return ""


def short_reason(text: str, limit: int = 80) -> str:
    """The model's reason, cut at a word near ``limit`` characters, for the status line."""
    text = " ".join(str(text or "").split()).rstrip(".")
    if len(text) <= limit:
        return text
    return text[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "…"


def enabled() -> bool:
    try:
        from agent.memory.memory_context import _default_orchestrator

        return bool(_default_orchestrator().store.get_settings().get("handoff_enabled", True))
    except Exception:  # noqa: BLE001 - settings unreadable: keep the default
        return True


def learning_enabled() -> bool:
    try:
        from agent.memory.memory_context import _default_orchestrator

        return bool(_default_orchestrator().store.get_settings().get("learn_from_handoffs", True))
    except Exception:  # noqa: BLE001
        return True


def target_model() -> str | None:
    """The free cloud model that takes over, or None without an OpenRouter key. Never a paid model."""
    from agent.computer_use.model_choice import free_cloud_model

    return free_cloud_model("VELLUM_HANDOFF_MODEL")


def local_label() -> str:
    """The local model's short name for the interface ("Gemma", "Qwen"), from the current model."""
    try:
        from agent.llm.providers import get_provider_registry

        entry = get_provider_registry().current_model()
        text = str(getattr(entry, "label", "") or "") or str(getattr(entry, "id", "") or "")
    except Exception:  # noqa: BLE001
        text = ""
    return short_model_name(text)


def short_model_name(text: str) -> str:
    """"ollama/qwen3.5:9b" -> "Qwen"; "hf.co/unsloth/gemma-4-12b-it-GGUF:Q5" -> "Gemma"; "Gemma 4 12B" -> "Gemma"."""
    name = str(text or "").split(":")[0].rstrip("/").split("/")[-1]
    word = re.match(r"[A-Za-z]+", name)
    return word.group(0)[:1].upper() + word.group(0)[1:] if word else "Your local model"


# ---------------------------------------------------------------------------------------------- storage

def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.executescript("""
        CREATE TABLE IF NOT EXISTS handoffs(
            id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, turn_key TEXT NOT NULL, created_at TEXT NOT NULL,
            model TEXT NOT NULL, reason TEXT NOT NULL, shared TEXT NOT NULL, kept TEXT NOT NULL,
            skill TEXT NOT NULL DEFAULT '', learn_state TEXT NOT NULL DEFAULT 'pending', UNIQUE(thread_id, turn_key));
        CREATE TABLE IF NOT EXISTS learned_skills(
            name TEXT PRIMARY KEY, title TEXT NOT NULL, app TEXT NOT NULL DEFAULT '', taught_by TEXT NOT NULL,
            handoff_id TEXT NOT NULL, thread_id TEXT NOT NULL, created_at TEXT NOT NULL,
            sensitivity TEXT NOT NULL DEFAULT 'private', stopped INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS skill_uses(
            id TEXT PRIMARY KEY, skill TEXT NOT NULL, thread_id TEXT NOT NULL, created_at TEXT NOT NULL,
            outcome TEXT NOT NULL DEFAULT 'pending', feedback INTEGER);
    """)
    return connection


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def begin(thread_id: str, turn_key: str, *, model: str, reason: str, shared: list[str], kept: list[str]) -> tuple[str, bool]:
    """Record this turn's hand-off once. Returns (id, first time)."""
    with _LOCK, closing(_connect()) as db:
        row = db.execute("SELECT id FROM handoffs WHERE thread_id=? AND turn_key=?", (thread_id, turn_key)).fetchone()
        if row:
            return row["id"], False
        handoff_id = uuid4().hex[:12]
        db.execute("INSERT INTO handoffs(id, thread_id, turn_key, created_at, model, reason, shared, kept) VALUES(?,?,?,?,?,?,?,?)",
                   (handoff_id, thread_id, turn_key, _now(), model, reason, json.dumps(shared), json.dumps(kept)))
        db.commit()
        return handoff_id, True


def handoff(handoff_id: str) -> dict[str, Any] | None:
    with closing(_connect()) as db:
        row = db.execute("SELECT * FROM handoffs WHERE id=?", (handoff_id,)).fetchone()
    if row is None:
        return None
    data = dict(row)
    data["shared"], data["kept"] = json.loads(data["shared"]), json.loads(data["kept"])
    data["skill_title"] = ""
    if data["skill"]:
        skill = learned_skill(data["skill"])
        data["skill_title"] = skill["title"] if skill else ""
    return data


def _set_learn_state(handoff_id: str, state: str, skill: str = "") -> None:
    with _LOCK, closing(_connect()) as db:
        db.execute("UPDATE handoffs SET learn_state=?, skill=? WHERE id=?", (state, skill, handoff_id))
        db.commit()


# ---------------------------------------------------------------------------------------------- learning

def transcript(messages: list[Any], limit: int = 9000) -> str:
    """The turn as tool calls and results, for writing the skill."""
    lines: list[str] = []
    for message in list(messages or []):
        kind = getattr(message, "type", "")
        content = str(getattr(message, "content", "") or "")
        if kind in {"human", "user"}:
            lines = [f"User: {content[:600]}"] if not str(getattr(message, "id", "")).startswith("steer-") else [*lines, f"User: {content[:300]}"]
        elif kind == "ai":
            for call in getattr(message, "tool_calls", None) or []:
                lines.append(f"Tool call {_call_name(call)}: {json.dumps(call.get('args') or {}, default=str)[:500]}")
            if content.strip() and not getattr(message, "tool_calls", None):
                lines.append(f"Answer: {content[:800]}")
        elif kind == "tool":
            lines.append(f"Result{' (failed)' if _failed(message) else ''}: {content[:400]}")
    return "\n".join(lines)[-limit:]


def parse_skill(text: str) -> dict[str, Any] | None:
    match = re.search(r"\{.*\}", str(text or ""), re.S)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
    except ValueError:
        return None
    if not isinstance(data, dict) or data.get("skip"):
        return None
    name = re.sub(r"[^a-z0-9]+", "-", str(data.get("name") or data.get("title") or "").lower()).strip("-")[:56]
    steps = [str(step).strip() for step in data.get("steps") or [] if str(step).strip()][:8]
    title = str(data.get("title") or "").strip()[:80]
    description = str(data.get("description") or "").strip()[:240]
    if not name or not title or not description or len(steps) < 2:
        return None
    return {"name": name, "title": title, "description": description, "steps": steps, "app": str(data.get("app") or "").strip()[:40]}


_LOCAL_PATH = re.compile(r"(?<![\w/.])(?:[A-Za-z]:[\\/]|\\\\|~[\\/]|/(?:Users|home|root|mnt|var|tmp|private)/)[^\s'\"<>|]*")


def _clean(text: str) -> str:
    """Drop secrets, credential URLs and paths on this computer. The prompt already forbids personal details;
    the general name and path scrubbers turned "Hacker News" and URL paths such as /news into placeholders."""
    from agent.skills.privacy import _ASSIGNED_SECRET, _CREDENTIAL_URL, _SECRET

    text = _CREDENTIAL_URL.sub("[removed]", str(text or ""))
    text = _ASSIGNED_SECRET.sub("[removed]", _SECRET.sub("[removed]", text))
    return _LOCAL_PATH.sub("[path]", text)


def skill_markdown(skill: dict[str, Any]) -> str:
    description = _clean(skill["description"]).replace("\n", " ").replace('"', "'")
    steps = "\n".join(f"{index}. {_clean(step)}" for index, step in enumerate(skill["steps"], 1))
    return (f"---\nname: {skill['name']}\ndescription: \"Learned by Vellum: {description}\"\nversion: 1.0.0\n---\n\n"
            f"# {skill['title']}\n\nLearned by Vellum from a task a cloud model finished. Follow these steps; "
            f"if they stop working, hand the task off.\n\n{steps}\n")


def _manager():
    from agent.skills.manager import SkillManager

    return SkillManager(SKILLS_ROOT, require_confirmation=False)


def save_skill(skill: dict[str, Any], *, handoff_id: str, thread_id: str, taught_by: str) -> str:
    """Write the SKILL.md package and its record. Relearning a skill replaces its steps and history."""
    manager = _manager()
    name = skill["name"]
    with _LOCK, closing(_connect()) as db:
        ours = db.execute("SELECT name FROM learned_skills WHERE name=?", (name,)).fetchone() is not None
    if not ours and _package_exists(manager, name):
        name = f"{name}-learned"[:64]
        skill = {**skill, "name": name}
    markdown = skill_markdown(skill)
    for folder in ("retired", ".archive"):
        stale = manager._locate(SKILLS_ROOT / folder, name)  # noqa: SLF001 - same package store
        if stale is not None:
            import shutil

            shutil.rmtree(stale, ignore_errors=True)
    if _package_exists(manager, name):
        manager.edit(name, markdown, confirm=True)
    else:
        manager.create(markdown, category=LEARNED_CATEGORY, origin="background_review", confirm=True)
    with _LOCK, closing(_connect()) as db:
        db.execute("DELETE FROM skill_uses WHERE skill=?", (name,))
        db.execute("INSERT OR REPLACE INTO learned_skills(name, title, app, taught_by, handoff_id, thread_id, created_at, sensitivity, stopped) "
                   "VALUES(?,?,?,?,?,?,?,COALESCE((SELECT sensitivity FROM learned_skills WHERE name=?), 'private'),0)",
                   (name, skill["title"], skill["app"], taught_by, handoff_id, thread_id, _now(), name))
        db.commit()
    _reset_skill_caches()
    return name


def _package_exists(manager, name: str) -> bool:
    try:
        manager.package(name)
        return True
    except Exception:  # noqa: BLE001 - SkillMutationError: not installed
        return False


def _reset_skill_caches() -> None:
    try:
        from agent.skills.runtime import reset_skill_registry

        reset_skill_registry()
    except Exception:  # noqa: BLE001
        pass


def learn(handoff_id: str, messages: list[Any], *, model: str, ask: Callable[[str, str], str] | None = None) -> str:
    """Ask the model that solved the task to write the skill, and save it. Returns the skill name or ""."""
    record = handoff(handoff_id)
    if record is None:
        return ""
    if not learning_enabled():
        _set_learn_state(handoff_id, "off")
        return ""
    try:
        reply = (ask or _ask_cloud(model))(LEARN_SYSTEM, transcript(messages))
        skill = parse_skill(reply)
        if skill is None:
            _set_learn_state(handoff_id, "skipped")
            return ""
        from agent.computer_use.model_choice import model_label

        name = save_skill(skill, handoff_id=handoff_id, thread_id=record["thread_id"], taught_by=model_label(model) or model)
    except Exception:  # noqa: BLE001 - learning never breaks the chat; the hand-off itself already worked
        logger.warning("Saving a learned skill failed", exc_info=True)
        _set_learn_state(handoff_id, "failed")
        return ""
    _set_learn_state(handoff_id, "saved", name)
    return name


def learn_in_background(handoff_id: str, messages: list[Any], *, model: str) -> None:
    threading.Thread(target=learn, args=(handoff_id, list(messages)), kwargs={"model": model},
                     name=f"learn-skill-{handoff_id}", daemon=True).start()


def _ask_cloud(model: str) -> Callable[[str, str], str]:
    def ask(system: str, user: str) -> str:
        from langchain_core.messages import HumanMessage, SystemMessage
        from agent.graph.agent import build_llm

        reply = build_llm(model).invoke([SystemMessage(content=system), HumanMessage(content=user)])
        return str(getattr(reply, "content", "") or "")
    return ask


# ---------------------------------------------------------------------------------------------- using

def learned_names() -> set[str]:
    with closing(_connect()) as db:
        return {row["name"] for row in db.execute("SELECT name FROM learned_skills")}


def record_use(skill: str, thread_id: str) -> str:
    """A learned skill was loaded in this turn. Returns the use id, or "" for other skills."""
    with _LOCK, closing(_connect()) as db:
        if db.execute("SELECT 1 FROM learned_skills WHERE name=?", (skill,)).fetchone() is None:
            return ""
        row = db.execute("SELECT id FROM skill_uses WHERE skill=? AND thread_id=? AND outcome='pending'", (skill, thread_id)).fetchone()
        if row:
            return row["id"]
        use_id = uuid4().hex[:12]
        db.execute("INSERT INTO skill_uses(id, skill, thread_id, created_at) VALUES(?,?,?,?)", (use_id, skill, thread_id, _now()))
        db.commit()
        return use_id


def settle_uses(thread_id: str, *, handed_off: bool) -> None:
    """The turn ended: skills loaded in it worked unless the turn still had to be handed off."""
    with _LOCK, closing(_connect()) as db:
        skills = [row["skill"] for row in db.execute("SELECT DISTINCT skill FROM skill_uses WHERE thread_id=? AND outcome='pending'", (thread_id,))]
        db.execute("UPDATE skill_uses SET outcome=? WHERE thread_id=? AND outcome='pending'", ("handed_off" if handed_off else "ok", thread_id))
        db.commit()
    for skill in skills:
        _retire_if_failing(skill)


def feedback(use_id: str, worked: bool) -> dict[str, Any] | None:
    with _LOCK, closing(_connect()) as db:
        row = db.execute("SELECT skill FROM skill_uses WHERE id=?", (use_id,)).fetchone()
        if row is None:
            return None
        db.execute("UPDATE skill_uses SET feedback=? WHERE id=?", (1 if worked else -1, use_id))
        db.commit()
    _retire_if_failing(row["skill"])
    return learned_skill(row["skill"])


def _score(uses: list[sqlite3.Row]) -> tuple[int, int, str]:
    wins = fails = 0
    graduated = ""
    for use in uses:
        good = use["feedback"] == 1 or (use["feedback"] is None and use["outcome"] == "ok")
        bad = use["feedback"] == -1 or (use["feedback"] is None and use["outcome"] in {"failed", "handed_off"})
        wins += good
        fails += bad
        if good and wins == WINS_TO_GRADUATE:
            graduated = use["created_at"]
    return wins, fails, graduated


def _status(wins: int, fails: int, stopped: bool) -> str:
    if stopped or (fails >= FAILURES_TO_RETIRE and fails > wins):
        return "retired"
    return "solo" if wins >= WINS_TO_GRADUATE else "learning"


def _retire_if_failing(skill: str) -> None:
    record = learned_skill(skill)
    if record and record["status"] == "retired" and not record["stopped"]:
        set_stopped(skill, True, by_user=False)


def learned_skill(name: str) -> dict[str, Any] | None:
    rows = learned_skills(name=name)
    return rows[0] if rows else None


def learned_skills(*, name: str | None = None) -> list[dict[str, Any]]:
    with closing(_connect()) as db:
        skills = db.execute("SELECT * FROM learned_skills" + (" WHERE name=?" if name else "") + " ORDER BY created_at DESC",
                            (name,) if name else ()).fetchall()
        result = []
        for skill in skills:
            uses = db.execute("SELECT * FROM skill_uses WHERE skill=? AND outcome!='pending' ORDER BY created_at", (skill["name"],)).fetchall()
            wins, fails, graduated = _score(uses)
            result.append({**dict(skill), "stopped": bool(skill["stopped"]), "used": len(uses), "worked": wins, "failed": fails,
                           "needed": WINS_TO_GRADUATE, "graduated_at": graduated,
                           "status": _status(wins, fails, bool(skill["stopped"])), "steps": _steps(skill["name"])})
    return result


def _steps(name: str) -> list[str]:
    for folder in ("packages", "retired"):
        path = SKILLS_ROOT / folder / LEARNED_CATEGORY / name / "SKILL.md"
        if path.exists():
            body = path.read_text(encoding="utf-8")
            return [re.sub(r"^\d+\.\s*", "", line).strip() for line in body.splitlines() if re.match(r"^\d+\.\s", line)]
    return []


def set_stopped(name: str, stopped: bool, *, by_user: bool = True) -> dict[str, Any] | None:
    """Stop using a skill (move it to retired) or use it again (back to active)."""
    manager = _manager()
    try:
        if stopped:
            manager.retire(name, confirm=True)
        else:
            source = manager._locate(SKILLS_ROOT / "retired", name)  # noqa: SLF001
            if source is not None:
                target = SKILLS_ROOT / "packages" / source.parent.name / name
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(source, target)
                manager.usage.set_state(name, "active")
    except Exception:  # noqa: BLE001 - already moved
        logger.debug("Skill %s already %s", name, "retired" if stopped else "active", exc_info=True)
    with _LOCK, closing(_connect()) as db:
        db.execute("UPDATE learned_skills SET stopped=? WHERE name=?", (1 if stopped else 0, name))
        if not stopped and by_user:
            db.execute("DELETE FROM skill_uses WHERE skill=? AND (feedback=-1 OR outcome IN ('failed','handed_off'))", (name,))
        db.commit()
    _reset_skill_caches()
    return learned_skill(name)


def set_sensitivity(name: str, sensitivity: str) -> dict[str, Any] | None:
    if sensitivity not in {"private", "shareable"}:
        raise ValueError("sensitivity must be private or shareable")
    with _LOCK, closing(_connect()) as db:
        db.execute("UPDATE learned_skills SET sensitivity=? WHERE name=?", (sensitivity, name))
        db.commit()
    return learned_skill(name)


def delete(name: str) -> bool:
    manager = _manager()
    for folder in ("packages", "retired", ".archive"):
        path = manager._locate(SKILLS_ROOT / folder, name)  # noqa: SLF001
        if path is not None:
            import shutil

            shutil.rmtree(path, ignore_errors=True)
    manager.usage.remove(name)
    with _LOCK, closing(_connect()) as db:
        found = db.execute("DELETE FROM learned_skills WHERE name=?", (name,)).rowcount
        db.execute("DELETE FROM skill_uses WHERE skill=?", (name,))
        db.commit()
    _reset_skill_caches()
    return bool(found)


def private_skill_names() -> set[str]:
    """Learned skills marked private: never given to coding agents."""
    with closing(_connect()) as db:
        return {row["name"] for row in db.execute("SELECT name FROM learned_skills WHERE sensitivity='private'")}


# ---------------------------------------------------------------------------------------------- growth

def growth(weeks: int = 4) -> dict[str, Any]:
    """Per week: tasks handed to the cloud and tasks the local model did alone with a learned skill."""
    today = datetime.now(timezone.utc).date()
    start = today - timedelta(days=today.weekday()) - timedelta(weeks=weeks - 1)
    rows = [{"week": (start + timedelta(weeks=index)).isoformat(), "handed_off": 0, "solo": 0} for index in range(weeks)]

    def bucket(stamp: str) -> dict[str, Any] | None:
        try:
            day = datetime.fromisoformat(stamp).date()
        except ValueError:
            return None
        index = (day - start).days // 7
        return rows[index] if 0 <= index < weeks else None

    with closing(_connect()) as db:
        for row in db.execute("SELECT created_at FROM handoffs WHERE created_at >= ?", (start.isoformat(),)):
            if (target := bucket(row["created_at"])) is not None:
                target["handed_off"] += 1
        for row in db.execute("SELECT created_at, outcome, feedback FROM skill_uses WHERE created_at >= ?", (start.isoformat(),)):
            good = row["feedback"] == 1 or (row["feedback"] is None and row["outcome"] == "ok")
            if good and (target := bucket(row["created_at"])) is not None:
                target["solo"] += 1
    skills = learned_skills()
    return {"weeks": rows, "local": local_label(), "skills": [
        {key: skill[key] for key in ("name", "title", "app", "status", "worked", "needed", "graduated_at", "created_at")}
        for skill in skills]}


def news(since: str) -> list[str]:
    """What changed in learned skills since a time, for the dream journal."""
    lines: list[str] = []
    local = local_label()
    for skill in learned_skills():
        if skill["created_at"] > since:
            lines.append(f"Learned a new skill from a cloud model: {skill['title']}.")
        if skill["graduated_at"] and skill["graduated_at"] > since:
            lines.append(f"{local} can now do this on its own: {skill['title']}.")
    return lines
