import asyncio
import base64
from types import SimpleNamespace

import pytest
from agent.mcp import github_cli as cli, github_tools as github


def run(coroutine):
    return asyncio.run(coroutine)


@pytest.fixture
def command(monkeypatch):
    calls, responses = [], []
    monkeypatch.setattr(cli.shutil, "which", lambda name: "gh.exe")
    async def process(executable, args, **kwargs):
        calls.append((executable, args, kwargs))
        value = responses.pop(0)
        if isinstance(value, Exception):
            raise value
        return value
    monkeypatch.setattr(cli, "_process", process)
    async def no_login(timeout):
        return ""
    monkeypatch.setattr(cli, "_cli_login", no_login)
    return calls, responses


def test_reads_use_the_users_gh_login_before_vellums_token(command, monkeypatch):
    calls, responses = command
    async def login(timeout):
        return "gh-login"
    monkeypatch.setattr(cli, "_cli_login", login)
    responses.append((1, "HTTP/2.0 401 Unauthorized\n\n{\"message\":\"Bad credentials\"}"))
    responses.append((0, 'HTTP/2.0 200 OK\n\n[{"number":7}]'))
    result = run(cli.run("search_pull_requests", {"query": "author:@me"}, token="stale", timeout=5))
    assert result == '[{"number":7}]'
    assert [call[2]["token"] for call in calls] == ["gh-login", "stale"]
    assert "is%3Apr" in calls[0][1][6]


def test_definite_read_errors_are_reported_not_sent_to_mcp(command):
    command[1].append((1, 'HTTP/2.0 404 Not Found\n\n{"message":"Not Found"}'))
    with pytest.raises(cli.CliRequestFailed, match="404: Not Found. Check the owner"):
        run(cli.run("list_pull_requests", {"owner": "vellum", "repo": "vellum"}, token="t", timeout=5))


def test_a_rejected_read_sign_in_falls_back_to_mcp(command):
    command[1].append((1, "HTTP/2.0 401 Unauthorized\n\n{}"))
    assert run(cli.run("get_me", {}, token="t", timeout=5)) is None


def test_a_write_never_switches_to_the_users_gh_login(command, monkeypatch):
    calls, responses = command
    async def login(timeout):
        raise AssertionError("a write looked up the gh login")
    monkeypatch.setattr(cli, "_cli_login", login)
    responses.append((1, "HTTP/2.0 401 Unauthorized\n\n{}"))
    assert run(cli.run("create_repository", {"name": "x"}, token="reviewed", timeout=5)) is None
    assert [call[2]["token"] for call in calls] == ["reviewed"]


def test_cli_success_uses_fixed_host_and_returns_only_response_body(command):
    calls, responses = command
    responses.append((0, 'HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":1}'))
    assert run(cli.run("get_issue", {"owner": "org", "repo": "project", "issue_number": 1}, token="test", timeout=5)) == '{"id":1}'
    assert calls[0][1][0:4] == ["api", "--hostname", "github.com", "--include"]


@pytest.mark.parametrize("failure", [(1, ""), TimeoutError()])
def test_read_failure_can_fall_back(command, failure):
    command[1].append(failure)
    assert run(cli.run("list_issues", {"owner": "org", "repo": "project"}, token="test", timeout=5)) is None


@pytest.mark.parametrize("failure", [(1, ""), (1, "HTTP/2.0 502 Bad Gateway\n\n{}"), TimeoutError(), BrokenPipeError()])
def test_ambiguous_write_is_never_replayed(command, failure):
    command[1].append(failure)
    result = run(cli.run("create_issue", {"owner": "org", "repo": "project", "title": "Test"}, token="test", timeout=5))
    assert "outcome is unknown" in result and "MCP was not called" in result


def test_definite_rejected_write_can_fall_back(command):
    command[1].append((1, "HTTP/2.0 403 Forbidden\n\n{}"))
    assert run(cli.run("create_issue", {"owner": "org", "repo": "project", "title": "Test"}, token="test", timeout=5)) is None


