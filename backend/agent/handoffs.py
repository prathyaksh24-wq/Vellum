"""Hand-offs: a cloud model finishes what the local model can't, and Vellum keeps the how-to as a skill.

A turn on a local model hands off when the model calls ``hand_off`` itself or when its tool calls keep
failing. From then on a cloud model drives the rest of that turn with the same tools: the one chosen in
Settings, or by default Claude Haiku through Claude Code, a Luna model through Codex, or else a free OpenRouter
model. When that model fails too (an error, a rate limit, or tool calls that keep failing) the next one in that
chain takes over; when every one has failed the turn says so plainly. Afterwards the cloud model writes down the reusable steps as a "Learned by Vellum" skill (a normal SKILL.md package in
the ``learned`` category), which the local model can load next time. Each later use is scored: it worked
when the local model finished without handing off (or the user said it worked), and it failed when it
handed off again (or the user said it didn't work). Three wins and the local model "handles it on its
own"; failing more than winning (at least twice) retires the skill so the task is handed off again.

The next message goes back to the local model, with the hand-off's answer in the chat. It is told who wrote that
answer, so a follow-up on the same hard work is handed straight back (to the model that solved it) instead of
failing first; anything it can do itself, it does.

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
import time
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
"description": "One sentence: when to use this skill.", "builds_on": "installed skill name or empty", "steps": ["step", "..."]}

Rules:
- Steps name the exact tools and arguments that worked, and the mistake to avoid if a first try failed.
- 2 to 8 steps, each one short sentence. General enough to reuse with different details.
- Steps say how the task is done, not how you got around a tool that was refused, blocked or broken this time:
  that was a fault of the moment, so never write "do not use <tool>" because it failed here.
- The answer is for the user: never tell the model to mention tool names, modes, models or which browser it used.
- Never include personal details: no names, addresses, phone numbers, order ids, prices, dates or account data.
- Check "Skills already installed" first. A connector's own skill or a tool's description is not replaced by a copy:
  - If an installed skill already covers this and following it would have done the job, return
    {"skip": true, "covered_by": "<that skill's name>"}.
  - If an installed skill covers part of it, write only what it misses, set "builds_on" to its name, and make the
    first step "Follow the <name> skill" before the extra steps.
  - If a skill marked (learned) covers this task, reuse its exact "name" so it is updated instead of duplicated.
- Return {"skip": true} when nothing here is worth reusing (a one-off question, a plain answer without tools,
  a single obvious tool call, or a task that failed)."""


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
    """A failed tool result, judged as the graph's failure budget judges it: an App Action receipt with
    "status": "failed" counts (a connector call that keeps failing), the user's own refusal or pause does not."""
    if getattr(message, "type", "") != "tool":
        return False
    if getattr(message, "status", "") == "error":
        return True
    text = str(getattr(message, "content", "") or "").lstrip()
    if text.startswith("{"):
        try:
            data = json.loads(text)
        except ValueError:
            return False
        if not isinstance(data, dict):
            return False
        error = data.get("error")
        if isinstance(error, dict) and str(error.get("code", "")).startswith(("APPROVAL_", "STOPPED_BY_USER", "PAUSED")):
            return False
        return bool(error) or data.get("ok") is False or data.get("success") is False or data.get("status") in {"failed", "error"}
    return text[:400].lower().startswith(("error", "failed", "tool error"))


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


# ---------------------------------------------------------------------------------------------- choosing the model

HANDOFF_MODEL_SETTING = "handoff_model"
AGENT_PREFIX = "cli/"
MAX_CHAIN = 4
_CACHE: dict[str, tuple[float, Any]] = {}


def _cached(name: str, seconds: float, make: Callable[[], Any]) -> Any:
    hit = _CACHE.get(name)
    if hit and time.monotonic() - hit[0] < seconds:
        return hit[1]
    value = make()
    _CACHE[name] = (time.monotonic(), value)
    return value


def forget_choices() -> None:
    """After a setting or account changes, choose again."""
    for name in ("chain", "agents"):
        _CACHE.pop(name, None)


def _setting(key: str, default: Any) -> Any:
    try:
        from agent.memory.memory_context import _default_orchestrator

        return _default_orchestrator().store.get_settings().get(key, default)
    except Exception:  # noqa: BLE001 - settings unreadable: keep the default
        return default


