"""Settings › AI: providers that run through your own account's app (Grok, Kimi, Cursor, Antigravity,
Mistral Vibe) and keys for other services. Nothing here installs real software or reaches the network."""
from __future__ import annotations

import hashlib
import io
import json
import subprocess
import zipfile
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from agent.cli_engines import providers
from agent.llm import service_keys


@pytest.fixture()
def machine(tmp_path, monkeypatch):
    """An empty home folder and workspace, with nothing on PATH."""
    home = tmp_path / "home"
    home.mkdir()
    workspace = tmp_path / "ws"
    workspace.mkdir()
    monkeypatch.setenv("VELLUM_CLI_HOME", str(home))
    monkeypatch.setenv("VELLUM_WORKSPACE_ROOT", str(workspace))
    monkeypatch.setenv("LOCALAPPDATA", str(home / "AppData" / "Local"))
    monkeypatch.setenv("APPDATA", str(home / "AppData" / "Roaming"))
    monkeypatch.setattr(providers.shutil, "which", lambda name: None)
    monkeypatch.setattr(providers, "_version", lambda binary: "1.2.3")
    return SimpleNamespace(home=home, workspace=workspace)


def _exe(folder, name):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / (name + (".exe" if providers.WINDOWS else ""))
    path.write_text("")
    return path


def test_a_provider_is_missing_installed_or_ready_by_its_own_files(machine):
    assert providers.detect("kimi")["status"] == "missing"
    _exe(machine.home / ".kimi-code" / "bin", "kimi")
    found = providers.detect("kimi")
    assert found["status"] == "installed" and found["version"] == "1.2.3" and found["signed_in"] is False
    (machine.home / ".kimi-code" / "credentials").mkdir(parents=True)
    (machine.home / ".kimi-code" / "credentials" / "kimi-code.json").write_text("{}")
    assert providers.detect("kimi")["status"] == "ready"


def test_cursor_without_a_known_sign_in_file_stays_installed_not_ready(machine):
    _exe(machine.home / "AppData" / "Local" / "cursor-agent", "cursor-agent")
    found = providers.detect("cursor")
    assert found["status"] == "installed" and found["sign_in_known"] is False


def test_install_here_runs_the_providers_own_installer_and_checks_it_is_found(machine, monkeypatch):
    monkeypatch.setattr(providers, "WINDOWS", True)
    calls = []

    def run(argv, **kwargs):
        calls.append(argv)
        _exe(machine.home / ".kimi-code" / "bin", "kimi")
        return SimpleNamespace(returncode=0, stdout="done", stderr="")
    result = providers.install("kimi", run=run)
    assert result["ok"] is True and result["message"] == "Installation verified. Sign in if requested."
    assert calls[0][-1] == "irm https://code.kimi.com/kimi-code/install.ps1 | iex"


def test_install_reports_a_failed_or_unfinished_installer(machine, monkeypatch):
    monkeypatch.setattr(providers, "WINDOWS", True)
    failed = providers.install("cursor", run=lambda argv, **kw: SimpleNamespace(returncode=1, stdout="", stderr="network down"))
    assert failed["ok"] is False and failed["message"] == "network down"
    quiet = providers.install("cursor", run=lambda argv, **kw: SimpleNamespace(returncode=0, stdout="", stderr=""))
    assert quiet["ok"] is False and "isn't on this app's PATH" in quiet["message"]

    def slow(argv, **kw):
        raise subprocess.TimeoutExpired(argv, 900)
    assert providers.install("cursor", run=slow)["message"] == "The installer took longer than 15 minutes."


def test_grok_and_antigravity_have_no_windows_installer_so_they_send_you_to_the_guide(machine, monkeypatch):
    monkeypatch.setattr(providers, "WINDOWS", True)
    for provider in ("grok", "antigravity"):
        assert providers.detect(provider)["install"]["here"] is False
        result = providers.install(provider, run=lambda *a, **k: pytest.fail("must not run anything"))
        assert result["ok"] is False and "setup guide" in result["message"]


def _zip(name, body=b"binary"):
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr(f"vibe/{name}", body)
    return buffer.getvalue()


