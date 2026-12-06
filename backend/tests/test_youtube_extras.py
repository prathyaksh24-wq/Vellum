import agent.app_actions  # noqa: F401  (loads before plugins.contributions; they import each other)
import asyncio
import io
import json
from urllib.parse import unquote

import httpx
import pytest

from agent.plugins import youtube_downloads
from agent.plugins.contributions import PluginContributionActionError
from agent.plugins.youtube_downloads import DownloadManager, command, failure_text, read_progress
from agent.plugins.youtube_extras import (ExtrasService, live_chat_tokens, parse_branding, parse_live_chat,
                                          parse_segments, parse_shorts_sequence, parse_votes, sha_prefix, shorts_seed)
from agent.plugins.youtube_player_controls import youtube_player_contribution
from agent.plugins.youtube_watch import PlayerSession

VIDEO = "dQw4w9WgXcQ"


def test_segments_keep_only_the_asked_video_and_sort_by_start():
    data = [
        {"videoID": "other000000", "segments": [{"segment": [1, 2], "category": "sponsor"}]},
        {"videoID": VIDEO, "segments": [
            {"segment": [90.5, 120], "category": "sponsor", "actionType": "skip", "UUID": "b"},
            {"segment": [0, 4.2], "category": "intro", "actionType": "skip", "UUID": "a"},
            {"segment": "broken", "category": "intro"},
        ]},
    ]
    segments = parse_segments(data, VIDEO)
    assert [s["uuid"] for s in segments] == ["a", "b"]
    assert segments[1] == {"category": "sponsor", "label": "Sponsor", "color": "#00d400", "action": "skip",
                           "start": 90.5, "end": 120.0, "uuid": "b"}
    assert parse_segments({"message": "Not Found"}, VIDEO) == []


def test_branding_picks_a_community_title_and_thumbnail_but_not_the_original():
    data = {VIDEO: {
        "titles": [{"title": "Original", "original": True, "votes": 9},
                   {"title": "Downvoted", "original": False, "votes": -1},
                   {"title": "Rick sings >a classic", "original": False, "votes": 2}],
        "thumbnails": [{"original": True}, {"timestamp": 42.5, "original": False}],
    }}
    branding = parse_branding(data, VIDEO)
    assert branding["title"] == "Rick sings a classic"
    assert branding["thumbnail"].endswith(f"videoID={VIDEO}&time=42.5")
    assert parse_branding({VIDEO: {"titles": [{"title": "x", "original": True}]}}, VIDEO) == {}
    assert parse_branding({}, VIDEO) == {}


def test_votes_with_all_zero_counts_mean_no_data():
    assert parse_votes({"likes": 0, "dislikes": 0, "viewCount": 0}) is None
    assert parse_votes({"likes": 10, "dislikes": 2, "viewCount": 99, "rating": 4.3}) == {
        "likes": 10, "dislikes": 2, "views": 99, "rating": 4.3}


def test_live_chat_tokens_only_for_a_live_video_with_top_and_all():
    chat = {"liveChatRenderer": {"continuations": [{"reloadContinuationData": {"continuation": "abcggEMCAQYxyz"}}]}}
    response = {"contents": {"twoColumnWatchNextResults": {"conversationBar": chat}}}
    assert live_chat_tokens(response) == {"live_chat": {"top": "abcggEMCAQYxyz", "all": "abcggEMCAEYxyz"}}
    chat["liveChatRenderer"]["isReplay"] = True
    assert live_chat_tokens(response) == {}
    assert live_chat_tokens({}) == {}


def test_live_chat_messages_roles_emoji_and_superchats():
    response = {"continuationContents": {"liveChatContinuation": {
        "actions": [
            {"addChatItemAction": {"item": {"liveChatTextMessageRenderer": {
                "id": "1", "authorName": {"simpleText": "@host"},
                "authorPhoto": {"thumbnails": [{"url": "https://yt4/a=s32", "width": 32}, {"url": "https://yt4/a=s64", "width": 64}]},
                "message": {"runs": [{"text": "hi "}, {"emoji": {"emojiId": "😀", "shortcuts": [":grin:"]}},
                                     {"emoji": {"isCustomEmoji": True, "shortcuts": [":yt:"],
                                                "image": {"thumbnails": [{"url": "https://yt3/e", "width": 24}]}}}]},
                "authorBadges": [{"liveChatAuthorBadgeRenderer": {"icon": {"iconType": "OWNER"}}},
                                 {"liveChatAuthorBadgeRenderer": {"icon": {"iconType": "VERIFIED"}}}]}}}},
            {"addChatItemAction": {"item": {"liveChatPaidMessageRenderer": {
                "id": "2", "authorName": {"simpleText": "@fan"}, "purchaseAmountText": {"simpleText": "$5.00"},
                "authorBadges": [{"liveChatAuthorBadgeRenderer": {"customThumbnail": {"thumbnails": []}}}]}}}},
            {"addChatItemAction": {"item": {"liveChatViewerEngagementMessageRenderer": {}}}},
            {"markChatItemAsDeletedAction": {}},
        ],
        "continuations": [{"timedContinuationData": {"continuation": "NEXT", "timeoutMs": 3500}}],
    }}}
    batch = parse_live_chat(response)
    assert batch["continuation"] == "NEXT" and batch["timeout_ms"] == 3500 and not batch["ended"]
    host, fan = batch["messages"]
    assert host["role"] == "owner" and host["verified"] and host["author_photo"] == "https://yt4/a=s32"
    assert host["parts"] == [{"text": "hi "}, {"text": "😀"}, {"emoji": "https://yt3/e", "alt": ":yt:"}]
    assert host["text"] == "hi 😀:yt:"
    assert fan["paid"] == "$5.00" and fan["role"] == "member" and fan["parts"] == []
    assert parse_live_chat({})["ended"] is True


