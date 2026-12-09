"""Ad-free YouTube playback: resolve a video's HLS stream and relay it to the UI.

Ported from Stream Tube's `src/api/streams.rs` and `src/player/proxy.rs`
(https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop, MIT License,
Copyright (c) Avaneesh Inamdar).

YouTube's player endpoint, asked as the visionOS app (then the iOS app), returns
an HLS master playlist that plays without a PO token or JavaScript challenge
solving, and without ads. googlevideo.com sends no CORS headers, so the UI
cannot fetch the playlists or segments itself: every URL is rewritten to a signed
local relay URL, and the relay only forwards signed URLs on YouTube's hosts.

For some videos YouTube lists HLS renditions that do not exist (every audio track answers
404). Their plain MP4 streams still work, so a retry that finds HLS broken plays those,
through HLS playlists built here from each file's segment index.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import re
import secrets
import struct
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
DIRECT_PREFIX = "/api/plugins/youtube/direct/"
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
        live = bool((data.get("videoDetails") or {}).get("isLive"))
        if not _hls_url(data) and (live or not _direct_formats(data)):
            raise PlaybackError(f"{spec.label}: no playable stream")
        return _player_info(video_id, data, spec.source)

    # ── public API ──
    async def resolve(self, video_id: str, attempt: int = 0) -> dict[str, Any]:
        """`attempt` counts retries after a failed playback: the cached stream is dropped, the new
        one is checked (then not used at all), and the video's plain MP4 streams stand in for it."""
        if not valid_video_id(video_id):
            raise ValueError("Not a YouTube video id")
        if attempt:
            self._streams.pop(video_id, None)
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
                    if info["formats"] and not info["is_live"] and (
                            not info["hls_url"] or attempt > 1 or (attempt and not await self._hls_works(info["hls_url"]))):
                        info = {**info, "source": spec.source + "-direct", "hls_url": "", "token": secrets.token_hex(4)}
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
        public = {key: value for key, value in info.items() if key not in {"hls_url", "captions", "formats", "token"}}
        captions = [{key: value for key, value in track.items() if key != "url"} | {"src": self.relay_url(track["url"])}
                    for track in info.get("captions") or [] if _allowed_upstream(track.get("url", ""))]
        hls = self.relay_url(info["hls_url"]) if info["hls_url"] else f"{DIRECT_PREFIX}{info['video_id']}/{info['token']}/master.m3u8"
        return {**public, "captions": captions, "hls": hls}

    async def _hls_works(self, master: str) -> bool:
        """Whether the audio and the first picture quality of an HLS master playlist really exist."""
        async def text(url: str) -> str | None:
            try:
                response = await self.client().get(url, headers={"User-Agent": VISIONOS.user_agent})
            except httpx.HTTPError:
                return None
            return response.text if response.status_code < 400 else None

        playlist = await text(master)
        if playlist is None:
            return False
        lines = playlist.splitlines()
        audio = [line for line in lines if line.startswith("#EXT-X-MEDIA:") and "TYPE=AUDIO" in line]
        audio = [line for line in audio if _original_audio(line)] or audio
        urls = [match.group(1) for line in audio[-1:] if (match := re.search(r'URI="([^"]+)"', line))]
        urls += [line for line in lines if line.strip() and not line.startswith("#")][:1]
        found = await asyncio.gather(*(text(urljoin(master, url)) for url in urls if _allowed_upstream(urljoin(master, url))))
        return all(part is not None for part in found)

    def direct_master(self, video_id: str, token: str) -> str | None:
        """The master playlist of a video played from its plain MP4 streams."""
        formats = self._direct(video_id, token)
        if formats is None:
            return None
        lines = ["#EXTM3U", "#EXT-X-INDEPENDENT-SEGMENTS"]
        audio = [f for f in formats if f["kind"] == "audio"]
        for f in audio:
            chosen = "YES" if f["default"] else "NO"
            lines.append(f'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="{f["name"]}",LANGUAGE="{f["lang"]}",'
                         f'DEFAULT={chosen},AUTOSELECT={chosen},URI="{f["index"]}.m3u8"')
        for f in formats:
            if f["kind"] == "video":
                codecs = ",".join([f["codecs"], *(a["codecs"] for a in audio[:1])])
                bandwidth = f["bitrate"] + max((a["bitrate"] for a in audio), default=0)
                lines.append(f'#EXT-X-STREAM-INF:BANDWIDTH={bandwidth},CODECS="{codecs}",RESOLUTION={f["width"]}x{f["height"]},'
                             f'FRAME-RATE={f["fps"]}' + (',AUDIO="a"' if audio else ""))
                lines.append(f'{f["index"]}.m3u8')
        return "\n".join(lines) + "\n"

    async def direct_playlist(self, video_id: str, token: str, index: int) -> str | None:
        """One MP4 stream as a media playlist: its segment index (sidx) gives the byte ranges."""
        formats = self._direct(video_id, token)
        f = next((f for f in formats or [] if f["index"] == index), None)
        if f is None or not _allowed_upstream(f["url"]):
            return None
        start, end = f["sidx"]
        status, _, body = await self.fetch(f["url"], f"bytes={start}-{end}")
        if status >= 400:
            raise PlaybackError(f"YouTube refused the stream ({status})")
        data = body if isinstance(body, bytes) else b"".join([chunk async for chunk in body])
        segments = parse_sidx(data, end + 1)
        url = self.relay_url(f["url"])
        lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-PLAYLIST-TYPE:VOD",
                 f"#EXT-X-TARGETDURATION:{int(max(s[2] for s in segments)) + 1}",
                 f'#EXT-X-MAP:URI="{url}",BYTERANGE="{f["init"][1] - f["init"][0] + 1}@{f["init"][0]}"']
        for offset, size, seconds in segments:
            lines += [f"#EXTINF:{seconds:.5f},", f"#EXT-X-BYTERANGE:{size}@{offset}", url]
        return "\n".join([*lines, "#EXT-X-ENDLIST"]) + "\n"

    def _direct(self, video_id: str, token: str) -> list[dict[str, Any]] | None:
        cached = self._streams.get(video_id)
        return cached.info["formats"] if cached and cached.info.get("token") == token else None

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


