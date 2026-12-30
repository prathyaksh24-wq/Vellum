"""Optional transcript cleanup by a text model, under Vellum's privacy rules.

The prompt follows T3 Code (MIT, see T3_LICENSE.txt). Audio is never sent.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import replace

from agent.contracts.speech import DEFAULT_CLEANUP_PROMPT, CleanupRequest, CleanupResult, NamedModel, NamedModels
from agent.voice.speech_cloud import blocked_reason
from agent.voice.speech_text import corrector, vocabulary

_LOG = logging.getLogger(__name__)
_MASK = re.compile(r"\[[A-Z][A-Z_]*_\d+\]")


def _routes() -> tuple[object, dict]:
    from agent.config import get_settings
    from agent.llm.providers import get_provider_registry
    from agent.memory.engines import llm_routing as routing

    settings, registry = get_settings(), get_provider_registry()
    base = routing.memory_engine_llm(settings, registry)
    routes = {}

    def add(route):
        if route.ready:
            routes.setdefault(f"{route.provider}:{route.model}", route)

    add(base)
    active = str(getattr(registry.current_model(), "id", "") or "")
    if base.provider != "ollama" and active and not active.startswith("ollama/"):
        add(replace(base, model=active.removeprefix(base.provider + "/") if base.provider != "openrouter" else active))
    root = str(getattr(settings, "ollama_base_url", "") or "http://127.0.0.1:11434").rstrip("/").removesuffix("/v1")
    for name in routing._ollama_models(root) or []:
        if name and not routing.is_shared_alias(name) and not any(tag in name.lower() for tag in routing._EMBEDDING_ONLY):
            add(routing.EngineLLM(provider="ollama", model=name, base_url=root + "/v1"))
    return base, routes


def cleanup_models() -> NamedModels:
    base, routes = _routes()
    return NamedModels(default=f"{base.provider}:{base.model}" if base.ready else "",
                       models=[NamedModel(id=key, name=r.model, local=r.provider == "ollama") for key, r in routes.items()])


def _system(prefs) -> str:
    text = (prefs.cleanup_instructions.strip() if prefs.cleanup_mode == "custom" else "") or DEFAULT_CLEANUP_PROMPT
    if prefs.correction_cue:
        text += (f"\n\nCorrection cue: {json.dumps(prefs.correction_cue, ensure_ascii=False)}. Only when this cue clearly marks a spoken "
                 "self-correction, apply the correction the speaker made and omit the cue from the result. The correction may revise, "
                 "add to, or retract earlier speech. Preserve everything else. If the cue is an intended part of the sentence, keep it.")
    return text + ("\n\nThe transcript will be inserted between composer_before and composer_after. Use that draft to resolve ambiguity "
                   "and likely recognition errors. Do not invent content, change clear speech, or include existing composer text. "
                   "Keep masked values such as [PERSON_1] exactly as written.\n"
                   'Reply with JSON only: {"transcription": "..."}')


def clean(request: CleanupRequest, prefs, *, route=None, ask=None, privacy_mode: str | None = None) -> CleanupResult:
    raw = request.transcript
    keep = lambda status, detail="": CleanupResult(text=raw, status=status, detail=detail)
    if not prefs.cleanup_enabled or not raw.strip():
        return keep("off")
    try:
        if route is None:
            base, routes = _routes()
            route = routes.get(prefs.cleanup_model) if prefs.cleanup_model else base
        if route is None or not route.ready:
            return keep("unavailable", "The cleanup model is unavailable.")
        if len(raw) > (3000 if route.provider == "ollama" else 7000):
            return keep("unavailable", "This transcript is too long to clean up.")
        parts = {"transcript": raw, "composer_before": request.before[-1500:], "composer_after": request.after[:800]}
        masks: dict[str, str] = {}
        if route.provider != "ollama":
            if privacy_mode is None:
                from agent.config import get_settings
                privacy_mode = get_settings().privacy_mode
            if blocked_reason(privacy_mode):
                return keep("withheld", "Your privacy setting keeps this transcript on this computer.")
            from agent.conversations.next_prompt import _protect
            # One pass keeps masks consistent across the three parts.
            marker = "\n\n§§§\n\n"
            protected = _protect(marker.join(v.replace("§§§", "") for v in parts.values()))
            if protected is None:
                return keep("withheld", "This transcript looks sensitive, so it was kept as spoken.")
            pieces = protected[0].split("§§§")
            if len(pieces) != 3:
                return keep("withheld")
            parts, masks = dict(zip(parts, (p.strip() for p in pieces))), protected[1]
        if ask is None:
            from agent.memory.learner import ask_model
            ask = lambda system, prompt: ask_model(system, prompt, timeout=45.0, llm=route)
        answer = ask(_system(prefs), json.dumps(parts, ensure_ascii=False))
        found = re.search(r"\{.*\}", str(answer or ""), re.S)
        text = json.loads(found.group(0)).get("transcription") if found else None
    except Exception as exc:  # noqa: BLE001 - cleanup is optional; the transcript stands
        _LOG.info("Transcript cleanup unavailable: %s", type(exc).__name__)
        return keep("unavailable", "Cleanup failed, so the transcript was kept as spoken.")
    if not isinstance(text, str) or not text.strip():
        return keep("unavailable", "Cleanup returned nothing, so the transcript was kept as spoken.")
    if masks and any(token not in masks for token in _MASK.findall(text)):
        return keep("unavailable", "Cleanup changed protected details, so the transcript was kept as spoken.")
    if prefs.cleanup_mode == "default" and len(text) > len(raw) * 2 + 80:
        return keep("unavailable", "Cleanup added too much, so the transcript was kept as spoken.")
    text = _MASK.sub(lambda m: masks.get(m.group(0), m.group(0)), text.strip())
    entries = vocabulary(prefs.dictionary, prefs.dictionary_aliases, prefs.shared_dictionary)
    return CleanupResult(text=corrector(entries, fuzzy=False)(text), status="ready")
