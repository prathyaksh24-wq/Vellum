import asyncio

from agent.plugins.youtube_browse import (BrowseService, channel_page, continuation_page, parse_suggestions,
                                          playlist_page, search_params)

NOW = 1_800_000_000


def video(video_id, channel="UCa", title="T"):
    return {"videoRenderer": {"videoId": video_id, "title": {"runs": [{"text": title}]},
                              "ownerText": {"runs": [{"text": channel, "navigationEndpoint": {"browseEndpoint": {"browseId": channel}}}]},
                              "lengthText": {"simpleText": "4:05"}, "viewCountText": {"simpleText": "12 views"},
                              "publishedTimeText": {"simpleText": "2 days ago"}}}


def test_search_params_match_youtube_filter_encoding():
    assert search_params() == ""
    assert search_params(sort="date") == "CAI="
    assert search_params(kind="video") == "EgIQAQ=="
    assert search_params(date="week") == "EgIIAw=="
    assert search_params(duration="long") == "EgIYAg=="
    assert search_params(sort="views", kind="video", duration="medium") == "CAMSBBABGAM="


def test_suggestions_jsonp():
    text = 'window.google.ac.h(["lofi",[["lofi",0,[512]],["lofi girl",0,[512,433]]],{"k":1}])'
    assert parse_suggestions(text) == ["lofi", "lofi girl"]
    assert parse_suggestions("not jsonp") == []


def test_continuation_pages_read_appended_items():
    search_more = {"onResponseReceivedCommands": [{"appendContinuationItemsAction": {"continuationItems": [
        {"itemSectionRenderer": {"contents": [video("AAAAAAAAAA1")]}},
        {"continuationItemRenderer": {"continuationEndpoint": {"continuationCommand": {"token": "NEXT"}}}}]}}]}
    page = continuation_page(search_more, NOW)
    assert [i["id"] for i in page["items"]] == ["AAAAAAAAAA1"] and page["continuation"] == "NEXT"
    browse_more = {"onResponseReceivedActions": [{"appendContinuationItemsAction": {"continuationItems": [
        {"richItemRenderer": {"content": video("AAAAAAAAAA2")}}]}}]}
    assert [i["id"] for i in continuation_page(browse_more, NOW)["items"]] == ["AAAAAAAAAA2"]


def tab(title, url, params, selected=False, content=None):
    renderer = {"title": title, "selected": selected, "endpoint": {"browseEndpoint": {"params": params},
                "commandMetadata": {"webCommandMetadata": {"url": url}}}}
    if content:
        renderer["content"] = content
    return {"tabRenderer": renderer}


def test_channel_page_header_tabs_chips_and_items():
    response = {
        "metadata": {"channelMetadataRenderer": {"title": "Chuck", "externalId": "UCchuck", "description": "Hi",
                                                 "avatar": {"thumbnails": [{"url": "https://yt3/x=s900-c", "width": 900}]}}},
        "header": {"pageHeaderRenderer": {"content": {"pageHeaderViewModel": {
            "banner": {"imageBannerViewModel": {"image": {"sources": [{"url": "https://yt3/banner", "width": 1060}]}}},
            "metadata": {"contentMetadataViewModel": {"metadataRows": [
                {"metadataParts": [{"text": {"content": "@Chuck"}}]},
                {"metadataParts": [{"text": {"content": "5.49M subscribers"}}, {"text": {"content": "653 videos"}}]}]}}}}}},
        "contents": {"twoColumnBrowseResultsRenderer": {"tabs": [
            tab("Home", "/@Chuck/featured", "HOME"),
            tab("Videos", "/@Chuck/videos", "VIDEOS", True, {"richGridRenderer": {
                "header": {"chipBarViewModel": {"chips": [
                    {"chipViewModel": {"text": "Latest", "selected": True, "tapCommand": {"x": {"continuationCommand": {"token": "LATEST"}}}}},
                    {"chipViewModel": {"text": "Popular", "tapCommand": {"x": {"continuationCommand": {"token": "POPULAR"}}}}}]}},
                "contents": [{"richItemRenderer": {"content": {"videoRenderer": {"videoId": "AAAAAAAAAA1", "title": {"runs": [{"text": "V"}]}}}}}]}}),
            tab("Store", "/@Chuck/store", "STORE"),
            tab("Playlists", "/@Chuck/playlists", "PLAYLISTS"),
        ]}},
    }
    page = channel_page(response, "UCchuck", NOW)
    info = page["info"]
    assert info["name"] == "Chuck" and info["handle"] == "@Chuck" and info["subscribers_text"] == "5.49M subscribers"
    assert info["videos_text"] == "653 videos" and info["avatar"] == "https://yt3/x=s176-c" and info["banner"] == "https://yt3/banner"
    assert [t["kind"] for t in page["tabs"]] == ["featured", "videos", "playlists"]  # Store is left out
    assert [c["title"] for c in page["chips"]] == ["Latest", "Popular"] and page["chips"][1]["token"] == "POPULAR"
    item = page["items"][0]
    assert item["id"] == "AAAAAAAAAA1" and item["channel_name"] == "Chuck" and item["channel_id"] == "UCchuck"


def test_playlist_page_reads_owner_and_counts():
    response = {
        "metadata": {"playlistMetadataRenderer": {"title": "Podcast"}},
        "header": {"pageHeaderRenderer": {"pageTitle": "Podcast", "content": {"pageHeaderViewModel": {
            "metadata": {"contentMetadataViewModel": {"metadataRows": [{"metadataParts": [
                {"avatarStack": {"avatarStackViewModel": {"text": {"content": "Chuck", "commandRuns": [
                    {"onTap": {"innertubeCommand": {"browseEndpoint": {"browseId": "UCchuck"}}}}]}}}},
                {"text": {"content": "4 episodes"}}, {"text": {"content": "1,234 views"}}]}]}},
            "description": {"descriptionPreviewViewModel": {"description": {"content": "Talks"}}}}}}},
        "contents": {"x": [{"playlistVideoRenderer": {"videoId": "AAAAAAAAAA1", "title": {"runs": [{"text": "Ep 1"}]}}}]},
    }
    page = playlist_page(response, "PLx", NOW)
    assert page["info"]["channel_name"] == "Chuck" and page["info"]["channel_id"] == "UCchuck"
    assert page["info"]["videos_text"] == "4 episodes" and page["info"]["views_text"] == "1,234 views"
    assert page["info"]["description"] == "Talks" and [v["id"] for v in page["items"]] == ["AAAAAAAAAA1"]


def test_home_interleaves_related_and_searches_caps_channels_and_skips_watched():
    service = BrowseService(clock=lambda: NOW)

    async def related(seed):
        return {"related": [{"type": "video", "id": f"{seed}-{n}", "channel_id": "UCbusy", "is_short": False} for n in range(6)]}

    async def search(query, **_):
        return {"items": [{"type": "video", "id": f"s-{n}", "channel_id": f"UC{n}", "is_short": n == 1} for n in range(3)]}

    service.search = search
    items = asyncio.run(service.home(["w1"], ["lofi"], related, exclude={"s-0"}))
    ids = [item["id"] for item in items]
    assert ids == ["w1-0", "w1-1", "w1-2", "s-2", "w1-3"]  # UCbusy capped at 4, the Short and the watched video left out
