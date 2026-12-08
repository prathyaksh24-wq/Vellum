"""Watch page data and the YouTube player session.

Ported from Stream Tube's watch page (`src/api/innertube.rs` `next`, `src/ui/watch.rs`,
`src/player/storyboard.rs`; https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop,
MIT License, Copyright (c) Avaneesh Inamdar).

`watch_details` turns InnerTube's `next` response into what the watch page shows:
title, counts, date, channel, description, chapters and related videos.
`parse_storyboard` reads the seek-preview sprite sheets from the player response.
`PlayerSession` is how App Actions drive the YouTube page: an action queues a
command, the page applies it and reports where playback is.
"""

from __future__ import annotations

import re
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable

import httpx

from agent.plugins import youtube_innertube as innertube
from agent.plugins.youtube_comments import comments_entry, parse_comments
from agent.plugins.youtube_extras import live_chat_tokens

TIMESTAMP = re.compile(r"(?<![\d:])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?![\d:])")


def timestamp_seconds(value: str) -> int | None:
    match = TIMESTAMP.search(value or "")
    if not match:
        return None
    hours, minutes, seconds = int(match.group(1) or 0), int(match.group(2)), int(match.group(3))
    return hours * 3600 + minutes * 60 + seconds if seconds < 60 else None


def description_chapters(description: str) -> list[dict[str, Any]]:
    """YouTube's own rule: timestamp lines starting at 0:00, ascending, at least three."""
    chapters: list[dict[str, Any]] = []
    for line in (description or "").splitlines():
        match = TIMESTAMP.search(line)
        if not match or match.start() > 6:
            continue
        start = timestamp_seconds(match.group(0))
        title = (line[:match.start()] + line[match.end():]).strip(" \t-–—:|•·)(]")
        if start is None or not title or (chapters and start <= chapters[-1]["start"]):
            continue
        chapters.append({"title": title, "start": start})
    if len(chapters) < 3 or chapters[0]["start"] != 0:
        return []
    return chapters


def marker_chapters(response: dict[str, Any]) -> list[dict[str, Any]]:
    """Chapters YouTube already computed (player bar markers or the chapters panel)."""
    out: list[dict[str, Any]] = []
    for chapter in innertube.find_all(response, "chapterRenderer"):
        if isinstance(chapter, dict) and chapter.get("timeRangeStartMillis") is not None:
            out.append({"title": innertube.text(chapter.get("title")), "start": int(chapter["timeRangeStartMillis"]) // 1000,
                        "thumbnail": innertube.best_thumb(chapter.get("thumbnail"))})
    if not out:
        for item in innertube.find_all(response, "macroMarkersListItemRenderer"):
            if not isinstance(item, dict):
                continue
            start = pointer_seconds(item)
            if start is not None:
                out.append({"title": innertube.text(item.get("title")), "start": start,
                            "thumbnail": innertube.best_thumb(item.get("thumbnail"))})
    unique: dict[int, dict[str, Any]] = {}
    for chapter in out:
        unique.setdefault(chapter["start"], chapter)
    return sorted(unique.values(), key=lambda c: c["start"])


def pointer_seconds(item: dict[str, Any]) -> int | None:
    start = innertube.pointer(item, "onTap", "watchEndpoint", "startTimeSeconds")
    if start is None:
        start = innertube.find(item.get("onTap"), "startTimeSeconds")
    if isinstance(start, (int, float)):
        return int(start)
    return timestamp_seconds(innertube.text(item.get("timeDescription")))


def parse_storyboard(spec: str, length_seconds: int) -> dict[str, Any] | None:
    """The largest sprite-sheet level: `$M` in `url` is the sheet index."""
    parts = (spec or "").split("|")
    if len(parts) < 2 or not parts[0].startswith("https://"):
        return None
    best: dict[str, Any] | None = None
    for level, raw in enumerate(parts[1:]):
        fields = raw.split("#")
        if len(fields) < 8:
            continue
        try:
            width, height, count, cols, rows, interval = (int(v) for v in fields[:6])
        except ValueError:
            continue
        if not count or not cols or not rows:
            continue
        name, sigh = fields[6], fields[7]
        url = parts[0].replace("$L", str(level)).replace("$N", name)
        url += ("&" if "?" in url else "?") + "sigh=" + sigh
        if not interval and length_seconds:
            interval = int(length_seconds * 1000 / count)
        candidate = {"url": url, "width": width, "height": height, "count": count, "cols": cols, "rows": rows,
                     "interval_ms": interval}
        if interval and (best is None or width > best["width"]):
            best = candidate
    return best


def _like_count(primary: dict[str, Any]) -> str:
    for view in innertube.find_all(primary, "likeButtonViewModel"):
        title = innertube.pointer(view, "likeButtonViewModel", "toggleButtonViewModel", "toggleButtonViewModel",
                                  "defaultButtonViewModel", "buttonViewModel", "title")
        if isinstance(title, str) and title:
            return title
    for button in innertube.find_all(primary, "buttonViewModel"):
        if isinstance(button, dict) and button.get("iconName") == "LIKE" and button.get("title"):
            return str(button["title"])
    return ""


