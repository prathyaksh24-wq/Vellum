from __future__ import annotations

import re
import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

from agent.config import get_settings
from agent.tools.registry import CapabilityAccess, CapabilityRecord, ToolRegistry
from agent.tools.serpapi import SerpApiClient
from agent.tools.web import extract_web_sources, web_search
from agent.contracts.youtube_tracking import CreatorTrackingRead
from agent.contracts.youtube_requests import YoutubeNotificationRead
from agent.contracts.automation_notifications import AutomationNotifications


logger = logging.getLogger(__name__)

SearchVideosBackend = Callable[[str, int], list[dict[str, Any]]]
SerpApiSearchBackend = Callable[[str, int], list[dict[str, Any]]]
SerpApiTranscriptBackend = Callable[[str], dict[str, Any] | None]
WebSearchBackend = Callable[[str, int], list[dict[str, Any]]]
TranscriptBackend = Callable[[dict[str, Any]], dict[str, Any] | None]
AccountBackend = Callable[[], dict[str, Any]]
SubscriptionsBackend = Callable[[], list[dict[str, Any]]]
LikedVideosBackend = Callable[[int], list[dict[str, Any]]]
TakeoutHistoryBackend = Callable[[str, int], dict[str, Any]]
PersonalContextBackend = Callable[[str, int], dict[str, Any]]


