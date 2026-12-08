"""App Actions for the YouTube page's player: Vellum and the page itself use the same commands."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from agent.app_actions.models import AppActionDefinition
from agent.plugins.contributions import PluginActionContribution, PluginContribution, PluginContributionActionError
from agent.plugins.youtube_player import parse_video_id
from agent.plugins.youtube_watch import PlayerSession, player_session

PLAYER_ACTION_ID = "youtube.player"
NOW_PLAYING_ACTION_ID = "youtube.player.now_playing"
NAVIGATE_ACTION_ID = "youtube.navigate"
DOWNLOAD_ACTION_ID = "youtube.download"


class YouTubePlayerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["open", "play", "pause", "seek", "speed", "theater", "close", "next", "queue", "autoplay",
                    "miniplayer", "reload"] = Field(
        description="open a video on the YouTube page; play/pause; seek to `seconds`; set playback `rate`; "
                    "turn theater mode `on` or off; close the video; next plays the next video in the queue "
                    "(or autoplay's pick); queue adds `video` to the end of the queue; autoplay turns autoplay "
                    "`on` or off; miniplayer turns the miniplayer `on` (keep playing in a corner while browsing) or off; "
                    "reload loads the open video again where it was, when it is stuck or will not play.")
    video: str | None = Field(default=None, max_length=2048, description="Video id or YouTube URL, for open and queue.")
    seconds: float | None = Field(default=None, ge=0, description="Start (open) or target (seek) position in seconds.")
    rate: float | None = Field(default=None, ge=0.25, le=2, description="Playback speed, for speed.")
    on: bool | None = Field(default=None, description="On or off, for theater, autoplay and miniplayer.")

    new_tab: bool | None = Field(default=None, description="For open: use a new YouTube tab and leave the video that is open in its own tab.")

    @model_validator(mode="after")
    def _arguments(self) -> "YouTubePlayerRequest":
        if self.action in {"open", "queue"} and not parse_video_id(self.video or ""):
            raise ValueError(f"{self.action} needs a YouTube video id or link")
        if self.action == "seek" and self.seconds is None:
            raise ValueError("seek needs seconds")
        if self.action == "speed" and self.rate is None:
            raise ValueError("speed needs rate")
        return self


class YouTubeNavigateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    page: Literal["home", "subscriptions", "history", "shorts", "downloads", "settings", "search", "channel", "playlist"] = Field(
        description="home (videos picked from what was watched and searched here), subscriptions (newest uploads), "
                    "history (what was watched), "
                    "shorts (the vertical Shorts player), downloads (downloaded videos and their progress), "
                    "settings (SponsorBlock, DeArrow, dislikes and download preferences), "
                    "search (needs `query`), channel (needs `channel`), playlist (needs `playlist`).")
    query: str | None = Field(default=None, max_length=200, description="Search words, for search.")
    sort: Literal["relevance", "date", "views", "rating"] | None = Field(default=None, description="Search order.")
    type: Literal["video", "channel", "playlist"] | None = Field(default=None, description="Only this kind of result.")
    channel: str | None = Field(default=None, max_length=200, description="Channel id (UC...) or @handle, for channel.")
    playlist: str | None = Field(default=None, max_length=64, pattern=r"^[A-Za-z0-9_-]+$", description="Playlist id, for playlist.")

    @model_validator(mode="after")
    def _arguments(self) -> "YouTubeNavigateRequest":
        if self.page == "search" and not (self.query or "").strip():
            raise ValueError("search needs query")
        if self.page == "channel" and not (self.channel or "").strip():
            raise ValueError("channel needs a channel id or @handle")
        if self.page == "playlist" and not self.playlist:
            raise ValueError("playlist needs a playlist id")
        return self


class YouTubeDownloadRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    video: str = Field(max_length=2048, description="Video id or YouTube URL to download.")
    format: Literal["1080", "mp4", "best", "720", "480", "audio"] = Field(
        default="1080", description="1080 (1080p, recommended), mp4 (H.264 + AAC MP4 at 1080p, plays anywhere), "
                                    "best (up to 4K, large files), 720, 480, or audio (audio only).")
    title: str | None = Field(default=None, max_length=300, description="The video's title, shown in Downloads.")

    @model_validator(mode="after")
    def _arguments(self) -> "YouTubeDownloadRequest":
        if not parse_video_id(self.video):
            raise ValueError("download needs a YouTube video id or link")
        return self


class YouTubeNowPlayingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _describe(now: dict | None) -> str:
    if not now:
        return "Nothing is playing on the YouTube page."
    minutes, seconds = divmod(int(now.get("seconds") or 0), 60)
    state = "Paused" if now.get("paused") else "Playing"
    by = f" by {now['channel_name']}" if now.get("channel_name") else ""
    where = " in the miniplayer" if now.get("miniplayer") else ""
    line = f"{state} “{now.get('title') or now['video_id']}”{by} at {minutes}:{seconds:02d}{where}."
    queued = len(now.get("queue") or [])
    if queued:
        line += f" {queued} video{'s' if queued != 1 else ''} in the queue."
    if now.get("up_next"):
        line += f" Up next: “{now['up_next']}”."
    return line


def youtube_player_contribution(session_provider=player_session) -> PluginContribution:
    def control(payload) -> dict:
        try:
            request = YouTubePlayerRequest.model_validate(payload.get("arguments") or {})
        except ValidationError as exc:
            raise PluginContributionActionError("YOUTUBE_PLAYER_INVALID", str(exc.errors()[0].get("msg", exc))) from exc
        session: PlayerSession = session_provider()
        arguments = request.model_dump(exclude={"action"}, exclude_none=True)
        if request.action in {"open", "queue"}:
            arguments["video"] = parse_video_id(request.video or "")
        command = session.push(request.action, **arguments)
        on = request.on is not False
        messages = {"open": "Opening the video on the YouTube page.", "play": "Playing.", "pause": "Paused.",
                    "seek": f"Moved to {int(request.seconds or 0) // 60}:{int(request.seconds or 0) % 60:02d}.",
                    "speed": f"Playback speed {request.rate:g}x." if request.rate else "",
                    "theater": "Theater mode on." if on else "Theater mode off.",
                    "close": "Closed the video.", "next": "Playing the next video.",
                    "queue": "Added to the queue.", "autoplay": "Autoplay on." if on else "Autoplay off.",
                    "miniplayer": "Playing in the miniplayer." if on else "Back to the full player.",
                    "reload": "Reloading the video."}
        return {"changed": True, "seq": command["seq"], "command": command, "_message": messages[request.action]}

    def navigate(payload) -> dict:
        try:
            request = YouTubeNavigateRequest.model_validate(payload.get("arguments") or {})
        except ValidationError as exc:
            raise PluginContributionActionError("YOUTUBE_NAVIGATE_INVALID", str(exc.errors()[0].get("msg", exc))) from exc
        command = session_provider().push("navigate", **request.model_dump(exclude_none=True))
        where = {"home": "Home", "subscriptions": "Subscriptions", "search": f"results for “{request.query}”",
                 "history": "your watch history", "shorts": "Shorts", "downloads": "Downloads", "settings": "YouTube settings",
                 "channel": "the channel", "playlist": "the playlist"}[request.page]
        return {"changed": True, "seq": command["seq"], "command": command, "_message": f"Showing {where} on the YouTube page."}

    def download(payload) -> dict:
        from agent.plugins.youtube_downloads import download_manager

        try:
            request = YouTubeDownloadRequest.model_validate(payload.get("arguments") or {})
        except ValidationError as exc:
            raise PluginContributionActionError("YOUTUBE_DOWNLOAD_INVALID", str(exc.errors()[0].get("msg", exc))) from exc
        try:
            job = download_manager().start(parse_video_id(request.video), request.format, title=request.title or "")
        except (RuntimeError, ValueError) as exc:
            raise PluginContributionActionError("YOUTUBE_DOWNLOAD_UNAVAILABLE", str(exc)) from exc
        return {"changed": True, "job": job,
                "_message": f"Downloading {job['format_label'].split(' (')[0]} to the Downloads/Vellum folder."}

    def now_playing(payload) -> dict:
        YouTubeNowPlayingRequest.model_validate(payload.get("arguments") or {})
        now = session_provider().state()["now_playing"]
        return {"changed": False, "now_playing": now, "_message": _describe(now)}

    common = dict(version="1", owner="youtube", plugin_id="youtube", scope="device", executor_location="server",
                  supports_undo=False, ui_reference="youtube.player", result_schema={"type": "object", "required": ["changed"]})
    return PluginContribution(owner="youtube", actions=(
        PluginActionContribution(
            definition=AppActionDefinition(
                id=PLAYER_ACTION_ID, title="Control the YouTube player",
                description="Open a YouTube video in Vellum's ad-free YouTube page, or play, pause, seek, change speed, "
                            "toggle theater mode, skip to the next video, add a video to the queue, turn autoplay or the "
                            "miniplayer on or off, or close the video there.",
                access_class="write", idempotent=False, confirmation_rule="current_user_intent",
                argument_schema=YouTubePlayerRequest.model_json_schema(), audit_label=PLAYER_ACTION_ID,
                required_permissions=[PLAYER_ACTION_ID], **common),
            adapter=control, allowed_agents=frozenset({"VellumUI", "VellumAgent"})),
        PluginActionContribution(
            definition=AppActionDefinition(
                id=NAVIGATE_ACTION_ID, title="Show a YouTube page",
                description="Show Home, Subscriptions, watch history, search results, a channel or a playlist on Vellum's YouTube page.",
                access_class="write", idempotent=True, confirmation_rule="current_user_intent",
                argument_schema=YouTubeNavigateRequest.model_json_schema(), audit_label=NAVIGATE_ACTION_ID,
                required_permissions=[PLAYER_ACTION_ID], **common),
            adapter=navigate, allowed_agents=frozenset({"VellumUI", "VellumAgent"})),
        PluginActionContribution(
            definition=AppActionDefinition(
                id=DOWNLOAD_ACTION_ID, title="Download a YouTube video",
                description="Download a YouTube video (or only its audio) to the Downloads/Vellum folder with yt-dlp; "
                            "progress shows on the YouTube page's Downloads.",
                access_class="write", idempotent=False, confirmation_rule="current_user_intent",
                argument_schema=YouTubeDownloadRequest.model_json_schema(), audit_label=DOWNLOAD_ACTION_ID,
                required_permissions=[PLAYER_ACTION_ID], **common),
            adapter=download, allowed_agents=frozenset({"VellumUI", "VellumAgent"})),
        PluginActionContribution(
            definition=AppActionDefinition(
                id=NOW_PLAYING_ACTION_ID, title="What is playing on YouTube",
                description="Read the video open on Vellum's YouTube page: title, channel, position and whether it is paused.",
                access_class="read", idempotent=True, confirmation_rule="none",
                argument_schema=YouTubeNowPlayingRequest.model_json_schema(), audit_label=NOW_PLAYING_ACTION_ID,
                required_permissions=[PLAYER_ACTION_ID], **common),
            adapter=now_playing, allowed_agents=frozenset({"VellumUI", "VellumAgent"})),
    ))
