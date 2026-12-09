"""GitHub pull requests, issues, diffs and checks for Vellum's own pages.

Reads try the user's own `gh` login, then Vellum's saved GitHub connection. A change is sent once, with one
credential: the connection the user made in Plugins, or `gh` when there is none.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
import time
from calendar import timegm
from functools import lru_cache
from typing import Any

import httpx

from agent.contracts import github_workspace as c

API = "https://api.github.com"
MAX_FILES = 300
MAX_PATCH = 120_000
MAX_LOG = 8 * 1024 * 1024
_FAILED = {"FAILURE", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"}
_TRUSTED = {"OWNER", "MEMBER", "COLLABORATOR"}
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
_UNSEEN = "GitHub has no such page, or this account can't see it."


class GitHubWorkspaceError(ValueError):
    """A message the user can act on."""


def gh_token() -> str:
    executable = shutil.which("gh")
    if not executable:
        return ""
    try:
        done = subprocess.run([executable, "auth", "token", "--hostname", "github.com"], capture_output=True, text=True, timeout=6, stdin=subprocess.DEVNULL,
                              creationflags=_NO_WINDOW, env=dict(os.environ, GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1"))
    except (OSError, subprocess.SubprocessError):
        return ""
    return done.stdout.strip() if done.returncode == 0 else ""


_ROW = "number title url createdAt updatedAt author{login avatarUrl(size:48)} assignees(first:10){nodes{login avatarUrl(size:48)}} repository{nameWithOwner} comments{totalCount} labels(first:6){nodes{name color}}"
_PULL_ROW = _ROW + """ prState:state isDraft additions deletions headRefName baseRefName mergeable reviewDecision
 reviewRequests(first:10){nodes{requestedReviewer{... on User{login} ... on Team{name}}}}
 head:commits(last:1){nodes{commit{statusCheckRollup{state}}}}"""
_SEARCH = """query($q:String!,$after:String){viewer{login} search(query:$q,type:ISSUE,first:40,after:$after){issueCount pageInfo{hasNextPage endCursor}
 nodes{__typename ... on PullRequest{%s} ... on Issue{%s issueState:state}}}}""" % (_PULL_ROW, _ROW)
_COMMENT = "id author{__typename login} authorAssociation body createdAt url"
_PULL = """query($o:String!,$r:String!,$n:Int!){viewer{login} repository(owner:$o,name:$r){viewerPermission mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
 pullRequest(number:$n){%s id body changedFiles headRefOid isCrossRepository mergeStateStatus viewerCanUpdate
 checks:commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{__typename
  ... on CheckRun{id databaseId name status conclusion detailsUrl startedAt completedAt title checkSuite{workflowRun{databaseId workflow{name}}}}
  ... on StatusContext{id context state targetUrl description}}}}}}}
 history:commits(last:40){totalCount nodes{commit{oid messageHeadline committedDate url author{name user{login}}}}}
 reviewThreads(first:60){nodes{isResolved isOutdated path line comments(first:20){nodes{%s}}}}
 reviews(last:40){nodes{id author{__typename login} authorAssociation body state submittedAt url}}
 talk:comments(last:60){nodes{%s}}}}}""" % (_PULL_ROW, _COMMENT, _COMMENT)
_ISSUE = """query($o:String!,$r:String!,$n:Int!){viewer{login} repository(owner:$o,name:$r){issue(number:$n){%s id body issueState:state viewerCanUpdate
 talk:comments(last:80){nodes{%s}}}}}""" % (_ROW, _COMMENT)


def _nodes(value: Any) -> list[dict[str, Any]]:
    return [row for row in ((value or {}).get("nodes") or []) if row]


def _login(value: Any) -> str:
    return str((value or {}).get("login") or "ghost")


def _avatar(value: Any) -> str:
    url = str((value or {}).get("avatarUrl") or "")
    return url if url.startswith("https://avatars.githubusercontent.com/") else ""


def _group(row: dict[str, Any], viewer: str) -> str:
    if any((entry.get("requestedReviewer") or {}).get("login") == viewer for entry in _nodes(row.get("reviewRequests"))):
        return "reviewing"
    return "authored" if _login(row.get("author")) == viewer else "others"


def _trusted(row: dict[str, Any]) -> bool:
    return row.get("authorAssociation") in _TRUSTED or (row.get("author") or {}).get("__typename") == "Bot"


def _rollup(row: dict[str, Any]) -> str:
    nodes = _nodes(row.get("head"))
    state = (((nodes[0].get("commit") or {}).get("statusCheckRollup") or {}).get("state") or "") if nodes else ""
    return {"SUCCESS": "passing", "FAILURE": "failing", "ERROR": "failing", "PENDING": "running", "EXPECTED": "running"}.get(state, "")


def item(row: dict[str, Any], kind: str) -> dict[str, Any]:
    state = str(row.get("prState") or row.get("issueState") or "OPEN").lower()
    return dict(kind=kind, repo=row["repository"]["nameWithOwner"], number=row["number"], title=row.get("title") or "", url=row.get("url") or "",
                state="draft" if state == "open" and row.get("isDraft") else state, author=_login(row.get("author")), avatar=_avatar(row.get("author")),
                people=[c.GitHubPerson(login=_login(who), avatar=_avatar(who)) for who in _nodes(row.get("assignees"))],
                created_at=row.get("createdAt") or "", updated_at=row.get("updatedAt") or "", comments=(row.get("comments") or {}).get("totalCount") or 0,
                labels=[c.GitHubLabel(name=label["name"], color=label.get("color") or "") for label in _nodes(row.get("labels"))],
                additions=row.get("additions") or 0, deletions=row.get("deletions") or 0, head=row.get("headRefName") or "", base=row.get("baseRefName") or "",
                checks=_rollup(row), conflict=row.get("mergeable") == "CONFLICTING", review=str(row.get("reviewDecision") or "").lower())


def check(row: dict[str, Any]) -> c.GitHubCheck:
    if row.get("__typename") == "StatusContext":
        state = {"SUCCESS": "passed", "PENDING": "running", "EXPECTED": "running"}.get(row.get("state") or "", "failing")
        return c.GitHubCheck(id=row.get("id") or row["context"], name=row["context"], state=state, detail=row.get("description") or "", url=row.get("targetUrl") or "")
    run = (row.get("checkSuite") or {}).get("workflowRun") or {}
    conclusion = row.get("conclusion") or ""
    state = ("running" if row.get("status") != "COMPLETED" else "failing" if conclusion in _FAILED else "cancelled" if conclusion == "CANCELLED"
             else "passed" if conclusion == "SUCCESS" else "skipped")
    return c.GitHubCheck(id=row.get("id") or row["name"], name=row["name"], group=(run.get("workflow") or {}).get("name") or "", state=state,
                         detail=row.get("title") or "", url=row.get("detailsUrl") or "", job_id=(row.get("databaseId") or 0) if run else 0,
                         run_id=run.get("databaseId") or 0, seconds=_seconds(row.get("startedAt"), row.get("completedAt")))


def _seconds(start: str | None, end: str | None) -> int:
    try:
        begin, finish = (timegm(time.strptime(text, "%Y-%m-%dT%H:%M:%SZ")) for text in (start, end))
    except (TypeError, ValueError):
        return 0
    return max(0, finish - begin)


_ORDER = {"failing": 0, "cancelled": 1, "running": 2, "passed": 3, "skipped": 4}


class GitHubWorkspace:
    def __init__(self, *, service=None, transport=None, gh=gh_token, clock=time.monotonic):
        self._service, self._transport, self._gh, self._clock = service, transport, gh, clock
        self._gh_value: tuple[float, str] = (-1e9, "")
        self._cache: dict[str, tuple[float, c.GitHubDetail]] = {}
        self._lock = threading.Lock()

    # ---- credentials and transport ----

    def _connection(self):
        if self._service is None:
            from agent.plugins.github_connection import github_service
            return github_service()
        return self._service

    def _tokens(self) -> list[str]:
        service = self._connection()
        if not service.enabled():
            raise GitHubWorkspaceError("Turn on GitHub in Plugins first.")
        if self._clock() - self._gh_value[0] > 300:
            self._gh_value = (self._clock(), self._gh())
        saved = service.load() or {}
        own = str(saved.get("access_token") or "") if saved.get("status") != "reauthorization_required" else ""
        tokens = [token for token in (self._gh_value[1], own) if token]
        if not tokens:
            raise GitHubWorkspaceError("Sign in with GitHub in Plugins first.")
        return list(dict.fromkeys(tokens))

    def _client(self) -> httpx.Client:
        return httpx.Client(base_url=API, timeout=30, transport=self._transport, follow_redirects=True,
                            headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "vellum-desktop"})

    def _send(self, method: str, path: str, token: str, **kwargs: Any) -> httpx.Response:
        try:
            with self._client() as client:
                return client.request(method, path, headers={"Authorization": "Bearer " + token}, **kwargs)
        except httpx.HTTPError as exc:
            raise GitHubWorkspaceError("GitHub can't be reached. Check your internet connection.") from exc

    @staticmethod
    def _problem(response: httpx.Response) -> GitHubWorkspaceError:
        try:
            body = response.json()
            causes = [str(row.get("message") or "") for row in body.get("errors") or [] if isinstance(row, dict)]
            said = (next((cause for cause in causes if cause), "") or str(body.get("message") or ""))[:240]
        except (ValueError, AttributeError):
            said = ""
        if response.status_code == 401:
            return GitHubWorkspaceError("GitHub no longer accepts this sign-in. Reconnect GitHub in Plugins.")
        if response.status_code in (403, 429) and "rate limit" in said.casefold():
            return GitHubWorkspaceError("GitHub's hourly limit is used up. Try again in a little while.")
        if response.status_code == 404:
            return GitHubWorkspaceError(_UNSEEN)
        return GitHubWorkspaceError(said or f"GitHub answered with an error ({response.status_code}).")

    def _read(self, path: str, **params: Any) -> Any:
        problem: GitHubWorkspaceError | None = None
        for token in self._tokens():
            response = self._send("GET", path, token, params=params)
            if response.status_code < 300:
                return response.json()
            problem = self._problem(response)
            if response.status_code not in (401, 403, 404):
                break
        raise problem or GitHubWorkspaceError("GitHub did not answer.")

    def _query(self, query: str, variables: dict[str, Any], wanted: str = "") -> dict[str, Any]:
        """A read. `wanted` is the field of `repository` that must be there, or the next credential is tried."""
        problem: GitHubWorkspaceError | None = None
        for token in self._tokens():
            response = self._send("POST", "/graphql", token, json={"query": query, "variables": variables})
            if response.status_code >= 300:
                problem = self._problem(response)
                if response.status_code in (401, 403):
                    continue
                break
            body = response.json()
            data = body.get("data") or {}
            if data and (not wanted or (data.get("repository") or {}).get(wanted)):
                return data
            said = str(((body.get("errors") or [{}])[0] or {}).get("message") or "")
            problem = GitHubWorkspaceError(_UNSEEN if "Could not resolve" in said or not said else said[:240])
        raise problem or GitHubWorkspaceError("GitHub did not answer.")

    def _write(self, method: str, path: str, body: Any = None) -> dict[str, Any]:
        response = self._send(method, path, self._tokens()[-1], json=body)
        if response.status_code >= 300:
            raise self._problem(response)
        data = response.json() if response.content else {}
        if path == "/graphql" and data.get("errors"):
            raise GitHubWorkspaceError(str(data["errors"][0].get("message") or "GitHub refused this change.")[:240])
        return data

    # ---- reading ----

    def items(self, kind: str, *, scope: str = "involved", state: str = "open", repo: str = "", repos: list[str] | None = None, q: str = "",
              sort: str = "updated", draft: str = "", review: str = "", checks: str = "", cursor: str = "") -> c.GitHubItemList:
        words = ["is:pr" if kind == "pull" else "is:issue", "archived:false"]
        if state in ("open", "closed") or state == "merged" and kind == "pull":
            words.append("is:" + state)
            if state == "closed" and kind == "pull":
                words.append("-is:merged")
        for name in repos or ([repo] if repo else []):
            valid_repo(name)
            words.append("repo:" + name)
        if kind == "pull":
            words += [word for word in ({"only": "draft:true", "hide": "draft:false"}.get(draft),
                                        {"approved": "review:approved", "changes": "review:changes_requested", "required": "review:required", "none": "review:none"}.get(review),
                                        {"passing": "status:success", "failing": "status:failure", "pending": "status:pending"}.get(checks)) if word]
        mine = {"mine": "author:@me", "review": "review-requested:@me", "assigned": "assignee:@me", "involved": "involves:@me", "mentioned": "mentions:@me"}.get(scope, "")
        if mine or not (repo or repos):
            words.append(mine or "involves:@me")
        text = re.sub(r"\s+", " ", q).strip()[:200]
        order = "sort:" + {"created": "created-desc", "oldest": "created-asc"}.get(sort, "updated-desc")
        data = self._query(_SEARCH, {"q": " ".join([*words, order, text]).strip(), "after": cursor or None})
        found = data.get("search") or {}
        page, viewer = found.get("pageInfo") or {}, _login(data.get("viewer"))
        return c.GitHubItemList(items=[c.GitHubItem(**item(row, kind), group=_group(row, viewer)) for row in _nodes(found) if row.get("number")],
                                total=found.get("issueCount") or 0, next_cursor=(page.get("endCursor") or "") if page.get("hasNextPage") else "")

    def repositories(self, query: str = "") -> list[str]:
        """The user's repositories, most recently pushed first (kept for five minutes); with a query, GitHub's search too."""
        kept = getattr(self, "_repos", None)
        if not kept or self._clock() - kept[0] > 300:
            rows = self._read("/user/repos", sort="pushed", per_page=100, affiliation="owner,collaborator,organization_member")
            kept = self._repos = (self._clock(), [row["full_name"] for row in rows if isinstance(row, dict) and row.get("full_name")])
        mine = list(kept[1])
        text = query.strip()
        if not text:
            return mine
        hits = [name for name in mine if text.casefold() in name.casefold()]
        if len(hits) < 8 and len(text) >= 2 and re.fullmatch(r"[\w./-]+", text):
            owner, _, name = text.partition("/")
            q = f"{name} user:{owner} in:name" if name and owner else f"{text} in:name"
            try:
                rows = (self._read("/search/repositories", q=q, per_page=15, sort="stars") or {}).get("items") or []
                hits += [row["full_name"] for row in rows if isinstance(row, dict) and row.get("full_name") and row["full_name"] not in hits]
            except GitHubWorkspaceError:
                pass
        return hits[:40]

    def branches_of(self, repo: str) -> c.GitHubBranches:
        valid_repo(repo)
        default = str((self._read(f"/repos/{repo}") or {}).get("default_branch") or "")
        rows = self._read(f"/repos/{repo}/branches", per_page=100)
        names = [row["name"] for row in rows if isinstance(row, dict) and row.get("name")]
        rest = sorted((name for name in names if name != default), key=str.casefold)
        return c.GitHubBranches(repo=repo, default=default, branches=([default] if default else []) + rest)

    def forget(self, repo: str, number: int) -> None:
        with self._lock:
            self._cache.pop(f"{repo}#{number}".casefold(), None)

    def pull(self, repo: str, number: int, *, max_age: float = 0) -> c.GitHubDetail:
        owner, name = valid_repo(repo)
        key = f"{repo}#{number}".casefold()
        with self._lock:
            kept = self._cache.get(key)
        if kept and self._clock() - kept[0] < max_age:
            return kept[1]
        data = self._query(_PULL, {"o": owner, "r": name, "n": number}, "pullRequest")
        home, row = data["repository"], data["repository"]["pullRequest"]
        head = _nodes(row.get("checks"))
        contexts = _nodes(((head[0].get("commit") or {}).get("statusCheckRollup") or {}).get("contexts")) if head else []
        checks = sorted((check(entry) for entry in contexts), key=lambda entry: (_ORDER[entry.state], entry.group.casefold(), entry.name.casefold()))
        threads = [c.GitHubThread(path=entry.get("path") or "", line=entry.get("line") or 0, resolved=bool(entry.get("isResolved")), outdated=bool(entry.get("isOutdated")),
                                  comments=[{"id": said["id"], "author": _login(said.get("author")), "body": said.get("body") or "", "at": said.get("createdAt") or "",
                                             "url": said.get("url") or "", "trusted": _trusted(said)} for said in _nodes(entry.get("comments"))])
                   for entry in _nodes(row.get("reviewThreads"))]
        timeline = _talk(row)
        timeline += [c.GitHubEvent(id=entry["id"], kind="review", author=_login(entry.get("author")), at=entry.get("submittedAt") or "", body=entry.get("body") or "",
                                   state=str(entry.get("state") or "").lower(), url=entry.get("url") or "", trusted=_trusted(entry))
                     for entry in _nodes(row.get("reviews")) if entry.get("body") or entry.get("state") in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED")]
        for entry in _nodes(row.get("history")):
            commit = entry.get("commit") or {}
            author = commit.get("author") or {}
            timeline.append(c.GitHubEvent(id=commit.get("oid") or "", kind="commit", author=(author.get("user") or {}).get("login") or author.get("name") or "",
                                          at=commit.get("committedDate") or "", body=commit.get("messageHeadline") or "", url=commit.get("url") or ""))
        detail = c.GitHubDetail(**item(row, "pull"), body=row.get("body") or "", viewer=_login(data.get("viewer")), can_update=bool(row.get("viewerCanUpdate")),
                                can_merge=home.get("viewerPermission") in ("ADMIN", "MAINTAIN", "WRITE"), fork=bool(row.get("isCrossRepository")),
                                head_sha=row.get("headRefOid") or "", changed_files=row.get("changedFiles") or 0, commits=(row.get("history") or {}).get("totalCount") or 0,
                                mergeable=str(row.get("mergeable") or "").lower(), merge_state=str(row.get("mergeStateStatus") or "").lower(),
                                merge_methods=[method for method, field in (("squash", "squashMergeAllowed"), ("merge", "mergeCommitAllowed"), ("rebase", "rebaseMergeAllowed")) if home.get(field)],
                                reviewers=[who.get("login") or who.get("name") or "" for who in ((entry.get("requestedReviewer") or {}) for entry in _nodes(row.get("reviewRequests"))) if who],
                                assignees=[_login(entry) for entry in _nodes(row.get("assignees"))], check_list=checks, threads=threads,
                                timeline=sorted(timeline, key=lambda entry: entry.at))
        with self._lock:
            self._cache[key] = (self._clock(), detail)
            while len(self._cache) > 60:
                self._cache.pop(next(iter(self._cache)))
        return detail

    def issue(self, repo: str, number: int) -> c.GitHubDetail:
        owner, name = valid_repo(repo)
        data = self._query(_ISSUE, {"o": owner, "r": name, "n": number}, "issue")
        row = data["repository"]["issue"]
        return c.GitHubDetail(**item(row, "issue"), body=row.get("body") or "", viewer=_login(data.get("viewer")), can_update=bool(row.get("viewerCanUpdate")),
                              assignees=[_login(entry) for entry in _nodes(row.get("assignees"))], timeline=_talk(row))

    def files(self, repo: str, number: int) -> c.GitHubFiles:
        valid_repo(repo)
        rows: list[c.GitHubFile] = []
        for page in range(1, MAX_FILES // 100 + 1):
            batch = self._read(f"/repos/{repo}/pulls/{number}/files", per_page=100, page=page)
            for row in batch:
                patch = row.get("patch") or ""
                shown = patch if len(patch) <= MAX_PATCH else ""
                rows.append(c.GitHubFile(path=row["filename"], previous_path=row.get("previous_filename") or "", status=row.get("status") or "modified",
                                         additions=row.get("additions") or 0, deletions=row.get("deletions") or 0, patch=shown,
                                         note="" if shown else "Too large to show here." if patch or row.get("changes") else "No text changes to show."))
            if len(batch) < 100:
                return c.GitHubFiles(files=rows)
        return c.GitHubFiles(files=rows, truncated=True)

    def pull_for_branch(self, repo: str, branch: str) -> int:
        owner, name = valid_repo(repo)
        data = self._query("""query($o:String!,$r:String!,$b:String!){repository(owner:$o,name:$r){id pullRequests(headRefName:$b,first:5,orderBy:{field:CREATED_AT,direction:DESC})
 {nodes{number state isCrossRepository}}}}""", {"o": owner, "r": name, "b": branch}, "id")
        rows = [row for row in _nodes(data["repository"].get("pullRequests")) if not row.get("isCrossRepository")]
        rows.sort(key=lambda row: row.get("state") != "OPEN")
        return rows[0]["number"] if rows else 0

    def badges(self, wanted: list[tuple[str, int, str]]) -> list[dict[str, Any] | None]:
        """Title, state and size of many pull requests at once, each given as (repository, number or 0, branch)."""
        row = """number title url prState:state isDraft isCrossRepository additions deletions repository{nameWithOwner}
 head:commits(last:1){nodes{commit{statusCheckRollup{state}}}}"""
        found: list[dict[str, Any] | None] = []
        for start in range(0, len(wanted), 25):
            names, parts, values = [], [], {}
            batch = wanted[start:start + 25]
            for at, (repo, number, branch) in enumerate(batch):
                owner, name = valid_repo(repo)
                values |= {f"o{at}": owner, f"r{at}": name, f"x{at}": number or branch}
                names.append(f"$o{at}:String!,$r{at}:String!,$x{at}:{'Int' if number else 'String'}!")
                pick = (f"pullRequest(number:$x{at}){{{row}}}" if number
                        else f"pullRequests(headRefName:$x{at},first:5,orderBy:{{field:CREATED_AT,direction:DESC}}){{nodes{{{row}}}}}")
                parts.append(f"p{at}:repository(owner:$o{at},name:$r{at}){{{pick}}}")
            data = self._query(f"query({','.join(names)}){{{' '.join(parts)}}}", values)
            for at, (_, number, _) in enumerate(batch):
                home = data.get(f"p{at}") or {}
                if number:
                    hit = home.get("pullRequest")
                else:
                    rows = [entry for entry in _nodes(home.get("pullRequests")) if not entry.get("isCrossRepository")]
                    hit = min(rows, key=lambda entry: entry.get("prState") != "OPEN", default=None)
                found.append({key: value for key, value in item(hit, "pull").items() if key in ("repo", "number", "title", "url", "state", "additions", "deletions", "checks")} if hit else None)
        return found

    def log(self, repo: str, job_id: int) -> c.GitHubLog:
        """The end of one job's log, up to its last error when there is one."""
        valid_repo(repo)
        problem: GitHubWorkspaceError | None = None
        for token in self._tokens():
            kept = b""
            try:
                with self._client() as client, client.stream("GET", f"/repos/{repo}/actions/jobs/{job_id}/logs", headers={"Authorization": "Bearer " + token}) as response:
                    if response.status_code >= 300:
                        response.read()
                        problem = self._problem(response)
                        continue
                    for chunk in response.iter_bytes():
                        kept = (kept + chunk)[-MAX_LOG:]
            except httpx.HTTPError as exc:
                raise GitHubWorkspaceError("GitHub can't be reached. Check your internet connection.") from exc
            return tail(kept.decode("utf-8", "replace"))
        raise problem or GitHubWorkspaceError("GitHub has no log for this check.")

    # ---- changing ----

    def merge(self, args: c.PullMerge) -> dict[str, Any]:
        self._write("PUT", f"/repos/{args.repo}/pulls/{args.number}/merge", {"merge_method": args.method, "sha": args.head_sha})
        self.forget(args.repo, args.number)
        return {"changed": True, "_message": f"Merged {args.repo}#{args.number}."}

    def open_pull(self, repo: str, *, head: str, base: str, title: str, body: str) -> tuple[int, str]:
        valid_repo(repo)
        made = self._write("POST", f"/repos/{repo}/pulls", {"head": head, "base": base, "title": title, "body": body})
        return int(made["number"]), str(made.get("html_url") or "")

    def author(self) -> tuple[str, str]:
        """The account's name, and the address GitHub gives it so its own stays private."""
        user = self._read("/user")
        return str(user.get("name") or user["login"]), f"{user['id']}+{user['login']}@users.noreply.github.com"

    def make_repository(self, name: str, *, private: bool) -> str:
        return str(self._write("POST", "/user/repos", {"name": name, "private": private})["full_name"])

    def update(self, args: c.ItemUpdate) -> dict[str, Any]:
        owner, name = valid_repo(args.repo)
        pull, issue = f"/repos/{args.repo}/pulls/{args.number}", f"/repos/{args.repo}/issues/{args.number}"
        change = args.change
        if args.kind == "issue" and change not in ("comment", "close", "reopen"):
            raise GitHubWorkspaceError("Issues can only be commented on, closed or reopened.")
        if change in ("comment", "request_changes") and not args.body:
            raise GitHubWorkspaceError("Write something first.")
        if change == "comment":
            self._write("POST", issue + "/comments", {"body": args.body})
        elif change in ("approve", "request_changes"):
            self._write("POST", pull + "/reviews", {"event": change.upper(), **({"body": args.body} if args.body else {})})
        elif change in ("close", "reopen"):
            self._write("PATCH", issue if args.kind == "issue" else pull, {"state": "closed" if change == "close" else "open"})
        elif change == "update_branch":
            self._write("PUT", pull + "/update-branch", {})
        elif change in ("ready", "draft"):
            data = self._query("query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id}}}",
                               {"o": owner, "r": name, "n": args.number}, "pullRequest")
            mutation = "markPullRequestReadyForReview" if change == "ready" else "convertPullRequestToDraft"
            self._write("POST", "/graphql", {"query": "mutation($id:ID!){%s(input:{pullRequestId:$id}){clientMutationId}}" % mutation,
                                             "variables": {"id": data["repository"]["pullRequest"]["id"]}})
        else:
            runs = {entry.run_id for entry in self.pull(args.repo, args.number).check_list if entry.run_id and entry.state in ("failing", "cancelled")}
            if not runs:
                raise GitHubWorkspaceError("There is no failed GitHub Actions run to start again.")
            for run in sorted(runs):
                self._write("POST", f"/repos/{args.repo}/actions/runs/{run}/rerun-failed-jobs", {})
        self.forget(args.repo, args.number)
        done = {"comment": "Comment posted.", "approve": "Approved.", "request_changes": "Changes requested.", "ready": "Marked ready for review.", "draft": "Changed to a draft.",
                "close": "Closed.", "reopen": "Reopened.", "update_branch": "Updating the branch.", "rerun_checks": "Running the failed checks again."}
        return {"changed": True, "_message": done[change]}


