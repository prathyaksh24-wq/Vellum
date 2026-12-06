"""HTTP contract for the read-only YouTube connector."""

from __future__ import annotations

import asyncio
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
        return _callback_page(True, "YouTube is connected. Background upload checks are deferred; return to Vellum to check their status.")
    return _callback_page(True, "YouTube is connected. You can close this tab and return to Vellum.")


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
async def get_youtube_playback(response: Response, video: str = Query(min_length=1, max_length=2048)) -> dict[str, Any]:
    """Resolves a video id or URL to an ad-free HLS stream served through the local relay."""
    from agent.plugins.youtube_player import PlaybackError, parse_video_id, youtube_player

    video_id = parse_video_id(video)
    if not video_id:
        raise HTTPException(status_code=400, detail="Not a YouTube video link or id.")
    response.headers["Cache-Control"] = "no-store"
    player = youtube_player()
    try:
        info = await player.resolve(video_id)
    except PlaybackError as exc:
        raise HTTPException(status_code=404 if exc.unavailable else 502, detail=str(exc)) from exc
    return player.playback(info)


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
    """Newest uploads from the Takeout subscriptions; starts a background refresh when the cache is stale."""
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


def _callback_page(ok: bool, message: str, *, status_code: int = 200) -> HTMLResponse:
    status = "complete" if ok else "failed"
    event = "true" if ok else "false"
    return HTMLResponse(
        "<html><body>"
        f"<h1>YouTube OAuth {status}</h1><p>{message}</p>"
        "<script>"
        "try {"
        f"localStorage.setItem('vellum:youtube-oauth-complete', JSON.stringify({{'ok':{event},'at':Date.now()}}));"
        f"if (window.opener) window.opener.postMessage({{'type':'vellum:youtube-oauth-complete','ok':{event}}}, '*');"
        "} catch (e) {}"
        "if (" + event + ") setTimeout(function(){ window.close(); }, 900);"
        "</script></body></html>",
        status_code=status_code,
    )
