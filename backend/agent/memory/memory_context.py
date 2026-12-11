"""Hermes-style memory context assembled into the system prompt each turn.

Two pieces, mirroring how Hermes makes an agent "know the user" and grow:

1. SOUL.md  — the personality / identity file (docs/SOUL.md), injected once
   (cached) so tone and self-model are stable.
2. User model — Honcho's dialectic synthesis of who the user is. The dialectic
   is an LLM call on Honcho's side, so we run it on a *cadence* in the
   background (`refresh_user_model`, called after a turn is stored) and cache
   the result per thread. The prompt path only reads the cache — no network
   call in the hot path, so prefix-cache stability and latency are preserved.

Over days this user model deepens (Honcho accumulates observations), so the
injected block gets richer and the agent responds with growing understanding.
Explicit "what did we discuss" recall uses the `conversation_history` tool.
"""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

# ── Runtime instruction files (docs/main.md, SOUL.md, PERSONALITY.md) ──
# main.md is the main agent's runtime contract; SOUL.md and PERSONALITY.md
# supply identity and expression defaults beneath it.
INSTRUCTION_FILES = ("main.md", "SOUL.md", "PERSONALITY.md")
_DOC_CACHE: dict[str, str] = {}
_SOUL_LOCK = threading.Lock()
_MAX_SOUL_CHARS = 16_000  # ~4k tokens per file; head-heavy truncation like Hermes

# ── user model (Honcho dialectic), cached per thread ──────────────────
_USER_MODEL: dict[str, str] = {}
_TURN_COUNT: dict[str, int] = {}
_MODEL_LOCK = threading.Lock()
_DIALECTIC_CADENCE = 2  # refresh every N stored turns (Hermes default)
_REFRESH_TIMERS: dict[str, threading.Timer] = {}
_REFRESH_IDLE_SECONDS = 300.0
_ORCHESTRATOR: Any | None = None
_MEMORY_FILES_DIR = Path("data/memory")
_MAX_MEMORY_FILE_CHARS = 3600

_DIALECTIC_QUERY = (
    "In 4-8 short bullet points, summarise what you currently know about this user "
    "that would help respond to them better right now: who they are, their preferences, "
    "communication style, recurring goals or projects, and any standing context. "
    "Use explicit user evidence. Exclude temporary demonstrations, one-off task or formatting requests, "
    "assistant assertions and questions about a topic as enduring identity facts. "
    "Describe recurring chat topics as topics, with uncertainty. "
    "Only include things you are reasonably confident about. If you know little yet, "
    "say so in one line."
)


def load_instruction_doc(name: str) -> str:
    """Read one docs/ instruction file once (cached); "" when it is absent."""
    if name in _DOC_CACHE:
        return _DOC_CACHE[name]
    with _SOUL_LOCK:
        if name not in _DOC_CACHE:
            text = ""
            try:
                from agent.config import REPO_ROOT, SOURCE_ROOT

                path = REPO_ROOT / "docs" / name
                if not path.exists():
                    path = SOURCE_ROOT / "docs" / name
                if path.exists():
                    text = path.read_text(encoding="utf-8", errors="ignore")
            except Exception as exc:  # pragma: no cover - filesystem edge
                logger.warning("[MEMORY] %s load failed: %s", name, exc)
            if len(text) > _MAX_SOUL_CHARS:
                head = int(_MAX_SOUL_CHARS * 0.7)
                tail = int(_MAX_SOUL_CHARS * 0.2)
                text = f"{text[:head]}\n\n…\n\n{text[-tail:]}"
            _DOC_CACHE[name] = text.strip()
    return _DOC_CACHE[name]


def load_soul() -> str:
    """Read docs/SOUL.md once (cached), head-heavy truncation if oversized."""
    return load_instruction_doc("SOUL.md")


def get_user_model(thread_id: str) -> str:
    with _MODEL_LOCK:
        return _USER_MODEL.get(thread_id, "")


def set_user_model(thread_id: str, text: str) -> None:
    with _MODEL_LOCK:
        _USER_MODEL[thread_id] = (text or "").strip()


def _default_orchestrator():
    if _ORCHESTRATOR is not None:
        return _ORCHESTRATOR
    from agent.memory.runtime import get_memory_orchestrator

    return get_memory_orchestrator()


