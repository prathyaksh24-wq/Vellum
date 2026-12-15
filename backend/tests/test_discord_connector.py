from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlparse

import pytest

from agent.agents.base import SpecialistResponse, SpecialistSource
from agent.knowledge.models import ExternalPolicy, Sensitivity
from agent.knowledge.store import KnowledgeStore
from agent.knowledge.tool_observer import KnowledgeToolObserver
from agent.plugins.portable import PortablePluginContext, load_portable_plugin
from agent.profiles import AgentCatalog
from agent.tools.capabilities.discord_service import DiscordCapabilityService
from agent.tools.registry import CapabilityAccess, ToolInvocation, ToolPermissionError


pytestmark = pytest.mark.usefixtures("repo_root_cwd")


class FakeResponse:
    def __init__(self, payload, status_code: int = 200) -> None:
        self.payload = payload
        self.status_code = status_code

    def json(self):
        return self.payload


def discord_module():
    return load_portable_plugin(Path("plugins/connectors/discord")).module


def test_discord_manifest_registers_bot_capabilities() -> None:
    plugin = load_portable_plugin(Path("plugins/connectors/discord"))
    context = PortablePluginContext()

    plugin.register(context)

    assert plugin.manifest.capabilities == [
        "discord.account",
        "discord.guilds",
        "discord.channels",
        "discord.messages",
        "discord.archive_history",
        "discord.send_message",
        "discord.reply_message",
        "discord.edit_own_message",
        "discord.delete_own_message",
        "discord.add_reaction",
        "discord.create_thread",
        "discord.send_thread_message",
        "discord.send_attachment",
    ]
    assert context.connectors["discord"]["capabilities"] == plugin.manifest.capabilities


def test_discord_install_url_requests_only_current_bot_permissions() -> None:
    module = discord_module()

    query = parse_qs(urlparse(module.auth.bot_install_url(application_id="123456789012345678")).query)

    assert query["scope"] == ["bot"]
    assert query["permissions"] == [
        str(
            (1 << 6)
            | (1 << 10)
            | (1 << 11)
            | (1 << 14)
            | (1 << 15)
            | (1 << 16)
            | (1 << 18)
            | (1 << 35)
            | (1 << 38)
        )
    ]
    assert query["integration_type"] == ["0"]


def test_discord_client_sends_bot_auth_and_bounds_message_history() -> None:
    module = discord_module()
    calls: list[dict] = []

    def request(method: str, url: str, **kwargs):
        calls.append({"method": method, "url": url, **kwargs})
        return FakeResponse([
            {
                "id": "333333333333333333",
                "channel_id": "222222222222222222",
                "content": "Hello from Discord",
                "timestamp": "2026-09-01T10:00:00+00:00",
                "author": {"id": "user-1", "username": "Example"},
                "attachments": [],
            }
        ])

    policy = module.policy.DiscordAccessPolicy(
        allowed_guild_ids={"111111111111111111"},
        allowed_channel_ids={"222222222222222222"},
    )
    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=policy,
        request_backend=request,
    )

    messages = client.list_messages("222222222222222222", limit=999)

    assert messages[0]["content"] == "Hello from Discord"
    assert calls[0]["params"]["limit"] == 100
    assert calls[0]["headers"]["Authorization"] == "Bot bot-secret"


