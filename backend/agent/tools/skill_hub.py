from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from contextlib import contextmanager
import contextvars
from contextvars import ContextVar
import json
import os
from pathlib import Path
import time
from typing import Any
import uuid

from langchain_core.tools import tool
import yaml

from agent.skills import FilesystemSkillBackend, SkillConfigStore, SkillHub, SkillHubError, SkillMutationCoordinator, SkillMutationError, SkillRegistry, TapsManager, bundle_content_hash, create_skill_source_router
from agent.skills.runtime import SKILLS_PATH


_HUB: SkillHub | None = None
_TAPS: TapsManager | None = None
_MUTATIONS: SkillMutationCoordinator | None = None


def _hub() -> SkillHub:
    global _HUB
    if _HUB is None:
        _HUB = SkillHub(SKILLS_PATH, sources=create_skill_source_router(skills_root=SKILLS_PATH))
    return _HUB


def _taps() -> TapsManager:
    global _TAPS
    if _TAPS is None:
        _TAPS = TapsManager(SKILLS_PATH)
    return _TAPS


def _mutations() -> SkillMutationCoordinator:
    global _MUTATIONS
    hub = _hub()
    if _MUTATIONS is None or _MUTATIONS.root != hub.root:
        _MUTATIONS = SkillMutationCoordinator(hub.root, backend=FilesystemSkillBackend(hub.root, source_resolver=hub._source_for))
    return _MUTATIONS


def _stage_bundle(action: str, identifier: str, *, category: str, force: bool, idempotency_key: str | None = None) -> dict:
    hub = _hub()
    identifier = hub.canonical(identifier)
    inspected = hub.inspect(identifier)
    if inspected["scan_verdict"] == "dangerous":
        raise SkillHubError("dangerous verdict cannot be approved")
    if inspected["scan_verdict"] == "caution" and not force:
        raise SkillHubError("community caution requires force")
    bundle = hub._source_for(identifier).fetch(identifier)
    if bundle_content_hash(bundle) != inspected["content_hash"]:
        # The cached inspection no longer describes upstream. Force the next
        # staging attempt to rescan the new package instead of replaying a
        # stale hash mismatch forever.
        hub._inspect_cache.pop(identifier, None)
        raise SkillHubError("upstream package changed during inspection")
    files = {}
    for path, content in bundle.files.items():
        if isinstance(content, bytes):
            try:
                content = content.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise SkillHubError("remote skill packages must contain text files") from exc
        files[path] = content
    return _mutations().submit(
        action,
        bundle_name=bundle.name,
        description=bundle.description,
        source=bundle.source,
        identifier=bundle.identifier,
        trust_level=bundle.trust_level,
        files=files,
        metadata=bundle.metadata,
        category=category,
        force=force,
        inspected_hash=inspected["content_hash"],
        verify_upstream=True,
        origin="hub",
        gist=f"{action.replace('_', ' ')} {bundle.name} from {bundle.source}",
        idempotency_key=idempotency_key,
    )


# The install the user asked for in the current chat turn. Only that request lets
# install_now apply a package without a separate review.
_USER_INSTALL: ContextVar[Any] = ContextVar("vellum_user_skill_install", default=None)
INSTALL_DEADLINE_SECONDS = 45.0
SEARCH_DEADLINE_SECONDS = 8.0


@contextmanager
def user_install_request(request):
    token = _USER_INSTALL.set(request)
    try:
        yield
    finally:
        _USER_INSTALL.reset(token)


def _installed_names(root: Path) -> set[str]:
    packages = root / "packages"
    names = {path.parent.name for path in packages.rglob("SKILL.md")} if packages.exists() else set()
    if root == SKILLS_PATH:
        from agent.skills.runtime import get_skill_registry
        try:
            names |= {entry.name for entry in get_skill_registry().list_skills(include_unavailable=True)}
        except (OSError, ValueError, RuntimeError):
            pass
    return names


def _github_for(hub: SkillHub):
    from agent.skills.hub_sources import GitHubSource
    for source in hub.sources:
        if isinstance(source, GitHubSource):
            return source
        nested = getattr(source, "github", None)
        if isinstance(nested, GitHubSource):
            return nested
    return None


def _choice(item: dict) -> dict:
    return {"name": item.get("name"), "identifier": item.get("identifier"),
            "repository_url": item.get("repository_url"), "installs": item.get("installs") or item.get("downloads")}