class YoutubeCapabilityService:
    def __init__(
        self,
        search_backend: SearchVideosBackend | None = None,
        serpapi_search_backend: SerpApiSearchBackend | None = None,
        serpapi_transcript_backend: SerpApiTranscriptBackend | None = None,
        web_search_backend: WebSearchBackend | None = None,
        transcript_backend: TranscriptBackend | None = None,
        account_backend: AccountBackend | None = None,
        subscriptions_backend: SubscriptionsBackend | None = None,
        liked_videos_backend: LikedVideosBackend | None = None,
        takeout_history_backend: TakeoutHistoryBackend | None = None,
        takeout_library_backend: Callable[[str, int], dict[str, Any]] | None = None,
        personal_context_backend: PersonalContextBackend | None = None,
        browser_history_backend: Callable[[], dict[str, Any]] | None = None,
    ) -> None:
        # YouTube itself answers first; the search providers are only a fallback.
        self._youtube_search = serpapi_search_backend is None and web_search_backend is None and search_backend is None
        self._youtube_transcript = serpapi_transcript_backend is None
        self.serpapi_search_backend = serpapi_search_backend or self._default_serpapi_search_videos
        self.serpapi_transcript_backend = serpapi_transcript_backend or self._default_serpapi_fetch_transcript
        self.web_search_backend = web_search_backend or self._default_web_search_videos
        self.search_backend = search_backend or self._default_search_videos
        self.transcript_backend = transcript_backend or self._default_fetch_transcript
        self.account_backend = account_backend or self._default_account
        self.subscriptions_backend = subscriptions_backend or self._default_subscriptions
        self.liked_videos_backend = liked_videos_backend or self._default_liked_videos
        self.takeout_history_backend = takeout_history_backend or self._default_takeout_history
        self._custom_history_backend = takeout_history_backend is not None
        self.takeout_library_backend = takeout_library_backend or self._default_takeout_library
        self.personal_context_backend = personal_context_backend or self._default_personal_context
        self.browser_history_backend = browser_history_backend

    def build_registry(self) -> ToolRegistry:
        from agent.contracts.youtube_history import BrowserHistoryReadRequest
        registry = ToolRegistry()
        allowed_agents = frozenset({"YoutubeAgent", "VellumAgent", "ResearchAgent", "MemoryAgent"})
        registry.register(CapabilityRecord(name="youtube.watch_history", namespace="youtube",
            access=CapabilityAccess.READ, allowed_agents=frozenset({"YoutubeAgent"}),
            stream_label="Read current browser watch history", adapter=self.watch_history,
            input_schema=BrowserHistoryReadRequest.model_json_schema()))
        registry.register(
            CapabilityRecord(
                name="youtube.account",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=allowed_agents,
                stream_label="Read YouTube account",
                adapter=self.account,
            )
        )
        registry.register(
            CapabilityRecord(
                name="youtube.search_videos",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=allowed_agents,
                stream_label="Searched YouTube",
                adapter=self.search_videos,
            )
        )
        registry.register(
            CapabilityRecord(
                name="youtube.fetch_transcript",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=allowed_agents,
                stream_label="Fetched YouTube transcript",
                adapter=self.fetch_transcript,
            )
        )
        registry.register(
            CapabilityRecord(
                name="youtube.subscriptions",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=allowed_agents,
                stream_label="Read YouTube subscriptions",
                adapter=self.subscriptions,
            )
        )
        registry.register(
            CapabilityRecord(
                name="youtube.liked_videos",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=allowed_agents,
                stream_label="Read liked YouTube videos",
                adapter=self.liked_videos,
            )
        )
        registry.register(
            CapabilityRecord(
                name="youtube.takeout_history",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=allowed_agents,
                stream_label="Read local YouTube history",
                adapter=self.takeout_history,
            )
        )
        registry.register(
            CapabilityRecord(
                name="youtube.subscription_feed",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=frozenset({"YoutubeAgent"}),
                stream_label="Check YouTube subscription feed",
                adapter=self.subscription_feed,
                input_schema=CreatorTrackingRead.model_json_schema(),
            )
        )
        registry.register(CapabilityRecord(
            name="youtube.notifications", namespace="youtube",
            access=CapabilityAccess.READ, allowed_agents=frozenset({"YoutubeAgent"}),
            stream_label="Read saved YouTube upload notifications", adapter=self.notifications,
            input_schema=YoutubeNotificationRead.model_json_schema()))
        registry.register(
            CapabilityRecord(
                name="youtube.personal_context",
                namespace="youtube",
                access=CapabilityAccess.READ,
                allowed_agents=frozenset({"YoutubeAgent"}),
                stream_label="Read local YouTube interests",
                adapter=self.personal_context,
            )
        )
        registry.register(CapabilityRecord(name="youtube.takeout_library", namespace="youtube", access=CapabilityAccess.READ,
            allowed_agents=frozenset({"YoutubeAgent"}), stream_label="Read local YouTube library", adapter=self.takeout_library))
        return registry

    def account(self, _payload: dict[str, Any]) -> dict[str, Any]:
        return {"action": "youtube.account", "account": dict(self.account_backend())}

    def subscriptions(self, _payload: dict[str, Any]) -> dict[str, Any]:
        account = dict(self.account_backend())
        if not account.get("connected"):
            archive = self.takeout_library_backend("subscriptions", 100)
            if archive.get("available"):
                return {"action": "youtube.subscriptions", "connected": False, **archive}
            return {
                "action": "youtube.subscriptions",
                "connected": False,
                "account": account,
                "items": [],
            }
        items = [self._normalize_subscription(item) for item in self.subscriptions_backend()]
        items = [item for item in items if item["channel_id"]]
        return {
            "action": "youtube.subscriptions",
            "connected": True,
            "account": account,
            "items": items,
            "total": len(items),
        }

    def liked_videos(self, payload: dict[str, Any]) -> dict[str, Any]:
        account = dict(self.account_backend())
        if not account.get("connected"):
            return {"action": "youtube.liked_videos", "connected": False, "account": account, "items": []}
        max_results = min(_positive_int(payload.get("max_results"), default=20), 50)
        items = [self._normalize_video(item) for item in self.liked_videos_backend(max_results)]
        return {
            "action": "youtube.liked_videos",
            "connected": True,
            "account": account,
            "items": [item for item in items if item["video_id"]],
        }

    def watch_history(self, payload: dict[str, Any]) -> dict[str, Any]:
        from agent.contracts.youtube_history import BrowserHistoryReadRequest
        from datetime import UTC, datetime
        from agent.plugins.youtube_browser_history import YouTubeBrowserHistory, YouTubeBrowserHistoryService, history_day
        from agent.plugins.youtube_takeout import filter_channel_history
        payload = BrowserHistoryReadRequest.model_validate(payload).model_dump()
        reader = None if self.browser_history_backend else YouTubeBrowserHistoryService()
        try:
            result = dict(self.browser_history_backend() if self.browser_history_backend else reader.refresh(day_label=payload['day_label']))
        except Exception as exc:
            saved = self._saved_history(reader, payload, exc) if reader is not None else None
            if saved is None:
                raise
            return saved
        limit = min(_positive_int(payload.get('limit'), default=20), 100)
        items = list(result.get('items') or [])
        channel = str(payload.get('channel') or '').strip()[:200]
        if channel:
            items = filter_channel_history(items, channel)
        day = str(payload.get('day_label') or '')
        requested_day = ''
        saved_count = 0
        captured = datetime.fromisoformat(result['refreshed_at'].replace('Z', '+00:00')) if result.get('refreshed_at') else datetime.now(UTC)
        timezone = result.get('timezone') or 'UTC'
        items = [{**item, 'history_day':item.get('history_day') or history_day(str(item.get('day_label') or ''),
            now=captured, timezone=timezone)} for item in items]
        if day:
            captured = datetime.fromisoformat(result['refreshed_at'].replace('Z', '+00:00')) if result.get('refreshed_at') else datetime.now(UTC)
            timezone = result.get('timezone') or 'UTC'
            requested_day = history_day(day, now=captured, timezone=timezone)
            dates = [item.get('history_day') or history_day(str(item.get('day_label') or ''), now=captured, timezone=timezone)
                for item in result.get('items') or []]
            items = [item for item in items if (item.get('history_day') or history_day(str(item.get('day_label') or ''),
                now=captured, timezone=timezone)) == requested_day]
            result['earliest_loaded_day'] = result.get('earliest_loaded_day') or min((value for value in dates if value), default='')
            result['requested_day'] = requested_day
            if reader is not None:
                # A fresh read establishes the currently signed-in account first.
                # Never use another account or a failed refresh as evidence.
                saved = YouTubeBrowserHistory(store=reader.store).history(day=requested_day,
                    account_id=result['account_id'], channel=channel, limit=100)
                saved_count = saved['total']
                merged = {item['video_id']:item for item in saved['items']}
                merged.update({item['video_id']:item for item in items})
                items = list(merged.values())
                result['coverage'] = 'fresh_and_accumulated_day'
                result['saved_matches'] = saved_count
        elif payload['include_accumulated'] and reader is not None:
            saved = YouTubeBrowserHistory(store=reader.store).history(account_id=result['account_id'], channel=channel, limit=500)
            # Saved observations are keyed by account, video and resolved day.
            # Fresh identity verification above must succeed before these are read.
            saved_count = saved['total']
            merged = {(item['video_id'], item.get('history_day') or ''):item for item in items}
            for item in saved['items']:
                merged.setdefault((item['video_id'], item.get('history_day') or ''),
                    {**item, 'day_label':item.get('history_day') or item.get('day_label') or ''})
            items = sorted(merged.values(), key=lambda item:item.get('history_day') or '', reverse=True)
            result['coverage'] = 'fresh_and_accumulated'
            result['saved_matches'] = saved_count
        items = [{**item, 'channel':item.get('channel_title') or ''} for item in items]
        return {**result, 'action':'youtube.watch_history', 'snapshot_total':result.get('total', len(items)),
            'total':max(len(items), saved_count), 'items':items[:limit]}

    @staticmethod
    def _saved_history(reader, payload: dict[str, Any], error: Exception) -> dict[str, Any] | None:
        """The history already saved for the linked account, when the browser cannot be read right now."""
        from datetime import UTC, datetime
        from agent.plugins.youtube_browser_history import MESSAGES, HistoryReadError, YouTubeBrowserHistory, history_day
        # A different account in the browser must never be answered with another account's history.
        if str(error) in (MESSAGES['account_changed'], MESSAGES['account_unavailable']):
            return None
        history = YouTubeBrowserHistory(store=reader.store)
        status = history.status()
        timezone = status['config']['timezone']
        day = history_day(payload['day_label'], now=datetime.now(UTC), timezone=timezone) if payload['day_label'] else ''
        saved = history.history(limit=500, channel=str(payload.get('channel') or '').strip()[:200], day=day)
        if not saved['available'] or not status['records']:
            return None
        items = [{**item, 'channel': item.get('channel_title') or '', 'day_label': item.get('history_day') or item.get('day_label') or ''}
                 for item in saved['items']]
        limit = min(_positive_int(payload.get('limit'), default=20), 100)
        return {'action': 'youtube.watch_history', 'available': True, 'provider': 'browser', 'local_only': True, 'saved_only': True,
            'saved_at': status['last_success_at'], 'timezone': timezone, 'requested_day': day,
            'refresh_problem': str(error) if isinstance(error, HistoryReadError) else 'The browser could not be read.',
            'coverage': 'accumulated_recent_pages', 'snapshot_total': saved['total'], 'saved_matches': saved['total'],
            'total': saved['total'], 'items': items[:limit]}

    def takeout_history(self, payload: dict[str, Any]) -> dict[str, Any]:
        kind = "search" if str(payload.get("kind") or "").casefold() == "search" else "watch"
        limit = min(_positive_int(payload.get("limit"), default=20), 100)
        channel = str(payload.get("channel") or "").strip()[:200]
        if channel and not self._custom_history_backend:
            result = dict(self._default_takeout_history(kind, limit, channel=channel))
        else:
            result = dict(self.takeout_history_backend(kind, limit))
            if channel:
                from agent.plugins.youtube_takeout import filter_channel_history
                items = filter_channel_history(list(result.get("items") or []), channel)
                result.update(items=items[:limit], total=len(items))
        return {"action": "youtube.takeout_history", **result}

    def takeout_library(self, payload: dict[str, Any]) -> dict[str, Any]:
        return {"action": "youtube.takeout_library", **self.takeout_library_backend(str(payload.get("kind") or "music"),
            min(_positive_int(payload.get("limit"), default=10), 100))}

    def _default_takeout_library(self, kind: str, limit: int) -> dict[str, Any]:
        from agent.knowledge.runtime import get_knowledge_core
        from agent.plugins.youtube_runtime import youtube_status
        from agent.plugins.youtube_takeout import YouTubeTakeoutImporter
        status = youtube_status()
        account = str(status.get("channel_id") or status.get("account_label") or "primary")
        return YouTubeTakeoutImporter(store=get_knowledge_core().store, account_id=account).library(kind=kind, limit=limit)

    def personal_context(self, payload: dict[str, Any]) -> dict[str, Any]:
        query = str(payload.get("query") or "").strip()
        limit = min(_positive_int(payload.get("limit"), default=20), 100)
        result = dict(self.personal_context_backend(query, limit))
        return {"action": "youtube.personal_context", **result}

    def subscription_feed(self, _payload: dict[str, Any]) -> dict[str, Any]:
        from agent.plugins.youtube_creator_tracking import YouTubeCreatorTracking
        request = CreatorTrackingRead.model_validate(_payload)
        tracking=YouTubeCreatorTracking()
        result = tracking.saved_uploads(creator=request.creator,day_label=request.day_label,limit=request.limit) \
            if request.creator or request.day_label else tracking.snapshot(limit=request.limit)
        return {"action": "youtube.subscription_feed", "available": result["configured"], **result}

    def notifications(self, payload: dict[str, Any]) -> dict[str, Any]:
        from agent.automations.api import get_store
        request = YoutubeNotificationRead.model_validate(payload)
        snapshot = get_store().notification_snapshot(limit=request.limit, view=request.view,
            builtin_key="youtube_creator_tracking")
        return {"action": "youtube.notifications", **AutomationNotifications(**snapshot).model_dump()}

    def search_videos(self, payload: dict[str, Any]) -> dict[str, Any]:
        query = str(payload.get("query") or "").strip()
        max_results = _positive_int(payload.get("max_results"), default=5)
        if not query:
            return {"action": "youtube.search_videos", "items": []}
        items = [
            item
            for item in (
                self._normalize_video(raw_item)
                for raw_item in self._find_videos(query, max_results, str(payload.get("creator") or "").strip()[:200])
            )
            if _is_youtube_video_url(item.get("url", ""))
        ]
        # YouTube's own order already matches the query.
        ranked_items = items if items and all(item.get("provider") == "youtube" for item in items) else _rank_youtube_videos(query, items)
        providers = sorted({str(item.get("provider") or "") for item in ranked_items if item.get("provider")})
        return {"action": "youtube.search_videos", "items": ranked_items[:max_results], "providers": providers}

    def _find_videos(self, query: str, max_results: int, creator: str) -> list[dict[str, Any]]:
        if creator and self._youtube_search:
            from agent.plugins.youtube_public import channel_uploads
            try:
                uploads = channel_uploads(creator, max_results)
                if uploads:
                    return uploads
            except Exception as exc:
                logger.warning("YouTube channel lookup failed: %s", exc)
        return self.search_backend(query, max_results)

    def fetch_transcript(self, payload: dict[str, Any]) -> dict[str, Any]:
        result = self.transcript_backend(payload)
        if not result:
            return {
                "action": "youtube.fetch_transcript",
                "video_id": str(payload.get("video_id") or ""),
                "transcript": "",
                "path": "",
            }
        return {
            "action": "youtube.fetch_transcript",
            "video_id": str(result.get("video_id") or payload.get("video_id") or ""),
            "transcript": str(result.get("transcript") or ""),
            "path": str(result.get("path") or ""),
            **{key: result[key] for key in ("title", "channel", "description", "length_seconds") if result.get(key)},
        }

    def _normalize_video(self, item: dict[str, Any]) -> dict[str, str]:
        url = _string(item.get("url") or item.get("watchUrl") or item.get("link"))
        video_id = _string(
            item.get("video_id")
            or item.get("videoId")
            or item.get("id")
            or _video_id_from_url(url)
        )
        record = {
            "video_id": video_id,
            "title": _string(item.get("title") or item.get("name")),
            "url": url or (f"https://www.youtube.com/watch?v={video_id}" if video_id else ""),
            "channel": _string(item.get("channel") or item.get("channelName") or item.get("author")),
            "published_at": _string(item.get("published_at") or item.get("publishedAt") or item.get("date")),
            "description": _string(item.get("description") or item.get("snippet") or item.get("body")),
            "transcript": _string(item.get("transcript") or item.get("transcriptText")),
        }
        provider = _string(item.get("provider"))
        channel_id = _string(item.get("channel_id") or item.get("channelId") or item.get("videoOwnerChannelId"))
        if channel_id:
            record["channel_id"] = channel_id
        if not record["channel"]:
            record["channel"] = _string(item.get("channel_title") or item.get("videoOwnerChannelTitle"))
        if provider:
            record["provider"] = provider
        for key in ("duration", "views"):
            if item.get(key) and provider == "youtube":
                record[key] = _string(item[key])
        return record

    def _normalize_subscription(self, item: dict[str, Any]) -> dict[str, str]:
        channel_id = _string(item.get("channel_id") or item.get("channelId"))
        return {
            "channel_id": channel_id,
            "title": _string(item.get("title") or item.get("channel_title") or channel_id),
            "channel_url": _string(item.get("channel_url"))
            or (f"https://www.youtube.com/channel/{channel_id}" if channel_id else ""),
        }

    def _default_account(self) -> dict[str, Any]:
        from agent.plugins.youtube_runtime import youtube_status

        account = youtube_status()
        history = self._default_takeout_history("watch", 1)
        account["takeout_available"] = bool(history.get("available"))
        account["takeout_watch_count"] = int(history.get("total") or 0)
        return account

    def _default_subscriptions(self) -> list[dict[str, Any]]:
        from agent.plugins.youtube_runtime import youtube_client

        return youtube_client().list_subscriptions()

    def _default_liked_videos(self, max_results: int) -> list[dict[str, Any]]:
        from agent.plugins.youtube_runtime import youtube_client

        return youtube_client().list_liked_videos(max_results=max_results)

    def _default_takeout_history(self, kind: str, limit: int, channel: str = "") -> dict[str, Any]:
        from agent.knowledge.runtime import get_knowledge_core
        from agent.plugins.youtube_runtime import youtube_status
        from agent.plugins.youtube_takeout import YouTubeTakeoutImporter

        status = youtube_status()
        account_id = str(status.get("channel_id") or status.get("account_label") or "primary")
        store = get_knowledge_core().store
        archive = YouTubeTakeoutImporter(store=store, account_id=account_id).history(
            kind=kind,
            limit=limit,
            channel=channel,
        )
        if kind != "watch":
            return archive
        from agent.plugins.youtube_browser_history import YouTubeBrowserHistory
        browser = YouTubeBrowserHistory(store=store).history(limit=limit, channel=channel)
        if archive["available"] or not browser["available"]:
            return archive
        return {**archive, "available": True, "items": browser["items"], "total": browser["total"],
            "local_only": True, "browser_history": {key: value for key, value in browser.items() if key != "items"}}

    def _default_personal_context(self, query: str, limit: int) -> dict[str, Any]:
        from agent.knowledge.runtime import get_knowledge_core
        from agent.plugins.youtube_intelligence import YouTubeIntelligenceService

        store = get_knowledge_core().store
        result = YouTubeIntelligenceService(store).snapshot(limit=limit, query=query)
        from agent.plugins.youtube_browser_history import YouTubeBrowserHistory
        result["browser_history"] = YouTubeBrowserHistory(store=store).history(limit=5)
        return result

    def _default_search_videos(self, query: str, max_results: int) -> list[dict[str, Any]]:
        if self._youtube_search:
            from agent.plugins.youtube_public import search
            try:
                found = search(query, max_results)
                if found:
                    return found
            except Exception as exc:
                logger.warning("YouTube search failed; falling back to the search providers: %s", exc)
        try:
            serpapi_items = self.serpapi_search_backend(query, max_results)
        except Exception as exc:
            logger.warning("YouTube SerpAPI search failed; falling back to web search: %s", exc)
            serpapi_items = []
        if serpapi_items:
            return [{**item, "provider": str(item.get("provider") or "serpapi")} for item in serpapi_items[:max_results]]
        return [{**item, "provider": str(item.get("provider") or "web_search")} for item in self.web_search_backend(query, max_results)[:max_results]]

    def _default_serpapi_search_videos(self, query: str, max_results: int) -> list[dict[str, Any]]:
        settings = get_settings()
        from agent.plugins.search_connections import available
        if not available('serpapi'):
            return []
        return SerpApiClient(log_path=settings.serpapi_log_path).youtube_search(
            query,
            max_results=max_results * 3,
        )

    def _default_web_search_videos(self, query: str, max_results: int) -> list[dict[str, Any]]:
        output = web_search.invoke({"query": f"site:youtube.com/watch {query}"})
        sources = extract_web_sources(str(output))
        candidates = [
            {
                "title": source.get("title", ""),
                "url": source.get("url", ""),
                "description": source.get("snippet", ""),
            }
            for source in sources
            if _is_youtube_video_url(str(source.get("url", "")))
        ]
        return candidates[: max_results * 3]

    def _default_fetch_transcript(self, payload: dict[str, Any]) -> dict[str, Any] | None:
        video_id = str(payload.get("video_id") or payload.get("url") or "").strip()
        own = None
        if self._youtube_transcript:
            from agent.plugins.youtube_player import parse_video_id
            from agent.plugins.youtube_public import transcript
            video_id = parse_video_id(video_id) or ""
            try:
                own = transcript(video_id) if video_id else None
            except Exception as exc:
                logger.warning("YouTube transcript failed: %s", exc)
            if own and own["transcript"]:
                return own
        if video_id:
            try:
                result = self.serpapi_transcript_backend(video_id)
            except Exception as exc:
                logger.warning("YouTube SerpAPI transcript failed: %s", exc)
                result = None
            if result and result.get("transcript"):
                return {**(own or {}), **result}
        return own

    def _default_serpapi_fetch_transcript(self, video_id: str) -> dict[str, Any] | None:
        settings = get_settings()
        from agent.plugins.search_connections import available
        if not available('serpapi'):
            return None
        return SerpApiClient(log_path=settings.serpapi_log_path).youtube_transcript(
            video_id
        )


