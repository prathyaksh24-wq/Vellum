"""A connector keeps its sign-in: renewals are shared, retried and never lost."""
import asyncio
import threading
from types import SimpleNamespace

import httpx
import pytest

from agent.plugins import grant_refresh
from agent.plugins.notion import NotionService
from agent.plugins.slack import SlackError, SlackService


class Keyring:
    def __init__(self): self.values = {}
    def get_password(self, *key): return self.values.get(key)
    def set_password(self, service, account, value): self.values[(service, account)] = value
    def delete_password(self, *key): self.values.pop(key, None)


@pytest.fixture(autouse=True)
def private_locks(tmp_path, monkeypatch):
    monkeypatch.setenv("VELLUM_GRANT_LOCKS", str(tmp_path / "locks"))
    monkeypatch.setattr(NotionService, "retry_pause", 0)


def reply(status=200, **body):
    return SimpleNamespace(status_code=status, json=lambda: body)


def notion(keyring, request, now=1000):
    return NotionService(keyring=keyring, enabled=lambda: True, clock=lambda: now,
                         request=request, invalidator=lambda: None)


def saved(service, **extra):
    service.save({"access_token": "old", "refresh_token": "r1", "expires_at": 500, "client_id": "c",
                  "status": "ready", "revision": "rev", **extra})


def test_two_vellum_processes_never_spend_the_same_refresh_token():
    keyring, spent = Keyring(), []

    def request(method, url, **kwargs):
        token = kwargs["data"]["refresh_token"]
        spent.append(token)
        if spent.count(token) > 1:
            return reply(400, error="invalid_grant")
        return reply(access_token="a-" + token, refresh_token=token + "+", token_type="bearer", expires_in=3600)

    services = [notion(keyring, request) for _ in range(4)]  # separate locks, one keyring
    saved(services[0])
    results = []
    threads = [threading.Thread(target=lambda s=s: results.append(s.require()["access_token"])) for s in services]
    for thread in threads: thread.start()
    for thread in threads: thread.join()
    assert results == ["a-r1"] * 4 and spent == ["r1"]


def test_a_token_renewed_elsewhere_is_used_instead_of_asking_to_reconnect():
    keyring = Keyring()

    def request(method, url, **kwargs):  # an older Vellum rotated it without the lock
        other.save({**other.load(), "access_token": "theirs", "refresh_token": "r2", "expires_at": 9000})
        return reply(400, error="invalid_grant")

    service, other = notion(keyring, request), notion(keyring, None)
    saved(service)
    assert service.require()["access_token"] == "theirs"
    assert not service.load().get("refresh_rejected")


def test_the_refresh_token_survives_a_response_without_one():
    service = notion(Keyring(), lambda *a, **k: reply(access_token="new", token_type="bearer", expires_in=3600))
    saved(service)
    service.require()
    assert (service.load()["access_token"], service.load()["refresh_token"]) == ("new", "r1")


def test_a_provider_outage_is_retried_and_keeps_the_sign_in():
    answers = [reply(503), reply(access_token="new", refresh_token="r2", token_type="bearer", expires_in=3600)]
    service = notion(Keyring(), lambda *a, **k: answers.pop(0))
    saved(service)
    assert service.require()["access_token"] == "new"
    service = notion(Keyring(), lambda *a, **k: (_ for _ in ()).throw(httpx.ConnectError("offline")))
    saved(service)
    with pytest.raises(ValueError, match="unavailable"):
        service.require()
    assert service.status().connected


def test_early_renewal_refusal_does_not_end_a_working_sign_in():
    service = notion(Keyring(), lambda *a, **k: reply(400, error="invalid_grant"))
    saved(service, expires_at=90000)
    with pytest.raises(ValueError):
        service.keep_alive(0)
    assert service.require()["access_token"] == "old" and service.status().connected


def test_idle_sign_ins_are_renewed_and_recent_ones_left_alone():
    calls = []

    def request(*args, **kwargs):
        calls.append(1)
        return reply(access_token="new", refresh_token="r2", token_type="bearer", expires_in=3600)

    service = notion(Keyring(), request, now=100000)
    saved(service)
    assert service.keep_alive(3600) == "renewed" and service.keep_alive(3600) == "fresh" and len(calls) == 1


def test_slack_keeps_its_refresh_token():
    service = SlackService(keyring=Keyring(), enabled=lambda: True, clock=lambda: 1000, invalidator=lambda: None,
                           request=lambda *a, **k: reply(ok=True, access_token="new", token_type="user", expires_in=3600))
    service.save({"access_token": "old", "refresh_token": "r1", "expires_at": 500, "app": {"client_id": "c"}})
    assert service.require()["access_token"] == "new" and service.load()["refresh_token"] == "r1"


def test_an_expired_sign_in_that_cannot_renew_says_so():
    service = notion(Keyring(), None)
    saved(service, refresh_token=None)
    assert not service.status().connected and "Reconnect" in service.status().message


def test_a_401_renews_once_and_repeats_the_request(monkeypatch):
    from agent.mcp.plugin_runtime import PluginMcpRuntime
    request = httpx.Request("POST", "https://example.test")
    refused = ExceptionGroup("x", [httpx.HTTPStatusError("401", request=request, response=httpx.Response(401, request=request))])
    runtime = PluginMcpRuntime.__new__(PluginMcpRuntime)
    runtime.connector = lambda plugin, name: SimpleNamespace(plugin_id=plugin, name=name, headers={"Authorization": "Bearer new"})
    sent = []

    async def send(target):
        sent.append(target.headers["Authorization"])
        if target.headers["Authorization"] == "Bearer old":
            raise refused
        return "ok"

    first = SimpleNamespace(plugin_id="notion", name="notion", headers={"Authorization": "Bearer old"})
    monkeypatch.setattr(grant_refresh, "service_for", lambda _: SimpleNamespace(renew=lambda used: used == "old"))
    assert asyncio.run(runtime._renewing(first, send)) == "ok" and sent == ["Bearer old", "Bearer new"]
    monkeypatch.setattr(grant_refresh, "service_for", lambda _: SimpleNamespace(renew=lambda used: False))
    with pytest.raises(ExceptionGroup):
        asyncio.run(runtime._renewing(first, send))


def test_linear_parallel_calls_share_one_renewal(monkeypatch):
    from agent.plugins import linear_oauth
    from agent.plugins.linear import LinearService, authorization_root
    keyring, spent = Keyring(), []

    def refresh(data):
        spent.append(data["oauth_tokens"]["refresh_token"])
        return {"access_token": "new", "refresh_token": "r2", "expires_in": 3600}

    monkeypatch.setattr(linear_oauth, "refresh_tokens", refresh)
    services = [LinearService(keyring=keyring, enabled=lambda: True, clock=lambda: clock[0]) for _ in range(3)]
    clock = [1000]
    services[0].connect_oauth({"access_token": "old", "refresh_token": "r1", "expires_in": 3600}, {"client_id": "c"},
        {"actor_id": "a", "workspace_id": "w", "account_name": "n", "workspace_name": "m"})
    root = authorization_root(services[0]._load())
    services[0].update_connection(status="authorization_required")
    clock[0] = 9000
    results = []
    threads = [threading.Thread(target=lambda s=s: results.append(s.fresh()["token"])) for s in services]
    for thread in threads: thread.start()
    for thread in threads: thread.join()
    assert results == ["Bearer new"] * 3 and spent == ["r1"]
    assert services[0].status().connected and authorization_root(services[0]._load()) == root
