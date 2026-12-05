"""Vellum knows its own interface and every change made to its harness."""

from __future__ import annotations

import json
import re

import pytest
import yaml


@pytest.fixture()
def live_harness(tmp_path, monkeypatch):
    from agent import harness as harness_module

    monkeypatch.setenv("VELLUM_HARNESS_DIR", str(tmp_path / "harness"))
    harness_module.reset_harness()
    yield harness_module.get_harness()
    harness_module.reset_harness()


def _inspect(query):
    from agent.tools.harness import harness_inspect

    return json.loads(harness_inspect(query))


def test_petdex_is_a_shipped_entry_the_agent_can_turn_off_and_back_on(live_harness):
    from agent.tools.harness import plugin_manager

    listed = json.loads(plugin_manager("list_plugins", limit=100))
    assert "ui-petdex" in json.dumps(listed)
    assert "@vellum/ui-petdex" in {e["name"] for e in live_harness.client_payload()["entries"]}

    live_harness.set_full_access(True)
    off = json.loads(plugin_manager("set_plugin", "ui-petdex", enabled=False))
    assert off["application"] == "applied"
    assert "@vellum/ui-petdex" not in {e["name"] for e in live_harness.client_payload()["entries"]}
    on = json.loads(plugin_manager("set_plugin", "ui-petdex", enabled=True))
    assert on["application"] == "applied"
    assert live_harness.is_active("ui-petdex")


def test_every_runtime_harness_change_is_journaled_and_inspectable(live_harness):
    from agent.tools.harness import plugin_manager

    live_harness.set_full_access(True)
    plugin_manager("set_plugin", "ui-petdex", enabled=False)

    changes = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                        "input": {"source": "runtime"}})
    newest = changes["runtime"][0]
    assert newest["reason"] == "set_plugin:ui-petdex"
    assert newest["turnedOff"] == ["ui-petdex"]
    assert "ui-petdex" in newest["summary"]
    assert any(entry["kind"] == "permissions" for entry in changes["runtime"])
    # Boot composition is not a change.
    assert all(entry.get("reason") != "boot" for entry in changes["runtime"])


def test_shipped_change_history_is_listed_newest_first_and_filterable(live_harness):
    changes = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                        "input": {"source": "shipped", "limit": 200}})
    dates = [entry["date"] for entry in changes["shipped"]]
    assert dates == sorted(dates, reverse=True)
    summaries = " ".join(entry["summary"] for entry in changes["shipped"])
    for fact in ("Bots mode", "Library", "Geist Serif", "coding mode", "ui-petdex"):
        assert fact.casefold() in summaries.casefold()
    modes = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                      "input": {"source": "shipped", "area": "modes"}})
    assert modes["shipped"] and {entry["area"] for entry in modes["shipped"]} == {"modes"}


def test_interface_change_history_is_well_formed():
    from agent.harness.builtins import INTERFACE_CHANGES

    entries = yaml.safe_load(INTERFACE_CHANGES.read_text(encoding="utf-8"))
    assert entries
    for entry in entries:
        assert set(entry) <= {"date", "area", "summary", "where", "removed"}, entry
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(entry["date"])), entry
        assert entry["area"] and entry["summary"].strip(), entry


def test_interface_is_described_from_the_live_page(live_harness):
    directory = _inspect(None)
    providers = {(p["platform"], p["provider"]) for p in directory["providers"]}
    assert {("client", "Interface"), ("host", "Changes")} <= providers

    live_harness.set_client_manifest({"slots": [], "theme": {}, "interface": {
        "navigationRail": ["Home", "Library", "Music", "Scheduled", "Plugins"],
        "features": {"app": {"petdex": {"on": True, "harnessEntry": "ui-petdex"}}},
    }})
    described = _inspect({"platform": "client", "provider": "Interface", "method": "describe"})
    assert "Library" in described["navigationRail"]
    assert described["features"]["app"]["petdex"]["harnessEntry"] == "ui-petdex"


def test_the_page_manifest_keeps_its_interface(live_harness):
    from agent.harness.api import ClientManifest

    manifest = ClientManifest.model_validate({"slots": [], "theme": {}, "interface": {"mode": "bots"}})
    assert manifest.model_dump()["interface"] == {"mode": "bots"}


def test_git_history_answers_what_changed_in_a_month_and_in_earlier_eras(live_harness):
    november = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                         "input": {"since": "2026-11-01", "until": "2026-11-30", "limit": 200}})
    assert november["historyTotal"] > 50
    assert all("2026-11-01" <= entry["date"] <= "2026-11-30" for entry in november["history"])
    assert all("2026-11-01" <= entry["date"] <= "2026-11-30" for entry in november["shipped"])
    assert "user's own work" in november["note"]
    merged = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                       "input": {"source": "history", "since": "2026-11-01", "until": "2026-11-30",
                                 "pullRequestsOnly": True}})
    assert merged["history"] and all("pr" in entry for entry in merged["history"])
    for word in ("tauri", "kokoro", "obsidian", "electron"):
        found = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                          "input": {"query": word, "limit": 200}})
        assert found["history"] or found["shipped"], word
    first = _inspect({"platform": "host", "provider": "Changes", "method": "listChanges",
                      "input": {"source": "history", "until": "2026-05-08"}})
    assert first["history"][-1]["subject"].startswith("Initial commit")


def test_shipped_history_covers_commits_and_pull_requests():
    from agent.harness import history

    entries = history.load()
    assert entries and entries[0]["date"] >= entries[-1]["date"]
    assert any(entry.get("pr") for entry in entries)


def test_history_file_is_rebuilt_from_git(tmp_path):
    import subprocess

    from agent.harness import history

    root = history.HISTORY_FILE.parents[3]
    shallow = subprocess.run(["git", "rev-parse", "--is-shallow-repository"], cwd=root,
                             capture_output=True, text=True).stdout.strip()
    if shallow != "false":
        pytest.skip("needs the full git history; CI checks out only the latest commit")
    entries = history.build(root)
    assert entries[0]["date"] >= entries[-1]["date"]
    assert any(entry.get("pr") for entry in entries)
    assert {"date", "sha", "subject"} <= set(entries[-1])
