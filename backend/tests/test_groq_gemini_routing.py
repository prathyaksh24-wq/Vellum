from __future__ import annotations

from types import SimpleNamespace

import pytest

from agent.llm import providers
from agent.llm.routing.adapters import OpenAICompatibleAdapter, classify_provider_exception
from agent.llm.routing.models import FailureKind, provider_for_model
from agent.privacy.disclosure import DestinationPolicy


def test_model_prefixes_route_to_their_provider():
    assert provider_for_model("groq/openai/gpt-oss-120b") == "groq"
    assert provider_for_model("gemini/gemini-2.5-flash") == "gemini"
    assert provider_for_model("openai/gpt-5.6-sol") == "openrouter"
    assert provider_for_model("ollama/gemma4:12b") == "ollama"


def test_openai_compatible_adapter_strips_prefix(monkeypatch):
    captured = {}
    import agent.llm.routing.adapters as adapters
    monkeypatch.setattr(adapters, "_reasoning_chat_openai", lambda **kw: captured.update(kw) or "model")
    adapter = OpenAICompatibleAdapter(provider="groq", base_url="https://api.groq.com/openai/v1")
    adapter.build_model(target=SimpleNamespace(model="groq/openai/gpt-oss-120b"), secret="k", temperature=0.2)
    assert captured["model"] == "openai/gpt-oss-120b"
    assert captured["base_url"] == "https://api.groq.com/openai/v1"


def test_groq_needs_key_and_zdr(monkeypatch):
    settings = SimpleNamespace(groq_api_key="k", groq_zdr_enabled=False)
    monkeypatch.setattr(providers, "get_settings", lambda: settings)
    assert providers.groq_ready() is False
    settings.groq_zdr_enabled = True
    assert providers.groq_ready() is True
    assert "groq" in providers.PICKER_PROVIDERS and "google" in providers.PICKER_PROVIDERS


def test_training_destination_only_when_accepted():
    with pytest.raises(ValueError):
        DestinationPolicy(name="gemini", endpoint="https://x", approved_models=frozenset({"gemini/a"}),
                          data_collection="allow", zdr=False, prompt_logging=True, response_caching=False)
    accepted = DestinationPolicy(name="gemini", endpoint="https://x", approved_models=frozenset({"gemini/a"}),
                                 data_collection="allow", zdr=False, prompt_logging=True, response_caching=False,
                                 training_accepted=True)
    assert accepted.training_accepted is True


def test_tokens_per_minute_413_explains_the_plan_limit():
    class TooLarge(Exception):
        status_code = 413

    failure = classify_provider_exception(TooLarge("Request too large ... tokens per minute (TPM): Limit 8000"))
    assert failure.kind == FailureKind.plan_exhausted
    assert "tokens-per-minute" in failure.summary


def test_gemini_models_are_labelled_with_the_training_notice(monkeypatch):
    from agent.llm import gemini_catalog
    monkeypatch.setattr(gemini_catalog, "live_model_ids", lambda: ("gemini/gemini-2.5-flash",))
    models = gemini_catalog.live_gemini_models(providers.ModelEntry)
    assert models[0].provider == "gemini"
    assert gemini_catalog.TRAINING_NOTICE in models[0].label
