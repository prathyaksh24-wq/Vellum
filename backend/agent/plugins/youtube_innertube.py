"""YouTube's internal (InnerTube) web API: browse, search and item parsing.

Ported from Stream Tube's `src/api/innertube.rs` and `src/api/json.rs`
(https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop, MIT License,
Copyright (c) Avaneesh Inamdar).

One walker (`collect_items`) turns any InnerTube response into videos,
channels and playlists plus the next continuation token, so every page
(channel tabs, search, home, related) shares one parser. Ads are skipped.
"""

from __future__ import annotations

import re
import time
from typing import Any, Iterator

import httpx


BASE = "https://www.youtube.com/youtubei/v1"
WEB_VERSION = "2.20251120.01.00"
VIDEOS_TAB = "EgZ2aWRlb3PyBgQKAjoA"
SHORTS_TAB = "EgZzaG9ydHPyBgUKA5oBAA=="
LIVE_TAB = "EgdzdHJlYW1z8gYECgJ6AA=="

AD_RENDERERS = frozenset({
    "adSlotRenderer", "promotedSparklesWebRenderer", "promotedVideoRenderer", "searchPyvRenderer",
    "displayAdRenderer", "inFeedAdLayoutRenderer", "adBreakServiceRenderer", "bannerPromoRenderer",
    "statementBannerRenderer", "brandVideoShelfRenderer", "brandVideoSingletonRenderer",
    "compactPromotedVideoRenderer", "movingThumbnailRenderer", "merchandiseShelfRenderer",
})
SKIP_KEYS = frozenset({"frameworkUpdates", "topbar", "header", "engagementPanels", "playerOverlays",
                       "menu", "endScreen", "onResponseReceivedCommands"})
VIDEO_RENDERERS = frozenset({"videoRenderer", "compactVideoRenderer", "gridVideoRenderer", "playlistVideoRenderer",
                             "playlistPanelVideoRenderer", "videoWithContextRenderer"})
PLAYLIST_RENDERERS = frozenset({"playlistRenderer", "gridPlaylistRenderer", "radioRenderer",
                                "compactPlaylistRenderer", "gridShowRenderer"})


def web_context(hl: str = "en", gl: str = "US") -> dict[str, Any]:
    return {"client": {"clientName": "WEB", "clientVersion": WEB_VERSION, "hl": hl, "gl": gl}}


async def call(client: httpx.AsyncClient, endpoint: str, body: dict[str, Any]) -> dict[str, Any]:
    payload = {**body, "context": web_context()}
    response = await client.post(f"{BASE}/{endpoint}?prettyPrint=false", json=payload, headers={
        "X-YouTube-Client-Name": "1", "X-YouTube-Client-Version": WEB_VERSION, "Origin": "https://www.youtube.com"})
    response.raise_for_status()
    return response.json()


# ───────────────────────── JSON helpers ─────────────────────────

def text(value: Any) -> str:
    """InnerTube text: {simpleText}, {runs:[{text}]} or {content}."""
    if isinstance(value, str):
        return value
    if not isinstance(value, dict):
        return ""
    if "simpleText" in value:
        return str(value["simpleText"])
    if "runs" in value:
        return "".join(str(run.get("text") or "") for run in value["runs"] if isinstance(run, dict))
    if "content" in value:
        return str(value["content"])
    return ""


def pointer(value: Any, *path: str | int) -> Any:
    for key in path:
        if isinstance(key, int):
            value = value[key] if isinstance(value, list) and len(value) > key else None
        else:
            value = value.get(key) if isinstance(value, dict) else None
        if value is None:
            return None
    return value


def find_all(value: Any, key: str) -> Iterator[Any]:
    if isinstance(value, dict):
        for k, child in value.items():
            if k == key:
                yield child
            else:
                yield from find_all(child, key)
    elif isinstance(value, list):
        for child in value:
            yield from find_all(child, key)


def find(value: Any, key: str) -> Any:
    return next(find_all(value, key), None)


def first_channel(value: Any) -> str:
    """The first channel id linked anywhere inside `value`."""
    ids = (str(pointer(endpoint, "browseId") or "") for endpoint in find_all(value, "browseEndpoint"))
    return next((channel_id for channel_id in ids if channel_id.startswith("UC")), "")


