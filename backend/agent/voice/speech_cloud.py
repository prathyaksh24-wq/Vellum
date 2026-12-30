"""Cloud transcription providers and OpenRouter sign-in.

Request shapes adapted from T3 Code (MIT, see T3_LICENSE.txt).
"""

from __future__ import annotations

import base64
import hashlib
import re
import secrets
import threading
import time
from typing import Callable
from urllib.parse import urlencode

import httpx

from agent.contracts.speech import DEFAULT_OPENROUTER_MODEL, PROVIDER_NAMES, NamedModel, NamedModels, SignInStart, is_cloud_model
from agent.voice.speech_models import SpeechError

ENDPOINTS = {
    "openai": ("https://api.openai.com/v1/audio/transcriptions", "gpt-transcribe"),
    "xai": ("https://api.x.ai/v1/stt", "grok-voice-transcribe-2.0"),
    "openrouter": ("https://openrouter.ai/api/v1/audio/transcriptions", ""),
    "elevenlabs": ("https://api.elevenlabs.io/v1/speech-to-text", "scribe_v3"),
}
CATALOG_URL = "https://openrouter.ai/api/v1/models?output_modalities=transcription&zdr=true"
SIGN_IN_ERRORS = {"expired": "This sign-in expired. Start again.", "rejected": "OpenRouter rejected this sign-in. Start again.",
                  "unavailable": "OpenRouter sign-in is unavailable right now. Try again."}


def saved_key(provider: str) -> str:
    from agent.llm.service_keys import _value
    return _value(provider)


def blocked_reason(privacy_mode: str) -> str:
    if privacy_mode == "local_only":
        return "Privacy is set to Local only, so audio stays on this computer."
    if privacy_mode == "ask_before_sharing":
        return "Privacy is set to Ask before sharing. Cloud transcription needs Protect for me or Full context."
    return ""


def _shareable(terms: list[str]) -> list[str]:
    from agent.privacy.classifier import RED_PATTERNS
    return [t for t in terms if not any(pattern.search(t) for pattern, _ in RED_PATTERNS)][:100]


