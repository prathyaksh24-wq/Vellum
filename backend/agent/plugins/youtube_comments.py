"""YouTube comments and replies, read without an account.

Ported from Stream Tube's comments (`src/api/innertube.rs` `comments`, `parse_comments`;
https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop, MIT License,
Copyright (c) Avaneesh Inamdar).

The watch page's `next` response carries a continuation token in its
`comment-item-section`; calling `next` with it returns the first page of comment
threads, and the comments engagement panel holds the count and the Top / Newest
sort tokens. Each thread is a `commentViewModel` whose text, author and counts live
in `frameworkUpdates` entity payloads keyed by `commentKey`. A thread's replies come
from its own continuation token, paged the same way.
"""

from __future__ import annotations

from typing import Any

from agent.plugins import youtube_innertube as innertube


def comments_entry(response: dict[str, Any]) -> dict[str, Any]:
    """From a watch page's `next` response: the comments token, count and sort tokens."""
    token = ""
    for section in innertube.find_all(response.get("contents"), "itemSectionRenderer"):
        if isinstance(section, dict) and section.get("sectionIdentifier") == "comment-item-section":
            token = innertube.continuation_token(innertube.pointer(section, "contents", 0, "continuationItemRenderer"))
    count_text, sort = "", {}
    for panel in response.get("engagementPanels") or []:
        renderer = (panel or {}).get("engagementPanelSectionListRenderer") or {}
        if "comments" not in str(renderer.get("panelIdentifier") or renderer.get("targetId") or ""):
            continue
        header = innertube.pointer(renderer, "header", "engagementPanelTitleHeaderRenderer") or {}
        count_text = innertube.text(header.get("contextualInfo"))
        items = innertube.pointer(innertube.find(renderer, "sortFilterSubMenuRenderer"), "subMenuItems") or []
        for key, item in zip(("top", "newest"), items):
            sort_token = innertube.pointer(item, "serviceEndpoint", "continuationCommand", "token")
            if sort_token:
                sort[key] = str(sort_token)
    return {"comments_token": token, "comments_count_text": count_text, "comments_sort": sort}


def _payloads(response: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    comments: dict[str, Any] = {}
    states: dict[str, Any] = {}
    for mutation in innertube.pointer(response, "frameworkUpdates", "entityBatchUpdate", "mutations") or []:
        key = str((mutation or {}).get("entityKey") or "")
        payload = (mutation or {}).get("payload") or {}
        if "commentEntityPayload" in payload:
            comments[key] = payload["commentEntityPayload"]
        elif "engagementToolbarStateEntityPayload" in payload:
            states[key] = payload["engagementToolbarStateEntityPayload"]
    return comments, states


def _items(response: dict[str, Any]) -> list[Any]:
    items: list[Any] = []
    for key in ("onResponseReceivedEndpoints", "onResponseReceivedActions"):
        for entry in response.get(key) or []:
            for kind in ("reloadContinuationItemsCommand", "appendContinuationItemsAction"):
                items.extend(innertube.pointer(entry, kind, "continuationItems") or [])
    return items


def parse_comments(response: dict[str, Any]) -> dict[str, Any]:
    """A page of comment threads (or of replies): the comments and the next page's token."""
    payloads, states = _payloads(response)
    page: dict[str, Any] = {"comments": [], "continuation": ""}
    for item in _items(response):
        if not isinstance(item, dict):
            continue
        thread = item.get("commentThreadRenderer")
        view = (thread or {}).get("commentViewModel") or item.get("commentViewModel")
        if isinstance(view, dict) and "commentViewModel" in view:
            view = view["commentViewModel"]
        if isinstance(view, dict):
            payload = payloads.get(str(view.get("commentKey") or ""))
            if payload:
                page["comments"].append(_comment(payload, view, thread, states))
        if "continuationItemRenderer" in item:
            page["continuation"] = innertube.continuation_token(item["continuationItemRenderer"])
    return page


def _comment(payload: dict[str, Any], view: dict[str, Any], thread: dict[str, Any] | None,
             states: dict[str, Any]) -> dict[str, Any]:
    props = payload.get("properties") or {}
    author = payload.get("author") or {}
    toolbar = payload.get("toolbar") or {}
    state = states.get(str(view.get("toolbarStateKey") or "")) or {}
    heart = str(state.get("heartState") or "")
    replies = innertube.pointer(thread or {}, "replies", "commentRepliesRenderer", "contents") or []
    replies_token = next((innertube.continuation_token(c["continuationItemRenderer"]) for c in replies
                          if isinstance(c, dict) and "continuationItemRenderer" in c), "")
    return {
        "id": str(props.get("commentId") or view.get("commentId") or ""),
        "text": str(innertube.pointer(props, "content", "content") or ""),
        "published_text": str(props.get("publishedTime") or ""),
        "author": str(author.get("displayName") or ""),
        "author_id": str(author.get("channelId") or ""),
        "author_avatar": str(author.get("avatarThumbnailUrl") or ""),
        "is_creator": bool(author.get("isCreator")),
        "verified": bool(author.get("isVerified")),
        "likes_text": str(toolbar.get("likeCountNotliked") or "").strip(),
        "reply_count": str(toolbar.get("replyCount") or "").strip(),
        "replies_token": replies_token,
        "pinned": bool(view.get("pinnedText")),
        "pinned_text": str(view.get("pinnedText") or ""),
        "hearted": "HEARTED" in heart and "UNHEARTED" not in heart,
        "hearted_by": str(toolbar.get("heartActiveTooltip") or "") if "HEARTED" in heart and "UNHEARTED" not in heart else "",
    }