def best_thumb(images: Any) -> str:
    sources = (images or {}).get("thumbnails") or (images or {}).get("sources") or []
    sources = [s for s in sources if isinstance(s, dict) and s.get("url")]
    if not sources:
        return ""
    url = max(sources, key=lambda s: int(s.get("width") or 0))["url"]
    return "https:" + url if url.startswith("//") else url


def small_thumb(images: Any) -> str:
    sources = (images or {}).get("thumbnails") or (images or {}).get("sources") or []
    sources = [s for s in sources if isinstance(s, dict) and s.get("url")]
    if not sources:
        return ""
    url = min(sources, key=lambda s: int(s.get("width") or 0) or 10_000)["url"]
    return "https:" + url if url.startswith("//") else url


def avatar_url(url: str, size: int = 88) -> str:
    """Channel avatars come at up to 900 px; ask Google's image server for the displayed size."""
    return re.sub(r"=s\d+(-|$)", lambda m: f"=s{size}{m.group(1)}", url or "", count=1)


def default_thumb(video_id: str) -> str:
    return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"


def parse_duration(value: str | None) -> int | None:
    if not value or not re.fullmatch(r"\d{1,3}(:\d{2}){0,2}", value.strip()):
        return None
    seconds = 0
    for part in value.strip().split(":"):
        seconds = seconds * 60 + int(part)
    return seconds


_UNITS = {"second": 1, "minute": 60, "hour": 3600, "day": 86400, "week": 7 * 86400,
          "month": 30 * 86400, "year": 365 * 86400}


def relative_seconds(value: str | None) -> int | None:
    """Seconds ago for English relative times ("3 days ago", "Streamed 2 weeks ago")."""
    low = (value or "").lower()
    match = re.search(r"(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago", low)
    if match:
        return int(match.group(1)) * _UNITS[match.group(2)]
    # Compact form on the watch page's related list: "12h ago", "3mo ago", "1y ago".
    match = re.search(r"(\d+)\s*(mo|min|yr|wk|hr|[smhdwy])\s+ago", low)
    if not match:
        return None
    unit = {"s": "second", "m": "minute", "min": "minute", "h": "hour", "hr": "hour", "d": "day", "w": "week",
            "wk": "week", "mo": "month", "y": "year", "yr": "year"}[match.group(2)]
    return int(match.group(1)) * _UNITS[unit]


def parse_relative_time(value: str | None, now: float | None = None) -> int | None:
    seconds = relative_seconds(value)
    return int((now if now is not None else time.time()) - seconds) if seconds is not None else None


def _is_ad(node: Any) -> bool:
    return isinstance(node, dict) and any(key in node for key in ("adSlotMetadata", "promotedVideoRenderer"))


def _video(**fields: Any) -> dict[str, Any]:
    item = {"type": "video", "id": "", "title": "", "thumbnail": "", "channel_name": "", "channel_id": "",
            "channel_avatar": "", "duration_text": "", "duration_secs": None, "views_text": "", "published_text": "",
            "published_ts": None, "is_live": False, "is_short": False, "is_upcoming": False}
    item.update({k: v for k, v in fields.items() if v is not None})
    item["title"] = " ".join(str(item["title"]).split())
    item["channel_name"] = " ".join(str(item["channel_name"]).split())
    return item


# ───────────────────────── renderers ─────────────────────────