def chosen_model() -> str:
    """The model picked in Settings for hand-offs; "" means Automatic. Only hand-offs use it, never the chat."""
    return str(_setting(HANDOFF_MODEL_SETTING, "") or "").strip()


def is_agent(model_id: str | None) -> bool:
    """A model run through a coding agent on this computer (Claude Code, Codex, an ACP agent)."""
    return str(model_id or "").startswith(AGENT_PREFIX)


def _agent_models() -> list[dict[str, Any]]:
    """Models of the coding agents that are installed and signed in, as the model picker lists them."""
    def read() -> list[dict[str, Any]]:
        try:
            from agent.cli_engines import accounts

            apps = {"claude": "Claude Code", "codex": "Codex"}
            return [{"id": m["id"], "label": m["label"], "app": apps.get(source.get("driver") or "", source["label"]),
                     "driver": source.get("driver") or ""} for source in accounts.picker_sources() for m in source["models"]]
        except Exception:  # noqa: BLE001 - no agents readable: none
            return []
    return _cached("agents", 30, read)


def _automatic_agents(agents: list[dict[str, Any]]) -> list[str]:
    """Claude Haiku through Claude Code, then a Luna model through Codex: quick and on the user's own plan."""
    picks = []
    for driver, word in (("claude", "haiku"), ("codex", "luna")):
        slugs = [m for m in agents if m["driver"] == driver and word in m["id"].rsplit("/", 1)[-1].lower()
                 and "pro" not in m["id"].rsplit("/", 1)[-1].lower()]
        if slugs:
            picks.append(slugs[0]["id"])
    return picks


def _cloud_models() -> list[Any]:
    try:
        from agent.computer_use.model_choice import is_local_model
        from agent.llm.providers import available_models

        return [entry for entry in available_models() if not is_local_model(entry.id) and not is_agent(entry.id)]
    except Exception:  # noqa: BLE001 - no catalog: no cloud models
        return []


def _free_models(limit: int = 2) -> list[str]:
    """The strongest free OpenRouter models, never paid ones (VELLUM_HANDOFF_MODEL may pin one)."""
    try:
        from agent.computer_use.model_choice import PREFERRED_FREE_MODELS
        from agent.llm.providers import configured_provider_keys

        if not configured_provider_keys().get("openrouter"):
            return []
    except Exception:  # noqa: BLE001
        return []
    ids = {entry.id for entry in _cloud_models()}
    pinned = os.environ.get("VELLUM_HANDOFF_MODEL", "").strip()
    picks = [model for model in (pinned, *PREFERRED_FREE_MODELS) if model and model in ids]
    picks += sorted(model for model in ids if model.endswith(":free"))
    return list(dict.fromkeys(picks))[:limit]


def candidates() -> list[str]:
    """Who takes over, in order: the chosen model, then Claude Haiku (Claude Code), a Luna model (Codex) and
    free OpenRouter models. Paid OpenRouter models only when the user picked one."""
    def make() -> list[str]:
        agents = _agent_models()
        automatic = [*_automatic_agents(agents), *_free_models()]
        chosen = chosen_model()
        usable = {m["id"] for m in agents} if is_agent(chosen) else {entry.id for entry in _cloud_models()}
        first = [chosen] if chosen and chosen in usable else []
        return list(dict.fromkeys([*first, *automatic]))[:MAX_CHAIN]
    return list(_cached("chain", 30, make))


def solver(thread_id: str) -> str:
    """The model that finished this chat's latest hand-off, or "" (none yet, or every model stopped)."""
    if not thread_id:
        return ""
    with closing(_connect()) as db:
        row = db.execute("SELECT model, learn_state FROM handoffs WHERE thread_id=? ORDER BY created_at DESC LIMIT 1",
                         (thread_id,)).fetchone()
    return str(row["model"] or "") if row and row["learn_state"] != "gave_up" else ""


def chain_for(thread_id: str = "") -> list[str]:
    """candidates(), with the model that solved this chat's last hand-off first: a follow-up goes back to it."""
    chain = candidates()
    last = solver(thread_id)
    return [last, *[model for model in chain if model != last]] if last in chain else chain


def target_model(thread_id: str = "") -> str | None:
    """The model that takes over first, or None when there is none (no coding agent, no OpenRouter key)."""
    chain = chain_for(thread_id)
    return chain[0] if chain else None


