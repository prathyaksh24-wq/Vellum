"""Vellum's development history, from its git log, shipped with every release.

The installed app has no git checkout, so the release build writes the main line
of the repository's history (every commit and merged pull request since the first
commit) to change_history.json beside this file. harness_inspect's Changes
provider searches it, so Vellum can say what was added, removed or fixed in any
month, including the eras before its current interface (the Textual TUI, the
Tauri desktop app, the Obsidian vault, Kokoro and Moonshine voice).

    python -m agent.harness.history --write     # from backend/, run by the release build
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path
from typing import Any

HISTORY_FILE = Path(__file__).with_name("change_history.json")
_SEPARATOR = "\x1e"
_FIELD = "\x1f"
_MERGE = re.compile(r"^Merge pull request #(\d+) from \S+")
_AREAS = (
    ("design/Velllum/uploads/", "ui"), ("frontend/", "ui"), ("desktop/", "desktop app"),
    ("backend/agent/harness/", "harness"), ("plugins/", "plugins"), ("docs/", "docs"),
    ("backend/tests/", "tests"), (".github/", "ci"),
)


def _area(path: str) -> str:
    for prefix, name in _AREAS:
        if path.startswith(prefix):
            return name
    parts = path.split("/")
    if parts[:2] == ["backend", "agent"] and len(parts) > 3:
        return parts[2].replace("_", " ")
    return parts[0] if len(parts) > 1 else "repository"


def _git(root: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", check=True).stdout


def build(root: Path) -> list[dict[str, Any]]:
    """Every commit on the main line (HEAD and origin/main), newest first."""
    refs = ["HEAD"]
    if _git(root, "branch", "-r", "--list", "origin/main").strip():
        refs.append("origin/main")
    output = _git(root, "log", *refs, "--date=short", "--name-only",
                  f"--format={_SEPARATOR}%h{_FIELD}%ad{_FIELD}%s{_FIELD}%b{_FIELD}")
    entries = []
    for record in output.split(_SEPARATOR)[1:]:
        sha, date, subject, body, files = (record.split(_FIELD) + [""] * 5)[:5]
        entry: dict[str, Any] = {"date": date, "sha": sha, "subject": subject.strip()}
        merged = _MERGE.match(subject)
        if merged:
            title = next((line.strip() for line in body.splitlines() if line.strip()), "")
            entry.update(pr=int(merged[1]), subject=title or subject.strip())
        areas: dict[str, int] = {}
        for path in filter(None, (line.strip() for line in files.splitlines())):
            areas[_area(path)] = areas.get(_area(path), 0) + 1
        if areas:
            entry["areas"] = [name for name, _ in sorted(areas.items(), key=lambda item: -item[1])[:4]]
        entries.append(entry)
    return entries


def write(root: Path) -> int:
    entries = build(root)
    HISTORY_FILE.write_text(json.dumps(entries, ensure_ascii=False, separators=(",", ":")).replace("},{", "},\n{"),
                            encoding="utf-8")
    return len(entries)


def load() -> list[dict[str, Any]]:
    try:
        entries = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [entry for entry in entries if isinstance(entry, dict)]


def search(*, since: str = "", until: str = "", query: str = "", area: str = "",
           pull_requests_only: bool = False) -> list[dict[str, Any]]:
    """Commits in a date range whose subject or areas contain every query word."""
    words = [word for word in query.casefold().split() if word]
    area = area.casefold()
    found = []
    for entry in load():
        date = str(entry.get("date", ""))
        if (since and date < since) or (until and date > until):
            continue
        if pull_requests_only and "pr" not in entry:
            continue
        areas = [str(name).casefold() for name in entry.get("areas", [])]
        if area and area not in areas:
            continue
        text = (str(entry.get("subject", "")) + " " + " ".join(areas)).casefold()
        if all(word in text for word in words):
            found.append(entry)
    return found


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--write", action="store_true", help="Write change_history.json from the git log.")
    if parser.parse_args().write:
        repository = Path(__file__).resolve().parents[3]
        print(f"Recorded {write(repository)} commits in {HISTORY_FILE.name}.")
