"""YouTube player extras: SponsorBlock, DeArrow, Return YouTube Dislike, Shorts and live chat.

Ported from Stream Tube Desktop (MIT, github.com/Avaneesh-Inamdar/Stream-Tube-Desktop),
`src/api/services.rs` and `src/api/innertube.rs`. SponsorBlock and DeArrow are asked by the
first four hex digits of the video id's SHA-256, so they never learn which video is playing;
Return YouTube Dislike is asked by video id. None of them receive anything else.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import time
from dataclasses import dataclass, field
from typing import Any, Callable
from urllib.parse import quote

import httpx

from agent.plugins import youtube_innertube as innertube

SPONSORBLOCK = "https://sponsor.ajay.app"
RYD = "https://returnyoutubedislikeapi.com"
DEARROW_THUMBS = "https://dearrow-thumb.ajay.app/api/v1/getThumbnail"

# id, label, colour: SponsorBlock's own categories and colours.
SB_CATEGORIES: tuple[tuple[str, str, str], ...] = (
    ("sponsor", "Sponsor", "#00d400"),
    ("selfpromo", "Unpaid/Self Promotion", "#ffff00"),
    ("interaction", "Interaction Reminder", "#cc00ff"),
    ("intro", "Intermission/Intro", "#00ffff"),
    ("outro", "Endcards/Credits", "#0202ed"),
    ("preview", "Preview/Recap", "#008fd6"),
    ("hook", "Hook/Greetings", "#395699"),
    ("music_offtopic", "Music: Non-Music", "#ff9900"),
    ("filler", "Filler Tangent", "#7300ff"),
    ("poi_highlight", "Highlight", "#ff1684"),
    ("exclusive_access", "Exclusive Access", "#008a5c"),
)
SB_IDS = frozenset(c[0] for c in SB_CATEGORIES)


def sha_prefix(video_id: str) -> str:
    return hashlib.sha256(video_id.encode()).hexdigest()[:4]


def parse_segments(data: Any, video_id: str) -> list[dict[str, Any]]:
    """Segments for one video out of a hash-prefix answer (which lists every video sharing the prefix)."""
    labels = {c[0]: (c[1], c[2]) for c in SB_CATEGORIES}
    out: list[dict[str, Any]] = []
    for entry in data if isinstance(data, list) else []:
        if not isinstance(entry, dict) or entry.get("videoID") != video_id:
            continue
        for seg in entry.get("segments") or []:
            span = seg.get("segment") if isinstance(seg, dict) else None
            if not (isinstance(span, list) and len(span) == 2 and all(isinstance(v, (int, float)) for v in span)):
                continue
            category = str(seg.get("category") or "")
            label, colour = labels.get(category, (category, "#888888"))
            out.append({"category": category, "label": label, "color": colour,
                        "action": str(seg.get("actionType") or "skip"),
                        "start": float(span[0]), "end": float(span[1]), "uuid": str(seg.get("UUID") or "")})
    return sorted(out, key=lambda s: s["start"])


def parse_branding(data: Any, video_id: str) -> dict[str, Any]:
    """DeArrow's community title and thumbnail time for one video, or nothing when it has none."""
    entry = data.get(video_id) if isinstance(data, dict) else None
    if not isinstance(entry, dict):
        return {}
    title = next((t.get("title") for t in entry.get("titles") or []
                  if isinstance(t, dict) and not t.get("original") and (t.get("locked") or (t.get("votes") or 0) >= 0)), None)
    time_at = next((t.get("timestamp") for t in entry.get("thumbnails") or []
                    if isinstance(t, dict) and not t.get("original") and isinstance(t.get("timestamp"), (int, float))), None)
    out: dict[str, Any] = {}
    if isinstance(title, str) and title.strip():
        # DeArrow marks words to keep lower case with ">"; it is not part of the title.
        out["title"] = title.replace(">", "").strip()
    if time_at is not None:
        out["thumbnail"] = f"{DEARROW_THUMBS}?videoID={quote(video_id)}&time={float(time_at)}"
    return out


def parse_votes(data: Any) -> dict[str, Any] | None:
    """Return YouTube Dislike's counts; a video it has not seen yet answers all zeros, which means no data."""
    if not isinstance(data, dict):
        return None
    count = lambda k: int(data.get(k) or 0)  # noqa: E731
    if not (count("likes") or count("dislikes") or count("viewCount")):
        return None
    return {"likes": count("likes"), "dislikes": count("dislikes"), "views": count("viewCount"),
            "rating": float(data.get("rating") or 0)}