def _resolve_install(identifier: str, name: str) -> tuple[str, list[dict]]:
    """One hub identifier for the request, or the choices when it is ambiguous."""
    from agent.skills.hub import search_popularity, search_relevance
    from agent.skills.hub_sources import match_skill_path, skill_slug
    from agent.skills.intake import normalize_hub_identifier

    hub = _hub()
    if identifier:
        identifier = normalize_hub_identifier(identifier)
        parts = identifier.split("/")
        if parts[0] == "github" and len(parts) >= 3:
            github = _github_for(hub)
            owner, repo, path = parts[1], parts[2], "/".join(parts[3:])
            if github is not None and not path:
                if name:
                    return f"skills-sh/{owner}/{repo}/{skill_slug(name)}", []
                paths = github.skill_paths(owner, repo)
                if not paths:
                    raise SkillHubError(f"{owner}/{repo} has no SKILL.md")
                distinct = list(dict.fromkeys(p.rsplit("/", 1)[-1] or repo for p in paths))
                if len(distinct) == 1:
                    chosen = match_skill_path(paths, distinct[0])
                    chosen = paths[0] if chosen is None else chosen
                    return f"github/{owner}/{repo}/{chosen or 'SKILL.md'}", []
                return "", [{"name": p.rsplit("/", 1)[-1] or repo, "identifier": f"github/{owner}/{repo}/{p or 'SKILL.md'}"}
                            for p in paths[:8]]
            if github is not None and path and name and not github.has_skill(owner, repo, path):
                inside = [p for p in github.skill_paths(owner, repo) if p.startswith(path.strip("/") + "/")]
                chosen = match_skill_path(inside, name)
                if chosen:
                    return f"github/{owner}/{repo}/{chosen}", []
        return identifier, []

    from agent.skills.privacy import SkillPrivacyGate
    query = SkillPrivacyGate.marketplace_query(name).strip()
    if not query or "[" in query:
        raise SkillHubError("the skill name could not be searched safely; paste the skill's link instead")
    results = hub.search(skill_slug(query), limit=40, timeout=SEARCH_DEADLINE_SECONDS)
    # Only packages the hub can actually fetch.
    results = [row for row in results if row.get("source") != "official"
               and not (str(row.get("identifier", "")).startswith("skillsmp/") and not str(row["identifier"]).startswith("skillsmp/github/"))]
    if not results:
        health = [row for source_id, row in hub.last_search_health.items()
                  if row.get("searchable") and source_id not in {"official", "marketplaces"}]
        if health and all(row.get("status") == "error" for row in health):
            raise SkillHubError(f"the skill marketplaces could not be reached ({health[0].get('error')})")
        raise SkillHubError(f"no skill named '{name}' was found on the skill marketplaces")
    exact = [row for row in results if search_relevance(row, query) == 3]
    if exact:
        best = exact[0]
        rivals = [row for row in exact[1:] if search_popularity(row) * 5 > search_popularity(best)
                  and row.get("trust_level") == best.get("trust_level") and row.get("source") == best.get("source")]
        if rivals and search_popularity(best) > 0:
            return "", [_choice(row) for row in [best, *rivals][:5]]
        return str(best["identifier"]), []
    close = [row for row in results if search_relevance(row, query) == 2]
    if len({skill_slug(row["name"]) for row in close}) == 1:
        return str(close[0]["identifier"]), []
    return "", [_choice(row) for row in (close or results)[:5]]


def _bounded(work, deadline: float):
    pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="skill-install")
    future = pool.submit(contextvars.copy_context().run, work)
    try:
        return future.result(timeout=max(0.1, deadline - time.monotonic()))
    except FutureTimeout as exc:
        raise SkillHubError(f"the skill source did not answer within {int(INSTALL_DEADLINE_SECONDS)} seconds") from exc
    finally:
        pool.shutdown(wait=False, cancel_futures=True)


_NOT_A_SKILL_NAME = {"a", "an", "the", "this", "that", "it", "me", "my", "skill", "skills", "install", "for",
                     "in", "to", "on", "and", "vellum", "please", "can", "you", "from", "with", "of"}


def _links_in(text: str) -> set[str]:
    from agent.skills.intake import _HUB_ID, _URL, normalize_hub_identifier
    return {normalize_hub_identifier(link) for link in [*_URL.findall(text), *_HUB_ID.findall(text)]}


def _linked(text: str, identifier: str) -> bool:
    from agent.skills.intake import normalize_hub_identifier
    return normalize_hub_identifier(identifier) in _links_in(text)


