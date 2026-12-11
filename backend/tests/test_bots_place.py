"""Bots Settings for every bot on This computer (agent.bots.place, agent.bots.this_computer)."""
import asyncio
import json
import random
from datetime import datetime, timezone

import pytest

from agent.bots import BotStore
from agent.bots import place as place_module
from agent.bots import this_computer
from agent.bots.place import DEFAULTS, PlaceError, PlaceStore, about_you_block, tidy_run_logs


@pytest.fixture
def settings(tmp_path, monkeypatch):
    store = PlaceStore(tmp_path / "data" / "bots" / "place.json")
    monkeypatch.setattr(place_module, "_store", store)
    monkeypatch.setattr(this_computer, "_root", lambda: tmp_path)
    return store


def test_defaults_match_openmausbot_and_changes_are_kept(settings):
    assert settings.get() == DEFAULTS
    assert DEFAULTS["limits"] == {"groupTurnMinutes": 5, "toolMinutes": 10, "parallel": 8, "keepWarm": False, "teammateSkills": "yes"}
    settings.patch({"limits": {"parallel": 3}, "profile": {"name": " Sam ", "email": "SAM@Example.com"}})
    again = PlaceStore(settings.path).get()
    assert again["limits"]["parallel"] == 3 and again["limits"]["toolMinutes"] == 10
    assert again["profile"]["name"] == "Sam" and again["profile"]["email"] == "sam@example.com"


@pytest.mark.parametrize("patch", [
    {"limits": {"parallel": 0}}, {"limits": {"toolMinutes": "10"}}, {"limits": {"teammateSkills": "maybe"}},
    {"newBots": {"effort": "max"}}, {"profile": {"email": "not-an-email"}}, {"profile": {"photo": "http://x/y.png"}},
    {"browser": {"socks5": "http://127.0.0.1:1080"}}, {"browser": {"closeAfter": 7}}, {"nope": {"x": 1}}, {"limits": {"nope": 1}},
])
def test_bad_values_are_refused_and_nothing_changes(settings, patch):
    with pytest.raises(PlaceError):
        settings.patch(patch)
    assert settings.get() == DEFAULTS


def test_every_bot_reads_about_you_and_the_rules(settings):
    assert about_you_block() == ""
    settings.patch({"profile": {"name": "Sam", "aboutMe": "I live in Pune and like short answers.", "rules": "Never book anything without asking."}})
    block = about_you_block()
    assert "name: Sam" in block and "Pune" in block and "Never book anything" in block and "own instructions win" in block
    from agent.bots.kit import bot_system_text
    text = bot_system_text({"id": "x", "name": "Pip", "memoryEnabled": False}, "")
    assert "Never book anything without asking." in text


def test_a_new_bot_starts_with_the_effort_for_new_bots(settings, tmp_path):
    bots = BotStore(tmp_path / "bots.json", clock=lambda: 1000.0, rng=random.Random(1))
    assert bots.create()["reasoning"] == "default"
    settings.patch({"newBots": {"effort": "high"}})
    assert bots.create()["reasoning"] == "high"


def test_limits_feed_the_tool_and_group_turn_timeouts(settings):
    settings.patch({"limits": {"toolMinutes": 2, "groupTurnMinutes": 7}})
    assert place_module.tool_seconds() == 120 and place_module.group_turn_seconds() == 420


def test_event_log_cleanup_drops_only_finished_run_logs(settings):
    day = 86_400_000
    now = 100 * day
    runs = [{"id": "old", "routineId": "r", "finishedAt": now - 40 * day}, {"id": "going", "routineId": "r", "createdAt": now - 40 * day},
            {"id": "new", "routineId": "r", "finishedAt": now - day}]
    assert tidy_run_logs(runs, now) == runs  # both switches off
    settings.patch({"data": {"deleteOldLogs": True}})
    assert [r["id"] for r in tidy_run_logs(runs, now)] == ["going", "new"]
    settings.patch({"data": {"deleteOldLogs": False, "limitLogs": True}})
    many = [{"id": str(i), "routineId": "r", "finishedAt": now - i} for i in range(60)]
    kept = tidy_run_logs(many, now)
    assert len(kept) == 50 and kept[0]["id"] == "0"


