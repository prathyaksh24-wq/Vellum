from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache
import os
from typing import Any

from agent.config import get_settings
from agent.llm.routing.adapters import OllamaAdapter, OpenAICompatibleAdapter, OpenRouterAdapter
from agent.llm.gemini_catalog import GEMINI_BASE_URL, live_model_ids as live_gemini_ids
from agent.llm.providers import GROQ_MODELS, groq_ready
from agent.llm.routing.chat_model import RoutedChatModel
from agent.llm.routing.engine import RoutingEngine
from agent.llm.routing.models import FallbackTarget
from agent.llm.routing.pool import CredentialPool
from agent.llm.routing.secrets import KeyringBackend, SecretResolver
from agent.llm.routing.store import RoutingStore
from agent.privacy.disclosure import (
    DestinationPolicy,
    DisclosureBroker,
    DisclosureGrantStore,
    DisclosureModelAdapter,
    DisclosurePolicy,
    ProtectionMode,
)



@dataclass(frozen=True)
class RoutingRuntime:
    store: RoutingStore
    secrets: SecretResolver
    pool: CredentialPool
    broker: DisclosureBroker
    engine: RoutingEngine
    chat_model: RoutedChatModel


def _active_model() -> str:
    from agent.llm.providers import get_provider_registry

    return get_provider_registry().current_model().id


