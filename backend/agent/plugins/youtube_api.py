"""HTTP contract for the read-only YouTube connector."""

from __future__ import annotations

import asyncio
import random
import secrets
from typing import Any, Literal

import httpx
from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse, StreamingResponse
from pydantic import BaseModel, Field
from agent.contracts.youtube_history import YouTubeHistoryStatus
from agent.contracts.youtube_tracking import CreatorTrackingSnapshot
from agent.contracts.youtube_push import YouTubePushStatus

from agent.config import get_settings
from agent.knowledge.runtime import get_knowledge_core
from agent.plugins.youtube_channel_identity import YouTubeChannelIdentityService
from agent.plugins.youtube_contract import YOUTUBE_REDIRECT_URI
from agent.plugins.youtube_intelligence import YouTubeIntelligenceService
from agent.plugins.youtube_runtime import (
    YouTubeAPIError,
    YouTubeAuthError,
    YouTubeKnowledgeSync,
    youtube_authorization_url,
    youtube_client,
    youtube_pkce_pair,
    youtube_status,
    youtube_store,
)


router = APIRouter(prefix="/plugins/youtube", tags=["youtube"])


@router.get('/creators/push', response_model=YouTubePushStatus)
async def get_youtube_push_status(response: Response) -> YouTubePushStatus:
    from agent.plugins.youtube_push import YouTubePushDelivery
    response.headers['Cache-Control'] = 'no-store'
    try:
        service = YouTubePushDelivery()
    except ValueError:
        return YouTubePushStatus(status='invalid_endpoint', warnings=['Configure a public HTTPS callback origin.'])
    return await asyncio.to_thread(service.status)


@router.get("/creators", response_model=CreatorTrackingSnapshot)
async def get_youtube_creators(response: Response, limit: int = Query(default=20, ge=1, le=100)) -> CreatorTrackingSnapshot:
    from agent.plugins.youtube_creator_tracking import YouTubeCreatorTracking
    response.headers["Cache-Control"] = "no-store"
    return CreatorTrackingSnapshot(**await asyncio.to_thread(YouTubeCreatorTracking().snapshot, limit=limit))


@router.get("/history/status", response_model=YouTubeHistoryStatus)
async def get_youtube_history_status(response: Response) -> YouTubeHistoryStatus:
    from agent.plugins.youtube_browser_history import YouTubeBrowserHistory
    response.headers["Cache-Control"] = "no-store"
    return YouTubeHistoryStatus(**await asyncio.to_thread(YouTubeBrowserHistory().status))


def _controls() -> Any:
    # Load plugin contributions only after this compatibility module is initialized.
    # Importing them first would make app_actions.runtime re-enter a partial module.
    from agent.plugins.youtube_controls import YouTubeControlService

    return YouTubeControlService(
        settings_provider=get_settings,
        status_provider=youtube_status,
        store_provider=youtube_store,
        client_provider=youtube_client,
        sync_factory=YouTubeKnowledgeSync,
        pkce_provider=youtube_pkce_pair,
        authorization_url_provider=youtube_authorization_url,
        state_factory=lambda: secrets.token_urlsafe(32),
        knowledge_core_provider=get_knowledge_core,
        intelligence_factory=YouTubeIntelligenceService,
    )


class YouTubeStatusResponse(BaseModel):
    authorization_required: bool = False
    authorization_expires_at: str = ''
    authorization_expiring: bool = False
    configured: bool
    connected: bool
    status: str
    account_label: str
    channel_id: str = ""
    channel_title: str = ""
    scopes: list[str] = Field(default_factory=list)


class YouTubeOAuthStartResponse(BaseModel):
    authorization_url: str
    redirect_uri: str
    scopes: list[str]
    open_url: str = ''


class YouTubeSyncRequest(BaseModel):
    idempotency_key: str = Field(default="", max_length=500)


@router.get("/status", response_model=YouTubeStatusResponse)
async def get_youtube_status() -> YouTubeStatusResponse:
    return YouTubeStatusResponse(**youtube_status())


