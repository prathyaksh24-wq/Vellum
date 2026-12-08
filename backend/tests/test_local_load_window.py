"""Every local Ollama call loads the model at one context size, so Ollama never reloads it."""
import json
from types import SimpleNamespace

from agent.llm import context_sizing
from agent.llm.context import local_load_window
from agent.memory.engines import llm_routing
from agent.memory.engines.llm_routing import EngineLLM, shared_alias_name, with_shared_window


def _settings(**keys):
    return SimpleNamespace(main_context_length=keys.get("main"), memory_llm_model="qwen3.5:9b")


def test_load_window_is_chats_window_capped_by_the_model(monkeypatch):
    monkeypatch.setattr(context_sizing, "local_window", lambda model, settings: 65536)
    assert local_load_window("qwen3.5:9b", _settings(), model_limit=262144) == 65536
    assert local_load_window("ollama/qwen3.5:9b", _settings(main=32768), model_limit=262144) == 32768
    assert local_load_window("qwen3.5:9b", _settings(), model_limit=40960) == 40960


def test_memory_calls_ask_for_the_same_window(monkeypatch):
    from agent.memory import local_llm

    monkeypatch.setattr("agent.llm.context.local_load_window", lambda model, settings: 65536)
    body = json.loads(local_llm._body("s", "p", model="qwen3.5:9b", json_mode=False, stream=False, max_tokens=9))
    assert body["options"]["num_ctx"] == 65536


def test_every_local_call_sends_chats_batch_size(monkeypatch):
    """Ollama reloads a model when num_batch changes, so background calls match chat's."""
    from agent.llm.context import local_runner_options
    from agent.memory import local_llm

    monkeypatch.setattr("agent.llm.context.local_load_window", lambda model, settings: 65536)
    settings = SimpleNamespace(ollama_batch_size=1024)
    assert local_runner_options("qwen3.5:9b", settings) == {"num_ctx": 65536, "num_batch": 1024}
    monkeypatch.setattr("agent.config.get_settings", lambda: settings)
    body = json.loads(local_llm._body("s", "p", model="qwen3.5:9b", json_mode=False, stream=False, max_tokens=9))
    assert body["options"]["num_batch"] == 1024


class FakeOllama:
    def __init__(self, installed, fail=False):
        self.installed, self.fail, self.calls = list(installed), fail, []

    def models(self, root):
        return list(self.installed)

    def post(self, root, path, body, *, method="POST", timeout=30):
        self.calls.append((path, body))
        if self.fail:
            raise OSError("ollama down")


def _patch(monkeypatch, fake, window=65536):
    monkeypatch.setattr(llm_routing, "_ollama_models", fake.models)
    monkeypatch.setattr(llm_routing, "_ollama_post", fake.post)
    monkeypatch.setattr("agent.llm.context.local_load_window", lambda model, settings: window)


LOCAL = EngineLLM(provider="ollama", model="qwen3.5:9b", base_url="http://127.0.0.1:11434/v1")


def test_engines_get_an_alias_loaded_at_chats_window(monkeypatch):
    alias = shared_alias_name("qwen3.5:9b", 65536)
    old = shared_alias_name("gemma4:12b", 32768)
    fake = FakeOllama(["qwen3.5:9b", old])
    _patch(monkeypatch, fake)
    llm = with_shared_window(LOCAL, settings=SimpleNamespace())
    assert llm.model == alias and alias.startswith("vellum-shared:") and alias.endswith("-65536")
    assert fake.calls[0] == ("/api/create", {"model": alias, "from": "qwen3.5:9b", "parameters": {"num_ctx": 65536, "num_batch": 1024}})
    assert fake.calls[1] == ("/api/delete", {"model": old})
    assert llm_routing.hindsight_llm_env(llm)["HINDSIGHT_API_LLM_MODEL"] == alias


def test_an_existing_alias_is_reused_and_failures_keep_the_bare_model(monkeypatch):
    alias = shared_alias_name("qwen3.5:9b", 65536)
    fake = FakeOllama(["qwen3.5:9b", alias])
    _patch(monkeypatch, fake)
    assert with_shared_window(LOCAL, settings=SimpleNamespace()).model == alias
    assert fake.calls == []
    broken = FakeOllama(["qwen3.5:9b"], fail=True)
    _patch(monkeypatch, broken)
    assert with_shared_window(LOCAL, settings=SimpleNamespace()).model == "qwen3.5:9b"


def test_cloud_engines_are_untouched_and_aliases_are_never_picked(monkeypatch):
    cloud = EngineLLM(provider="openrouter", model="google/gemma-3-12b-it", api_key="k")
    assert with_shared_window(cloud) is cloud
    alias = shared_alias_name("qwen3.5:9b", 65536)
    assert llm_routing._installed_local_model("gone:1b", "", [alias, "qwen3.5:9b"]) == "qwen3.5:9b"
    assert llm_routing._installed_local_model("gone:1b", "", [alias]) == ""


def test_model_picker_hides_engine_aliases(monkeypatch):
    from agent.llm import providers

    alias = shared_alias_name("qwen3.5:9b", 65536)

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"models": [{"name": "qwen3.5:9b"}, {"name": alias}]}

    monkeypatch.setattr(providers.httpx, "get", lambda *a, **k: Response())
    monkeypatch.setattr(providers, "_show_ollama_model", lambda base, name: (32768, (), None))
    inventory = providers.discover_ollama_models("http://127.0.0.1:11434")
    assert [m.id for m in inventory.models] == ["ollama/qwen3.5:9b"]


def test_every_local_call_keeps_the_model_loaded_like_a_cloud_cache_ttl(monkeypatch):
    from agent.llm.routing import adapters
    from agent.llm.routing.models import FallbackTarget
    from agent.memory import local_llm

    monkeypatch.setattr(adapters, "ollama_keep_alive", lambda: "1h")
    chat = adapters.OllamaAdapter(base_url="http://127.0.0.1:11434").build_model(
        target=FallbackTarget(provider="ollama", model="ollama/qwen3.5:9b"), secret="", temperature=0)
    assert chat.keep_alive == "1h"
    monkeypatch.setattr("agent.llm.context.local_load_window", lambda model, settings: 65536)
    body = json.loads(local_llm._body("s", "p", model="qwen3.5:9b", json_mode=False, stream=False, max_tokens=9))
    assert body["keep_alive"] == "1h"
