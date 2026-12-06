import asyncio
import json

import httpx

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
