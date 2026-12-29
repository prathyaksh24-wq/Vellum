"""Isolated audio.cpp worker for local read-aloud models.

Each request is one JSON line. Each reply is one JSON line followed by `bytes`
little-endian 16-bit mono samples. The C bindings and retry rules are adapted
from T3 Code (MIT, see T3_LICENSE.txt).
"""

from __future__ import annotations

import ctypes as C
import json
import os
import re
import struct
import sys
import threading
import traceback
from pathlib import Path

import numpy as np

from worker_lifecycle import watch_parent

P, S, I, Z = C.c_void_p, C.c_char_p, C.c_int, C.c_size_t
out = C.POINTER


class Backend(C.Structure):
    _fields_ = [("backend", S), ("device", I), ("threads", I)]


SIGNATURES = {
    "abi_version": (C.c_uint32,), "last_error": (S,), "status_string": (S, I),
    "registry_create": (I, S, out(P)), "model_load": (I, P, S, P, P, out(P)), "model_free": (None, P),
    "model_supports": (I, P, S, S), "model_language_count": (Z, P), "model_language": (I, P, Z, out(S)),
    "session_create": (I, P, S, S, out(Backend), P, out(P)), "session_free": (None, P),
    "session_run": (I, P, P, out(P)), "result_free": (None, P),
    "stream_start": (I, P, P), "stream_next_event": (I, P, out(P)), "stream_reset": (I, P),
    "event_free": (None, P), "event_as_result": (P, P), "result_named_audio_count": (Z, P),
    "result_audio": (I, P, out(P), out(Z), out(I), out(I)),
    "result_named_audio": (I, P, Z, out(S), out(P), out(Z), out(I), out(I)),
    "request_create": (P,), "request_free": (None, P), "request_set_text": (I, P, S, S),
    "request_set_option": (I, P, S, S), "request_set_voice_audio": (I, P, out(C.c_float), Z, I, I),
}


def halves(text):
    middle = len(text) // 2
    for marks in (r"[!.?…]\s|[。！？]", r"[:;]\s|[：；]", r"[,—]\s|[，、]", r"\s"):
        ends = [m.end() for m in re.finditer(marks, text)]
        at = next((e for e in reversed(ends) if e <= middle), ends[0] if ends else 0)
        if 0 < at < len(text):
            return [text[:at], text[at:]]
    return [text[:middle], text[middle:]] if len(text) > 1 else []


def read_clip(path):
    data, at, channels, rate, bits = Path(path).read_bytes(), 12, 0, 0, 0
    while at + 8 <= len(data):
        kind, size = data[at:at + 4], struct.unpack_from("<I", data, at + 4)[0]
        if kind == b"fmt ":
            channels, rate = struct.unpack_from("<HI", data, at + 10)
            bits = struct.unpack_from("<H", data, at + 22)[0]
        elif kind == b"data":
            if bits != 16 or not channels:
                raise ValueError("Voice clips must be 16-bit PCM WAV.")
            count = min(size, len(data) - at - 8) // (2 * channels) * channels
            return np.frombuffer(data, "<i2", count, at + 8).astype(np.float32) / 32768.0, rate, channels
        at += 8 + size + (size & 1)
    raise ValueError("The voice clip has no audio.")


