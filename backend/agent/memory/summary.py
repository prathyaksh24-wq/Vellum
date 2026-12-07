"""The "About you" memory summary.

Modeled on ChatGPT's memory summary: a second-person profile in prose,
an Overview first, then one section per topic or project (titles chosen per
user), then two or three "Dive Deeper" prompts. It is generated on demand,
streamed, and cached by a checksum of its inputs so reopening is instant
until a memory changes.

Generation runs on the local model. When it is unavailable the summary is
built from the memories themselves, grouped by topic, so the page always
shows something true.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from itertools import zip_longest
from typing import Any

SUMMARY_SCOPE = "about_you"

SUMMARY_SYSTEM = """You write the "About you" page of a personal assistant's memory.
Write to the user in second person ("You prefer...", "You're building...").
Use only the facts provided. Do not invent anything. When something is uncertain or
still changing, say so plainly (for example "you're still deciding whether...").
Each fact has the date it was learned. Newer facts win. A wish to add, build or change something that is
more than two weeks old has probably been dealt with: leave it out unless a newer fact says it is still open.
Include dislikes as well as likes. Keep it warm but plain; no flattery, no emoji.

Format exactly as Markdown:
## Overview
One paragraph: who the user is, what they're working toward, how they like to communicate.
## <Topic title>
One paragraph per major topic or project (2 to 6 sections). Choose short, specific titles
from the facts (for example a project's name), not generic labels.
## Dive Deeper
- 2 or 3 short questions the user might want to explore next, grounded in the facts.

Never mention items listed under "Do not mention"."""


MAX_FACTS = 160

_MEMORY_QUESTION_RE = re.compile(
    r"\b(?:about (?:me|myself)|know me|who am i|(?:your|my|saved) memor(?:y|ies)|memories|"
    r"memory(?:'s)? (?:growth|changes?|summary|page|grow\w*)|"
    r"(?:you|u|vellum)(?: have|'ve| has)? (?:learn(?:ed|t)?|remember|grown?))\b",
    re.IGNORECASE,
)


def is_memory_question(query: str) -> bool:
    """Whether a message asks what Vellum knows, how that grew, or what changed."""
    return bool(_MEMORY_QUESTION_RE.search(str(query or "")))


def pick_facts(memories: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """The newest facts of every topic in turn, so one busy topic cannot crowd out the rest."""
    groups: dict[str, list[dict[str, Any]]] = {}
    # By when it was learned: a rewording must not make an old fact look new.
    for item in sorted(memories, key=lambda m: str(m.get("created_at") or ""), reverse=True):
        groups.setdefault(str(item.get("topic") or "General"), []).append(item)
    return [item for row in zip_longest(*groups.values()) for item in row if item is not None][:limit]


def in_past(text: str) -> str:
    """"The user wants to add X" reads as current however it is labelled; say "wanted"."""
    for now, then in (("wants", "wanted"), ("want", "wanted"), ("is", "was"), ("has", "had"), ("plans", "planned")):
        changed = re.sub(rf"\b{now}\b", then, text, count=1)
        if changed != text:
            return changed
    return text


def recent_changes(store: Any, *, days: int = 7, limit: int = 8) -> list[dict[str, str]]:
    """What Vellum newly learned, corrected, saw finished or found outdated lately, newest first."""
    from agent.memory.orchestrator import _durable_memories

    kinds = {"learned": "new", "saved": "new", "auto_promoted": "new", "corrected": "updated",
             "completed": "done", "retired": "outdated"}
    cutoff = (datetime.now(UTC) - timedelta(days=days)).isoformat()
    durable = {item["id"]: item for item in _durable_memories(store.list_saved())}
    outdated = {item["id"]: item for item in store.list_outdated()}
    seen: set[int] = set()
    changes: list[dict[str, str]] = []
    for entry in store.audit_log(limit=1000):
        if str(entry.get("created_at") or "") < cutoff or len(changes) >= limit:
            break
        kind, memory_id = kinds.get(str(entry.get("event"))), entry.get("memory_id")
        item = (outdated if kind in {"done", "outdated"} else durable).get(memory_id)
        if kind is None or item is None or memory_id in seen:
            continue
        # Older builds logged corrections that changed nothing.
        if kind == "updated" and re.search(r': "(.+)" -> "\1"', str(entry.get("detail") or "")):
            continue
        seen.add(memory_id)
        if kind == "updated" and str(item.get("created_at") or "") >= cutoff:
            kind = "new"
        text = str(item["text"])
        changes.append({"kind": kind, "text": in_past(text) if kind in {"done", "outdated"} else text, "at": str(entry["created_at"])})
    return changes


def growth_lines(store: Any) -> list[str]:
    """How memory grew and what changed this week, as plain evidence for a model."""
    from agent.memory.retention import growth_view

    growth = growth_view(store)
    if not growth["first_day"]:
        return ["Nothing has been saved yet."]
    lines = [f"Today is {datetime.now(UTC).date().isoformat()}. Memory started {growth['first_day']} "
             f"(day {growth['day_number']}). It holds {growth['counts']['known']} memories, "
             f"{growth['week_delta']:+d} in the last 7 days."]
    if growth["topics"]:
        lines.append("Topics: " + ", ".join(f"{t['topic']} ({t['count']})" for t in growth["topics"][:10]))
    changes = recent_changes(store, limit=10)
    lines.append("Changes in the last 7 days:" if changes else "Nothing changed in the last 7 days.")
    labels = {"new": "learned", "updated": "updated", "done": "ALREADY DONE (not a current wish)", "outdated": "NO LONGER TRUE"}
    lines.extend(f"- {change['at'][:10]} {labels[change['kind']]}: {change['text'][:160]}" for change in changes)
    return lines


def overview(orchestrator: Any) -> str:
    """What Vellum knows about the user and how that is changing, for a question about memory."""
    facts = pick_facts(summary_inputs(orchestrator, observations=False)["memories"], 30)
    lines = growth_lines(orchestrator.store)
    lines.append("What is known (date learned: fact):")
    lines.extend(f"- {str(item.get('created_at') or '')[:10]}: {str(item['text'])[:140]}" for item in facts)
    return "\n".join(lines)[:4200]


def summary_inputs(orchestrator: Any, *, observations: bool = True) -> dict[str, Any]:
    from agent.memory.orchestrator import _durable_memories

    store = orchestrator.store
    memories = _durable_memories(store.list_saved())
    suppressed = [item for item in store.list_saved() + store.list_archived() if item.get("suppressed")]
    patterns: list[str] = []
    provider = (orchestrator.provider_extensions.get("hindsight")
                if observations and orchestrator.provider_extensions else None)
    if provider is not None and hasattr(provider, "recall_items"):
        try:
            patterns = [item["text"] for item in provider.recall_items(
                "Who is the user: identity, preferences, projects, routines, opinions", limit=15)]
        except Exception:  # noqa: BLE001 - observations are optional
            patterns = []
    return {"memories": memories, "suppressed": suppressed, "observations": patterns}


def checksum(inputs: dict[str, Any]) -> str:
    """Changes only when what Vellum knows changes.

    Long-term observations are left out: the engine returns a different set each
    time, which rewrote an unchanged summary on every visit.
    """
    digest = hashlib.sha256(b"v2|")
    for item in sorted(inputs["memories"], key=lambda m: m["id"]):
        digest.update(f"m{item['id']}:{item['text']}|".encode())
    for item in sorted(inputs["suppressed"], key=lambda m: m["id"]):
        digest.update(f"s{item['id']}|".encode())
    return digest.hexdigest()[:24]


def load_cached(store: Any) -> dict[str, Any] | None:
    raw = store.summary(SUMMARY_SCOPE)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return None


def current(orchestrator: Any) -> dict[str, Any]:
    """The cached summary plus whether it is stale. Never calls a model."""
    inputs = summary_inputs(orchestrator, observations=False)
    cached = load_cached(orchestrator.store)
    if cached is not None:
        cached["changes"] = recent_changes(orchestrator.store)
    fresh = checksum(inputs)
    if cached is None:
        return {"summary": None, "stale": True, "checksum": fresh, "memory_count": len(inputs["memories"])}
    return {"summary": cached, "stale": cached.get("checksum") != fresh, "checksum": fresh,
            "memory_count": len(inputs["memories"])}


def _prompt(inputs: dict[str, Any]) -> str:
    lines = ["Facts the user stated or Vellum learned (date learned | topic | origin | fact). "
             f"Today is {datetime.now(UTC).date().isoformat()}:"]
    for item in pick_facts(inputs["memories"], MAX_FACTS):
        lines.append(f"- {str(item.get('created_at') or '')[:10]} | {item.get('topic') or 'General'} | {item.get('origin') or 'inferred'} | {item['text']}")
    if inputs["observations"]:
        lines.append("\nPatterns from long-term memory:")
        lines.extend(f"- {text}" for text in inputs["observations"][:15])
    if inputs["suppressed"]:
        lines.append("\nDo not mention:")
        lines.extend(f"- {item['text']}" for item in inputs["suppressed"][:40])
    return "\n".join(lines)


def parse_markdown(markdown: str) -> dict[str, Any]:
    sections: list[dict[str, str]] = []
    dive_deeper: list[str] = []
    current_title: str | None = None
    buffer: list[str] = []

    def flush() -> None:
        if current_title is None:
            return
        body = "\n".join(buffer).strip()
        if current_title.casefold() == "dive deeper":
            dive_deeper.extend(
                re.sub(r"^[-*\d.)\s]+", "", line).strip() for line in body.splitlines() if line.strip()
            )
        elif body:
            sections.append({"title": current_title, "body": body})

    for line in markdown.splitlines():
        heading = re.match(r"^#{1,3}\s+(.+?)\s*$", line)
        if heading:
            flush()
            current_title, buffer = heading.group(1).strip(), []
        else:
            buffer.append(line)
    flush()
    return {"sections": sections, "dive_deeper": [item for item in dive_deeper if item][:3]}


def fallback_summary(inputs: dict[str, Any]) -> dict[str, Any]:
    """A truthful summary without a model: the memories grouped by topic."""
    memories = inputs["memories"]
    if not memories:
        return {"sections": [{"title": "Overview", "body": "Vellum is just getting to know you. As you chat, "
                              "what you share and correct will show up here."}], "dive_deeper": []}
    groups: dict[str, list[str]] = {}
    for item in memories:
        groups.setdefault(item.get("topic") or "About you", []).append(str(item["text"]).rstrip("."))
    overview = (f"Vellum has {len(memories)} saved {'memory' if len(memories) == 1 else 'memories'} about you "
                f"across {len(groups)} {'topic' if len(groups) == 1 else 'topics'}.")
    sections = [{"title": "Overview", "body": overview}]
    for topic, texts in sorted(groups.items(), key=lambda pair: -len(pair[1]))[:6]:
        sections.append({"title": topic, "body": ". ".join(texts[:8]) + "."})
    return {"sections": sections, "dive_deeper": []}


def _store(orchestrator: Any, parsed: dict[str, Any], *, digest: str, generated_by: str,
           memory_count: int) -> dict[str, Any]:
    summary = {
        **parsed,
        "checksum": digest,
        "generated_by": generated_by,
        "memory_count": memory_count,
        "updated_at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    orchestrator.store.update_summary(SUMMARY_SCOPE, json.dumps(summary, ensure_ascii=False))
    return summary


def generate(orchestrator: Any, *, force: bool = False) -> Iterator[tuple[str, Any]]:
    """Yield ("cached", summary) | ("generating", None) / ("delta", text)... / ("done", summary).

    ``force`` retries a summary written without the model. It never rewords one
    that is already up to date: the same facts in new words look like news.
    """
    for kind, value in _generate(orchestrator, force=force):
        if kind in {"cached", "done"}:
            value = {**value, "changes": recent_changes(orchestrator.store)}
        yield kind, value


def _generate(orchestrator: Any, *, force: bool) -> Iterator[tuple[str, Any]]:
    from agent.memory.local_llm import LocalLLMError, stream

    inputs = summary_inputs(orchestrator, observations=False)
    digest = checksum(inputs)
    cached = load_cached(orchestrator.store)
    if cached and cached.get("checksum") == digest and not (force and cached.get("generated_by") == "fallback"):
        yield "cached", cached
        return
    yield "generating", None
    inputs["observations"] = summary_inputs(orchestrator)["observations"]
    if not inputs["memories"] and not inputs["observations"]:
        yield "done", _store(orchestrator, fallback_summary(inputs), digest=digest, generated_by="empty",
                             memory_count=0)
        return
    parts: list[str] = []
    try:
        for delta in stream(SUMMARY_SYSTEM, _prompt(inputs)):
            parts.append(delta)
            yield "delta", delta
    except LocalLLMError:
        parts = []
    parsed = parse_markdown("".join(parts)) if parts else {"sections": []}
    if not parsed["sections"]:
        yield "done", _store(orchestrator, fallback_summary(inputs), digest=digest, generated_by="fallback",
                             memory_count=len(inputs["memories"]))
        return
    yield "done", _store(orchestrator, parsed, digest=digest, generated_by="model",
                         memory_count=len(inputs["memories"]))