def parse_video_renderer(node: dict[str, Any], now: float | None = None) -> dict[str, Any] | None:
    video_id = node.get("videoId")
    if not isinstance(video_id, str) or _is_ad(node):
        return None
    owner = node.get("ownerText") or node.get("longBylineText") or node.get("shortBylineText")
    duration = text(node.get("lengthText")) or text(pointer(find(node, "thumbnailOverlayTimeStatusRenderer"), "text"))
    badges = str(node.get("badges") or "")
    is_live = "LIVE_NOW" in badges or "'LIVE'" in badges or duration.lower() == "live"
    published = text(node.get("publishedTimeText"))
    avatar = pointer(node, "channelThumbnailSupportedRenderers", "channelThumbnailWithLinkRenderer", "thumbnail") \
        or node.get("channelThumbnail")
    return _video(
        id=video_id, title=text(node.get("title")) or text(node.get("headline")),
        thumbnail=best_thumb(node.get("thumbnail")) or default_thumb(video_id),
        channel_name=text(owner), channel_id=pointer(owner, "runs", 0, "navigationEndpoint", "browseEndpoint", "browseId") or "",
        channel_avatar=small_thumb(avatar), duration_text="" if is_live else duration,
        duration_secs=None if is_live else parse_duration(duration),
        views_text=text(node.get("shortViewCountText")) or text(node.get("viewCountText")),
        published_text=published, published_ts=parse_relative_time(published, now),
        is_live=is_live, is_upcoming="upcomingEventData" in node,
        is_short=pointer(node, "navigationEndpoint", "reelWatchEndpoint") is not None,
    )


def parse_lockup(node: dict[str, Any], now: float | None = None) -> dict[str, Any] | None:
    content_id = node.get("contentId")
    if not isinstance(content_id, str) or _is_ad(node):
        return None
    content_type = str(node.get("contentType") or "")
    meta = pointer(node, "metadata", "lockupMetadataViewModel") or {}
    title = str(pointer(meta, "title", "content") or "")
    thumb = pointer(node, "contentImage", "thumbnailViewModel") \
        or pointer(node, "contentImage", "collectionThumbnailViewModel", "primaryThumbnail", "thumbnailViewModel") or {}
    badges = [str(b.get("text")) for b in find_all(thumb, "thumbnailBadgeViewModel") if isinstance(b, dict) and b.get("text")]
    channel_name = channel_id = views = published = ""
    others: list[str] = []
    for row in pointer(meta, "metadata", "contentMetadataViewModel", "metadataRows") or []:
        for part in row.get("metadataParts") or []:
            value = str(pointer(part, "text", "content") or "").strip()
            if not value:
                continue
            browse = str(pointer(find(part, "browseEndpoint"), "browseId") or "")
            low = value.lower()
            if browse.startswith("UC"):
                channel_name, channel_id = value, browse
            elif any(word in low for word in ("view", "watching", "waiting")):
                views = value
            elif re.fullmatch(r"[\d.,]+\s*[kmb]?", low):
                views = f"{value} views"
            elif any(word in low for word in ("ago", "streamed", "premiere", "scheduled")):
                published = value
            else:
                others.append(value)
    avatar_vm = pointer(meta, "image", "decoratedAvatarViewModel") or {}
    # A video by several channels has a stack of avatars and a list of collaborators; the first is the uploader.
    stack = pointer(meta, "image", "avatarStackViewModel") or {}
    channel_id = channel_id or str(pointer(avatar_vm, "rendererContext", "commandContext", "onTap", "innertubeCommand",
                                           "browseEndpoint", "browseId") or first_channel(stack))
    # Playlist cards put their kind ("Playlist", "Podcast") where a channel name would go.
    channel_name = channel_name or next((o for o in others if o not in {"Playlist", "Podcast", "Course", "Mix"}), "")
    if content_type in {"LOCKUP_CONTENT_TYPE_VIDEO", "LOCKUP_CONTENT_TYPE_MUSIC", "LOCKUP_CONTENT_TYPE_SHORT"}:
        duration = next((b for b in badges if parse_duration(b) is not None), "")
        return _video(
            id=content_id, title=title, thumbnail=best_thumb(thumb.get("image")) or default_thumb(content_id),
            channel_name=channel_name, channel_id=channel_id,
            channel_avatar=small_thumb(pointer(avatar_vm, "avatar", "avatarViewModel", "image") or pointer(find(stack, "avatarViewModel"), "image")),
            duration_text=duration, duration_secs=parse_duration(duration), views_text=views,
            published_text=published, published_ts=parse_relative_time(published, now),
            is_live=any(b.lower() == "live" for b in badges), is_upcoming=any(b.lower() == "upcoming" for b in badges),
            is_short=content_type == "LOCKUP_CONTENT_TYPE_SHORT",
        )
    if content_type in {"LOCKUP_CONTENT_TYPE_PLAYLIST", "LOCKUP_CONTENT_TYPE_PODCAST"}:
        return {"type": "playlist", "id": content_id, "title": title, "thumbnail": best_thumb(thumb.get("image")),
                "channel_name": channel_name, "channel_id": channel_id, "count_text": badges[0] if badges else ""}
    return None


