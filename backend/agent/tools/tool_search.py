"""Progressive search for deferred general capabilities."""

from __future__ import annotations

import json
import math
import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import StructuredTool
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import AliasChoices, BaseModel, Field as PydanticField

from agent.config import REPO_ROOT

TOOL_SEARCH_NAME = "tool_search"
TOOL_DESCRIBE_NAME = "tool_describe"
TOOL_CALL_NAME = "tool_call"

BRIDGE_TOOL_NAMES = frozenset({TOOL_SEARCH_NAME, TOOL_DESCRIBE_NAME, TOOL_CALL_NAME})

DEFAULT_ENABLED = "auto"
DEFAULT_THRESHOLD_RATIO = 0.005
DEFAULT_LISTING_MAX_TOKENS = 512
DEFAULT_CONTEXT_LENGTH = 128_000
DEFAULT_SEARCH_LIMIT = 8
MAX_SEARCH_LIMIT = 20

RUNTIME_CONFIG_PATH = REPO_ROOT / "data" / "tool_search.config.json"

_WORD_RE = re.compile(r"[a-z0-9]+")
_BM25_K1 = 1.5
_BM25_B = 0.75


@dataclass(frozen=True)
class ToolSearchConfig:
    enabled: str = DEFAULT_ENABLED
    threshold_ratio: float = DEFAULT_THRESHOLD_RATIO
    listing_max_tokens: int = DEFAULT_LISTING_MAX_TOKENS
    context_length: int = DEFAULT_CONTEXT_LENGTH

    @classmethod
    def from_raw(cls, raw: Any, **overrides) -> ToolSearchConfig:
        if raw is True:
            fields = {"enabled": "on"}
        elif raw is False:
            fields = {"enabled": "off"}
        elif isinstance(raw, dict):
            fields = dict(raw)
        elif raw is None:
            fields = {}
        else:
            fields = {"enabled": str(raw)}
        fields.update(overrides)
        return cls(
            enabled=str(fields.get("enabled", DEFAULT_ENABLED)).casefold(),
            threshold_ratio=float(fields.get("threshold_ratio", DEFAULT_THRESHOLD_RATIO)),
            listing_max_tokens=int(fields.get("listing_max_tokens", DEFAULT_LISTING_MAX_TOKENS)),
            context_length=int(fields.get("context_length", DEFAULT_CONTEXT_LENGTH)),
        )


def _tokenize(text: str) -> list[str]:
    return _WORD_RE.findall(unicodedata.normalize("NFKD", str(text)).casefold())