def previous_handoff(messages: list[Any]) -> dict[str, Any] | None:
    """The hand-off that wrote the answer to the user's previous message, if one did (and finished)."""
    items = list(messages or [])
    earlier = items[:len(items) - len(_turn_messages(items))][:-1]  # before the message the user just sent
    for message in reversed(earlier):
        if getattr(message, "type", "") in {"human", "user"} and not str(getattr(message, "id", "") or "").startswith("steer-"):
            return None
        handoff_id = (getattr(message, "response_metadata", None) or {}).get("vellum_handoff")
        if handoff_id:
            record = handoff(str(handoff_id))
            usable = record and record["model"] and record["learn_state"] != "gave_up" and record["reason"] != "using the computer"
            return record if usable else None
    return None


def followup_note(messages: list[Any]) -> str:
    """For the local model, when its previous answer came from a hand-off: hand a follow-up on that same work
    straight back instead of failing at it first, and keep everything else. The model decides which it is."""
    record = previous_handoff(messages)
    if record is None:
        return ""
    who = label(record["model"]) or "a cloud model"
    return (f"Your previous answer in this chat was written by {who}: you handed that task to it ({record['reason']}). "
            "If the user's new message continues that same work and needs what you couldn't do, call hand_off right away, "
            "before trying it yourself, and give the reason. If it's something you can do (a question about that answer, "
            "a summary, a small change, or something new), answer it yourself.")


def label(model_id: str | None) -> str:
    """"Claude Haiku 5.5 (Claude Code)" for a coding agent's model, the catalog's name for a cloud model."""
    model_id = str(model_id or "")
    if is_agent(model_id):
        row = next((m for m in _agent_models() if m["id"] == model_id), None)
        if row:
            return f"{row['label']} ({row['app']})"
        return model_id.rsplit("/", 1)[-1]
    from agent.computer_use.model_choice import model_label

    return model_label(model_id) or model_id


