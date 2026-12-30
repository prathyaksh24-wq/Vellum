"""Owner of speech model choice, downloads, the loaded model and live streams.

Lifecycle adapted from T3 Code's SpeechService (MIT, see T3_LICENSE.txt).
Preferences live in the existing DictationStore. Calls are synchronous and
thread-safe because App Actions run in worker threads.
"""

from __future__ import annotations

import importlib.util
import json
import logging
import os
import queue
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import numpy as np

from agent.contracts.speech import (CLOUD_LANGUAGES, CLOUD_PROVIDERS, PROVIDER_NAMES, READ_ALOUD_CLOUD, UNLOAD_SECONDS, GpuDevice,
                                    SpeechDownload, SpeechDownloadError, SpeechModels, SpeechModelView, SpeechStatus)
from agent.contracts.voice import DictationPreferences, DictationTranscript
from agent.voice.audio import decode_wav_mono_float32, encode_wav_mono_float32
from agent.voice.dictation_models import LANGUAGE_CODES
from agent.voice.speech_cloud import CloudSpeech, blocked_reason
from agent.voice.speech_models import (CATALOG, POLICY, SILERO, DownloadCancelled, SpeechError, SpeechModel,
                                       SpeechModelStore, default_model, effective_language)
from agent.voice.speech_text import corrector, remove_fillers, vocabulary

_LOG = logging.getLogger(__name__)
RATE = 16_000
MAX_SECONDS = 300
PREPARED_IDLE_SECONDS = 300
STREAM_IDLE_SECONDS = 30
_WORKER = Path(__file__).with_name("speech_worker.py")


class SpeechBusy(SpeechError):
    pass