class CloudSpeech:
    def __init__(self, key: Callable[[str], str] = saved_key, transport: httpx.BaseTransport | None = None):
        self.key, self.transport = key, transport
        self._catalog: tuple[float, list[NamedModel]] | None = None
        self._pending: dict[str, tuple[str, float]] = {}
        self._outcomes: dict[str, tuple[str, float]] = {}
        self._lock = threading.Lock()

    def _client(self, timeout: float) -> httpx.Client:
        return httpx.Client(timeout=timeout, follow_redirects=False, transport=self.transport)

    def models(self) -> NamedModels:
        if self._catalog is None or time.monotonic() - self._catalog[0] > 600:
            try:
                with self._client(10) as client:
                    response = client.get(CATALOG_URL)
                    response.raise_for_status()
                    found = [NamedModel(id=m["id"], name=str(m.get("name") or "").strip() or m["id"])
                             for m in response.json()["data"] if is_cloud_model(str(m.get("id", "")))]
            except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
                raise SpeechError("OpenRouter's transcription models are unavailable right now.") from exc
            self._catalog = (time.monotonic(), found)
        found = self._catalog[1]
        ids = [m.id for m in found]
        return NamedModels(models=found, default=DEFAULT_OPENROUTER_MODEL if DEFAULT_OPENROUTER_MODEL in ids else (ids[0] if ids else ""))

    @staticmethod
    def model_for(provider: str, chosen: str) -> str:
        return chosen if provider == "openrouter" else ENDPOINTS[provider][1]

    def transcribe(self, provider: str, wav: bytes, *, language: str, terms: list[str], model: str,
                   remove_fillers: bool, filter_silence: bool, cue: str) -> str:
        name, (url, _) = PROVIDER_NAMES[provider], ENDPOINTS[provider]
        key = self.key(provider)
        if not key:
            raise SpeechError(f"Add an API key for {name} in Voice settings.")
        model = self.model_for(provider, model)
        hint = None if language == "auto" else language
        terms = _shareable(terms)
        headers = {"xi-api-key": key} if provider == "elevenlabs" else {"Authorization": f"Bearer {key}"}
        if provider == "openrouter":
            if model not in {m.id for m in self.models().models}:
                raise SpeechError("That OpenRouter transcription model is unavailable. Choose another in Voice settings.")
            body = {"json": {"model": model, "input_audio": {"data": base64.b64encode(wav).decode(), "format": "wav"},
                             **({"language": hint} if hint else {}), "provider": {"zdr": True, "data_collection": "deny"}}}
        else:
            data: dict = {}
            if provider == "elevenlabs":
                data["model_id"] = model
                if hint:
                    data["language_code"] = hint
                data["keyterms"] = [t for t in terms if len(t) <= 50 and len(t.split()) <= 5]
                data["tag_audio_events"] = "false"
            elif provider == "openai":
                data["model"] = model
                if hint:
                    data["languages[]"] = hint
                data["keywords[]"] = [t for t in terms if not re.search(r"[<>\r\n]", t)]
            else:
                data["model"] = model
                if hint:
                    data.update(language=hint, format="true")
                data["keyterm"] = terms
                data["filler_words"] = "true" if not remove_fillers or cue else "false"
                if not filter_silence:
                    data["vad_threshold"] = "0"
            # httpx writes fields before files; xAI ignores fields after the file.
            body = {"data": {k: v for k, v in data.items() if v}, "files": {"file": ("dictation.wav", wav, "audio/wav")}}
        if self.key(provider) != key:
            raise SpeechError(f"The {name} API key changed. Try again.")
        try:
            with self._client(120) as client:
                response = client.post(url, headers=headers, **body)
            status = response.status_code
            if status == 429:
                raise SpeechError(f"{name} is rate limiting transcription. Try again shortly.")
            if status in (401, 402, 403):
                raise SpeechError(f"{name} rejected the API key. Check it in Voice settings.")
            if status == 404 and provider == "openrouter":
                raise SpeechError("That OpenRouter transcription model is unavailable. Choose another in Voice settings.")
            response.raise_for_status()
            text = response.json()["text"]
            if not isinstance(text, str):
                raise ValueError("text")
            return text
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            raise SpeechError(f"{name} transcription is unavailable right now. Try again.") from exc

    def start_sign_in(self, callback: str | None) -> SignInStart:
        state, verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        now = time.monotonic()
        with self._lock:
            for table in (self._pending, self._outcomes):
                for old in [k for k, (_, until) in table.items() if until <= now]:
                    del table[old]
            while len(self._pending) >= 16:
                del self._pending[next(iter(self._pending))]
            self._pending[state] = (verifier, now + 600)
        query = {**({"callback_url": callback} if callback else {}), "code_challenge": challenge,
                 "code_challenge_method": "S256", "key_label": "Vellum", "state": state}
        return SignInStart(authorization_url="https://openrouter.ai/auth?" + urlencode(query), state=state)

    def finish_sign_in(self, state: str, code: str, save: Callable[[str, str], None]) -> None:
        with self._lock:
            entry = self._pending.pop(state, None)
        if entry is None:
            raise SpeechError(SIGN_IN_ERRORS["expired"])
        outcome = "expired"
        if entry[1] > time.monotonic():
            outcome = "unavailable"
            try:
                with self._client(20) as client:
                    response = client.post("https://openrouter.ai/api/v1/auth/keys", json={
                        "code": code.strip(), "code_verifier": entry[0], "code_challenge_method": "S256"})
                if response.status_code in (400, 403):
                    outcome = "rejected"
                elif response.is_success:
                    key = response.json()["key"]
                    if isinstance(key, str) and key.strip():
                        save("openrouter", key.strip())
                        outcome = "signed-in"
            except (httpx.HTTPError, ValueError, KeyError, TypeError, OSError, RuntimeError):
                pass
        with self._lock:
            self._outcomes[state] = (outcome, time.monotonic() + 600)
        if outcome != "signed-in":
            raise SpeechError(SIGN_IN_ERRORS[outcome])

    def sign_in_status(self, state: str) -> str:
        now = time.monotonic()
        with self._lock:
            if state in self._pending and self._pending[state][1] > now:
                return "pending"
            outcome, until = self._outcomes.get(state, ("expired", 0))
            return outcome if until > now else "expired"
