"""Isolated transcribe.cpp worker for catalog speech models.

Each request is one JSON line followed by `bytes` raw little-endian float32
samples. The flow follows T3 Code's dictation worker (MIT, see T3_LICENSE.txt).
"""

from __future__ import annotations

import json
import math
import os
import sys
import threading
import traceback

import numpy as np

from speech_audio import SpeechAudio
from worker_lifecycle import watch_parent

FRAME = 512


def gpu_devices(speech):
    for device in speech.backends():
        if device.device_type in ("gpu", "igpu"):
            yield json.dumps([device.kind, device.device_id or device.name], separators=(",", ":")), device


def native_language(advertised, language):
    """transcribe.cpp only accepts the model's own spelling, such as de-DE."""
    if not language or language == "auto":
        return None
    tag = lambda value: value.lower().replace("_", "-")
    wanted = tag(language)
    for entry in advertised:
        if entry == language or tag(entry) == wanted:
            return entry
    if "-" not in wanted:
        for entry in advertised:
            if tag(entry).split("-")[0] == wanted:
                return entry
    return language


class Worker:
    def __init__(self, speech):
        self.speech = speech
        self.model = self.vad_model = self.vad = None
        self.session = self.offline = self.stream = self.audio = None

    def load(self, request):
        speech, acceleration = self.speech, request["acceleration"]
        if acceleration.startswith("gpu:"):
            device = dict(gpu_devices(speech)).get(acceleration[4:])
            if device is None:
                raise RuntimeError("The selected speech GPU is unavailable.")
            self.model = speech.Model(request["path"], device=device)
        else:
            self.model = speech.Model(request["path"], backend=acceleration)
        self.threads = request["threads"]
        caps = self.model.capabilities
        self.low_latency = None
        device = self.model.device
        if device is not None and device.device_type == "gpu" and caps.supports_streaming:
            buffered = speech.ParakeetBufferedStreamOptions(chunk_ms=560, right_ms=560)
            if self.model.accepts(buffered):
                self.low_latency = buffered
        if request.get("vad"):
            try:
                self.load_vad(request["vad"])
            except Exception:
                self.drop_vad()
        if caps.supports_streaming and self.model.backend.lower() != "cpu":
            # GPU shaders compile on first use; do that while loading.
            try:
                self.begin({}, True)
                self.feed(np.zeros(16000, np.float32))
            except Exception:
                traceback.print_exc()
            finally:
                self.reset()
        return {"backend": self.model.backend, "streaming": caps.supports_streaming,
                "long_form": self.model.supports("long_form"), "translation": caps.supports_translate,
                "vocabulary": self.model.supports("vocabulary")}

    def load_vad(self, path):
        if self.vad_model is not None:
            return
        self.vad_model = self.speech.Model(path, backend="cpu")
        info = self.vad_model.vad_info
        if info.sample_rate != 16000 or info.frame_samples != FRAME:
            raise RuntimeError("Unsupported Silero frames.")
        self.vad = self.vad_model.vad_session(n_threads=1)

    def drop_vad(self):
        if self.vad is not None:
            self.vad.close()
        if self.vad_model is not None:
            self.vad_model.close()
        self.vad = self.vad_model = None

    def reset(self):
        if self.stream is not None:
            self.stream.reset()
        for session in (self.session, self.offline):
            if session is not None:
                session.close()
        self.session = self.offline = self.stream = self.audio = None

    def new_audio(self, filtered):
        return SpeechAudio.create(frame_samples=FRAME, filter_silence=filtered, native_streaming=self.native,
                                  long_form=self.model.supports("long_form"), max_audio_ms=self.model.capabilities.max_audio_ms)

    def open_stream(self):
        if self.native:
            self.session = self.model.session(n_threads=self.threads)
            self.stream = self.session.stream(**self.options, family=self.low_latency)

    def begin(self, request, live):
        self.reset()
        caps = self.model.capabilities
        self.options = {"timestamps": "none"}
        hint = native_language(caps.languages, request.get("language"))
        if hint:
            self.options["language"] = hint
        if request.get("translate"):
            self.options.update(task="translate", target_language="en")
        if request.get("vocabulary"):
            self.options["vocabulary"] = request["vocabulary"]
        self.native = bool(live and caps.supports_streaming)
        self.texts, self.heard, self.detected = [], False, None
        filtered = bool(request.get("filter"))
        self.use_vad = bool(request.get("vad")) and (filtered or (not self.native and not self.model.supports("long_form")))
        if self.use_vad:
            try:
                self.load_vad(request["vad"])
                self.vad.stream_reset()
            except Exception:
                self.drop_vad()
                self.use_vad = False
        self.audio = self.new_audio(self.use_vad and filtered)
        self.open_stream()

    def run(self, pcm):
        try:
            if self.offline is None:
                self.offline = self.model.session(n_threads=self.threads)
            result = self.offline.run(pcm, **self.options)
            self.texts.append(result.text.strip())
            self.detected = self.detected or result.language or None
        except Exception as exc:
            if self.offline is not None:
                self.offline.close()
                self.offline = None
            if isinstance(exc, self.speech.InputTooShort):
                return
            if not isinstance(exc, (self.speech.OutputTruncated, self.speech.InputTooLong)) or len(pcm) <= 4000:
                raise
            middle = len(pcm) // 2
            self.run(pcm[:middle])
            self.run(pcm[middle:])

    def score_all(self, final):
        count = math.ceil(self.audio.length / FRAME) if final else self.audio.length // FRAME
        done = len(self.audio.probs)
        self.audio.score(done, [1.0] * (count - done))

    def feed(self, pcm=None, final=False):
        if pcm is not None and len(pcm):
            self.audio.append(pcm)
        else:
            pcm = None
        if self.use_vad:
            try:
                if pcm is not None:
                    result = self.vad.stream_feed(pcm)
                    self.audio.score(result.first_frame, list(result.probs))
                    if len(self.audio.probs) != self.audio.length // FRAME:
                        raise ValueError("Incomplete Silero frames.")
                if final:
                    result = self.vad.stream_flush()
                    self.audio.score(result.first_frame, list(result.probs))
                    if len(self.audio.probs) != math.ceil(self.audio.length / FRAME):
                        raise ValueError("Incomplete Silero tail.")
            except Exception:
                traceback.print_exc()
                raw = self.audio.audio()
                self.use_vad = False
                self.reset()
                self.texts, self.heard = [], False
                self.audio = self.new_audio(False)
                self.audio.append(raw)
                self.score_all(final)
                self.open_stream()
        else:
            self.score_all(final)
        preview = None
        for chunk in self.audio.take(final):
            if not len(chunk):
                continue
            self.heard = True
            if self.native:
                update = self.stream.feed(chunk)
                if update.committed_changed or update.tentative_changed:
                    text = self.stream.text()
                    # After a revision the joined halves can lose a space; the raw hypothesis keeps it.
                    preview = {"committed": text.committed, "tentative": text.tentative, "full": text.full}
            else:
                self.run(chunk)
                preview = {"committed": " ".join(t for t in self.texts if t), "tentative": ""}
        return preview

    def finish(self):
        try:
            self.feed(None, True)
            if self.native:
                text = ""
                if self.heard:
                    self.stream.finalize()
                    text = self.stream.text().full
            else:
                text = " ".join(t for t in self.texts if t)
            return {"text": text.strip(), "language": self.detected}
        finally:
            self.reset()

    def handle(self, request, pcm):
        kind = request["kind"]
        if kind == "load":
            return self.load(request)
        if kind == "begin":
            self.begin(request, True)
            return {}
        if kind == "feed":
            return {"preview": self.feed(pcm)}
        if kind == "finish":
            return self.finish()
        if kind == "reset":
            self.reset()
            return {}
        if kind == "transcribe":
            self.begin(request, False)
            self.feed(pcm)
            return self.finish()
        raise ValueError("Unknown speech request.")


def main():
    # Native code may write to fd 1; keep the protocol on its own descriptor.
    out = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr

    def reply(**data):
        out.write(json.dumps(data) + "\n")
        out.flush()

    threading.Thread(target=watch_parent, daemon=True).start()
    import transcribe_cpp as speech
    speech.set_log_callback(lambda level, message: sys.stderr.write(message) if level in (2, 3) else None)
    if sys.argv[1:] == ["devices"]:
        reply(ok=True, devices=[{"id": key, "name": (d.description or d.name).strip(), "type": d.device_type}
                                for key, d in gpu_devices(speech)])
        os._exit(0)
    worker, source = Worker(speech), sys.stdin.buffer
    while line := source.readline():
        request = json.loads(line)
        size = int(request.get("bytes", 0))
        pcm = np.frombuffer(source.read(size), dtype="<f4").astype(np.float32) if size else None
        try:
            reply(ok=True, **worker.handle(request, pcm))
        except Exception as exc:
            traceback.print_exc()
            reply(ok=False, error=type(exc).__name__)
    os._exit(0)


if __name__ == "__main__":
    main()