def limit(samples, rate, ceiling=0.89):
    """Turn peaks down smoothly; several models overshoot full scale."""
    span = max(1, round(rate * 0.005))
    blocks = -(-len(samples) // span)
    padded = np.pad(samples, (0, blocks * span - len(samples)))
    peaks = np.abs(padded).reshape(blocks, span).max(axis=1)
    need = np.minimum(1.0, ceiling / np.maximum(peaks, 1e-6))
    if need.min() >= 1:
        return samples
    release = 1 - np.exp(-span / (rate * 0.15))
    gain, level = need.copy(), 1.0
    for i, target in enumerate(need.tolist()):
        level = target if target < level else level + (target - level) * release
        gain[i] = level
    edges = np.minimum(np.r_[gain[:1], gain], np.r_[gain, gain[-1:]])
    curve = np.interp(np.arange(len(samples)), np.arange(blocks + 1) * span, edges)
    return samples * curve


class Model:
    def __init__(self, library, path, backend, threads):
        library = os.path.abspath(library)
        if os.name == "nt":
            self._dlls = os.add_dll_directory(os.path.dirname(library))
        lib = C.CDLL(library)
        for name, (result, *args) in SIGNATURES.items():
            fn = getattr(lib, "audiocpp_" + name)
            fn.restype, fn.argtypes = result, args
            setattr(self, name, fn)
        if self.abi_version() >> 16 != 0:
            raise RuntimeError("Unsupported audio.cpp ABI version.")
        self.registry, self.path, self.threads, self.clips = P(), path.encode(), threads, {}
        self.check(self.registry_create(None, C.byref(self.registry)), "registry")
        self.open(backend)

    def check(self, status, what):
        if status:
            raise RuntimeError(f"audio.cpp {what} failed ({(self.status_string(status) or b'').decode()}): "
                               f"{(self.last_error() or b'').decode('utf-8', 'replace')}")

    def session_on(self, backend):
        session, config = P(), Backend(backend.encode(), 0, self.threads)
        self.check(self.session_create(self.model, b"tts", self.mode, C.byref(config), None, C.byref(session)), backend)
        return session

    def open(self, backend):
        self.model = P()
        self.check(self.model_load(self.registry, self.path, None, None, C.byref(self.model)), "load")
        self.streaming = self.model_supports(self.model, b"tts", b"streaming") == 1
        if not self.streaming and not self.model_supports(self.model, b"tts", b"offline"):
            raise RuntimeError("This model does not support text to speech.")
        self.mode, self.backend = (b"streaming" if self.streaming else b"offline"), backend
        try:
            self.session = self.session_on(backend)
        except RuntimeError:
            if backend == "cpu":
                raise
            traceback.print_exc()
            self.backend, self.session = "cpu", self.session_on("cpu")
        self.languages = []
        for i in range(self.model_language_count(self.model)):
            value = S()
            if self.model_language(self.model, i, C.byref(value)) == 0 and value.value:
                self.languages.append(value.value.decode())

    def audio(self, result):
        data, frames, rate, channels = P(), Z(), I(), I()
        fields = (C.byref(data), C.byref(frames), C.byref(rate), C.byref(channels))
        if self.result_named_audio_count(result) > 0:
            self.check(self.result_named_audio(result, 0, C.byref(S()), *fields), "read")
        else:
            self.check(self.result_audio(result, *fields), "read")
        count = frames.value * channels.value
        if not count:
            return np.zeros(0, np.float32), rate.value
        samples = np.ctypeslib.as_array(C.cast(data, out(C.c_float)), (count,)).copy()
        return samples.reshape(-1, channels.value).mean(axis=1), rate.value

    def say(self, text, language, options, clip):
        request = self.request_create()
        if not request:
            raise RuntimeError("audio.cpp could not allocate a request.")
        parts, rate = [], 0
        try:
            self.check(self.request_set_text(request, text.encode(), language.encode() if language else None), "text")
            for key, value in options.items():
                self.check(self.request_set_option(request, key.encode(), value.encode()), key)
            if clip:
                if clip not in self.clips:
                    self.clips[clip] = read_clip(clip)
                samples, clip_rate, channels = self.clips[clip]
                self.check(self.request_set_voice_audio(request, samples.ctypes.data_as(out(C.c_float)),
                                                        len(samples) // channels, clip_rate, channels), "voice")
            if self.streaming:
                self.check(self.stream_start(self.session, request), "stream")
            else:
                result = P()
                try:
                    self.check(self.session_run(self.session, request, C.byref(result)), "synthesis")
                    return self.audio(result)
                finally:
                    if result.value:
                        self.result_free(result)
        finally:
            self.request_free(request)
        try:
            while True:
                event = P()
                self.check(self.stream_next_event(self.session, C.byref(event)), "synthesis")
                if not event.value:
                    break
                try:
                    samples, rate = self.audio(self.event_as_result(event))
                    parts.append(samples)
                finally:
                    self.event_free(event)
        finally:
            self.stream_reset(self.session)
        return (np.concatenate(parts) if parts else np.zeros(0, np.float32)), rate

    def speak(self, lines, language, options, clip):
        pending, parts, rate = [(line, False) for line in lines], [], 0
        while pending:
            text, retried = pending.pop(0)
            try:
                samples, got = self.say(text, language, options, clip)
            except RuntimeError as exc:
                why = str(exc)
                unknown = re.search(r"no entry for codepoint (\d+)", why)
                if not retried and "Kitten TTS 2 sampler has no finite logits" in why:
                    if self.backend == "vulkan":
                        self.session_free(self.session)
                        self.model_free(self.model)
                        self.open("cpu")
                    pending.insert(0, (text, True))
                elif unknown and chr(int(unknown[1])) in text:
                    skipped = text.replace(chr(int(unknown[1])), " ")
                    if skipped.strip():
                        pending.insert(0, (skipped, retried))
                elif re.search(r"exceeds \d+ symbols", why) and halves(text):
                    pending[:0] = [(half, retried) for half in halves(text)]
                else:
                    raise
                continue
            if len(samples):
                parts.append(samples)
                rate = got
        if not parts:
            return b"", 0
        samples = limit(np.nan_to_num(np.concatenate(parts), nan=0.0, posinf=0.0, neginf=0.0), rate)
        return (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes(), rate


def main():
    sink = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    sys.stdout = sys.stderr

    def reply(data=b"", **fields):
        sink.write(json.dumps({**fields, "bytes": len(data)}).encode() + b"\n" + data)
        sink.flush()

    threading.Thread(target=watch_parent, daemon=True).start()
    model, source = None, sys.stdin.buffer
    while line := source.readline():
        request = json.loads(line)
        try:
            if request["kind"] == "load":
                model = Model(request["library"], request["path"], request["backend"], request["threads"])
                reply(ok=True, backend=model.backend, languages=model.languages)
            else:
                data, rate = model.speak(request["lines"], request.get("language"), request.get("options") or {}, request.get("clip"))
                reply(data, ok=True, rate=rate)
        except Exception as exc:
            traceback.print_exc()
            reply(ok=False, error=type(exc).__name__)
    os._exit(0)


if __name__ == "__main__":
    main()