def test_discord_client_executes_scoped_rich_message_actions() -> None:
    module = discord_module()
    calls: list[dict] = []

    def request(method: str, url: str, **kwargs):
        calls.append({"method": method, "url": url, **kwargs})
        if method == "GET" and url.endswith("/users/@me"):
            return FakeResponse({"id": "bot-1", "username": "Vellum"})
        if method == "GET" and "/messages/" in url:
            return FakeResponse({
                "id": "message-1",
                "channel_id": "222222222222222222",
                "content": "Before",
                "author": {"id": "bot-1", "username": "Vellum", "bot": True},
            })
        if method == "GET" and url.endswith("/channels/444444444444444444"):
            return FakeResponse({"id": "444444444444444444", "parent_id": "222222222222222222", "type": 11})
        if method == "DELETE" or method == "PUT":
            return FakeResponse({}, status_code=204)
        if url.endswith("/threads"):
            return FakeResponse({"id": "444444444444444444", "name": "Project thread", "parent_id": "222222222222222222"})
        return FakeResponse({
            "id": "sent-1",
            "channel_id": "222222222222222222",
            "content": kwargs.get("json", {}).get("content", ""),
            "author": {"id": "bot-1", "username": "Vellum", "bot": True},
        })

    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=module.policy.DiscordAccessPolicy(allowed_channel_ids={"222222222222222222"}),
        request_backend=request,
    )

    reply = client.reply_message(
        "222222222222222222", "333333333333333333", "Reply", confirmed=True,
    )
    edited = client.edit_own_message(
        "222222222222222222", "333333333333333333", "After", confirmed=True,
    )
    deleted = client.delete_own_message(
        "222222222222222222", "333333333333333333", confirmed=True,
    )
    reacted = client.add_reaction(
        "222222222222222222", "333333333333333333", "thumbsup:123", confirmed=True,
    )
    thread = client.create_thread(
        "222222222222222222", "333333333333333333", "Project thread", confirmed=True,
    )
    thread_message = client.send_thread_message(
        "222222222222222222", "444444444444444444", "Thread reply", confirmed=True,
    )

    assert reply["id"] == "sent-1"
    assert edited["content"] == "After"
    assert deleted == {"id": "333333333333333333", "deleted": True}
    assert reacted == {"message_id": "333333333333333333", "emoji": "thumbsup:123", "added": True}
    assert thread["id"] == "444444444444444444"
    assert thread_message["id"] == "sent-1"
    assert any(call.get("json", {}).get("message_reference") == {"message_id": "333333333333333333"} for call in calls)
    assert any("/reactions/thumbsup%3A123/@me" in call["url"] for call in calls)
    assert all(call.get("json", {}).get("allowed_mentions", {"parse": []}) == {"parse": []} for call in calls)


def test_discord_client_refuses_to_edit_or_delete_another_authors_message() -> None:
    module = discord_module()

    def request(method: str, url: str, **_kwargs):
        if url.endswith("/users/@me"):
            return FakeResponse({"id": "bot-1", "username": "Vellum"})
        return FakeResponse({
            "id": "message-1",
            "channel_id": "222222222222222222",
            "author": {"id": "person-1", "username": "Person"},
        })

    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=module.policy.DiscordAccessPolicy(allowed_channel_ids={"222222222222222222"}),
        request_backend=request,
    )

    with pytest.raises(module.errors.DiscordPermissionError, match="own messages"):
        client.edit_own_message("222222222222222222", "333333333333333333", "No", confirmed=True)
    with pytest.raises(module.errors.DiscordPermissionError, match="own messages"):
        client.delete_own_message("222222222222222222", "333333333333333333", confirmed=True)


def test_discord_client_sends_bounded_attachment_without_a_local_path() -> None:
    module = discord_module()
    calls: list[dict] = []

    def request(method: str, url: str, **kwargs):
        calls.append({"method": method, "url": url, **kwargs})
        return FakeResponse({
            "id": "sent-file-1",
            "channel_id": "222222222222222222",
            "content": "Evidence",
            "author": {"id": "bot-1", "username": "Vellum", "bot": True},
            "attachments": [{"id": "file-1", "filename": "notes.txt", "size": 5}],
        })

    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=module.policy.DiscordAccessPolicy(allowed_channel_ids={"222222222222222222"}),
        request_backend=request,
    )

    result = client.send_attachment(
        "222222222222222222",
        filename="notes.txt",
        content_type="text/plain",
        data=b"hello",
        content="Evidence",
        confirmed=True,
    )

    assert result["attachments"][0]["filename"] == "notes.txt"
    assert calls[0]["files"]["files[0]"][0] == "notes.txt"
    assert calls[0]["files"]["files[0]"][1] == b"hello"
    assert "path" not in repr(calls[0]).casefold()


def test_discord_client_fails_closed_outside_channel_allowlist() -> None:
    module = discord_module()
    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=module.policy.DiscordAccessPolicy(
            allowed_guild_ids=set(),
            allowed_channel_ids={"222222222222222222"},
        ),
        request_backend=lambda *_args, **_kwargs: FakeResponse([]),
    )

    with pytest.raises(module.errors.DiscordPermissionError, match="not allowlisted"):
        client.list_messages("333333333333333333")


