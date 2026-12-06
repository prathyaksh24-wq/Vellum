"""Subscriptions feed built from the channels in the user's Google Takeout.

Ported from Stream Tube's `src/feed.rs` (https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop,
MIT License, Copyright (c) Avaneesh Inamdar): each subscribed channel's Videos tab is fetched
through InnerTube, eight channels at a time, with the channel's public RSS feed as the fallback.
Results are cached per channel in a local SQLite file, merged and sorted newest first. No
Google account is needed and nothing about the subscriptions leaves the machine except the
public per-channel requests YouTube itself serves.
"""

from __future__ import annotations

import asyncio
import json
import sqlite3
import threading
import time
import xml.etree.ElementTree as ElementTree
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

import httpx

from agent.plugins import youtube_innertube as innertube


WORKERS = 8
STALE_AFTER = 30 * 60
RSS_URL = "https://www.youtube.com/feeds/videos.xml?channel_id={}"
_ATOM = {"atom": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015",
         "media": "http://search.yahoo.com/mrss/"}

Subscription = dict[str, str]
SubscriptionSource = Callable[[], list[Subscription]]


def takeout_subscriptions() -> list[Subscription]:
    """Channels from the imported Takeout `subscriptions.csv` for the current account."""
    from agent.knowledge.runtime import get_knowledge_core
    from agent.plugins.youtube_runtime import youtube_status
    from agent.plugins.youtube_takeout import YouTubeTakeoutImporter

    status = youtube_status()
    # A Takeout imported before YouTube was connected is stored under "primary"; once
    # connected, the account is the channel id. Read both so neither import is lost.
    accounts = dict.fromkeys(a for a in (str(status.get("channel_id") or ""), str(status.get("account_label") or ""), "primary") if a)
    store = get_knowledge_core().store
    items = [item for account in accounts
             for item in YouTubeTakeoutImporter(store=store, account_id=account).library(kind="subscriptions", limit=100_000).get("items") or []]
    seen: set[str] = set()
    channels = []
    for item in items:
        channel_id = str(item.get("channel_id") or "").strip()
        if channel_id.startswith("UC") and channel_id not in seen:
            seen.add(channel_id)
            channels.append({"channel_id": channel_id, "title": str(item.get("title") or channel_id)})
    return channels


