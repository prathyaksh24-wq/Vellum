import agent.app_actions  # noqa: F401  (loads before plugins.contributions; they import each other)
import pytest

from agent.plugins.contributions import PluginContributionActionError
from agent.plugins.youtube_feed import FeedCache, SubscriptionFeed
from agent.plugins.youtube_player import _player_info, YouTubePlayer
from agent.plugins.youtube_player_controls import youtube_player_contribution
from agent.plugins.youtube_watch import (PlayerSession, description_chapters, marker_chapters, parse_storyboard,
                                         watch_details)

NOW = 1_800_000_000


def related_lockup(video_id):
    return {"lockupViewModel": {
        "contentId": video_id, "contentType": "LOCKUP_CONTENT_TYPE_VIDEO",
        "contentImage": {"thumbnailViewModel": {"image": {"sources": [{"url": f"https://i.ytimg.com/vi/{video_id}/hq.jpg", "width": 168}]},
                                                "overlays": [{"thumbnailBadgeViewModel": {"text": "22:39"}}]}},
        "metadata": {"lockupMetadataViewModel": {"title": {"content": "Related"}, "metadata": {"contentMetadataViewModel": {
            "metadataRows": [{"metadataParts": [{"text": {"content": "Alex"}}]},
                             {"metadataParts": [{"text": {"content": "212K"}}, {"text": {"content": "12h ago"}}]}]}}}},
    }}


NEXT = {
    "contents": {"twoColumnWatchNextResults": {
        "results": {"results": {"contents": [
            {"videoPrimaryInfoRenderer": {
                "title": {"runs": [{"text": "Docker made a VM"}]},
                "viewCount": {"videoViewCountRenderer": {"viewCount": {"simpleText": "49,232 views"}, "extraShortViewCount": {"simpleText": "49K"}}},
                "dateText": {"simpleText": "Dec 5, 2026"}, "relativeDateText": {"simpleText": "3 hours ago"},
                "videoActions": {"menuRenderer": {"topLevelButtons": [{"segmentedLikeDislikeButtonViewModel": {"likeButtonViewModel": {
                    "likeButtonViewModel": {"toggleButtonViewModel": {"toggleButtonViewModel": {"defaultButtonViewModel": {
                        "buttonViewModel": {"iconName": "LIKE", "title": "1.3K"}}}}}}}}]}}}},
            {"videoSecondaryInfoRenderer": {
                "owner": {"videoOwnerRenderer": {
                    "thumbnail": {"thumbnails": [{"url": "https://yt3.ggpht.com/a=s176-c-k", "width": 176}]},
                    "title": {"runs": [{"text": "NetworkChuck"}]},
                    "navigationEndpoint": {"browseEndpoint": {"browseId": "UC9x0AN7BWHpCDHSm9NiJFJQ"}},
                    "subscriberCountText": {"simpleText": "5.49M subscribers"},
                    "badges": [{"metadataBadgeRenderer": {"style": "BADGE_STYLE_TYPE_VERIFIED"}}]}},
                "attributedDescription": {"content": "Try it\n\n0:00 Intro\n1:05 - Install\n12:30 The walls\nThanks"}}},
        ]}},
        "secondaryResults": {"secondaryResults": {"results": [
            related_lockup("cazommw4e8Y"),
            {"continuationItemRenderer": {"continuationEndpoint": {"continuationCommand": {"token": "MORE"}}}}]}},
    }},
}


def test_watch_details_reads_counts_channel_description_chapters_and_related():
    details = watch_details(NEXT, "lOqIh3iZy6U", NOW)
    assert details["title"] == "Docker made a VM" and details["views_text"] == "49,232 views"
    assert details["likes_text"] == "1.3K" and details["date_text"] == "Dec 5, 2026"
    channel = details["channel"]
    assert channel["name"] == "NetworkChuck" and channel["id"].startswith("UC9x") and channel["verified"]
    assert channel["avatar"].endswith("=s88-c-k") and channel["subscribers_text"] == "5.49M subscribers"
    assert details["chapters"] == [{"title": "Intro", "start": 0}, {"title": "Install", "start": 65},
                                   {"title": "The walls", "start": 750}]
    related = details["related"][0]
    assert related["id"] == "cazommw4e8Y" and related["views_text"] == "212K views"
    assert related["published_ts"] == NOW - 12 * 3600 and details["related_continuation"] == "MORE"


def test_description_chapters_follow_youtube_rules():
    assert description_chapters("1:00 a\n2:00 b\n3:00 c") == []  # must start at 0:00
    assert description_chapters("0:00 a\n2:00 b") == []  # at least three
    assert [c["start"] for c in description_chapters("00:00 a\n1:02:03 b\n1:05:00 c")] == [0, 3723, 3900]


