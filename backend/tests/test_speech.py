import hashlib
import json
import threading
import time
from types import SimpleNamespace

import httpx
import numpy as np
import pytest

from agent.contracts.speech import CleanupRequest, DictionaryEntry
from agent.contracts.voice import DictationPreferences
from agent.voice import speech as speech_module
from agent.voice.audio import encode_wav_mono_float32
from agent.voice.history import DictationStore
from agent.voice.speech import SpeechService
from agent.voice.speech_audio import SpeechAudio
from agent.voice.speech_cleanup import clean
from agent.voice.speech_cloud import CloudSpeech
from agent.voice.speech_models import (CATALOG, DEFAULT_MODEL_ID, SpeechError, SpeechModel, SpeechModelStore,
                                       effective_language, recommend, setup_model)
from agent.voice.speech_text import corrector, remove_fillers, vocabulary

BODY = b"model-bytes" * 1000
WAV = encode_wav_mono_float32(np.zeros(2400, np.float32), 24000)


def fake_model(name="one", **extra):
    fields = dict(id=f"test/{name}", revision="r", filename=f"{name}.gguf", size=len(BODY), sha256=hashlib.sha256(BODY).hexdigest(),
                  name=name.title(), languages=("en",), streaming=True)
    return SpeechModel(**{**fields, **extra})


class Engine:
    def __init__(self, acceleration, fail=False):
        self.backend = "CPU" if acceleration == "cpu" else "Vulkan1"
        self.streaming, self.long_form, self.translation, self.vocabulary = True, False, False, False
        self.fail, self.closed, self.calls = fail, False, []

    def call(self, kind, pcm=None, timeout=0, **fields):
        self.calls.append(kind)
        if kind == "feed":
            if self.fail:
                raise SpeechError("gpu")
            return {"preview": {"committed": "um hello ", "tentative": "velum"}}
        return {"text": "Um, hello velum."} if kind in ("finish", "transcribe") else {}

    def close(self):
        self.closed = True


@pytest.fixture
def env(tmp_path):
    store = DictationStore(tmp_path / "d.db")
    engines, gate = [], threading.Event()
    gate.set()

    def serve(request):
        gate.wait(5)
        return httpx.Response(200, content=BODY)

    files = SpeechModelStore(tmp_path / "models", transport=httpx.MockTransport(serve))
    one, two = fake_model(), fake_model("two")

    def load(path, acceleration, vad):
        engines.append(Engine(acceleration, fail=state.fail_gpu and acceleration != "cpu"))
        return engines[-1]

    settings = SimpleNamespace(voice_enabled=True, dictation_enabled=True, privacy_mode="protect_for_me")
    service = SpeechService(lambda: store, files, catalog={one.id: one, two.id: two}, load=load, supported=True, settings=settings,
                            devices=lambda: [{"id": "g", "name": "GPU"}], cloud=CloudSpeech(key=lambda p: "k" if p == "xai" else ""),
                            silence=fake_model("vad"))
    state = SimpleNamespace(store=store, files=files, service=service, engines=engines, gate=gate, one=one, two=two,
                            settings=settings, fail_gpu=False)
    yield state
    gate.set()
    service.close()


def install(env, model):
    env.files.download(model)


def until(check):
    for _ in range(200):
        if check():
            return
        time.sleep(0.02)
    raise AssertionError("timed out")


def test_catalog_recommends_a_streaming_english_model():
    assert recommend(CATALOG.values(), ["en"], "accelerated")[DEFAULT_MODEL_ID] == "recommended"
    assert list(recommend(CATALOG.values(), ["en"], "cpu").values()).count("recommended") == 1
    assert CATALOG[DEFAULT_MODEL_ID].streaming
    assert setup_model(CATALOG, "en", "accelerated").id == DEFAULT_MODEL_ID
    assert "az" in setup_model(CATALOG, "az", "cpu").languages
    assert effective_language(CATALOG[DEFAULT_MODEL_ID], "fr") == "en"


def test_old_preferences_load_with_new_defaults(tmp_path):
    store = DictationStore(tmp_path / "d.db")
    with store.connection() as db:
        db.execute("INSERT INTO preferences VALUES(1, ?)", ('{"language":"az","save_history":true}',))
    prefs = store.preferences()
    assert (prefs.language, prefs.provider, prefs.unload_timeout, prefs.streaming) == ("az", "local", "min_15", True)
    store.update_preferences({"dictionary": ["Vellum"], "dictionary_aliases": {"Vellum": ["velum"]}})
    assert store.update_preferences({"dictionary": []}).dictionary_aliases == {}