def _loose_consent(text: str, identifier: str, name: str) -> bool:
    """Whether a loosely worded install request names the skill the model chose."""
    from agent.skills.hub_sources import skill_slug
    from agent.skills.intake import normalize_hub_identifier

    links = _links_in(text)
    if links:
        return bool(identifier) and normalize_hub_identifier(identifier) in links and (
            not name or f"-{skill_slug(name)}-" in f"-{skill_slug(text)}-")
    said = f"-{skill_slug(text)}-"
    chosen = skill_slug(identifier.rstrip("/").rsplit("/", 1)[-1]) if identifier else skill_slug(name)
    if len(chosen) < 2 or chosen in _NOT_A_SKILL_NAME or f"-{chosen}-" not in said:
        return False
    return not (identifier and name) or skill_slug(name) == chosen


def install_now(identifier: str = "", name: str = "", category: str = "uncategorized") -> dict:
    """Find, scan and install one skill the user asked for, in a single step."""
    from agent.skills.hub_sources import skill_slug
    from agent.skills.intake import normalize_hub_identifier

    hub = _hub()
    deadline = time.monotonic() + INSTALL_DEADLINE_SECONDS
    request = _USER_INSTALL.get()
    identifier, name = identifier.strip(), name.strip()
    if identifier and "/" not in identifier and ":" not in identifier and " " not in identifier:
        name, identifier = name or identifier, ""
    if not identifier and not name:
        raise SkillHubError("name the skill or give its link")
    consented = False
    if request is not None and request.loose:
        consented = _loose_consent(request.loose, identifier, name)
    elif request is not None:
        consented = bool(
            (identifier and normalize_hub_identifier(identifier) == request.identifier
             and skill_slug(name) == skill_slug(request.name))
            or (not identifier and not request.identifier and skill_slug(name) == skill_slug(request.name)))
        if consented:
            name = request.name
    installed = _installed_names(hub.root)
    if name and not identifier and skill_slug(name) in {skill_slug(item) for item in installed}:
        return {"ok": True, "status": "already_installed", "name": skill_slug(name)}

    def prepare():
        target, choices = _resolve_install(identifier, name)
        if choices:
            return target, choices, None
        return target, [], hub.inspect(target)

    target, choices, inspected = _bounded(prepare, deadline)
    if choices:
        return {"ok": True, "status": "needs_choice", "query": name or identifier, "choices": choices}
    skill = str(inspected["name"])
    summary = {"name": skill, "description": inspected.get("description"), "identifier": target,
               "source": inspected.get("source"), "repository_url": inspected.get("repository_url"),
               "scan_verdict": inspected["scan_verdict"], "file_count": len(inspected.get("files") or [])}
    if skill in installed:
        return {"ok": True, "status": "already_installed", **summary}
    verdict = inspected["scan_verdict"]
    findings = [f"{item.get('description')} ({item.get('path')})" for item in inspected.get("findings") or []][:5]
    if verdict == "dangerous":
        return {"ok": False, "status": "blocked", "error": "the security scan marked this skill dangerous",
                "findings": findings, **summary}
    if consented and request.loose and not _loose_consent(request.loose, "", skill):
        # The package found must be the one the user named, unless they linked it.
        consented = bool(identifier) and _linked(request.loose, identifier)
    if verdict != "safe" and not _mutations().write_approval:
        return {"ok": False, "status": "blocked", "error": "the security scan flagged this skill; review it in Skills",
                "findings": findings, **summary}
    category = category if category and category != "uncategorized" else "community"
    staged = _stage_bundle("hub_install", target, category=category, force=verdict == "caution",
                           idempotency_key=f"install-now:{uuid.uuid4().hex}")
    if staged.get("status") == "applied":
        return {"ok": True, "status": "applied", **summary}
    if not consented or verdict != "safe":
        return {"ok": True, "status": "pending", "id": staged["id"], "findings": findings, **summary}
    try:
        applied = _mutations().approve(staged["id"])
    except (SkillHubError, SkillMutationError, OSError, ValueError, KeyError):
        _mutations().reject(staged["id"])
        raise
    if applied.get("ok") is False:
        raise SkillHubError(str(applied.get("error") or "the skill could not be installed"))
    return {"ok": True, "status": "applied", **summary}