def test_mistral_vibe_is_a_pinned_download_that_must_match_its_checksum(machine, monkeypatch):
    data = _zip("vibe-acp.exe")
    asset = {"url": "https://example.invalid/vibe.zip", "executable": "vibe-acp.exe", "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    monkeypatch.setattr(providers, "_standalone", lambda recipe: asset if recipe["name"] == "Mistral (Vibe)" else None)
    monkeypatch.setattr(providers, "WINDOWS", True)
    tampered = providers.install("mistral", fetch=lambda url: data + b"x")
    assert tampered["ok"] is False and "checksum" in tampered["message"]
    assert not (machine.workspace / "data" / "engines" / "mistral").exists()
    done = providers.install("mistral", fetch=lambda url: data)
    assert done["ok"] is True and done["provider"]["path"].endswith("vibe-acp.exe")


def test_set_cli_points_at_an_executable_and_clears_back_to_automatic(machine):
    with pytest.raises(ValueError):
        providers.set_cli_path("grok", str(machine.home / "nope.exe"))
    exe = _exe(machine.home / "tools", "my-grok")
    assert providers.set_cli_path("grok", str(exe))["path"] == str(exe)
    assert providers.set_cli_path("grok", "")["path"] is None


def test_open_terminal_runs_nothing_and_hands_back_the_command_to_paste(machine, monkeypatch):
    monkeypatch.setattr(providers, "WINDOWS", True)
    opened = []
    result = providers.open_terminal("kimi", "install", popen=lambda argv, **kw: opened.append(argv))
    assert result["command"] == "irm https://code.kimi.com/kimi-code/install.ps1 | iex"
    assert all("irm" not in part for part in opened[0])
    with pytest.raises(ValueError):
        providers.open_terminal("antigravity", "sign_in", popen=lambda *a, **k: None)


def test_keys_are_checked_against_their_own_provider_and_never_returned(machine, monkeypatch):
    secret = "sk-test-not-real"
    monkeypatch.setenv("GROQ_API_KEY", secret)
    seen = []

    def request(url, headers):
        seen.append((url, headers))
        return 200
    result = service_keys.check("groq", request=request, now=lambda: 5.0)
    assert result["check"] == {"state": "works", "checked_at": 5.0}
    assert seen == [("https://api.groq.com/openai/v1/models", {"Authorization": f"Bearer {secret}"})]
    assert service_keys.check("groq", request=lambda u, h: 401)["check"]["state"] == "rejected"
    assert service_keys.check("groq", request=lambda u, h: 503)["check"]["state"] == "unreachable"
    listing = service_keys.listing()
    assert secret not in json.dumps(listing) and secret not in (machine.workspace / "data" / "llm" / "key_checks.json").read_text()
    groq = next(k for k in listing["keys"] if k["id"] == "groq")
    assert groq["configured"] is True and groq["check"]["state"] == "unreachable"
    assert [s["id"] for s in listing["sections"]] == ["ai", "servers", "voice", "computers", "apps", "helpers"]


def test_a_cleared_key_drops_its_check(machine, monkeypatch):
    monkeypatch.setenv("ELEVENLABS_API_KEY", "x")
    service_keys.check("elevenlabs", request=lambda u, h: 200)
    monkeypatch.setenv("ELEVENLABS_API_KEY", "")
    assert service_keys.check("elevenlabs")["check"] is None
    assert "elevenlabs" not in json.loads((machine.workspace / "data" / "llm" / "key_checks.json").read_text())


def test_service_keys_save_and_clear_through_the_confirmed_credential_action():
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime
    from agent.app_actions.settings_runtime import SettingsRuntimeActionService
    written = []
    unused = lambda *a, **k: None  # noqa: E731 — the credential action needs none of these
    service = SettingsRuntimeActionService(credential_writer=lambda provider, secret: written.append((provider, secret)),
                                           memory_store_provider=unused, memory_creator=unused, provider_registry_provider=unused,
                                           routing_runtime_provider=unused, memory_dreaming_runner=unused, conversation_memory_importer=unused)
    runtime = AppActionRuntime(clock=lambda: datetime(2026, 12, 1, tzinfo=timezone.utc),
                               confirmation_token_factory=lambda: "tok", settings_runtime_handler=service.execute)
    context = AppActionContext(source="ui")
    for arguments, expected in (({"provider": "elevenlabs", "secret": "voice-key"}, ("elevenlabs", "voice-key")),
                                ({"provider": "elevenlabs", "clear": True}, ("elevenlabs", ""))):
        request = AppActionRequest(action_id="provider.credential.configure", arguments=arguments)
        review = runtime.dispatch(request, context)
        assert review.status == "confirmation_required" and not written[-1:] == [expected]
        assert runtime.confirm(review.confirmation.token, request, context).status == "applied"
        assert written[-1] == expected


def test_install_waits_for_the_users_yes_and_the_rest_do_not(machine, monkeypatch):
    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime
    runtime = AppActionRuntime()
    context = AppActionContext(source="nlp", invocation_conversation_id="chat-1")
    installed = []
    monkeypatch.setattr(providers, "install", lambda provider: installed.append(provider) or {"ok": True, "message": "Installation verified. Sign in if requested.", "provider": {"id": provider}})
    request = AppActionRequest(action_id="ai.providers.install", arguments={"provider": "Kimi"})
    review = runtime.dispatch(request, context)
    assert review.status == "confirmation_required" and installed == []
    assert "Install Kimi on this computer?" in review.message
    assert runtime.confirm(review.confirmation.token, request, context).status == "applied" and installed == ["kimi"]
    listed = runtime.dispatch(AppActionRequest(action_id="ai.providers.list", arguments={}), context)
    assert listed.status == "applied" and {p["id"] for p in listed.result["providers"]} == set(providers.PROVIDERS)
    assert runtime.dispatch(AppActionRequest(action_id="ai.providers.install", arguments={"provider": "nobody"}), context).status == "failed"