def watch_details(response: dict[str, Any], video_id: str, now: float | None = None) -> dict[str, Any]:
    contents = innertube.pointer(response, "contents", "twoColumnWatchNextResults", "results", "results", "contents") or []
    primary = next((c["videoPrimaryInfoRenderer"] for c in contents if isinstance(c, dict) and "videoPrimaryInfoRenderer" in c), {})
    secondary = next((c["videoSecondaryInfoRenderer"] for c in contents if isinstance(c, dict) and "videoSecondaryInfoRenderer" in c), {})
    owner = innertube.pointer(secondary, "owner", "videoOwnerRenderer") or {}
    description = str(innertube.pointer(secondary, "attributedDescription", "content") or "") \
        or innertube.text(secondary.get("description"))
    view_count = innertube.pointer(primary, "viewCount", "videoViewCountRenderer") or {}
    side = innertube.pointer(response, "contents", "twoColumnWatchNextResults", "secondaryResults") or {}
    related = innertube.collect_items(side, now)
    chapters = marker_chapters({"playerOverlays": response.get("playerOverlays"), "engagementPanels": response.get("engagementPanels")}) \
        or description_chapters(description)
    return {
        "video_id": video_id,
        "title": innertube.text(primary.get("title")),
        "views_text": innertube.text(view_count.get("viewCount")),
        "short_views_text": innertube.text(view_count.get("extraShortViewCount")),
        "is_live": bool(view_count.get("isLive")),
        "date_text": innertube.text(primary.get("dateText")),
        "relative_date_text": innertube.text(primary.get("relativeDateText")),
        "likes_text": _like_count(primary),
        "description": description,
        "channel": {
            "id": str(innertube.pointer(owner, "navigationEndpoint", "browseEndpoint", "browseId")
                      or innertube.first_channel(owner.get("attributedTitle"))),
            # A video by several channels names them in attributedTitle, with a stack of avatars.
            "name": innertube.text(owner.get("title")) or innertube.text(owner.get("attributedTitle")),
            "avatar": innertube.avatar_url(innertube.best_thumb(owner.get("thumbnail")) or innertube.best_thumb(
                innertube.pointer(innertube.find(owner.get("avatarStack"), "avatarViewModel"), "image"))),
            "subscribers_text": innertube.text(owner.get("subscriberCountText")),
            "verified": "BADGE_STYLE_TYPE_VERIFIED" in str(owner.get("badges") or ""),
        },
        "chapters": chapters,
        "related": [item for item in related["items"] if item["type"] == "video"],
        "related_continuation": related["continuation"],
        **comments_entry(response),
        **live_chat_tokens(response),
    }


@dataclass
class WatchService:
    transport: httpx.AsyncBaseTransport | None = None
    clock: Callable[[], float] = time.time
    ttl: float = 600
    _cache: dict[str, tuple[float, dict[str, Any]]] = field(default_factory=dict)
    _client: httpx.AsyncClient | None = None

    def client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(transport=self.transport, timeout=httpx.Timeout(20.0, connect=10.0),
                                             follow_redirects=True)
        return self._client

    async def watch(self, video_id: str) -> dict[str, Any]:
        cached = self._cache.get(video_id)
        if cached and self.clock() - cached[0] < self.ttl:
            return cached[1]
        response = await innertube.call(self.client(), "next", {"videoId": video_id})
        details = watch_details(response, video_id, self.clock())
        if len(self._cache) > 200:
            self._cache.clear()
        self._cache[video_id] = (self.clock(), details)
        return details

    async def related(self, token: str) -> dict[str, Any]:
        response = await innertube.call(self.client(), "next", {"continuation": token})
        page = innertube.collect_items(response, self.clock())
        return {"items": [item for item in page["items"] if item["type"] == "video"], "continuation": page["continuation"]}

    async def comments(self, token: str) -> dict[str, Any]:
        """A page of comments, or of one comment's replies, from its continuation token."""
        return parse_comments(await innertube.call(self.client(), "next", {"continuation": token}))


PLAYER_ACTIONS = ("open", "play", "pause", "seek", "speed", "theater", "close", "next", "queue", "autoplay", "miniplayer", "reload")


@dataclass
class PlayerSession:
    """Commands from App Actions for the YouTube page, and what the page reports back."""

    clock: Callable[[], float] = time.time
    seq: int = 0
    applied: int = 0
    commands: deque = field(default_factory=lambda: deque(maxlen=20))
    observed: dict[str, Any] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def push(self, action: str, **arguments: Any) -> dict[str, Any]:
        with self._lock:
            self.seq += 1
            command = {"seq": self.seq, "action": action, "at": self.clock(),
                       **{k: v for k, v in arguments.items() if v is not None}}
            self.commands.append(command)
            return command

    def pending(self) -> list[dict[str, Any]]:
        with self._lock:
            # Commands older than a minute are dropped rather than replayed into a later session.
            return [c for c in self.commands if c["seq"] > self.applied and self.clock() - c["at"] < 60]

    def report(self, *, applied_seq: int | None = None, **observed: Any) -> None:
        with self._lock:
            if applied_seq is not None:
                self.applied = max(self.applied, min(int(applied_seq), self.seq))
            if observed.get("video_id"):
                self.observed = {**observed, "at": self.clock()}
            elif observed.get("closed"):
                self.observed = {}

    def state(self) -> dict[str, Any]:
        with self._lock:
            observed = dict(self.observed)
        live = bool(observed) and self.clock() - observed.get("at", 0) < 30
        return {"seq": self.seq, "applied": self.applied, "pending": self.pending(),
                "now_playing": observed if live else None}


_watch: WatchService | None = None
_session: PlayerSession | None = None


def watch_service() -> WatchService:
    global _watch
    if _watch is None:
        _watch = WatchService()
    return _watch


def player_session() -> PlayerSession:
    global _session
    if _session is None:
        _session = PlayerSession()
    return _session