def live_chat_tokens(response: dict[str, Any]) -> dict[str, Any]:
    """The live chat's Top and All tokens from a watch page, when the video is live now (not a replay)."""
    chat = innertube.find(response, "liveChatRenderer")
    if not isinstance(chat, dict) or chat.get("isReplay"):
        return {}
    token = innertube.pointer(chat, "continuations", 0, "reloadContinuationData", "continuation")
    if not isinstance(token, str) or not token:
        return {}
    # "Top chat" and "Live chat" differ by one flag in the token (field 1: 4 for top, 1 for all).
    return {"live_chat": {"top": token, "all": token.replace("ggEMCAQY", "ggEMCAEY", 1)}}


def _chat_parts(message: Any) -> list[dict[str, str]]:
    """A chat message as text and emoji parts; custom emoji keep their image."""
    parts: list[dict[str, str]] = []
    for run in (message or {}).get("runs") or []:
        if "text" in run:
            parts.append({"text": str(run["text"])})
        elif isinstance(run.get("emoji"), dict):
            emoji = run["emoji"]
            alt = str((emoji.get("shortcuts") or [""])[0] or emoji.get("emojiId") or "")
            if emoji.get("isCustomEmoji"):
                parts.append({"emoji": innertube.small_thumb(emoji.get("image")), "alt": alt})
            else:
                parts.append({"text": str(emoji.get("emojiId") or alt)})
    return parts


def chat_message(item: dict[str, Any]) -> dict[str, Any] | None:
    renderer, paid = item.get("liveChatTextMessageRenderer"), ""
    if renderer is None and isinstance(item.get("liveChatPaidMessageRenderer"), dict):
        renderer = item["liveChatPaidMessageRenderer"]
        paid = innertube.text(renderer.get("purchaseAmountText"))
    if not isinstance(renderer, dict):
        return None
    role, verified = "viewer", False
    for badge in renderer.get("authorBadges") or []:
        badge = badge.get("liveChatAuthorBadgeRenderer", badge) if isinstance(badge, dict) else {}
        icon = innertube.pointer(badge, "icon", "iconType")
        if icon == "OWNER":
            role = "owner"
        elif icon == "MODERATOR" and role != "owner":
            role = "moderator"
        elif icon == "VERIFIED":
            verified = True
        elif icon is None and badge.get("customThumbnail") and role == "viewer":
            role = "member"
    return {"id": str(renderer.get("id") or ""), "author": innertube.text(renderer.get("authorName")),
            "author_photo": innertube.small_thumb(renderer.get("authorPhoto")),
            "parts": (parts := _chat_parts(renderer.get("message"))),
            "text": "".join(p.get("text") or p.get("alt") or "" for p in parts), "role": role, "verified": verified, "paid": paid}


def parse_live_chat(response: dict[str, Any]) -> dict[str, Any]:
    chat = innertube.pointer(response, "continuationContents", "liveChatContinuation")
    if not isinstance(chat, dict):
        return {"messages": [], "continuation": "", "timeout_ms": 0, "ended": True}
    messages = [m for a in chat.get("actions") or []
                if isinstance(a, dict) and (m := chat_message(innertube.pointer(a, "addChatItemAction", "item") or {}))]
    nxt = next(iter((innertube.pointer(chat, "continuations", 0) or {}).values()), {})
    nxt = nxt if isinstance(nxt, dict) else {}
    return {"messages": messages, "continuation": str(nxt.get("continuation") or ""),
            "timeout_ms": int(nxt.get("timeoutMs") or 5000), "ended": not nxt.get("continuation")}


def shorts_seed(video_id: str) -> str:
    """A Shorts sequence that follows on from one Short: protobuf { 1: video id }, URL-safe base64."""
    raw = video_id.encode()
    return base64.urlsafe_b64encode(bytes([0x0A, len(raw)]) + raw).decode()


def parse_shorts_sequence(response: dict[str, Any]) -> dict[str, Any]:
    ids: list[str] = []
    for entry in response.get("entries") or []:
        video_id = innertube.pointer(entry, "command", "reelWatchEndpoint", "videoId")
        if isinstance(video_id, str) and video_id not in ids:
            ids.append(video_id)
    token = innertube.pointer(response, "continuationEndpoint", "continuationCommand", "token")
    return {"items": [_short(i) for i in ids], "continuation": token if isinstance(token, str) else ""}


def _short(video_id: str) -> dict[str, Any]:
    return {"type": "video", "id": video_id, "title": "", "thumbnail": innertube.default_thumb(video_id), "is_short": True}


