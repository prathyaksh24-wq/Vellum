import asyncio
import json

import httpx

from agent.plugins import youtube_feed
from agent.plugins import youtube_innertube as innertube
from agent.plugins.youtube_feed import FeedCache, SubscriptionFeed, format_ago, parse_rss

NOW = 1_800_000_000


def lockup(video_id, title, ago, duration="10:05", views="5M views", content_type="LOCKUP_CONTENT_TYPE_VIDEO"):
    return {"lockupViewModel": {
        "contentId": video_id, "contentType": content_type,
        "contentImage": {"thumbnailViewModel": {
            "image": {"sources": [{"url": f"https://i.ytimg.com/vi/{video_id}/a.jpg", "width": 360},
                                  {"url": f"https://i.ytimg.com/vi/{video_id}/b.jpg", "width": 720}]},
            "overlays": [{"thumbnailBottomOverlayViewModel": {"badges": [{"thumbnailBadgeViewModel": {"text": duration}}]}}]}},
        "metadata": {"lockupMetadataViewModel": {"title": {"content": title}, "metadata": {"contentMetadataViewModel": {
            "metadataRows": [{"metadataParts": [{"text": {"content": views}}, {"text": {"content": ago}}]}]}}}},
    }}


def channel_page(channel_id, name, videos, continuation="NEXT"):
    return {
        "metadata": {"channelMetadataRenderer": {"title": name, "externalId": channel_id,
                                                 "avatar": {"thumbnails": [{"url": f"https://yt3/{channel_id}=s900", "width": 900}]}}},
        "header": {"pageHeaderRenderer": {"ignored": lockup("HEADERVIDEO", "should be skipped", "1 day ago")}},
        "contents": {"twoColumnBrowseResultsRenderer": {"tabs": [{"tabRenderer": {"content": {"richGridRenderer": {
            "contents": [{"richItemRenderer": {"content": v}} for v in videos]
            + [{"richItemRenderer": {"content": {"adSlotRenderer": lockup("ADVIDEO0001", "ad", "1 day ago")}}}]
            + [{"continuationItemRenderer": {"continuationEndpoint": {"continuationCommand": {"token": continuation}}}}]}}}}]}},
    }


def test_collect_items_parses_lockups_skips_ads_and_headers():
    page = innertube.collect_items(channel_page("UCa", "Alpha", [lockup("AAAAAAAAAA1", "First  video", "2 days ago")]), now=NOW)
    assert [item["id"] for item in page["items"]] == ["AAAAAAAAAA1"]
    video = page["items"][0]
    assert video["title"] == "First video" and video["duration_text"] == "10:05" and video["duration_secs"] == 605
    assert video["views_text"] == "5M views" and video["published_ts"] == NOW - 2 * 86400
    assert video["thumbnail"].endswith("/b.jpg") and page["continuation"] == "NEXT"


def test_video_renderer_and_live_badges():
    node = {"videoRenderer": {"videoId": "BBBBBBBBBB1", "title": {"runs": [{"text": "Live now"}]},
                              "ownerText": {"runs": [{"text": "Beta", "navigationEndpoint": {"browseEndpoint": {"browseId": "UCb"}}}]},
                              "badges": [{"metadataBadgeRenderer": {"style": "BADGE_STYLE_TYPE_LIVE_NOW"}}],
                              "viewCountText": {"simpleText": "1,234 watching"}}}
    video = innertube.collect_items(node)["items"][0]
    assert video["is_live"] and video["channel_id"] == "UCb" and video["channel_name"] == "Beta" and video["duration_text"] == ""


def test_relative_time_and_duration_parsing():
    assert innertube.relative_seconds("Streamed 3 weeks ago") == 21 * 86400
    assert innertube.relative_seconds("1.2M views") is None
    assert innertube.parse_duration("1:02:03") == 3723 and innertube.parse_duration("LIVE") is None
    assert format_ago(NOW - 3600, NOW) == "1 hour ago" and format_ago(NOW - 2 * 86400, NOW) == "2 days ago"