@router.post("/oauth/start", response_model=YouTubeOAuthStartResponse)
async def start_youtube_oauth() -> YouTubeOAuthStartResponse:
    controls = _controls()
    from agent.plugins.contributions import PluginContributionActionError

    try:
        return YouTubeOAuthStartResponse(**await asyncio.to_thread(controls.start_connection))
    except PluginContributionActionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get('/oauth/open')
def youtube_oauth_open(flow_id: str = Query(min_length=20,max_length=100)):
    try:
        flow=youtube_store().pending_flow(flow_id)
        url=youtube_authorization_url(client_id=get_settings().youtube_oauth_client_id,
            redirect_uri=str(flow['redirect_uri']),state=flow_id,code_challenge=str(flow['code_challenge']))
    except (YouTubeAuthError,KeyError):
        raise HTTPException(410,detail='Start this YouTube connection again from Vellum.') from None
    return RedirectResponse(url,status_code=303,headers={'Cache-Control':'no-store','Referrer-Policy':'no-referrer'})


@router.get('/oauth/status')
def youtube_oauth_status(flow_id: str = Query(min_length=20,max_length=100)):
    return {'status':youtube_store().flow_status(flow_id)}


@router.get("/oauth/callback")
async def youtube_oauth_callback(
    code: str = "",
    state: str = "",
    error: str = "",
) -> HTMLResponse:
    if error:
        try:
            store=youtube_store()
            store.consume_flow(state)
            store.save_oauth_result(state,'failed')
        except YouTubeAuthError:
            pass
        return _callback_page(False, "YouTube authorization was not completed.", status_code=400)
    if not code:
        return _callback_page(False, "No authorization code was returned.", status_code=400)
    validated=False
    try:
        store = youtube_store()
        flow = store.consume_flow(state)
        validated=True
        # Still under way: the used-up flow must not look expired while Google's tokens are fetched.
        await asyncio.to_thread(store.save_oauth_result,state,'pending')
        client = youtube_client(store=store)
        exchange_arguments = dict(
            code=code,
            redirect_uri=str(flow["redirect_uri"]),
            code_verifier=str(flow["code_verifier"]),
        )
        if flow.get('music'):
            exchange_arguments['music'] = True
        await asyncio.to_thread(client.exchange_code,**exchange_arguments)
        profile = await asyncio.to_thread(client.get_my_channel)
        await asyncio.to_thread(store.save_profile, profile)
        await asyncio.to_thread(store.save_oauth_result,state,'complete')
    except (YouTubeAuthError, YouTubeAPIError):
        if validated:
            await asyncio.to_thread(store.save_oauth_result,state,'failed')
        return _callback_page(False, "YouTube connection failed. Start the connection again from Vellum.", status_code=400)
    from agent.plugins.youtube_creator_tracking import YouTubeCreatorTracking
    try:
        await asyncio.to_thread(YouTubeCreatorTracking().resume_after_authorization, str(profile.get('channel_id') or ''))
    except Exception:
        return _callback_page(True, "Returning to Vellum. Background upload checks are deferred for now.")
    return _callback_page(True, "Returning to Vellum. You can close this tab.")


@router.post("/sync")
async def sync_youtube(request: YouTubeSyncRequest) -> dict[str, Any]:
    controls = _controls()
    from agent.plugins.contributions import PluginContributionActionError

    try:
        return await asyncio.to_thread(controls.sync, idempotency_key=request.idempotency_key)
    except PluginContributionActionError as exc:
        status_code = 401 if exc.code == "YOUTUBE_REAUTH_REQUIRED" else 502 if exc.code == "YOUTUBE_SYNC_UNAVAILABLE" else 409
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc


@router.get("/intelligence")
async def get_youtube_intelligence(
    limit: int = Query(default=20, ge=1, le=100),
    query: str = Query(default="", max_length=500),
) -> dict[str, Any]:
    intelligence = YouTubeIntelligenceService(get_knowledge_core().store)
    return await asyncio.to_thread(intelligence.snapshot, limit=limit, query=query)


@router.get("/intelligence/status")
async def get_youtube_intelligence_status() -> dict[str, Any]:
    intelligence = YouTubeIntelligenceService(get_knowledge_core().store)
    return await asyncio.to_thread(intelligence.status)