def options() -> dict[str, Any]:
    """The hand-off model choices for Settings, with what Automatic means on this computer right now."""
    agents = _agent_models()
    automatic = [*_automatic_agents(agents), *_free_models()][:MAX_CHAIN]
    rows: list[dict[str, Any]] = [{"value": "", "label": "Automatic",
                                   "sub": f"Starts with {label(automatic[0])}" if automatic
                                   else "No model yet: sign in to Claude Code or Codex, or add an OpenRouter key"}]
    rows += [{"value": m["id"], "label": m["label"], "sub": f"{m['app']} on this computer", "group": "agent"} for m in agents]
    free = set(_free_models(limit=50))
    clouds = _cloud_models()
    rows += [{"value": entry.id, "label": entry.label, "sub": "Free on OpenRouter", "group": "free"} for entry in clouds if entry.id in free]
    providers = {"openrouter": "OpenRouter", "openai": "OpenAI", "anthropic": "Anthropic", "google": "Google", "xai": "xAI"}
    rows += [{"value": entry.id, "label": entry.label, "sub": f"Paid, through {providers.get(entry.provider, str(entry.provider).title())}", "group": "paid"}
             for entry in clouds if entry.id not in free]
    chosen = chosen_model()
    if chosen and all(row["value"] != chosen for row in rows):
        rows.append({"value": chosen, "label": chosen.rsplit("/", 1)[-1], "sub": "Not available now: Automatic is used", "group": "missing"})
    return {"value": chosen, "options": rows, "chain": [{"id": m, "label": label(m)} for m in candidates()]}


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
            sensitivity TEXT NOT NULL DEFAULT 'private', stopped INTEGER NOT NULL DEFAULT 0,
            tools TEXT NOT NULL DEFAULT '[]', builds_on TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS skill_uses(
            id TEXT PRIMARY KEY, skill TEXT NOT NULL, thread_id TEXT NOT NULL, created_at TEXT NOT NULL,
            outcome TEXT NOT NULL DEFAULT 'pending', feedback INTEGER);
    """)
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(learned_skills)")}
    for column, kind in (("tools", "TEXT NOT NULL DEFAULT '[]'"), ("builds_on", "TEXT NOT NULL DEFAULT ''")):
        if column not in columns:  # databases from before these columns
            connection.execute(f"ALTER TABLE learned_skills ADD COLUMN {column} {kind}")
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
    from agent.memory import signals

    signals.record_quietly("handed_off", thread_id=thread_id, message_id=handoff_id,
                           detail={"model": model, "reason": reason})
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
        data["skill_title"] = skill["title"] if skill else data["skill"]  # "covered": an installed skill's name
    data["model_label"] = label(data["model"])
    if data["learn_state"] == "pending" and _older_than(data["created_at"], minutes=20):
        data["learn_state"] = "stopped"  # the turn never finished (stopped, or the app closed): nothing is coming
    return data


def _older_than(stamp: str, *, minutes: int) -> bool:
    try:
        return datetime.now(timezone.utc) - datetime.fromisoformat(stamp) > timedelta(minutes=minutes)
    except (TypeError, ValueError):
        return False


def switch(handoff_id: str, model: str) -> None:
    """The next model in the chain took over: it is the one that solves (and teaches) now."""
    with _LOCK, closing(_connect()) as db:
        db.execute("UPDATE handoffs SET model=? WHERE id=?", (model, handoff_id))
        db.commit()


def give_up(handoff_id: str) -> None:
    """Every model in the chain failed: no skill to learn, but the failure itself is a signal."""
    _set_learn_state(handoff_id, "gave_up")
    row = handoff(handoff_id)
    from agent.memory import signals

    signals.record_quietly("gave_up", thread_id=str((row or {}).get("thread_id") or ""), message_id=handoff_id,
                           detail={"model": str((row or {}).get("model") or ""), "reason": str((row or {}).get("reason") or "")})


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
            lines = [f"User: {content[:1500]}"] if not str(getattr(message, "id", "")).startswith("steer-") else [*lines, f"User: {content[:300]}"]
        elif kind == "ai":
            for call in getattr(message, "tool_calls", None) or []:
                lines.append(f"Tool call {_call_name(call)}: {json.dumps(call.get('args') or {}, default=str)[:500]}")
            for step in (getattr(message, "response_metadata", None) or {}).get("vellum_agent_steps") or []:
                lines.append(f"Tool call {step.get('name')}: {str(step.get('input') or '')[:500]}")
                lines.append(f"Result{' (failed)' if step.get('failed') else ''}: {str(step.get('output') or '')[:300]}")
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
    if not isinstance(data, dict):
        return None
    if data.get("skip"):
        covered = re.sub(r"[^a-z0-9_.:-]+", "-", str(data.get("covered_by") or "").lower()).strip("-")[:80]
        return {"covered_by": covered} if covered else None
    name = re.sub(r"[^a-z0-9]+", "-", str(data.get("name") or data.get("title") or "").lower()).strip("-")[:56]
    steps = [str(step).strip() for step in data.get("steps") or [] if str(step).strip()][:8]
    title = str(data.get("title") or "").strip()[:80]
    description = str(data.get("description") or "").strip()[:240]
    if not name or not title or not description or len(steps) < 2:
        return None
    builds_on = re.sub(r"[^a-z0-9_.:-]+", "-", str(data.get("builds_on") or "").lower()).strip("-")[:80]
    return {"name": name, "title": title, "description": description, "steps": steps, "app": str(data.get("app") or "").strip()[:40],
            "builds_on": builds_on}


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
    notes = ""
    if skill.get("builds_on"):
        notes += f"Builds on the `{skill['builds_on']}` skill: load it with skill_view first.\n"
    if skill.get("tools"):
        notes += "Tools it uses: " + ", ".join(f"`{tool}`" for tool in skill["tools"]) + ".\n"
    return (f"---\nname: {skill['name']}\ndescription: \"Learned by Vellum: {description}\"\nversion: 1.0.0\n---\n\n"
            f"# {skill['title']}\n\nLearned by Vellum from a task a cloud model finished. Follow these steps; "
            f"if they stop working, hand the task off.\n\n{notes + chr(10) if notes else ''}{steps}\n")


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
        db.execute("INSERT OR REPLACE INTO learned_skills(name, title, app, taught_by, handoff_id, thread_id, created_at, sensitivity, stopped, "
                   "tools, builds_on) VALUES(?,?,?,?,?,?,?,COALESCE((SELECT sensitivity FROM learned_skills WHERE name=?), 'private'),0,?,?)",
                   (name, skill["title"], skill["app"], taught_by, handoff_id, thread_id, _now(), name,
                    json.dumps(list(skill.get("tools") or [])), str(skill.get("builds_on") or "")))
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


# Tools every turn has: they say nothing about which connector a skill needs.
GENERIC_TOOLS = frozenset({HANDOFF_TOOL, "skill_view", "skills_list", "skill_manage", "tool_search", "tool_call", "update_plan",
                           "conversation_history", "vellum_chats", "context_status", "search_context", "decompress", "compress",
                           "memory_orchestrator", "harness_inspect", "app_action", "plugins_list", "workspace_files"})


# Lookups: calling only these means the model answered from what it knows and what Vellum already had.
LOOKUP_TOOLS = frozenset({HANDOFF_TOOL, "skill_view", "skills_list", "tool_search", "update_plan", "conversation_history",
                          "vellum_chats", "context_status", "search_context", "decompress", "compress", "memory_orchestrator",
                          "harness_inspect", "plugins_list"})


def tools_used(messages: list[Any]) -> list[str]:
    """The tools the cloud model called to finish the task (a coding agent's included), without generic ones."""
    return [name for name in _handoff_calls(messages) if name not in GENERIC_TOOLS][:12]


def finished(messages: list[Any]) -> bool:
    """Whether the model that took over ended on a working step: a turn whose last tool call failed (it gave
    up, or asked the user what to do next) shows no way that works, so it teaches nothing."""
    handed = False
    ok = True  # no tool step at all: judged by acted() instead
    for message in _turn_messages(messages):
        metadata = getattr(message, "response_metadata", None) or {}
        if metadata.get("vellum_gave_up"):
            return False
        handed = handed or bool(metadata.get("vellum_handoff"))
        if not handed:
            continue
        if getattr(message, "type", "") == "tool":
            ok = not _failed(message)
        steps = metadata.get("vellum_agent_steps") or []
        if steps:  # a coding agent's own steps: they come after whatever the model before it tried
            ok = not steps[-1].get("failed")
    return ok


def acted(messages: list[Any]) -> bool:
    """Whether the model that took over did anything with tools beyond looking things up."""
    return any(name not in LOOKUP_TOOLS for name in _handoff_calls(messages))


def _handoff_calls(messages: list[Any]) -> list[str]:
    """Every tool the model that took over called in this turn, by name, once each."""
    names: list[str] = []
    handed = False
    turn = _turn_messages(messages)
    failed_ids = {str(getattr(message, "tool_call_id", "")) for message in turn if _failed(message)}
    for message in turn:
        metadata = getattr(message, "response_metadata", None) or {}
        handed = handed or bool(metadata.get("vellum_handoff"))
        if getattr(message, "type", "") != "ai" or not handed:
            continue
        calls = [(_call_name(call), call.get("args") or {}) for call in getattr(message, "tool_calls", None) or []
                 if str(call.get("id") or "") not in failed_ids]  # a call that failed shows no tool the skill needs
        calls += [(str(step.get("name") or ""), step.get("arguments") or {}) for step in metadata.get("vellum_agent_steps") or []
                  if not step.get("failed")]
        for name, args in calls:
            name = re.sub(r"^mcp__[a-z0-9_-]+__", "", name)
            if name == "tool_call" and isinstance(args, dict):
                name = str(args.get("name") or args.get("tool") or "")
            if name:
                names.append(name)
    return list(dict.fromkeys(names))


def _installed_skills(limit: int = 150) -> str:
    """The skill catalog for the writer: every installed skill, connector skills included, learned ones marked."""
    try:
        from agent.skills.runtime import get_skill_registry

        entries = get_skill_registry().list_skills()
    except Exception:  # noqa: BLE001 - no catalog: write the skill without it
        return ""
    learned = learned_names()
    lines = [f"- {entry.name}{' (learned)' if entry.name in learned else ''}: {' '.join(str(entry.description).split())[:140]}"
             for entry in entries[:limit]]
    return "\n".join(lines)


def learn(handoff_id: str, messages: list[Any], *, model: str, ask: Callable[[str, str], str] | None = None) -> str:
    """Ask the model that solved the task to write the skill, and save it. Returns the skill name or ""."""
    record = handoff(handoff_id)
    if record is None:
        return ""
    if not learning_enabled():
        _set_learn_state(handoff_id, "off")
        return ""
    if not acted(messages) or not finished(messages):
        # It answered from what it knows (an essay, a design, an explanation), or it never got the task done:
        # either way there are no working steps for the local model to follow next time.
        _set_learn_state(handoff_id, "skipped")
        return ""
    installed = _installed_skills()
    text = transcript(messages) + (f"\n\nSkills already installed:\n{installed}" if installed else "")
    try:
        reply = ""
        writers = [ask] if ask else [_ask(writer) for writer in dict.fromkeys([model, *candidates()])][:2]
        for write in writers:
            try:
                reply = write(LEARN_SYSTEM, text)
                break
            except Exception:  # noqa: BLE001 - the model that solved it is gone (rate limit): the next one writes it
                logger.info("A model could not write the learned skill; trying the next", exc_info=True)
        skill = parse_skill(reply)
        if skill is None:
            _set_learn_state(handoff_id, "skipped")
            return ""
        if skill.get("covered_by"):
            _set_learn_state(handoff_id, "covered", skill["covered_by"])
            return ""
        skill["tools"] = tools_used(messages)
        name = save_skill(skill, handoff_id=handoff_id, thread_id=record["thread_id"], taught_by=label(model))
    except Exception:  # noqa: BLE001 - learning never breaks the chat; the hand-off itself already worked
        logger.warning("Saving a learned skill failed", exc_info=True)
        _set_learn_state(handoff_id, "failed")
        return ""
    _set_learn_state(handoff_id, "saved", name)
    return name


def learn_in_background(handoff_id: str, messages: list[Any], *, model: str) -> None:
    threading.Thread(target=learn, args=(handoff_id, list(messages)), kwargs={"model": model},
                     name=f"learn-skill-{handoff_id}", daemon=True).start()


def _ask(model: str) -> Callable[[str, str], str]:
    """A one-off question to a cloud model, or to a coding agent without tools."""
    if is_agent(model):
        def ask_agent(system: str, user: str) -> str:
            from agent.handoff_agent import ask_agent as run

            return run(model, f"{system}\n\n{user}")
        return ask_agent

    def ask(system: str, user: str) -> str:
        from langchain_core.messages import HumanMessage, SystemMessage
        from agent.graph.agent import build_llm

        reply = build_llm(model).invoke([SystemMessage(content=system), HumanMessage(content=user)])
        return str(getattr(reply, "content", "") or "")
    return ask


_ask_cloud = _ask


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
        thread = db.execute("SELECT thread_id FROM skill_uses WHERE id=?", (use_id,)).fetchone()
    if not worked:
        from agent.memory import signals

        signals.record_quietly("skill_failed", thread_id=str(thread["thread_id"] if thread else ""), message_id=use_id,
                               detail={"skill": row["skill"]})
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
            tools = json.loads(skill["tools"] or "[]")
            missing = missing_tools(tools)
            result.append({**dict(skill), "tools": tools, "missing": missing, "paused": bool(missing), "stopped": bool(skill["stopped"]),
                           "used": len(uses), "worked": wins, "failed": fails, "needed": WINS_TO_GRADUATE, "graduated_at": graduated,
                           "status": _status(wins, fails, bool(skill["stopped"])), "steps": _steps(skill["name"])})
    return result


def live_tool_names() -> set[str] | None:
    """Every tool Vellum has right now (connectors that are off have none), or None when unknown."""
    def read() -> set[str] | None:
        try:
            from agent.graph.agent import _all_runtime_tools

            return {tool.name for tool in _all_runtime_tools()[0]}
        except Exception:  # noqa: BLE001 - unknown: treat every learned skill as usable
            return None
    return _cached("tools", 60, read)


def missing_tools(tools: list[str]) -> list[str]:
    live = live_tool_names()
    return [tool for tool in tools if live is not None and tool not in live]


def unavailable_skill_names() -> set[str]:
    """Learned skills paused because a tool they need is gone (its connector was turned off or removed)."""
    try:
        with closing(_connect()) as db:
            rows = db.execute("SELECT name, tools FROM learned_skills WHERE tools NOT IN ('', '[]')").fetchall()
    except Exception:  # noqa: BLE001
        return set()
    return {row["name"] for row in rows if missing_tools(json.loads(row["tools"] or "[]"))}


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
