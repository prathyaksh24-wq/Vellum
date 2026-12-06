"""Ad-free YouTube playback: resolve a video's HLS stream and relay it to the UI.

Ported from Stream Tube's `src/api/streams.rs` and `src/player/proxy.rs`
(https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop, MIT License,
Copyright (c) Avaneesh Inamdar).

YouTube's player endpoint, asked as the visionOS app (then the iOS app), returns
an HLS master playlist that plays without a PO token or JavaScript challenge
solving, and without ads. googlevideo.com sends no CORS headers, so the UI
cannot fetch the playlists or segments itself: every URL is rewritten to a signed
local relay URL, and the relay only forwards signed URLs on YouTube's hosts.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import re
import secrets
import time
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Callable
from urllib.parse import urljoin, urlparse

import httpx

from agent.plugins.youtube_watch import parse_storyboard


PLAYER_URL = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false"
VISITOR_URL = "https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false"
WEB_VERSION = "2.20251120.01.00"
RELAY_PREFIX = "/api/plugins/youtube/media/"
VIDEO_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
STREAM_TTL = 4 * 3600
VISITOR_TTL = 3600
FRESH_URL_WAIT = 6.0


@dataclass(frozen=True)
class PlayerClient:
    label: str
    source: str
    client_id: str
    version: str
    user_agent: str
    context: dict[str, str]
    use_web_visitor: bool


VISIONOS = PlayerClient(
    label="visionOS", source="visionos", client_id="101", version="1.02",
    user_agent="Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 "
               "(KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    context={"clientName": "VISIONOS", "clientVersion": "1.02", "deviceMake": "Apple",
             "deviceModel": "RealityDevice17,1", "osName": "visionOS", "osVersion": "26.5.23O471"},
    use_web_visitor=True,
)
IOS = PlayerClient(
    label="iOS", source="ios", client_id="5", version="20.10.4",
    user_agent="com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
    context={"clientName": "IOS", "clientVersion": "20.10.4", "deviceMake": "Apple",
             "deviceModel": "iPhone16,2", "osName": "iPhone", "osVersion": "18.3.2.22D82"},
    use_web_visitor=False,
)
CLIENTS = (VISIONOS, IOS)


class PlaybackError(Exception):
    """A video YouTube will not play through any of the HLS clients."""

    def __init__(self, message: str, *, unavailable: bool = False) -> None:
        super().__init__(message)
        self.unavailable = unavailable


def valid_video_id(value: str) -> bool:
    return bool(VIDEO_ID.fullmatch(value or ""))


def _allowed_upstream(url: str) -> bool:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    return parsed.scheme == "https" and (host == "googlevideo.com" or host.endswith(".googlevideo.com")
                                         or host in {"www.youtube.com", "youtube.com"})


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _is_playlist(url: str) -> bool:
    return "/api/manifest/" in urlparse(url).path


@dataclass
class _Cached:
    info: dict[str, Any]
    at: float


@dataclass
class YouTubePlayer:
    """Resolves streams (cached 4 h, one resolve per video at a time) and relays them."""

    transport: httpx.AsyncBaseTransport | None = None
    clock: Callable[[], float] = time.monotonic
    sleep: Callable[[float], Any] = asyncio.sleep
    secret: bytes = field(default_factory=lambda: secrets.token_bytes(32))
    _streams: dict[str, _Cached] = field(default_factory=dict)
    _locks: dict[str, asyncio.Lock] = field(default_factory=dict)
    _visitor: tuple[str, float] | None = None
    _ios_visitor: str = ""
    _client: httpx.AsyncClient | None = None

    # ── upstream HTTP ──
    def client(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(transport=self.transport, timeout=httpx.Timeout(20.0, connect=10.0),
                                             follow_redirects=True)
        return self._client

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _web_visitor(self) -> str:
        if self._visitor and self.clock() - self._visitor[1] < VISITOR_TTL:
            return self._visitor[0]
        body = {"context": {"client": {"clientName": "WEB", "clientVersion": WEB_VERSION, "hl": "en", "gl": "US"}}}
        try:
            response = await self.client().post(VISITOR_URL, json=body)
            response.raise_for_status()
            value = str(response.json().get("responseContext", {}).get("visitorData") or "")
        except (httpx.HTTPError, ValueError):
            value = ""
        if value:
            self._visitor = (value, self.clock())
        return value

    async def _player(self, video_id: str, spec: PlayerClient, visitor: str) -> dict[str, Any]:
        context = {**spec.context, "userAgent": spec.user_agent, "hl": "en", "gl": "US"}
        headers = {"User-Agent": spec.user_agent, "X-YouTube-Client-Name": spec.client_id,
                   "X-YouTube-Client-Version": spec.version, "Origin": "https://www.youtube.com"}
        if visitor:
            context["visitorData"] = visitor
            headers["X-Goog-Visitor-Id"] = visitor
        body = {"videoId": video_id, "contentCheckOk": True, "racyCheckOk": True, "context": {"client": context}}
        response = await self.client().post(PLAYER_URL, json=body, headers=headers)
        response.raise_for_status()
        data = response.json()
        status = data.get("playabilityStatus") or {}
        if status.get("status") not in (None, "OK"):
            reason = str(status.get("reason") or status.get("status"))
            raise PlaybackError(f"{spec.label}: {reason}", unavailable=status.get("status") in {"ERROR", "UNPLAYABLE", "LOGIN_REQUIRED"})
        return data

    async def _resolve_with(self, video_id: str, spec: PlayerClient) -> dict[str, Any]:
        if spec.use_web_visitor:
            data = await self._player(video_id, spec, await self._web_visitor())
        else:
            # Some visitor ids are in a SABR-only experiment with no HLS manifest:
            # keep the one that last worked, otherwise try fresh ones.
            data = {}
            for attempt in range(5):
                visitor = self._ios_visitor if attempt % 2 == 0 else ""
                data = await self._player(video_id, spec, visitor)
                if _hls_url(data):
                    if not visitor:
                        self._ios_visitor = str(data.get("responseContext", {}).get("visitorData") or "")
                    break
                if visitor and attempt >= 2:
                    self._ios_visitor = ""
        if not _hls_url(data):
            raise PlaybackError(f"{spec.label}: no HLS manifest")
        return _player_info(video_id, data, spec.source)

    # ── public API ──
    async def resolve(self, video_id: str) -> dict[str, Any]:
        if not valid_video_id(video_id):
            raise ValueError("Not a YouTube video id")
        cached = self._streams.get(video_id)
        if cached and self.clock() - cached.at < STREAM_TTL:
            return cached.info
        lock = self._locks.setdefault(video_id, asyncio.Lock())
        async with lock:
            cached = self._streams.get(video_id)
            if cached and self.clock() - cached.at < STREAM_TTL:
                return cached.info
            errors: list[str] = []
            unavailable = False
            for spec in CLIENTS:
                try:
                    info = await self._resolve_with(video_id, spec)
                except PlaybackError as error:
                    errors.append(str(error))
                    unavailable = unavailable or error.unavailable
                    continue
                except (httpx.HTTPError, ValueError) as error:
                    errors.append(f"{spec.label}: {type(error).__name__}")
                    continue
                self._streams[video_id] = _Cached(info, self.clock())
                return info
            raise PlaybackError("; ".join(errors) or "No playable stream", unavailable=unavailable)

    def playback(self, info: dict[str, Any]) -> dict[str, Any]:
        """The UI's view of a resolved video: metadata plus the local relay URL of its master playlist."""
        public = {key: value for key, value in info.items() if key not in {"hls_url", "captions"}}
        captions = [{key: value for key, value in track.items() if key != "url"} | {"src": self.relay_url(track["url"])}
                    for track in info.get("captions") or [] if _allowed_upstream(track.get("url", ""))]
        return {**public, "captions": captions, "hls": self.relay_url(info["hls_url"])}

    def relay_url(self, upstream: str) -> str:
        payload = _b64(upstream.encode())
        signature = _b64(hmac.new(self.secret, payload.encode(), hashlib.sha256).digest()[:18])
        return f"{RELAY_PREFIX}{signature}/{payload}"

    def upstream(self, signature: str, payload: str) -> str | None:
        expected = _b64(hmac.new(self.secret, payload.encode(), hashlib.sha256).digest()[:18])
        if not hmac.compare_digest(expected, signature):
            return None
        try:
            url = _unb64(payload).decode()
        except (ValueError, UnicodeDecodeError):
            return None
        return url if _allowed_upstream(url) else None

    def rewrite_playlist(self, text: str, base: str) -> str:
        def relay(raw: str) -> str:
            absolute = urljoin(base, raw.strip())
            return self.relay_url(absolute) if _allowed_upstream(absolute) else raw

        # Videos with dubs list every audio track (alphabetically) with DEFAULT=NO, so players
        # would start in whichever language sorts first. Make the original track the default.
        has_original = any(_original_audio(line) for line in text.splitlines())
        lines = []
        for line in text.splitlines():
            if line.startswith("#"):
                line = re.sub(r'URI="([^"]+)"', lambda m: f'URI="{relay(m.group(1))}"', line)
                if has_original and line.startswith("#EXT-X-MEDIA:") and "TYPE=AUDIO" in line:
                    line = re.sub(r"DEFAULT=(YES|NO)", "DEFAULT=YES" if _original_audio(line) else "DEFAULT=NO", line)
            elif line.strip():
                line = relay(line)
            lines.append(line)
        return "\n".join(lines) + "\n"

    async def fetch(self, upstream: str, range_header: str | None = None) -> tuple[int, dict[str, str], AsyncIterator[bytes] | bytes]:
        """Fetches a playlist (rewritten, returned whole) or opens a segment stream."""
        headers = {"User-Agent": VISIONOS.user_agent}
        if range_header and not _is_playlist(upstream):
            headers["Range"] = range_header
        deadline = self.clock() + FRESH_URL_WAIT
        delay = 0.5
        while True:
            request = self.client().build_request("GET", upstream, headers=headers)
            response = await self.client().send(request, stream=True)
            # A freshly issued stream URL can answer 403 for its first seconds.
            if response.status_code == 403 and self.clock() + delay < deadline:
                await response.aclose()
                await self.sleep(delay)
                delay = min(delay * 2, 2.0)
                continue
            break
        if response.status_code >= 400:
            await response.aclose()
            return response.status_code, {}, b""
        if _is_playlist(upstream):
            try:
                text = (await response.aread()).decode("utf-8", errors="replace")
            finally:
                await response.aclose()
            body = self.rewrite_playlist(text, str(response.url))
            return 200, {"Content-Type": "application/vnd.apple.mpegurl", "Cache-Control": "no-store"}, body.encode()
        passthrough = {name: response.headers[name] for name in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges")
                       if name in response.headers}
        passthrough.setdefault("Content-Type", "application/octet-stream")
        passthrough["Cache-Control"] = "private, max-age=3600"

        async def body_stream() -> AsyncIterator[bytes]:
            try:
                async for chunk in response.aiter_bytes(64 * 1024):
                    yield chunk
            finally:
                await response.aclose()

        return response.status_code, passthrough, body_stream()


