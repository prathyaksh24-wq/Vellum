"""Capability discovery contract for the Vellum frontend.

This module is intentionally data-shaped and dependency-light: the frontend
uses it to decide what to render, while backend implementations remain behind
their own services/plugins.
"""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class FeatureContract(BaseModel):
    enabled: bool
    contract: str = "v1"
    source: str
    plugin_owned: bool = False
    endpoints: dict[str, str] = Field(default_factory=dict)
    notes: str = ""


class FrontendContract(BaseModel):
    canonical_entry: str
    api_adapter_namespace: str = "window.VellumApi"
    api_adapter_path: str = "/design-uploads/api"


class CapabilityContract(BaseModel):
    api_version: str = "v1"
    contract_version: int = 1
    frontend: FrontendContract
    features: dict[str, FeatureContract]
    stream_events: dict[str, list[str]]


def build_capability_contract() -> CapabilityContract:
    """Return the stable frontend/backend boundary for Vellum's web UI."""

    return CapabilityContract(
        frontend=FrontendContract(
            canonical_entry="/design-uploads/Vellum%20Default%20Re-designed.html",
        ),
        features={
            'terminal': FeatureContract(enabled=True, source='agent.terminal',
                endpoints={'profiles':'/api/terminal/profiles','session':'/api/terminal/ws'},
                notes='User-operated local shell sessions. Closing a connection terminates its owned session.'),
            'local_music': FeatureContract(enabled=True,source='agent.music_library',plugin_owned=True,
                endpoints={'library':'/api/music/local/library','player':'/api/music/local/player',
                    'report':'/api/music/local/player/report','audio':'/api/music/local/audio/{entry_id}',
                    'artwork':'/api/music/local/artwork/{entry_id}',
                    'files':'/api/music/local/files','export':'/api/music/local/export/{collection_id}',
                    'search':'/api/music/local/search','account_playlists':'/api/music/local/account-playlists',
                    'actions':'/api/app-actions/dispatch'},
                notes='Owned audio files and permitted recordings play locally. Playlist information is distinct from audio availability. Subscription audio is not exported.'),
            "asana": FeatureContract(enabled=True, source="agent.plugins.asana_connection", plugin_owned=True, endpoints={"status":"/api/plugins/asana/status", "stage":"/api/plugins/asana/credentials/stage", "discard":"/api/plugins/asana/credentials/discard", "tools":"/api/plugins/asana/mcp/tools", "read":"/api/plugins/asana/mcp/read", "oauth_status":"/api/plugins/asana/oauth/status", "oauth_callback":"/api/plugins/asana/oauth/callback"}, notes="Official Asana MCP; locally staged MCP app credentials, per-user OAuth, deferred schemas and operation reviews. User permissions and app workspace distribution determine availability."),
            "swiggy": FeatureContract(enabled=True, source="agent.plugins.swiggy_connection", plugin_owned=True, endpoints={"status":"/api/plugins/swiggy/status", "tools":"/api/plugins/swiggy/mcp/tools", "read":"/api/plugins/swiggy/mcp/read", "oauth_status":"/api/plugins/swiggy/oauth/status", "oauth_callback":"/api/plugins/swiggy/oauth/callback"}, notes="Official Food and Instamart MCP servers; shared local OAuth, separate service controls, deferred schemas and reviewed changes. Production onboarding is separate."),
            "zomato": FeatureContract(enabled=True, source="agent.plugins.zomato_connection", plugin_owned=True, endpoints={"status":"/api/plugins/zomato/status", "tools":"/api/plugins/zomato/mcp/tools", "read":"/api/plugins/zomato/mcp/read", "oauth_status":"/api/plugins/zomato/oauth/status", "oauth_callback":"/api/plugins/zomato/oauth/callback"}, notes="Official Zomato MCP; reviewed client registration, per-user OAuth, deferred schemas and operation reviews. Zomato controls client and callback access."),
            "district": FeatureContract(enabled=True, source="agent.plugins.district_connection", plugin_owned=True, endpoints={"status":"/api/plugins/district/status", "tools":"/api/plugins/district/mcp/tools", "read":"/api/plugins/district/mcp/read", "oauth_status":"/api/plugins/district/oauth/status", "oauth_callback":"/api/plugins/district/oauth/callback"}, notes="Official District MCP; reviewed client registration, per-user OAuth, deferred schemas and operation reviews. District controls available operations and account access."),
            "airtable": FeatureContract(enabled=True, source="agent.plugins.airtable", plugin_owned=True,
                endpoints={"status":"/api/plugins/airtable/status", "tools":"/api/plugins/airtable/mcp/tools", "read":"/api/plugins/airtable/mcp/read", "oauth_status":"/api/plugins/airtable/oauth/status", "oauth_callback":"/api/plugins/airtable/oauth/callback"},
                notes="Official Airtable MCP connection, user/workspace verification, deferred schemas and reviewed changes."),
            "notion": FeatureContract(enabled=True, source="agent.plugins.notion", plugin_owned=True,
                endpoints={"status":"/api/plugins/notion/status", "tools":"/api/plugins/notion/mcp/tools", "read":"/api/plugins/notion/mcp/read", "oauth_status":"/api/plugins/notion/oauth/status", "oauth_callback":"/api/plugins/notion/oauth/callback"},
                notes="Official Notion MCP connection, user/workspace verification, deferred schemas and reviewed changes."),
            "firecrawl": FeatureContract(enabled=True, source="agent.plugins.firecrawl_connection", plugin_owned=True,
                endpoints={"status":"/api/plugins/firecrawl/status", "tools":"/api/plugins/firecrawl/mcp/tools", "read":"/api/plugins/firecrawl/mcp/read", "oauth_status":"/api/plugins/firecrawl/oauth/status", "oauth_callback":"/api/plugins/firecrawl/oauth/callback"},
                notes="Official Firecrawl hosted MCP with per-user OAuth, optional configured-key adoption and deferred operations."),
            "apify": FeatureContract(enabled=True, source="agent.plugins.apify_connection", plugin_owned=True,
                endpoints={"status":"/api/plugins/apify/status", "tools":"/api/plugins/apify/mcp/tools", "read":"/api/plugins/apify/mcp/read", "oauth_status":"/api/plugins/apify/oauth/status", "oauth_callback":"/api/plugins/apify/oauth/callback"},
                notes="Official Apify hosted MCP, including selected platform and Actor tools, OAuth and reviewed Actor runs."),
            "serpapi": FeatureContract(enabled=True, source="agent.plugins.serpapi_connection", plugin_owned=True, endpoints={'status': '/api/plugins/serpapi/status', 'tools': '/api/plugins/serpapi/mcp/tools', 'read': '/api/plugins/serpapi/mcp/read', 'stage_credential': '/api/plugins/serpapi/credentials/stage', 'discard_credential': '/api/plugins/serpapi/credentials/discard'}, notes="Official SerpAPI MCP tools, deferred schemas and a local user-owned connection. Provider limits apply."),
            "hubspot": FeatureContract(enabled=True, source="agent.plugins.hubspot_connection", plugin_owned=True, endpoints={"status":"/api/plugins/hubspot/status", "stage":"/api/plugins/hubspot/credentials/stage", "discard":"/api/plugins/hubspot/credentials/discard", "tools":"/api/plugins/hubspot/mcp/tools", "read":"/api/plugins/hubspot/mcp/read", "oauth_status":"/api/plugins/hubspot/oauth/status", "oauth_callback":"/api/plugins/hubspot/oauth/callback"}, notes="Official HubSpot MCP; locally staged MCP app credentials, per-user OAuth, deferred schemas and operation reviews. Account permissions and subscription determine availability."),
            "clickup": FeatureContract(enabled=True, source="agent.plugins.clickup_connection", plugin_owned=True, endpoints={"status":"/api/plugins/clickup/status", "tools":"/api/plugins/clickup/mcp/tools", "read":"/api/plugins/clickup/mcp/read", "oauth_status":"/api/plugins/clickup/oauth/status", "oauth_callback":"/api/plugins/clickup/oauth/callback"}, notes="Official ClickUp MCP; per-user OAuth, deferred schemas and operation reviews. Workspace permissions and usage limits apply."),
            "vercel": FeatureContract(enabled=True, source="agent.plugins.vercel_connection", plugin_owned=True, endpoints={"status":"/api/plugins/vercel/status", "tools":"/api/plugins/vercel/mcp/tools", "read":"/api/plugins/vercel/mcp/read", "oauth_status":"/api/plugins/vercel/oauth/status", "oauth_callback":"/api/plugins/vercel/oauth/callback"}, notes="Official Vercel MCP; reviewed client registration, per-user OAuth, deferred schemas and operation reviews. Provider team grants determine access."),
            "supabase": FeatureContract(enabled=True, source="agent.plugins.supabase_connection", plugin_owned=True, endpoints={"status":"/api/plugins/supabase/status", "tools":"/api/plugins/supabase/mcp/tools", "read":"/api/plugins/supabase/mcp/read", "oauth_status":"/api/plugins/supabase/oauth/status", "oauth_callback":"/api/plugins/supabase/oauth/callback"}, notes="Official Supabase platform MCP, user-owned OAuth, all published feature groups, deferred schemas and reviewed operations."),
            "exa": FeatureContract(enabled=True, source="agent.plugins.exa_connection", plugin_owned=True, endpoints={'status': '/api/plugins/exa/status', 'tools': '/api/plugins/exa/mcp/tools', 'read': '/api/plugins/exa/mcp/read', 'oauth_status': '/api/plugins/exa/oauth/status', 'oauth_callback': '/api/plugins/exa/oauth/callback'}, notes="Official Exa MCP tools, deferred schemas and a local user-owned connection. Provider limits apply."),
            "tavily": FeatureContract(enabled=True, source="agent.plugins.tavily_connection", plugin_owned=True, endpoints={'status': '/api/plugins/tavily/status', 'tools': '/api/plugins/tavily/mcp/tools', 'read': '/api/plugins/tavily/mcp/read', 'oauth_status': '/api/plugins/tavily/oauth/status', 'oauth_callback': '/api/plugins/tavily/oauth/callback'}, notes="Official Tavily MCP tools, deferred schemas and a local user-owned connection. Provider limits apply."),
            "web_search_settings": FeatureContract(enabled=True, source="agent.tools.providers.registry", endpoints={"status":"/api/settings"}, notes="settings.web_search.set persists WEB_SEARCH_BACKEND through the canonical config writer. Explicit selection is exclusive; automatic prefers SerpAPI."),
            "voice": FeatureContract(
                enabled=True, contract="v1", source="agent.voice.session",
                endpoints={"dictation_status":"/api/voice/dictation/status", "dictation_prepare":"/api/voice/dictation/prepare", "dictation_transcribe":"/api/voice/dictation/transcribe", "dictation_partial":"/api/voice/dictation/partial", "dictation_preferences":"/api/voice/dictation/preferences", "dictation_history":"/api/voice/dictation/history", "dictation_recording":"/api/voice/dictation/history/{entry_id}/recording",
                           "speech_status":"/api/voice/speech/status", "speech_models":"/api/voice/speech/models", "speech_cloud_models":"/api/voice/speech/cloud-models", "speech_cleanup_models":"/api/voice/speech/cleanup-models", "speech_cleanup":"/api/voice/speech/cleanup", "speech_stream":"/api/voice/speech/stream/{stream_id}", "speech_sign_in":"/api/voice/speech/sign-in", "read_aloud_models":"/api/voice/read-aloud/models", "read_aloud_prepare":"/api/voice/read-aloud/prepare", "read_aloud_speak":"/api/voice/read-aloud/speak"},
                notes="Dictation into an editable draft, on this device by default. Audio goes to a cloud provider only after the user confirms that provider. Saved audio and transcripts stay on this device until deletion; dictation never submits a chat turn. Read aloud is off by default and sends reply text to a cloud provider only after the user confirms that provider.",
            ),
            "accounts": FeatureContract(
                enabled=True, source="agent.accounts",
                endpoints={"status": "/api/accounts/status", "start": "/api/accounts/start", "poll": "/api/accounts/poll", "cancel": "/api/accounts/cancel", "select": "/api/accounts/select", "sign_out": "/api/accounts/sign-out", "logout": "/api/accounts/logout", "continue_local": "/api/accounts/continue-local", "google_callback": "/api/accounts/callback/google", "github_callback": "/api/accounts/callback/github", "email_sign_up": "/api/accounts/email/sign-up", "email_sign_in": "/api/accounts/email/sign-in", "email_callback": "/api/accounts/callback/email"},
                notes="Google/GitHub identities and hosted email/password accounts, with local identity metadata in the OS credential store. Status reports provider and email readiness. Accounts and guests share this installation's local workspace; hosted email identity does not enable cloud data sync or authorize the local API.",
            ),
            "automation_notifications": FeatureContract(
                enabled=True, source="agent.automations.store",
                endpoints={"list": "/api/automations/notifications", "read": "/api/app-actions/dispatch", "events": "/api/automations/notifications/events"},
                notes="Local notification pings, a 24-hour unread inbox, and searchable retained history; no conversation is created.",
            ),
            "browser": FeatureContract(
                enabled=True, source="agent.mcp.browser_runtime",
                endpoints={"status":"/api/browser/status", "frame":"/api/browser/frame", "stream":"/api/browser/stream", "suggestions":"/api/browser/suggestions", "settings":"/api/browser/settings", "control":"/api/app-actions/dispatch"},
                notes="Named local Brave profiles, agent browser tools, site permissions and download management. Status reports installation readiness.",
            ),
            "chat": FeatureContract(
                enabled=True,
                source="backend.agent.api",
                endpoints={
                    "stream": "/api/chat/stream",
                    "turn": "/api/chat",
                    "models": "/api/models",
                    "telemetry": "/api/telemetry",
                },
            ),
            "app_actions": FeatureContract(
                enabled=True,
                source="backend.agent.app_actions",
                endpoints={
                    "catalog": "/api/app-actions/catalog",
                    "dispatch": "/api/app-actions/dispatch",
                    "undo": "/api/app-actions/undo",
                },
                notes="Semantic Vellum controls shared by NLP and visible-control adapters.",
            ),
            "conversation_library": FeatureContract(
                enabled=True,
                source="backend.agent.conversations",
                endpoints={
                    "list": "/api/conversations",
                    "library": "/api/conversations/library",
                    "search": "/api/conversations/search",
                    "organization": "/api/conversations/{conversation_id}/organization",
                    "rebuild": "/api/conversations/organization/rebuild",
                    "next_prompt": "/api/conversations/next-prompt",
                },
                notes="Local derived Spaces, topics, source facets, segments, and message-level search.",
            ),
            "plugins": FeatureContract(
                enabled=True,
                source="plugin_registry",
                plugin_owned=True,
                endpoints={
                    "list": "/api/plugins",
                    "skills": "/api/skills",
                    "capabilities": "/api/capabilities",
                },
            ),
            "spotify": FeatureContract(
                enabled=True,
                source="plugins/connectors/spotify",
                plugin_owned=True,
                endpoints={
                    "status": "/api/plugins/spotify/status",
                    "oauth_start": "/api/plugins/spotify/oauth/start",
                    "logout": "/api/plugins/spotify/logout",
                    "player": "/api/plugins/spotify/player",
                    "player_action": "/api/plugins/spotify/player/action",
                    "playback_token": "/api/plugins/spotify/playback/token",
                    "playback_device": "/api/plugins/spotify/playback/device",
                    "browse": "/api/plugins/spotify/browse",
                    "artwork": "/api/plugins/spotify/artwork",
                    "search": "/api/plugins/spotify/search",
                },
            ),
            "github": FeatureContract(
                enabled=True,
                source="plugins/connectors/github",
                plugin_owned=True,
                endpoints={
                    "items": "/api/plugins/github/workspace/items",
                    "repositories": "/api/plugins/github/workspace/repositories",
                    "pull": "/api/plugins/github/workspace/pulls/{owner}/{name}/{number}",
                    "issue": "/api/plugins/github/workspace/issues/{owner}/{name}/{number}",
                    "chat": "/api/plugins/github/workspace/chat",
                    "chat_pulls": "/api/plugins/github/workspace/chat-pulls",
                    "auto_fix": "/api/plugins/github/workspace/auto-fix/claim",
                    "worktrees": "/api/plugins/github/workspace/worktrees",
                    "projects": "/api/plugins/github/workspace/projects",
                    "details": "/api/plugins/github/workspace/details",
                },
            ),
            "youtube": FeatureContract(
                enabled=True,
                source="plugins/connectors/youtube",
                plugin_owned=True,
                endpoints={
                    "status": "/api/plugins/youtube/status",
                    "history_status": "/api/plugins/youtube/history/status",
                    "creators": "/api/plugins/youtube/creators",
                    "push_status": "/api/plugins/youtube/creators/push",
                    "oauth_start": "/api/plugins/youtube/oauth/start",
                    "oauth_callback": "/api/plugins/youtube/oauth/callback",
                    "sync": "/api/plugins/youtube/sync",
                    "disconnect": "/api/plugins/youtube/connection",
                },
            ),
            "discord": FeatureContract(
                enabled=True,
                source="plugins/connectors/discord",
                plugin_owned=True,
                endpoints={
                    "status": "/api/plugins/discord/status",
                    "install": "/api/plugins/discord/install",
                    "guilds": "/api/plugins/discord/guilds",
                    "channels": "/api/plugins/discord/guilds/{guild_id}/channels",
                    "messages": "/api/plugins/discord/channels/{channel_id}/messages",
                    "archive_status": "/api/plugins/discord/archive/status",
                    "archive_history": "/api/plugins/discord/archive/history",
                    "archive_import": "/api/plugins/discord/archive/import",
                    "send_message": "/api/plugins/discord/channels/{channel_id}/messages",
                    "reply_message": "/api/plugins/discord/channels/{channel_id}/messages/{message_id}/reply",
                    "edit_own_message": "/api/plugins/discord/channels/{channel_id}/messages/{message_id}",
                    "delete_own_message": "/api/plugins/discord/channels/{channel_id}/messages/{message_id}/delete",
                    "add_reaction": "/api/plugins/discord/channels/{channel_id}/messages/{message_id}/reactions",
                    "create_thread": "/api/plugins/discord/channels/{channel_id}/messages/{message_id}/threads",
                    "send_thread_message": "/api/plugins/discord/channels/{channel_id}/threads/{thread_id}/messages",
                    "send_attachment": "/api/plugins/discord/channels/{channel_id}/attachments",
                },
                notes="Installed bot access with server and channel allowlists.",
            ),
            "memory_orchestrator": FeatureContract(
                enabled=True,
                source="plugins/memory/vellum-memory-orchestrator",
                plugin_owned=True,
                endpoints={
                    "summary": "/api/memory/summary",
                    "saved": "/api/memory/saved",
                    "archived": "/api/memory/archived",
                    "settings": "/api/memory/settings",
                    "dreaming_run": "/api/memory/dreaming/run",
                    "import_conversations": "/api/memory/import-conversations",
                },
            ),
            "google_calendar": FeatureContract(
                enabled=True,
                source="plugins/connectors/google_calendar",
                plugin_owned=True,
                endpoints={
                    "status": "/api/plugins/google-calendar/status",
                    "oauth_start": "/api/plugins/google-calendar/oauth/start",
                    "oauth_callback": "/api/plugins/google-calendar/oauth/callback",
                    "calendars": "/api/plugins/google-calendar/calendars",
                    "events": "/api/plugins/google-calendar/events",
                    "free_busy": "/api/plugins/google-calendar/free-busy",
                    "availability": "/api/plugins/google-calendar/availability",
                    "disconnect": "/api/plugins/google-calendar/connection",
                },
                notes="Private reads and confirmation-controlled event changes through CalendarAgent.",
            ),
            "personal_intelligence": FeatureContract(
                enabled=True,
                source="backend.agent.knowledge",
                endpoints={
                    "status": "/api/knowledge/core/status",
                    "ownership": "/api/knowledge/core/ownership",
                    "sources": "/api/knowledge/core/sources",
                    "observations": "/api/knowledge/core/observations",
                    "signals": "/api/knowledge/core/signals",
                    "preferences": "/api/knowledge/core/preferences",
                    "ingestion_jobs": "/api/knowledge/core/ingestion-jobs",
                    "sync_cursors": "/api/knowledge/core/sync-cursors",
                    "annotations": "/api/knowledge/core/annotations",
                    "context_packs": "/api/knowledge/core/context-packs",
                    "books_import": "/api/knowledge/core/books/epub",
                    "books_status": "/api/knowledge/core/books/imports/{import_id}",
                    "books_document": "/api/knowledge/core/books/documents",
                    "books_reader": "/api/knowledge/core/books/library/{import_id}/reader",
                    "books_reader_section": "/api/knowledge/core/books/library/{import_id}/reader/{section_id}",
                    "books_reader_full": "/api/knowledge/core/books/library/{import_id}/reader/full",
                    "books_file_import": "/api/app-actions/books/import",
                    "books_url_import": "/api/app-actions/books/import-url",
                    "books_quality": "/api/knowledge/core/books/documents/{document_id}/quality",
                    "books_materialization": "/api/knowledge/core/books/documents/{document_id}/materializations",
                    "bootstrap": "/api/knowledge/core/bootstrap",
                },
                notes="Cerebras-style canonical evidence layer operating in additive shadow mode.",
            ),
            "hermes_skills": FeatureContract(
                enabled=True,
                source="plugin_runtime.hermes",
                plugin_owned=True,
                endpoints={
                    "skills": "/api/skills",
                    "plugins": "/api/plugins",
                },
            ),
            "openrouter": FeatureContract(
                enabled=True,
                source="agent.llm.providers",
                endpoints={
                    "models": "/api/models",
                    "active_model": "/api/settings/active-model",
                    "provider_key": "/api/settings/provider-key",
                },
            ),
            "agent_runtime": FeatureContract(
                enabled=True,
                source="backend.agent.api",
                endpoints={
                    "subagents": "/api/subagents",
                },
            ),
        },
        stream_events={
            "chat": [
                "response.created",
                "response.output_item.added",
                "response.output_item.done",
                "response.output_text.delta",
                "response.function_call_arguments.delta",
                "response.function_call_arguments.done",
                "agent.activity",
                "app.action.requested",
                "app.action.receipt",
                "response.completed",
                "response.failed",
                "error",
            ],
        },
    )


def public_capability_contract() -> dict[str, Any]:
    return build_capability_contract().model_dump()