def refresh_user_model(thread_id: str, honcho) -> None:
    """Coalesce dialectic refreshes after a pause in stored turns.

    Safe to call after every stored turn. Only the latest pending refresh runs
    after an idle interval, so new chats do not flood the shared local model.
    Honcho errors are swallowed by the client and here, so this never blocks a
    turn from completing.
    """
    with _MODEL_LOCK:
        count = _TURN_COUNT.get(thread_id, 0) + 1
        _TURN_COUNT[thread_id] = count
    with _MODEL_LOCK:
        previous = _REFRESH_TIMERS.pop("latest", None)
        if previous is not None:
            previous.cancel()
        timer = threading.Timer(_REFRESH_IDLE_SECONDS, _refresh_user_model_now, args=(thread_id, honcho))
        timer.daemon = True
        _REFRESH_TIMERS["latest"] = timer
        timer.start()


def _refresh_user_model_now(thread_id: str, honcho) -> None:
    try:
        synthesis = honcho.chat(session_id=thread_id, query=_DIALECTIC_QUERY)
        if synthesis and synthesis.strip():
            set_user_model(thread_id, synthesis.strip())
    except Exception as exc:  # pragma: no cover - network edge
        logger.warning("[MEMORY] user-model refresh failed: %s", exc)


# Who reads the block. A local brain reads everything; a cloud brain the user picked reads everything unless
# Memory settings turn that off; a cloud coding agent (Claude Code, Codex, ACP) only ever reads shareable
# memories and the chat's project.
AUDIENCES = ("local", "cloud", "agent")


def shareable_only_for(audience: str, settings: dict) -> bool:
    if audience == "agent":
        return True
    if audience == "cloud":
        return not settings.get("cloud_brain_private", True)
    return False


def build_memory_block(thread_id: str, *, query: str = "", active_project: str | None = None, cloud_safe: bool = True,
                       include_soul: bool = True, include_external: bool = True, audience: str = "local") -> str:
    """System-prompt block: SOUL personality + the evolving user model.

    Returns "" when nothing is available (e.g. day one, no SOUL.md), so the
    base prompt is unchanged for new users. The chat's project (its folder's repository) is read with
    personal memory; other projects' memories are not.
    """
    parts: list[str] = []
    soul = load_soul() if include_soul else ''
    if soul:
        parts.append("# Who you are (SOUL)\n" + soul)
    orchestrator = _default_orchestrator()
    settings = orchestrator.store.get_settings()
    if not settings.get('memory_enabled', True):
        return '\n\n'.join(parts)
    shareable_only = shareable_only_for(audience, settings)
    if active_project is None:
        try:
            from agent.memory.projects import project_of_thread
            active_project = project_of_thread(thread_id) or None
        except Exception as exc:  # pragma: no cover - a chat without a project still gets personal memory
            logger.debug("[MEMORY] project lookup failed: %s", exc)
    user_model = "" if shareable_only else get_user_model(thread_id)[:1800]
    if user_model:
        parts.append(
            "# What you know about this user\n"
            "Cached, inferred portrait from past conversations; not a direct user statement. Let it shape "
            "how you respond — their tone, depth, and what they care about. Do not recite it "
            "back unless they ask what you remember.\n\n" + user_model
        )
    if audience == "cloud":
        _record_sent(thread_id, orchestrator, user_model=bool(user_model), shareable_only=shareable_only, packet=None, query=query)
    if not needs_recall(query):
        return "\n\n".join(parts).strip()[:6000]  # "hi", "thanks": nothing to look up
    try:
        announce = _first_build_this_turn(thread_id, query)
        packet = orchestrator.build_memory_packet(
            thread_id=thread_id,
            query=query,
            agent_name="VellumAgent",
            active_project=active_project,
            cloud_safe=cloud_safe,
            live_honcho=False,
            include_history=False,
            include_external=include_external,
            select_with_model=True,
            shareable_only=shareable_only,
        )
        if announce:
            _emit_recall(thread_id, query, status="completed", packet=packet)
        if audience == "cloud":
            _record_sent(thread_id, orchestrator, user_model=bool(user_model), shareable_only=shareable_only, packet=packet, query=query)
        packet_block = _format_memory_packet(packet)
        if packet_block:
            parts.append(packet_block)
    except Exception as exc:  # pragma: no cover - storage edge
        logger.warning("[MEMORY] memory packet build failed: %s", exc)
    # Snapshots are derived from this same store. Do not inject a duplicate copy
    # (or silently revive a deleted fact from a stale generated file).
    return "\n\n".join(parts).strip()[:6000]


