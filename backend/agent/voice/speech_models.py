"""Pinned speech model catalog, recommendations and verified downloads.

Catalog and behavior adapted from T3 Code (MIT, see T3_LICENSE.txt).
"""

from __future__ import annotations

import errno
import hashlib
import json
import math
import os
import re
import sys
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import httpx

from agent.contracts.speech import BenchmarkAccuracy, BenchmarkTimes, SpeechBenchmark

_HERE = Path(__file__).parent
POLICY: dict[str, float] = json.loads((_HERE / "speech_recommendation.json").read_text(encoding="utf-8"))
DEFAULT_MODEL_ID = "handy-computer/parakeet-unified-en-0.6b-gguf"
SUPERSEDED = {"handy-computer/whisper-large-v3-turbo-gguf": ((886381760, "b2e30cc286bc9f3aba4db9099fc7403543497c05ce7100d0d83091ddfd25a183"),)}


class SpeechError(RuntimeError):
    """A safe, user-presentable speech failure."""


class DownloadCancelled(Exception):
    pass


class _BadDownload(SpeechError):
    pass


@dataclass(frozen=True)
class SpeechModel:
    id: str
    revision: str
    filename: str
    size: int
    sha256: str
    name: str = ""
    description: str = ""
    license: str = ""
    languages: tuple[str, ...] = ()
    benchmark: SpeechBenchmark | None = field(default=None, compare=False)
    recommended: bool = False
    streaming: bool = False
    detection: bool = False
    translation: bool = False
    superseded: tuple[tuple[int, str], ...] = ()
    url: str = ""

    def digest_for(self, size: int) -> str | None:
        return dict(((self.size, self.sha256), *self.superseded)).get(size)


def _model(raw: dict) -> SpeechModel:
    bench = raw.get("benchmark")
    return SpeechModel(
        id=raw["id"], revision=raw["revision"], filename=raw["filename"], size=raw["size"], sha256=raw["sha256"],
        name=raw["name"], description=raw.get("description", ""), license=raw.get("license", ""),
        languages=tuple(raw["languages"]), recommended=raw.get("recommended", False),
        streaming=raw.get("supportsStreaming", False), detection=raw.get("supportsLanguageDetection", False),
        translation=raw.get("supportsTranslation", False), superseded=SUPERSEDED.get(raw["id"], ()),
        benchmark=SpeechBenchmark(
            accuracy={code: BenchmarkAccuracy(grade=a["grade"], error_percent=a["errorPercent"]) for code, a in bench["accuracy"].items()},
            seconds_per_30s=BenchmarkTimes(**bench["secondsPer30s"])) if bench else None)


CATALOG: dict[str, SpeechModel] = {m["id"]: _model(m) for m in json.loads((_HERE / "speech_catalog.json").read_text(encoding="utf-8"))["models"]}
SILERO = SpeechModel("handy-computer/silero-vad-v6.2-gguf", "97bbd75179f535e4708bccdf61e9278b8b60dfc7",
                     "silero-vad-v6.2-F32.gguf", 1_241_056, "0d871a800c420fdd5d1b17a3aea4296d1c39608f0ff4a9295eb76457eb1c88e6")


def effective_language(model: SpeechModel, intent: str) -> str:
    if len(model.languages) == 1:
        return model.languages[0]
    if intent != "auto" and intent in model.languages:
        return intent
    if model.detection:
        return "auto"
    return "en" if "en" in model.languages else (model.languages[0] if model.languages else "auto")


def recommend(models, languages: list[str], tier: str, policy: dict[str, float] = POLICY) -> dict[str, str]:
    """Model id -> recommended | faster | accurate for these languages and this hardware tier."""
    wanted = list(dict.fromkeys(languages))
    if not wanted:
        return {}
    weight = math.log(1 / (1 - policy["speedTradeErrorShare"])) / math.log(3)
    scored = []
    for model in models:
        bench = model.benchmark
        if bench is None or any(code not in model.languages or code not in bench.accuracy for code in wanted):
            continue
        wait = getattr(bench.seconds_per_30s, tier)
        errors = [bench.accuracy[code].error_percent for code in wanted]
        if wait is None or wait < 0 or min(errors) <= 0:
            continue
        error = math.exp(sum(math.log(e) for e in errors) / len(errors))
        worst = max(errors)
        blended = (1 - policy["worstLanguageWeight"]) * error + policy["worstLanguageWeight"] * worst
        accuracy = blended * (1 - policy["streamingErrorDiscount"]) if model.streaming else blended
        cost = math.log(accuracy + policy["errorOffsetPercent"]) + weight * math.log(max(wait, policy["instantWaitSeconds"]))
        scored.append((model.id, error, worst, wait, cost))
    if not scored:
        return {}
    useful = [m for m in scored if m[2] < policy["maxLanguageErrorPercent"]]
    if not useful:
        return {min(scored, key=lambda m: m[2] + m[1] / 1000)[0]: "recommended"}
    within = lambda limit: [m for m in useful if m[3] <= limit]
    quick, cost_of, error_of = (lambda m: m[3] + m[1] / 1000), (lambda m: m[4]), (lambda m: m[1])
    best = (min(within(policy["overallMaxWaitSeconds"]), key=cost_of, default=None)
            or min(within(policy["accurateMaxWaitSeconds"]), key=cost_of, default=None) or min(useful, key=quick))
    quicker = [m for m in useful if m[3] < best[3]]
    fast = min([m for m in quicker if m[3] <= policy["fastMaxWaitSeconds"]], key=error_of, default=None) or min(quicker, key=quick, default=None)
    accurate = min([m for m in within(policy["accurateMaxWaitSeconds"]) if m[1] < best[1]], key=error_of, default=None)
    roles: dict[str, str] = {}
    for pick, role in ((best, "recommended"), (fast, "faster"), (accurate, "accurate")):
        if pick:
            roles.setdefault(pick[0], role)
    return roles