def test_shorts_seed_and_sequence():
    assert shorts_seed(VIDEO) == "CgtkUXc0dzlXZ1hjUQ=="
    page = parse_shorts_sequence({"entries": [
        {"command": {"reelWatchEndpoint": {"videoId": "aaaaaaaaaaa"}}},
        {"command": {"reelWatchEndpoint": {"videoId": "aaaaaaaaaaa"}}},
        {"command": {"reelWatchEndpoint": {"videoId": "bbbbbbbbbbb"}}},
    ], "continuationEndpoint": {"continuationCommand": {"token": "MORE"}}})
    assert [i["id"] for i in page["items"]] == ["aaaaaaaaaaa", "bbbbbbbbbbb"]
    assert page["items"][0]["is_short"] and page["continuation"] == "MORE"


def test_service_asks_sponsorblock_by_hash_prefix_and_caches():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        if "skipSegments" in request.url.path:
            return httpx.Response(200, json=[{"videoID": VIDEO, "segments": [{"segment": [1, 5], "category": "sponsor"}]}])
        if "branding" in request.url.path:
            return httpx.Response(200, json={VIDEO: {"titles": [{"title": "Better", "votes": 0}], "thumbnails": []}})
        if request.url.host == "returnyoutubedislikeapi.com":
            return httpx.Response(200, json={"likes": 3, "dislikes": 1, "viewCount": 9})
        if request.url.path.endswith("reel/reel_watch_sequence"):
            body = json.loads(request.content)
            assert body["sequenceParams"] == shorts_seed(VIDEO)
            return httpx.Response(200, json={"entries": [{"command": {"reelWatchEndpoint": {"videoId": VIDEO}}},
                                                         {"command": {"reelWatchEndpoint": {"videoId": "ccccccccccc"}}}]})
        return httpx.Response(404)

    service = ExtrasService(transport=httpx.MockTransport(handler), clock=lambda: 1000)

    async def run():
        first = await service.segments(VIDEO, ["sponsor", "bogus"])
        again = await service.segments(VIDEO, ["sponsor"])
        branding = await service.branding([VIDEO, VIDEO])
        votes = await service.votes(VIDEO)
        shorts = await service.shorts(seed=VIDEO)
        none = await service.segments(VIDEO, ["bogus"])
        return first, again, branding, votes, shorts, none

    first, again, branding, votes, shorts, none = asyncio.run(run())
    assert first == again and first[0]["start"] == 1
    assert none == []
    segment_calls = [c for c in calls if "skipSegments" in c]
    assert len(segment_calls) == 1  # cached
    assert f"/skipSegments/{sha_prefix(VIDEO)}?" in segment_calls[0] and VIDEO not in segment_calls[0]
    assert '["sponsor"]' in unquote(segment_calls[0])
    assert VIDEO not in next(c for c in calls if "branding" in c)
    assert branding == {VIDEO: {"title": "Better"}}
    assert votes["dislikes"] == 1
    assert [i["id"] for i in shorts["items"]] == [VIDEO, "ccccccccccc"]


def test_download_command_is_fixed_and_checks_its_inputs(tmp_path):
    args = command(VIDEO, "mp4", tmp_path, "C:/ffmpeg.exe")
    assert args[1:3] == ["-m", "yt_dlp"] and "--ignore-config" in args and "--no-exec" in args
    assert args[-2:] == ["--", f"https://www.youtube.com/watch?v={VIDEO}"]
    assert args[args.index("--merge-output-format") + 1] == "mp4"
    assert args[args.index("--ffmpeg-location") + 1] == "C:/ffmpeg.exe"
    assert args[args.index("-o") + 1].startswith(str(tmp_path))
    no_ffmpeg = command(VIDEO, "best", tmp_path, None)
    assert no_ffmpeg[no_ffmpeg.index("-f") + 1] == "b[height<=1080]/b" and "--ffmpeg-location" not in no_ffmpeg
    with pytest.raises(ValueError):
        command("--exec=calc", "1080", tmp_path, None)
    with pytest.raises(ValueError):
        command(VIDEO, "-x", tmp_path, None)


