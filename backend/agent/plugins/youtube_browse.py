"""Search, suggestions, channel and playlist pages, and a home feed built from local history.

Ported from Stream Tube's `src/api/innertube.rs` (`search`, `SearchFilter`, `suggestions`,
`channel`, `playlist`) and `src/recommend.rs` (https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop,
MIT License, Copyright (c) Avaneesh Inamdar). Everything is a public, signed-out InnerTube
request; the home feed starts from what was watched and searched in Vellum, on this device.
"""

from __future__ import annotations

import asyncio
import base64
import json
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable
from urllib.parse import quote

import httpx

from agent.plugins import youtube_innertube as innertube

SUGGEST_URL = "https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&hl=en&gl=US&q={}"
CHANNEL_SEARCH_TAB = "EgZzZWFyY2jyBgQKAloA"
# The channel tabs this page shows, by the last part of the tab's URL.
CHANNEL_TABS = ("featured", "videos", "shorts", "streams", "podcasts", "playlists")

# YouTube's search filter values (protobuf field numbers and enums), as Stream Tube encodes them.
SORTS = {"relevance": 0, "rating": 1, "date": 2, "views": 3}
DATES = {"any": 0, "hour": 1, "today": 2, "week": 3, "month": 4, "year": 5}
TYPES = {"any": 0, "video": 1, "channel": 2, "playlist": 3, "movie": 4}
DURATIONS = {"any": 0, "short": 1, "long": 2, "medium": 3}


def _varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def search_params(sort: str = "relevance", date: str = "any", kind: str = "any", duration: str = "any") -> str:
    """The `params` protobuf youtube.com sends for search filters ("" when none are set)."""
    filters = b""
    for number, value in ((1, DATES.get(date, 0)), (2, TYPES.get(kind, 0)), (3, DURATIONS.get(duration, 0))):
        if value:
            filters += _varint(number << 3) + _varint(value)
    out = b""
    if SORTS.get(sort, 0):
        out += _varint(1 << 3) + _varint(SORTS[sort])
    if filters:
        out += _varint((2 << 3) | 2) + _varint(len(filters)) + filters
    return base64.b64encode(out).decode() if out else ""


def parse_suggestions(text: str) -> list[str]:
    """`window.google.ac.h(["q",[["sugg",0,[..]],..],{..}])` -> the suggestion strings."""
    start, end = text.find("("), text.rfind(")")
    if start < 0 or end <= start:
        return []
    try:
        data = json.loads(text[start + 1:end])
    except ValueError:
        return []
    out = []
    for entry in data[1] if isinstance(data, list) and len(data) > 1 and isinstance(data[1], list) else []:
        value = entry[0] if isinstance(entry, list) and entry else entry
        if isinstance(value, str) and value:
            out.append(value)
    return out


def continuation_page(response: dict[str, Any], now: float | None = None) -> dict[str, Any]:
    """Items appended by a continuation request (search uses commands, browse uses actions)."""
    appended = [action for key in ("onResponseReceivedCommands", "onResponseReceivedActions", "onResponseReceivedEndpoints")
                for action in response.get(key) or []]
    items = [innertube.pointer(action, "appendContinuationItemsAction", "continuationItems")
             or innertube.pointer(action, "reloadContinuationItemsCommand", "continuationItems") for action in appended]
    page = innertube.collect_items({"contents": [item for item in items if item]}, now)
    if not page["items"]:
        page = innertube.collect_items(response, now)
    return page


def _text_parts(header: Any) -> list[str]:
    return [str(innertube.pointer(part, "text", "content") or "").strip()
            for row in innertube.find_all(header, "metadataRows") for entry in row or []
            for part in entry.get("metadataParts") or [] if isinstance(part, dict)]


