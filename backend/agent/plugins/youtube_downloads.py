"""YouTube downloads through yt-dlp, with progress, cancel and a history.

The format choices and the progress template follow Stream Tube Desktop's `downloads.rs`
(MIT, github.com/Avaneesh-Inamdar/Stream-Tube-Desktop). yt-dlp runs the same hardened way as
the music library's (`MusicSources.run_tool`): no config, plugins, cookies, exec hooks or
inherited proxies, and only a checked video id, a format from FORMATS and our own output path
reach its command line. yt-dlp and FFmpeg are optional tools (scripts/music-requirements.txt);
without FFmpeg a download takes the best single file instead of merging video and audio.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import dataclass, field
from importlib.util import find_spec
from pathlib import Path
from typing import Any, Callable

VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")

# id: (label, yt-dlp format, merge into mp4)
FORMATS: dict[str, tuple[str, str, bool]] = {
    "1080": ("1080p (recommended)", "bv*[height<=1080]+ba/b[height<=1080]/b", False),
    "mp4": ("MP4 (H.264 + AAC, 1080p)",
            "bv*[height<=1080][vcodec^=avc1][ext=mp4]+ba[acodec^=mp4a][ext=m4a]/b[height<=1080][ext=mp4]", True),
    "best": ("Best available (up to 4K, large files)", "bv*+ba/b", False),
    "720": ("Up to 720p", "bv*[height<=720]+ba/b[height<=720]/b", False),
    "480": ("Up to 480p", "bv*[height<=480]+ba/b[height<=480]/b", False),
    "audio": ("Audio only", "bestaudio[ext=m4a]/bestaudio", False),
}
SINGLE_FILE = "b[height<=1080]/b"  # without FFmpeg nothing can be merged
PROGRESS = re.compile(r"^\[dl\]\s*([\d.]+)%\|([^|]*)\|(.*)$")


def default_folder() -> Path:
    return Path.home() / "Downloads" / "Vellum"


def tools() -> dict[str, bool]:
    from agent.music_library import ffmpeg_path

    return {"yt_dlp": find_spec("yt_dlp") is not None, "ffmpeg": bool(ffmpeg_path())}


def command(video_id: str, fmt: str, folder: Path, ffmpeg: str | None) -> list[str]:
    if not VIDEO_ID.match(video_id):
        raise ValueError("Not a YouTube video id.")
    if fmt not in FORMATS:
        raise ValueError("Unknown download format.")
    _, selector, merge_mp4 = FORMATS[fmt]
    args = [sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-cache-dir", "--no-plugin-dirs", "--no-exec",
            "--js-runtimes", "node", "--socket-timeout", "20", "--retries", "3", "--extractor-retries", "2",
            "--newline", "--no-warnings", "--no-playlist", "--progress", "--progress-delta", "0.4",
            "--progress-template", "download:[dl] %(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s",
            "-N", "8", "--http-chunk-size", "10M"]
    if ffmpeg:
        args += ["--ffmpeg-location", ffmpeg]
        if merge_mp4:
            args += ["--merge-output-format", "mp4"]
    elif fmt != "audio":
        selector = SINGLE_FILE
    args += ["-f", selector, "-o", str(folder / "%(title).150B [%(id)s].%(ext)s"),
             "--print", "after_move:filepath", "--", f"https://www.youtube.com/watch?v={video_id}"]
    return args


def read_progress(line: str, phase: list[float]) -> tuple[float, str] | None:
    """Overall progress and a detail line from one yt-dlp progress line. Video and audio arrive
    one after the other, so the first file counts for 90% and the second for the rest."""
    match = PROGRESS.match(line.strip())
    if not match:
        return None
    pct = float(match.group(1))
    if pct + 20 < phase[1]:
        phase[0] += 1
    phase[1] = pct
    overall = pct / 100 * 0.9 if phase[0] == 0 else 0.9 + pct / 100 * 0.1
    speed, eta = match.group(2).strip(), match.group(3).strip()
    if pct >= 100:
        return min(overall, 0.99), "Finishing…"
    bits = [f"{'Audio, ' if phase[0] else ''}{pct:.0f}%"]
    bits += [speed] if speed and not speed.startswith("Unknown") else []
    bits += [f"{eta} left"] if eta and not eta.startswith("Unknown") else []
    detail = ", ".join(bits)
    return min(overall, 0.99), detail


def failure_text(stderr: str) -> str:
    lines = [line for line in stderr.splitlines() if line.strip()]
    last = next((line for line in reversed(lines) if "ERROR" in line), lines[-1] if lines else "yt-dlp failed.")
    last = last.replace("ERROR: ", "").strip()
    if "confirm you" in last and "bot" in last:
        return "YouTube asked for a bot check. Try again later."
    return last[:300]


@dataclass
class DownloadManager:
    history_path: Path
    folder: Path = field(default_factory=default_folder)
    runner: Callable[..., subprocess.Popen] = subprocess.Popen
    clock: Callable[[], float] = time.time
    jobs: dict[str, dict[str, Any]] = field(default_factory=dict)
    _cancel: dict[str, threading.Event] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _loaded: bool = False

    def _load(self) -> None:
        if self._loaded:
            return
        self._loaded = True
        try:
            saved = json.loads(self.history_path.read_text("utf-8"))
        except (OSError, ValueError):
            saved = []
        for job in saved if isinstance(saved, list) else []:
            if isinstance(job, dict) and job.get("id") and job.get("status") in ("done", "failed", "cancelled"):
                self.jobs[job["id"]] = job

    def _save(self) -> None:
        finished = [j for j in self.jobs.values() if j["status"] in ("done", "failed", "cancelled")][-200:]
        try:
            self.history_path.parent.mkdir(parents=True, exist_ok=True)
            self.history_path.write_text(json.dumps(finished), "utf-8")
        except OSError:
            pass

    def list(self) -> dict[str, Any]:
        with self._lock:
            self._load()
            jobs = sorted(self.jobs.values(), key=lambda j: j["created"], reverse=True)
            return {"jobs": [dict(j) for j in jobs], "folder": str(self.folder), "tools": tools(),
                    "formats": [{"id": k, "label": v[0]} for k, v in FORMATS.items()]}

    def start(self, video_id: str, fmt: str = "1080", *, title: str = "", channel: str = "", thumbnail: str = "") -> dict[str, Any]:
        from agent.music_library import ffmpeg_path

        if find_spec("yt_dlp") is None:
            raise RuntimeError("Downloads need the optional yt-dlp tool. Install scripts/music-requirements.txt.")
        args = command(video_id, fmt, self.folder, ffmpeg_path())
        with self._lock:
            self._load()
            running = next((j for j in self.jobs.values()
                            if j["video_id"] == video_id and j["format"] == fmt and j["status"] in ("queued", "running")), None)
            if running:
                return dict(running)
            job = {"id": uuid.uuid4().hex[:12], "video_id": video_id, "format": fmt, "format_label": FORMATS[fmt][0],
                   "title": title[:300], "channel": channel[:200], "thumbnail": thumbnail[:500],
                   "status": "running", "progress": 0.0, "detail": "Getting video info…", "path": "",
                   "error": "", "created": self.clock()}
            self.jobs[job["id"]] = job
            cancel = self._cancel[job["id"]] = threading.Event()
        threading.Thread(target=self._run, args=(job["id"], args, cancel), daemon=True,
                         name=f"youtube-download-{job['id']}").start()
        return dict(job)

    def _update(self, job_id: str, **changes: Any) -> None:
        with self._lock:
            if job_id in self.jobs:
                self.jobs[job_id].update(changes)
                if changes.get("status") in ("done", "failed", "cancelled"):
                    self._cancel.pop(job_id, None)
                    self._save()

    def _run(self, job_id: str, args: list[str], cancel: threading.Event) -> None:
        environment = {k: v for k, v in os.environ.items()
                       if k.upper() not in {"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "PYTHONPATH", "PYTHONSTARTUP"}}
        environment["PYTHONIOENCODING"] = "utf-8"
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            process = self.runner(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL,
                                  env=environment, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except OSError as exc:
            self._update(job_id, status="failed", error=f"yt-dlp could not start: {exc}"[:300], detail="")
            return
        errors: list[str] = []
        reader = threading.Thread(target=lambda: errors.append(process.stderr.read().decode("utf-8", "replace")), daemon=True)
        reader.start()
        watcher = threading.Thread(target=lambda: cancel.wait() and process.poll() is None and process.kill(), daemon=True)
        watcher.start()
        phase, final_path = [0, 0.0], ""
        for raw in process.stdout:
            line = raw.decode("utf-8", "replace").strip()
            if (progress := read_progress(line, phase)) is not None:
                self._update(job_id, progress=progress[0], detail=progress[1])
            elif line and not line.startswith("["):
                final_path = line
        code = process.wait()
        reader.join(timeout=5)
        if cancel.is_set():
            self._update(job_id, status="cancelled", detail="Cancelled", progress=0.0)
        elif code:
            self._update(job_id, status="failed", error=failure_text("".join(errors)), detail="")
        else:
            done: dict[str, Any] = {"status": "done", "progress": 1.0, "detail": "", "path": final_path}
            with self._lock:
                untitled = not self.jobs.get(job_id, {}).get("title")
            if untitled and final_path:
                # yt-dlp names the file "<title> [<id>].<ext>"
                done["title"] = re.sub(r"\s*\[[A-Za-z0-9_-]{11}\]$", "", Path(final_path).stem)
            self._update(job_id, **done)
        cancel.set()  # ends the watcher

    def cancel(self, job_id: str) -> bool:
        with self._lock:
            event = self._cancel.get(job_id)
        if event:
            event.set()
        return bool(event)

    def remove(self, job_id: str) -> bool:
        with self._lock:
            self._load()
            job = self.jobs.get(job_id)
            if not job or job["status"] in ("queued", "running"):
                return False
            del self.jobs[job_id]
            self._save()
            return True

    def clear(self) -> int:
        with self._lock:
            self._load()
            done = [k for k, j in self.jobs.items() if j["status"] not in ("queued", "running")]
            for k in done:
                del self.jobs[k]
            self._save()
            return len(done)

    def reveal(self, job_id: str | None = None) -> str:
        """Shows a finished file (or the downloads folder) in the file manager."""
        with self._lock:
            self._load()
            job = self.jobs.get(job_id or "")
        target = Path(job["path"]) if job and job.get("path") else None
        if target and not target.exists():
            target = None
        folder = self.folder
        folder.mkdir(parents=True, exist_ok=True)
        if sys.platform == "win32":
            if target:
                subprocess.Popen(["explorer", "/select,", str(target)])
            else:
                os.startfile(folder)  # type: ignore[attr-defined]
        else:
            subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(target.parent if target else folder)])
        return str(target or folder)


_downloads: DownloadManager | None = None


def download_manager() -> DownloadManager:
    global _downloads
    if _downloads is None:
        from agent.config import REPO_ROOT

        _downloads = DownloadManager(REPO_ROOT / "data" / "plugins" / "youtube" / "downloads.json")
    return _downloads