def setup_model(catalog: dict[str, SpeechModel], intent: str, tier: str) -> SpeechModel:
    """The model offered before the person has chosen one."""
    language = "en" if intent == "auto" else intent
    capable = [m for m in catalog.values() if language in m.languages]
    pick = next(iter(recommend(capable, [language], tier)), None)
    if pick:
        return catalog[pick]
    return capable[0] if capable else catalog.get(DEFAULT_MODEL_ID) or next(iter(catalog.values()))


def default_model(catalog: dict[str, SpeechModel]) -> SpeechModel:
    """The model used until the person chooses one, matching T3 Code."""
    return catalog.get(DEFAULT_MODEL_ID) or setup_model(catalog, "en", "cpu")


def _sha256(path: Path, cancel: threading.Event | None = None) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(4 * 1024 * 1024):
            if cancel is not None and cancel.is_set():
                raise DownloadCancelled()
            digest.update(chunk)
    return digest.hexdigest()


def _beside(path: Path, suffix: str) -> Path:
    return path.with_name(path.name + suffix)


class SpeechModelStore:
    def __init__(self, directory: Path, *, home: Path | None = None, transport: httpx.BaseTransport | None = None):
        self.directory = directory
        self.home = home
        self.transport = transport
        self._corrupt: dict[Path, str] = {}
        self._locks: dict[str, threading.Lock] = {}

    def path(self, model: SpeechModel) -> Path:
        return self.directory / Path(model.filename).name

    def _identity(self, model: SpeechModel, path: Path) -> tuple[str, str] | None:
        try:
            info = path.stat()
        except OSError:
            return None
        digest = model.digest_for(info.st_size)
        if digest is None or not path.is_file():
            return None
        return f"{digest}:{info.st_size}:{info.st_mtime_ns}", digest

    def ready(self, model: SpeechModel) -> bool:
        path = self.path(model)
        found = self._identity(model, path)
        return found is not None and self._corrupt.get(path) != found[0]

    def installed(self, model: SpeechModel, verifying: Callable[[], None] | None = None) -> Path | None:
        path = self.path(model)
        found = self._identity(model, path)
        if found is None or self._corrupt.get(path) == found[0]:
            return None
        marker = _beside(path, ".verified")
        try:
            if marker.read_text(encoding="utf-8") == found[0]:
                return path
        except OSError:
            pass
        if verifying:
            verifying()
        try:
            valid = _sha256(path) == found[1]
        except OSError:
            return None
        if not valid:
            self._corrupt[path] = found[0]
            return None
        self._mark(model, path)
        return path

    def _mark(self, model: SpeechModel, path: Path) -> None:
        found = self._identity(model, path)
        if found:
            try:
                _beside(path, ".verified").write_text(found[0], encoding="utf-8")
            except OSError:
                pass

    def linked_from(self, model: SpeechModel) -> str:
        try:
            return _beside(self.path(model), ".source").read_text(encoding="utf-8")
        except OSError:
            return ""

    def remove(self, model: SpeechModel) -> None:
        path = self.path(model)
        for suffix in ("", ".verified", ".source", ".part"):
            _beside(path, suffix).unlink(missing_ok=True)

    def _copies(self, model: SpeechModel) -> list[Path]:
        if self.home is None:
            return []
        name = Path(model.filename).name
        appdata = {"win32": ["AppData/Roaming"], "darwin": ["Library/Application Support"]}.get(sys.platform, [".local/share", ".config"])
        return [self.home / ".cache/huggingface/hub" / f"models--{model.id.replace('/', '--')}" / "snapshots" / model.revision / model.filename,
                self.home / ".t3/userdata/speech/models" / name,
                *(self.home / base / "com.pais.handy/models" / name for base in appdata)]

    def link(self, models, source: str | Path) -> list[SpeechModel]:
        raw = str(source).strip().strip('"')
        if raw.startswith(("\\\\", "//")):
            raise SpeechError("Choose a file or folder on this computer.")
        root = Path(raw).expanduser()
        if not root.is_absolute() or not root.exists():
            return []
        by_size: dict[int, list[SpeechModel]] = {}
        for model in models:
            if not self.ready(model):
                by_size.setdefault(model.size, []).append(model)
        linked: list[SpeechModel] = []
        pending, visited = [(root, 5)], 0
        while pending and visited < 5000 and by_size:
            entry, depth = pending.pop()
            visited += 1
            try:
                if entry.is_dir():
                    if depth:
                        pending.extend((child, depth - 1) for child in entry.iterdir())
                    continue
                candidates = [m for m in by_size.get(entry.stat().st_size, []) if m not in linked]
                if not candidates:
                    continue
                digest = _sha256(entry)
                for model in candidates:
                    if model.sha256 == digest:
                        self._attach(model, entry.resolve())
                        linked.append(model)
            except OSError:
                continue
        return linked

    def _attach(self, model: SpeechModel, source: Path) -> None:
        self.directory.mkdir(parents=True, exist_ok=True)
        path = self.path(model)
        staged = _beside(path, ".link")
        staged.unlink(missing_ok=True)
        try:
            os.link(source, staged)
        except OSError:
            os.symlink(source, staged)
        os.replace(staged, path)
        _beside(path, ".source").write_text(str(source), encoding="utf-8")
        self._mark(model, path)

    def download(self, model: SpeechModel, *, progress: Callable[[int], None] = lambda _: None,
                 verifying: Callable[[], None] = lambda: None, cancel: threading.Event | None = None,
                 timeout: float = 30.0, attempts: int = 3) -> Path:
        cancel = cancel or threading.Event()
        with self._locks.setdefault(model.id, threading.Lock()):
            partial = _beside(self.path(model), ".part")
            try:
                return self._download(model, partial, progress, verifying, cancel, timeout, attempts)
            except _BadDownload:
                partial.unlink(missing_ok=True)
                raise
            except httpx.HTTPError as exc:
                raise SpeechError("Could not reach the model download server. Check your connection and try again.") from exc
            except OSError as exc:
                if exc.errno == errno.ENOSPC:
                    raise SpeechError("Not enough disk space to save the model.") from exc
                raise SpeechError("Vellum could not save the model file.") from exc

    def _download(self, model, partial, progress, verifying, cancel, timeout, attempts) -> Path:
        self.directory.mkdir(parents=True, exist_ok=True)
        path = self.path(model)
        if self.installed(model, verifying):
            return path
        for copy in self._copies(model):
            if copy.is_file():
                verifying()
                if self.link([model], copy):
                    return path
        url = model.url or f"https://huggingface.co/{model.id}/resolve/{model.revision}/{model.filename}"
        failures = 0
        with httpx.Client(follow_redirects=True, timeout=timeout, transport=self.transport) as client:
            while True:
                offset = partial.stat().st_size if partial.exists() else 0
                if offset == model.size:
                    break
                if offset > model.size:
                    partial.unlink()
                    continue
                error: Exception | None = None
                try:
                    self._fetch(client, url, model, partial, offset, progress, cancel)
                except httpx.HTTPError as exc:
                    error = exc
                received = partial.stat().st_size if partial.exists() else 0
                if received == model.size:
                    break
                failures = 0 if received > offset else failures + 1
                if failures >= attempts:
                    raise error or SpeechError("The model download was interrupted. Try again.")
                if cancel.wait(0.5 if failures else 0):
                    raise DownloadCancelled()
        verifying()
        if _sha256(partial, cancel) != model.sha256:
            raise _BadDownload("The downloaded model failed verification. Try downloading it again.")
        os.replace(partial, path)
        _beside(path, ".source").unlink(missing_ok=True)
        self._mark(model, path)
        return path

    def _fetch(self, client, url, model, partial, offset, progress, cancel) -> None:
        headers = {"Accept-Encoding": "identity", **({"Range": f"bytes={offset}-"} if offset else {})}
        with client.stream("GET", url, headers=headers) as response:
            resumed = offset > 0 and response.status_code == 206
            if not resumed and response.status_code != 200:
                raise SpeechError(f"The model download server answered with HTTP {response.status_code}.")
            if resumed:
                found = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", response.headers.get("content-range", ""))
                if not found or tuple(map(int, found.groups())) != (offset, model.size - 1, model.size):
                    raise _BadDownload("The model download returned unexpected data. Try again.")
            done = offset if resumed else 0
            length = response.headers.get("content-length", "")
            if length.isdigit() and int(length) != model.size - done:
                raise _BadDownload("The model download returned unexpected data. Try again.")
            progress(done)
            with partial.open("ab" if resumed else "wb") as sink:
                for chunk in response.iter_bytes(256 * 1024):
                    if cancel.is_set():
                        raise DownloadCancelled()
                    done += len(chunk)
                    if done > model.size:
                        raise _BadDownload("The model download returned unexpected data. Try again.")
                    sink.write(chunk)
                    progress(done)