def channel_page(response: dict[str, Any], channel_id: str, now: float | None = None) -> dict[str, Any]:
    meta = innertube.pointer(response, "metadata", "channelMetadataRenderer") or {}
    header = innertube.pointer(response, "header", "pageHeaderRenderer", "content", "pageHeaderViewModel") or {}
    info = {
        "id": str(meta.get("externalId") or channel_id),
        "name": str(meta.get("title") or innertube.pointer(header, "title", "dynamicTextViewModel", "text", "content") or ""),
        "avatar": innertube.avatar_url(innertube.best_thumb(meta.get("avatar"))
                                       or innertube.best_thumb(innertube.pointer(header, "image", "decoratedAvatarViewModel", "avatar", "avatarViewModel", "image")), 176),
        "banner": innertube.best_thumb(innertube.pointer(header, "banner", "imageBannerViewModel", "image")),
        "description": str(meta.get("description") or ""),
        "handle": "", "subscribers_text": "", "videos_text": "",
    }
    for part in _text_parts(header):
        low = part.lower()
        if part.startswith("@"):
            info["handle"] = part
        elif "subscriber" in low:
            info["subscribers_text"] = part
        elif "video" in low:
            info["videos_text"] = part
    tabs, page, chips = [], {"items": [], "continuation": ""}, []
    for tab in innertube.pointer(response, "contents", "twoColumnBrowseResultsRenderer", "tabs") or []:
        renderer = tab.get("tabRenderer") or tab.get("expandableTabRenderer") or {}
        url = str(innertube.pointer(renderer, "endpoint", "commandMetadata", "webCommandMetadata", "url") or "")
        kind = url.split("?")[0].rstrip("/").rsplit("/", 1)[-1].lower() if url else ""
        if kind.startswith("@") or kind.startswith("uc") or not kind:
            kind = "featured" if renderer.get("title") == "Home" else str(renderer.get("title") or "").lower()
        if renderer.get("selected") and renderer.get("content"):
            page = innertube.collect_items(renderer["content"], now)
            for chip in innertube.find_all(renderer["content"], "chipViewModel"):
                token = innertube.find(chip.get("tapCommand"), "token")
                if chip.get("text") and token:
                    chips.append({"title": str(chip["text"]), "token": str(token), "selected": bool(chip.get("selected"))})
        if kind in CHANNEL_TABS:
            tabs.append({"title": str(renderer.get("title") or ""), "kind": kind,
                         "params": str(innertube.pointer(renderer, "endpoint", "browseEndpoint", "params") or ""),
                         "selected": bool(renderer.get("selected"))})
    for item in page["items"]:
        if item["type"] == "video":
            item["channel_name"] = item["channel_name"] or info["name"]
            item["channel_id"] = item["channel_id"] or info["id"]
            item["channel_avatar"] = item["channel_avatar"] or innertube.avatar_url(info["avatar"])
        elif item["type"] == "playlist" and item.get("channel_name") in {"", "Playlist", "Podcast", "Course"}:
            item["channel_name"], item["channel_id"] = info["name"], info["id"]
    return {"info": info, "tabs": tabs, "chips": chips, **page}


def playlist_page(response: dict[str, Any], playlist_id: str, now: float | None = None) -> dict[str, Any]:
    header = innertube.pointer(response, "header", "pageHeaderRenderer") or {}
    meta = innertube.pointer(response, "metadata", "playlistMetadataRenderer") or {}
    info = {"id": playlist_id, "title": str(meta.get("title") or header.get("pageTitle") or ""), "channel_name": "",
            "channel_id": "", "videos_text": "", "views_text": "", "updated_text": "",
            "description": str(innertube.pointer(innertube.find(header, "descriptionPreviewViewModel"), "description", "content") or "")}
    for row in innertube.find_all(header, "metadataParts"):
        for part in row or []:
            if not isinstance(part, dict):
                continue
            value = str(innertube.pointer(part, "text", "content") or innertube.pointer(part, "avatarStack", "avatarStackViewModel", "text", "content") or "").strip()
            browse = str(innertube.pointer(innertube.find(part, "browseEndpoint"), "browseId") or "")
            low = value.lower()
            if browse.startswith("UC"):
                info["channel_name"], info["channel_id"] = value.removeprefix("by "), browse
            elif "video" in low or "episode" in low:
                info["videos_text"] = value
            elif "view" in low:
                info["views_text"] = value
            elif "updated" in low:
                info["updated_text"] = value
    page = innertube.collect_items(response.get("contents") or {}, now)
    videos = [item for item in page["items"] if item["type"] == "video"]
    info["thumbnail"] = videos[0]["thumbnail"] if videos else ""
    return {"info": info, "items": videos, "continuation": page["continuation"]}