# What the latest cloud-audience prompt of each chat carried, for the hand-off's "Shared" list.
_SENT: dict[str, dict[str, Any]] = {}


def _record_sent(thread_id: str, orchestrator, *, user_model: bool, shareable_only: bool,
                 packet: dict[str, Any] | None, query: str = "") -> None:
    memories = [item for item in (packet or {}).get("saved_memories") or [] if isinstance(item, dict)]
    private_kept = 0
    if shareable_only:
        try:
            with orchestrator.store._connect() as conn:  # noqa: SLF001 - one count, same store
                private_kept = int(conn.execute(
                    "SELECT COUNT(*) FROM memory_items WHERE status='saved' AND sensitivity='private'").fetchone()[0])
        except Exception:  # noqa: BLE001 - a missing count only shortens the list
            private_kept = 0
    while len(_SENT) >= 200:
        _SENT.pop(next(iter(_SENT)), None)
    _SENT[str(thread_id)] = {
        "profile": user_model,
        "memories": [{"title": str(item.get("title") or item.get("text") or "")[:80],
                      "private": item.get("sensitivity") == "private"} for item in memories],
        "private_kept": private_kept, "shareable_only": shareable_only, "query": str(query or "")[:200],
    }


def sent_to_cloud(thread_id: str, query: str = "") -> tuple[list[str], list[str]]:
    """(shared, kept): what a hand-off's cloud model was given from memory, and what stayed on this computer."""
    sent = _SENT.get(str(thread_id)) or {}
    if sent.get("query") != str(query or "")[:200]:
        sent = {}  # memory was not loaded for this message
    shared = ["This chat"]
    if sent.get("profile"):
        shared.append("What Vellum knows about you (summary)")
    shared += [f"Memory: {item['title']}" + (" (private)" if item["private"] else "") for item in sent.get("memories", [])]
    kept: list[str] = []
    if sent.get("shareable_only"):
        kept.append("What Vellum knows about you (summary)")
        if sent.get("private_kept"):
            count = sent["private_kept"]
            kept.append(f"{count} private {'memory' if count == 1 else 'memories'}")
    return shared, kept


# Small talk never needs a memory lookup (or a "recalling" step in the chat).
_SMALL_TALK = frozenset("""
hi hii hiii hello hey heya hiya yo sup howdy greetings namaste hola
thanks thank thx ty cheers appreciated welcome
ok okay okk k kk cool nice great awesome perfect sure yes yeah yep yup no nope nah fine alright right got it
bye goodbye cya later goodnight gn gm
good morning afternoon evening night day
lol haha hahaha hmm hm oh wow
you u there how are doing whats what's up
""".split())


def needs_recall(query: str) -> bool:
    """Whether a message could use saved memories. Greetings and acknowledgements can't."""
    import re

    words = re.findall(r"[a-z']+", str(query or "").lower())
    if not words:
        return False
    return not (len(words) <= 6 and all(word in _SMALL_TALK for word in words))


_ANNOUNCED: dict[tuple[str, str], float] = {}
_ANNOUNCE_TTL_SECONDS = 180.0


def _first_build_this_turn(thread_id: str, query: str) -> bool:
    """The prompt is rebuilt at every tool step; announce recall only once."""
    import time

    key = (str(thread_id), str(query or "").strip()[:500])
    now = time.monotonic()
    with _MODEL_LOCK:
        for stale in [k for k, at in _ANNOUNCED.items() if now - at > _ANNOUNCE_TTL_SECONDS]:
            _ANNOUNCED.pop(stale, None)
        if key in _ANNOUNCED:
            return False
        _ANNOUNCED[key] = now
        return True