def parse_sidx(data: bytes, after: int) -> list[tuple[int, int, float]]:
    """An MP4 segment index as (offset, size, seconds); `after` is the file offset just past it."""
    try:
        if data[4:8] != b"sidx":
            raise PlaybackError("The stream has no segment index")
        version = data[8]
        timescale = struct.unpack_from(">I", data, 16)[0]
        at = 20 + (16 if version else 8)
        offset = after + struct.unpack_from(">Q" if version else ">I", data, at - (8 if version else 4))[0]
        count = struct.unpack_from(">H", data, at + 2)[0]
        segments = []
        for i in range(count):
            size, duration, _ = struct.unpack_from(">III", data, at + 4 + i * 12)
            size &= 0x7FFFFFFF
            segments.append((offset, size, duration / timescale))
            offset += size
    except (struct.error, IndexError, ZeroDivisionError) as error:
        raise PlaybackError("The stream's segment index is unreadable") from error
    if not segments:
        raise PlaybackError("The stream's segment index is empty")
    return segments


def _direct_formats(data: dict[str, Any]) -> list[dict[str, Any]]:
    """The MP4 streams HLS can carry: H.264 at each size (AV1 above that) and AAC in each language."""
    picked: dict[tuple, dict[str, Any]] = {}
    for item in (data.get("streamingData") or {}).get("adaptiveFormats") or []:
        mime = re.match(r'(video|audio)/mp4; codecs="([^"]+)"', str(item.get("mimeType") or ""))
        ranges = item.get("initRange"), item.get("indexRange")
        if not mime or not item.get("url") or not all(ranges) or item.get("isDrc"):
            continue
        kind, codecs = mime.groups()
        if not codecs.startswith(("avc1", "av01", "mp4a")):
            continue
        init, sidx = ((int(r["start"]), int(r["end"])) for r in ranges)
        track = item.get("audioTrack") or {}
        name = re.sub(r'["\r\n]', "", str(track.get("displayName") or "Default"))
        entry = {"kind": kind, "codecs": codecs, "url": str(item["url"]), "init": init, "sidx": sidx, "bitrate": int(item.get("bitrate") or 1),
                 "width": int(item.get("width") or 0), "height": int(item.get("height") or 0), "fps": int(item.get("fps") or 30),
                 "name": name, "lang": re.sub(r"[^A-Za-z0-9-]", "", str(track.get("id") or "").split(".")[0]),
                 "default": bool(track.get("audioIsDefault")) or name.lower().endswith("original")}
        key = (kind, name) if kind == "audio" else (kind, codecs[:4], entry["height"], entry["fps"] > 49)
        if key not in picked or entry["bitrate"] > picked[key]["bitrate"]:
            picked[key] = entry
    formats = list(picked.values())
    h264 = max((f["height"] for f in formats if f["codecs"].startswith("avc1")), default=0)
    formats = [f for f in formats if not f["codecs"].startswith("av01") or f["height"] > h264]
    audio = [f for f in formats if f["kind"] == "audio"]
    if audio and not any(f["default"] for f in audio):
        audio[0]["default"] = True
    if not any(f["kind"] == "video" for f in formats):
        return []
    return [{**f, "index": index} for index, f in enumerate(formats)]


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
        "formats": _direct_formats(data),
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