@router.get("/intelligence/identities")
async def get_youtube_identity_profile(
    limit: int = Query(default=100, ge=1, le=100),
) -> dict[str, Any]:
    identities = YouTubeChannelIdentityService(get_knowledge_core().store)
    return await asyncio.to_thread(identities.profile, limit=limit)


@router.post("/intelligence/rebuild")
async def rebuild_youtube_intelligence(
    mode: Literal["backfill", "incremental"] | None = Query(default=None),
) -> dict[str, Any]:
    controls = _controls()
    from agent.plugins.contributions import PluginContributionActionError

    try:
        return await asyncio.to_thread(controls.rebuild_intelligence, mode=mode or "")
    except PluginContributionActionError as exc:
        raise HTTPException(
            status_code=500,
            detail="YouTube intelligence rebuild failed.",
        ) from exc


@router.delete("/connection")
async def disconnect_youtube() -> dict[str, Any]:
    controls = _controls()
    from agent.plugins.contributions import PluginContributionActionError

    try:
        return await asyncio.to_thread(controls.disconnect)
    except PluginContributionActionError as exc:
        raise HTTPException(status_code=502, detail="YouTube disconnection could not be completed.") from exc


@router.get("/player")
async def get_youtube_playback(response: Response, video: str = Query(min_length=1, max_length=2048),
                               attempt: int = Query(default=0, ge=0, le=9)) -> dict[str, Any]:
    """Resolves a video id or URL to an ad-free HLS stream served through the local relay.
    `attempt` is how many times playing it has failed: each one tries another way."""
    from agent.plugins.youtube_player import PlaybackError, parse_video_id, youtube_player

    video_id = parse_video_id(video)
    if not video_id:
        raise HTTPException(status_code=400, detail="Not a YouTube video link or id.")
    response.headers["Cache-Control"] = "no-store"
    player = youtube_player()
    try:
        info = await player.resolve(video_id, attempt)
    except PlaybackError as exc:
        raise HTTPException(status_code=404 if exc.unavailable else 502, detail=str(exc)) from exc
    return player.playback(info)


@router.get("/direct/{video_id}/{token}/{name}.m3u8")
async def get_youtube_direct_playlist(video_id: str, token: str, name: str) -> Response:
    """Playlists for a video whose own HLS is broken, built from its plain MP4 streams."""
    from agent.plugins.youtube_player import PlaybackError, youtube_player

    player = youtube_player()
    try:
        text = player.direct_master(video_id, token) if name == "master" else (
            await player.direct_playlist(video_id, token, int(name)) if name.isdigit() else None)
    except (httpx.HTTPError, PlaybackError) as exc:
        raise HTTPException(status_code=502, detail="YouTube media unreachable.") from exc
    if text is None:
        raise HTTPException(status_code=404, detail="Unknown media.")
    return Response(content=text, media_type="application/vnd.apple.mpegurl", headers={"Cache-Control": "no-store"})


@router.get("/media/{signature}/{payload}")
async def relay_youtube_media(signature: str, payload: str, request: Request) -> Response:
    """Relays a signed googlevideo playlist or segment to the player (googlevideo sends no CORS headers)."""
    from agent.plugins.youtube_player import youtube_player

    player = youtube_player()
    upstream = player.upstream(signature, payload)
    if not upstream:
        raise HTTPException(status_code=404, detail="Unknown media.")
    try:
        status, headers, body = await player.fetch(upstream, request.headers.get("range"))
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="YouTube media unreachable.") from exc
    if status >= 400:
        raise HTTPException(status_code=status if status in {403, 404, 410, 416} else 502, detail="YouTube refused the media request.")
    if isinstance(body, bytes):
        return Response(content=body, status_code=status, headers=headers)
    return StreamingResponse(body, status_code=status, headers=headers)


