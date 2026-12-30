import base64
import hashlib
import io
import json
import zipfile
from types import SimpleNamespace

import httpx
import pytest

from agent.contracts.speech import ReadAloudRequest
from agent.voice import speech as speech_module
from agent.voice.history import DictationStore
from agent.voice.read_aloud import CATALOG, ReadAloud, files_of, host_runtime
from agent.voice.speech import SpeechService
from agent.voice.speech_cloud import CloudSpeech
from agent.voice.speech_models import SpeechError, SpeechModelStore

MODEL = b"voice-model" * 500


def pinned(name, body):
    return {"id": "test/repo", "revision": "r", "filename": name, "size": len(body), "sha256": hashlib.sha256(body).hexdigest()}


class Voice:
    alive = True

    def __init__(self, library):
        self.library, self.calls = library, []

    def speak(self, lines, language, options, clip):
        self.calls.append((lines, options))
        return bytes(480), 24000

    def close(self):
        self.alive = False


@pytest.fixture
def env(tmp_path):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr("libs/engine.dll", b"engine")
    archive = buffer.getvalue()
    bodies = {"engine.zip": archive, "one.gguf": MODEL}
    files = SpeechModelStore(tmp_path / "ra" / "models",
                             transport=httpx.MockTransport(lambda r: httpx.Response(200, content=bodies[r.url.path.rsplit("/", 1)[1]])))
    sent, voices = [], []

    def cloud(request):
        sent.append(request)
        path = request.url.path
        if path.endswith("/models"):
            return httpx.Response(200, json={"data": [{"id": "acme/tts", "name": "Acme", "supported_voices": ["ada", "bo"]}]})
        if path.endswith("/tts/voices"):
            return httpx.Response(200, json={"voices": [{"voice_id": "eve"}]})
        if path.endswith("/audio/speech"):
            return httpx.Response(200, content=bytes(960), headers={"content-type": "audio/pcm;rate=24000"})
        if "text-to-speech" in path:
            return httpx.Response(200, content=b"ID3audio", headers={"content-type": "audio/mpeg"})
        return httpx.Response(200, content=bytes(960))

    def load(library, path, backend, extra):
        voices.append(Voice(library))
        return voices[-1]

    store = DictationStore(tmp_path / "d.db")
    settings = SimpleNamespace(voice_enabled=True, dictation_enabled=True, privacy_mode="protect_for_me")
    hosted = CloudSpeech(key=lambda p: "key", transport=httpx.MockTransport(cloud))
    model = {"id": "one", "name": "One", "file": pinned("one.gguf", MODEL), "appliesSpeed": True,
             "voices": [{"id": "a"}, {"id": "b", "name": "Bee"}], "languages": ["en"], "recommended": True}
    reader = ReadAloud(lambda: store, lambda: settings, hosted, tmp_path / "ra", files=files, catalog={"one": model}, load=load,
                       runtime={**pinned("engine.zip", archive), "url": "https://example.test/engine.zip",
                                "library": "libs/engine.dll", "backend": "cpu"})
    service = SpeechService(lambda: store, SpeechModelStore(tmp_path / "m"), cloud=hosted, settings=settings,
                            supported=True, devices=lambda: [], read_aloud=reader)
    yield SimpleNamespace(store=store, settings=settings, reader=reader, service=service, sent=sent, voices=voices, root=tmp_path)
    service.close()


def say(env, provider, text="Hello there.", screen=""):
    return env.reader.speak(ReadAloudRequest(provider=provider, text=text, screen=screen))


def finish(env):
    job = env.reader._job
    if job:
        job.thread.join(5)


def test_catalog_entries_are_complete():
    assert len(CATALOG) > 10
    for model in CATALOG.values():
        assert model["voices"] and model["languages"]
        assert all(len(f.sha256) == 64 and f.size > 0 for f in files_of(model))
    runtime = host_runtime()
    assert runtime is None or runtime["url"].startswith("https://")


def test_local_model_downloads_speaks_and_is_removed(env):
    env.store.update_preferences({"read_aloud_provider": "local", "read_aloud_speed": 1.25})
    assert env.reader.catalog("local").models[0].state == "downloadable"
    with pytest.raises(SpeechError):
        say(env, "local")
    env.reader.download("one")
    finish(env)
    view = env.reader.catalog("local").models[0]
    assert (view.state, view.size, view.voices[1].name) == ("installed", len(MODEL), "Bee")
    assert env.store.preferences().read_aloud_model == "one"
    audio = say(env, "local", "Hello there. How are you?")
    assert base64.b64decode(audio.audio)[:4] == b"RIFF" and audio.rate == 1.0
    assert env.voices[0].calls == [(["Hello there.", "How are you?"], {"voice_id": "a", "speed": "1.25"})]
    env.reader.remove("one")
    assert not env.voices[0].alive and not env.reader.engine_dir.exists()
    assert env.store.preferences().read_aloud_model == ""
    assert not env.sent