def _clean_query(value: str) -> str:
    return re.sub(r"\s+", " ", value or "").strip()[:200]


@dataclass
class BrowseService:
    transport: httpx.AsyncBaseTransport | None = None
    clock: Callable[[], float] = time.time
    _client: httpx.AsyncClient | None = None
    _home: tuple[float, str, list[dict[str, Any]]] | None = None
    _lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(transport=self.transport, timeout=httpx.Timeout(20.0, connect=10.0),
                                             follow_redirects=True)
        return self._client

    async def search(self, query: str, *, sort: str = "relevance", date: str = "any", kind: str = "any",
                     duration: str = "any") -> dict[str, Any]:
        body: dict[str, Any] = {"query": _clean_query(query)}
        params = search_params(sort, date, kind, duration)
        if params:
            body["params"] = params
        response = await innertube.call(self.client(), "search", body)
        page = innertube.collect_items(response, self.clock())
        page["estimated_results"] = str(response.get("estimatedResults") or "")
        return page

    async def more(self, endpoint: str, token: str) -> dict[str, Any]:
        response = await innertube.call(self.client(), endpoint, {"continuation": token})
        return continuation_page(response, self.clock())

    async def suggestions(self, query: str) -> list[str]:
        query = _clean_query(query)
        if not query:
            return []
        response = await self.client().get(SUGGEST_URL.format(quote(query)))
        response.raise_for_status()
        return parse_suggestions(response.text)[:10]

    async def channel(self, channel_id: str, params: str = "", query: str = "") -> dict[str, Any]:
        body: dict[str, Any] = {"browseId": channel_id}
        if query:
            body.update(params=CHANNEL_SEARCH_TAB, query=_clean_query(query))
        elif params:
            body["params"] = params
        response = await innertube.call(self.client(), "browse", body)
        return channel_page(response, channel_id, self.clock())

    async def resolve_channel(self, handle_or_url: str) -> str:
        """A channel id for an @handle or channel URL."""
        value = handle_or_url.strip()
        if value.startswith("UC") and len(value) == 24:
            return value
        url = value if value.startswith("http") else "https://www.youtube.com/" + (value if value.startswith("@") else "@" + value)
        response = await innertube.call(self.client(), "navigation/resolve_url", {"url": url})
        return str(innertube.pointer(response, "endpoint", "browseEndpoint", "browseId") or "")

    async def playlist(self, playlist_id: str) -> dict[str, Any]:
        response = await innertube.call(self.client(), "browse", {"browseId": "VL" + playlist_id})
        return playlist_page(response, playlist_id, self.clock())

    async def home(self, seeds: list[str], searches: list[str], related: Callable[[str], Any],
                   exclude: set[str], *, fresh: bool = False, mark: str = "") -> list[dict[str, Any]]:
        """Related videos of recent watches and results of recent searches, newest interests first,
        at most four per channel, without anything already watched (Stream Tube's recommend.rs)."""
        # The history this answer was made for: the caller's `mark` when it picked seeds from it.
        mark = mark or "|".join(seeds + searches)
        if not fresh and self._home and self._home[1] == mark and self.clock() - self._home[0] < 10 * 60:
            return self._home[2]
        async with self._lock:
            lists: list[list[dict[str, Any]]] = []
            for result in await asyncio.gather(*(related(seed) for seed in seeds),
                                               *(self.search(query) for query in searches), return_exceptions=True):
                if isinstance(result, dict):
                    lists.append(result.get("related") or [i for i in result.get("items") or [] if i["type"] == "video"])
            out, seen, per_channel = [], set(exclude), {}
            for rank in range(max((len(l) for l in lists), default=0)):
                for items in lists:
                    if rank >= len(items):
                        continue
                    item = items[rank]
                    key = item.get("channel_id") or item.get("channel_name")
                    if item["id"] in seen or item.get("is_short") or per_channel.get(key, 0) >= 4:
                        continue
                    seen.add(item["id"])
                    per_channel[key] = per_channel.get(key, 0) + 1
                    out.append(item)
            self._home = (self.clock(), mark, out)
            return out


_browse: BrowseService | None = None


def browse_service() -> BrowseService:
    global _browse
    if _browse is None:
        _browse = BrowseService()
    return _browse