@router.get("/feed")
async def get_youtube_feed(response: Response, offset: int = Query(default=0, ge=0), limit: int = Query(default=60, ge=1, le=200),
                           channel_id: str = Query(default="", max_length=64)) -> dict[str, Any]:
    """Newest uploads from the subscribed channels; starts a background refresh when the cache is stale."""
    from agent.plugins.youtube_feed import subscription_feed

    response.headers["Cache-Control"] = "no-store"
    feed = subscription_feed()
    page = await asyncio.to_thread(feed.feed, offset=offset, limit=limit, channel_id=channel_id)
    if page["subscriptions"] and not channel_id and await asyncio.to_thread(feed.stale):
        feed.start_refresh()
        page["refresh"] = feed.state.public()
    return page


@router.post("/feed/refresh")
async def refresh_youtube_feed() -> dict[str, Any]:
    from agent.plugins.youtube_feed import subscription_feed

    feed = subscription_feed()
    started = feed.start_refresh()
    return {"started": started, "refresh": feed.state.public()}


@router.get("/subscriptions")
async def get_youtube_subscriptions(response: Response) -> dict[str, Any]:
    from agent.plugins.youtube_feed import subscription_feed

    response.headers["Cache-Control"] = "no-store"
    channels = await asyncio.to_thread(subscription_feed().subscription_list)
    return {"channels": channels, "total": len(channels)}


def _with_progress(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    from agent.plugins.youtube_feed import subscription_feed

    watched = subscription_feed().cache.progress([item["id"] for item in items])
    for item in items:
        seconds, duration = watched.get(item["id"], (0.0, 0.0))
        item["progress"] = round(min(1.0, seconds / duration), 3) if duration else 0
    return items


@router.get("/watch")
async def get_youtube_watch(response: Response, video: str = Query(min_length=1, max_length=2048)) -> dict[str, Any]:
    """Watch page data: counts, date, channel, description, chapters, related videos and where to resume."""
    from agent.plugins.youtube_feed import subscription_feed
    from agent.plugins.youtube_player import parse_video_id
    from agent.plugins.youtube_watch import watch_service

    video_id = parse_video_id(video)
    if not video_id:
        raise HTTPException(status_code=400, detail="Not a YouTube video link or id.")
    response.headers["Cache-Control"] = "no-store"
    try:
        details = dict(await watch_service().watch(video_id))
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="YouTube did not return the watch page.") from exc
    details["related"] = await asyncio.to_thread(_with_progress, [dict(item) for item in details["related"]])
    details["resume_at"] = await asyncio.to_thread(subscription_feed().resume_at, video_id)
    return details


@router.get("/related")
async def get_youtube_related(response: Response, token: str = Query(min_length=8, max_length=4096)) -> dict[str, Any]:
    from agent.plugins.youtube_watch import watch_service

    response.headers["Cache-Control"] = "no-store"
    try:
        page = await watch_service().related(token)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="YouTube did not return more videos.") from exc
    page["items"] = await asyncio.to_thread(_with_progress, page["items"])
    return page


@router.get("/comments")
async def get_youtube_comments(response: Response, token: str = Query(min_length=8, max_length=8192)) -> dict[str, Any]:
    """A page of comments (or of a comment's replies) from the watch page's or a thread's token."""
    from agent.plugins.youtube_watch import watch_service

    response.headers["Cache-Control"] = "no-store"
    try:
        return await watch_service().comments(token)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="YouTube did not return comments.") from exc


_prefetching: set[asyncio.Task] = set()


@router.post("/prefetch")
async def prefetch_youtube_video(video: str = Query(min_length=1, max_length=2048)) -> dict[str, Any]:
    """Warms a video's stream and watch page in the background (a hovered thumbnail, autoplay's
    next video), so opening it starts at once. Both are cached; failures are ignored."""
    from agent.plugins.youtube_player import parse_video_id, youtube_player
    from agent.plugins.youtube_watch import watch_service

    video_id = parse_video_id(video)
    if not video_id:
        raise HTTPException(status_code=400, detail="Not a YouTube video link or id.")

    async def warm() -> None:
        await asyncio.gather(youtube_player().resolve(video_id), watch_service().watch(video_id), return_exceptions=True)

    if len(_prefetching) < 8:
        task = asyncio.create_task(warm())
        _prefetching.add(task)
        task.add_done_callback(_prefetching.discard)
    return {"ok": True, "warming": len(_prefetching)}


