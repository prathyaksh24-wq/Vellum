"""Bring skills and MCP servers from Claude Code and Codex into Vellum.

Skills are copied into Vellum's own skills through the skill hub, so they get the same security scan,
lock entry and on/off switch as any other installed skill; the app's files are never changed.

MCP servers stay where the app keeps them. Vellum records which ones the user brought in and reads
their settings from the app's config each time (a plugin source), so keys in that config are never
copied into Vellum and edits made in the app carry over. Their tools then work like any plugin's MCP
tools, with Vellum's approvals for anything that changes things. Approach after OpenMausBot (Apache-2.0).
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import tomllib
from pathlib import Path
from typing import Any

from agent.cli_engines.detect import NAMES, _read_json, home
from agent.plugins.sources import PluginSourceRecord

SKILL_FILE_LIMIT = 2_000_000
SKILL_FILE_COUNT = 200
_lock = threading.Lock()
_FRONTMATTER = re.compile(r"^---\s*\n(.*?)\n---", re.S)
PLUGIN_IDS = {"claude": "claude-code-mcp", "codex": "codex-mcp"}


class ImportError_(ValueError):
    pass


# ---------- skills ----------
def skill_roots(engine: str) -> list[Path]:
    h = home()
    if engine == "claude":
        return [h / ".claude" / "skills"]
    codex_home = Path(os.environ.get("CODEX_HOME") or h / ".codex")
    return [codex_home / "skills", h / ".agents" / "skills"]


def _frontmatter(text: str) -> dict[str, str]:
    match = _FRONTMATTER.match(text.lstrip("﻿"))
    fields: dict[str, str] = {}
    block: str | None = None  # a "key: >" or "key: |" value continues on the indented lines below
    for line in (match.group(1) if match else "").splitlines():
        if block and line[:1] in (" ", "\t"):
            fields[block] = (fields[block] + " " + line.strip()).strip()
            continue
        block = None
        key, sep, value = line.partition(":")
        if sep and not line.startswith((" ", "\t")):
            value = value.strip()
            if value in (">", "|", ">-", "|-", ">+", "|+"):
                block, value = key.strip(), ""
            fields[key.strip()] = value.strip("'\"")
    return fields


def app_skills(engine: str) -> list[dict[str, Any]]:
    """Skills the app has: name, description and folder. Hidden and system folders are left out."""
    found: dict[str, dict[str, Any]] = {}
    for root in skill_roots(engine):
        if not root.is_dir():
            continue
        for folder in sorted(root.iterdir()):
            skill_md = folder / "SKILL.md"
            if folder.name.startswith(".") or not skill_md.is_file():
                continue
            try:
                meta = _frontmatter(skill_md.read_text(encoding="utf-8", errors="replace"))
            except OSError:
                continue
            name = meta.get("name") or folder.name
            found.setdefault(name, {"name": name, "description": meta.get("description", "")[:300], "path": str(folder)})
    return sorted(found.values(), key=lambda item: item["name"].casefold())


class AppSkillSource:
    """Skill hub source for a skill folder of Claude Code or Codex: identifier "<engine>-app/<name>"."""

    source_id = "app"
    searchable = False

    def matches(self, identifier: str) -> bool:
        return identifier.startswith(("claude-app/", "codex-app/"))

    def search(self, *_args, **_kwargs) -> list[dict[str, Any]]:
        return []

    def fetch(self, identifier: str):
        from agent.skills.hub_models import HubSkillBundle
        prefix, _, name = identifier.partition("/")
        engine = prefix.removesuffix("-app")
        skill = next((item for item in app_skills(engine) if item["name"] == name), None)
        if skill is None:
            raise ImportError_(f"{NAMES.get(engine, engine)} doesn't have a skill called {name}.")
        root = Path(skill["path"])
        files: dict[str, str | bytes] = {}
        total = 0
        for path in sorted(root.rglob("*")):
            if not path.is_file() or any(part.startswith(".") for part in path.relative_to(root).parts):
                continue
            total += path.stat().st_size
            if total > SKILL_FILE_LIMIT or len(files) >= SKILL_FILE_COUNT:
                raise ImportError_(f"{name} is too large to bring in.")
            data = path.read_bytes()
            try:
                files[path.relative_to(root).as_posix()] = data.decode("utf-8")
            except UnicodeDecodeError:
                files[path.relative_to(root).as_posix()] = data
        return HubSkillBundle(name, skill["description"], f"{engine}-app", identifier, "local", files,
                              {"source_path": str(root)})


def import_skill(engine: str, name: str, *, skills_root: Path | None = None) -> dict[str, Any]:
    from agent.skills.hub import SkillHub, SkillHubError
    from agent.tools.skill_hub import SKILLS_PATH
    hub = SkillHub(skills_root or SKILLS_PATH, sources=[AppSkillSource()])
    try:
        return hub.install(f"{engine}-app/{name}", confirm=True)
    except ImportError_:
        raise  # already written for the person
    except SkillHubError as exc:
        # Only known outcomes are worded for the person; anything else is logged, not shown.
        detail = str(exc)
        if detail.startswith("skill already exists"):
            message = f"You already have a skill called {name}."
        elif "dangerous" in detail:
            message = f"{name} wasn't brought in: Vellum's safety check flagged it as dangerous."
        else:
            logging.getLogger(__name__).warning("Couldn't bring in skill %s: %s", name, detail)
            message = f"{name} couldn't be brought in. Its SKILL.md may be invalid."
        raise ImportError_(message) from None


def vellum_skill_names(skills_root: Path | None = None) -> set[str]:
    """Names of skills Vellum already has, so the list can say which are in."""
    from agent.tools.skill_hub import SKILLS_PATH
    packages = (skills_root or SKILLS_PATH) / "packages"
    names: set[str] = set()
    if packages.is_dir():
        for skill_md in packages.glob("*/*/SKILL.md"):
            try:
                names.add(_frontmatter(skill_md.read_text(encoding="utf-8", errors="replace")).get("name") or skill_md.parent.name)
            except OSError:
                continue
    return names


# ---------- MCP servers ----------
def _claude_servers() -> dict[str, dict[str, Any]]:
    raw = _read_json(home() / ".claude.json").get("mcpServers") or {}
    out = {}
    for name, value in raw.items() if isinstance(raw, dict) else ():
        if not isinstance(value, dict):
            continue
        kind = str(value.get("type") or ("http" if value.get("url") else "stdio"))
        out[str(name)] = {"transport": "http" if kind in ("http", "sse", "streamable-http") else "stdio",
                          "command": value.get("command"), "args": value.get("args") or [], "url": value.get("url"),
                          "env": value.get("env") or {}, "headers": value.get("headers") or {}, "cwd": value.get("cwd")}
    return out


def _codex_servers() -> dict[str, dict[str, Any]]:
    path = Path(os.environ.get("CODEX_HOME") or home() / ".codex") / "config.toml"
    try:
        raw = tomllib.loads(path.read_text(encoding="utf-8")).get("mcp_servers") or {}
    except (OSError, tomllib.TOMLDecodeError):
        return {}
    out = {}
    for name, value in raw.items() if isinstance(raw, dict) else ():
        if not isinstance(value, dict) or value.get("enabled") is False:
            continue
        env = dict(value.get("env") or {})
        for variable in value.get("env_vars") or []:  # names Codex passes through from the environment
            env.setdefault(str(variable), "${%s}" % variable)
        headers = dict(value.get("http_headers") or {})
        if value.get("bearer_token_env_var"):
            variable = str(value["bearer_token_env_var"])
            token = os.environ.get(variable)
            # Read at connect time, held in memory only; unset shows as a missing key.
            headers["Authorization"] = f"Bearer {token}" if token else "${%s}" % variable
        out[str(name)] = {"transport": "http" if value.get("url") else "stdio", "command": value.get("command"),
                          "args": value.get("args") or [], "url": value.get("url"), "env": env, "headers": headers,
                          "cwd": value.get("cwd")}
    return out


def app_mcp_servers(engine: str) -> dict[str, dict[str, Any]]:
    return _claude_servers() if engine == "claude" else _codex_servers()


def public_server(name: str, server: dict[str, Any]) -> dict[str, Any]:
    """What the list shows: never env values or headers, which can hold keys."""
    command = str(server.get("command") or "")
    return {"name": name, "transport": server["transport"],
            "target": server.get("url") if server["transport"] == "http" else Path(command).name if command else "",
            "needs_keys": sorted(server.get("env") or {})}


def _state_path() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root() / "data" / "engines" / "imported_mcp.json"


def imported_names(engine: str, path: Path | None = None) -> list[str]:
    try:
        data = json.loads((path or _state_path()).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    names = data.get(engine) if isinstance(data, dict) else None
    return [str(name) for name in names] if isinstance(names, list) else []


def set_mcp_imported(engine: str, name: str, imported: bool, path: Path | None = None) -> list[str]:
    if imported and name not in app_mcp_servers(engine):
        raise ImportError_(f"{NAMES.get(engine, engine)} doesn't have an MCP server called {name}.")
    target = path or _state_path()
    with _lock:
        try:
            data = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        names = [n for n in (data.get(engine) or []) if n != name]
        if imported:
            names.append(name)
        data[engine] = names
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
        os.replace(tmp, target)
    _refresh_plugins()
    return names


def _refresh_plugins() -> None:
    try:
        from agent.plugins.registry import get_plugin_registry
        get_plugin_registry()._source_records_cache = None
    except Exception:  # noqa: BLE001 - the next registry read picks the change up
        pass


def _connector(name: str, server: dict[str, Any]) -> tuple[Path, dict[str, Any]]:
    """A plugin MCP declaration. An absolute command path becomes the connector's root, so the
    plugin runtime's own path checks accept it without allowing anything outside that folder."""
    declaration = {"name": name, "env": server.get("env") or {}, "headers": server.get("headers") or {}}
    if server["transport"] == "http":
        return home(), {**declaration, "url": server.get("url")}
    command = str(server.get("command") or "")
    root = Path(command).parent if Path(command).is_absolute() else home()
    return root, {**declaration, "command": command, "args": [str(arg) for arg in server.get("args") or []]}