def test_download_selects_and_cancel_stops(env):
    assert env.service.status().state == "missing-model"
    assert env.service.status().benchmark_tier == "accelerated"
    env.gate.clear()
    env.service.download(env.one.id)
    assert env.service.status().download.model_id == env.one.id
    with pytest.raises(SpeechError):
        env.service.download(env.two.id)
    threading.Timer(0.05, env.gate.set).start()
    env.service.cancel(env.one.id)
    assert env.service.status().download is None and not env.files.ready(env.one)
    env.service.download(env.two.id, select=True)
    until(lambda: env.service.status().download is None)
    now = env.service.status()
    assert (now.state, now.model_id, now.live) == ("ready", env.two.id, "stream")


def test_corrupt_download_is_rejected_and_resume_uses_range(tmp_path):
    model = fake_model()
    seen = []

    def serve(request):
        seen.append(request.headers.get("range"))
        return httpx.Response(206, content=BODY[100:], headers={"content-range": f"bytes 100-{len(BODY) - 1}/{len(BODY)}"})

    files = SpeechModelStore(tmp_path, transport=httpx.MockTransport(serve))
    (tmp_path / "one.gguf.part").write_bytes(BODY[:100])
    assert files.download(model).read_bytes() == BODY and seen == ["bytes=100-"]
    bad = SpeechModelStore(tmp_path / "bad", transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"x" * len(BODY))))
    with pytest.raises(SpeechError, match="verification"):
        bad.download(model)
    assert not list((tmp_path / "bad").iterdir())


def test_linked_model_survives_removal(env, tmp_path):
    source = tmp_path / "elsewhere" / "copy.gguf"
    source.parent.mkdir()
    source.write_bytes(BODY)
    env.service.link(str(source.parent))
    assert env.files.linked_from(env.one) == str(source.resolve())
    env.service.remove(env.one.id)
    assert source.exists() and env.store.preferences().model_id == env.two.id


def test_stream_corrects_and_keeps_model_loaded(env):
    install(env, env.one)
    env.store.update_preferences({"model_id": env.one.id, "dictionary": ["Vellum"], "dictionary_aliases": {"Vellum": ["velum"]}})
    chunk = bytes(3200)
    assert env.service.feed("stream-01", 0, chunk) == ("um hello ", "Vellum")
    env.service.feed("stream-01", 0, chunk)  # a repeated chunk is ignored
    assert env.engines[0].calls.count("feed") == 1
    assert env.service.status().load_state == "busy"
    result = env.service.finish("stream-01", 0.1)
    assert result.text == "hello Vellum." and result.language == "en"
    assert env.service.status().load_state == "loaded"
    env.service.unload()
    assert env.engines[0].closed and env.service.status().load_state == "unloaded"


def test_unload_immediately_and_gpu_fallback(env):
    install(env, env.one)
    env.fail_gpu = True
    env.store.update_preferences({"model_id": env.one.id, "unload_timeout": "immediately"})
    env.service.feed("stream-02", 0, bytes(3200))
    assert env.service.finish("stream-02", 0.1).device == "CPU"
    until(lambda: env.engines[-1].closed)


def test_cloud_and_cleanup_need_consent_and_respect_privacy(env):
    for patch in ({"provider": "xai"}, {"cleanup_enabled": True}, {"model_id": env.one.id}):
        with pytest.raises(SpeechError):
            env.service.check_patch(patch)
    env.service.consent("openai", None)
    assert env.service.status().state == "missing-key"
    env.service.consent("xai", None)
    assert env.service.status().state == "ready"
    env.settings.privacy_mode = "local_only"
    assert env.service.status().state == "blocked"
    with pytest.raises(SpeechError):
        env.service.transcribe(WAV, 0.1)


@pytest.mark.parametrize("provider,field", [("openai", b'name="keywords[]"'), ("xai", b'name="keyterm"'), ("elevenlabs", b'name="keyterms"')])
def test_cloud_requests(provider, field):
    sent = []

    def serve(request):
        sent.append(request)
        return httpx.Response(200, json={"text": "hi"})

    cloud = CloudSpeech(key=lambda p: "secret", transport=httpx.MockTransport(serve))
    assert cloud.transcribe(provider, WAV, language="en", terms=["Vellum"], model="", remove_fillers=True, filter_silence=True, cue="") == "hi"
    body = sent[0].content
    assert body.index(field) < body.index(b'name="file"')
    assert ("xi-api-key" in sent[0].headers) == (provider == "elevenlabs")


def test_openrouter_requires_zero_retention():
    sent = []

    def serve(request):
        if request.method == "GET":
            return httpx.Response(200, json={"data": [{"id": "openai/whisper-1", "name": "Whisper"}]})
        sent.append(json.loads(request.content))
        return httpx.Response(200, json={"text": "hi"})

    cloud = CloudSpeech(key=lambda p: "secret", transport=httpx.MockTransport(serve))
    options = dict(language="auto", terms=[], remove_fillers=True, filter_silence=True, cue="")
    cloud.transcribe("openrouter", WAV, model="openai/whisper-1", **options)
    assert sent[0]["provider"]["zdr"] is True and "language" not in sent[0]
    with pytest.raises(SpeechError):
        cloud.transcribe("openrouter", WAV, model="other/model", **options)