def build_routing_runtime(
    *,
    settings: Any | None = None,
    keyring_backend: KeyringBackend | None = None,
    fingerprint_salt: bytes | None = None,
) -> RoutingRuntime:
    settings = settings or get_settings()
    store = RoutingStore(settings.llm_routing_db_path)
    resolver = SecretResolver(
        store,
        keyring_backend,
        service=settings.llm_routing_keyring_service,
        fingerprint_salt=fingerprint_salt,
    )
    resolver.reconcile_environment({"openrouter": "OPENROUTER_API_KEY", "groq": "GROQ_API_KEY",
                                    "gemini": "GOOGLE_API_KEY"})
    resolver.reconcile_borrowed("ollama", "local-runtime", "ollama-local")
    borrowed = {
        "openrouter": ("OPENROUTER_API_KEY", getattr(settings, "openrouter_api_key", None)),
        "groq": ("GROQ_API_KEY", getattr(settings, "groq_api_key", None)),
        "gemini": ("GOOGLE_API_KEY", getattr(settings, "google_api_key", None)),
    }
    for provider, (variable, value) in borrowed.items():
        if value and not os.environ.get(variable):
            resolver.reconcile_borrowed(provider, variable, value)

    if not store.fallbacks_initialized() and getattr(settings, "fallback_model", ""):
        store.replace_fallbacks(
            [FallbackTarget(provider="openrouter", model=settings.fallback_model)]
        )

    pool = CredentialPool(store)
    approved_models = set(settings.reviewed_openrouter_models)
    configured_models = {
        model
        for model in (
            settings.primary_model,
            settings.fallback_model,
            settings.fast_model,
            settings.cloud_escalation_model,
        )
        if model
    }
    unreviewed_models = {
        model
        for model in configured_models - approved_models
        if not model.casefold().startswith("ollama/")
    }
    if unreviewed_models:
        raise ValueError(
            "configured model is outside OPENROUTER_MODEL_ALLOWLIST: "
            + ", ".join(sorted(unreviewed_models))
        )
    groq_on = groq_ready(settings)
    gemini_ids = live_gemini_ids() if getattr(settings, "google_api_key", None) else ()
    broker = DisclosureBroker(
        policy=DisclosurePolicy(
            mode=ProtectionMode(settings.privacy_mode),
            receipt_path=settings.privacy_receipt_path,
            destinations={
                "openrouter": DestinationPolicy(
                    name="openrouter",
                    endpoint=settings.openrouter_base_url,
                    approved_models=frozenset(approved_models),
                    data_collection="deny",
                    zdr=True,
                    prompt_logging=False,
                    response_caching=False,
                ),
                **({"groq": DestinationPolicy(
                    name="groq",
                    endpoint=getattr(settings, "groq_base_url", "https://api.groq.com/openai/v1"),
                    approved_models=frozenset(entry.id for entry in GROQ_MODELS),
                    data_collection="deny",
                    zdr=True,
                    prompt_logging=False,
                    response_caching=False,
                )} if groq_on else {}),
                **({"gemini": DestinationPolicy(
                    name="gemini",
                    endpoint=GEMINI_BASE_URL,
                    approved_models=frozenset(gemini_ids),
                    data_collection="allow",
                    zdr=False,
                    prompt_logging=True,
                    response_caching=False,
                    training_accepted=True,
                )} if gemini_ids else {}),
            },
        ),
        grant_store=DisclosureGrantStore(
            settings.privacy_receipt_path.with_name("disclosure-grants.db")
        ),
    )
    engine = RoutingEngine(
        store=store,
        pool=pool,
        secret_resolver=resolver,
        adapters={
            "ollama": OllamaAdapter(
                base_url=getattr(settings, "ollama_base_url", "http://127.0.0.1:11434"),
                request_timeout=getattr(settings, "ollama_request_timeout_seconds", 300.0),
                # Transport ceiling only: each request's window comes from its budget.
                context_length=(settings.ollama_context_length
                                if "ollama_context_length" in getattr(settings, "model_fields_set", set())
                                else 262144),
                batch_size=getattr(settings, "ollama_batch_size", 1024),
            ),
            "openrouter": DisclosureModelAdapter(
                adapter=OpenRouterAdapter(
                    base_url=settings.openrouter_base_url,
                    reviewed_providers=settings.reviewed_openrouter_providers,
                    request_timeout=getattr(settings, "llm_request_timeout_seconds", 30.0),
                ),
                broker=broker,
            ),
            **({"groq": DisclosureModelAdapter(
                adapter=OpenAICompatibleAdapter(provider="groq", base_url=getattr(settings, "groq_base_url", "https://api.groq.com/openai/v1"),
                                                request_timeout=getattr(settings, "llm_request_timeout_seconds", 30.0)),
                broker=broker,
            )} if groq_on else {}),
            **({"gemini": DisclosureModelAdapter(
                adapter=OpenAICompatibleAdapter(provider="gemini", base_url=GEMINI_BASE_URL,
                                                request_timeout=getattr(settings, "llm_request_timeout_seconds", 30.0)),
                broker=broker,
            )} if gemini_ids else {}),
        },
        max_targets=settings.llm_routing_max_targets,
        max_transient_retries=settings.llm_routing_max_transient_retries,
    )
    chat_model = RoutedChatModel(engine=engine, primary_model_resolver=_active_model)
    return RoutingRuntime(store, resolver, pool, broker, engine, chat_model)


@lru_cache(maxsize=1)
def get_routing_runtime() -> RoutingRuntime:
    return build_routing_runtime()


MAIN_AGENT_MAX_OUTPUT_TOKENS = 8192


def get_routed_chat_model(model: str | None = None, reasoning_mode: Any = None, *, context_role: str = "specialist") -> RoutedChatModel:
    from agent.profiles.execution import get_profile_execution
    execution = get_profile_execution()
    if execution is not None:
        model = execution.model_id or model
        reasoning_mode = execution.reasoning_mode or reasoning_mode
    routed = get_routing_runtime().chat_model
    updates: dict[str, Any] = {"context_role": context_role}
    if context_role == "main":
        # One reply carries whole tool arguments, such as a plugin file the agent
        # writes. The 2048-token default cut those off mid-file.
        updates["max_tokens"] = MAIN_AGENT_MAX_OUTPUT_TOKENS
    if model is not None:
        updates["primary_model_resolver"] = lambda: model
    if reasoning_mode is not None:
        updates["reasoning_mode"] = reasoning_mode
    if not updates:
        return routed
    return routed.model_copy(update=updates, deep=False)


def reset_routing_runtime() -> None:
    get_routing_runtime.cache_clear()