def _original_audio(line: str) -> bool:
    """An audio rendition YouTube names "<language> - original" (the uploader's own audio)."""
    if not (line.startswith("#EXT-X-MEDIA:") and "TYPE=AUDIO" in line):
        return False
    name = re.search(r'NAME="([^"]*)"', line)
    return bool(name and name.group(1).lower().endswith("original"))


def _hls_url(data: dict[str, Any]) -> str:
    return str((data.get("streamingData") or {}).get("hlsManifestUrl") or "")


def _player_info(video_id: str, data: dict[str, Any], source: str) -> dict[str, Any]:
    details = data.get("videoDetails") or {}
    thumbs = (details.get("thumbnail") or {}).get("thumbnails") or []
    try:
        length = int(details.get("lengthSeconds") or 0)
    except (TypeError, ValueError):
        length = 0
    return {
        "video_id": video_id,
        "title": str(details.get("title") or ""),
        "author": str(details.get("author") or ""),
        "channel_id": str(details.get("channelId") or ""),
        "length_seconds": length,
        "is_live": bool(details.get("isLive")),
        "thumbnail": str(thumbs[-1].get("url") or "") if thumbs else f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
        "source": source,
        "hls_url": _hls_url(data),
        "storyboard": parse_storyboard(str((data.get("storyboards") or {}).get("playerStoryboardSpecRenderer", {}).get("spec") or ""), length),
        "captions": _caption_tracks(data),
    }


