from __future__ import annotations

from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor, wait
import copy
import hashlib
import json
import os
from pathlib import Path, PurePosixPath, PureWindowsPath
import shutil
import tempfile
import time
from typing import Any
import unicodedata
from urllib.parse import urlparse

from agent.skills.hub_models import HubSkillBundle
from agent.skills.parser import SkillPackageError, SkillPackageParser
from agent.skills.security import SkillSecurityScanner, allow_skill_install


class SkillHubError(ValueError):
    pass


def search_relevance(item: dict[str, Any], query: str) -> int:
    """3 for the exact name, 2 for a name holding every word, 1 for some overlap."""
    from agent.skills.hub_sources import skill_slug

    wanted, name = skill_slug(query), skill_slug(item.get("name") or "")
    if not wanted:
        return 0
    if name == wanted:
        return 3
    words, named = set(wanted.split("-")), set(name.split("-"))
    if words <= named:
        return 2
    return 1 if words & named else 0


def search_popularity(item: dict[str, Any]) -> float:
    for field in ("installs", "downloads", "stars"):
        try:
            if item.get(field) is not None:
                return float(item[field])
        except (TypeError, ValueError):
            continue
    return 0.0


def bundle_content_hash(bundle: HubSkillBundle) -> str:
    digest = hashlib.sha256()
    for path, content in sorted(bundle.files.items()):
        digest.update(path.encode("utf-8"))
        digest.update(b"\0")
        digest.update(content if isinstance(content, bytes) else content.encode("utf-8"))
        digest.update(b"\0")
    return digest.hexdigest()


def skill_install_surfaces(
    name: str,
    *,
    identifier: str = "",
    repository_url: str = "",
    install_command: str = "",
) -> dict[str, str | None]:
    command = install_command.strip() or None
    repository = repository_url.strip().rstrip("/")
    source_reference = repository or identifier.strip()
    if command is None and repository:
        command = f"npx skills add {repository} --skill {name}"
    if source_reference:
        prompt = (
            f'Review and install the "{name}" skill from {source_reference}. '
            "Inspect SKILL.md and its support files, run the security and privacy checks, "
            "and wait for my approval before installing it."
        )
    else:
        prompt = f'Use the installed "{name}" skill for this task and follow its SKILL.md instructions.'
    return {"install_cli": command, "prompt": prompt}