def test_marker_chapters_prefer_youtubes_own():
    response = {"playerOverlays": {"bar": {"markersMap": [{"value": {"chapters": [
        {"chapterRenderer": {"title": {"simpleText": "Start"}, "timeRangeStartMillis": 0}},
        {"chapterRenderer": {"title": {"simpleText": "Middle"}, "timeRangeStartMillis": 90500}}]}}]}}}
    assert [(c["title"], c["start"]) for c in marker_chapters(response)] == [("Start", 0), ("Middle", 90)]


SPEC = ("https://i.ytimg.com/sb/VID/storyboard3_L$L/$N.jpg?sqp=abc|48#27#100#10#10#0#default#rs$A"
        "|80#45#158#10#10#10000#M$M#rs$B|160#90#158#5#5#10000#M$M#rs$C")


def test_storyboard_picks_the_largest_level():
    board = parse_storyboard(SPEC, 1580)
    assert board == {"url": "https://i.ytimg.com/sb/VID/storyboard3_L2/M$M.jpg?sqp=abc&sigh=rs$C",
                     "width": 160, "height": 90, "count": 158, "cols": 5, "rows": 5, "interval_ms": 10000}
    assert parse_storyboard("", 100) is None


def test_player_info_relays_captions_and_keeps_storyboard():
    data = {"videoDetails": {"title": "T", "lengthSeconds": "1580"},
            "streamingData": {"hlsManifestUrl": "https://manifest.googlevideo.com/api/manifest/hls_variant/x"},
            "storyboards": {"playerStoryboardSpecRenderer": {"spec": SPEC}},
            "captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [
                {"baseUrl": "https://www.youtube.com/api/timedtext?v=VID&kind=asr&lang=en", "name": {"runs": [{"text": "English"}]},
                 "languageCode": "en", "kind": "asr"},
                {"baseUrl": "https://www.youtube.com/api/timedtext?v=VID&lang=fr&fmt=srv3", "name": {"simpleText": "French"},
                 "languageCode": "fr"},
                {"baseUrl": "https://evil.example/timedtext", "name": {"simpleText": "Bad"}, "languageCode": "xx"}]}}}
    info = _player_info("VIDVIDVIDVI", data, "visionos")
    assert info["storyboard"]["width"] == 160
    playback = YouTubePlayer().playback(info)
    labels = [t["label"] for t in playback["captions"]]
    assert labels == ["French", "English (auto-generated)"]  # untrusted host dropped, written tracks first
    assert all(t["src"].startswith("/api/plugins/youtube/media/") for t in playback["captions"])
    assert info["captions"][0]["url"].endswith("lang=fr&fmt=vtt")


def test_progress_resumes_and_marks_feed(tmp_path):
    feed = SubscriptionFeed(FeedCache(tmp_path / "f.sqlite3"), subscriptions=lambda: [], clock=lambda: NOW)
    feed.save_progress("AAAAAAAAAA1", 120, 600)
    feed.save_progress("AAAAAAAAAA2", 590, 600)
    assert feed.resume_at("AAAAAAAAAA1") == 120
    assert feed.resume_at("AAAAAAAAAA2") == 0  # finished videos start over
    assert feed.cache.progress(["AAAAAAAAAA2"])["AAAAAAAAAA2"] == (600, 600)


def test_player_action_queues_commands_the_page_applies():
    session = PlayerSession(clock=lambda: NOW)
    contribution = youtube_player_contribution(lambda: session)
    adapters = {item.definition.id: item.adapter for item in contribution.actions}
    control, now_playing, navigate = adapters["youtube.player"], adapters["youtube.player.now_playing"], adapters["youtube.navigate"]
    receipt = control({"arguments": {"action": "open", "video": "https://youtu.be/lOqIh3iZy6U", "seconds": 30}})
    assert receipt["command"]["video"] == "lOqIh3iZy6U" and receipt["command"]["seconds"] == 30
    control({"arguments": {"action": "pause"}})
    assert [c["action"] for c in session.state()["pending"]] == ["open", "pause"]
    session.report(applied_seq=1, video_id="lOqIh3iZy6U", title="Docker", seconds=75, paused=False)
    assert [c["action"] for c in session.state()["pending"]] == ["pause"]
    assert "1:15" in now_playing({"arguments": {}})["_message"]
    with pytest.raises(PluginContributionActionError):
        control({"arguments": {"action": "open", "video": "not a video"}})
    with pytest.raises(PluginContributionActionError):
        control({"arguments": {"action": "seek"}})
    receipt = navigate({"arguments": {"page": "search", "query": "docker", "sort": "date"}})
    assert receipt["command"] == {"seq": 3, "action": "navigate", "at": NOW, "page": "search", "query": "docker", "sort": "date"}
    with pytest.raises(PluginContributionActionError):
        navigate({"arguments": {"page": "channel"}})
