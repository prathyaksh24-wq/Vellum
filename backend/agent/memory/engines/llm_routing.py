"""Which LLM the memory engines use, derived from the user's own setup.

Every Vellum user picks a model source at onboarding: a local model through
Ollama, OpenRouter, or their own Claude/OpenAI key. The
memory engines (Hindsight, Honcho) need an LLM to extract facts, so they use
the same source:

- Local users reuse their chat model. A second local model would not fit
  next to it on an 8 GB machine.
- Cloud users get a cheap, fast model on the same provider; engine extraction
  runs on every saved turn, so a flagship model would be costly.
- OpenRouter requests carry ``data_collection: deny``, matching Vellum's chat.

``MEMORY_ENGINE_PROVIDER`` / ``MEMORY_ENGINE_MODEL`` override the choice.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field, replace
from typing import Any

OLLAMA_OPENAI_BASE = "http://127.0.0.1:11434/v1"
OPENROUTER_BASE = "https://openrouter.ai/api/v1"
OPENROUTER_PRIVACY = {"provider": {"data_collection": "deny"}}

# Cheap, fast extraction models per cloud provider (all support JSON / tools).
DEFAULT_CLOUD_MODELS = {
    "openrouter": "google/gemma-3-12b-it",
    "openai": "gpt-5.4-mini",
    "anthropic": "claude-haiku-4-5",
}
SUPPORTED_PROVIDERS = ("ollama", *DEFAULT_CLOUD_MODELS)


@dataclass(frozen=True)
class EngineLLM:
    provider: str
    model: str
    api_key: str = ""
    base_url: str = ""
    extra_body: dict[str, Any] = field(default_factory=dict)
    reason: str = ""

    @property
    def ready(self) -> bool:
        return bool(self.model) and (self.provider == "ollama" or bool(self.api_key))


_EMBEDDING_ONLY = ("embed", "nomic", "bge", "e5-", "minilm")
_MODELS_CACHE: dict[str, tuple[float, list[str] | None]] = {}


def _ollama_models(root: str) -> list[str] | None:
    """Installed Ollama models (cached briefly); None when Ollama can't be asked."""
    import time
    import urllib.request

    cached = _MODELS_CACHE.get(root)
    if cached and time.monotonic() - cached[0] < 60:
        return cached[1]
    try:
        with urllib.request.urlopen(f"{root}/api/tags", timeout=2) as response:  # noqa: S310 - loopback Ollama
            models: list[str] | None = [str(m.get("name") or "") for m in json.loads(response.read()).get("models", [])]
    except Exception:  # noqa: BLE001 - Ollama down: keep the configured choice
        models = None
    _MODELS_CACHE[root] = (time.monotonic(), models)
    return models


def _installed_local_model(wanted: str, configured: str, installed: list[str] | None) -> str:
    """Heal a local model choice that points at a model Ollama doesn't have."""
    if installed is None or not wanted:
        return wanted
    installed = [name for name in installed if not is_shared_alias(name)]
    names = {name for name in installed if name}
    with_latest = lambda name: name if ":" in name else f"{name}:latest"  # noqa: E731
    for candidate in (wanted, configured):
        if candidate and (candidate in names or with_latest(candidate) in names):
            return candidate
    chat_models = [name for name in installed if name and not any(tag in name.lower() for tag in _EMBEDDING_ONLY)]
    return chat_models[0] if chat_models else ""


def memory_engine_llm(settings: Any = None, registry: Any = None, *,
                      installed: list[str] | None = None) -> EngineLLM:
    """Resolve the memory engines' LLM from settings and the active model."""
    if settings is None:
        from agent.config import get_settings

        settings = get_settings()
    if registry is None:
        from agent.llm.providers import get_provider_registry

        registry = get_provider_registry()

    override = str(getattr(settings, "memory_engine_provider", "") or "").strip().casefold()
    model_override = str(getattr(settings, "memory_engine_model", "") or "").strip()
    provider = override or _provider_from_registry(registry, settings)
    if provider not in SUPPORTED_PROVIDERS:
        return EngineLLM(provider=provider, model="", reason=f"{provider} is not supported for memory engines")

    if provider == "ollama":
        active = str(getattr(registry.current_model(), "id", "") or "")
        model = model_override or (active.split("/", 1)[1] if active.startswith("ollama/") else "")
        model = model or str(getattr(settings, "memory_llm_model", "") or "")
        root = str(getattr(settings, "ollama_base_url", "") or "http://127.0.0.1:11434").rstrip("/").removesuffix("/v1")
        base = root + "/v1"
        if not model_override:
            model = _installed_local_model(model, str(getattr(settings, "memory_llm_model", "") or ""),
                                           installed if installed is not None else _ollama_models(root))
        return EngineLLM(provider="ollama", model=model, base_url=base,
                         reason="" if model else "No local model is installed yet")

    key = _secret(getattr(settings, f"{provider}_api_key", None))
    model = model_override or DEFAULT_CLOUD_MODELS[provider]
    base = {"openrouter": OPENROUTER_BASE}.get(provider, "")
    extra = dict(OPENROUTER_PRIVACY) if provider == "openrouter" else {}
    return EngineLLM(provider=provider, model=model, api_key=key, base_url=base, extra_body=extra,
                     reason="" if key else f"Add a {provider} API key to turn on memory engines")