class HubLockFile:
    def __init__(self, root: str | Path):
        self.path = Path(root) / ".hub" / "lock.json"

    def all(self) -> dict[str, dict[str, Any]]:
        if not self.path.exists():
            return {}
        loaded = json.loads(self.path.read_text(encoding="utf-8"))
        if not isinstance(loaded, dict):
            return {}
        skills = loaded.get("skills", {})
        return skills if isinstance(skills, dict) else {}

    def get(self, name: str) -> dict[str, Any] | None:
        entry = self.all().get(name)
        return dict(entry) if entry else None

    def set(self, name: str, entry: dict[str, Any]) -> None:
        skills = self.all()
        skills[name] = entry
        self._write(skills)

    def remove(self, name: str) -> None:
        skills = self.all()
        skills.pop(name, None)
        self._write(skills)

    def _write(self, skills: dict[str, dict[str, Any]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps({"skills": skills}, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        os.replace(temporary, self.path)


class TapsManager:
    def __init__(self, root: str | Path):
        self.path = Path(root) / ".hub" / "taps.json"

    def list(self) -> list[dict[str, str]]:
        if not self.path.exists():
            return []
        loaded = json.loads(self.path.read_text(encoding="utf-8"))
        taps = loaded.get("taps", []) if isinstance(loaded, dict) else []
        return sorted(taps, key=lambda item: item["repo"])

    def add(self, repo: str, *, path: str = "skills/", confirm: bool = False) -> dict[str, Any]:
        if not confirm:
            raise SkillHubError("tap mutation requires confirmation")
        if not self._valid_repo(repo):
            raise SkillHubError("tap repo must use owner/repo format")
        normalized_path = self._valid_path(path)
        taps = self.list()
        if any(item["repo"] == repo for item in taps):
            raise SkillHubError(f"tap already exists: {repo}")
        taps.append({"repo": repo, "path": normalized_path})
        self._write(taps)
        return {"ok": True, "repo": repo, "path": normalized_path}

    def remove(self, repo: str, *, confirm: bool = False) -> dict[str, Any]:
        if not confirm:
            raise SkillHubError("tap mutation requires confirmation")
        taps = self.list()
        filtered = [item for item in taps if item["repo"] != repo]
        if len(filtered) == len(taps):
            raise SkillHubError(f"tap not found: {repo}")
        self._write(filtered)
        return {"ok": True, "repo": repo}

    def _write(self, taps: list[dict[str, str]]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps({"taps": taps}, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        os.replace(temporary, self.path)

    @staticmethod
    def _valid_repo(repo: str) -> bool:
        parts = repo.split("/")
        return len(parts) == 2 and all(part and part not in {".", ".."} for part in parts)

    @staticmethod
    def _valid_path(path: str) -> str:
        posix = PurePosixPath(path.replace("\\", "/"))
        if posix.is_absolute() or ".." in posix.parts:
            raise SkillHubError("tap path must be relative")
        return posix.as_posix().rstrip("/") + "/"


class SkillHub:
    def __init__(
        self,
        root: str | Path,
        *,
        sources: list,
        scanner: SkillSecurityScanner | None = None,
    ):
        self.root = Path(root)
        self.sources = sources
        self.scanner = scanner or SkillSecurityScanner()
        self.parser = SkillPackageParser()
        self.lock = HubLockFile(self.root)
        self.last_search_health: dict[str, dict[str, Any]] = {}
        self._inspect_cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._inspect_ttl_seconds = 300

    def search(
        self,
        query: str,
        *,
        source_filter: str | None = None,
        limit: int = 10,
        ranking: str | None = None,
        timeout: float | None = None,
    ) -> list[dict[str, Any]]:
        normalized_filter = str(source_filter or "all").strip().casefold() or "all"
        selected = []
        matched_filter = normalized_filter == "all"
        for source in self.sources:
            source_id = str(getattr(source, "source_id", "unknown")).casefold()
            if normalized_filter != "all" and source_id != normalized_filter:
                continue
            matched_filter = True
            search = getattr(source, "search", None)
            if not callable(search) or not bool(getattr(source, "searchable", callable(search))):
                self.last_search_health[source_id] = {"status": "install_by_identifier", "searchable": False}
                continue
            selected.append(source)
        if not matched_filter:
            raise SkillHubError(f"unknown searchable source: {normalized_filter}")

        results: list[dict[str, Any]] = []
        if normalized_filter == "all" and len(selected) > 1:
            executor = ThreadPoolExecutor(max_workers=min(6 if timeout else 4, len(selected)), thread_name_prefix="skill-source")
            try:
                futures = {
                    executor.submit(self._search_source, source, query, limit, ranking): source
                    for source in selected
                }
                done, late = wait(futures, timeout=timeout)
                for future in futures:
                    source_id = str(getattr(futures[future], "source_id", "unknown")).casefold()
                    if future in late:
                        self.last_search_health[source_id] = {"status": "error", "searchable": True, "error": "timed out"}
                        continue
                    rows, health = future.result()
                    self.last_search_health[source_id] = health
                    results.extend(rows)
            finally:
                executor.shutdown(wait=timeout is None, cancel_futures=True)
        else:
            for source in selected:
                rows, health = self._search_source(source, query, limit, ranking)
                source_id = str(getattr(source, "source_id", "unknown")).casefold()
                self.last_search_health[source_id] = health
                results.extend(rows)
        trust_rank = {"official": 3, "builtin": 3, "trusted": 2, "community": 1}
        if query.strip():
            # The skill the user named comes first, so the limit never cuts it off.
            results.sort(key=lambda item: (-search_relevance(item, query), -trust_rank.get(item["trust_level"], 0),
                                           item.get("installs") is None, -search_popularity(item), item["name"]))
        else:
            results.sort(key=lambda item: (-trust_rank.get(item["trust_level"], 0), item["name"]))
        unique: dict[str, dict[str, Any]] = {}
        unique_identities: set[tuple[str, str]] = set()
        for item in results:
            key = self._discovery_key(item)
            normalized_name = " ".join(unicodedata.normalize("NFKC", str(item.get("name") or "")).casefold().split())
            creator = self._discovery_creator(item)
            identity = (normalized_name, creator or f"source:{item.get('source', 'unknown')}")
            if key in unique or identity in unique_identities:
                continue
            unique[key] = item
            unique_identities.add(identity)
        return list(unique.values())[:limit]

    def discover(
        self,
        *,
        source_filter: str | None = None,
        ranking: str = "most-popular",
        limit_per_section: int = 8,
    ) -> dict[str, Any]:
        """Return one current, deduplicated cross-source ranking."""
        labels = {
            "most-popular": "Most Popular",
            "trending": "Trending",
            "most-downloaded": "Most Downloaded",
        }
        if ranking not in labels:
            raise SkillHubError(f"unknown discovery ranking: {ranking}")
        section_size = max(1, min(int(limit_per_section), 20))
        candidates = self.search(
            "",
            source_filter=source_filter,
            limit=min(100, section_size * 8),
            ranking=ranking,
        )

        def number(item: dict[str, Any], *fields: str) -> float:
            for field in fields:
                value = item.get(field)
                try:
                    if value is not None:
                        return float(value)
                except (TypeError, ValueError):
                    continue
            return 0.0

        def timestamp(item: dict[str, Any]) -> float:
            raw = str(item.get("updated_at") or "").strip().replace("Z", "+00:00")
            if not raw:
                return 0.0
            if raw.isdigit():
                value = float(raw)
                return value / 1000 if value > 10_000_000_000 else value
            try:
                return datetime.fromisoformat(raw).timestamp()
            except ValueError:
                return 0.0

        scores = {
            "most-popular": lambda item: (number(item, "installs", "downloads", "stars"), timestamp(item)),
            "trending": lambda item: (timestamp(item), number(item, "installs", "downloads", "stars")),
            "most-downloaded": lambda item: (number(item, "downloads", "installs"), timestamp(item)),
        }
        ranked = sorted(
            candidates,
            key=lambda item: (scores[ranking](item), item.get("name", "").casefold()),
            reverse=True,
        )[:section_size]
        rows = [
            {**item, "section": ranking, "section_label": labels[ranking], "rank": index}
            for index, item in enumerate(ranked, start=1)
        ]
        return {
            "items": rows,
            "sections": [{"id": ranking, "label": labels[ranking], "count": len(rows)}],
            "ranking": ranking,
            "refreshed_at": datetime.now(timezone.utc).isoformat(),
        }

    @staticmethod
    def _search_source(
        source,
        query: str,
        limit: int,
        ranking: str | None = None,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        source_id = str(getattr(source, "source_id", "unknown")).casefold()
        search = source.search
        try:
            discover = getattr(source, "discover", None)
            found = discover(ranking, limit=limit) if not query and ranking and callable(discover) else search(query, limit=limit)
        except (OSError, ValueError, KeyError) as exc:
            return [], {"status": "error", "searchable": True, "error": str(exc)[:160]}
        rows = []
        for item in found:
            extra = dict(item.extra or {})
            rows.append(
                {
                    "name": item.name,
                    "description": item.description,
                    "source": item.source,
                    "identifier": item.identifier,
                    "trust_level": item.trust_level,
                    "category": str(extra.get("category") or "other"),
                    "repository_url": extra.get("repository_url"),
                    "installs": extra.get("installs"),
                    "downloads": extra.get("downloads"),
                    "stars": extra.get("stars"),
                    "updated_at": extra.get("updated_at"),
                    "author": extra.get("author"),
                    "extra": extra,
                }
            )
        return rows, {"status": "available", "searchable": True, "count": len(rows), "source": source_id}

    @staticmethod
    def _discovery_key(item: dict[str, Any]) -> str:
        identifier = str(item.get("identifier") or "")
        parts = identifier.split("/")
        if identifier.startswith("skills-sh/") and len(parts) >= 4:
            return f"github:{parts[1].casefold()}/{parts[2].casefold()}:skills/{'/'.join(parts[3:]).casefold()}"
        if identifier.startswith("skillsmp/github/") and len(parts) >= 7:
            return f"github:{parts[2].casefold()}/{parts[3].casefold()}:{'/'.join(parts[5:]).casefold()}"
        if identifier.startswith("github/") and len(parts) >= 4:
            return f"github:{parts[1].casefold()}/{parts[2].casefold()}:{'/'.join(parts[3:]).casefold()}"
        return f"{item.get('source', 'unknown')}:{identifier.casefold()}"

    @staticmethod
    def _discovery_creator(item: dict[str, Any]) -> str:
        author = str(item.get("author") or "").strip().casefold().lstrip("@")
        if author:
            return author
        repository = str(item.get("repository_url") or "").strip()
        if repository:
            parts = [part for part in urlparse(repository).path.split("/") if part]
            if parts:
                return parts[0].casefold()
        identifier = str(item.get("identifier") or "")
        parts = identifier.split("/")
        if identifier.startswith("skills-sh/") and len(parts) >= 2:
            return parts[1].casefold()
        if identifier.startswith("skillsmp/github/") and len(parts) >= 3:
            return parts[2].casefold()
        if identifier.startswith("github/") and len(parts) >= 2:
            return parts[1].casefold()
        return ""

    def canonical(self, identifier: str) -> str:
        """Accept pasted links where a hub identifier is expected."""
        if any(callable(getattr(source, "matches", None)) and source.matches(identifier)
               and getattr(source, "source_id", "") != "url" for source in self.sources):
            return identifier
        from agent.skills.intake import normalize_hub_identifier
        normalized = normalize_hub_identifier(identifier)
        if normalized != identifier and any(callable(getattr(source, "matches", None)) and source.matches(normalized)
                                            for source in self.sources):
            return normalized
        return identifier

    def inspect(self, identifier: str) -> dict[str, Any]:
        identifier = self.canonical(identifier)
        cached = self._inspect_cache.get(identifier)
        if cached and cached[0] > time.monotonic():
            return copy.deepcopy(cached[1])
        bundle = self._source_for(identifier).fetch(identifier)
        if not isinstance(bundle.files, dict) or "SKILL.md" not in bundle.files:
            raise SkillHubError("source package does not contain a valid SKILL.md")
        quarantine_root = self.root / ".hub" / "quarantine"
        quarantine_root.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix="inspect-", dir=quarantine_root))
        try:
            package = staging / "package"
            package.mkdir()
            for relative, content in bundle.files.items():
                target = self._bundle_target(package, relative)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(content) if isinstance(content, bytes) else target.write_text(content, encoding="utf-8")
            scan = self.scanner.scan(package, source=bundle.source, trust_level=bundle.trust_level)
            skill_md = bundle.files.get("SKILL.md", "") if scan.verdict != "dangerous" else ""
            if isinstance(skill_md, bytes):
                skill_md = skill_md.decode("utf-8", errors="replace")
            install_surfaces = skill_install_surfaces(
                bundle.name,
                identifier=bundle.identifier,
                repository_url=str(bundle.metadata.get("repository_url") or ""),
                install_command=str(bundle.metadata.get("install_command") or ""),
            )
            detail = {
                "name": bundle.name,
                "description": bundle.description,
                "source": bundle.source,
                "identifier": bundle.identifier,
                "trust_level": bundle.trust_level,
                "files": sorted(bundle.files),
                "content_hash": bundle_content_hash(bundle),
                "scan_verdict": scan.verdict,
                "findings": [finding.__dict__ for finding in scan.findings],
                "skill_md": skill_md,
                "repository_url": bundle.metadata.get("repository_url"),
                "source_ref": bundle.metadata.get("source_ref"),
                "source_path": bundle.metadata.get("source_path"),
                **install_surfaces,
            }
            self._inspect_cache[identifier] = (time.monotonic() + self._inspect_ttl_seconds, detail)
            return copy.deepcopy(detail)
        finally:
            shutil.rmtree(staging, ignore_errors=True)

    def audit(self, name: str) -> dict[str, Any]:
        entry = self.lock.get(name)
        if entry is None:
            raise SkillHubError(f"hub skill not found: {name}")
        path = (self.root / entry["install_path"]).resolve()
        result = self.scanner.scan(path, source=entry["source"], trust_level=entry["trust_level"])
        return {
            "name": name,
            "verdict": result.verdict,
            "findings": [finding.__dict__ for finding in result.findings],
        }

    def install(
        self,
        identifier: str,
        *,
        category: str = "uncategorized",
        confirm: bool = False,
        force: bool = False,
    ) -> dict[str, Any]:
        if not confirm:
            raise SkillHubError("skill installation requires confirmation")
        identifier = self.canonical(identifier)
        source = self._source_for(identifier)
        bundle = source.fetch(identifier)
        return self._install_bundle(bundle, category=category, force=force, replace=False)

    def list_installed(self) -> list[dict[str, Any]]:
        return [dict(value) for _name, value in sorted(self.lock.all().items())]

    def check(self, name: str) -> dict[str, Any]:
        entry = self.lock.get(name)
        if entry is None:
            raise SkillHubError(f"hub skill not found: {name}")
        bundle = self._source_for(entry["identifier"]).fetch(entry["identifier"])
        upstream_hash = bundle_content_hash(bundle)
        return {
            "name": name,
            "status": "current" if upstream_hash == entry["content_hash"] else "update_available",
            "installed_hash": entry["content_hash"],
            "upstream_hash": upstream_hash,
        }

    def update(self, name: str, *, confirm: bool = False, force: bool = False) -> dict[str, Any]:
        if not confirm:
            raise SkillHubError("skill update requires confirmation")
        entry = self.lock.get(name)
        if entry is None:
            raise SkillHubError(f"hub skill not found: {name}")
        bundle = self._source_for(entry["identifier"]).fetch(entry["identifier"])
        install_path = Path(entry["install_path"])
        category = install_path.parent.name
        return self._install_bundle(bundle, category=category, force=force, replace=True)

    def uninstall(self, name: str, *, confirm: bool = False) -> dict[str, Any]:
        if not confirm:
            raise SkillHubError("skill uninstall requires confirmation")
        entry = self.lock.get(name)
        if entry is None:
            raise SkillHubError(f"hub skill not found: {name}")
        target = (self.root / entry["install_path"]).resolve()
        packages_root = (self.root / "packages").resolve()
        if packages_root not in target.parents:
            raise SkillHubError("unsafe install path in hub lock")
        shutil.rmtree(target)
        self.lock.remove(name)
        self._audit("uninstall", name, entry["source"], "ok")
        return {"ok": True, "action": "uninstall", "name": name}

    def _install_bundle(
        self,
        bundle: HubSkillBundle,
        *,
        category: str,
        force: bool,
        replace: bool,
    ) -> dict[str, Any]:
        quarantine_root = self.root / ".hub" / "quarantine"
        quarantine_root.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix="install-", dir=quarantine_root))
        package_root = staging / "package"
        package_root.mkdir()
        try:
            for relative, content in bundle.files.items():
                target = self._bundle_target(package_root, relative)
                target.parent.mkdir(parents=True, exist_ok=True)
                if isinstance(content, bytes):
                    target.write_bytes(content)
                else:
                    target.write_text(content, encoding="utf-8")
            try:
                parsed = self.parser.parse(package_root)
            except SkillPackageError as exc:
                raise SkillHubError(f"invalid remote skill package: {exc}") from exc
            if parsed.metadata.name != bundle.name:
                raise SkillHubError("bundle name does not match SKILL.md name")
            scan = self.scanner.scan(package_root, source=bundle.source, trust_level=bundle.trust_level)
            allowed, reason = allow_skill_install(scan, force=force)
            if not allowed:
                raise SkillHubError(reason)
            target = self.root / "packages" / category / bundle.name
            existing = self.lock.get(bundle.name)
            if target.exists() and not (replace and existing):
                raise SkillHubError(f"skill already exists: {bundle.name}")
            target.parent.mkdir(parents=True, exist_ok=True)
            backup = staging / "existing"
            if target.exists():
                os.replace(target, backup)
            try:
                os.replace(package_root, target)
                content_hash = bundle_content_hash(bundle)
                entry = {
                    "name": bundle.name,
                    "description": bundle.description,
                    "source": bundle.source,
                    "identifier": bundle.identifier,
                    "trust_level": bundle.trust_level,
                    "install_path": target.relative_to(self.root).as_posix(),
                    "content_hash": content_hash,
                    "installed_at": datetime.now(timezone.utc).isoformat(),
                    "scan_verdict": scan.verdict,
                    "repository_url": bundle.metadata.get("repository_url"),
                    "source_ref": bundle.metadata.get("source_ref"),
                    "source_path": bundle.metadata.get("source_path"),
                }
                self.lock.set(bundle.name, entry)
            except Exception:
                shutil.rmtree(target, ignore_errors=True)
                if backup.exists():
                    os.replace(backup, target)
                raise
            shutil.rmtree(backup, ignore_errors=True)
            self._audit("update" if replace else "install", bundle.name, bundle.source, scan.verdict)
            return {"ok": True, **entry}
        finally:
            shutil.rmtree(staging, ignore_errors=True)

    def _source_for(self, identifier: str):
        for source in self.sources:
            matches = getattr(source, "matches", None)
            if callable(matches) and matches(identifier):
                return source
        if len(self.sources) == 1:
            return self.sources[0]
        prefix = identifier.split("/", 1)[0]
        for source in self.sources:
            if getattr(source, "source_id", "") == prefix:
                return source
        raise SkillHubError(f"no source adapter for identifier: {identifier}")

    @staticmethod
    def _bundle_target(package_root: Path, relative: str) -> Path:
        posix = PurePosixPath(relative.replace("\\", "/"))
        windows = PureWindowsPath(relative)
        if posix.is_absolute() or windows.is_absolute() or ".." in posix.parts or not posix.parts:
            raise SkillHubError(f"unsafe bundle path: {relative}")
        target = (package_root / Path(*posix.parts)).resolve()
        if package_root.resolve() not in target.parents:
            raise SkillHubError(f"unsafe bundle path: {relative}")
        return target

    def _audit(self, action: str, name: str, source: str, outcome: str) -> None:
        path = self.root / ".hub" / "audit.log"
        path.parent.mkdir(parents=True, exist_ok=True)
        record = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "action": action,
            "name": name,
            "source": source,
            "outcome": outcome,
        }
        with path.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, sort_keys=True) + "\n")
        from agent.skills.catalog import SkillCatalog

        SkillCatalog(self.root).record_event(
            action,
            name,
            details={
                "source": source,
                "outcome": outcome,
                "previous_state": "missing" if action == "install" else "active",
                "new_state": "deleted" if action == "uninstall" else "active",
            },
            event_key=f"hub:{action}:{name}:{record['timestamp']}",
            created_at=record["timestamp"],
        )