def test_discord_client_sends_only_after_confirmation() -> None:
    module = discord_module()
    sent: list[dict] = []

    def request(method: str, url: str, **kwargs):
        sent.append({"method": method, "url": url, **kwargs})
        return FakeResponse({"id": "sent-1", "channel_id": "222222222222222222", "content": "Hello"})

    policy = module.policy.DiscordAccessPolicy(
        allowed_guild_ids=set(),
        allowed_channel_ids={"222222222222222222", "333333333333333333"},
        autonomous_channel_ids={"333333333333333333"},
    )
    client = module.client.DiscordClient(bot_token="bot-secret", policy=policy, request_backend=request)

    with pytest.raises(module.errors.DiscordPermissionError, match="confirmation"):
        client.send_message("222222222222222222", "Hello")

    confirmed = client.send_message("222222222222222222", "Hello", confirmed=True)
    with pytest.raises(module.errors.DiscordPermissionError, match="confirmation"):
        client.send_message("333333333333333333", "Hello")
    formerly_autonomous = client.send_message("333333333333333333", "Hello", confirmed=True)

    assert confirmed["id"] == "sent-1"
    assert formerly_autonomous["id"] == "sent-1"
    assert all(call["json"]["allowed_mentions"] == {"parse": []} for call in sent)


def _service(*, autonomous: bool = False) -> DiscordCapabilityService:
    channel_id = "222222222222222222"
    return DiscordCapabilityService(
        account_backend=lambda: {"id": "bot-1", "username": "Vellum"},
        guilds_backend=lambda: [{"id": "111111111111111111", "name": "Test Guild"}],
        channels_backend=lambda guild_id: [{"id": channel_id, "guild_id": guild_id, "name": "general", "type": 0}],
        messages_backend=lambda requested_channel, limit, before: [
            {
                "id": "message-1",
                "channel_id": requested_channel,
                "content": "Current project status",
                "timestamp": "2026-09-01T10:00:00+00:00",
                "author": {"id": "user-1", "username": "Example"},
            }
        ][:limit],
        archive_history_backend=lambda query, year, limit: {
            "available": True,
            "total": 2,
            "items": [
                {
                    "id": "archive-message-1",
                    "channel_id": "archive-channel-1",
                    "channel": "old-friends",
                    "content": "Project alpha status",
                    "timestamp": "2025-08-01T00:58:56+00:00",
                    "uri": "discord://channels/archive-channel-1/messages/archive-message-1",
                }
            ][:limit] if not query or "project alpha" in query.casefold() else [],
            "local_only": True,
        },
        send_backend=lambda requested_channel, content, confirmed: {
            "id": "sent-1",
            "channel_id": requested_channel,
            "content": content,
        },
        allowed_guild_ids={"111111111111111111"},
        allowed_channel_ids={channel_id},
        autonomous_channel_ids={channel_id} if autonomous else set(),
    )


def test_discord_client_errors_never_include_provider_payload_or_token() -> None:
    module = discord_module()
    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=module.policy.DiscordAccessPolicy(),
        request_backend=lambda *_args, **_kwargs: FakeResponse(
            {"message": "token bot-secret was rejected"}, status_code=401
        ),
    )

    with pytest.raises(module.errors.DiscordAuthError) as error:
        client.get_current_user()

    assert "bot-secret" not in str(error.value)
    assert "rejected" not in str(error.value)


def test_discord_client_retries_one_rate_limit_with_bounded_delay() -> None:
    module = discord_module()
    responses = iter([
        FakeResponse({"retry_after": 12}, status_code=429),
        FakeResponse({"id": "bot-1", "username": "Vellum"}),
    ])
    delays: list[float] = []
    client = module.client.DiscordClient(
        bot_token="bot-secret",
        policy=module.policy.DiscordAccessPolicy(),
        request_backend=lambda *_args, **_kwargs: next(responses),
        sleep_backend=delays.append,
    )

    assert client.get_current_user()["id"] == "bot-1"
    assert delays == [5.0]