_VIDEO_ID = r"^[A-Za-z0-9_-]{11}$"


@router.get("/sponsorblock")
async def get_youtube_segments(response: Response, video: str = Query(pattern=_VIDEO_ID),
                               categories: str = Query(default="sponsor", max_length=400)) -> dict[str, Any]:
    """SponsorBlock segments for a video, asked by hash prefix so SponsorBlock never learns the video."""
    from agent.plugins.youtube_extras import SB_CATEGORIES, extras_service

    response.headers["Cache-Control"] = "no-store"
    try:
        segments = await extras_service().segments(video, [c.strip() for c in categories.split(",") if c.strip()])
    except (httpx.HTTPError, ValueError):
        segments = []  # SponsorBlock being down only means no segments
    return {"segments": segments, "categories": [{"id": c, "label": l, "color": k} for c, l, k in SB_CATEGORIES]}


@router.get("/notifications")
async def get_youtube_notifications(response: Response, limit: int = Query(default=60, ge=1, le=200)) -> dict[str, Any]:
    """New-upload notifications for the player's bell: the same ones, with the same read state, as Vellum's Notifications."""
    from agent.automations.api import get_store
    from agent.plugins.youtube_feed import subscription_feed, upload_notifications

    response.headers["Cache-Control"] = "no-store"
    snapshot = await asyncio.to_thread(get_store().notification_snapshot, limit=limit, builtin_key="youtube_creator_tracking")
    items = await asyncio.to_thread(upload_notifications, snapshot["items"], subscription_feed().cache)
    return {"items": items}


@router.get("/channel-icons")
async def get_youtube_channel_icons(response: Response, ids: str = Query(min_length=11, max_length=400)) -> dict[str, Any]:
    """Who uploaded up to 30 videos (name, id and icon), for lists that came without it. Looked up once, then kept."""
    import re

    from agent.plugins.youtube_feed import subscription_feed
    from agent.plugins.youtube_watch import watch_service

    video_ids = list(dict.fromkeys(i for i in ids.split(",") if re.fullmatch(_VIDEO_ID, i)))[:30]
    response.headers["Cache-Control"] = "no-store"
    cache = subscription_feed().cache
    channels = await asyncio.to_thread(cache.video_channels, video_ids)
    gate = asyncio.Semaphore(8)

    async def look_up(video_id: str) -> None:
        try:
            async with gate:
                channel = (await watch_service().watch(video_id)).get("channel") or {}
        except (httpx.HTTPError, ValueError):
            return
        if channel.get("avatar"):
            found = {"channel_id": channel.get("id") or "", "channel_name": channel.get("name") or "", "channel_avatar": channel["avatar"]}
            channels[video_id] = found
            await asyncio.to_thread(cache.put_video_channel, video_id, *found.values())

    await asyncio.gather(*(look_up(video_id) for video_id in video_ids if video_id not in channels))
    return {"channels": channels}


@router.get("/branding")
async def get_youtube_branding(response: Response, ids: str = Query(min_length=11, max_length=1200)) -> dict[str, Any]:
    """DeArrow's community titles and thumbnails for up to 60 videos; videos without any are left out."""
    import re

    from agent.plugins.youtube_extras import extras_service

    video_ids = [i for i in ids.split(",") if re.fullmatch(_VIDEO_ID, i)][:60]
    response.headers["Cache-Control"] = "no-store"
    return {"branding": await extras_service().branding(video_ids)}


@router.get("/votes")
async def get_youtube_votes(response: Response, video: str = Query(pattern=_VIDEO_ID)) -> dict[str, Any]:
    """Return YouTube Dislike's like and dislike counts, or null when it has none."""
    from agent.plugins.youtube_extras import extras_service

    response.headers["Cache-Control"] = "no-store"
    try:
        return {"votes": await extras_service().votes(video)}
    except (httpx.HTTPError, ValueError):
        return {"votes": None}