def valid_repo(repo: str) -> tuple[str, str]:
    owner, _, name = (repo or "").partition("/")
    if not re.match(c.REPO_PATTERN, repo or "") or name in (".", ".."):
        raise GitHubWorkspaceError("Choose a repository like owner/name.")
    return owner, name


def _talk(row: dict[str, Any]) -> list[c.GitHubEvent]:
    return [c.GitHubEvent(id=entry["id"], kind="comment", author=_login(entry.get("author")), at=entry.get("createdAt") or "", body=entry.get("body") or "",
                          url=entry.get("url") or "", trusted=_trusted(entry)) for entry in _nodes(row.get("talk"))]


def tail(text: str, lines: int = 160) -> c.GitHubLog:
    rows = [re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", re.sub(r"^﻿?\d{4}-\d\d-\d\dT[\d:.]+Z ", "", row)) for row in text.splitlines()]
    errors = [index for index, row in enumerate(rows) if "##[error]" in row]
    end = min(len(rows), errors[-1] + 5) if errors else len(rows)
    start = max(0, end - lines)
    shown = "\n".join(rows[start:end]).replace("##[error]", "Error: ").replace("##[group]", "").replace("##[endgroup]", "")
    return c.GitHubLog(text=shown[-40_000:], truncated=start > 0)


@lru_cache(maxsize=1)
def github_workspace() -> GitHubWorkspace:
    return GitHubWorkspace()