@dataclass
class ExtrasService:
    transport: httpx.AsyncBaseTransport | None = None
    clock: Callable[[], float] = time.time
    _client: httpx.AsyncClient | None = None
    _segments: dict[str, tuple[float, list[dict[str, Any]]]] = field(default_factory=dict)
    _branding: dict[str, tuple[float, dict[str, Any]]] = field(default_factory=dict)
    _votes: dict[str, tuple[float, dict[str, Any] | None]] = field(default_factory=dict)

    def client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(transport=self.transport, timeout=httpx.Timeout(10.0, connect=6.0),
                                             follow_redirects=True)
        return self._client

    def _cached(self, cache: dict, key: str, ttl: float) -> Any:
        hit = cache.get(key)
        return hit[1] if hit and self.clock() - hit[0] < ttl else ...

    def _store(self, cache: dict, key: str, value: Any) -> Any:
        if len(cache) > 4000:
            cache.clear()
        cache[key] = (self.clock(), value)
        return value

    async def segments(self, video_id: str, categories: list[str]) -> list[dict[str, Any]]:
        wanted = [c for c in categories if c in SB_IDS]
        if not wanted:
            return []
        key = video_id + "|" + ",".join(sorted(wanted))
        if (hit := self._cached(self._segments, key, 1800)) is not ...:
            return hit
        cats = "[" + ",".join(f'"{c}"' for c in wanted) + "]"
        url = (f"{SPONSORBLOCK}/api/skipSegments/{sha_prefix(video_id)}?categories={quote(cats)}"
               "&actionTypes=%5B%22skip%22,%22mute%22,%22poi%22,%22full%22%5D")
        reply = await self.client().get(url)
        if reply.status_code == 404:  # no segments for any video with this prefix
            return self._store(self._segments, key, [])
        reply.raise_for_status()
        return self._store(self._segments, key, parse_segments(reply.json(), video_id))

    async def branding_one(self, video_id: str) -> dict[str, Any]:
        if (hit := self._cached(self._branding, video_id, 3600)) is not ...:
            return hit
        try:
            reply = await self.client().get(f"{SPONSORBLOCK}/api/branding/{sha_prefix(video_id)}")
            data = reply.json() if reply.status_code == 200 else {}
        except (httpx.HTTPError, ValueError):
            return {}  # not cached: try again next time
        return self._store(self._branding, video_id, parse_branding(data, video_id))

    async def branding(self, video_ids: list[str]) -> dict[str, dict[str, Any]]:
        gate = asyncio.Semaphore(8)

        async def one(video_id: str) -> tuple[str, dict[str, Any]]:
            async with gate:
                return video_id, await self.branding_one(video_id)

        pairs = await asyncio.gather(*(one(v) for v in dict.fromkeys(video_ids)))
        return {video_id: value for video_id, value in pairs if value}

    async def votes(self, video_id: str) -> dict[str, Any] | None:
        if (hit := self._cached(self._votes, video_id, 600)) is not ...:
            return hit
        reply = await self.client().get(f"{RYD}/votes", params={"videoId": video_id})
        if reply.status_code in (400, 404):
            return self._store(self._votes, video_id, None)
        reply.raise_for_status()
        return self._store(self._votes, video_id, parse_votes(reply.json()))

    async def live_chat(self, token: str) -> dict[str, Any]:
        return parse_live_chat(await innertube.call(self.client(), "live_chat/get_live_chat", {"continuation": token}))

    async def shorts(self, token: str = "", seed: str = "") -> dict[str, Any]:
        """A page of Shorts: from a token, following on from one Short, or a fresh sequence."""
        first: list[dict[str, Any]] = []
        if token:
            sequence = token
        elif seed:
            sequence, first = shorts_seed(seed), [_short(seed)]
        else:
            start = await innertube.call(self.client(), "reel/reel_item_watch",
                                         {"params": "CA8%3D", "disablePlayerResponse": True,
                                          "inputType": "REEL_WATCH_INPUT_TYPE_SEEDLESS"})
            sequence = str(start.get("sequenceContinuation") or "")
            if not sequence:
                raise ValueError("YouTube returned no Shorts sequence.")
            seed_id = innertube.pointer(start, "replacementEndpoint", "reelWatchEndpoint", "videoId")
            if isinstance(seed_id, str) and seed_id:
                first = [_short(seed_id)]
        page = parse_shorts_sequence(await innertube.call(self.client(), "reel/reel_watch_sequence",
                                                          {"sequenceParams": sequence}))
        seen = {i["id"] for i in first}
        page["items"] = first + [i for i in page["items"] if i["id"] not in seen]
        return page


_extras: ExtrasService | None = None


def extras_service() -> ExtrasService:
    global _extras
    if _extras is None:
        _extras = ExtrasService()
    return _extras
