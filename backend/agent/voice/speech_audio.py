"""Silence gating and chunking for 16 kHz speech audio.

Adapted from T3 Code's speech audio owner (MIT, Copyright (c) 2026 T3 Tools Inc.).
"""

from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass

import numpy as np


@dataclass
class SpeechAudio:
    frame: int
    filter_silence: bool
    native_streaming: bool
    long_form: bool
    maximum: int
    minimum: int
    target: int
    prefill: int
    onset: int
    tail: int

    def __post_init__(self) -> None:
        self.blocks: list[tuple[int, np.ndarray]] = []
        self.probs: list[float] = []
        self.keep: list[bool] = []
        self.length = 0
        self.start = 0
        self.stream_at = 0
        self.in_speech = False
        self.onset_count = 0
        self.hangover = 0

    @classmethod
    def create(cls, *, frame_samples: int, filter_silence: bool, native_streaming: bool,
               long_form: bool, max_audio_ms: int) -> "SpeechAudio":
        rate = 16_000
        maximum = min(40 * rate, max(1, int(max_audio_ms * rate / 2000)) if max_audio_ms > 0 else 40 * rate)
        return cls(frame_samples, filter_silence, native_streaming, long_form, maximum,
                   min(5 * rate, maximum // 4), min(30 * rate, int(maximum * 0.75)),
                   int(np.ceil(0.45 * rate / frame_samples)), int(np.ceil(0.06 * rate / frame_samples)),
                   int(np.ceil((1.65 if native_streaming else 0.45) * rate / frame_samples)))

    def append(self, pcm: np.ndarray) -> None:
        pcm = np.asarray(pcm, dtype=np.float32).reshape(-1)
        self.blocks.append((self.length, pcm))
        self.length += len(pcm)

    def score(self, first: int, scores: list[float]) -> None:
        if first != len(self.probs) or any(not np.isfinite(p) or p < 0 or p > 1 for p in scores):
            raise ValueError("Invalid silence frame sequence.")
        for probability in scores:
            index = len(self.probs)
            self.probs.append(float(probability))
            self.keep.append(False)
            voiced = probability > 0.3
            if not self.in_speech and voiced:
                self.onset_count += 1
                if self.onset_count >= self.onset:
                    self.in_speech = True
                    self.hangover = self.tail
                    self.onset_count = 0
                    for kept in range(max(0, index - self.prefill), index + 1):
                        self.keep[kept] = True
            elif self.in_speech and voiced:
                self.hangover = self.tail
                self.keep[index] = True
            elif self.in_speech and self.hangover > 0:
                self.hangover -= 1
                self.keep[index] = True
            else:
                self.in_speech = False
                self.onset_count = 0

    def audio(self) -> np.ndarray:
        return self._raw(0, self.length)

    def _raw(self, start: int, end: int) -> np.ndarray:
        output = np.zeros(max(0, end - start), dtype=np.float32)
        first = max(0, bisect_right(self.blocks, start, key=lambda block: block[0]) - 1)
        for origin, pcm in self.blocks[first:]:
            if origin >= end:
                break
            left, right = max(start, origin), min(end, origin + len(pcm))
            if left < right:
                output[left - start:right - start] = pcm[left - origin:right - origin]
        return output

    def _read(self, start: int, end: int) -> np.ndarray:
        if start >= end:
            return np.zeros(0, dtype=np.float32)
        if not self.filter_silence:
            return self._raw(start, end)
        first, last = start // self.frame, (end - 1) // self.frame
        if not any(self.keep[frame] for frame in range(first, last + 1) if frame < len(self.keep)):
            return np.zeros(0, dtype=np.float32)
        pcm = self._raw(start, end)
        count = 0
        at = start
        while at < end:
            frame = at // self.frame
            stop = min(end, (frame + 1) * self.frame)
            if frame < len(self.keep) and self.keep[frame]:
                if count != at - start:
                    pcm[count:count + stop - at] = pcm[at - start:stop - start]
                count += stop - at
            at = stop
        return pcm[:count]

    def _pauses(self, samples: int, final: bool) -> list[tuple[int, float]]:
        rate = 16_000
        segments: list[tuple[int, int]] = []
        speech = silence = None
        for index, probability in enumerate(self.probs):
            at = index * self.frame
            if probability >= 0.5:
                silence = None
                speech = at if speech is None else speech
            elif probability < 0.35 and speech is not None:
                silence = at if silence is None else silence
                if at - silence >= 0.1 * rate:
                    if silence - speech > 0.25 * rate:
                        segments.append((speech, silence))
                    speech = silence = None
        if speech is not None and samples - speech > 0.25 * rate:
            segments.append((speech, samples))
        candidates, end = [], 0
        for begin, stop in segments:
            if begin > end:
                candidates.append(((end + begin) // 2, (begin - end) / rate))
            end = stop
        if final and samples > end:
            candidates.append(((end + samples) // 2, (samples - end) / rate))
        return candidates

    def take(self, final: bool = False) -> list[np.ndarray]:
        samples = min(self.length, len(self.probs) * self.frame)
        if final and self.onset_count:
            for index in range(max(0, len(self.probs) - 1 - self.prefill), len(self.probs)):
                self.keep[index] = True
        if self.native_streaming:
            output = self._read(self.stream_at, samples)
            last = self.stream_at
            for index in range(self.stream_at // self.frame, len(self.probs)):
                if not self.filter_silence or self.keep[index]:
                    last = min(samples, (index + 1) * self.frame)
            self.stream_at = max(last, max(0, samples - self.prefill * self.frame))
            return [output] if len(output) else []
        # Offline models without a long-form window are cut at pauses.
        chunks: list[np.ndarray] = []
        eligible = not self.long_form
        lookahead = max(self.minimum, (self.prefill + self.onset) * self.frame)
        limit = self.maximum + (0 if final else lookahead)
        candidates = self._pauses(samples, final) if eligible and samples - self.start > limit else []
        while eligible and samples - self.start > limit:
            best = fallback = None
            for at, gap in candidates:
                position = at - self.start
                if position < self.minimum or position > self.maximum:
                    continue
                off = (position - self.target) / 16_000
                score = min(gap, 1) - abs(off) * (0.1 if off > 0 else 0.05)
                if fallback is None or score > fallback[1]:
                    fallback = (at, score)
                if samples - at >= self.minimum and (best is None or score > best[1]):
                    best = (at, score)
            remaining = samples - self.start
            hard = self.start + (remaining // 2 if remaining < self.maximum + self.minimum else self.maximum)
            chosen = best or fallback
            cut = chosen[0] if chosen else hard
            chunk = self._read(self.start, cut)
            if len(chunk):
                chunks.append(chunk)
            self.start = cut
        if final and samples > self.start:
            chunk = self._read(self.start, samples)
            if len(chunk):
                chunks.append(chunk)
            self.start = samples
        return chunks