def _emit_recall(thread_id: str, query: str, *, status: str, packet: dict[str, Any] | None = None) -> None:
    """Show a memory step in the chat only when memories actually shaped the answer."""
    from agent.observability.activity import emit_activity

    item_id = f"memory-recall-{abs(hash((thread_id, query))) % 10**12}"
    if status != "completed" or packet is None:
        return
    # Only memories picked because they're relevant to this message count as a
    # recall. Standing preferences go with every message, and the long-term
    # engines always return their closest matches, so neither is shown alone.
    memories = [
        {"id": item.get("id"), "title": item.get("title") or str(item.get("text") or "")[:60],
         "topic": item.get("topic") or "", "origin": item.get("origin") or ""}
        for item in packet.get("saved_memories") or []
        if isinstance(item, dict) and item.get("id") is not None and not item.get("standing")
    ]
    external = [item for item in packet.get("external_providers") or [] if item.get("context")]
    count = len(memories)
    if not count:
        return  # nothing was actually recalled for this message: no step
    label = f"Recalled {count} {'memory' if count == 1 else 'memories'}"
    if external:
        label += " · long-term memory checked"
    emit_activity("memory_recall", "memory", item_id=item_id, label=label, status="completed",
                  detail="\n".join(f"- {item['title']}" for item in memories),
                  memories=memories, method=packet.get("recall_method") or "",
                  providers=[item.get("provider") for item in external])


def load_memory_files(memory_dir: Path | None = None) -> str:
    """Load bounded USER.md/MEMORY.md snapshots generated by the orchestrator."""
    root = Path(memory_dir or _MEMORY_FILES_DIR)
    chunks: list[str] = []
    for filename, title in (("USER.md", "USER.md"), ("MEMORY.md", "MEMORY.md")):
        path = root / filename
        if not path.exists():
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="ignore").strip()
        except OSError:
            continue
        if text:
            chunks.append(f"## {title}\n{text}")
    if not chunks:
        return ""
    block = (
        "# Hermes-style persistent memory\n"
        "This is a bounded snapshot generated by Vellum Memory Orchestrator. Use it quietly; "
        "prefer the current conversation if there is conflict.\n\n"
        + "\n\n".join(chunks)
    )
    return block[:_MAX_MEMORY_FILE_CHARS].rstrip()


def _format_memory_packet(packet: dict[str, Any]) -> str:
    sections: list[str] = []
    overview = str(packet.get("memory_overview") or "").strip()
    if overview:
        sections.append(
            "## The user is asking about your memory of them\n"
            "Answer the question in your own words, as someone who knows them. Do not paste this list. "
            "Use the dates to say what is new or old.\n" + overview
        )
    outdated = str(packet.get("outdated") or "").strip()
    if outdated:
        sections.append("## Already done or no longer true\nNever present these as current wishes or facts, "
                        "even if another section does.\n" + outdated)
    global_summary = str(packet.get("global_summary") or "").strip()
    if global_summary:
        sections.append("## Global user summary\n" + global_summary)
    saved = packet.get("saved_memories") or []
    # Lessons come first, as rules: later sections may be cut to fit, these must not be.
    lessons = [item for item in saved if isinstance(item, dict) and item.get("kind") == "correction"]
    saved = [item for item in saved if not (isinstance(item, dict) and item.get("kind") == "correction")]
    lesson_lines = [f"- {' '.join(str(item.get('text') or '').split())}" for item in lessons[:8] if item.get("text")]
    if lesson_lines:
        sections.insert(0, "## Lessons you have learned\nRules from the user's corrections and feedback. Follow them; "
                           "do not mention them.\n" + "\n".join(lesson_lines))
    if saved:
        lines = []
        for item in saved[:8]:
            text = str(item.get("text") if isinstance(item, dict) else item).strip()
            if text:
                provenance = ''
                if isinstance(item, dict):
                    anchors = {key: item[key] for key in ('id', 'scope', 'source_thread_id', 'confidence', 'updated_at') if item.get(key) is not None}
                    if anchors:
                        import json
                        provenance = ' [memory source: ' + json.dumps(anchors, ensure_ascii=False) + ']'
                lines.append("- " + text + provenance)
        if lines:
            sections.append("## Saved memories\n" + "\n".join(lines))
    honcho_context = str(packet.get("honcho_context") or "").strip()
    if honcho_context:
        sections.append("## Honcho context\n" + honcho_context)
    project_context = str(packet.get("project_context") or "").strip()
    if project_context:
        sections.append("## Active project context\n" + project_context)
    recent_context = str(packet.get("recent_context") or "").strip()
    if recent_context:
        sections.append("## Recent conversation context\n" + recent_context)
    external_context = str(packet.get("external_context") or "").strip()
    if external_context:
        sections.append("## External memory provider context\n" + external_context)
    if not sections:
        return ""
    return (
        "# Memory packet\n"
        "Use this quietly to personalize the answer. Prefer the current conversation when it conflicts "
        "with older memory. Do not mention memory unless it is useful or the user asks.\n\n"
        + "\n\n".join(sections)
    )
