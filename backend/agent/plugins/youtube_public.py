"""Public YouTube reads for agents: search, a channel's uploads and transcripts. No key or sign-in."""

from __future__ import annotations

import asyncio
import html
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from agent.plugins.youtube_browse import BrowseService
from agent.plugins.youtube_innertube import VIDEOS_TAB
from agent.plugins.youtube_player import YouTubePlayer
from agent.plugins.youtube_watch import WatchService

_URL = re.compile(r"(?:youtube\.com/(?:watch\?\S*?v=|shorts/|live/|embed/)|youtu\.be/)([A-Za-z0-9_-]{11})")


def video_id_in(text: str) -> str:
    match = _URL.search(text or "")
    return match[1] if match else ""


def _run(work, *services) -> Any:
    """Run one async read from any thread, even one that already has an event loop."""
    async def main():
        try:
            return await work
        finally:
            for service in services:
                if service._client is not None:
                    await service._client.aclose()

    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, main()).result(timeout=90)


def _record(item: dict[str, Any], channel: str = "", channel_id: str = "") -> dict[str, Any]:
    return {"video_id": item["id"], "title": item["title"], "url": "https://www.youtube.com/watch?v=" + item["id"],
            "channel": item.get("channel_name") or channel, "channel_id": item.get("channel_id") or channel_id,
            "published_at": item.get("published_text") or "", "duration": item.get("duration_text") or "",
            "views": item.get("views_text") or "", "provider": "youtube"}


def search(query: str, limit: int) -> list[dict[str, Any]]:
    browse = BrowseService()
    page = _run(browse.search(query, kind="video"), browse)
    return [_record(item) for item in page["items"] if item["type"] == "video"][:limit]


def _plain(name: str) -> str:
    return re.sub(r"\W+", "", name.casefold())


def channel_uploads(name: str, limit: int) -> list[dict[str, Any]]:
    """A channel's newest videos, when YouTube has a channel by that name."""
    browse = BrowseService()

    async def read():
        key = _plain(name)
        found = [item for item in (await browse.search(name, kind="channel"))["items"] if item["type"] == "channel" and _plain(item["name"])]
        match = next((c for c in found if _plain(c["name"]) == key), None) or next(
            (c for c in found if key and (key in _plain(c["name"]) or _plain(c["name"]) in key)), None)
        if not match:
            return []
        page = await browse.channel(match["id"], VIDEOS_TAB)
        return [_record(item, match["name"], match["id"]) for item in page["items"] if item["type"] == "video"]

    return _run(read(), browse)[:limit]


def _vtt_lines(body: str) -> list[tuple[int, str]]:
    """Caption lines with their start in seconds, without the lines auto captions repeat."""
    out: list[tuple[int, str]] = []
    at = 0
    for line in body.splitlines():
        stamp = re.match(r"(?:(\d+):)?(\d{2}):(\d{2})\.\d+ -->", line)
        if stamp:
            at = int(stamp[1] or 0) * 3600 + int(stamp[2]) * 60 + int(stamp[3])
            continue
        text = html.unescape(re.sub(r"<[^>]+>", "", line)).replace("​", "").strip()
        if not text or text == "WEBVTT" or re.match(r"(?:Kind|Language):", text) or (out and out[-1][1] == text):
            continue
        out.append((at, text))
    return out


def transcript(video_id: str) -> dict[str, Any]:
    """A video's details and captions as text, with a [m:ss] mark about every 30 seconds."""
    player, watch = YouTubePlayer(), WatchService()

    async def read():
        info, details = await asyncio.gather(player.resolve(video_id), watch.watch(video_id), return_exceptions=True)
        details = details if isinstance(details, dict) else {}
        if isinstance(info, BaseException):
            if not details.get("title"):
                raise info
            info = {}
        tracks = info.get("captions") or []
        track = next((t for t in tracks if t["lang"].startswith("en")), None) or next((t for t in tracks if t["auto"]), None) \
            or (tracks[0] if tracks else None)
        lines: list[tuple[int, str]] = []
        if track:
            response = await player.client().get(track["url"])
            if response.status_code == 200:
                lines = _vtt_lines(response.text)
        return info, details, lines

    info, details, lines = _run(read(), player, watch)
    parts, mark = [], -30
    for at, text in lines:
        if at - mark >= 30:
            parts.append(f"\n[{at // 60}:{at % 60:02d}]")
            mark = at
        parts.append(text)
    return {"video_id": video_id, "title": info.get("title") or details.get("title") or "",
            "channel": info.get("author") or (details.get("channel") or {}).get("name") or "",
            "length_seconds": info.get("length_seconds") or 0, "description": str(details.get("description") or "")[:3000],
            "transcript": " ".join(parts).strip()}