def test_sign_in_saves_key_once():
    cloud = CloudSpeech(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"key": "new"})))
    saved = {}
    start = cloud.start_sign_in("http://127.0.0.1:8000/cb")
    assert "code_challenge_method=S256" in start.authorization_url and cloud.sign_in_status(start.state) == "pending"
    cloud.finish_sign_in(start.state, "code", saved.__setitem__)
    assert saved == {"openrouter": "new"} and cloud.sign_in_status(start.state) == "signed-in"
    with pytest.raises(SpeechError):
        cloud.finish_sign_in(start.state, "code", saved.__setitem__)


def test_text_and_audio_processing():
    assert remove_fillers("I think, um, it works uh.", "en") == "I think, it works."
    assert remove_fillers("um carro", "pt") == "um carro"
    assert remove_fillers("hmm scratch that", "en", "hmm") == "hmm scratch that"
    entries = vocabulary(["Kubernetes", "x" * 80], {}, [DictionaryEntry(term="T3 Code", aliases=["tea three code"])])
    fix = corrector(entries)
    assert fix("open tea three code and kubernetis") == "open T3 Code and Kubernetes"
    audio = SpeechAudio.create(frame_samples=512, filter_silence=True, native_streaming=True, long_form=False, max_audio_ms=0)
    audio.append(np.ones(512 * 100, np.float32))
    audio.score(0, [0.0] * 100)
    assert audio.take(True) == []


def test_cleanup_follows_privacy():
    prefs = DictationPreferences(cleanup_enabled=True)
    request = CleanupRequest(transcript="make it 42 sorry 24")
    local = SimpleNamespace(provider="ollama", ready=True)
    remote = SimpleNamespace(provider="openai", ready=True)
    ask = lambda system, prompt: '{"transcription": "Make it 24."}'
    assert clean(request, prefs, route=local, ask=ask).text == "Make it 24."
    held = clean(request, prefs, route=remote, ask=ask, privacy_mode="local_only")
    assert (held.status, held.text) == ("withheld", request.transcript)
    assert clean(request, prefs, route=local, ask=lambda s, p: "nope").text == request.transcript
    assert clean(request, DictationPreferences(), route=local, ask=ask).status == "off"


def test_routes_and_actions(env, monkeypatch):
    from fastapi.testclient import TestClient
    from agent import api
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime

    monkeypatch.setattr(speech_module, "_service", env.service)
    monkeypatch.setattr(api, "get_dictation_store", lambda: env.store)
    client = TestClient(api.app)
    routes = client.get("/api/capabilities").json()["features"]["voice"]["endpoints"]
    assert client.get(routes["speech_status"]).json()["state"] == "missing-model"
    install(env, env.one)
    runtime, context = AppActionRuntime(settings_runtime_handler=api._settings_runtime_actions.execute), AppActionContext(source="ui")
    run = lambda action, **args: runtime.dispatch(AppActionRequest(action_id=action, arguments=args), context)
    assert run("speech.model.select", model_id=env.one.id).status == "applied"
    assert run("dictation.settings.update", patch={"unload_timeout": "min_5", "microphones": [{"kind": "default"}]}).status == "applied"
    assert run("dictation.settings.update", patch={"provider": "xai"}).status != "applied"
    request = AppActionRequest(action_id="speech.consent", arguments={"cleanup": True})
    pending = runtime.dispatch(request, context)
    assert pending.status == "confirmation_required"
    assert runtime.confirm(pending.confirmation.token, request, context).status == "applied"
    assert run("speech.consent", cleanup=False).status == "applied"
    stream = routes["speech_stream"].replace("{stream_id}", "stream-03")
    assert client.post(stream + "?offset=0", content=bytes(3200)).json()["text"] == "um hello velum"
    final = client.post(routes["dictation_transcribe"], files={"audio": ("a.wav", WAV, "audio/wav")}, data={"stream_id": "stream-03"}).json()
    assert final["text"] == "hello velum." and final["history_id"] and final["model"] == env.one.id
    assert run("speech.model.remove", model_id=env.one.id).status == "confirmation_required"


def test_recordings_are_low_passed_before_resampling():
    def level(hz):
        tone = 0.5 * np.sin(2 * np.pi * hz * np.arange(24000) / 24000)
        pcm = speech_module.to_16k(encode_wav_mono_float32(tone, 24000))
        assert len(pcm) == 16000
        return float(np.sqrt((pcm[200:-200] ** 2).mean()))
    assert level(1000) == pytest.approx(0.5 / np.sqrt(2), abs=0.01)
    assert level(10000) < 0.005
    assert len(speech_module.to_16k(encode_wav_mono_float32(np.zeros(30, np.float32), 24000))) == 20