def to_16k(wav: bytes) -> np.ndarray:
    pcm, rate = decode_wav_mono_float32(wav)
    if rate == RATE or not len(pcm):
        return pcm
    if rate > RATE:  # the same 7.2 kHz windowed-sinc low-pass the live stream uses
        taps = 63
        x = np.arange(taps) - (taps - 1) / 2
        kernel = np.sinc(2 * 7200 / rate * x) * np.hamming(taps)
        kernel = (kernel / kernel.sum()).astype(np.float32)
        pcm = np.convolve(np.pad(pcm, taps // 2), kernel, mode="valid")
    count = max(1, int(len(pcm) * RATE / rate))
    return np.interp(np.arange(count) * (rate / RATE), np.arange(len(pcm)), pcm).astype(np.float32)


def _spawn(*args, log=subprocess.DEVNULL):
    env = {**os.environ, "VELLUM_VOICE_PARENT_PID": str(os.getpid()), "PYTHONUTF8": "1"}
    return subprocess.Popen([sys.executable, "-u", str(_WORKER), *args], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=log, env=env, creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)


def _kill(process) -> None:
    if process.poll() is None:
        if os.name == "nt":
            try:
                subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, timeout=10,
                               creationflags=subprocess.CREATE_NO_WINDOW, check=False)
            except (OSError, subprocess.TimeoutExpired):
                pass
        process.kill()
    try:
        process.wait(5)
    except subprocess.TimeoutExpired:
        pass


def discover_devices() -> list[dict]:
    process = _spawn("devices")
    try:
        out, _ = process.communicate(timeout=30)
        return json.loads(out)["devices"]
    except subprocess.TimeoutExpired:
        _kill(process)
        raise
    finally:
        _kill(process)


class NativeModel:
    """One loaded model in its own process."""

    def __init__(self, path: Path, acceleration: str, vad: Path | None, log_path: Path | None = None):
        log = subprocess.DEVNULL
        if log_path is not None:
            log_path.parent.mkdir(parents=True, exist_ok=True)
            log = log_path.open("wb")
        try:
            self.process = _spawn(log=log)
        finally:
            if log is not subprocess.DEVNULL:
                log.close()
        self._replies: queue.Queue = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        cores = os.cpu_count() or 4
        try:
            info = self.call("load", timeout=120, path=str(path), acceleration=acceleration,
                             threads=min(cores, max(2, cores // 2)), vad=str(vad) if vad else None)
        except Exception:
            self.close()
            raise
        self.backend = str(info["backend"])
        self.streaming, self.long_form = info["streaming"], info["long_form"]
        self.translation, self.vocabulary = info["translation"], info["vocabulary"]

    def _read(self):
        for line in self.process.stdout:
            self._replies.put(line)
        self._replies.put(None)

    def call(self, kind: str, pcm: np.ndarray | None = None, timeout: float = 60, **fields) -> dict:
        data = np.asarray(pcm, dtype="<f4").tobytes() if pcm is not None else b""
        try:
            self.process.stdin.write(json.dumps({"kind": kind, "bytes": len(data), **fields}).encode() + b"\n" + data)
            self.process.stdin.flush()
            line = self._replies.get(timeout=timeout)
        except (OSError, ValueError, queue.Empty) as exc:
            self.close()
            raise SpeechError("The speech model stopped responding.") from exc
        if line is None:
            raise SpeechError("The speech model stopped unexpectedly.")
        reply = json.loads(line)
        if not reply.get("ok"):
            raise SpeechError("The speech model failed.")
        return reply

    def close(self) -> None:
        _kill(self.process)


class _Download:
    def __init__(self, model: SpeechModel, select: bool):
        self.model, self.select = model, select
        self.done, self.state = 0, "downloading"
        self.cancel = threading.Event()
        self.thread: threading.Thread | None = None

    def view(self) -> SpeechDownload:
        return SpeechDownload(model_id=self.model.id, name=self.model.name, downloaded=self.done, size=self.model.size, state=self.state)


class SpeechService:
    def __init__(self, store, models: SpeechModelStore, *, catalog=None, load=None, devices=discover_devices,
                 cloud: CloudSpeech | None = None, legacy=lambda: None, settings=None, supported: bool | None = None,
                 silence: SpeechModel = SILERO, read_aloud=None):
        self._read_aloud = read_aloud
        self.store, self.files = store, models
        self.catalog = CATALOG if catalog is None else catalog
        self._load_native = load or NativeModel
        self._discover = devices
        self.cloud = cloud or CloudSpeech()
        self.legacy = legacy
        self._settings = settings
        self.supported = importlib.util.find_spec("transcribe_cpp") is not None if supported is None else supported
        self.silence = silence
        self.save_key = None
        self._state = threading.RLock()
        self._engine = threading.RLock()
        self._model = None
        self._loaded: tuple[str, str] | None = None
        self._cpu_for = ""
        self._busy = self._loading = False
        self._stream: _Stream | None = None
        self._timer: threading.Timer | None = None
        self._download: _Download | None = None
        self._error: SpeechDownloadError | None = None
        self._devices: list[dict] | None = None
        self._devices_retry = self._silence_retry = 0.0
        self._device_lock = threading.Lock()

    @property
    def read_aloud(self):
        with self._state:
            if self._read_aloud is None:
                from agent.voice.read_aloud import NativeVoice, ReadAloud
                root = self.files.directory.parent / "read-aloud"
                self._read_aloud = ReadAloud(lambda: self.store(), self.settings, self.cloud, root,
                                             files=SpeechModelStore(root / "models", home=self.files.home),
                                             load=lambda *a: NativeVoice(*a, root / "worker.log"))
            return self._read_aloud

    # -- preferences -------------------------------------------------------
    def settings(self):
        if self._settings is not None:
            return self._settings
        from agent.config import get_settings
        return get_settings()

    def prefs(self) -> DictationPreferences:
        return self.store().preferences()

    def _save(self, **patch) -> DictationPreferences:
        return self.store().update_preferences(patch)

    def handles(self, prefs: DictationPreferences) -> bool:
        """Whether the dictation routes belong to this service. No choice keeps the earlier Whisper path."""
        return prefs.provider != "local" or prefs.model_id in self.catalog

    def _enabled(self) -> bool:
        s = self.settings()
        return bool(s.voice_enabled and s.dictation_enabled)

    def _blocked(self) -> str:
        return blocked_reason(self.settings().privacy_mode)

    def check_patch(self, patch: dict) -> None:
        """Guards for the unconfirmed settings action."""
        current = self.prefs()
        provider = patch.get("provider")
        if provider in CLOUD_PROVIDERS and provider != current.provider:
            raise SpeechError("Confirm sending audio to this provider first.")
        if patch.get("cleanup_enabled") is True and not current.cleanup_enabled:
            raise SpeechError("Confirm turning on transcript cleanup first.")
        reader = patch.get("read_aloud_provider")
        if reader in READ_ALOUD_CLOUD and reader != current.read_aloud_provider:
            raise SpeechError("Confirm sending replies to this provider first.")
        if "model_id" in patch and patch["model_id"] != current.model_id:
            raise SpeechError("Choose a speech model from the model list.")

    def preferences_changed(self, prefs: DictationPreferences) -> None:
        if self._read_aloud is not None:
            self._read_aloud.changed(prefs)
        with self._state:
            if self._loaded and (prefs.provider != "local" or prefs.model_id != self._loaded[0]):
                threading.Thread(target=self._unload_quietly, daemon=True).start()
            elif self._model is not None and not self._busy:
                self._schedule(prefs.unload_timeout)

    def consent(self, provider: str | None, cleanup: bool | None, read_aloud: str | None = None) -> DictationPreferences:
        patch: dict = {}
        if read_aloud:
            if provider or cleanup is not None:
                raise SpeechError("Confirm one voice setting at a time.")
            from agent.voice.read_aloud import blocked_reason as reader_blocked
            if reason := reader_blocked(self.settings().privacy_mode):
                raise SpeechError(reason)
            patch.update(read_aloud_provider=read_aloud, read_aloud_model="", read_aloud_voice="")
        if provider:
            if self._blocked():
                raise SpeechError(self._blocked())
            patch["provider"] = provider
        if cleanup is not None:
            patch["cleanup_enabled"] = cleanup
        if not patch:
            raise SpeechError("Choose what to allow.")
        prefs = self._save(**patch)
        self.preferences_changed(prefs)
        return prefs

    # -- status ------------------------------------------------------------
    def devices(self) -> list[dict]:
        if not self.supported:
            return []
        with self._device_lock:
            if self._devices is None and time.monotonic() >= self._devices_retry:
                try:
                    self._devices = self._discover()
                except Exception as exc:  # noqa: BLE001
                    _LOG.warning("Speech GPU discovery failed: %s", type(exc).__name__)
                    self._devices_retry = time.monotonic() + 60
            return self._devices or []

    def _tier(self, prefs, model_id="") -> str:
        if prefs.acceleration == "cpu":
            return "cpu"
        if prefs.acceleration == "auto":
            on_cpu = self._loaded and self._loaded[0] == model_id and self._model is not None and self._model.backend.lower() == "cpu"
            if not self.devices() or (model_id and self._cpu_for == model_id) or on_cpu:
                return "cpu"
        return "accelerated"

    def _legacy(self):
        session = self.legacy()
        return session if session is not None and session.status().available else None

    def _uses_legacy(self, prefs) -> bool:
        legacy = self._legacy()
        return legacy is not None and (prefs.model_id == legacy.model_id or not self.supported)

    def _selected(self, prefs) -> SpeechModel:
        if prefs.model_id in self.catalog:
            return self.catalog[prefs.model_id]
        installed = next((m for m in self.catalog.values() if self.files.ready(m)), None)
        return installed or default_model(self.catalog)

    def status(self) -> SpeechStatus:
        prefs = self.prefs()
        download = self._download
        from agent.cli_engines.device import device_info
        from agent.voice.read_aloud import blocked_reason as reader_blocked
        device = device_info()
        status = SpeechStatus(
            device_name=device.name, device_kind=device.kind, read_aloud_blocked=reader_blocked(self.settings().privacy_mode),
            supported=self.supported, reason="" if self.supported else "The speech engine is not installed.",
            provider=prefs.provider, language=prefs.language, streaming=prefs.streaming, acceleration=prefs.acceleration,
            unload_timeout=prefs.unload_timeout, download=download.view() if download else None, download_error=self._error,
            cloud_keys={p: bool(self.cloud.key(p)) for p in CLOUD_PROVIDERS}, cloud_blocked=self._blocked(),
            cleanup_enabled=prefs.cleanup_enabled, microphones=prefs.microphones,
            gpu_devices=[GpuDevice(id=d["id"], name=d["name"]) for d in self.devices()],
            load_state="busy" if self._busy or self._loading else "loaded" if self._model is not None else "unloaded")
        status.benchmark_tier = self._tier(prefs, prefs.model_id)
        if prefs.provider == "off" or not self._enabled():
            status.state, status.detail = "off", "Voice input is off."
            return status
        if prefs.cloud:
            name = PROVIDER_NAMES[prefs.provider]
            status.model_id, status.model = self.cloud.model_for(prefs.provider, prefs.cloud_model), name
            status.languages, status.supports_language_detection = list(CLOUD_LANGUAGES), True
            status.effective_language = prefs.language if prefs.language in CLOUD_LANGUAGES else "auto"
            if status.cloud_blocked:
                status.state, status.detail = "blocked", status.cloud_blocked
            elif not status.cloud_keys[prefs.provider]:
                status.state, status.detail = "missing-key", f"Add an API key for {name} in Voice settings."
            else:
                status.state = "transcribing" if self._busy else "ready"
            return status
        if self._uses_legacy(prefs):
            legacy = self._legacy()
            old = legacy.status()
            status.legacy, status.model_id, status.model = True, legacy.model_id, legacy.model_label
            status.size = self._legacy_size(legacy)
            status.languages, status.supports_language_detection = list(LANGUAGE_CODES), True
            status.effective_language = prefs.language if prefs.language in LANGUAGE_CODES else "auto"
            status.state, status.live = "ready", "preview" if prefs.streaming else "off"
            status.load_state = "busy" if old.state in ("starting", "busy") else "loaded" if old.ready else "unloaded"
            return status
        if not self.supported:
            status.state, status.detail = "blocked", status.reason
            return status
        model = self._selected(prefs)
        status.model_id, status.model, status.size = model.id, model.name, model.size
        status.supports_streaming, status.supports_translation = model.streaming, model.translation
        status.supports_language_detection, status.languages = model.detection, list(model.languages)
        status.effective_language = effective_language(model, prefs.language)
        status.chosen = prefs.model_id == model.id
        if self.files.ready(model) and not status.chosen:
            self._save(model_id=model.id)  # keeps the dictation routes on the model shown here
            status.chosen = True
        if self.files.ready(model):
            status.state = "transcribing" if self._busy else "ready"
            if prefs.streaming:
                translates = prefs.translate_to_english and model.translation and status.effective_language != "en"
                status.live = "stream" if model.streaming and not translates else "preview"
        else:
            status.state, status.detail = "missing-model", f"Download {model.name} to start dictating."
        return status

    @staticmethod
    def _legacy_size(legacy) -> int:
        try:
            return (legacy.settings.voice_model_dir / "model.bin").stat().st_size
        except (OSError, AttributeError):
            return 0

    def models(self, benchmarks: bool = True) -> SpeechModels:
        prefs, download = self.prefs(), self._download
        legacy_active = self._uses_legacy(prefs)
        selected = "" if legacy_active or not self.supported else self._selected(prefs).id
        views = []
        for m in self.catalog.values() if self.supported else ():
            ready = self.files.ready(m)
            active = download if download and download.model.id == m.id else None
            views.append(SpeechModelView(
                id=m.id, name=m.name, description=m.description, size=m.size, license=m.license, languages=list(m.languages),
                benchmark=m.benchmark if benchmarks else None, recommended=m.recommended, supports_streaming=m.streaming,
                supports_language_detection=m.detection, supports_translation=m.translation, active=ready and m.id == selected,
                state=active.state if active else "installed" if ready else "downloadable",
                downloaded=active.done if active else 0, linked_from=self.files.linked_from(m) if ready else ""))
        legacy = self._legacy()
        if legacy is not None:
            views.append(SpeechModelView(id=legacy.model_id, name=f"{legacy.model_label} (earlier install)",
                                         description="The Whisper model installed for Vellum before. It transcribes in batches.",
                                         size=self._legacy_size(legacy), languages=list(LANGUAGE_CODES),
                                         supports_language_detection=True, active=legacy_active, state="installed", legacy=True))
        return SpeechModels(models=views, recommendation_policy=POLICY)

    # -- model management --------------------------------------------------
    def _find(self, model_id: str) -> SpeechModel:
        if not self.supported:
            raise SpeechError("The speech engine is not installed.")
        if model_id not in self.catalog:
            raise SpeechError("That speech model is not in the catalog.")
        return self.catalog[model_id]

    def download(self, model_id: str, select: bool = False) -> None:
        model = self._find(model_id)
        if self.files.ready(model):
            if select or not self.prefs().model_id:
                self.select(model_id)
            return
        with self._state:
            if self._download:
                if self._download.model.id != model_id:
                    raise SpeechBusy("Another speech model is downloading. Wait for it or cancel it.")
                self._download.select |= select
                return
            job = self._download = _Download(model, select)
            self._error = None
            job.thread = threading.Thread(target=self._run_download, args=(job,), daemon=True)
            job.thread.start()

    def _run_download(self, job: _Download) -> None:
        def progress(done):
            job.done, job.state = done, "downloading"
        try:
            threading.Thread(target=self._silence_path, args=(True, 30), daemon=True).start()
            self.files.download(job.model, progress=progress, verifying=lambda: setattr(job, "state", "verifying"), cancel=job.cancel)
            if (job.select or not self.prefs().model_id) and not job.cancel.is_set():
                self._save(model_id=job.model.id)
                self._unload_quietly()
                self.prepare()
        except DownloadCancelled:
            pass
        except SpeechError as exc:
            self._error = SpeechDownloadError(model_id=job.model.id, message=str(exc))
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("Speech model download failed: %s", type(exc).__name__)
            self._error = SpeechDownloadError(model_id=job.model.id, message="The model download failed. Try again.")
        finally:
            with self._state:
                self._download = None

    def cancel(self, model_id: str) -> None:
        job = self._download
        if job and job.model.id == model_id:
            job.cancel.set()
            job.thread.join(3)

    def select(self, model_id: str) -> None:
        legacy = self._legacy()
        if legacy is None or legacy.model_id != model_id:
            if not self.files.ready(self._find(model_id)):
                raise SpeechError("Download this speech model first.")
        with self._exclusive():
            self._unload()
            self._cpu_for = ""
            self._save(model_id=model_id)

    def remove(self, model_id: str) -> None:
        model = self._find(model_id)
        if self._download and self._download.model.id == model_id:
            raise SpeechBusy("Cancel the download first.")
        with self._exclusive():
            if self._loaded and self._loaded[0] == model_id:
                self._unload()
            try:
                self.files.remove(model)
            except OSError as exc:
                raise SpeechError("The model file could not be deleted.") from exc
            if self.prefs().model_id == model_id:
                other = next((m.id for m in self.catalog.values() if m.id != model_id and self.files.ready(m)), None)
                if other:
                    self._save(model_id=other)

    def link(self, source: str) -> None:
        if not self.supported:
            raise SpeechError("The speech engine is not installed.")
        with self._exclusive():
            linked = self.files.link(self.catalog.values(), source)
            if not linked:
                raise SpeechError("No file at that path matches a speech model that is not installed yet.")
            prefs = self.prefs()
            current = self.catalog.get(prefs.model_id)
            if not self._uses_legacy(prefs) and (current is None or not self.files.ready(current)):
                self._save(model_id=linked[0].id)

    # -- engine lifecycle --------------------------------------------------
    @contextmanager
    def _exclusive(self, wait: float = 0):
        self._claim(wait)
        try:
            yield
        finally:
            self._release()

    def _claim(self, wait: float = 0) -> None:
        deadline = time.monotonic() + wait
        while True:
            with self._state:
                if self._stream and time.monotonic() - self._stream.touched > STREAM_IDLE_SECONDS:
                    stale, self._stream = self._stream, None
                else:
                    stale = None
                    if not self._busy:
                        self._busy = True
                        self._clear_timer()
                        return
            if stale:
                self._close_stream(stale)
                continue
            if time.monotonic() >= deadline:
                raise SpeechBusy("Voice input is busy. Try again in a moment.")
            time.sleep(0.05)

    def _release(self) -> None:
        timeout = self.prefs().unload_timeout
        with self._state:
            self._busy = False
            self._schedule(timeout)

    def _clear_timer(self) -> None:
        if self._timer:
            self._timer.cancel()
            self._timer = None

    def _schedule(self, timeout: str, minimum: float = 0) -> None:
        with self._state:
            self._clear_timer()
            seconds = UNLOAD_SECONDS[timeout]
            if self._model is None or seconds is None:
                return
            self._timer = threading.Timer(max(minimum, seconds), self._expire)
            self._timer.daemon = True
            self._timer.start()

    def _expire(self) -> None:
        with self._state:
            if self._busy or self._loading:
                self._timer = threading.Timer(1, self._expire)
                self._timer.daemon = True
                self._timer.start()
                return
        with self._engine:
            if not self._busy:
                self._unload()

    def _unload(self) -> None:
        with self._engine:
            self._clear_timer()
            model, self._model, self._loaded = self._model, None, None
            if model is not None:
                model.close()

    def _unload_quietly(self) -> None:
        try:
            with self._exclusive():
                self._unload()
        except SpeechBusy:
            pass

    def unload(self) -> None:
        with self._exclusive():
            self._unload()
        legacy = self._legacy()
        if legacy is not None and hasattr(legacy, "unload_soon"):
            legacy.unload_soon()

    def close(self) -> None:
        if self._read_aloud is not None:
            self._read_aloud.close()
        if self._download:
            self._download.cancel.set()
        self._clear_timer()
        model, self._model, self._loaded = self._model, None, None
        if model is not None:
            model.close()

    def _silence_path(self, fetch: bool, timeout: float = 8) -> Path | None:
        found = self.files.installed(self.silence)
        if found or not fetch or time.monotonic() < self._silence_retry:
            return found
        try:
            return self.files.download(self.silence, timeout=timeout, attempts=1)
        except SpeechError:
            self._silence_retry = time.monotonic() + 600
            return None

    def _load(self, model: SpeechModel, acceleration: str):
        if acceleration == "auto" and self._cpu_for == model.id:
            acceleration = "cpu"
        with self._engine:
            if self._model is not None and self._loaded == (model.id, acceleration):
                return self._model
            self._unload()
            path = self.files.installed(model)
            if path is None:
                raise SpeechError(f"Download {model.name} in Voice settings first.")
            vad = self.files.installed(self.silence)
            self._loading = True
            try:
                try:
                    loaded = self._load_native(path, acceleration, vad)
                except (SpeechError, OSError) as exc:
                    if acceleration != "auto":
                        raise SpeechError(f"{model.name} could not load on the selected hardware.") from exc
                    acceleration, self._cpu_for = "cpu", model.id
                    try:
                        loaded = self._load_native(path, "cpu", vad)
                    except (SpeechError, OSError) as again:
                        raise SpeechError(f"{model.name} could not load.") from again
                self._model, self._loaded = loaded, (model.id, acceleration)
                return loaded
            finally:
                self._loading = False

    def prepare(self) -> None:
        prefs = self.prefs()
        if prefs.provider != "local" or not self.supported or self._uses_legacy(prefs) or self._busy or self._loading:
            return
        model = self._selected(prefs)
        if not self.files.ready(model):
            return

        def warm():
            try:
                self._load(model, prefs.acceleration)
                if not self._busy:
                    self._schedule(prefs.unload_timeout, PREPARED_IDLE_SECONDS if prefs.unload_timeout == "immediately" else 0)
            except SpeechError:
                _LOG.info("Speech model prewarm failed.")

        threading.Thread(target=warm, daemon=True).start()

    def _options(self, engine, model, prefs, language, live=False) -> tuple[dict, list]:
        entries = vocabulary(prefs.dictionary, prefs.dictionary_aliases, prefs.shared_dictionary)
        terms = [e.term for e in entries][:100]
        translate = prefs.translate_to_english and model.translation and language != "en" and not (live and engine.streaming)
        needs_vad = prefs.silence_filtering or not ((live and engine.streaming) or engine.long_form)
        vad = self._silence_path(fetch=not self._download) if needs_vad else None
        return {"language": language, "translate": translate, "filter": prefs.silence_filtering, "vad": str(vad) if vad else None,
                "vocabulary": terms if engine.vocabulary and not translate else []}, entries

    def _can_retry(self, prefs, engine) -> bool:
        return prefs.acceleration == "auto" and engine.backend.lower() != "cpu"

    def _retry_on_cpu(self, model):
        self._unload()
        self._cpu_for = model.id
        return self._load(model, "cpu")

    @staticmethod
    def _final(text, prefs, language, detected) -> tuple[str, str | None]:
        language = language if language != "auto" else (detected or "").replace("_", "-").split("-")[0].lower() or None
        if prefs.remove_filler_words:
            text = remove_fillers(text, language, prefs.correction_cue)
        return text.strip(), language

    def _local_model(self, prefs) -> SpeechModel:
        if not self._enabled() or prefs.provider == "off":
            raise SpeechError("Voice input is off.")
        if not self.supported:
            raise SpeechError("The speech engine is not installed.")
        model = self._selected(prefs)
        if not self.files.ready(model):
            raise SpeechError(f"Download {model.name} in Voice settings first.")
        if prefs.model_id != model.id:
            self._save(model_id=model.id)
        return model

    def transcribe(self, wav: bytes, duration: float, intent: str | None = None, *, preview: bool = False) -> DictationTranscript:
        prefs = self.prefs()
        intent = intent or prefs.language
        if not self._enabled() or prefs.provider == "off":
            raise SpeechError("Voice input is off.")
        pcm = to_16k(wav)
        if prefs.cloud:
            if preview:
                raise SpeechError("Cloud transcription runs when recording stops.")
            if self._blocked():
                raise SpeechError(self._blocked())
            language = intent if intent in CLOUD_LANGUAGES else "auto"
            entries = vocabulary(prefs.dictionary, prefs.dictionary_aliases, prefs.shared_dictionary)
            with self._exclusive(5):
                text = self.cloud.transcribe(prefs.provider, encode_wav_mono_float32(pcm, RATE), language=language,
                                             terms=[e.term for e in entries], model=prefs.cloud_model,
                                             remove_fillers=prefs.remove_filler_words, filter_silence=prefs.silence_filtering,
                                             cue=prefs.correction_cue)
            text, heard = self._final(corrector(entries, fuzzy=False)(text), prefs, language, None)
            return DictationTranscript(text=text, language=heard, duration_seconds=duration, local=False, device="cloud",
                                       model=f"{prefs.provider}:{self.cloud.model_for(prefs.provider, prefs.cloud_model)}",
                                       requested_language=intent)
        model = self._local_model(prefs)
        language = effective_language(model, intent)
        with self._exclusive(0 if preview else 30):
            engine = self._load(model, prefs.acceleration)
            for attempt in range(2):
                options, entries = self._options(engine, model, prefs, language)
                try:
                    reply = engine.call("transcribe", pcm, timeout=600, **options)
                    break
                except SpeechError:
                    if attempt or not self._can_retry(prefs, engine):
                        self._unload()
                        raise SpeechError("Transcription failed. Try recording again.") from None
                    engine = self._retry_on_cpu(model)
            text = corrector(entries, fuzzy=not options["vocabulary"])(reply["text"])
            text, heard = self._final(text, prefs, "en" if options["translate"] else language, reply.get("language"))
            return DictationTranscript(text=text, language=heard, duration_seconds=duration, model=model.id,
                                       device=engine.backend, requested_language=intent)

    # -- live streams ------------------------------------------------------
    def feed(self, stream_id: str, offset: int, data: bytes) -> tuple[str, str]:
        return self.feed_text(stream_id, offset, data)[:2]

    def feed_text(self, stream_id: str, offset: int, data: bytes) -> tuple[str, str, str]:
        """Append 16 kHz PCM16 at a sample offset. The first chunk opens the stream."""
        if len(data) % 2:
            raise SpeechError("Live audio must be 16 kHz PCM16.")
        stream = self._stream
        if stream is None or stream.id != stream_id:
            if offset:
                raise SpeechError("This live transcription ended.")
            prefs = self.prefs()
            if prefs.cloud:
                raise SpeechError("Cloud transcription runs when recording stops.")
            model = self._local_model(prefs)
            self._claim(5)
            try:
                stream = _Stream(self, stream_id, prefs, model)
            except BaseException:
                self._release()
                raise
            self._stream = stream
            self._watch(stream)
        stream.touched = time.monotonic()
        pcm = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768.0
        with stream.lock:
            if stream.closed:
                raise SpeechError("This live transcription ended.")
            if offset > stream.samples:
                raise SpeechError("Live audio arrived out of order.")
            pcm = pcm[stream.samples - offset:]
            if stream.samples + len(pcm) > MAX_SECONDS * RATE:
                pcm = pcm[:MAX_SECONDS * RATE - stream.samples]
            if len(pcm):
                try:
                    stream.feed(pcm)
                except SpeechError:
                    self._close_stream(stream, drop=True)
                    raise SpeechError("Live transcription failed.") from None
            return stream.committed, stream.tentative, stream.text

    def _watch(self, stream) -> None:
        def check():
            if self._stream is not stream:
                return
            if time.monotonic() - stream.touched > STREAM_IDLE_SECONDS:
                self.cancel_stream(stream.id)
            else:
                self._watch(stream)
        timer = threading.Timer(STREAM_IDLE_SECONDS / 2, check)
        timer.daemon = True
        timer.start()

    def finish(self, stream_id: str, duration: float) -> DictationTranscript | None:
        with self._state:
            stream = self._stream
            if stream is None or stream.id != stream_id:
                return None
            self._stream = None
        try:
            with stream.lock:
                stream.closed = True
                return stream.finish(duration)
        except SpeechError:
            self._unload()
            return None
        finally:
            self._release()

    def cancel_stream(self, stream_id: str) -> None:
        with self._state:
            stream = self._stream
            if stream is None or stream.id != stream_id:
                return
            self._stream = None
        self._close_stream(stream)

    def _close_stream(self, stream, drop: bool = False) -> None:
        with stream.lock:
            if stream.closed:
                return
            stream.closed = True
            self._stream = None if self._stream is stream else self._stream
            try:
                if drop:
                    raise SpeechError()
                stream.engine.call("reset", timeout=3)
            except SpeechError:
                self._unload()
        self._release()


class _Stream:
    def __init__(self, service: SpeechService, stream_id: str, prefs, model: SpeechModel):
        self.service, self.id, self.prefs, self.model = service, stream_id, prefs, model
        self.language = effective_language(model, prefs.language)
        self.lock = threading.RLock()
        self.chunks: list[np.ndarray] = []
        self.samples, self.closed, self.retried = 0, False, False
        self.committed = self.tentative = self.text = ""
        self.touched = time.monotonic()
        self.engine = service._load(model, prefs.acceleration)
        self._attempt(self._begin)

    def _begin(self):
        self.options, entries = self.service._options(self.engine, self.model, self.prefs, self.language, live=True)
        self.correct = corrector(entries, fuzzy=not self.options["vocabulary"])
        self.engine.call("begin", **self.options)
        for chunk in self.chunks:
            self._feed(chunk)

    def _attempt(self, work, again=False):
        try:
            return work()
        except SpeechError:
            if self.retried or not self.service._can_retry(self.prefs, self.engine):
                self.service._unload()
                raise
            self.retried = True
            self.engine = self.service._retry_on_cpu(self.model)
            try:
                self._begin()  # replays every chunk received so far
                return work() if again else None
            except SpeechError:
                self.service._unload()
                raise

    def _feed(self, chunk):
        preview = self.engine.call("feed", chunk).get("preview")
        if preview:
            self.committed, self.tentative = self.correct(preview["committed"]), self.correct(preview["tentative"])
            self.text = (self.correct(preview["full"]) if preview.get("full") else self.committed + self.tentative).strip()

    def feed(self, pcm):
        self.chunks.append(pcm)
        self.samples += len(pcm)
        self._attempt(lambda: self._feed(pcm))

    def finish(self, duration: float) -> DictationTranscript:
        reply = self._attempt(lambda: self.engine.call("finish", timeout=300), again=True)
        text = reply["text"]
        # Streaming decoders ignore vocabulary, so dictionary terms earn one final pass.
        if text and self.engine.streaming and self.options["vocabulary"]:
            try:
                options, _ = self.service._options(self.engine, self.model, self.prefs, self.language)
                text = self.engine.call("transcribe", np.concatenate(self.chunks), timeout=300, **options)["text"] or text
            except SpeechError:
                self.service._unload()
        text, heard = self.service._final(self.correct(text), self.prefs, "en" if self.options["translate"] else self.language, reply.get("language"))
        return DictationTranscript(text=text, language=heard, duration_seconds=duration, model=self.model.id,
                                   device=self.engine.backend, requested_language=self.prefs.language)


class SpeechSession:
    """Presents the service through the interface the dictation routes already use."""

    def __init__(self, service: SpeechService, stream_id: str | None = None):
        self.service, self.stream_id = service, stream_id

    def status(self):
        from agent.contracts.voice import DictationStatus
        now = self.service.status()
        ready = now.state in ("ready", "transcribing")
        loaded = ready and (now.load_state == "loaded" or now.provider != "local")
        state = "disabled" if now.state == "off" else "unavailable" if not ready else "ready" if loaded else "cold"
        return DictationStatus(enabled=now.state != "off", available=ready, ready=loaded, state=state, detail=now.detail,
                               model=now.model_id, device="cloud" if now.provider in CLOUD_PROVIDERS else now.acceleration)

    def prepare(self):
        from agent.voice.session import VoiceSessionError
        status = self.status()
        if not status.available:
            raise VoiceSessionError(status.detail)
        self.service.prepare()
        return status

    async def transcribe(self, audio, *, duration_seconds, language=None, dictionary=None):
        import asyncio
        from agent.voice.session import VoiceSessionError
        try:
            if self.stream_id:
                result = await asyncio.to_thread(self.service.finish, self.stream_id, duration_seconds)
                if result is not None:
                    return result
            return await asyncio.to_thread(self.service.transcribe, audio, duration_seconds, language or "auto")
        except SpeechError as exc:
            raise VoiceSessionError(str(exc)) from exc

    async def transcribe_partial(self, audio, *, language=None, dictionary=None):
        import asyncio
        from agent.contracts.voice import DictationPartial
        try:
            result = await asyncio.to_thread(self.service.transcribe, audio, 0, language or "auto", preview=True)
        except SpeechBusy:
            return DictationPartial(status="busy")
        except SpeechError:
            return DictationPartial(status="failed")
        return DictationPartial(status="ready", text=result.text, language=result.language)


_service: SpeechService | None = None
_service_lock = threading.Lock()


def get_speech_service() -> SpeechService:
    global _service
    with _service_lock:
        if _service is None:
            from agent.config import REPO_ROOT
            from agent.voice.history import get_dictation_store
            from agent.voice.session import get_dictation_session
            _service = SpeechService(
                get_dictation_store, SpeechModelStore(REPO_ROOT / "data/voice/speech/models", home=Path.home()),
                load=lambda path, acceleration, vad: NativeModel(path, acceleration, vad, REPO_ROOT / "data/logs/speech-worker.log"),
                legacy=get_dictation_session)
        return _service


def close_speech_service() -> None:
    global _service
    with _service_lock:
        service, _service = _service, None
    if service is not None:
        service.close()