def _caption_tracks(data: dict[str, Any]) -> list[dict[str, Any]]:
    tracks = ((data.get("captions") or {}).get("playerCaptionsTracklistRenderer") or {}).get("captionTracks") or []
    out = []
    for track in tracks:
        base = str(track.get("baseUrl") or "")
        if not base:
            continue
        name = track.get("name") or {}
        label = str(name.get("simpleText") or "".join(run.get("text", "") for run in name.get("runs") or []))
        auto = track.get("kind") == "asr"
        out.append({"label": label + (" (auto-generated)" if auto and "auto" not in label.lower() else ""),
                    "lang": str(track.get("languageCode") or ""), "auto": auto,
                    "url": re.sub(r"&fmt=[^&]*", "", base) + "&fmt=vtt"})
    # Manually written tracks first, as YouTube lists them.
    return sorted(out, key=lambda t: t["auto"])


_player_singleton: YouTubePlayer | None = None


def youtube_player() -> YouTubePlayer:
    global _player_singleton
    if _player_singleton is None:
        _player_singleton = YouTubePlayer()
    return _player_singleton


def parse_video_id(value: str) -> str | None:
    """Accepts a bare id or any common YouTube video URL."""
    text = (value or "").strip()
    if valid_video_id(text):
        return text
    parsed = urlparse(text if "://" in text else "https://" + text)
    host = (parsed.hostname or "").lower().removeprefix("www.").removeprefix("m.").removeprefix("music.")
    candidate = ""
    if host == "youtu.be":
        candidate = parsed.path.strip("/").split("/")[0]
    elif host.endswith("youtube.com") or host == "youtube-nocookie.com":
        query = dict(part.split("=", 1) for part in parsed.query.split("&") if "=" in part)
        candidate = query.get("v", "")
        if not candidate:
            parts = [p for p in parsed.path.split("/") if p]
            if len(parts) >= 2 and parts[0] in {"shorts", "live", "embed", "v"}:
                candidate = parts[1]
    return candidate if valid_video_id(candidate) else None