def test_download_progress_weights_video_then_audio():
    phase = [0, 0.0]
    assert read_progress("[dl]   0.0%|Unknown B/s|Unknown", phase) == (0.0, "0%")
    assert read_progress("[dl]  50.0%|9.00MiB/s|00:02", phase) == (0.45, "50%, 9.00MiB/s, 00:02 left")
    assert read_progress("[dl]  10.0%|1.0MiB/s|00:01", phase)[1].startswith("Audio, 10%")
    assert read_progress("[dl] 100.0%|1.0MiB/s|00:00", phase) == (0.99, "Finishing…")
    assert read_progress("[youtube] Extracting URL", phase) is None
    assert failure_text("WARNING: x\nERROR: [youtube] x: Sign in to confirm you’re not a bot") == \
        "YouTube asked for a bot check. Try again later."
    assert failure_text("") == "yt-dlp failed."


class FakeProcess:
    def __init__(self, lines, code=0, stderr=b""):
        self.stdout = io.BytesIO("".join(line + "\n" for line in lines).encode())
        self.stderr = io.BytesIO(stderr)
        self.code = code

    def poll(self):
        return self.code

    def wait(self):
        return self.code

    def kill(self):
        pass


def _finish(manager, job_id):
    for _ in range(200):
        job = next(j for j in manager.list()["jobs"] if j["id"] == job_id)
        if job["status"] != "running":
            return job
        asyncio.run(asyncio.sleep(0.01))
    raise AssertionError("download did not finish")


def test_download_manager_runs_saves_history_and_removes(tmp_path, monkeypatch):
    monkeypatch.setattr(youtube_downloads, "find_spec", lambda name: object())
    monkeypatch.setattr("agent.music_library.ffmpeg_path", lambda: None)
    file = tmp_path / "out" / f"Never Gonna [{VIDEO}].webm"
    runs = []

    def runner(args, **kwargs):
        runs.append((args, kwargs))
        return FakeProcess(["[youtube] x", "[dl]  50.0%|1MiB/s|00:01", str(file)])

    manager = DownloadManager(tmp_path / "hist.json", folder=tmp_path / "out", runner=runner)
    job = manager.start(VIDEO, "720")
    done = _finish(manager, job["id"])
    assert done["status"] == "done" and done["path"] == str(file) and done["title"] == "Never Gonna"
    assert "PYTHONPATH" not in runs[0][1]["env"]
    saved = json.loads((tmp_path / "hist.json").read_text("utf-8"))
    assert saved[0]["id"] == job["id"]
    reloaded = DownloadManager(tmp_path / "hist.json", folder=tmp_path / "out", runner=runner)
    assert reloaded.list()["jobs"][0]["title"] == "Never Gonna"
    assert reloaded.remove(job["id"]) and reloaded.list()["jobs"] == []

    failing = DownloadManager(tmp_path / "h2.json", folder=tmp_path / "out",
                              runner=lambda args, **kw: FakeProcess([], code=1, stderr=b"ERROR: Video unavailable"))
    failed = _finish(failing, failing.start(VIDEO, "audio", title="T")["id"])
    assert failed["status"] == "failed" and failed["error"] == "Video unavailable"


def test_download_needs_yt_dlp(tmp_path, monkeypatch):
    monkeypatch.setattr(youtube_downloads, "find_spec", lambda name: None)
    with pytest.raises(RuntimeError, match="yt-dlp"):
        DownloadManager(tmp_path / "h.json", folder=tmp_path).start(VIDEO)


def test_download_and_shorts_app_actions(monkeypatch):
    started = []

    class Manager:
        def start(self, video, fmt, title=""):
            started.append((video, fmt, title))
            return {"id": "j1", "format_label": "Audio only"}

    monkeypatch.setattr(youtube_downloads, "download_manager", lambda: Manager())
    session = PlayerSession(clock=lambda: 1000)
    adapters = {item.definition.id: item.adapter for item in youtube_player_contribution(lambda: session).actions}
    result = adapters["youtube.download"]({"arguments": {"video": f"https://youtu.be/{VIDEO}", "format": "audio", "title": "T"}})
    assert started == [(VIDEO, "audio", "T")] and result["_message"] == "Downloading Audio only to the Downloads/Vellum folder."
    with pytest.raises(PluginContributionActionError):
        adapters["youtube.download"]({"arguments": {"video": "not a video"}})
    with pytest.raises(PluginContributionActionError):
        adapters["youtube.download"]({"arguments": {"video": VIDEO, "format": "--exec"}})
    assert adapters["youtube.navigate"]({"arguments": {"page": "shorts"}})["_message"] == "Showing Shorts on the YouTube page."
    assert adapters["youtube.navigate"]({"arguments": {"page": "downloads"}})["command"]["page"] == "downloads"