class FeedCache:
    """Per-channel video lists in one SQLite file (thread-safe; short transactions)."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = threading.Lock()
        path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS channel_feed (
                channel_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '',
                fetched_at REAL NOT NULL, source TEXT NOT NULL, items TEXT NOT NULL)""")
            db.execute("CREATE TABLE IF NOT EXISTS feed_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute("""CREATE TABLE IF NOT EXISTS watch_progress (
                video_id TEXT PRIMARY KEY, seconds REAL NOT NULL, duration REAL NOT NULL, updated_at REAL NOT NULL)""")
            db.execute("CREATE TABLE IF NOT EXISTS search_history (query TEXT PRIMARY KEY, searched_at REAL NOT NULL)")

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, timeout=10)

    def put(self, channel_id: str, name: str, avatar: str, source: str, items: list[dict[str, Any]], at: float) -> None:
        with self._lock, self._connect() as db:
            db.execute("INSERT OR REPLACE INTO channel_feed VALUES (?, ?, ?, ?, ?, ?)",
                       (channel_id, name, avatar, at, source, json.dumps(items, ensure_ascii=False)))

    def channels(self) -> dict[str, dict[str, Any]]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT channel_id, name, avatar, fetched_at, source FROM channel_feed").fetchall()
        return {row[0]: {"name": row[1], "avatar": row[2], "fetched_at": row[3], "source": row[4]} for row in rows}

    def items(self, channel_ids: list[str]) -> list[dict[str, Any]]:
        if not channel_ids:
            return []
        out: list[dict[str, Any]] = []
        with self._lock, self._connect() as db:
            for start in range(0, len(channel_ids), 500):
                chunk = channel_ids[start:start + 500]
                rows = db.execute(f"SELECT items FROM channel_feed WHERE channel_id IN ({','.join('?' * len(chunk))})",
                                  chunk).fetchall()
                for (raw,) in rows:
                    out.extend(json.loads(raw))
        return out

    def save_progress(self, video_id: str, seconds: float, duration: float, at: float) -> None:
        with self._lock, self._connect() as db:
            db.execute("INSERT OR REPLACE INTO watch_progress VALUES (?, ?, ?, ?)", (video_id, seconds, duration, at))

    def progress(self, video_ids: list[str]) -> dict[str, tuple[float, float]]:
        if not video_ids:
            return {}
        out: dict[str, tuple[float, float]] = {}
        with self._lock, self._connect() as db:
            for start in range(0, len(video_ids), 500):
                chunk = video_ids[start:start + 500]
                rows = db.execute(f"SELECT video_id, seconds, duration FROM watch_progress WHERE video_id IN ({','.join('?' * len(chunk))})",
                                  chunk).fetchall()
                out.update({row[0]: (row[1], row[2]) for row in rows})
        return out

    def recent_watched(self, limit: int) -> list[str]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT video_id FROM watch_progress ORDER BY updated_at DESC LIMIT ?", (limit,)).fetchall()
        return [row[0] for row in rows]

    def watched_ids(self) -> set[str]:
        with self._lock, self._connect() as db:
            return {row[0] for row in db.execute("SELECT video_id FROM watch_progress WHERE seconds >= 30 OR seconds >= duration")}

    def save_search(self, query: str, at: float) -> None:
        with self._lock, self._connect() as db:
            db.execute("INSERT OR REPLACE INTO search_history VALUES (?, ?)", (query, at))
            db.execute("DELETE FROM search_history WHERE query NOT IN (SELECT query FROM search_history ORDER BY searched_at DESC LIMIT 200)")

    def recent_searches(self, limit: int) -> list[str]:
        with self._lock, self._connect() as db:
            rows = db.execute("SELECT query FROM search_history ORDER BY searched_at DESC LIMIT ?", (limit,)).fetchall()
        return [row[0] for row in rows]

    def get_meta(self, key: str) -> str:
        with self._lock, self._connect() as db:
            row = db.execute("SELECT value FROM feed_meta WHERE key = ?", (key,)).fetchone()
        return row[0] if row else ""

    def set_meta(self, key: str, value: str) -> None:
        with self._lock, self._connect() as db:
            db.execute("INSERT OR REPLACE INTO feed_meta VALUES (?, ?)", (key, value))


def parse_rss(xml_text: str) -> tuple[str, list[dict[str, Any]]]:
    root = ElementTree.fromstring(xml_text)
    channel_name = (root.findtext("atom:title", default="", namespaces=_ATOM) or "").strip()
    items = []
    for entry in root.findall("atom:entry", _ATOM):
        video_id = entry.findtext("yt:videoId", default="", namespaces=_ATOM)
        if not video_id:
            continue
        published = entry.findtext("atom:published", default="", namespaces=_ATOM)
        try:
            published_ts = int(datetime.fromisoformat(published.replace("Z", "+00:00")).timestamp())
        except ValueError:
            published_ts = None
        link = entry.find("atom:link", _ATOM)
        href = link.get("href", "") if link is not None else ""
        stats = entry.find("media:group/media:community/media:statistics", _ATOM)
        views = int(stats.get("views", "0")) if stats is not None and stats.get("views", "").isdigit() else None
        items.append(innertube._video(
            id=video_id, title=entry.findtext("atom:title", default="", namespaces=_ATOM),
            thumbnail=f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
            channel_name=entry.findtext("atom:author/atom:name", default=channel_name, namespaces=_ATOM),
            channel_id=entry.findtext("yt:channelId", default="", namespaces=_ATOM),
            views_text=f"{views:,} views" if views is not None else "", published_ts=published_ts,
            is_short="/shorts/" in href,
        ))
    return channel_name, items


def format_ago(ts: int | None, now: float) -> str:
    if not ts:
        return ""
    seconds = max(0, int(now - ts))
    for unit, size in (("year", 365 * 86400), ("month", 30 * 86400), ("week", 7 * 86400), ("day", 86400),
                       ("hour", 3600), ("minute", 60)):
        if seconds >= size:
            count = seconds // size
            return f"{count} {unit}{'s' if count != 1 else ''} ago"
    return "Just now"


@dataclass
class RefreshState:
    running: bool = False
    done: int = 0
    total: int = 0
    failed: int = 0
    started_at: float | None = None
    finished_at: float | None = None

    def public(self) -> dict[str, Any]:
        return {"running": self.running, "done": self.done, "total": self.total, "failed": self.failed,
                "started_at": self.started_at, "finished_at": self.finished_at}


@dataclass
class SubscriptionFeed:
    cache: FeedCache
    subscriptions: SubscriptionSource = takeout_subscriptions
    transport: httpx.AsyncBaseTransport | None = None
    clock: Callable[[], float] = time.time
    state: RefreshState = field(default_factory=RefreshState)
    _task: asyncio.Task | None = None
    _subs: tuple[float, list[Subscription]] | None = None

    def channels(self) -> list[Subscription]:
        if self._subs is None or self.clock() - self._subs[0] > 60:
            self._subs = (self.clock(), self.subscriptions())
        return self._subs[1]

    async def _fetch_channel(self, client: httpx.AsyncClient, sub: Subscription) -> bool:
        channel_id = sub["channel_id"]
        now = self.clock()
        try:
            page = await innertube.channel_tab(client, channel_id, now=now)
            items = [item for item in page["items"] if item["type"] == "video"]
            name = page["info"]["name"] or sub["title"]
            avatar = page["info"]["avatar"]
            source = "innertube"
            if not items:
                raise ValueError("empty channel tab")
        except (httpx.HTTPError, ValueError, KeyError):
            try:
                response = await client.get(RSS_URL.format(channel_id))
                response.raise_for_status()
                name, items = parse_rss(response.text)
                items = [item for item in items if not item["is_short"]]
                name = name or sub["title"]
                avatar = self.cache.channels().get(channel_id, {}).get("avatar", "")
                source = "rss"
            except (httpx.HTTPError, ElementTree.ParseError):
                return False
        for item in items:
            item["channel_id"] = item["channel_id"] or channel_id
            item["channel_name"] = item["channel_name"] or name
            item["channel_avatar"] = item["channel_avatar"] or avatar
            # Shorts and posts without a date sort after dated uploads of the same fetch.
            item["published_ts"] = item["published_ts"] or int(now - 7 * 86400)
        self.cache.put(channel_id, name, avatar, source, items, now)
        return True

    async def refresh(self, only: list[str] | None = None) -> RefreshState:
        self._subs = None
        subs = [s for s in await asyncio.to_thread(self.channels) if not only or s["channel_id"] in only]
        self.state = RefreshState(running=True, total=len(subs), started_at=self.clock())
        queue: asyncio.Queue[Subscription] = asyncio.Queue()
        for sub in subs:
            queue.put_nowait(sub)
        async with httpx.AsyncClient(transport=self.transport, timeout=httpx.Timeout(20.0, connect=10.0),
                                     follow_redirects=True) as client:
            async def worker() -> None:
                while not queue.empty():
                    sub = queue.get_nowait()
                    ok = await self._fetch_channel(client, sub)
                    self.state.done += 1
                    self.state.failed += 0 if ok else 1

            await asyncio.gather(*(worker() for _ in range(min(WORKERS, max(1, len(subs))))))
        self.state.running = False
        self.state.finished_at = self.clock()
        if not only:
            self.cache.set_meta("refreshed_at", str(self.state.finished_at))
        return self.state

    def start_refresh(self) -> bool:
        """Starts a background refresh unless one is running."""
        if self._task and not self._task.done():
            return False
        self._task = asyncio.get_running_loop().create_task(self.refresh())
        return True

    def refreshed_at(self) -> float | None:
        value = self.cache.get_meta("refreshed_at")
        return float(value) if value else None

    def stale(self) -> bool:
        at = self.refreshed_at()
        return at is None or self.clock() - at > STALE_AFTER

    def save_progress(self, video_id: str, seconds: float, duration: float) -> None:
        if duration > 0 and seconds >= 0:
            # Within the last 15 seconds counts as finished: the bar fills and the video starts over.
            self.cache.save_progress(video_id, duration if duration - seconds < 15 else seconds, duration, self.clock())

    def resume_at(self, video_id: str) -> float:
        seconds, duration = self.cache.progress([video_id]).get(video_id, (0.0, 0.0))
        return seconds if 10 <= seconds < duration - 15 else 0.0

    def subscription_list(self) -> list[dict[str, Any]]:
        cached = self.cache.channels()
        out = [{"channel_id": s["channel_id"], "name": cached.get(s["channel_id"], {}).get("name") or s["title"],
                "avatar": innertube.avatar_url(cached.get(s["channel_id"], {}).get("avatar", ""))} for s in self.channels()]
        return sorted(out, key=lambda s: s["name"].casefold())

    def feed(self, *, offset: int = 0, limit: int = 60, channel_id: str = "") -> dict[str, Any]:
        subs = self.channels()
        ids = [channel_id] if channel_id else [s["channel_id"] for s in subs]
        items = self.cache.items(ids)
        seen: set[str] = set()
        unique = []
        for item in sorted(items, key=lambda v: v.get("published_ts") or 0, reverse=True):
            if item["id"] not in seen:
                seen.add(item["id"])
                unique.append(item)
        now = self.clock()
        page = unique[offset:offset + limit]
        watched = self.cache.progress([item["id"] for item in page])
        for item in page:
            seconds, duration = watched.get(item["id"], (0.0, 0.0))
            item["progress"] = round(min(1.0, seconds / duration), 3) if duration else 0
            item["channel_avatar"] = innertube.avatar_url(item.get("channel_avatar") or "")
            item["published_text"] = item.get("published_text") or format_ago(item.get("published_ts"), now)
        return {"items": page, "total": len(unique), "offset": offset, "subscriptions": len(subs),
                "refreshed_at": self.refreshed_at(), "refresh": self.state.public()}


_feed: SubscriptionFeed | None = None


def subscription_feed() -> SubscriptionFeed:
    global _feed
    if _feed is None:
        from agent.config import REPO_ROOT
        _feed = SubscriptionFeed(FeedCache(REPO_ROOT / "data" / "plugins" / "youtube" / "feed.sqlite3"))
    return _feed