def test_secret_is_read_from_local_cli_without_remote_auth_probe(command):
    command[1].append((0, "credential-value\n"))
    assert run(cli.credential("", timeout=5)) == "credential-value"
    assert command[0][0][1] == ["auth", "token", "--hostname", "github.com"]


def test_existing_credential_is_reused_without_cli_probe(command):
    assert run(cli.credential("configured", timeout=5)) == "configured"
    assert command[0] == []


def test_file_content_matches_cli_rest_contract():
    method, path, body = cli.request_plan("create_or_update_file", {"owner": "org", "repo": "project", "path": "notes/a.md", "message": "Update", "content": "Hi"})
    assert method == "PUT" and path.endswith("/contents/notes/a.md")
    assert base64.b64decode(body["content"]) == b"Hi"


def test_permissions_are_checked_before_either_transport(monkeypatch):
    async def forbidden(*args, **kwargs):
        raise AssertionError("Transport executed before write authorization")
    monkeypatch.setattr(github, "cli_run", forbidden)
    monkeypatch.setattr(github, "_writes_allowed", lambda: False)
    assert "requires GITHUB_MCP_ALLOW_WRITES" in run(github.run_tool_async({"action": "create_issue", "title": "No"}))


def test_successful_cli_never_starts_mcp(monkeypatch):
    monkeypatch.setattr(github, "get_settings", lambda: SimpleNamespace(mcp_timeout_seconds=5))
    monkeypatch.setattr(github, "_github_token", lambda: "test")
    async def success(*args, **kwargs):
        return '{"id":1}'
    monkeypatch.setattr(github, "cli_run", success)
    monkeypatch.setattr(github, "streamablehttp_client", lambda *args, **kwargs: pytest.fail("MCP started"))
    assert run(github.run_tool_async({"action": "get_issue", "owner": "org", "repo": "project", "issue_number": 1})) == '{"id":1}'


def test_disabled_plugin_blocks_both_transports(monkeypatch):
    from contextlib import nullcontext
    monkeypatch.setattr(github, "get_plugin_registry", lambda: SimpleNamespace(read_snapshot=nullcontext, contains=lambda _: True, is_enabled=lambda _: False))
    async def forbidden(*args, **kwargs):
        raise AssertionError("Disabled GitHub reached a transport")
    monkeypatch.setattr(github, "cli_run", forbidden)
    assert "disabled" in run(github.run_tool_async({"action": "search_repositories", "query": "test"}))


def test_list_results_keep_only_readable_fields():
    import json
    from agent.plugins.github_mcp import compact_collection
    pull = {"number": 7, "title": "Fix", "state": "open", "user": {"login": "me", "avatar_url": "x"},
            "html_url": "https://github.com/me/r/pull/7", "head": {"ref": "fix", "repo": {"big": "x" * 5000}},
            "base": {"ref": "main"}, "body": "word " * 400, "_links": {"self": "x"}}
    compact = json.loads(compact_collection(json.dumps([pull])))[0]
    assert compact["author"] == "me" and compact["branch"] == "fix" and compact["kind"] == "pull_request"
    assert "_links" not in compact and len(compact["body"]) <= 301
    searched = json.loads(compact_collection(json.dumps({"total_count": 1, "items": [
        {"full_name": "o/r", "stargazers_count": 3, "owner": {"login": "o"}, "license": {"spdx_id": "MIT"}}]})))
    assert searched["items"][0] == {"full_name": "o/r", "stargazers_count": 3, "license": "MIT"}
    single = json.dumps({"number": 7, "title": "Fix", "body": "full"})
    assert compact_collection(single) == single


def test_list_sort_and_page_size_reach_the_cli():
    method, path, _ = cli.request_plan("list_pull_requests", {"owner": "o", "repo": "r", "state": "all",
                                                              "per_page": 5, "sort": "updated", "direction": "desc"})
    assert method == "GET" and "per_page=5" in path and "sort=updated" in path and "direction=desc" in path
