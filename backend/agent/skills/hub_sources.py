from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import ipaddress
import os
import re
import socket
import threading
import time
from typing import Any
from urllib.parse import quote, urlparse

import httpx
import yaml

from agent.skills.hub_models import HubSkillBundle, HubSkillMeta


TRUSTED_REPOS = {"openai/skills", "anthropics/skills", "huggingface/skills", "NVIDIA/skills"}
MAX_PACKAGE_FILES = 200
MAX_PACKAGE_DIRS = 40


def infer_skill_category(name: str, description: str = "") -> str:
    text = f"{name} {description}".casefold()
    rules = (
        ("design", ("design", "frontend", "ui", "ux", "css")),
        ("engineering", ("code", "developer", "engineering", "debug", "test", "react", "python")),
        ("research", ("research", "search", "analysis", "browser")),
        ("writing", ("write", "writing", "content", "copy", "document")),
        ("productivity", ("workflow", "productivity", "project", "task", "automation")),
        ("data", ("data", "database", "sql", "analytics")),
    )
    return next((category for category, terms in rules if any(term in text for term in terms)), "other")


class GuardedHttpClient:
    def __init__(self, *, timeout: float = 20.0, max_bytes: int = 4_000_000, ttl_seconds: int = 300, retries: int = 2, headers: dict[str, str] | None = None):
        self.timeout = timeout
        self.max_bytes = max_bytes
        self.ttl_seconds = ttl_seconds
        self.retries = retries
        self._cache: dict[str, tuple[float, str]] = {}
        self._failures: dict[str, int] = {}
        self.rate_limit: dict[str, str] = {}
        self.headers = dict(headers or {})
        self._opened: dict[str, float] = {}
        self._client: httpx.Client | None = None
        self._client_lock = threading.Lock()

    def _shared_client(self) -> httpx.Client:
        with self._client_lock:
            if self._client is None:
                self._client = httpx.Client(follow_redirects=True, timeout=self.timeout)
            return self._client

    def get_text(self, url: str, *, max_bytes: int | None = None) -> str:
        self._validate(url)
        cached = self._cache.get(url)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        host = urlparse(url).hostname or ""
        if self._failures.get(host, 0) >= 5:
            if self._opened.get(host, 0) > time.monotonic():
                raise ValueError("remote source circuit is open")
            self._failures[host] = 0
        self._validate_dns(host)
        limit = max_bytes or self.max_bytes
        error = None
        for attempt in range(self.retries + 1):
            try:
                response = self._shared_client().get(
                    url,
                    headers={"Accept-Encoding": "identity", "User-Agent": "Vellum/1.0", **self.headers},
                )
                response.raise_for_status()
                self._validate(str(response.url))
                if response.url.host != host:
                    self._validate_dns(response.url.host)
                if int(response.headers.get("content-length") or 0) > limit or len(response.content) > limit:
                    raise ValueError("remote response exceeds size limit")
                self.rate_limit = {key: value for key, value in response.headers.items() if key.casefold().startswith(("x-ratelimit", "ratelimit"))}
                text = response.text
                self._cache[url] = (time.monotonic() + self.ttl_seconds, text)
                self._failures[host] = 0
                return text
            except httpx.HTTPStatusError as exc:
                error = exc
                status = exc.response.status_code
                if status in {404, 410}:
                    # A missing path says nothing about the host's health.
                    raise ValueError(f"remote source request failed: HTTP {status} not found") from exc
                if status in {403, 429}:
                    raise ValueError(f"remote source request failed: HTTP {status} ({host} refused or rate limited the request)") from exc
                if status < 500:
                    raise ValueError(f"remote source request failed: HTTP {status}") from exc
            except ValueError as exc:
                raise ValueError(f"remote source request failed: {exc}") from exc
            except httpx.HTTPError as exc:
                error = exc
            if attempt < self.retries:
                time.sleep(min(0.1 * (2**attempt), 1.0))
        self._failures[host] = self._failures.get(host, 0) + 1
        if self._failures[host] >= 5:
            self._opened[host] = time.monotonic() + 30
        raise ValueError(f"remote source request failed: {type(error).__name__}") from error

    def get_json(self, url: str) -> Any:
        return httpx.Response(200, text=self.get_text(url)).json()

    @staticmethod
    def _validate(url: str) -> None:
        parsed = urlparse(url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password:
            raise ValueError("remote URL must be public HTTP(S)")
        host = parsed.hostname.casefold()
        if host in {"localhost", "metadata.google.internal"} or host.endswith(".local"):
            raise ValueError("remote URL host is blocked")
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            return
        if address.is_private or address.is_loopback or address.is_link_local or address.is_reserved or address.is_multicast:
            raise ValueError("remote URL address is blocked")

    @staticmethod
    def _validate_dns(host: str) -> None:
        try:
            addresses = {item[4][0] for item in socket.getaddrinfo(host, None)}
        except socket.gaierror as exc:
            raise ValueError("remote URL host did not resolve") from exc
        for raw in addresses:
            address = ipaddress.ip_address(raw)
            if address.is_private or address.is_loopback or address.is_link_local or address.is_reserved or address.is_multicast:
                raise ValueError("remote URL resolved to a blocked address")


def _skill_name(text: str) -> tuple[str, str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("remote SKILL.md is missing frontmatter")
    try:
        closing = next(index for index, line in enumerate(lines[1:], start=1) if line.strip() == "---")
    except StopIteration as exc:
        raise ValueError("remote SKILL.md frontmatter is not closed") from exc
    loaded = yaml.safe_load("\n".join(lines[1:closing])) or {}
    name = str(loaded.get("name") or "").strip()
    description = str(loaded.get("description") or name).strip()
    if not name:
        raise ValueError("remote SKILL.md has no name")
    return name, description


class UrlSkillSource:
    source_id = "url"
    searchable = False

    def __init__(self, http=None):
        self.http = http or GuardedHttpClient()

    def matches(self, identifier: str) -> bool:
        return identifier.startswith(("http://", "https://")) and "/.well-known/skills/" not in identifier

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        return []

    def fetch(self, identifier: str) -> HubSkillBundle:
        text = self.http.get_text(identifier)
        name, description = _skill_name(text)
        return HubSkillBundle(name, description, self.source_id, identifier, "community", {"SKILL.md": text})


class GitHubSource:
    source_id = "github"
    searchable = False

    def __init__(self, http=None):
        self.http = http or GuardedHttpClient()

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("github/")

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        return []

    def fetch(self, identifier: str) -> HubSkillBundle:
        owner, repo, path = self._parts(identifier)
        entries = self._walk(owner, repo, path)
        prefix = path.rstrip("/") + "/" if path.strip("/") else ""
        wanted: list[tuple[str, str]] = []
        total = 0
        for entry in entries:
            if entry.get("type") != "file" or not entry.get("download_url"):
                continue
            full_path = str(entry.get("path") or "")
            relative = full_path[len(prefix) :] if full_path.startswith(prefix) else full_path.rsplit("/", 1)[-1]
            size = int(entry.get("size") or 0)
            total += size
            if size > 256_000:
                raise ValueError(f"skill file exceeds size limit: {relative}")
            wanted.append((relative, entry["download_url"]))
        if len(wanted) > MAX_PACKAGE_FILES:
            raise ValueError(f"skill package has too many files ({len(wanted)})")
        if total > 2_000_000:
            raise ValueError("skill package exceeds size limit")
        if len(wanted) > 1:
            with ThreadPoolExecutor(max_workers=min(8, len(wanted)), thread_name_prefix="skill-file") as pool:
                contents = list(pool.map(lambda item: self.http.get_text(item[1]), wanted))
        else:
            contents = [self.http.get_text(url) for _, url in wanted]
        files: dict[str, str] = {relative: content for (relative, _), content in zip(wanted, contents)}
        if "SKILL.md" not in files:
            raise ValueError("GitHub skill path has no SKILL.md")
        name, description = _skill_name(files["SKILL.md"])
        repo_id = f"{owner}/{repo}"
        trust = "trusted" if repo_id in TRUSTED_REPOS else "community"
        return HubSkillBundle(name, description, self.source_id, identifier, trust, files, {
            "repository_url": f"https://github.com/{owner}/{repo}", "source_path": path,
        })

    def _walk(self, owner: str, repo: str, path: str) -> list[dict]:
        url = f"https://api.github.com/repos/{owner}/{repo}/contents/{quote(path.strip('/'), safe='/')}"
        entries = self.http.get_json(url)
        if isinstance(entries, dict):
            entries = [entries]
        # Check for SKILL.md before downloading a whole repository or parent folder.
        if not any(entry.get("type") == "file" and str(entry.get("path") or "").rsplit("/", 1)[-1] == "SKILL.md"
                   for entry in entries):
            raise ValueError("GitHub skill path has no SKILL.md")
        return self._walk_entries(entries, budget=[MAX_PACKAGE_DIRS])

    def _walk_entries(self, entries: list[dict], budget: list[int] | None = None) -> list[dict]:
        budget = budget if budget is not None else [MAX_PACKAGE_DIRS]
        flattened = []
        for entry in entries:
            if entry.get("type") == "dir" and entry.get("url"):
                if str(entry.get("name") or "") in {"node_modules", ".git", "__pycache__", ".venv"}:
                    continue
                budget[0] -= 1
                if budget[0] < 0:
                    raise ValueError("skill package has too many folders")
                children = self.http.get_json(entry["url"])
                flattened.extend(self._walk_entries(children if isinstance(children, list) else [children], budget))
            else:
                flattened.append(entry)
        return flattened

    def skill_paths(self, owner: str, repo: str) -> list[str]:
        """Every folder in the repository that holds a SKILL.md, from one tree request."""
        url = f"https://api.github.com/repos/{owner}/{repo}/git/trees/HEAD?recursive=1"
        if isinstance(self.http, GuardedHttpClient):
            import json
            payload = json.loads(self.http.get_text(url, max_bytes=12_000_000))
        else:
            payload = self.http.get_json(url)
        paths = []
        for entry in (payload or {}).get("tree") or []:
            path = str(entry.get("path") or "")
            if path == "SKILL.md":
                paths.append("")
            elif path.endswith("/SKILL.md") and "node_modules/" not in path:
                paths.append(path[: -len("/SKILL.md")])
        return paths

    def has_skill(self, owner: str, repo: str, path: str) -> bool:
        """Probe one folder through raw content, which spends no API quota."""
        location = f"{path.strip('/')}/SKILL.md" if path.strip("/") else "SKILL.md"
        try:
            self.http.get_text(f"https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{quote(location, safe='/')}")
            return True
        except (OSError, ValueError, KeyError):
            return False

    @staticmethod
    def _parts(identifier: str) -> tuple[str, str, str]:
        clean = identifier[len("github/") :] if identifier.startswith("github/") else identifier
        parts = clean.split("/")
        if len(parts) < 3:
            raise ValueError("GitHub identifier must include owner/repo/path")
        path = "/".join(parts[2:]).strip("/")
        if path == "SKILL.md":
            path = ""
        elif path.endswith("/SKILL.md"):
            path = path[: -len("/SKILL.md")]
        return parts[0], parts[1], path


class WellKnownSkillSource:
    source_id = "well-known"
    searchable = False

    def __init__(self, http=None):
        self.http = http or GuardedHttpClient()

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("well-known:")

    def search(self, base_url: str, query: str = "", limit: int = 10) -> list[HubSkillMeta]:
        base = base_url.rstrip("/")
        index = self.http.get_json(f"{base}/.well-known/skills/index.json")
        results = []
        for item in index.get("skills", []):
            haystack = f"{item.get('name', '')} {item.get('description', '')}".casefold()
            if query and query.casefold() not in haystack:
                continue
            results.append(
                HubSkillMeta(
                    name=item["name"],
                    description=str(item.get("description") or ""),
                    source=self.source_id,
                    identifier=f"well-known:{base}/{item['name']}",
                )
            )
        return results[:limit]

    def fetch(self, identifier: str) -> HubSkillBundle:
        raw = identifier[len("well-known:") :]
        base, name = raw.rsplit("/", 1)
        index = self.http.get_json(f"{base}/.well-known/skills/index.json")
        item = next((value for value in index.get("skills", []) if value.get("name") == name), None)
        if item is None:
            raise ValueError(f"well-known skill not found: {name}")
        files = {path: self.http.get_text(url) for path, url in dict(item.get("files") or {}).items()}
        if not files and item.get("url"):
            files = {"SKILL.md": self.http.get_text(item["url"])}
        if "SKILL.md" not in files:
            raise ValueError("well-known skill has no SKILL.md")
        parsed_name, description = _skill_name(files["SKILL.md"])
        return HubSkillBundle(parsed_name, description, self.source_id, identifier, "community", files)


class SkillsShSource:
    source_id = "skills-sh"
    searchable = True

    def __init__(self, http=None):
        token = str(os.getenv("VERCEL_OIDC_TOKEN") or "").strip()
        self.authenticated = bool(token)
        self.http = http or GuardedHttpClient(headers={"Authorization": f"Bearer {token}"} if token else {})
        self.github = GitHubSource(self.http)

    def matches(self, identifier: str) -> bool:
        return identifier.startswith(("skills-sh/", "skills.sh/"))

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        from urllib.parse import quote_plus

        bounded_limit = min(max(int(limit), 1), 200)
        if not query.strip():
            return self.discover("most-popular", bounded_limit)
        # The public search endpoint is what the skills.sh site uses and works
        # locally without Vercel OIDC. The documented v1 leaderboard is used
        # for ranked discovery when credentials are configured.
        payload = self.http.get_json(
            f"https://skills.sh/api/search?q={quote_plus(query)}&limit={bounded_limit}"
        )
        return self._metadata(payload, bounded_limit)

    def discover(self, ranking: str, limit: int = 10) -> list[HubSkillMeta]:
        from urllib.parse import quote_plus

        bounded_limit = min(max(int(limit), 1), 200)
        if self.authenticated:
            view = "trending" if ranking == "trending" else "all-time"
            payload = self.http.get_json(
                f"https://skills.sh/api/v1/skills?view={view}&per_page={bounded_limit}"
            )
        else:
            payload = self.http.get_json(
                f"https://skills.sh/api/search?q={quote_plus('skill')}&limit={bounded_limit}"
            )
        return self._metadata(payload, bounded_limit)

    def _metadata(self, payload: dict[str, Any], limit: int) -> list[HubSkillMeta]:
        results = []
        for item in list(payload.get("data") or payload.get("skills") or [])[:limit]:
            identifier = str(item.get("id") or "").strip("/")
            name = str(item.get("name") or item.get("skillId") or identifier.rsplit("/", 1)[-1])
            source_repo = str(item.get("source") or "/".join(identifier.split("/")[:2]))
            description = f"{name} from {source_repo}"
            results.append(HubSkillMeta(
                name, description, self.source_id, f"skills-sh/{identifier}",
                "trusted" if source_repo in TRUSTED_REPOS else "community",
                {"repository_url": f"https://github.com/{source_repo}", "installs": item.get("installs"),
                 "category": infer_skill_category(name, description)},
            ))
        return results

    def fetch(self, identifier: str) -> HubSkillBundle:
        clean = identifier.split("/", 1)[1]
        parts = clean.split("/")
        if len(parts) < 3:
            raise ValueError("skills.sh identifier must include owner/repo/skill")
        owner, repo, skill = parts[0], parts[1], "/".join(parts[2:])
        candidates = [
            f"skills/{skill}",
            skill,
            f".claude/skills/{skill}",
            f".agents/skills/{skill}",
            f".codex/skills/{skill}",
        ]
        candidates += [f".cursor/skills/{skill}", f".cursor-plugin/skills/{skill}", f"skill/{skill}"]
        if isinstance(self.http, GuardedHttpClient):
            path = self._locate(owner, repo, skill, candidates)
            bundle = self.github.fetch(f"github/{owner}/{repo}/{path or 'SKILL.md'}")
        else:
            bundle = None
            error = None
            for path in candidates:
                try:
                    bundle = self.github.fetch(f"github/{owner}/{repo}/{path}")
                    break
                except (OSError, ValueError, KeyError) as exc:
                    error = exc
            if bundle is None:
                try:
                    path = match_skill_path(self.github.skill_paths(owner, repo), skill)
                    bundle = self.github.fetch(f"github/{owner}/{repo}/{path or 'SKILL.md'}") if path is not None else None
                except (OSError, ValueError, KeyError):
                    bundle = None
            if bundle is None:
                raise ValueError("skills.sh source package could not be resolved on GitHub") from error
        bundle.source = self.source_id
        bundle.identifier = identifier
        return bundle

    def _locate(self, owner: str, repo: str, skill: str, candidates: list[str]) -> str:
        with ThreadPoolExecutor(max_workers=len(candidates), thread_name_prefix="skill-probe") as pool:
            found = list(pool.map(lambda path: self.github.has_skill(owner, repo, path), candidates))
        for path, present in zip(candidates, found):
            if present:
                return path
        try:
            paths = self.github.skill_paths(owner, repo)
        except (OSError, ValueError, KeyError) as exc:
            raise ValueError(f"skills.sh source package could not be resolved on GitHub: {exc}") from exc
        path = match_skill_path(paths, skill)
        if path is None:
            raise ValueError("skills.sh source package could not be resolved on GitHub")
        return path


def skill_slug(value: str) -> str:
    return "-".join(re.findall(r"[a-z0-9]+", str(value or "").casefold()))


def match_skill_path(paths: list[str], skill: str) -> str | None:
    """The folder named after ``skill``, preferring the usual skills layouts."""
    wanted = skill_slug(skill)
    matches = [path for path in paths if path and skill_slug(path.rsplit("/", 1)[-1]) == wanted]
    if matches:
        def rank(path: str) -> tuple[int, int, str]:
            usual = 0 if re.match(r"^(?:skills|\.agents/skills|\.claude/skills|\.codex/skills)/", path) else 1
            return usual, path.count("/"), path
        return min(matches, key=rank)
    if len(paths) == 1:
        return paths[0]
    return None


class ClawHubSource:
    source_id = "clawhub"
    searchable = True

    def __init__(self, http=None):
        self.http = http or GuardedHttpClient()

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("clawhub/")

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        from urllib.parse import quote_plus

        bounded_limit = min(max(int(limit), 1), 100)
        if not query.strip():
            return self.discover("most-popular", bounded_limit)
        payload = self.http.get_json(
            f"https://clawhub.ai/api/v1/search?q={quote_plus(query)}&limit={bounded_limit}"
        )
        return self._metadata(payload, bounded_limit)

    def discover(self, ranking: str, limit: int = 10) -> list[HubSkillMeta]:
        bounded_limit = min(max(int(limit), 1), 100)
        sort = {"most-popular": "stars", "trending": "trending", "most-downloaded": "downloads"}.get(
            ranking, "stars"
        )
        payload = self.http.get_json(
            f"https://clawhub.ai/api/v1/skills?limit={bounded_limit}&sort={sort}"
        )
        return self._metadata(payload, bounded_limit)

    def _metadata(self, payload: dict[str, Any], limit: int) -> list[HubSkillMeta]:
        results = []
        for item in list(payload.get("results") or payload.get("items") or [])[:limit]:
            name = str(item.get("displayName") or item.get("slug") or "skill")
            description = str(item.get("summary") or name)
            stats = item.get("stats") if isinstance(item.get("stats"), dict) else {}
            results.append(HubSkillMeta(
                name, description, self.source_id, f"clawhub/{item['slug']}", "community",
                {"downloads": item.get("downloads") or stats.get("downloads"),
                 "installs": item.get("installs") or stats.get("installs"),
                 "stars": item.get("stars") or stats.get("stars"), "updated_at": item.get("updatedAt"),
                 "author": item.get("ownerHandle"), "category": infer_skill_category(name, description)},
            ))
        return results

    def fetch(self, identifier: str) -> HubSkillBundle:
        slug = identifier.split("/", 1)[1]
        payload = self.http.get_json(f"https://clawhub.ai/api/v1/skills/{slug}")
        item = payload.get("skill") if isinstance(payload.get("skill"), dict) else payload
        files = dict(item.get("files") or {})
        if not files and item.get("description"):
            raw = str(item["description"])
            lines = raw.splitlines()
            body = raw
            metadata = {}
            if lines and lines[0].strip() == "---":
                try:
                    closing = next(index for index, line in enumerate(lines[1:], 1) if line.strip() == "---")
                    metadata = yaml.safe_load("\n".join(lines[1:closing])) or {}
                    body = "\n".join(lines[closing + 1:]).lstrip()
                except (StopIteration, yaml.YAMLError):
                    metadata = {}
            metadata["name"] = slug
            metadata["description"] = str(item.get("summary") or metadata.get("description") or slug)
            skill_md = f"---\n{yaml.safe_dump(metadata, sort_keys=False, allow_unicode=True).strip()}\n---\n\n{body}\n"
            files = {"SKILL.md": skill_md}
        files = {
            path: self.http.get_text(value) if isinstance(value, str) and value.startswith("http") else value
            for path, value in files.items()
        }
        return HubSkillBundle(
            slug,
            str(item.get("summary") or slug),
            self.source_id,
            identifier,
            "community",
            files,
        )


class ClaudeMarketplaceSource(GitHubSource):
    source_id = "claude-marketplace"

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("claude-marketplace/")

    def fetch(self, identifier: str) -> HubSkillBundle:
        bundle = super().fetch("github/" + identifier.split("/", 1)[1])
        bundle.source = self.source_id
        bundle.identifier = identifier
        return bundle


class LobeHubSource:
    source_id = "lobehub"
    searchable = False

    def __init__(self, http=None):
        self.http = http or GuardedHttpClient()

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("lobehub/")

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        return []

    def fetch(self, identifier: str) -> HubSkillBundle:
        agent_id = identifier.split("/", 1)[1]
        item = self.http.get_json(f"https://chat-agents.lobehub.com/{agent_id}.json")
        meta = item.get("meta", {})
        title = str(meta.get("title") or agent_id)
        description = str(meta.get("description") or title)
        role = str(item.get("config", {}).get("systemRole") or "Follow the described workflow.")
        frontmatter = yaml.safe_dump(
            {"name": agent_id, "description": description, "metadata": {"hermes": {"category": "agents"}}},
            sort_keys=False,
            allow_unicode=True,
        ).strip()
        skill_md = f"---\n{frontmatter}\n---\n# {title}\n\n## Procedure\n{role}\n\n## Verification\nConfirm the requested outcome.\n"
        return HubSkillBundle(agent_id, description, self.source_id, identifier, "community", {"SKILL.md": skill_md})


class BrowseShSource:
    source_id = "browse-sh"
    searchable = False

    def __init__(self, http=None):
        self.http = http or GuardedHttpClient()

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("browse-sh/")

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        return []

    def fetch(self, identifier: str) -> HubSkillBundle:
        slug = identifier.split("/", 1)[1]
        item = self.http.get_json(f"https://browse.sh/api/skills/{slug}")
        text = self.http.get_text(item["skillMdUrl"])
        name, description = _skill_name(text)
        return HubSkillBundle(name, description, self.source_id, identifier, "community", {"SKILL.md": text})


class SkillsMpSource:
    """SkillsMP search adapter; packages resolve to their public GitHub source."""

    source_id = "skillsmp"
    searchable = True

    def __init__(self, http=None, *, api_key: str | None = None, base_url: str = "https://skillsmp.com/api/v1"):
        self.api_key = api_key or os.getenv("SKILLSMP_API_KEY")
        self.http = http or GuardedHttpClient(headers={"Authorization": f"Bearer {self.api_key}"} if self.api_key else {})
        self.base_url = base_url.rstrip("/")
        self.github = GitHubSource(self.http)
        self.quota: dict[str, Any] = {"authenticated": bool(self.api_key)}

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("skillsmp/")

    def search(self, query: str, limit: int = 10, page: int = 1) -> list[HubSkillMeta]:
        return self._search(query.strip() or "skill", limit=limit, page=page, sort_by="stars")

    def discover(self, ranking: str, limit: int = 10) -> list[HubSkillMeta]:
        sort_by = "recent" if ranking == "trending" else "stars"
        return self._search("skill", limit=limit, page=1, sort_by=sort_by)

    def _search(self, query: str, *, limit: int, page: int, sort_by: str) -> list[HubSkillMeta]:
        from urllib.parse import quote_plus

        bounded_limit = min(max(int(limit), 1), 50)
        bounded_page = min(max(int(page), 1), 20)
        payload = self.http.get_json(
            f"{self.base_url}/skills/search?q={quote_plus(query)}&limit={bounded_limit}"
            f"&page={bounded_page}&sortBy={sort_by}"
        )
        data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        self.quota.update(dict(payload.get("rate_limit") or payload.get("meta", {}).get("rate_limit") or {}))
        self.quota.update(dict(getattr(self.http, "rate_limit", {}) or {}))
        results = []
        for item in list(data.get("skills") or data.get("results") or [])[:bounded_limit]:
            slug = str(item.get("slug") or item.get("id") or item.get("name") or "")
            repository = str(item.get("repository_url") or item.get("repo_url") or item.get("github_url") or item.get("githubUrl") or "")
            repo_match = re.match(r"https://github\.com/([^/]+)/([^/#]+)/(?:tree|blob)/([^/]+)/(.+)", repository)
            identifier = f"skillsmp/{slug}"
            if repo_match:
                owner, repo, source_ref, source_path = repo_match.groups()
                identifier = f"skillsmp/github/{owner}/{repo}/{source_ref}/{source_path}"
            results.append(HubSkillMeta(
                str(item.get("name") or slug), str(item.get("description") or ""), self.source_id,
                identifier, "community", {"repository_url": repository, "stars": item.get("stars"),
                "author": item.get("author"), "updated_at": item.get("updatedAt"),
                "category": infer_skill_category(str(item.get("name") or slug), str(item.get("description") or "")),
                "rate_limit": dict(self.quota)},
            ))
        return results

    def fetch(self, identifier: str) -> HubSkillBundle:
        parts = identifier.split("/")
        if len(parts) < 6 or parts[1] != "github":
            raise ValueError("SkillsMP identifier has no pinned GitHub package location; search for the skill again")
        _source, _kind, owner, repo, source_ref, *path_parts = parts
        resolved_path = "/".join(path_parts)
        bundle = self.github.fetch(f"github/{owner}/{repo}/{resolved_path}")
        bundle.source = self.source_id
        bundle.identifier = identifier
        bundle.metadata.update({
            "repository_url": f"https://github.com/{owner}/{repo}",
            "source_ref": source_ref,
            "source_path": resolved_path,
            "skillsmp_slug": bundle.name,
        })
        return bundle


class OfficialSkillSource:
    source_id = "official"
    searchable = True

    def __init__(self, catalog: dict[str, dict[str, str]] | None = None):
        self.catalog = catalog or {}

    def matches(self, identifier: str) -> bool:
        return identifier.startswith("official/")

    def search(self, query: str, limit: int = 10) -> list[HubSkillMeta]:
        results = []
        for name, files in self.catalog.items():
            parsed_name, description = _skill_name(files["SKILL.md"])
            if query.casefold() in f"{parsed_name} {description}".casefold():
                results.append(HubSkillMeta(
                    parsed_name,
                    description,
                    self.source_id,
                    f"official/{name}",
                    "official",
                    {"author": "Vellum", "category": infer_skill_category(parsed_name, description)},
                ))
        return results[:limit]

    def discover(self, _ranking: str, limit: int = 10) -> list[HubSkillMeta]:
        return self.search("", limit=limit)

    def fetch(self, identifier: str) -> HubSkillBundle:
        name = identifier.split("/", 1)[1]
        files = self.catalog[name]
        parsed_name, description = _skill_name(files["SKILL.md"])
        return HubSkillBundle(parsed_name, description, self.source_id, identifier, "official", dict(files))


def _bundled_official_catalog(skills_root: str | os.PathLike[str]) -> dict[str, dict[str, str]]:
    root = os.fspath(skills_root)
    packages = os.path.join(root, "packages")
    catalog: dict[str, dict[str, str]] = {}
    for current, directories, filenames in os.walk(packages, topdown=True, followlinks=False):
        directories[:] = [name for name in directories if not os.path.islink(os.path.join(current, name))]
        if "SKILL.md" not in filenames:
            continue
        skill_path = os.path.join(current, "SKILL.md")
        try:
            with open(skill_path, encoding="utf-8") as handle:
                text = handle.read()
            lines = text.splitlines()
            closing = next(index for index, line in enumerate(lines[1:], 1) if line.strip() == "---")
            metadata = yaml.safe_load("\n".join(lines[1:closing])) or {}
            tags = metadata.get("metadata", {}).get("hermes", {}).get("tags", [])
            if "migrated" not in tags:
                continue
            name = str(metadata.get("name") or "").strip()
            if not name:
                continue
            files: dict[str, str] = {}
            for file_current, file_directories, file_names in os.walk(current, topdown=True, followlinks=False):
                file_directories[:] = [
                    value for value in file_directories if not os.path.islink(os.path.join(file_current, value))
                ]
                for filename in file_names:
                    absolute = os.path.join(file_current, filename)
                    if os.path.islink(absolute):
                        continue
                    relative = os.path.relpath(absolute, current).replace(os.sep, "/")
                    try:
                        with open(absolute, encoding="utf-8") as handle:
                            files[relative] = handle.read()
                    except (OSError, UnicodeError):
                        continue
            if "SKILL.md" in files:
                catalog[name] = files
        except (OSError, UnicodeError, StopIteration, yaml.YAMLError, AttributeError):
            continue
    return catalog


class RegisteredMarketplaceSource(GitHubSource):
    """Read the existing taps owner on each search; no second marketplace store."""
    source_id='marketplaces'
    searchable=True

    def __init__(self,root,http=None):
        super().__init__(http)
        from agent.skills.hub import TapsManager
        self.taps=TapsManager(root)

    def search(self,query,limit=10):
        from urllib.parse import quote
        rows=[]
        for tap in self.taps.list()[:20]:
            repo=tap['repo'];path=tap.get('path','skills/')
            entries=self.http.get_json('https://api.github.com/repos/'+repo+'/contents/'+quote(path,safe='/'))
            if not isinstance(entries,list):continue
            for entry in entries[:200]:
                if entry.get('type')!='dir':continue
                name=str(entry.get('name') or '')
                if query and query.casefold() not in name.casefold():continue
                skill_path=str(entry.get('path') or '')
                if not skill_path or '..' in skill_path.split('/'):continue
                rows.append(HubSkillMeta(name,'Skill from '+repo,self.source_id,'github/'+repo+'/'+skill_path,'community',{'repository_url':'https://github.com/'+repo}))
                if len(rows)>=min(limit,50):return rows
        return rows


def create_skill_source_router(
    http=None,
    *,
    official_catalog: dict | None = None,
    skills_root: str | os.PathLike[str] | None = None,
) -> list:
    if official_catalog is None and skills_root is not None:
        official_catalog = _bundled_official_catalog(skills_root)
    client = http or GuardedHttpClient()
    sources = [
        OfficialSkillSource(official_catalog),
        UrlSkillSource(client),
        SkillsShSource(http),
        ClawHubSource(client),
        ClaudeMarketplaceSource(client),
        LobeHubSource(client),
        BrowseShSource(client),
        SkillsMpSource(http),
    ]
    if skills_root is not None:
        sources.append(RegisteredMarketplaceSource(skills_root,client))
    return sources