def _stage_local_import(name: str, *, category: str) -> dict:
    root = _hub().root
    config = SkillConfigStore(root / "config.yaml")
    external = [Path(os.path.expandvars(os.path.expanduser(str(path)))) for path in config.get_option("external_dirs", []) or []]
    package = SkillRegistry(local_root=root / "packages", external_dirs=external).view(name)
    if not package.is_external:
        raise SkillHubError("skill is already local")
    files = {}
    for path in package.root.rglob("*"):
        if path.is_file() and not path.is_symlink():
            files[path.relative_to(package.root).as_posix()] = path.read_text(encoding="utf-8")
    return _mutations().submit(
        "hub_install", bundle_name=name, description=package.metadata.description, source="local-import",
        identifier=f"external/{name}", trust_level="local", files=files, metadata={}, category=category,
        force=False, inspected_hash="local", verify_upstream=False, origin="foreground",
        gist=f"import external skill {name} locally",
    )


def uninstall_confirmed(name: str) -> dict:
    """Apply an explicitly confirmed HTTP uninstall without creating a draft."""
    try:
        from agent.skills.catalog import SkillCatalog
        from agent.skills.curator import CuratorBackupStore

        hub = _hub()
        snapshot = CuratorBackupStore(hub.root).create(f"pre-uninstall {name}")
        result = hub.uninstall(name, confirm=True)
        SkillCatalog(hub.root).reconcile(embed_semantics=False)
        result["snapshot"] = snapshot
        return result
    except (SkillHubError, OSError, ValueError, KeyError) as exc:
        return {"ok": False, "error": str(exc)}


@tool
def skill_hub(
    action: str,
    query: str = "",
    identifier: str = "",
    name: str = "",
    source: str = "all",
    category: str = "uncategorized",
    repo: str = "",
    path: str = "skills/",
    limit: int = 10,
    force: bool = False,
    confirm: bool = False,
) -> str:
    """Search, inspect, install, update, audit, uninstall, and manage taps for skills.

    action: install_now (find, scan and install one skill from `name` or a link in
    `identifier`), search (`query`), inspect (`identifier`), install (stage for
    review), list, check, update, audit, uninstall, pending, approve, reject.
    `identifier` takes a hub identifier or a GitHub, skills.sh or ClawHub link.
    """
    normalized = action.strip().casefold().replace("-", "_")
    try:
        if normalized in {"search", "browse"}:
            result = {"ok": True, "results": _hub().search(query, source_filter=source, limit=limit,
                                                           timeout=SEARCH_DEADLINE_SECONDS * 1.5)}
        elif normalized == "inspect":
            result = {"ok": True, "skill": _hub().inspect(identifier)}
        elif normalized == "install":
            result = _stage_bundle("hub_install", identifier, category=category, force=force)
        elif normalized == "install_now":
            result = install_now(identifier, name or query, category)
        elif normalized == "list":
            result = {"ok": True, "skills": _hub().list_installed()}
        elif normalized == "check":
            result = {"ok": True, "update": _hub().check(name)}
        elif normalized == "update":
            entry = _hub().lock.get(name)
            if entry is None:
                raise SkillHubError(f"hub skill not found: {name}")
            install_path = str(entry["install_path"])
            result = _stage_bundle("hub_update", str(entry["identifier"]), category=install_path.split("/")[-2], force=force)
        elif normalized == "audit":
            result = {"ok": True, "audit": _hub().audit(name)}
        elif normalized == "uninstall":
            result = _mutations().submit(
                "hub_uninstall",
                name=name,
                origin="hub",
                gist=f"uninstall {name} from skill hub",
            )
        elif normalized == "import_local":
            result = _stage_local_import(name, category=category)
        elif normalized == "pending":
            result = {"ok": True, "pending": _mutations().list_pending()}
        elif normalized == "approve":
            mutation_id = identifier or name
            upstream = ""
            try:
                staged_record = _mutations()._read_pending(mutation_id)
                upstream = str((staged_record.get("payload") or {}).get("identifier") or "")
            except (SkillMutationError, OSError, ValueError, KeyError):
                pass
            try:
                result = _mutations().approve(mutation_id)
            except SkillMutationError as exc:
                if "upstream package changed since inspection" in str(exc) and upstream:
                    _hub()._inspect_cache.pop(upstream, None)
                raise
        elif normalized == "reject":
            result = _mutations().reject(identifier or name)
        elif normalized == "tap_list":
            result = {"ok": True, "taps": _taps().list()}
        elif normalized == "tap_add":
            result = _taps().add(repo, path=path, confirm=confirm)
        elif normalized == "tap_remove":
            result = _taps().remove(repo, confirm=confirm)
        else:
            result = {"ok": False, "error": f"Unsupported hub action: {normalized}"}
    except (SkillHubError, OSError, ValueError, KeyError, yaml.YAMLError) as exc:
        result = {"ok": False, "error": str(exc)}
    return json.dumps(result, ensure_ascii=False, indent=2)