def test_existing_file_can_be_linked(env):
    source = env.root / "mine.gguf"
    source.write_bytes(MODEL)
    env.reader.link(str(source))
    finish(env)
    assert env.reader.catalog("local").models[0].linked_from
    env.reader.remove("one")
    assert source.exists()


def test_cloud_needs_consent_and_an_allowing_privacy_mode(env):
    with pytest.raises(SpeechError):
        env.service.check_patch({"read_aloud_provider": "xai"})
    with pytest.raises(SpeechError):
        say(env, "xai")
    with pytest.raises(SpeechError):
        env.service.consent("xai", None, "xai")
    env.service.consent(None, None, "xai")
    env.store.update_preferences({"read_aloud_speed": 1.5})
    assert say(env, "xai").mime == "audio/wav"
    assert json.loads(env.sent[-1].content)["speed"] == 1.5
    for mode in ("local_only", "ask_before_sharing"):
        env.settings.privacy_mode = mode
        count = len(env.sent)
        with pytest.raises(SpeechError):
            say(env, "xai")
        with pytest.raises(SpeechError):
            env.service.consent(None, None, "elevenlabs")
        assert env.reader.catalog("xai").error and env.service.status().read_aloud_blocked
        assert len(env.sent) == count


def test_secrets_and_local_paths_stay_home(env):
    env.service.consent(None, None, "elevenlabs")
    env.store.update_preferences({"read_aloud_speed": 0.75})
    for text, screen in (("My password: hunter2hunter2", ""), ("Hello.", "Hello. Later password: hunter2hunter2")):
        with pytest.raises(SpeechError):
            say(env, "elevenlabs", text, screen)
    assert not env.sent
    audio = say(env, "elevenlabs", r"Open C:\Users\someone\notes.txt now.")
    assert json.loads(env.sent[-1].content)["text"] == "Open notes.txt now."
    assert (audio.mime, audio.rate) == ("audio/mpeg", 0.75)


def test_openrouter_asks_for_zero_retention(env):
    env.service.consent(None, None, "openrouter")
    assert say(env, "openrouter").mime == "audio/wav"
    body = json.loads(env.sent[-1].content)
    assert "zdr=true" in str(env.sent[0].url)
    assert body["provider"] == {"zdr": True, "data_collection": "deny"} and body["voice"] == "ada"


def test_routes_and_actions(env, monkeypatch):
    from fastapi.testclient import TestClient
    from agent import api
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime

    monkeypatch.setattr(speech_module, "_service", env.service)
    monkeypatch.setattr(api, "get_dictation_store", lambda: env.store)
    client = TestClient(api.app)
    routes = client.get("/api/capabilities").json()["features"]["voice"]["endpoints"]
    assert client.get(routes["speech_status"]).json()["device_name"]
    runtime, context = AppActionRuntime(settings_runtime_handler=api._settings_runtime_actions.execute), AppActionContext(source="ui")
    run = lambda action, **args: runtime.dispatch(AppActionRequest(action_id=action, arguments=args), context)
    assert run("dictation.settings.update", patch={"read_aloud_provider": "xai"}).status != "applied"
    assert run("speech.consent", read_aloud="xai", cleanup=False).status == "confirmation_required"
    assert run("dictation.settings.update", patch={"read_aloud_provider": "local", "read_aloud_speed": 1.25,
                                                   "read_aloud_skip_code": False}).status == "applied"
    assert client.post(routes["read_aloud_speak"], json={"provider": "local", "text": "Hi."}).status_code == 503
    assert run("speech.read_aloud.download", model_id="one", select=True).status == "applied"
    finish(env)
    assert client.get(routes["read_aloud_models"] + "?provider=local").json()["models"][0]["state"] == "installed"
    assert client.post(routes["read_aloud_prepare"]).status_code == 204
    assert client.post(routes["read_aloud_speak"], json={"provider": "local", "text": "Hi."}).json()["mime"] == "audio/wav"
    assert run("speech.read_aloud.remove", model_id="one").status == "confirmation_required"
    request = AppActionRequest(action_id="speech.consent", arguments={"read_aloud": "xai"})
    pending = runtime.dispatch(request, context)
    assert runtime.confirm(pending.confirmation.token, request, context).status == "applied"
    assert env.store.preferences().read_aloud_provider == "xai"