RSS = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <title>Gamma</title>
 <entry><yt:videoId>CCCCCCCCCC1</yt:videoId><yt:channelId>UCc</yt:channelId><title>Long one</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=CCCCCCCCCC1"/><author><name>Gamma</name></author>
  <published>2027-01-10T08:00:00+00:00</published>
  <media:group><media:community><media:statistics views="4321"/></media:community></media:group></entry>
 <entry><yt:videoId>CCCCCCCCCC2</yt:videoId><yt:channelId>UCc</yt:channelId><title>Short one</title>
  <link rel="alternate" href="https://www.youtube.com/shorts/CCCCCCCCCC2"/><author><name>Gamma</name></author>
  <published>2027-01-11T08:00:00+00:00</published></entry>
</feed>"""


def test_parse_rss_keeps_exact_dates_and_marks_shorts():
    name, items = parse_rss(RSS)
    assert name == "Gamma" and [i["id"] for i in items] == ["CCCCCCCCCC1", "CCCCCCCCCC2"]
    assert items[0]["views_text"] == "4,321 views" and items[0]["published_ts"] > 0 and items[1]["is_short"]


def make_feed(tmp_path, subs, routes):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        calls.append(url)
        if "/browse" in url:
            channel = json.loads(request.content)["browseId"]
            reply = routes.get(channel)
            return httpx.Response(200, json=reply) if reply is not None else httpx.Response(500)
        if "feeds/videos.xml" in url:
            return httpx.Response(200, text=RSS) if "UCc" in url else httpx.Response(404)
        return httpx.Response(404)

    feed = SubscriptionFeed(FeedCache(tmp_path / "feed.sqlite3"), subscriptions=lambda: subs,
                            transport=httpx.MockTransport(handler), clock=lambda: NOW)
    return feed, calls


def test_refresh_merges_channels_newest_first_with_rss_fallback(tmp_path):
    subs = [{"channel_id": "UCa", "title": "Alpha"}, {"channel_id": "UCc", "title": "Gamma"}, {"channel_id": "UCx", "title": "Gone"}]
    feed, _ = make_feed(tmp_path, subs, {"UCa": channel_page("UCa", "Alpha", [
        lockup("AAAAAAAAAA1", "Newer", "1 hour ago"), lockup("AAAAAAAAAA2", "Older", "1 year ago")])})
    state = asyncio.run(feed.refresh())
    assert (state.done, state.total, state.failed) == (3, 3, 1)
    page = feed.feed()
    ids = [item["id"] for item in page["items"]]
    assert ids[0] == "AAAAAAAAAA1" and ids[-1] == "AAAAAAAAAA2" and "CCCCCCCCCC1" in ids
    assert "CCCCCCCCCC2" not in ids  # Shorts from RSS stay out of the subscriptions feed
    alpha = page["items"][0]
    assert alpha["channel_name"] == "Alpha" and alpha["channel_avatar"] == "https://yt3/UCa=s88" and alpha["channel_id"] == "UCa"
    assert page["subscriptions"] == 3 and page["total"] == 3 and not feed.stale()


def test_feed_filters_by_channel_and_lists_subscriptions(tmp_path):
    subs = [{"channel_id": "UCc", "title": "gamma"}, {"channel_id": "UCa", "title": "Alpha"}]
    feed, _ = make_feed(tmp_path, subs, {"UCa": channel_page("UCa", "Alpha", [lockup("AAAAAAAAAA1", "One", "1 day ago")])})
    asyncio.run(feed.refresh())
    assert [i["id"] for i in feed.feed(channel_id="UCa")["items"]] == ["AAAAAAAAAA1"]
    assert [s["name"] for s in feed.subscription_list()] == ["Alpha", "Gamma"]


def test_empty_cache_is_stale(tmp_path):
    feed, _ = make_feed(tmp_path, [], {})
    assert feed.stale() and feed.feed()["items"] == []


def test_old_cache_gains_history_columns_and_keeps_titles(tmp_path):
    import sqlite3

    path = tmp_path / "feed.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE watch_progress (video_id TEXT PRIMARY KEY, seconds REAL NOT NULL, duration REAL NOT NULL, updated_at REAL NOT NULL)")
        db.execute("INSERT INTO watch_progress VALUES ('AAAAAAAAAA1', 60, 600, ?)", (NOW,))
    cache = FeedCache(path)
    assert cache.watch_history()[0]["title"] == ""
    cache.save_progress("AAAAAAAAAA2", 5, 100, NOW + 1, "Second", "Beta")
    cache.save_progress("AAAAAAAAAA2", 9, 100, NOW + 2)  # a later report without a title keeps it
    assert [(r["id"], r["title"], r["seconds"]) for r in cache.watch_history()] == [("AAAAAAAAAA2", "Second", 9), ("AAAAAAAAAA1", "", 60)]
    assert FeedCache(path).watch_history()[0]["channel_name"] == "Beta"


def test_watch_history_merges_account_days_once_per_video():
    from datetime import datetime

    from agent.plugins.youtube_feed import merge_history

    day = datetime.fromtimestamp(NOW).date().isoformat()
    here = [{"id": "AAAAAAAAAA1", "seconds": 60, "duration": 600, "watched_at": NOW, "title": "Here", "channel_name": "A", "channel_id": ""},
            {"id": "AAAAAAAAAA2", "seconds": 5, "duration": 10, "watched_at": NOW - 5 * 86400, "title": "Old here", "channel_name": "A", "channel_id": ""}]
    account = [{"video_id": "AAAAAAAAAA1", "history_day": day, "title": "dup"},
               {"video_id": "AAAAAAAAAA2", "history_day": day, "title": "Seen again", "channel_title": "B", "channel_id": "@b"},
               {"video_id": "AAAAAAAAAA3", "history_day": "", "title": "no day"}]
    items = merge_history(here, account)
    assert [i["title"] for i in items] == ["Here", "Seen again"]
    assert items[0]["progress"] == 0.1 and items[0]["duration_text"] == "10:00" and items[0]["watched_day"] == day
    assert items[1]["progress"] == 0.5 and items[1]["channel_id"] == ""


def test_collaboration_cards_take_the_first_channels_icon_and_id():
    node = lockup("CCCCCCCCCC1", "Together", "1 day ago")
    avatar = {"avatarViewModel": {"image": {"sources": [{"url": "https://yt3/one=s88"}]}}}
    node["lockupViewModel"]["metadata"]["lockupMetadataViewModel"]["image"] = {"avatarStackViewModel": {
        "avatars": [avatar, {"avatarViewModel": {"image": {"sources": [{"url": "https://yt3/two=s88"}]}}}],
        "rendererContext": {"x": [{"browseEndpoint": {"browseId": "UCone"}}, {"browseEndpoint": {"browseId": "UCtwo"}}]}}}
    video = innertube.collect_items(node)["items"][0]
    assert video["channel_avatar"] == "https://yt3/one=s88" and video["channel_id"] == "UCone"


def test_upload_notifications_become_bell_rows(tmp_path):
    cache = youtube_feed.FeedCache(tmp_path / "bell.sqlite3")
    cache.put("UCf1", "FORMULA_1", "https://yt3/f1", "innertube", [], 1)
    rows = [{"id": "a", "url": "https://www.youtube.com/watch?v=G_FfByX4QBI", "created_at": "2026-12-07T01:00:00+00:00", "read_at": None,
             "message": "FORMULA\\_1 has a new upload: Race \\[Highlights\\]\nhttps://www.youtube.com/watch?v=G_FfByX4QBI"},
            {"id": "b", "url": "", "created_at": "2026-12-07T00:00:00+00:00", "read_at": None, "message": "Not a video"}]
    [row] = youtube_feed.upload_notifications(rows, cache)
    assert (row["channel_name"], row["title"], row["channel_avatar"]) == ("FORMULA_1", "Race [Highlights]", "https://yt3/f1")
    assert row["video_id"] == "G_FfByX4QBI" and row["read"] is False


def test_the_connected_accounts_subscriptions_replace_the_takeout(monkeypatch):
    from types import SimpleNamespace

    from agent.knowledge import runtime as knowledge
    from agent.plugins import youtube_runtime
    synced = {"UCme": {"UCa": "Channel A", "": "no id"}}
    store = SimpleNamespace(youtube_push_targets=lambda account: synced.get(account, {}))
    monkeypatch.setattr(knowledge, "get_knowledge_core", lambda: SimpleNamespace(store=store))
    monkeypatch.setattr(youtube_runtime, "youtube_status", lambda: {"channel_id": "UCme"})
    monkeypatch.setattr(youtube_feed, "takeout_subscriptions", lambda: [{"channel_id": "UCold", "title": "Old"}])
    assert youtube_feed.current_subscriptions() == [{"channel_id": "UCa", "title": "Channel A"}]
    synced.clear()
    assert youtube_feed.current_subscriptions() == [{"channel_id": "UCold", "title": "Old"}]