@router.get("/shorts")
async def get_youtube_shorts(response: Response, token: str = Query(default="", max_length=8192),
                             seed: str = Query(default="", pattern=r"^([A-Za-z0-9_-]{11})?$")) -> dict[str, Any]:
    """A page of Shorts: fresh, following on from the Short `seed`, or the next page from `token`."""
    from agent.plugins.youtube_extras import extras_service

    response.headers["Cache-Control"] = "no-store"
    try:
        return await extras_service().shorts(token=token, seed=seed)
    except (httpx.HTTPError, ValueError) as exc:
        raise _youtube_upstream_error(exc, "Shorts") from exc


@router.get("/live-chat")
async def get_youtube_live_chat(response: Response, token: str = Query(min_length=8, max_length=8192)) -> dict[str, Any]:
    """One poll of a live video's chat; poll again with `continuation` after `timeout_ms`."""
    from agent.plugins.youtube_extras import extras_service

    response.headers["Cache-Control"] = "no-store"
    try:
        return await extras_service().live_chat(token)
    except (httpx.HTTPError, ValueError) as exc:
        raise _youtube_upstream_error(exc, "the live chat") from exc


@router.get("/downloads")
async def list_youtube_downloads(response: Response) -> dict[str, Any]:
    from agent.plugins.youtube_downloads import download_manager

    response.headers["Cache-Control"] = "no-store"
    return await asyncio.to_thread(download_manager().list)


@router.post("/downloads/{job_id}/cancel")
async def cancel_youtube_download(job_id: str) -> dict[str, Any]:
    from agent.plugins.youtube_downloads import download_manager

    return {"ok": download_manager().cancel(job_id)}


@router.delete("/downloads/{job_id}")
async def remove_youtube_download(job_id: str) -> dict[str, Any]:
    """Removes a finished download from the list (the file stays)."""
    from agent.plugins.youtube_downloads import download_manager

    return {"ok": await asyncio.to_thread(download_manager().remove, job_id)}


@router.delete("/downloads")
async def clear_youtube_downloads() -> dict[str, Any]:
    from agent.plugins.youtube_downloads import download_manager

    return {"removed": await asyncio.to_thread(download_manager().clear)}


@router.post("/downloads/reveal")
async def reveal_youtube_download(id: str = Query(default="", max_length=40)) -> dict[str, Any]:
    """Shows a downloaded file, or the downloads folder, in the file manager."""
    from agent.plugins.youtube_downloads import download_manager

    try:
        return {"ok": True, "path": await asyncio.to_thread(download_manager().reveal, id or None)}
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Could not open the folder.") from exc


def _youtube_upstream_error(exc: Exception, what: str) -> HTTPException:
    return HTTPException(status_code=502, detail=f"YouTube did not return {what}.")


def _annotate(page: dict[str, Any]) -> dict[str, Any]:
    videos = [item for item in page.get("items") or [] if item.get("type") == "video"]
    _with_progress(videos)
    return page


@router.get("/home")
async def get_youtube_home(response: Response, fresh: bool = Query(default=False)) -> dict[str, Any]:
    """Videos related to what was watched and searched here; empty until there is history.
    `fresh` asks YouTube again instead of reusing a recent answer."""
    from agent.plugins.youtube_browse import browse_service
    from agent.plugins.youtube_feed import subscription_feed
    from agent.plugins.youtube_watch import watch_service

    response.headers["Cache-Control"] = "no-store"
    cache = subscription_feed().cache
    seeds = await asyncio.to_thread(cache.recent_watched, 6)
    searches = await asyncio.to_thread(cache.recent_searches, 3)
    if not seeds and not searches:
        return {"items": [], "seeded": False}
    watched = await asyncio.to_thread(cache.watched_ids)
    mark = "|".join(seeds + searches)
    if fresh:
        # The last two videos, and four others watched lately, so a refresh brings different ones.
        recent = await asyncio.to_thread(cache.recent_watched, 24)
        seeds = recent[:2] + random.sample(recent[2:], min(4, len(recent[2:])))
    items = await browse_service().home(seeds, searches, watch_service().watch, watched, fresh=fresh, mark=mark)
    return _annotate({"items": [dict(item) for item in items][:120], "seeded": True})