def parse_reel(node: dict[str, Any]) -> dict[str, Any] | None:
    video_id = node.get("videoId") or pointer(node, "onTap", "innertubeCommand", "reelWatchEndpoint", "videoId")
    if not isinstance(video_id, str):
        return None
    title = text(node.get("headline")) or str(pointer(node, "overlayMetadata", "primaryText", "content") or "")
    views = text(node.get("viewCountText")) or str(pointer(node, "overlayMetadata", "secondaryText", "content") or "")
    image = node.get("thumbnail") or pointer(node, "thumbnail")
    return _video(id=video_id, title=title, thumbnail=best_thumb(image) or default_thumb(video_id), views_text=views,
                  is_short=True)


def parse_channel_renderer(node: dict[str, Any]) -> dict[str, Any] | None:
    channel_id = node.get("channelId")
    if not isinstance(channel_id, str):
        return None
    return {"type": "channel", "id": channel_id, "name": text(node.get("title")),
            "avatar": avatar_url(best_thumb(node.get("thumbnail"))),
            "subscribers_text": text(node.get("videoCountText")) or text(node.get("subscriberCountText")),
            "description": text(node.get("descriptionSnippet"))}


def continuation_token(node: Any) -> str:
    return str(pointer(node, "continuationEndpoint", "continuationCommand", "token")
               or pointer(node, "button", "buttonRenderer", "command", "continuationCommand", "token")
               or pointer(find(node, "continuationCommand"), "token") or "")


def collect_items(response: Any, now: float | None = None) -> dict[str, Any]:
    """Every recognizable item in any InnerTube response, plus the last continuation token."""
    page: dict[str, Any] = {"items": [], "continuation": ""}
    seen: set[tuple[str, str]] = set()

    def push(item: dict[str, Any] | None) -> None:
        if item and (item["type"], item["id"]) not in seen:
            seen.add((item["type"], item["id"]))
            page["items"].append(item)

    def walk(value: Any) -> None:
        if isinstance(value, list):
            for child in value:
                walk(child)
            return
        if not isinstance(value, dict):
            return
        for key, child in value.items():
            if key in AD_RENDERERS or key in SKIP_KEYS or not isinstance(child, (dict, list)):
                continue
            if key in VIDEO_RENDERERS and isinstance(child, dict):
                push(parse_video_renderer(child, now))
            elif key in {"reelItemRenderer", "shortsLockupViewModel"} and isinstance(child, dict):
                push(parse_reel(child))
            elif key == "lockupViewModel" and isinstance(child, dict):
                push(parse_lockup(child, now))
            elif key in {"channelRenderer", "gridChannelRenderer"} and isinstance(child, dict):
                push(parse_channel_renderer(child))
            elif key == "continuationItemRenderer":
                page["continuation"] = continuation_token(child) or page["continuation"]
            elif key == "nextContinuationData" and isinstance(child, dict):
                page["continuation"] = str(child.get("continuation") or page["continuation"])
            elif key == "continuationItemViewModel" and isinstance(child, dict):
                page["continuation"] = str(find(child.get("continuationCommand"), "token") or page["continuation"])
            else:
                walk(child)

    walk(response)
    return page


def channel_info(response: dict[str, Any]) -> dict[str, str]:
    meta = pointer(response, "metadata", "channelMetadataRenderer") or {}
    return {"name": str(meta.get("title") or ""), "avatar": avatar_url(best_thumb(meta.get("avatar"))),
            "channel_id": str(meta.get("externalId") or "")}


async def channel_tab(client: httpx.AsyncClient, channel_id: str, params: str = VIDEOS_TAB,
                      now: float | None = None) -> dict[str, Any]:
    response = await call(client, "browse", {"browseId": channel_id, "params": params})
    page = collect_items(response, now)
    return {"info": channel_info(response), **page}
