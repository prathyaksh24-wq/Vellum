from agent.app_actions.models import AppActionContext
from agent.app_actions.settings_runtime import DEVICE_SETTINGS_UPDATE_ACTION_ID, SettingsRuntimeActionService
from agent.telemetry import product
from agent.telemetry.turn_audit import TurnAudit


def test_telemetry_off_records_nothing_and_drops_the_queue(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(product, "REPO_ROOT", tmp_path)
    product.set_level("minimal")
    assert product.record_turn(
        model="gemma",
        provider="local",
        outcome="completed",
        prompt_tokens=4,
        completion_tokens=6,
        duration_ms=12,
    )
    assert product.status()["event_count"] >= 1
    product.set_level("off")
    assert product.status()["event_count"] == 0
    assert product.record_turn(
        model="gemma",
        provider="local",
        outcome="completed",
        prompt_tokens=4,
        completion_tokens=6,
        duration_ms=12,
    ) is False


def test_minimal_hides_custom_model_names_and_full_keeps_diagnostics(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(product, "REPO_ROOT", tmp_path)
    product.set_level("minimal")
    product.record_turn(
        model="cli/codex/private-lab",
        provider="account",
        outcome="completed",
        prompt_tokens=3,
        completion_tokens=5,
        duration_ms=20,
        first_token_ms=8,
        tools_called=["read_file"],
    )
    minimal = product.status()
    turn = next(item for item in minimal["events"] if item["event"] == "turn.completed")
    assert turn["fields"]["model"] == "custom:cli"
    assert all(item["event"] != "turn.diagnostics" for item in minimal["events"])
    product.record_turn(
        model="ollama/qwen3.5:9b",
        provider="ollama",
        outcome="completed",
        prompt_tokens=3,
        completion_tokens=5,
        duration_ms=20,
    )
    catalog_turn = next(
        item for item in product.status()["events"]
        if item["event"] == "turn.completed" and item["fields"]["provider"] == "ollama"
    )
    assert catalog_turn["fields"]["model"] == "ollama/qwen3.5:9b"

    product.set_level("full")
    product.record_turn(
        model="cli/codex/private-lab",
        provider="account",
        outcome="completed",
        prompt_tokens=3,
        completion_tokens=5,
        duration_ms=20,
        first_token_ms=8,
        tools_called=["read_file"],
    )
    full = product.status()
    diagnostic = next(item for item in full["events"] if item["event"] == "turn.diagnostics")
    assert diagnostic["fields"]["tool_count"] == 1
    assert "prompt" not in diagnostic["fields"]


def test_turn_audit_writes_product_telemetry_when_enabled(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(product, "REPO_ROOT", tmp_path)
    product.set_level("minimal")
    audit = TurnAudit(thread_id="thread-1", model="gemma", provider="local", privacy_class="GREEN", path=tmp_path / "audit.jsonl")
    audit.observe_usage({"input_tokens": 2, "output_tokens": 3})
    assert audit.finalize("completed")
    events = product.status()["events"]
    assert any(item["event"] == "turn.completed" and item["fields"]["completion_tokens"] == 3 for item in events)
    assert "thread-1" not in str(events)


def test_status_skips_malformed_event_lines(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(product, "REPO_ROOT", tmp_path)
    product.set_level("minimal")
    path = tmp_path / "data" / "memory" / "product_telemetry.jsonl"
    path.write_text(
        '{"timestamp":"2026-12-28T00:00:00+00:00","event":"turn.completed","level":"minimal","fields":{"model":"gemma"}}\n'
        "not-json\n"
        '{"event":"turn.completed"}\n'
        '{"timestamp":"2026-12-28T00:00:01+00:00","event":"turn.completed","level":"off","fields":{}}\n',
        encoding="utf-8",
    )
    status = product.status()
    assert status["event_count"] == 1
    assert status["events"][0]["fields"]["model"] == "gemma"
    assert status["sent_off_device"] is False


def test_general_settings_save_telemetry_level(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(product, "REPO_ROOT", tmp_path)
    result = SettingsRuntimeActionService(
        memory_store_provider=lambda: None,
        memory_creator=lambda **values: None,
        provider_registry_provider=lambda: None,
        routing_runtime_provider=lambda: None,
        credential_writer=lambda provider, secret: None,
        memory_dreaming_runner=lambda: {},
        conversation_memory_importer=lambda limit: {},
    ).execute(
        DEVICE_SETTINGS_UPDATE_ACTION_ID,
        {"patch": {"general": {"telemetry_level": "minimal"}}},
        AppActionContext(source="ui", device_id="local-device"),
    )
    assert result["device_settings_patch"]["values"]["general"]["telemetry_level"] == "minimal"
    assert product.current_level() == "minimal"
    assert product.status()["events"][0]["event"] == "telemetry.level"