class ImportedMcpSource:
    """Plugin source with one plugin per app, holding the MCP servers the user brought in."""

    def __init__(self, state_path: Path | None = None):
        self.state_path = state_path

    def discover(self) -> list[PluginSourceRecord]:
        records = []
        for engine, plugin_id in PLUGIN_IDS.items():
            servers = app_mcp_servers(engine)
            chosen = [name for name in imported_names(engine, self.state_path) if name in servers]
            if not chosen:
                continue
            # One record per root: the runtime resolves each connector against its record's root.
            by_root: dict[Path, list[dict[str, Any]]] = {}
            for name in chosen:
                root, declaration = _connector(name, servers[name])
                by_root.setdefault(root, []).append(declaration)
            for index, (root, connectors) in enumerate(sorted(by_root.items(), key=lambda item: str(item[0]))):
                records.append(PluginSourceRecord(
                    id=plugin_id if index == 0 else f"{plugin_id}-{index + 1}",
                    name=f"From {'Claude Code' if engine == 'claude' else 'Codex'}",
                    version="local", description=f"MCP servers brought in from {'Claude Code' if engine == 'claude' else 'Codex'} on this computer.",
                    category="Developer tools", developer="You", source="imported_app_mcp", root=root,
                    mcp_connectors=connectors, capabilities=["MCP"], provenance={"engine": engine}))
        return records