def _positive_int(value: Any, *, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return max(1, parsed)


def _rank_youtube_videos(query: str, items: list[dict[str, str]]) -> list[dict[str, str]]:
    candidates = [item for item in items if item.get("url") and not _is_low_quality_youtube_result(item)]
    return sorted(
        candidates,
        key=lambda item: _youtube_video_score(query, item),
        reverse=True,
    )


def _youtube_video_score(query: str, item: dict[str, str]) -> int:
    title = item.get("title", "")
    channel = item.get("channel", "")
    description = item.get("description", "")
    published_at = item.get("published_at", "")
    haystack = f"{title} {description}".lower()
    query_tokens = {
        token
        for token in re.findall(r"[a-z0-9]+", query.lower())
        if len(token) > 2 and token not in {"the", "and", "for", "vs", "v"}
    }
    matched_tokens = sum(1 for token in query_tokens if token in haystack)

    score = matched_tokens * 10
    if _is_official_youtube_channel(channel):
        score += 100
    if "official" in haystack:
        score += 20
    if "highlight" in haystack:
        score += 10
    score += _published_at_score(published_at)
    if "youtube.com/watch" in item.get("url", "") or "youtu.be/" in item.get("url", ""):
        score += 5
    return score


def _is_low_quality_youtube_result(item: dict[str, str]) -> bool:
    text = f"{item.get('title', '')} {item.get('description', '')} {item.get('channel', '')}".lower()
    blocked_terms = (
        "dream league",
        "efootball",
        "fantasy score",
        "fifa 23",
        "fifa 24",
        "fifa 25",
        "fifa 26",
        "football gaming",
        "gameplay",
        "gaming",
        "pes ",
        "pes20",
        "pes21",
        "pes22",
        "pes23",
        "pes24",
        "simulation",
        "simulated",
    )
    return any(term in text for term in blocked_terms)


def _is_official_youtube_channel(channel: str) -> bool:
    normalized = re.sub(r"[^a-z0-9]+", " ", channel.lower()).strip()
    official_channels = {
        "fifa",
        "uefa",
        "nba",
        "formula 1",
        "f1",
        "premier league",
        "arsenal",
        "espn",
        "sky sports",
        "nbc sports",
        "fox soccer",
    }
    return normalized in official_channels


def _published_at_score(value: str) -> int:
    normalized = value.lower()
    if "hour" in normalized or "minute" in normalized or "today" in normalized:
        return 30
    if "day" in normalized or "yesterday" in normalized:
        return 25
    if "week" in normalized:
        return 15
    if "month" in normalized:
        return 5
    if "year" in normalized:
        return -10
    return 0


def _video_id_from_url(url: str) -> str:
    match = re.search(r"(?:v=|youtu\.be/)([A-Za-z0-9_-]{6,})", url)
    return match.group(1) if match else ""


def _is_youtube_video_url(url: str) -> bool:
    return "youtube.com/watch" in url or "youtu.be/" in url or "youtube.com/shorts/" in url


def _string(value: Any) -> str:
    if value is None:
        return ""
    return str(value)