SHARED_ALIAS_PREFIX = "vellum-shared:"


def shared_alias_name(model: str, window: int, batch: int = 1024) -> str:
    import hashlib

    digest = hashlib.sha1(model.encode("utf-8")).hexdigest()[:10]  # noqa: S324 - a name, not security
    return f"{SHARED_ALIAS_PREFIX}{digest}-b{int(batch)}-{int(window)}"


def is_shared_alias(name: str) -> bool:
    return str(name or "").startswith(SHARED_ALIAS_PREFIX)


def _alias_options(name: str) -> tuple[int, int]:
    """(num_ctx, num_batch) a shared alias was made with; (0, 0) for any other model."""
    import re

    match = re.fullmatch(re.escape(SHARED_ALIAS_PREFIX) + r"[0-9a-f]+-b(\d+)-(\d+)", str(name or ""))
    return (int(match[2]), int(match[1])) if match else (0, 0)


def _ollama_post(root: str, path: str, body: dict[str, Any], *, method: str = "POST", timeout: float = 30) -> None:
    import urllib.request

    request = urllib.request.Request(f"{root}{path}", data=json.dumps(body).encode("utf-8"), method=method,
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - loopback Ollama
        response.read()


def with_shared_window(llm: EngineLLM, settings: Any = None) -> EngineLLM:
    """Point the engines at an alias of the local model loaded at chat's window.

    Hindsight and Honcho call Ollama's OpenAI-compatible endpoint, which can't
    set a context size, so Ollama loaded the model a second time at its 4096
    default and threw away chat's prompt cache on every switch. An alias made
    ``FROM`` the model with chat's ``num_ctx`` and ``num_batch`` shares the one loaded copy and
    no disk space. Falls back to the bare model when Ollama can't make it.
    """
    if llm.provider != "ollama" or not llm.model or is_shared_alias(llm.model):
        return llm
    if settings is None:
        from agent.config import get_settings

        settings = get_settings()
    root = (llm.base_url or OLLAMA_OPENAI_BASE).rstrip("/").removesuffix("/v1")
    try:
        from agent.llm.context import local_runner_options

        options = local_runner_options(llm.model, settings)
        alias = shared_alias_name(llm.model, options["num_ctx"], options["num_batch"])
        installed = _ollama_models(root) or []
        if alias not in installed and f"{alias}:latest" not in installed:
            _ollama_post(root, "/api/create", {"model": alias, "from": llm.model,
                                               "parameters": options},
                         timeout=120)
        for stale in installed:
            if is_shared_alias(stale) and stale != alias:
                try:
                    _ollama_post(root, "/api/delete", {"model": stale}, method="DELETE")
                except Exception:  # noqa: BLE001 - an old alias left behind is harmless
                    pass
        _MODELS_CACHE.pop(root, None)
    except Exception:  # noqa: BLE001 - keep the engines working on the bare model
        return llm
    return EngineLLM(provider=llm.provider, model=alias, api_key=llm.api_key, base_url=llm.base_url,
                     extra_body=dict(llm.extra_body), reason=llm.reason)


def behind_chat(llm: EngineLLM, base_url: str) -> EngineLLM:
    """A local model reached through Vellum's gate, so a chat message never waits for memory work."""
    return replace(llm, base_url=base_url) if llm.provider == "ollama" else llm


def _provider_from_registry(registry: Any, settings: Any) -> str:
    try:
        picked = str(registry.picker_provider() or "")
    except Exception:  # noqa: BLE001 - a registry without picker support
        picked = ""
    if picked:
        return picked
    active = str(getattr(registry.current_model(), "id", "") or "")
    if active.startswith("ollama/"):
        return "ollama"
    for provider in ("openrouter", "anthropic", "openai"):
        if _secret(getattr(settings, f"{provider}_api_key", None)):
            return provider
    return "ollama"


def _secret(value: Any) -> str:
    if value is None:
        return ""
    getter = getattr(value, "get_secret_value", None)
    return str(getter() if callable(getter) else value).strip()


# -- per-engine environment ----------------------------------------------------

_HINDSIGHT_PROVIDER = {"ollama": "ollama", "openrouter": "openrouter",
                       "openai": "openai", "anthropic": "anthropic"}


def hindsight_llm_env(llm: EngineLLM) -> dict[str, str]:
    env = {
        "HINDSIGHT_API_LLM_PROVIDER": _HINDSIGHT_PROVIDER[llm.provider],
        "HINDSIGHT_API_LLM_MODEL": llm.model,
    }
    if llm.api_key:
        env["HINDSIGHT_API_LLM_API_KEY"] = llm.api_key
    if llm.base_url:
        env["HINDSIGHT_API_LLM_BASE_URL"] = llm.base_url
    if llm.extra_body:
        env["HINDSIGHT_API_LLM_EXTRA_BODY"] = json.dumps(llm.extra_body)
    if llm.provider == "ollama":
        # Hindsight sends num_batch 512 of its own, over the alias's value, so each of
        # its calls made Ollama reload the model and chat's next call reload it back.
        window, batch = _alias_options(llm.model)
        if window:
            env["HINDSIGHT_API_LLM_OLLAMA_NUM_CTX"] = str(window)
            from agent.llm.routing.adapters import ollama_keep_alive

            env["HINDSIGHT_API_LLM_EXTRA_BODY"] = json.dumps(
                {**llm.extra_body, "keep_alive": ollama_keep_alive(),
                 "options": {"num_ctx": window, "num_batch": batch}})
        # One call at a time, so chat waits for at most one. The startup check gives up
        # before a local model finishes loading, which cancels the load.
        env["HINDSIGHT_API_LLM_MAX_CONCURRENT"] = "1"
        env["HINDSIGHT_API_SKIP_LLM_VERIFICATION"] = "true"
        # A call held back while the user chats keeps its place instead of timing out.
        env["HINDSIGHT_API_LLM_TIMEOUT"] = "3600"
        # Local models cannot produce Hindsight's default 65k-token extraction.
        env["HINDSIGHT_API_RETAIN_MAX_COMPLETION_TOKENS"] = "16000"
    return env


# Same feature keys as the Docker setup in docker-compose.yml (x-honcho-environment).
# Note the double underscore before MODEL_CONFIG for dialectic levels.
_HONCHO_PREFIXES = (
    "DERIVER_MODEL_CONFIG__",
    "SUMMARY_MODEL_CONFIG__",
    # Unconfigured modules fall back to OpenAI with no key, so set them all.
    "PEER_CARD_MODEL_CONFIG__",
    "DREAM_DEDUCTION_MODEL_CONFIG__",
    "DREAM_INDUCTION_MODEL_CONFIG__",
    *(f"DIALECTIC_LEVELS__{level}__MODEL_CONFIG__" for level in ("minimal", "low", "medium", "high", "max")),
)


def honcho_llm_env(llm: EngineLLM) -> dict[str, str]:
    """Honcho transports: openai (also any OpenAI-compatible URL) and anthropic."""
    transport = {"anthropic": "anthropic"}.get(llm.provider, "openai")
    env: dict[str, str] = {}
    if transport == "anthropic":
        env["LLM_ANTHROPIC_API_KEY"] = llm.api_key
    else:
        env["LLM_OPENAI_API_KEY"] = llm.api_key or "ollama-local"
    extra = dict(llm.extra_body)
    if llm.provider == "ollama":
        extra["reasoning_effort"] = "none"  # as in the Docker setup; thinking stalls small models
    for prefix in _HONCHO_PREFIXES:
        env[prefix + "TRANSPORT"] = transport
        env[prefix + "MODEL"] = llm.model
        if transport == "openai" and llm.base_url:
            env[prefix + "OVERRIDES__BASE_URL"] = llm.base_url
        if extra:
            env[prefix + "OVERRIDES__PROVIDER_PARAMS"] = json.dumps({"extra_body": extra})
    return env