def _account_history() -> list[dict[str, Any]]:
    from agent.plugins.youtube_browser_history import YouTubeBrowserHistory

    return YouTubeBrowserHistory().history(limit=500)["items"]


@router.get("/watch-history")
async def get_youtube_watch_history(response: Response, offset: int = Query(default=0, ge=0),
                                    limit: int = Query(default=60, ge=1, le=200)) -> dict[str, Any]:
    """What was watched here, merged with the YouTube history already saved on this device."""
    from agent.plugins.youtube_feed import merge_history, subscription_feed
    from agent.plugins.youtube_watch import watch_service

    response.headers["Cache-Control"] = "no-store"
    cache = subscription_feed().cache
    here = await asyncio.to_thread(cache.watch_history)
    try:
        # A history import in progress holds its lock; show what is known rather than wait for it.
        account = await asyncio.wait_for(asyncio.to_thread(_account_history), 4)
    except Exception:
        account = []
    items = merge_history(here, account)
    page = items[offset:offset + limit]

    known = await asyncio.to_thread(cache.video_channels, [item["id"] for item in page])
    for item in page:
        for key, value in known.get(item["id"], {}).items():
            item[key] = value or item[key]

    async def describe(item: dict[str, Any]) -> None:
        # Videos saved without a title or channel: look them up once.
        try:
            details = await watch_service().watch(item["id"])
        except (httpx.HTTPError, ValueError):
            return
        channel = details.get("channel") or {}
        item.update(title=details.get("title") or "", channel_name=channel.get("name") or "", channel_id=channel.get("id") or "")
        if item["title"]:
            await asyncio.to_thread(cache.describe_watched, item["id"], item["title"], item["channel_name"], item["channel_id"])

    await asyncio.gather(*(describe(item) for item in [i for i in page if not (i["title"] and i["channel_name"])][:24]))
    return {"items": page, "total": len(items), "offset": offset}


@router.get("/search")
async def search_youtube(response: Response, q: str = Query(min_length=1, max_length=200),
                         sort: Literal["relevance", "date", "views", "rating"] = "relevance",
                         date: Literal["any", "hour", "today", "week", "month", "year"] = "any",
                         type: Literal["any", "video", "channel", "playlist", "movie"] = "any",
                         duration: Literal["any", "short", "medium", "long"] = "any") -> dict[str, Any]:
    from agent.plugins.youtube_browse import browse_service
    from agent.plugins.youtube_feed import subscription_feed

    response.headers["Cache-Control"] = "no-store"
    try:
        page = await browse_service().search(q, sort=sort, date=date, kind=type, duration=duration)
    except (httpx.HTTPError, ValueError) as exc:
        raise _youtube_upstream_error(exc, "search results") from exc
    feed = subscription_feed()
    await asyncio.to_thread(feed.cache.save_search, " ".join(q.split()).lower(), feed.clock())
    return await asyncio.to_thread(_annotate, page)


@router.get("/more")
async def more_youtube_items(response: Response, token: str = Query(min_length=8, max_length=8192),
                             endpoint: Literal["search", "browse"] = "browse") -> dict[str, Any]:
    """The next page of a search, channel tab or playlist."""
    from agent.plugins.youtube_browse import browse_service

    response.headers["Cache-Control"] = "no-store"
    try:
        page = await browse_service().more(endpoint, token)
    except (httpx.HTTPError, ValueError) as exc:
        raise _youtube_upstream_error(exc, "more results") from exc
    return await asyncio.to_thread(_annotate, page)


@router.get("/suggest")
async def suggest_youtube(response: Response, q: str = Query(default="", max_length=200)) -> dict[str, Any]:
    from agent.plugins.youtube_browse import browse_service

    response.headers["Cache-Control"] = "no-store"
    try:
        return {"suggestions": await browse_service().suggestions(q)}
    except (httpx.HTTPError, ValueError):
        return {"suggestions": []}


