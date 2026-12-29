"""Read-aloud speech from downloaded models and hosted providers.

Catalog, lifecycle and request shapes adapted from T3 Code (MIT, see T3_LICENSE.txt).
The client asks for one short piece at a time, so playback starts early and
stopping needs no server session.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import os
import platform
import queue
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import uuid
import wave
import zipfile
from pathlib import Path
from urllib.parse import quote

import httpx

from agent.contracts.speech import (PROVIDER_NAMES, READ_ALOUD_CLOUD, NamedModel, ReadAloudAudio, ReadAloudCatalog,
                                    ReadAloudModel, ReadAloudRequest, SpeechDownloadError)
from agent.voice.speech_cloud import CloudSpeech
from agent.voice.speech_models import DownloadCancelled, SpeechError, SpeechModel, SpeechModelStore

_LOG = logging.getLogger(__name__)
_HERE = Path(__file__).parent
_DATA = json.loads((_HERE / "read_aloud_catalog.json").read_text(encoding="utf-8"))
VERSION = _DATA["version"]
CATALOG: dict[str, dict] = {m["id"]: m for m in _DATA["models"]}
IDLE_SECONDS = 600
MAX_BYTES = 32 * 1024 * 1024
ELEVEN = "https://api.elevenlabs.io"
ELEVEN_MODEL, ELEVEN_VOICE = "eleven_multilingual_v2", "JBFqnCBsd6RMkjVDRZzb"
ROUTER_CATALOG = "https://openrouter.ai/api/v1/models?output_modalities=speech&zdr=true"
ROUTER_DEFAULTS = ("qwen/qwen-audio-3.0-tts-flash", "elevenlabs/eleven-flash-v2.5")
_LOCAL_PATH = re.compile(r"(?:\b[A-Za-z]:[\\/]|(?<![\w:/.])/(?:home|Users|root)/)(?:[^\s\"'`<>|)\]]*[\\/])?")


def blocked_reason(privacy_mode: str) -> str:
    if privacy_mode == "local_only":
        return "Privacy is set to Local only, so replies stay on this computer."
    if privacy_mode == "ask_before_sharing":
        return "Privacy is set to Ask before sharing. Cloud read aloud needs Protect for me or Full context."
    return ""


def shareable(text: str, quick: bool = False) -> str:
    """Follows the disclosure broker: secrets never leave, other text goes as written."""
    try:
        from agent.privacy.disclosure import HARD_BLOCKED_LABELS
        from agent.privacy.scrubber import PrivacyScrubber
        scrubber = PrivacyScrubber()
        found = scrubber._regex_detections(text) if quick else scrubber.analyze(text)
        secret = any(d.label in HARD_BLOCKED_LABELS for d in found)
    except Exception as exc:  # noqa: BLE001 - fail closed
        raise SpeechError("This reply could not be checked for private details, so it was not sent.") from exc
    if secret:
        raise SpeechError("This reply looks like it holds a secret, so it was not sent. Use a voice on this computer.")
    return _LOCAL_PATH.sub("", text)


def wav(pcm: bytes, rate: int, channels: int = 1) -> bytes:
    pcm = pcm[:len(pcm) - len(pcm) % (2 * channels)]
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as sink:
        sink.setnchannels(channels)
        sink.setsampwidth(2)
        sink.setframerate(rate)
        sink.writeframes(pcm)
    return buffer.getvalue()


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"\n+|(?<=[.!?…])\s+|(?<=[。！？])", text) if s and re.search(r"\w", s)]


def _is_emoji_char(ch: str) -> bool:
    cp = ord(ch)
    return (
        0x1F300 <= cp <= 0x1FAFF
        or 0x2600 <= cp <= 0x27BF
        or 0x1F1E6 <= cp <= 0x1F1FF
        or cp in (0xFE0F, 0x200D)
    )


def supertonic(text: str) -> str:
    import unicodedata
    text = "".join(ch for ch in unicodedata.normalize("NFKD", text) if not _is_emoji_char(ch))
    for pattern, value in (("[–‑—]", "-"), ("_", " "), ("[“”]", '"'), ("[‘’´`]", "'"), (r"[\[\]|/#→←]", " "),
                           (r"[♥☆♡©\\]", ""), ("@", " at "), (r"\be\.g\.,", "for example,"), (r"\bi\.e\.,", "that is,")):
        text = re.sub(pattern, value, text)
    return re.sub(r"[ \t]+", " ", re.sub(r"\s+([,.!?;:'])", r"\1", text)).strip()


def _file(raw: dict) -> SpeechModel:
    return SpeechModel(raw["id"], raw["revision"], raw["filename"], raw["size"], raw["sha256"], url=raw.get("url", ""))


def files_of(model: dict) -> list[SpeechModel]:
    raw = [model["file"], *(v.get("file") or v.get("clip", {}).get("file") for v in model["voices"]), model.get("espeakData")]
    return list({f["filename"]: _file(f) for f in raw if f}.values())


def host_runtime() -> dict | None:
    arch = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(platform.machine().lower(), "")
    system = "linux" if sys.platform.startswith("linux") else sys.platform
    runtime = _DATA["runtimes"].get(f"{system}-{arch}")
    if runtime and runtime.get("minimumGlibc"):
        libc, version = platform.libc_ver()
        parts = lambda v: tuple(int(n) for n in v.split(".")[:2])
        if libc != "glibc" or not version or parts(version) < parts(runtime["minimumGlibc"]):
            return None
    return runtime


class NativeVoice:
    def __init__(self, library: Path, path: Path, backend: str, env: dict, log_path: Path | None = None):
        log = subprocess.DEVNULL
        if log_path is not None:
            log_path.parent.mkdir(parents=True, exist_ok=True)
            log = log_path.open("wb")
        try:
            self.process = subprocess.Popen(
                [sys.executable, "-u", str(_HERE / "read_aloud_worker.py")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log,
                env={**os.environ, **env, "VELLUM_VOICE_PARENT_PID": str(os.getpid()), "PYTHONUTF8": "1"},
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        finally:
            if log is not subprocess.DEVNULL:
                log.close()
        self._replies: queue.Queue = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()
        try:
            info, _ = self.call("load", 180, library=str(library), path=str(path), backend=backend,
                                threads=max(1, min(8, (os.cpu_count() or 4) - 1)))
        except Exception:
            self.close()
            raise
        self.backend, self.languages = info["backend"], info["languages"]

    def _read(self):
        try:
            while line := self.process.stdout.readline():
                reply = json.loads(line)
                self._replies.put((reply, self.process.stdout.read(reply["bytes"])))
        except (OSError, ValueError, KeyError):
            pass
        self._replies.put(None)

    @property
    def alive(self) -> bool:
        return self.process.poll() is None

    def call(self, kind: str, timeout: float = 120, **fields) -> tuple[dict, bytes]:
        try:
            self.process.stdin.write(json.dumps({"kind": kind, **fields}).encode() + b"\n")
            self.process.stdin.flush()
            got = self._replies.get(timeout=timeout)
        except (OSError, ValueError, queue.Empty):
            got = None
        if got is None:
            self.close()
            raise SpeechError("The local voice stopped responding.")
        if not got[0].get("ok"):
            raise SpeechError("The local voice could not read this text.")
        return got

    def speak(self, lines, language, options, clip) -> tuple[bytes, int]:
        reply, pcm = self.call("speak", lines=lines, language=language, options=options, clip=clip)
        return pcm, reply["rate"]

    def close(self) -> None:
        from agent.voice.speech import _kill
        _kill(self.process)


class _Job:
    def __init__(self, model: dict, size: int):
        self.model, self.size, self.done, self.state = model, size, 0, "downloading"
        self.cancel = threading.Event()
        self.thread: threading.Thread | None = None


class ReadAloud:
    def __init__(self, store, settings, cloud: CloudSpeech, root: Path, *, files: SpeechModelStore | None = None,
                 catalog: dict | None = None, runtime: dict | None | bool = True, load=NativeVoice):
        self.store, self.settings, self.cloud, self.root = store, settings, cloud, root
        self.files = files or SpeechModelStore(root / "models", home=Path.home())
        self.models = CATALOG if catalog is None else catalog
        self.runtime = host_runtime() if runtime is True else runtime
        self._load = load
        self.engine_dir = root / "runtime" / f"audio-cpp-{VERSION}"
        self.archive = _file({"id": "pingdotgg/audio.cpp", "revision": VERSION, **self.runtime}) if self.runtime else None
        self._state, self._engine = threading.RLock(), threading.Lock()
        self._job: _Job | None = None
        self._error: SpeechDownloadError | None = None
        self._voice, self._loaded, self._timer, self._short = None, "", None, None
        self._router: tuple[float, list[ReadAloudModel]] | None = None

    # -- catalog -----------------------------------------------------------
    def _blocked(self) -> str:
        return blocked_reason(self.settings().privacy_mode)

    def _runtime_ready(self) -> bool:
        return bool(self.runtime) and (self.engine_dir / ".complete").is_file() and (self.engine_dir / self.runtime["library"]).is_file()

    def _missing(self, model) -> list[SpeechModel]:
        return [f for f in files_of(model) if not self.files.ready(f)]

    def _installed(self, model) -> bool:
        espeak = (model.get("espeakData") or {}).get("filename")
        return all(f.filename == espeak for f in self._missing(model))

    def _default_local(self) -> str:
        return next((m for m, d in self.models.items() if self._installed(d)), next(iter(self.models), ""))

    def catalog(self, provider: str) -> ReadAloudCatalog:
        if provider != "local":
            try:
                if self._blocked():
                    raise SpeechError(self._blocked())
                models, default = self._cloud_models(provider)
                return ReadAloudCatalog(provider=provider, default_model=default, models=models)
            except SpeechError as exc:
                return ReadAloudCatalog(provider=provider, error=str(exc))
        if not self.runtime:
            return ReadAloudCatalog(provider="local", error="Local read-aloud models are not available on this computer.")
        job, extra = self._job, 0 if self._runtime_ready() else self.archive.size
        views = []
        for m in self.models.values():
            active = job if job and job.model["id"] == m["id"] else None
            installed = not active and self._installed(m)
            size = active.size if active else sum(f.size for f in files_of(m)) if installed else sum(f.size for f in self._missing(m)) + extra
            views.append(ReadAloudModel(
                id=m["id"], name=m["name"], description=m.get("description", ""), languages=m["languages"],
                voices=[NamedModel(id=v["id"], name=v.get("name") or v["id"]) for v in m["voices"]],
                recommended=m.get("recommended", False), speed_applied=m["appliesSpeed"], size=size,
                state=active.state if active else "installed" if installed else "downloadable",
                downloaded=active.done if active else 0, linked_from=self.files.linked_from(_file(m["file"])) if installed else ""))
        return ReadAloudCatalog(provider="local", default_model=self._default_local(), models=views, download_error=self._error)

    # -- installs ----------------------------------------------------------
    def _find(self, model_id: str) -> dict:
        if not self.runtime:
            raise SpeechError("Local read-aloud models are not available on this computer.")
        if model_id not in self.models:
            raise SpeechError("That read-aloud model is not in the catalog.")
        return self.models[model_id]

    def _idle(self):
        if self._job:
            raise SpeechError("Another read-aloud model is downloading. Wait for it or cancel it.")

    def download(self, model_id: str, select: bool = True) -> None:
        model = self._find(model_id)
        with self._state:
            if self._job and self._job.model["id"] == model_id:
                return
            self._idle()
            size = sum(f.size for f in self._missing(model)) + (0 if self._runtime_ready() else self.archive.size)
            job = self._job = _Job(model, size)
            self._error = None
            job.thread = threading.Thread(target=self._run, args=(job, select), daemon=True)
            job.thread.start()

    def _install(self, job: _Job) -> None:
        base = 0

        def fetch(item):
            nonlocal base
            if self.files.ready(item):
                return self.files.installed(item) or self.files.download(item, cancel=job.cancel)
            path = self.files.download(item, progress=lambda n: (setattr(job, "done", base + n), setattr(job, "state", "downloading")),
                                       verifying=lambda: setattr(job, "state", "verifying"), cancel=job.cancel)
            base += item.size
            job.done = base
            return path

        if not self._runtime_ready():
            self._unpack(fetch(self.archive))
            self.files.remove(self.archive)
        for item in files_of(job.model):
            fetch(item)

    def _unpack(self, archive: Path) -> None:
        staging = self.engine_dir.with_name(f"{self.engine_dir.name}.{uuid.uuid4().hex}.part")
        staging.mkdir(parents=True)
        try:
            if self.archive.filename.endswith(".zip"):
                with zipfile.ZipFile(archive) as bundle:
                    bundle.extractall(staging)
            else:
                with tarfile.open(archive) as bundle:
                    bundle.extractall(staging, filter="data")
            if not (staging / self.runtime["library"]).is_file():
                raise SpeechError("The speech engine download was incomplete.")
            (staging / ".complete").write_text(VERSION, encoding="utf-8")
            shutil.rmtree(self.engine_dir, ignore_errors=True)
            os.replace(staging, self.engine_dir)
            for old in self.engine_dir.parent.glob("audio-cpp-*"):
                if old != self.engine_dir:
                    shutil.rmtree(old, ignore_errors=True)
        except (zipfile.BadZipFile, tarfile.TarError) as exc:
            raise SpeechError("The speech engine could not be unpacked.") from exc
        finally:
            shutil.rmtree(staging, ignore_errors=True)

    def _run(self, job: _Job, select: bool) -> None:
        model_id = job.model["id"]
        try:
            self._install(job)
            prefs = self.store().preferences()
            if select and not job.cancel.is_set() and prefs.read_aloud_provider == "local" and prefs.read_aloud_model != model_id:
                self.store().update_preferences({"read_aloud_model": model_id, "read_aloud_voice": ""})
        except DownloadCancelled:
            pass
        except SpeechError as exc:
            self._error = SpeechDownloadError(model_id=model_id, message=str(exc))
        except Exception as exc:  # noqa: BLE001
            _LOG.warning("Read-aloud download failed: %s", type(exc).__name__)
            self._error = SpeechDownloadError(model_id=model_id, message="The model download failed. Try again.")
        finally:
            with self._state:
                self._job = None

    def cancel(self, model_id: str) -> None:
        job = self._job
        if job and job.model["id"] == model_id:
            job.cancel.set()
            job.thread.join(3)

    def remove(self, model_id: str) -> None:
        model = self._find(model_id)
        with self._engine, self._state:
            self._idle()
            if self._loaded == model_id:
                self._unload()
            others = [m for m in self.models.values() if m["id"] != model_id and self.files.ready(_file(m["file"]))]
            keep = {f.filename for m in others for f in files_of(m)}
            try:
                for item in files_of(model):
                    if item.filename not in keep:
                        self.files.remove(item)
                if not any(m.get("espeakData") for m in others):
                    shutil.rmtree(self.root / "cache", ignore_errors=True)
                if not others:
                    shutil.rmtree(self.engine_dir, ignore_errors=True)
            except OSError as exc:
                raise SpeechError("The model file could not be deleted.") from exc
        if self.store().preferences().read_aloud_model == model_id:
            self.store().update_preferences({"read_aloud_model": "", "read_aloud_voice": ""})

    def link(self, source: str) -> None:
        if not self.runtime:
            raise SpeechError("Local read-aloud models are not available on this computer.")
        with self._state:
            self._idle()
            everything = {f.filename: f for m in self.models.values() for f in files_of(m)}
            linked = {f.filename for f in self.files.link(everything.values(), source)}
            owners = [m for m in self.models.values() if m["file"]["filename"] in linked] or \
                     [m for m in self.models.values() if any(f.filename in linked for f in files_of(m))]
            if not owners:
                raise SpeechError("No file at that path matches a read-aloud model that is not installed yet.")
            self.download(owners[0]["id"])

    # -- local engine ------------------------------------------------------
    def _unload(self) -> None:
        if self._timer:
            self._timer.cancel()
        voice, self._voice, self._loaded, self._timer = self._voice, None, "", None
        if voice is not None:
            voice.close()

    def _expire(self) -> None:
        with self._engine:
            self._unload()

    def _rest(self) -> None:
        if self._timer:
            self._timer.cancel()
        if self._voice is not None:
            self._timer = threading.Timer(IDLE_SECONDS, self._expire)
            self._timer.daemon = True
            self._timer.start()

    def _cache(self) -> str:
        cache = str(self.root / "cache")
        # eSpeak truncates long data paths.
        if len(cache.encode()) + 60 < (230 if os.name == "nt" else 160):
            return cache
        self._short = self._short or tempfile.mkdtemp(prefix="vellum-voice-")
        return self._short

    def _engine_for(self, model: dict):
        if self._voice is not None and self._loaded == model["id"] and self._voice.alive:
            return self._voice
        self._unload()
        if not self._runtime_ready() or self._missing(model):
            with self._state:
                self._idle()
                job = self._job = _Job(model, sum(f.size for f in self._missing(model)) + (0 if self._runtime_ready() else self.archive.size))
                job.thread = threading.current_thread()
            try:
                self._install(job)
            except DownloadCancelled as exc:
                raise SpeechError("The speech engine download was cancelled.") from exc
            finally:
                with self._state:
                    self._job = None
        path = self.files.installed(_file(model["file"]))
        if path is None:
            raise SpeechError(f"Download {model['name']} in Voice settings first.")
        backend, env = "cpu" if model.get("cpuOnly") else self.runtime["backend"], {}
        if model.get("espeakData"):
            env = {"AUDIOCPP_ESPEAK_DATA": str(self.files.path(_file(model["espeakData"]))), "AUDIOCPP_ESPEAK_CACHE": self._cache()}
        if backend == "vulkan" and model.get("disableVulkanMmvq"):
            env["GGML_VK_DISABLE_MMVQ"] = "1"
        try:
            self._voice = self._load(self.engine_dir / self.runtime["library"], path, backend, env)
        except (SpeechError, OSError) as exc:
            raise SpeechError(f"{model['name']} could not load.") from exc
        self._loaded = model["id"]
        return self._voice

    def prepare(self) -> None:
        prefs = self.store().preferences()
        model = self.models.get(prefs.read_aloud_model or self._default_local())
        if prefs.read_aloud_provider != "local" or not model or not self._runtime_ready() or self._missing(model) \
                or self._loaded == model["id"] or self._engine.locked():
            return

        def warm():
            with self._engine:
                try:
                    self._engine_for(model)
                except SpeechError:
                    _LOG.info("Read-aloud prewarm failed.")
                self._rest()
        threading.Thread(target=warm, daemon=True).start()

    def _local(self, text: str, prefs) -> ReadAloudAudio:
        model = self._find(prefs.read_aloud_model or self._default_local())
        if not self._installed(model):
            raise SpeechError("Download a local read-aloud model in Voice settings.")
        voice = next((v for v in model["voices"] if v["id"] == prefs.read_aloud_voice), model["voices"][0])
        options, clip = dict(model.get("options") or {}), None
        if voice.get("clip"):
            clip = str(self.files.path(_file(voice["clip"]["file"])))
            if model.get("clipText"):
                options[model["clipText"]] = voice["clip"]["text"]
        elif voice.get("file"):
            options["voice_embedding_file"] = str(self.files.path(_file(voice["file"])))
        elif model.get("voiceOption", True):
            options["voice_id"] = voice["id"]
        if model["appliesSpeed"]:
            options["speed"] = f"{prefs.read_aloud_speed:g}"
        lines = sentences(text)
        if model.get("speakable") == "supertonic":
            lines = [line for line in map(supertonic, lines) if line]
        with self._engine:
            try:
                engine = self._engine_for(model)
                pcm, rate = engine.speak(lines, None, options, clip) if lines else (b"", 0)
            finally:
                self._rest()
        return _audio(wav(pcm or bytes(480), rate or 24000), "audio/wav", 1.0 if model["appliesSpeed"] else prefs.read_aloud_speed)

    # -- hosted providers --------------------------------------------------
    def _key(self, provider: str) -> str:
        key = self.cloud.key(provider)
        if not key:
            raise SpeechError(f"Add an API key for {PROVIDER_NAMES[provider]} in Voice settings.")
        return key

    def _send(self, provider: str, method: str, url: str, key: str = "", timeout: float = 10, **kwargs) -> httpx.Response:
        name = PROVIDER_NAMES[provider]
        headers = {} if not key else {"xi-api-key": key} if provider == "elevenlabs" else {"Authorization": f"Bearer {key}"}
        try:
            with self.cloud._client(timeout) as client, client.stream(method, url, headers=headers, **kwargs) as response:
                status = response.status_code
                if status in (401, 402, 403):
                    raise SpeechError(f"{name} rejected the API key. Check its permissions and billing.")
                if status == 429:
                    raise SpeechError(f"{name} reached a usage limit. Try again later.")
                if status in (400, 404) and method == "POST":
                    raise SpeechError(f"{name} could not use that model or voice. Choose another in Voice settings.")
                if not 200 <= status < 300:
                    raise httpx.HTTPError(str(status))
                body = bytearray()
                for chunk in response.iter_bytes():
                    body += chunk
                    if len(body) > MAX_BYTES:
                        raise httpx.HTTPError("too large")
                return httpx.Response(status, headers={"content-type": response.headers.get("content-type", "")}, content=bytes(body))
        except httpx.HTTPError as exc:
            raise SpeechError(f"{name} could not generate speech. Try again later.") from exc

    def _cloud_models(self, provider: str) -> tuple[list[ReadAloudModel], str]:
        try:
            if provider == "openrouter":
                if self._router is None or time.monotonic() - self._router[0] > 600:
                    found = self._send(provider, "GET", ROUTER_CATALOG).json()["data"]
                    self._router = (time.monotonic(), [ReadAloudModel(id=m["id"], name=m.get("name") or m["id"], voices=[
                        NamedModel(id=v, name=v) for v in m.get("supported_voices") or []]) for m in found])
                models = self._router[1]
                ids = [m.id for m in models]
                return models, next((d for d in ROUTER_DEFAULTS if d in ids), ids[0] if ids else "")
            key = self._key(provider)
            if provider == "xai":
                found = self._send(provider, "GET", "https://api.x.ai/v1/tts/voices", key).json()["voices"]
                return [ReadAloudModel(id="grok-tts", name="Grok TTS", speed_applied=True,
                                       voices=[NamedModel(id=v["voice_id"], name=v["voice_id"]) for v in found])], "grok-tts"
            found = self._send(provider, "GET", f"{ELEVEN}/v1/models", key).json()
            voices = [NamedModel(id=v["voice_id"], name=v["name"]) for v in
                      self._send(provider, "GET", f"{ELEVEN}/v2/voices?page_size=100", key).json()["voices"]]
            return [ReadAloudModel(id=m["model_id"], name=m.get("name") or m["model_id"], voices=voices)
                    for m in found if m.get("can_do_text_to_speech") is not False], ELEVEN_MODEL
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            raise SpeechError(f"{PROVIDER_NAMES[provider]} voices are unavailable right now.") from exc

    def _hosted(self, provider: str, text: str, prefs) -> ReadAloudAudio:
        key = self._key(provider)
        model, voice, speed = prefs.read_aloud_model, prefs.read_aloud_voice, prefs.read_aloud_speed
        if provider == "xai":
            url, body = "https://api.x.ai/v1/tts", {"text": text, "voice_id": voice or "eve", "language": "auto", "speed": speed,
                                                    "output_format": {"codec": "pcm", "sample_rate": 24000}}
        elif provider == "elevenlabs":
            url = f"{ELEVEN}/v1/text-to-speech/{quote(voice or ELEVEN_VOICE, safe='')}?output_format=mp3_44100_64"
            body = {"text": text, "model_id": model or ELEVEN_MODEL}
        else:
            models, default = self._cloud_models(provider)
            chosen = next((m for m in models if m.id == (model or default)), None)
            if chosen is None:
                raise SpeechError("Choose an available OpenRouter speech model in Voice settings.")
            voice = voice or (chosen.voices[0].id if chosen.voices else "")
            url, body = "https://openrouter.ai/api/v1/audio/speech", {
                "input": text, "model": chosen.id, **({"voice": voice} if voice else {}), "response_format": "pcm",
                "provider": {"zdr": True, "data_collection": "deny"}}
        if self.cloud.key(provider) != key:
            raise SpeechError(f"The {PROVIDER_NAMES[provider]} API key changed. Start reading again.")
        response = self._send(provider, "POST", url, key, 60, json=body)
        data, kind = response.content, response.headers.get("content-type", "").lower()
        failed = SpeechError(f"{PROVIDER_NAMES[provider]} returned audio Vellum cannot play.")
        if not data or "json" in kind or kind.startswith("text/"):
            raise failed
        if provider == "xai":
            return _audio(wav(data, 24000), "audio/wav", 1.0)
        if provider == "openrouter" and re.match(r"audio/(pcm|l16)\b", kind):
            rate = int((re.search(r"rate=(\d+)", kind) or [0, 24000])[1])
            channels = int((re.search(r"channels=(\d+)", kind) or [0, 1])[1])
            if channels not in (1, 2) or not 8000 <= rate <= 96000:
                raise failed
            return _audio(wav(data, rate, channels), "audio/wav", speed)
        return _audio(data, "audio/wav" if data[:4] == b"RIFF" else "audio/mpeg", speed)

    def speak(self, request: ReadAloudRequest) -> ReadAloudAudio:
        prefs = self.store().preferences()
        if prefs.read_aloud_provider != request.provider:
            raise SpeechError("The read-aloud provider changed. Start reading again.")
        if request.provider not in READ_ALOUD_CLOUD:
            return self._local(request.text, prefs)
        if self._blocked():
            raise SpeechError(self._blocked())
        if request.screen:
            shareable(request.screen, quick=True)
        text = shareable(request.text)
        if not re.search(r"\w", text):
            return _audio(wav(bytes(480), 24000), "audio/wav", 1.0)
        return self._hosted(request.provider, text, prefs)

    def changed(self, prefs) -> None:
        if self._voice is not None and (prefs.read_aloud_provider != "local" or (prefs.read_aloud_model or self._loaded) != self._loaded):
            threading.Thread(target=self._expire, daemon=True).start()

    def close(self) -> None:
        if self._job:
            self._job.cancel.set()
        self._unload()
        if self._short:
            shutil.rmtree(self._short, ignore_errors=True)


def _audio(data: bytes, mime: str, rate: float) -> ReadAloudAudio:
    return ReadAloudAudio(audio=base64.b64encode(data).decode(), mime=mime, rate=rate)
