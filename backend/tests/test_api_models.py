"""Smoke tests for GET /api/models and POST /api/settings/active-model."""

from __future__ import annotations

import os

import pytest
from fastapi.testclient import TestClient

from agent import api as api_mod
from agent.llm import providers as providers_mod


@pytest.fixture(autouse=True)
def _reset_registry():
    """The provider registry is cached via lru_cache; reset between tests
    so changes don't leak between cases."""
    providers_mod.get_provider_registry.cache_clear()
    yield
    providers_mod.get_provider_registry.cache_clear()


@pytest.fixture
def client(monkeypatch):
    # Prevent the real LazyAgent from being touched: stub aclose so the
    # active-model switch doesn't try to close a real async sqlite handle.
    async def fake_aclose():
        return None

    monkeypatch.setattr(api_mod.agent, "aclose", fake_aclose)
    return TestClient(api_mod.app)


def test_list_models_returns_catalog(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(providers_mod, "configured_provider_keys", lambda: {"openrouter": True, "openai": True})
    providers_mod.get_provider_registry().select_picker_provider("openrouter")
    r = client.get("/api/models")
    assert r.status_code == 200
    body = r.json()
    assert "active" in body and "groups" in body and "models" in body
    ids = {m["id"] for m in body["models"]}
    assert body["model_provider"] == "openrouter"
    assert all(not model_id.startswith("ollama/") for model_id in ids)
    # The selected OpenRouter source exposes the reviewed cloud catalog.
    assert "google/gemma-4-31b-it" in ids
    assert "anthropic/claude-opus-4.7" in ids
    assert "openai/gpt-5.5" in ids
    assert {
        "openai/gpt-5.6-sol",
        "openai/gpt-5.6-terra",
        "openai/gpt-5.6-luna",
        "anthropic/claude-opus-5",
        "moonshotai/kimi-k3",
        "deepseek/deepseek-v4-flash-0731",
    }.issubset(ids)


def test_set_active_model_by_id(client: TestClient) -> None:
    r = client.post("/api/settings/active-model", json={"model": "openai/gpt-5.5"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["id"] == "openai/gpt-5.5"
    assert body["provider"] == "openai"
    assert body["open_weights"] is False
    # Verify it stuck on the registry
    assert providers_mod.get_provider_registry().current_model().id == "openai/gpt-5.5"


def test_set_active_model_by_label(client: TestClient) -> None:
    r = client.post("/api/settings/active-model", json={"model": "Kimi K2.6"})
    assert r.status_code == 200
    body = r.json()
    assert body["id"] == "moonshotai/kimi-k2.6"


def test_set_active_model_accepts_legacy_picker_id(client: TestClient) -> None:
    r = client.post("/api/settings/active-model", json={"model": "deepseek/deepseek-chat"})
    assert r.status_code == 200
    assert r.json()["id"] == "deepseek/deepseek-v4-pro"


def test_set_active_model_unknown_returns_400(client: TestClient) -> None:
    r = client.post("/api/settings/active-model", json={"model": "nope/nothing"})
    assert r.status_code == 400


def test_set_active_model_returns_active_on_models_endpoint(client: TestClient) -> None:
    client.post("/api/settings/active-model", json={"model": "deepseek/deepseek-v4-flash"})
    body = client.get("/api/models").json()
    assert body["active"]["id"] == "deepseek/deepseek-v4-flash"


def test_provider_credential_write_rolls_back_file_and_environment(monkeypatch, tmp_path) -> None:
    env_path = tmp_path / ".env"
    env_path.write_text("OPENAI_API_KEY=old-value\nUNCHANGED=yes\n", encoding="utf-8")
    monkeypatch.setattr(api_mod, "_env_path", lambda: env_path)
    monkeypatch.setenv("OPENAI_API_KEY", "old-value")
    calls = 0

    def reset_runtime():
        nonlocal calls
        calls += 1
        if calls == 1:
            raise RuntimeError("reset failed")

    monkeypatch.setattr(api_mod, "reset_routing_runtime", reset_runtime)

    with pytest.raises(RuntimeError, match="reset failed"):
        api_mod._write_provider_credential("openai", "new-secret")

    assert env_path.read_text(encoding="utf-8") == "OPENAI_API_KEY=old-value\nUNCHANGED=yes\n"
    assert os.environ["OPENAI_API_KEY"] == "old-value"
    assert "new-secret" not in env_path.read_text(encoding="utf-8")


def test_local_picker_follows_whatever_model_ollama_has(monkeypatch) -> None:
    """Removing one local model and installing another switches Vellum to it."""
    from agent.memory.engines.llm_routing import memory_engine_llm

    def entry(name: str, capabilities: tuple[str, ...]) -> providers_mod.ModelEntry:
        return providers_mod.ModelEntry(
            f"ollama/{name}", name, "ollama", 32_768, "flagship", True,
            capabilities=capabilities, tool_calling_compatibility="compatible",
        )

    embedder = entry("embeddinggemma-2:270m-q8_0-text", ("embedding",))
    installed = [entry("gemma4:12b", ("completion", "tools")), embedder]
    monkeypatch.setattr(
        providers_mod, "discover_ollama_models",
        lambda _url: providers_mod.LocalModelInventory(reachable=True, models=tuple(installed)),
    )
    registry = providers_mod.get_provider_registry()
    assert registry.select_picker_provider("ollama").id == "ollama/gemma4:12b"

    for swapped in ("qwen3.5:9b", "llama3.3:8b"):
        installed[:] = [entry(swapped, ("completion", "tools")), embedder]
        registry.refresh_local_models(force=True)
        assert registry.current_model().id == f"ollama/{swapped}"
        assert [m.id for m in registry.list_picker_models("ollama")] == [f"ollama/{swapped}"]
        assert memory_engine_llm(registry=registry, installed=[swapped, embedder.id[7:]]).model == swapped


def test_models_lists_every_source_without_changing_the_default(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr(providers_mod, "configured_provider_keys", lambda: {"openrouter": True, "openai": True})
    registry = providers_mod.get_provider_registry()
    registry.select_picker_provider("openrouter")
    before = registry.current_model().id
    body = client.get("/api/models").json()
    assert set(body["sources"]) == {"ollama", "openrouter", "openai"}
    assert {m["id"] for m in body["sources"]["openrouter"]} == {m["id"] for m in body["models"]}
    assert all(m["provider"] == "openai" for m in body["sources"]["openai"])
    assert body["source_defaults"]["openai"] in {m["id"] for m in body["sources"]["openai"]}
    assert registry.current_model().id == before and registry.picker_provider() == "openrouter"
