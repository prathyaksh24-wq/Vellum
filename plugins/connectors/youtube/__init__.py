"""Portable YouTube connector registration."""

from __future__ import annotations

from . import auth, client, errors

YouTubeAuthStore = auth.YouTubeAuthStore
YouTubeClient = client.YouTubeClient


def register(ctx) -> None:
    from agent.plugins.youtube_controls import youtube_plugin_contribution

    ctx.register_connector(
        id="youtube",
        name="YouTube",
        category="Connectors",
        status_factory=lambda: {
            "id": "youtube",
            "name": "YouTube",
            "type": "connector",
            "category": "Connectors",
            "status": "backend_managed",
            "capabilities": [
                "youtube.creators.configure",
                "youtube.creators.refresh",
                "youtube.subscription_feed",
                "youtube.history.refresh",
                "youtube.history.configure",
                "youtube.player",
                "youtube.account",
                "youtube.subscriptions",
                "youtube.liked_videos",
                "youtube.watch_history",
                "youtube.connection.start",
                "youtube.sync",
                "youtube.connection.disconnect",
                "youtube.intelligence.rebuild",
            ],
        },
        service_factory=YouTubeClient,
        capabilities=[
            "youtube.creators.configure",
            "youtube.creators.refresh",
            "youtube.subscription_feed",
            "youtube.history.refresh",
            "youtube.history.configure",
            "youtube.player",
            "youtube.account",
            "youtube.subscriptions",
            "youtube.liked_videos",
            "youtube.watch_history",
            "youtube.connection.start",
            "youtube.sync",
            "youtube.connection.disconnect",
            "youtube.intelligence.rebuild",
        ],
    )
    ctx.register_contribution(youtube_plugin_contribution())


__all__ = ["YouTubeAuthStore", "YouTubeClient", "auth", "client", "errors", "register"]
