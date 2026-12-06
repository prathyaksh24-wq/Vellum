import asyncio
import json

import httpx

from agent.plugins.youtube_player import PlaybackError, YouTubePlayer, parse_video_id

VIDEO = "jNQXAC9IVRw"
MASTER = "https://manifest.googlevideo.com/api/manifest/hls_variant/id/1/file/index.m3u8"
VARIANT = "https://manifest.googlevideo.com/api/manifest/hls_playlist/id/1/itag/604/file/index.m3u8"
SEGMENT = "https://rr1---sn-x.googlevideo.com/videoplayback/id/1/itag/604/sq/0"


def player_response(status="OK", hls=MASTER, reason=""):
    body = {"playabilityStatus": {"status": status, "reason": reason},
            "videoDetails": {"title": "Me at the zoo", "author": "jawed", "channelId": "UC4QobU6STFB0P71PMvOGN5A",
                             "lengthSeconds": "19", "thumbnail": {"thumbnails": [{"url": "https://i.ytimg.com/a.jpg"}]}}}
    if hls:
        body["streamingData"] = {"hlsManifestUrl": hls}
    return body


class Upstream:
    def __init__(self, players):
        self.players = list(players)
        self.calls = []
        self.segment_status = [200]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "visitor_id" in url:
            return httpx.Response(200, json={"responseContext": {"visitorData": "VISITOR"}})
        if "/player" in url:
            body = json.loads(request.content)
            self.calls.append((body["context"]["client"]["clientName"], dict(request.headers)))
            return httpx.Response(200, json=self.players.pop(0))
        if url == MASTER:
            return httpx.Response(200, text=(
                "#EXTM3U\n"
                '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="234",URI="https://manifest.googlevideo.com/api/manifest/hls_playlist/id/1/itag/234/file/index.m3u8"\n'
                '#EXT-X-STREAM-INF:BANDWIDTH=1,CODECS="avc1.4D400C",AUDIO="234"\n'
                f"{VARIANT}\n"))
        if url == VARIANT:
            return httpx.Response(200, text=f'#EXTM3U\n#EXT-X-MAP:URI="{SEGMENT}/init"\n#EXTINF:5.4,\n{SEGMENT}\n#EXT-X-ENDLIST\n')
        if url.startswith(SEGMENT):
            status = self.segment_status.pop(0) if len(self.segment_status) > 1 else self.segment_status[0]
            return httpx.Response(status, content=b"\x00\x00\x04$moof", headers={"Content-Type": "video/mp4"})
        return httpx.Response(404)


def make(players):
    upstream = Upstream(players)
    clock = [0.0]

    async def sleep(seconds):
        clock[0] += seconds

    return YouTubePlayer(transport=httpx.MockTransport(upstream), clock=lambda: clock[0], sleep=sleep), upstream


def run(coro):
    return asyncio.run(coro)


def test_visionos_resolves_hls_and_hides_the_upstream_url():
    player, upstream = make([player_response()])
    info = run(player.resolve(VIDEO))
    playback = player.playback(info)
    assert playback["title"] == "Me at the zoo" and playback["source"] == "visionos"
    assert "hls_url" not in playback and playback["hls"].startswith("/api/plugins/youtube/media/")
    client, headers = upstream.calls[0]
    assert client == "VISIONOS" and headers["x-youtube-client-name"] == "101" and headers["x-goog-visitor-id"] == "VISITOR"


def test_resolved_streams_are_cached():
    player, upstream = make([player_response()])
    run(player.resolve(VIDEO))
    run(player.resolve(VIDEO))
    assert len(upstream.calls) == 1


def test_falls_back_to_ios_when_visionos_has_no_manifest():
    player, upstream = make([player_response(hls=""), player_response()])
    info = run(player.resolve(VIDEO))
    assert info["source"] == "ios" and [c for c, _ in upstream.calls] == ["VISIONOS", "IOS"]


def test_unplayable_video_reports_reason():
    player, _ = make([player_response(status="ERROR", reason="Video unavailable", hls="")] * 2)
    try:
        run(player.resolve(VIDEO))
    except PlaybackError as error:
        assert error.unavailable and "Video unavailable" in str(error)
    else:
        raise AssertionError("expected PlaybackError")


def test_playlists_are_rewritten_to_signed_relay_urls():
    player, _ = make([player_response()])
    master = player.upstream(*player.relay_url(MASTER).split("/")[-2:])
    status, headers, body = run(player.fetch(master))
    text = body.decode()
    assert status == 200 and headers["Content-Type"] == "application/vnd.apple.mpegurl"
    assert "googlevideo.com" not in text
    relayed = [line for line in text.splitlines() if line.startswith("/api/plugins/youtube/media/")]
    assert player.upstream(*relayed[0].split("/")[-2:]) == VARIANT
    assert 'URI="/api/plugins/youtube/media/' in text


def test_original_audio_track_becomes_the_default_over_dubs():
    player, _ = make([player_response()])
    track = '#EXT-X-MEDIA:URI="{u}",TYPE=AUDIO,GROUP-ID="233",LANGUAGE="{l}",NAME="{n}",DEFAULT=NO,AUTOSELECT=YES'
    master = "\n".join([
        "#EXTM3U",
        track.format(u="https://manifest.googlevideo.com/ar.m3u8", l="ar", n="العربية - dubbed"),
        track.format(u="https://manifest.googlevideo.com/en.m3u8", l="en", n="English - original"),
        '#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="233"', "https://manifest.googlevideo.com/v.m3u8"])
    defaults = [line for line in player.rewrite_playlist(master, MASTER).splitlines() if "TYPE=AUDIO" in line]
    assert ["DEFAULT=YES" in line for line in defaults] == [False, True]
    single = track.format(u="https://manifest.googlevideo.com/a.m3u8", l="en", n="English").replace("DEFAULT=NO", "DEFAULT=YES")
    assert "DEFAULT=YES" in player.rewrite_playlist("#EXTM3U\n" + single, MASTER)  # no dubs: left alone


def test_segments_stream_through_and_wait_out_fresh_url_403s():
    player, upstream = make([player_response()])
    upstream.segment_status = [403, 403, 200]

    async def read():
        status, headers, body = await player.fetch(SEGMENT)
        return status, headers, b"".join([chunk async for chunk in body])

    status, headers, data = run(read())
    assert status == 200 and data.startswith(b"\x00\x00\x04$moof") and headers["Content-Type"] == "video/mp4"


def test_relay_refuses_tampered_or_foreign_urls():
    player, _ = make([])
    signature, payload = player.relay_url(SEGMENT).split("/")[-2:]
    assert player.upstream(signature, payload) == SEGMENT
    assert player.upstream("A" * len(signature), payload) is None
    foreign = player.relay_url("https://example.com/steal")
    assert player.upstream(*foreign.split("/")[-2:]) is None


def test_parse_video_id_accepts_common_links():
    for link in [VIDEO, f"https://www.youtube.com/watch?v={VIDEO}&t=3", f"https://youtu.be/{VIDEO}",
                 f"youtube.com/shorts/{VIDEO}", f"https://m.youtube.com/watch?v={VIDEO}"]:
        assert parse_video_id(link) == VIDEO
    assert parse_video_id("https://example.com/watch?v=" + VIDEO) is None
    assert parse_video_id("nope") is None