def test_parallel_threads_make_a_third_thread_wait(settings):
    settings.patch({"limits": {"parallel": 2}})
    slots = this_computer.ThreadSlots(lambda: place_module.place()["limits"]["parallel"])
    release = asyncio.Event()

    async def reply(text):
        await release.wait()
        yield text

    async def collect(thread):
        return [chunk async for chunk in slots.run("bot", thread, reply(thread))]

    async def main():
        one, two = asyncio.create_task(collect("a")), asyncio.create_task(collect("b"))
        await asyncio.sleep(0.05)
        three = asyncio.create_task(collect("c"))
        await asyncio.sleep(0.05)
        assert slots.busy("bot") == 2
        release.set()
        return await one, await two, await three

    one, two, three = asyncio.run(main())
    assert one == ["a"] and two == ["b"]
    assert three[0].startswith("event: status") and "free slot" in three[0] and three[-1] == "c"


def test_spending_adds_up_turns_by_provider_and_day(tmp_path):
    log = tmp_path / "audit.jsonl"
    now = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
    rows = [{"timestamp": "2026-12-10T10:00:00+00:00", "provider": "anthropic", "model": "anthropic/claude", "cost_usd": 0.5, "total_tokens": 100},
            {"timestamp": "2026-12-11T09:00:00+00:00", "provider": "ollama", "model": "ollama/gemma", "cost_usd": 0, "total_tokens": 50},
            {"timestamp": "2026-10-01T09:00:00+00:00", "provider": "openai", "cost_usd": 9, "total_tokens": 9}]
    log.write_text("\n".join(json.dumps(r) for r in rows) + "\nnot json\n", encoding="utf-8")
    data = this_computer.spending(30, log, now)
    assert data["turns"] == 2 and data["cost"] == 0.5 and data["tokens"] == 150
    assert [p["provider"] for p in data["providers"]] == ["Anthropic", "On this computer"]
    assert data["daily"][-1] == {"date": "2026-12-11", "cost": 0.0, "tokens": 50} and len(data["daily"]) == 31


def test_backup_round_trip_needs_the_password_and_keeps_what_was_there(settings, tmp_path):
    (tmp_path / "data" / "bots" / "pip").mkdir(parents=True)
    (tmp_path / "data" / "bots" / "pip" / "MEMORY.md").write_text("likes tea", encoding="utf-8")
    (tmp_path / "data" / "bots.json").write_text('{"bots": []}', encoding="utf-8")
    blob = this_computer.export_backup("correct horse")
    assert b"likes tea" not in blob
    with pytest.raises(ValueError, match="at least 8"):
        this_computer.export_backup("short")
    with pytest.raises(ValueError, match="password"):
        this_computer.import_backup(blob, "wrong password")
    (tmp_path / "data" / "bots" / "pip" / "MEMORY.md").write_text("changed", encoding="utf-8")
    result = this_computer.import_backup(blob, "correct horse")
    assert (tmp_path / "data" / "bots" / "pip" / "MEMORY.md").read_text(encoding="utf-8") == "likes tea"
    assert result["restored"] >= 2
    kept = list((tmp_path / "data").glob("bots.before-import-*"))
    assert kept and (kept[0] / "bots" / "pip" / "MEMORY.md").read_text(encoding="utf-8") == "changed"
    with pytest.raises(ValueError, match="isn't a Vellum bots backup"):
        this_computer.import_backup(b"PK\x03\x04junk", "correct horse")


def test_keep_awake_turns_on_and_off():
    keeper = this_computer.KeepAwake()
    assert keeper.set(True) is True or keeper.error
    assert keeper.set(False) is False


def test_vellum_can_read_and_change_bots_settings_through_app_actions(settings):
    from agent.app_actions.bots import BotActionError, bot_action_definitions, execute_bot_action
    ids = {action.id for action in bot_action_definitions()}
    assert {"bots.settings.get", "bots.settings.update"} <= ids
    result = execute_bot_action("bots.settings.update", {"settings": {"limits": {"parallel": 4}, "profile": {"rules": "Be brief."}}}, None)
    assert result["changed"] and settings.get()["limits"]["parallel"] == 4
    read = execute_bot_action("bots.settings.get", {}, None)
    assert read["settings"]["profile"]["rules"] == "Be brief." and read["settings"]["profile"]["photo"] is False
    with pytest.raises(BotActionError):
        execute_bot_action("bots.settings.update", {"settings": {"limits": {"parallel": 99}}}, None)