@router.get("/channel")
async def get_youtube_channel(response: Response, id: str = Query(min_length=2, max_length=200),
                              tab: str = Query(default="", max_length=200),
                              query: str = Query(default="", max_length=200)) -> dict[str, Any]:
    """A channel's header, tabs and the chosen tab's first page (id may be an @handle)."""
    from agent.plugins.youtube_browse import browse_service

    response.headers["Cache-Control"] = "no-store"
    service = browse_service()
    try:
        channel_id = await service.resolve_channel(id)
        if not channel_id:
            raise HTTPException(status_code=404, detail="No YouTube channel by that name.")
        page = await service.channel(channel_id, tab, query)
    except (httpx.HTTPError, ValueError) as exc:
        raise _youtube_upstream_error(exc, "the channel") from exc
    return await asyncio.to_thread(_annotate, page)


@router.get("/playlist")
async def get_youtube_playlist(response: Response, id: str = Query(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")) -> dict[str, Any]:
    from agent.plugins.youtube_browse import browse_service

    response.headers["Cache-Control"] = "no-store"
    try:
        page = await browse_service().playlist(id)
    except (httpx.HTTPError, ValueError) as exc:
        raise _youtube_upstream_error(exc, "the playlist") from exc
    return await asyncio.to_thread(_annotate, page)


class YouTubeSessionReport(BaseModel):
    video_id: str = Field(default="", max_length=11)
    title: str = Field(default="", max_length=300)
    channel_name: str = Field(default="", max_length=200)
    seconds: float = Field(default=0, ge=0)
    duration: float = Field(default=0, ge=0)
    paused: bool = True
    rate: float = Field(default=1, gt=0, le=4)
    theater: bool = False
    miniplayer: bool = False
    autoplay: bool = True
    queue: list[str] = Field(default_factory=list, max_length=500)
    up_next: str = Field(default="", max_length=300)
    applied_seq: int | None = Field(default=None, ge=0)
    closed: bool = False


@router.get("/session")
async def get_youtube_session(response: Response) -> dict[str, Any]:
    """Player commands queued by App Actions and what the YouTube page last reported."""
    from agent.plugins.youtube_watch import player_session

    response.headers["Cache-Control"] = "no-store"
    return player_session().state()


@router.post("/session/report")
async def report_youtube_session(report: YouTubeSessionReport) -> dict[str, Any]:
    from agent.plugins.youtube_feed import subscription_feed
    from agent.plugins.youtube_player import valid_video_id
    from agent.plugins.youtube_watch import player_session

    session = player_session()
    observed = report.model_dump(exclude={"applied_seq"})
    if not valid_video_id(report.video_id):
        observed["video_id"] = ""
    session.report(applied_seq=report.applied_seq, **observed)
    if observed["video_id"] and report.duration:
        await asyncio.to_thread(subscription_feed().save_progress, report.video_id, report.seconds, report.duration,
                                report.title, report.channel_name)
    return {"ok": True, "seq": session.seq}


def _callback_page(ok: bool, message: str, *, status_code: int = 200) -> HTMLResponse:
    heading = "YouTube is connected" if ok else "YouTube didn't connect"
    event = "true" if ok else "false"
    return HTMLResponse(
        "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width'>"
        f"<title>{heading}</title><style>"
        "body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141110;color:#f2f0f0;"
        "font:15px/1.5 'Segoe UI',system-ui,sans-serif;text-align:center}"
        "h1{margin:18px 0 6px;font-size:22px;font-weight:600}p{margin:0;color:#a39b98}</style></head><body><main>"
        "<svg width='56' height='56' viewBox='0 0 24 24' aria-hidden='true'><rect x='1' y='5' width='22' height='14' rx='4.5' fill='#f00'/>"
        "<path d='M10 8.5l6 3.5-6 3.5z' fill='#fff'/></svg>"
        f"<h1>{heading}</h1><p>{message}</p></main>"
        "<script>"
        "try {"
        f"localStorage.setItem('vellum:youtube-oauth-complete', JSON.stringify({{'ok':{event},'at':Date.now()}}));"
        f"if (window.opener) window.opener.postMessage({{'type':'vellum:youtube-oauth-complete','ok':{event}}}, '*');"
        "} catch (e) {}"
        "if (" + event + ") setTimeout(function(){ window.close(); }, 900);"
        "</script></body></html>",
        status_code=status_code,
    )
