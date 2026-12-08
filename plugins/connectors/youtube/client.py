"""Bounded YouTube Data API client with OAuth refresh handling."""

from __future__ import annotations

import time
import re
from typing import Any, Callable

import httpx

from .auth import DEFAULT_SCOPES, REVOKE_URL, TOKEN_URL, YouTubeAuthStore
from .errors import YouTubeAPIError, YouTubeAuthError


API_ROOT = "https://www.googleapis.com/youtube/v3"
RequestBackend = Callable[..., Any]


class YouTubeClient:
    def channel_profiles(self, channel_ids: list[str]) -> dict[str, dict[str, Any]]:
        channels=list(dict.fromkeys(channel_ids))
        if not channels or len(channels)>50 or any(not re.fullmatch(r"UC[A-Za-z0-9_-]{22}",channel) for channel in channels):
            raise ValueError("Expected 1 to 50 verified YouTube channel IDs.")
        result=self._api_get('/channels',params={'part':'snippet,topicDetails','id':','.join(channels),
            'fields':'items(id,snippet(title,description),topicDetails(topicCategories))'})
        return {item['id']:{'name':str(item.get('snippet',{}).get('title',''))[:200],
            'description':str(item.get('snippet',{}).get('description',''))[:1500],
            'categories':[str(value)[:200] for value in item.get('topicDetails',{}).get('topicCategories',[])[:10]]}
            for item in result.get('items',[])[:50] if item.get('id') in channels}

    def video_durations(self, video_ids: list[str]) -> dict[str, dict[str, Any]]:
        """One public metadata call for up to 50 IDs; never fetch video media."""
        videos = list(dict.fromkeys(video_ids))
        if not videos or len(videos) > 50 or any(not re.fullmatch(r"[A-Za-z0-9_-]{11}", video) for video in videos):
            raise ValueError("Expected 1 to 50 YouTube video IDs.")
        result = self._api_get("/videos", params={"part": "snippet,contentDetails", "id": ",".join(videos),
            "fields": "items(id,snippet(channelId,liveBroadcastContent),contentDetails(duration))"})
        metadata = {}
        for item in result.get("items", [])[:50]:
            video, snippet = item.get("id"), item.get("snippet", {})
            if video not in videos or not re.fullmatch(r"UC[A-Za-z0-9_-]{22}", str(snippet.get("channelId", ""))):
                continue
            raw = str(item.get("contentDetails", {}).get("duration", ""))
            match = re.fullmatch(r"P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?", raw)
            seconds = None
            if match and any(match.groups()):
                days, hours, minutes, remainder = (float(value or 0) for value in match.groups())
                value = days * 86400 + hours * 3600 + minutes * 60 + remainder
                if 0 < value <= 2678400 and snippet.get("liveBroadcastContent", "none") == "none":
                    seconds = value
            metadata[video] = {"channel_id": snippet["channelId"], "duration_seconds": seconds}
        return metadata

    def channel_uploads(self, channel_id: str, *, playlist_id: str = "") -> dict[str, Any]:
        """Bounded public uploads fallback; one cached or two initial API calls."""
        if not re.fullmatch(r"UC[A-Za-z0-9_-]{22}", channel_id):
            raise ValueError("Expected a verified YouTube channel ID.")
        if not playlist_id:
            result = self._api_get("/channels", params={"part": "contentDetails", "id": channel_id,
                "fields": "items(id,contentDetails(relatedPlaylists(uploads)))", "maxResults": 1})
            channels = result.get("items", [])
            if not channels or channels[0].get("id") != channel_id:
                raise YouTubeAPIError("The channel uploads playlist is unavailable.")
            playlist_id = str(channels[0].get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", playlist_id):
            raise ValueError("Invalid uploads playlist ID.")
        result = self._api_get("/playlistItems", params={"part": "snippet,contentDetails", "playlistId": playlist_id,
            "maxResults": 15, "fields": "items(snippet(title,videoOwnerChannelId,videoOwnerChannelTitle),contentDetails(videoId,videoPublishedAt))"})
        entries = []
        for item in result.get("items", [])[:15]:
            snippet, content = item.get("snippet", {}), item.get("contentDetails", {})
            if snippet.get("videoOwnerChannelId") != channel_id or not content.get("videoPublishedAt"):
                continue
            video = str(content.get("videoId", ""))
            if re.fullmatch(r"[A-Za-z0-9_-]{11}", video):
                entries.append({"video_id": video, "title": str(snippet.get("title", ""))[:500],
                    "creator": str(snippet.get("videoOwnerChannelTitle", ""))[:200], "published_at": content["videoPublishedAt"]})
        return {"entries": entries, "uploads_playlist": playlist_id, "transport": "youtube_data_api"}

    def video_channels(self, video_ids: list[str]) -> dict[str, dict[str, str]]:
        """Resolve only public ownership metadata, up to 50 IDs per call."""
        videos = list(dict.fromkeys(video_ids))
        if not videos or len(videos) > 50 or any(not re.fullmatch(r"[A-Za-z0-9_-]{11}", video) for video in videos):
            raise ValueError("Expected 1 to 50 YouTube video IDs.")
        result = self._api_get("/videos", params={"part": "snippet", "id": ",".join(videos),
            "fields": "items(id,snippet(channelId,channelTitle))"})
        return {item["id"]: {"channel_id": item["snippet"]["channelId"], "name": item["snippet"].get("channelTitle", "")}
                for item in result.get("items", []) if item.get("id") in videos and item.get("snippet", {}).get("channelId")}

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        store: YouTubeAuthStore,
        request_backend: RequestBackend | None = None,
        timeout_seconds: float = 20.0,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.client_id = client_id.strip()
        self.client_secret = client_secret.strip()
        self.store = store
        self.request_backend = request_backend or httpx.request
        self.timeout_seconds = timeout_seconds
        self.clock = clock

    def exchange_code(self, *, code: str, redirect_uri: str, code_verifier: str, music: bool = False) -> dict[str, Any]:
        if not self.client_id or not code or not redirect_uri or not code_verifier:
            raise YouTubeAuthError("YouTube token exchange configuration is incomplete")
        payload = {
            "grant_type": "authorization_code",
            "client_id": self.client_id,
            "code": code,
            "redirect_uri": redirect_uri,
            "code_verifier": code_verifier,
        }
        if self.client_secret:
            payload["client_secret"] = self.client_secret
        tokens = self._request_json("POST", TOKEN_URL, data=payload, auth_error=True)
        granted_scopes = set(str(tokens.get("scope") or "").split())
        music_granted = 'https://www.googleapis.com/auth/youtube' in granted_scopes
        if music and not music_granted:
            raise YouTubeAuthError('YouTube Music account permission was not granted')
        if not music_granted and not set(DEFAULT_SCOPES).issubset(granted_scopes):
            raise YouTubeAuthError("YouTube read-only permission was not granted")
        tokens["expires_at"] = self.clock() + max(0, int(tokens.get("expires_in") or 0))
        return self.store.save_tokens(tokens)

    def refresh(self) -> dict[str, Any]:
        current = self.store.load_tokens()
        refresh_token = str(current.get("refresh_token") or "")
        if not refresh_token:
            raise YouTubeAuthError("YouTube authorization must be renewed")
        payload = {
            "grant_type": "refresh_token",
            "client_id": self.client_id,
            "refresh_token": refresh_token,
        }
        if self.client_secret:
            payload["client_secret"] = self.client_secret
        try:
            refreshed = self._request_json("POST", TOKEN_URL, data=payload, auth_error=True)
        except YouTubeAuthError as error:
            if str(error) == "YouTube authorization must be renewed":
                self.store.require_reauthorization()
            raise
        refreshed.setdefault("refresh_token", refresh_token)
        refreshed["expires_at"] = self.clock() + max(0, int(refreshed.get("expires_in") or 0))
        return self.store.save_tokens(refreshed)

    def get_my_channel(self) -> dict[str, Any]:
        payload = self._api_get(
            "/channels",
            params={"part": "id,snippet,contentDetails", "mine": "true", "maxResults": 1},
        )
        items = payload.get("items") if isinstance(payload.get("items"), list) else []
        if not items:
            raise YouTubeAPIError("YouTube account has no accessible channel")
        item = items[0] if isinstance(items[0], dict) else {}
        snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
        content = item.get("contentDetails") if isinstance(item.get("contentDetails"), dict) else {}
        playlists = content.get("relatedPlaylists") if isinstance(content.get("relatedPlaylists"), dict) else {}
        channel_id = str(item.get("id") or "")
        if not channel_id:
            raise YouTubeAPIError("YouTube channel response is incomplete")
        return {
            "channel_id": channel_id,
            "title": str(snippet.get("title") or ""),
            "description": str(snippet.get("description") or ""),
            "custom_url": str(snippet.get("customUrl") or ""),
            "published_at": str(snippet.get("publishedAt") or ""),
            "uploads_playlist_id": str(playlists.get("uploads") or ""),
            "likes_playlist_id": str(playlists.get("likes") or ""),
        }

    # Whether the last list_subscriptions() found every channel; False means some may be missing.
    subscriptions_complete = True

    def list_subscriptions(self, *, max_pages: int = 100, max_passes: int = 8) -> list[dict[str, Any]]:
        """Every subscribed channel, once. YouTube's pages can repeat some channels and leave out as many
        others, differently on each read, so read again until as many different channels as rows are known."""
        found: dict[str, dict[str, Any]] = {}
        self.subscriptions_complete = False
        for attempt in range(max(1, max_passes)):
            try:
                rows = self._subscription_pages(max_pages, ("alphabetical", "relevance", "unread")[attempt % 3])
            except YouTubeAPIError:
                if not found:
                    raise
                continue
            for row in rows:
                found.setdefault(row["channel_id"], row)
            if len(found) >= len(rows):
                self.subscriptions_complete = True
                break
        return list(found.values())

    def _subscription_pages(self, max_pages: int, order: str) -> list[dict[str, Any]]:
        subscriptions: list[dict[str, Any]] = []
        page_token = ""
        for _page in range(max(1, min(max_pages, 100))):
            params = {
                "part": "snippet",
                "mine": "true",
                "maxResults": 50,
                "order": order,
            }
            if page_token:
                params["pageToken"] = page_token
            payload = self._api_get("/subscriptions", params=params)
            items = payload.get("items") if isinstance(payload.get("items"), list) else []
            for item in items:
                if not isinstance(item, dict):
                    continue
                snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
                resource = snippet.get("resourceId") if isinstance(snippet.get("resourceId"), dict) else {}
                channel_id = str(resource.get("channelId") or "")
                if not channel_id:
                    continue
                subscriptions.append(
                    {
                        "subscription_id": str(item.get("id") or ""),
                        "channel_id": channel_id,
                        "title": str(snippet.get("title") or ""),
                        "description": str(snippet.get("description") or ""),
                        "published_at": str(snippet.get("publishedAt") or ""),
                        "channel_url": f"https://www.youtube.com/channel/{channel_id}",
                    }
                )
            page_token = str(payload.get("nextPageToken") or "")
            if not page_token:
                break
        else:
            raise YouTubeAPIError("YouTube subscription pagination exceeded its safety limit")
        return subscriptions

    def list_liked_videos(self, *, max_results: int = 20) -> list[dict[str, Any]]:
        profile = self.get_my_channel()
        playlist_id = str(profile.get("likes_playlist_id") or "")
        if not playlist_id:
            return []
        return self.list_playlist_videos(playlist_id, max_results=max_results)

    def list_playlist_videos(self, playlist_id: str, *, max_results: int = 20) -> list[dict[str, Any]]:
        clean_playlist_id = playlist_id.strip()
        if not clean_playlist_id:
            return []
        limit = max(1, min(int(max_results), 50))
        payload = self._api_get(
            "/playlistItems",
            params={
                "part": "snippet,contentDetails",
                "playlistId": clean_playlist_id,
                "maxResults": limit,
            },
        )
        items = payload.get("items") if isinstance(payload.get("items"), list) else []
        videos: list[dict[str, Any]] = []
        for item in items:
            if not isinstance(item, dict):
                continue
            snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
            content = item.get("contentDetails") if isinstance(item.get("contentDetails"), dict) else {}
            resource = snippet.get("resourceId") if isinstance(snippet.get("resourceId"), dict) else {}
            video_id = str(content.get("videoId") or resource.get("videoId") or "")
            if not video_id:
                continue
            videos.append(
                {
                    "playlist_item_id": str(item.get("id") or ""),
                    "video_id": video_id,
                    "title": str(snippet.get("title") or ""),
                    "description": str(snippet.get("description") or ""),
                    "channel_id": str(snippet.get("videoOwnerChannelId") or ""),
                    "channel_title": str(snippet.get("videoOwnerChannelTitle") or ""),
                    "published_at": str(content.get("videoPublishedAt") or ""),
                    "added_at": str(snippet.get("publishedAt") or ""),
                    "url": f"https://www.youtube.com/watch?v={video_id}",
                }
            )
        return videos

    def disconnect(self) -> None:
        tokens = self.store.load_tokens(required=False)
        token = str(tokens.get("refresh_token") or tokens.get("access_token") or "")
        if token:
            try:
                response = self.request_backend(
                    "POST",
                    REVOKE_URL,
                    data={"token": token},
                    timeout=self.timeout_seconds,
                )
            except Exception as exc:
                raise YouTubeAuthError("YouTube token revocation is unreachable") from exc
            if int(getattr(response, "status_code", 0)) not in {200, 400}:
                raise YouTubeAuthError("YouTube token revocation failed")
        self.store.clear()

    def _api_get(self, path: str, *, params: dict[str, Any]) -> dict[str, Any]:
        tokens = self._valid_tokens()
        try:
            response = self.request_backend(
                "GET",
                f"{API_ROOT}{path}",
                params=params,
                headers={"Authorization": f"Bearer {tokens['access_token']}"},
                timeout=self.timeout_seconds,
            )
        except Exception as exc:
            raise YouTubeAPIError("YouTube request is unreachable") from exc
        if int(getattr(response, "status_code", 0)) == 401:
            tokens = self.refresh()
            try:
                response = self.request_backend(
                    "GET",
                    f"{API_ROOT}{path}",
                    params=params,
                    headers={"Authorization": f"Bearer {tokens['access_token']}"},
                    timeout=self.timeout_seconds,
                )
            except Exception as exc:
                raise YouTubeAPIError("YouTube request is unreachable") from exc
        return self._decode_response(response, auth_error=False)

    def _valid_tokens(self) -> dict[str, Any]:
        if self.store.load_metadata().get("authorization_status") == "authorization_required":
            raise YouTubeAuthError("YouTube authorization must be renewed")
        tokens = self.store.load_tokens()
        if float(tokens.get("expires_at") or 0) <= self.clock() + 60:
            return self.refresh()
        return tokens

    def _request_json(self, method: str, url: str, *, auth_error: bool, **kwargs: Any) -> dict[str, Any]:
        try:
            response = self.request_backend(method, url, timeout=self.timeout_seconds, **kwargs)
        except Exception as exc:
            error = YouTubeAuthError if auth_error else YouTubeAPIError
            raise error("YouTube request is unreachable") from exc
        return self._decode_response(response, auth_error=auth_error)

    @staticmethod
    def _decode_response(response: Any, *, auth_error: bool) -> dict[str, Any]:
        status = int(getattr(response, "status_code", 0))
        if status < 200 or status >= 300:
            error = YouTubeAuthError if auth_error else YouTubeAPIError
            if auth_error and status == 400:
                try:
                    code = response.json().get("error")
                except Exception:
                    code = None
                if code == "invalid_grant":
                    raise YouTubeAuthError("YouTube authorization must be renewed")
            if status in {401, 403}:
                raise error("YouTube authorization is invalid or insufficient")
            if status == 429:
                raise error("YouTube quota is temporarily exhausted")
            raise error("YouTube request failed")
        try:
            payload = response.json()
        except Exception as exc:
            error = YouTubeAuthError if auth_error else YouTubeAPIError
            raise error("YouTube returned an invalid response") from exc
        if not isinstance(payload, dict):
            error = YouTubeAuthError if auth_error else YouTubeAPIError
            raise error("YouTube returned an invalid response")
        return payload
