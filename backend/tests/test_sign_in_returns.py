from hashlib import sha256

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from agent.llm.providers import _humanize_ollama_model
from agent.plugins.google_workspace_api import receive_callback
from agent.plugins.sign_in_returns import SignInReturnMiddleware, _returned, router


@pytest.mark.parametrize("path", ["/", "/api/plugins/spotify/oauth/callback", "/api/plugins/google-calendar/oauth/callback",
                                  "/api/x/oauth/callback/xapi", "/api/accounts/callback/google"])
def test_callback_marks_its_own_sign_in_returned(path):
    _returned.clear()
    app = FastAPI()
    app.add_middleware(SignInReturnMiddleware)
    app.include_router(router, prefix="/api")
    app.get(path)(lambda: {})
    client = TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000))
    key = sha256(("s" * 43).encode()).hexdigest()
    ask = lambda: client.get("/api/plugins/sign-in/returned?key=" + key).json()
    assert ask() == {"returned": False}
    client.get("/elsewhere?state=" + "s" * 43)
    client.get(path + "?state=" + "t" * 43)
    assert ask() == {"returned": False}
    client.get(path + "?state=" + "s" * 43 + "&error=access_denied")
    assert ask() == {"returned": True}


def test_google_does_not_open_a_second_vellum_in_the_browser(monkeypatch):
    class Service:
        def receive_callback(self, **_):
            return "http://127.0.0.1:5184/page?desktop=1", {"flow_id": "f", "status": "connected"}
    monkeypatch.setattr("agent.plugins.google_workspace_api.google_service", Service)
    page = receive_callback("code", "state")
    assert page.status_code == 200 and b"Returning to Vellum" in page.body


@pytest.mark.parametrize(("name", "label"), [
    ("hf.co/unsloth/gemma-4-12b-it-GGUF:UD-Q5_K_XL", "Gemma 4 12B (5-bit)"),
    ("hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:IQ4_XS", "Llama 3.2 3B Instruct (4-bit)"),
    ("gemma4:12b", "Gemma 4 12B (Local)"),
])
def test_local_model_names_are_short(name, label):
    assert _humanize_ollama_model(name, {}) == label