def load_runtime_config() -> dict[str, Any]:
    if not RUNTIME_CONFIG_PATH.exists():
        return {}
    try:
        return json.loads(RUNTIME_CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def save_runtime_config(overlay: dict[str, Any]) -> None:
    RUNTIME_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    RUNTIME_CONFIG_PATH.write_text(json.dumps(overlay, indent=2), encoding="utf-8")


def load_tool_search_config() -> ToolSearchConfig:
    from agent.config import get_settings

    settings = get_settings()
    overlay = load_runtime_config()
    merged: dict[str, Any] = {
        "enabled": settings.tool_search_enabled,
        "threshold_ratio": settings.tool_search_threshold_ratio,
        "listing_max_tokens": settings.tool_search_listing_max_tokens,
        "context_length": settings.tool_search_context_length or DEFAULT_CONTEXT_LENGTH,
    }
    merged.update({key: value for key, value in overlay.items() if value is not None})
    return ToolSearchConfig.from_raw(merged)


def _def_name(tool_def: dict[str, Any]) -> str:
    function = tool_def.get("function") or {}
    return str(function.get("name") or tool_def.get("name") or "")


def _def_description(tool_def: dict[str, Any]) -> str:
    function = tool_def.get("function") or {}
    return str(function.get("description") or "")


def _def_parameters(tool_def: dict[str, Any]) -> dict[str, Any]:
    function = tool_def.get("function") or {}
    parameters = function.get("parameters")
    if isinstance(parameters, dict):
        return parameters
    return {}


def estimate_tokens_from_schemas(tool_defs: list[dict[str, Any]]) -> int:
    total = 0
    for tool_def in tool_defs:
        total += max(8, len(json.dumps(tool_def, separators=(",", ":"))) // 4)
    return total


def is_deferrable_tool_name(name: str, deferred_names: set[str]) -> bool:
    return name in deferred_names and name not in BRIDGE_TOOL_NAMES


def classify_tools(
    tool_defs: list[dict[str, Any]],
    deferred_names: set[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    core: list[dict[str, Any]] = []
    deferred: list[dict[str, Any]] = []
    for tool_def in tool_defs:
        name = _def_name(tool_def)
        if is_deferrable_tool_name(name, deferred_names):
            deferred.append(tool_def)
        else:
            core.append(tool_def)
    return core, deferred


def _entry_search_text(tool_def: dict[str, Any]) -> str:
    name = _def_name(tool_def)
    parts = [name.replace("_", " ").replace("-", " ").replace(".", " "), _def_description(tool_def)]
    parameters = _def_parameters(tool_def)
    properties = parameters.get("properties")
    if isinstance(properties, dict):
        parts.append(" ".join(str(key) for key in properties.keys()))
    return " ".join(part for part in parts if part)


def _classify_source(name: str, source_labels: dict[str, str]) -> str:
    return str(source_labels.get(name) or "other")


def _tool_display_schema(tool_def: dict[str, Any]) -> dict[str, Any]:
    parameters = _def_parameters(tool_def)
    properties = parameters.get("properties")
    if not isinstance(properties, dict):
        return {}
    compact: dict[str, dict[str, Any]] = {}
    for key, value in properties.items():
        if not isinstance(value, dict):
            continue
        compact[key] = {
            "type": value.get("type"),
            "description": value.get("description", ""),
            "required": key in (parameters.get("required") or []),
        }
    return compact


@dataclass
class CatalogEntry:
    name: str
    description: str
    source: str
    source_name: str
    required: list[str]
    schema: dict[str, Any]
    tool_def: dict[str, Any] = field(repr=False)
    _words: dict[str, int] = field(default_factory=dict, repr=False)


def build_catalog(
    tool_defs: list[dict[str, Any]],
    source_labels: dict[str, str] | None = None,
) -> list[CatalogEntry]:
    source_labels = source_labels or {}
    entries: list[CatalogEntry] = []
    for tool_def in tool_defs:
        name = _def_name(tool_def)
        if not name:
            continue
        parameters = _def_parameters(tool_def)
        words = _tokenize(_entry_search_text(tool_def))
        word_counts: dict[str, int] = {}
        for word in words:
            word_counts[word] = word_counts.get(word, 0) + 1
        entries.append(
            CatalogEntry(
                name=name,
                description=_def_description(tool_def)[:300],
                source=_classify_source(name, source_labels),
                source_name=str(source_labels.get(name) or name),
                required=list(parameters.get("required") or []),
                schema=_tool_display_schema(tool_def),
                tool_def=tool_def,
                _words=word_counts,
            )
        )
    return entries


def build_deferred_catalog(
    tool_defs: list[dict[str, Any]],
    deferred_names: set[str],
    source_labels: dict[str, str] | None = None,
) -> list[CatalogEntry]:
    _, deferred = classify_tools(tool_defs, deferred_names)
    return build_catalog(deferred, source_labels)


def catalog_sources(catalog: list[CatalogEntry]) -> list[str]:
    seen: set[str] = set()
    sources: list[str] = []
    for entry in catalog:
        if entry.source not in seen:
            seen.add(entry.source)
            sources.append(entry.source)
    return sources


def search_catalog(
    catalog: list[CatalogEntry],
    query: str,
    limit: int = DEFAULT_SEARCH_LIMIT,
) -> list[CatalogEntry]:
    query_words = _tokenize(query)
    if not query_words or not catalog:
        return []
    limit = max(1, min(int(limit), MAX_SEARCH_LIMIT))
    avg_len = max(1.0, sum(len(entry._words) for entry in catalog) / len(catalog))
    doc_freqs: dict[str, int] = {}
    for entry in catalog:
        for word in entry._words:
            doc_freqs[word] = doc_freqs.get(word, 0) + 1
    n = len(catalog)
    scored: list[tuple[float, CatalogEntry]] = []
    for entry in catalog:
        score = 0.0
        dl = len(entry._words)
        for word in query_words:
            tf = entry._words.get(word, 0)
            if not tf:
                continue
            df = doc_freqs.get(word, 0)
            idf = math.log(1.0 + (n - df + 0.5) / (df + 0.5))
            denom = tf + _BM25_K1 * (1 - _BM25_B + _BM25_B * dl / avg_len)
            score += idf * (tf * (_BM25_K1 + 1)) / denom
        if score > 0:
            scored.append((score, entry))
    scored.sort(key=lambda pair: (pair[1].name.casefold() == query.strip().casefold(), pair[0]), reverse=True)
    return [entry for _, entry in scored[:limit]]


def should_activate(config: ToolSearchConfig, deferred_tokens: int, threshold_tokens: int) -> bool:
    if config.enabled == "off":
        return False
    if config.enabled == "on":
        return deferred_tokens > 0
    return deferred_tokens > threshold_tokens


@dataclass
class AssemblyResult:
    tool_defs: list[dict[str, Any]]
    activated: bool
    tier: int
    deferred_count: int
    deferred_tokens: int
    threshold_tokens: int
    listing_form: str
    deferred_names: list[str]
    core_names: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {
            "activated": self.activated,
            "tier": self.tier,
            "deferred_count": self.deferred_count,
            "deferred_tokens": self.deferred_tokens,
            "threshold_tokens": self.threshold_tokens,
            "listing_form": self.listing_form,
            "deferred_names": self.deferred_names,
            "core_names": self.core_names,
            "visible_count": len(self.tool_defs),
        }


def _listing_text(
    catalog: list[CatalogEntry],
    form: str,
) -> tuple[str, str]:
    if form == "full":
        payload = [
            {
                "name": entry.name,
                "description": entry.description,
                "source": entry.source,
                "required": entry.required,
            }
            for entry in catalog
        ]
        return json.dumps(payload, separators=(",", ":")), "full"
    if form == "names":
        payload = [{"name": entry.name, "source": entry.source} for entry in catalog]
        return json.dumps(payload, separators=(",", ":")), "names"
    return "", "none"


def _bridge_defs(
    listing_form: str,
    listing_text: str,
    sources: list[str],
) -> list[dict[str, Any]]:
    search_description = (
        "Search deferred general capabilities that are hidden from the visible tools list. "
        "Returns ranked matches with name, source, and required parameters. Discovered tools become directly available on the next turn; prefer their declared schemas. Use tool_describe for details and tool_call as a compatibility bridge."
    )
    if listing_form == "full":
        search_description += (
            "\n\nCatalog (searchable now):\n" + listing_text
        )
    elif listing_form == "names":
        search_description += "\n\nAvailable tools (names only):\n" + listing_text
    if sources and listing_form == "none":
        search_description += "\n\nAvailable sources: " + ", ".join(sources)

    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Search query for deferred tools."},
            "limit": {"type": "integer", "description": "Max results (1-20).", "default": DEFAULT_SEARCH_LIMIT},
        },
        "required": ["query"],
    }
    return [
        {
            "type": "function",
            "function": {
                "name": TOOL_SEARCH_NAME,
                "description": search_description,
                "parameters": parameters,
            },
        },
        {
            "type": "function",
            "function": {
                "name": TOOL_DESCRIBE_NAME,
                "description": (
                    "Return the full schema for one deferred tool by name. Use after "
                    "tool_search to learn exact parameter names before calling tool_call."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "description": "Exact deferred tool name."}
                    },
                    "required": ["name"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": TOOL_CALL_NAME,
                "description": (
                    "Execute a deferred capability by name with its full arguments object. "
                    "Search and describe first; mutating tools still require confirmation."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string", "description": "Exact deferred tool name."},
                        "arguments": {
                            "type": "object",
                            "description": "Arguments for the tool, matching its schema.",
                        },
                    },
                    "required": ["name"],
                },
            },
        },
    ]


def assemble_tool_defs(
    tool_defs: list[dict[str, Any]],
    *,
    deferred_names: set[str],
    source_labels: dict[str, str] | None = None,
    config: ToolSearchConfig | None = None,
) -> AssemblyResult:
    config = config or load_tool_search_config()
    source_labels = source_labels or {}
    core, deferred = classify_tools(tool_defs, deferred_names)
    threshold_tokens = int(config.context_length * max(0.0, config.threshold_ratio))
    deferred_tokens = estimate_tokens_from_schemas(deferred)
    core_names = [_def_name(tool_def) for tool_def in core]
    deferred_names_list = [_def_name(tool_def) for tool_def in deferred]

    if not should_activate(config, deferred_tokens, threshold_tokens):
        return AssemblyResult(
            tool_defs=list(tool_defs),
            activated=False,
            tier=0,
            deferred_count=len(deferred),
            deferred_tokens=deferred_tokens,
            threshold_tokens=threshold_tokens,
            listing_form="none",
            deferred_names=deferred_names_list,
            core_names=core_names,
        )

    catalog = build_catalog(deferred, source_labels)
    budget = max(0, min(threshold_tokens, config.listing_max_tokens))
    listing_form = "none"
    listing_text = ""
    if budget > 0:
        full_text, form = _listing_text(catalog, "full")
        if estimate_tokens_from_schemas([_listing_as_def(full_text)]) <= budget:
            listing_form, listing_text = form, full_text
        else:
            names_text, form = _listing_text(catalog, "names")
            if estimate_tokens_from_schemas([_listing_as_def(names_text)]) <= budget:
                listing_form, listing_text = form, names_text

    sources = catalog_sources(catalog)
    tier = 2 if listing_form == "none" else 1
    visible = [*core, *_bridge_defs(listing_form, listing_text, sources)]
    return AssemblyResult(
        tool_defs=visible,
        activated=True,
        tier=tier,
        deferred_count=len(deferred),
        deferred_tokens=deferred_tokens,
        threshold_tokens=threshold_tokens,
        listing_form=listing_form,
        deferred_names=deferred_names_list,
        core_names=core_names,
    )


def _listing_as_def(listing_text: str) -> dict[str, Any]:
    return {"type": "function", "function": {"name": "__listing__", "description": listing_text}}


class ToolSearchArgs(BaseModel):
    query: str = PydanticField(description="Search query for deferred tools.")
    limit: int = PydanticField(default=DEFAULT_SEARCH_LIMIT, ge=1, le=MAX_SEARCH_LIMIT)


# Small models also write tool_name or tool; all mean the same field.
_NAME_ALIASES = AliasChoices("name", "tool_name", "tool")


class ToolDescribeArgs(BaseModel):
    name: str = PydanticField(description="Exact deferred tool name.", validation_alias=_NAME_ALIASES)


class ToolCallArgs(BaseModel):
    name: str = PydanticField(description="Exact deferred tool name.", validation_alias=_NAME_ALIASES)
    arguments: dict[str, Any] = PydanticField(default_factory=dict)


def _bridge_result(payload: Any) -> str:
    if isinstance(payload, str):
        return payload
    return json.dumps(payload, ensure_ascii=False, default=str)


def _named_service_first(catalog: list[CatalogEntry], query: str, matches: list[CatalogEntry], limit: int) -> list[CatalogEntry]:
    """A service the query names ("notion page Vellum") leads with its own search and
    catalog tools; ranking by words alone buried them under unrelated tools."""
    words = set(re.findall(r"[a-z0-9]+", query.casefold()))
    by_name = {entry.name: entry for entry in catalog}
    lead = []
    for service in sorted(words):
        if f"{service}_mcp_catalog" in by_name:
            own = [f"{service}_tool_{service}_search", f"{service}_tool_search", f"{service}_mcp_catalog"]
            if words & {"page", "note", "add", "update", "edit", "write"}:
                own.insert(1, f"{service}_tool_{service}_update_page")
            if words <= {service, "mcp", "tool", "tools"}:
                # Only the name ("swiggy"): start from what it can look up, not from whatever ranks first.
                own[0:0] = [name for name in by_name if name.startswith(f"{service}_tool_") and "search" in name][:3]
            own = list(dict.fromkeys(own))
            lead += [by_name[name] for name in own if name in by_name]
    return [*lead, *(entry for entry in matches if entry not in lead)][:max(limit, len(lead))] if lead else matches


def build_tool_search_bridge(catalog: list[CatalogEntry], visible: dict[str, Any] | None = None) -> StructuredTool:
    def run(query: str, limit: int = DEFAULT_SEARCH_LIMIT) -> str:
        ready = _already_visible(query, visible or {})
        if ready:
            return _bridge_result({"query": query, "matches": [], **ready})
        matches = _named_service_first(catalog, query, search_catalog(catalog, query, limit=limit), limit)
        if not matches:
            return _bridge_result(
                {
                    "query": query,
                    "matches": [],
                    "available_sources": catalog_sources(catalog),
                }
            )
        return _bridge_result(
            {
                "query": query,
                "matches": [
                    {
                        "name": entry.name,
                        "description": entry.description,
                        "source": entry.source,
                        "required": entry.required,
                    }
                    for entry in matches
                ],
                "next_step": "These are tools, not the user's content. Call the best one now; to find one of their pages, files or messages, call that service's own search tool.",
            }
        )

    return StructuredTool.from_function(
        run,
        name=TOOL_SEARCH_NAME,
        description="Search deferred general capabilities by task or topic.",
        args_schema=ToolSearchArgs,
        metadata={"read_only": True},
    )


def build_tool_describe_bridge(catalog: list[CatalogEntry], visible: dict[str, Any] | None = None) -> StructuredTool:
    by_name = {entry.name: entry for entry in catalog}

    def run(name: str) -> str:
        entry = by_name.get(name)
        ready = _already_visible(name, visible or {}) if entry is None else None
        if ready:
            return _bridge_result(ready)
        if entry is None:
            return _bridge_result(
                {
                    "error": f"Unknown deferred tool '{name}'.",
                    "available_sources": catalog_sources(catalog),
                }
            )
        return _bridge_result(
            {
                "name": entry.name,
                "description": _def_description(entry.tool_def),
                "source": entry.source,
                "required": entry.required,
                "schema": entry.schema,
                "parameters": _def_parameters(entry.tool_def),
            }
        )

    return StructuredTool.from_function(
        run,
        name=TOOL_DESCRIBE_NAME,
        description="Describe one deferred capability's schema.",
        args_schema=ToolDescribeArgs,
        metadata={"read_only": True},
    )


MAX_SEEDED_TURNS = 12


def _discovered_names(message, by_name) -> list:
    """Registry names that one message found, inspected or called."""
    from langchain_core.messages import AIMessage, ToolMessage

    candidates = []
    if isinstance(message, ToolMessage) and message.name in {TOOL_SEARCH_NAME, TOOL_DESCRIBE_NAME}:
        try:
            result = json.loads(message.content)
        except (ValueError, TypeError):
            return []
        if not isinstance(result, dict):
            return []
        if message.name == TOOL_SEARCH_NAME:
            matches = result.get("matches", [])
            if isinstance(matches, list):
                candidates = [item.get("name") for item in matches if isinstance(item, dict)]
        else:
            candidates = [result.get("name")]
    elif isinstance(message, ToolMessage) and message.name == "skill_view":
        # A loaded skill's instructions name the tools it uses (skill_hub,
        # github_read...). Declare those registry entries so the model can
        # call them instead of concluding they are not callable.
        text = message.content if isinstance(message.content, str) else json.dumps(message.content, default=str)
        candidates = [name for name in re.findall(r"[A-Za-z][A-Za-z0-9_]{2,}", text) if name in by_name]
    elif isinstance(message, AIMessage):
        for call in message.tool_calls:
            name = call.get("name")
            if name == TOOL_CALL_NAME and isinstance(call.get("args"), dict):
                name = call["args"].get("name")
            candidates.append(name)
            # Calling a connector through its bridge: also show the real tool, whose
            # own fields the model can fill in, instead of a free-form object.
            match = _CONNECTOR_BRIDGE.fullmatch(str(call.get("name") or ""))
            if match and isinstance(call.get("args"), dict):
                candidates.append(_connector_tool(match[1], call["args"].get("tool_name"), by_name))
    elif isinstance(message, ToolMessage) and (match := _CONNECTOR_BRIDGE.fullmatch(str(message.name or ""))):
        try:
            result = json.loads(message.content)
        except (ValueError, TypeError):
            return []
        if match[2] == "catalog" and isinstance(result, dict) and isinstance(result.get("tools"), list):
            found = [item.get("name") for item in result["tools"][:CATALOG_DIRECT_TOOLS] if isinstance(item, dict)]
            candidates = [_connector_tool(match[1], name, by_name) for name in found]
    return candidates


_CONNECTOR_BRIDGE = re.compile(r"(\w+?)_mcp_(catalog|describe|read|execute)")
CATALOG_DIRECT_TOOLS = 2
# A huge schema costs a local model more to read than the catalog step it saves.
MAX_DIRECT_SCHEMA_CHARS = 12_000


def _connector_tool(prefix: str, published: Any, by_name) -> str | None:
    """Vellum's own registry entry for a connector's published tool, if small enough."""
    def bare(value):
        return re.sub(r"[^a-z0-9]", "", str(value).casefold())
    wanted = bare(published or "")
    if not wanted:
        return None
    wanted = wanted.removeprefix(bare(prefix)) or wanted
    for name, definition in by_name.items():
        if not name.startswith(prefix + "_") or "_mcp_" in name:
            continue
        own = bare(name.removeprefix(prefix + "_")).removeprefix("tool").removeprefix(bare(prefix))
        if own == wanted.removeprefix("tool").removeprefix(bare(prefix)):
            return name if len(json.dumps(definition)) <= MAX_DIRECT_SCHEMA_CHARS else None
    return None


def activate_discovered_tool_defs(
    visible: list[dict[str, Any]], catalog: list[CatalogEntry], messages,
    *, max_active: int = 8, source_limits: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """Declare recently discovered tools, using only the runtime's own schemas.

    Search results and inspected names select existing registry entries; their
    payloads cannot supply definitions or grant execution permission. This is
    turn-local and bounded, with the same result used for context budgeting.
    """
    if max_active <= 0:
        return list(visible)
    by_name = {entry.name: entry.tool_def for entry in catalog}
    sources = {entry.name:entry.source for entry in catalog}
    source_counts: dict[str,int] = {}
    visible_names = {_def_name(item) for item in visible}
    selected = []
    for message in reversed(messages):
        candidates = _discovered_names(message, by_name)
        for name in candidates:
            if isinstance(name, str) and name in by_name and name not in visible_names and name not in selected:
                source=sources[name]
                if source_limits and source in source_limits and source_counts.get(source,0)>=source_limits[source]:
                    continue
                selected.append(name)
                source_counts[source]=source_counts.get(source,0)+1
                if len(selected) >= max_active:
                    break
        if len(selected) >= max_active:
            break
    return [*visible, *(by_name[name] for name in selected)]


def stable_tool_defs(
    visible: list[dict[str, Any]], catalog: list[CatalogEntry], messages, *,
    seeds=None, max_active: int = 16, source_limits: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    """The tools a chat has discovered, in an order that only grows.

    A local model keeps what it has already read only up to the first change,
    and tool schemas come near the start of its prompt. Moving the latest tool to
    the front made every step re-read the whole conversation. So tools stay in
    the order they were first seen; only when there are too many does one trim
    drop the half used longest ago. ``seeds(query, messages)`` names the tools
    to show for one user message.
    """
    by_name = {entry.name: entry.tool_def for entry in catalog}
    sources = {entry.name: entry.source for entry in catalog}
    shown = {_def_name(item) for item in visible}
    limits = source_limits or {}
    order: list[str] = []
    used: dict[str, int] = {}
    seeded: set[str] = set()
    messages = list(messages)
    asked = [i for i, m in enumerate(messages) if getattr(m, "type", "") in {"human", "user"}]
    recent = set(asked[-MAX_SEEDED_TURNS:])

    def usable(name) -> bool:
        return isinstance(name, str) and name in by_name and name not in shown

    for step, message in enumerate(messages):
        if step in recent and seeds is not None:
            seeded = {name for name in seeds(_message_text(message), messages[:step + 1]) if usable(name)}
            names = [entry.name for entry in catalog if entry.name in seeded]
        else:
            names = []
            per_source: dict[str, int] = {}
            for name in dict.fromkeys(name for name in _discovered_names(message, by_name) if usable(name)):
                source = sources[name]
                if per_source.get(source, 0) >= limits.get(source, max_active):
                    continue
                per_source[source] = per_source.get(source, 0) + 1
                names.append(name)
            names = names[:max(1, max_active // 2)]
        for name in names:
            if name not in order:
                order.append(name)
            used[name] = step
        # A source over its limit lets go of the tool it used longest ago.
        for source, limit in limits.items():
            while True:
                held = [name for name in order if sources[name] == source and name not in seeded]
                if len(held) <= limit:
                    break
                order.remove(min(held, key=lambda name: used[name]))
        if len(order) > max_active:
            newest = sorted(order, key=lambda name: (name in seeded, used[name]), reverse=True)
            keep = set(newest[:max_active // 2])
            order = [name for name in order if name in keep]
    return [*visible, *(by_name[name] for name in order)]


def _message_text(message) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    return "\n".join(str(part.get("text") or "") for part in content or []
                     if isinstance(part, dict) and part.get("type") in {"text", "input_text"})


def _harness_call(name: str) -> dict[str, Any] | None:
    """harness_inspect's query when ``name`` is one of its methods ("Changes.listChanges")."""
    if not re.fullmatch(r"(?:(?:host|client)[./:])?[A-Z][A-Za-z]+[.:/]\w+|[a-z]+[A-Z]\w+", str(name).strip()):
        return None
    from agent.tools.harness import InspectArgs, _directory

    query = InspectArgs(query=str(name).strip()).query
    known = {(row["provider"], item["method"]) for row in _directory()["providers"] for item in row["methods"]}
    return query.model_dump(exclude_none=True) if query and (query.provider, query.method) in known else None


def _already_visible(name: str, described: dict[str, str]) -> dict[str, Any] | None:
    """What to do instead of searching for something that can be called right now."""
    clean = str(name).strip()
    if clean in described:
        return {"name": clean, "callable_now": True, "next_step": f"{clean} is already one of your tools: call it now, do not search for it.",
                "parameters": described[clean]}
    query = _harness_call(clean)
    return {"callable_now": True, "next_step": "That is a harness_inspect method. Call harness_inspect now with this query.",
            "tool": "harness_inspect", "arguments": {"query": query}} if query else None


def build_tool_call_bridge(tools_by_name: dict[str, StructuredTool]) -> StructuredTool:
    def run(name: str, arguments: dict[str, Any], config: RunnableConfig | None = None) -> str:
        tool = tools_by_name.get(name)
        if tool is None and "harness_inspect" in tools_by_name and (query := _harness_call(name)):
            tool, arguments = tools_by_name["harness_inspect"], {"query": {**query, "input": arguments or query.get("input")}}
        if tool is None:
            return _bridge_result({"error": f"Unknown tool '{name}'."})
        from agent.graph.tool_args import coerce_tool_args, repair_tool_args

        arguments = coerce_tool_args(tool, repair_tool_args(tool, arguments))
        try:
            output = tool.invoke(arguments, config=config)
            return _bridge_result({"name": name, "output": output})
        except Exception as exc:
            return _bridge_result({"name": name, "error": f"{type(exc).__name__}: {exc}"})

    return StructuredTool.from_function(
        run,
        name=TOOL_CALL_NAME,
        description="Execute a deferred capability by name with its full arguments.",
        args_schema=ToolCallArgs,
    )


def build_bridge_tools(
    tools: list[StructuredTool],
    catalog: list[CatalogEntry],
) -> list[StructuredTool]:
    tools_by_name = {tool.name: tool for tool in tools}
    deferred = {entry.name for entry in catalog}
    visible = {tool.name: _def_parameters(item) for tool in tools if tool.name not in deferred for item in to_openai_defs([tool])}
    return [
        build_tool_search_bridge(catalog, visible),
        build_tool_describe_bridge(catalog, visible),
        build_tool_call_bridge(tools_by_name),
    ]


def unwrap_bridge_call(name: str, tool_input: Any) -> tuple[str, Any]:
    if name == TOOL_CALL_NAME and isinstance(tool_input, dict):
        inner = str(tool_input.get("name") or "")
        if inner:
            return inner, tool_input.get("arguments") or {}
    return name, tool_input


def to_openai_defs(tools: list[StructuredTool]) -> list[dict[str, Any]]:
    def compact_docs(node):
        if not isinstance(node, dict):
            return node
        result={}
        for key,value in node.items():
            if key=='examples':
                continue
            if key=='description' and isinstance(value,str):
                value=value[:240]
            elif key in {'properties','patternProperties','$defs','definitions','dependentSchemas'} and isinstance(value,dict):
                value={name:compact_docs(schema) for name,schema in value.items()}
            elif key in {'allOf','anyOf','oneOf','prefixItems'} and isinstance(value,list):
                value=[compact_docs(schema) for schema in value]
            elif key in {'items','additionalProperties','unevaluatedProperties','contains','propertyNames','not','if','then','else'}:
                value=compact_docs(value)
            result[key]=value
        return result
    result=[]
    for tool in tools:
        definition=convert_to_openai_tool(tool)
        # Keep every structural constraint and full server-side validation.
        # Long vendor documentation belongs in on-demand references, not every
        # model call containing the operation's argument schema.
        definition['function']['parameters']=compact_docs(definition['function'].get('parameters', {}))
        result.append(definition)
    return result
