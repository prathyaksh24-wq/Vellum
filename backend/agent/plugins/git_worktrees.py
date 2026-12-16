"""Git worktrees for chats: each task or pull request gets its own folder and branch.

Vellum only ever adds and removes worktrees of repositories the user added (or that Vellum cloned for them). It never
switches, resets or cleans a folder that is already there, so the user's own checkout is left alone.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Any

from agent.contracts import github_workspace as c
from agent.plugins.github_workspace import GitHubWorkspaceError, valid_repo

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
# Nothing a repository's own configuration names may run just because Vellum looked at it.
_SAFE = ["-c", "core.fsmonitor=false", "-c", "core.longpaths=true", "-c", "core.quotepath=false"]
_BRANCH = re.compile(r"^(?![-/.])(?!.*(?:\.\.|//|@\{|\.lock$|[/.]$))[\w./@+#-]{1,180}$")
_REMOTE = re.compile(r"github\.com[:/]+(?P<repo>[A-Za-z0-9-]+/[A-Za-z0-9._-]+?)(?:\.git)?/?$", re.I)
MAX_PATCH = 120_000
MAX_FILES = 300
_SKIP = {"node_modules", "appdata", "venv", "vendor", "dist", "build", "target", "library", "site-packages"}


def root() -> Path:
    from agent.desktop_runtime import workspace_root
    return workspace_root() / "data" / "github"


def git(folder: Path | str, *args: str, timeout: float = 30, check: bool = True, env: dict[str, str] | None = None, allow: tuple[int, ...] = (0,)) -> str:
    executable = shutil.which("git")
    if not executable:
        raise GitHubWorkspaceError("Git isn't installed on this computer.")
    try:
        done = subprocess.run([executable, *_SAFE, *args], cwd=str(folder), capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL, creationflags=_NO_WINDOW,
                              env=dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never", GIT_OPTIONAL_LOCKS="0", LC_ALL="C", **(env or {})))
    except subprocess.TimeoutExpired:
        raise GitHubWorkspaceError("Git took too long. Try again.") from None
    except OSError:
        raise GitHubWorkspaceError("Git could not open that folder.") from None
    if check and done.returncode not in allow:
        said = [line for line in done.stderr.decode("utf-8", "replace").splitlines() if line.strip()]
        reason = next((line for line in said if line.startswith(("fatal:", "error:"))), said[-1] if said else "")
        raise GitHubWorkspaceError(re.sub(r"^(?:fatal|error): ", "", reason)[:240] or "Git could not do that.")
    return done.stdout.decode("utf-8", "replace")


def same(left: str | Path, right: str | Path) -> bool:
    return os.path.normcase(os.path.realpath(left)) == os.path.normcase(os.path.realpath(right))


class SidebarFolders:
    """The user's one list of folders (ADR 0012), as the sidebar keeps it beside the chats. Every way of adding a
    project puts its folder here; the repositories Vellum works with are the git folders on it."""

    @staticmethod
    def _owner():
        from agent.app_actions.runtime import get_app_action_runtime

        return get_app_action_runtime()._conversation_service()

    def paths(self) -> list[str]:
        return [row["path"] for row in self._owner().sidebar()["folders"]]

    def add(self, path: str, *, append: bool = False) -> None:
        self._owner().change_sidebar("folder.add", {"path": path, "append": append})

    def remove(self, path: str) -> None:
        try:
            self._owner().change_sidebar("folder.remove", {"path": path})
        except ValueError:
            pass  # already off the list


def _is_repository(path: str) -> bool:
    """A folder that is a git checkout's top: its .git is a folder, or a file in a worktree."""
    return bool(path) and os.path.exists(os.path.join(path, ".git"))


class Worktrees:
    def __init__(self, folder: Path | None = None, folders: Any = None):
        """folders: the user's folder list (SidebarFolders in the app). Without one, as in tests, the repositories
        are kept in this store's own file."""
        self._folder = folder
        self._folders = folders
        self._lock = threading.RLock()
        self._making = threading.Lock()

    # ---- what Vellum remembers: repositories, and which chat works where ----

    @property
    def folder(self) -> Path:
        return self._folder or root()

    def _state(self) -> dict[str, Any]:
        try:
            data = json.loads((self.folder / "workspace.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        data = data if isinstance(data, dict) else {}
        return {"repositories": [p for p in data.get("repositories") or [] if isinstance(p, str)],
                "links": {k: v for k, v in (data.get("links") or {}).items() if isinstance(v, dict)},
                "projects": {k: v for k, v in (data.get("projects") or {}).items() if isinstance(v, str)},
                "scripts": {k: v for k, v in (data.get("scripts") or {}).items() if isinstance(v, list)}}

    def _save(self, state: dict[str, Any]) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        temporary = self.folder / "workspace.tmp"
        temporary.write_text(json.dumps(state, indent=1), encoding="utf-8")
        os.replace(temporary, self.folder / "workspace.json")

    def links(self) -> dict[str, dict[str, Any]]:
        with self._lock:
            return self._state()["links"]

    def link(self, conversation_id: str) -> dict[str, Any]:
        return self.links().get(conversation_id) or {}

    def set_link(self, conversation_id: str, **changes: Any) -> dict[str, Any]:
        with self._lock:
            state = self._state()
            record = {**(state["links"].pop(conversation_id, None) or {}), **changes}
            state["links"][conversation_id] = record
            state["links"] = dict(list(state["links"].items())[-500:])
            self._save(state)
            return record

    def unlink(self, conversation_id: str) -> None:
        with self._lock:
            state = self._state()
            if state["links"].pop(conversation_id, None) is not None:
                self._save(state)

    def change_link(self, args: c.LinkChange) -> dict[str, Any]:
        if args.unlink:
            self.unlink(args.conversation_id)
            return {"changed": True, "_message": "This chat no longer follows a pull request."}
        changes: dict[str, Any] = {}
        if args.repo:
            valid_repo(args.repo)
            changes |= {"repo": args.repo, "number": args.number}
        if args.auto_fix is not None:
            changes |= {"auto_fix": args.auto_fix, "paused": "", "attempts": 0}
            seen = self.link(args.conversation_id).get("seen")
            if args.auto_fix and isinstance(seen, list):  # a failure still standing is worth another try
                changes["seen"] = [key for key in seen if not str(key).startswith(("checks:", "conflict:"))]
        record = self.set_link(args.conversation_id, **changes)
        if args.auto_fix is not None and not (record.get("repo") and record.get("number")):
            self.set_link(args.conversation_id, auto_fix=False)
            raise GitHubWorkspaceError("This chat has no pull request yet.")
        message = "Auto-fix is on." if args.auto_fix else "Auto-fix is off." if args.auto_fix is False else "This chat now follows the pull request."
        return {"changed": True, "link": public(args.conversation_id, record).model_dump(), "_message": message}

    def chat_folder(self, conversation_id: str) -> str:
        """Where this chat's commands and coding agents work: its own worktree, or its project's folder; empty when it has neither."""
        if not conversation_id:
            return ""
        path = str(self.link(conversation_id).get("path") or "") or self._project_folder(conversation_id)
        return path if path and Path(path).is_dir() else ""

    def chat_folders(self) -> dict[str, str]:
        """Every chat's working folder at once: what chat_folder gives one chat, for all of them."""
        state = self._state()
        found = {key: str(link.get("path") or "") for key, link in state["links"].items() if link.get("path")}
        if state["projects"]:
            try:
                from agent.app_actions.runtime import get_app_action_runtime

                rows = get_app_action_runtime()._conversation_service().list_view()
            except Exception:  # noqa: BLE001 - chats are not loaded yet; worktree links still count
                rows = []
            for row in rows:
                key = str(row.get("id") or row.get("thread_id") or "")
                folder = state["projects"].get(str(row.get("projectId") or ""), "")
                if key and folder and key not in found:
                    found[key] = folder
        there = {folder: Path(folder).is_dir() for folder in set(found.values())}
        return {key: folder for key, folder in found.items() if there[folder]}

    def _project_folder(self, conversation_id: str) -> str:
        folders = self._state()["projects"]
        return folders.get(self._project_of(conversation_id), "") if folders else ""

    @staticmethod
    def _project_of(conversation_id: str) -> str:
        from agent.app_actions.runtime import get_app_action_runtime

        rows = get_app_action_runtime()._conversation_service().list_view()
        return next((str(row.get("projectId") or "") for row in rows if conversation_id in (row.get("id"), row.get("thread_id"))), "")

    def is_worktree(self, path: str) -> bool:
        try:
            return not self.find(path)[1]["main"]
        except GitHubWorkspaceError:
            return False

    def follow(self, path: str, branch: str) -> None:
        """The chats in a folder move with it to another branch, and leave the old branch's pull request."""
        for key, link in self.links().items():
            if link.get("path") and same(link["path"], path) and link.get("branch") != branch:
                self.set_link(key, branch=branch, number=0, auto_fix=False, paused="", seen=None, attempts=0)

    def set_project(self, project_id: str, path: str) -> None:
        with self._lock:
            state = self._state()
            state["projects"].pop(project_id, None)
            if path:
                state["projects"][project_id] = path
            self._save(state)

    def projects_at(self, path: str) -> list[str]:
        return [key for key, folder in self._state()["projects"].items() if same(folder, path)]

    def scripts(self, home: str) -> list[dict[str, str]]:
        return next((rows for path, rows in self._state()["scripts"].items() if same(path, home)), [])

    def set_scripts(self, home: str, rows: list[dict[str, str]]) -> None:
        with self._lock:
            state = self._state()
            state["scripts"] = {path: kept for path, kept in state["scripts"].items() if not same(path, home)} | ({home: rows} if rows else {})
            self._save(state)

    # ---- repositories ----

    def known_folder(self, path: str) -> str:
        """Vellum's own path of the project or worktree folder this names, or empty. The asked-for text is only compared,
        never used as a path, so nothing outside the folders Vellum knows is touched."""
        state = self._state()
        roots = [*self.repositories(), *state["projects"].values(), *(str(link.get("path") or "") for link in state["links"].values())]
        for name in self.trees_of(roots):
            roots.append(name)
        wanted = os.path.normcase(os.path.normpath(str(path))).rstrip("\\/")
        for root in filter(None, roots):
            if os.path.normcase(os.path.normpath(root)).rstrip("\\/") == wanted:
                return root if os.path.isdir(root) else ""
        return ""

    def trees_of(self, homes: list[str]) -> list[str]:
        """The worktree folders of these repositories, as git lists them."""
        found: list[str] = []
        for home in homes:
            try:
                found += [row["path"] for row in self._list(home)]
            except Exception:  # noqa: BLE001 - a repository moved or deleted lists nothing
                continue
        return found

    def repositories(self) -> list[str]:
        if self._folders is None:
            with self._lock:
                return self._state()["repositories"]
        try:
            listed = self._folders.paths()
        except Exception:  # noqa: BLE001 - the chats are not loaded yet: what this store still keeps, if anything
            with self._lock:
                return self._state()["repositories"]
        if self._move_known():
            listed = self._folders.paths()
        return [path for path in listed if _is_repository(path)]

    def _move_known(self) -> bool:
        """Once: the repositories this store kept before there was one list go onto the user's folder list, after what
        is there. A folder no longer on this computer is dropped. Called only once that list can be read."""
        with self._lock:
            state = self._state()
            if not state["repositories"]:
                return False
            for path in state["repositories"]:
                if Path(path).is_dir():
                    try:
                        self._folders.add(path, append=True)
                    except ValueError:
                        continue  # the list is full; the user can add it again
            state["repositories"] = []
            self._save(state)
            return True

    def _remember(self, path: str) -> None:
        if self._folders is not None:
            self.repositories()  # moves what this store kept first, so the new folder goes on top
            self._folders.add(path)
            return
        with self._lock:
            state = self._state()
            if not any(same(path, known) for known in state["repositories"]):
                state["repositories"].append(path)
                self._save(state)

    def add(self, args: c.RepositoryAdd) -> dict[str, Any]:
        if args.repo:
            path = self._clone(args.repo)
        else:
            folder = Path(os.path.expanduser(args.path.strip('"')))
            if not folder.is_absolute() or not folder.is_dir():
                raise GitHubWorkspaceError("Enter the full path of a folder on this computer.")
            rows = self._list(folder)
            if not rows:
                raise GitHubWorkspaceError("That folder isn't a git repository.")
            path = rows[0]["path"]
        self._remember(path)
        return {"changed": True, "path": path, "_message": f"Added {Path(path).name}."}

    def forget(self, args: c.RepositoryForget) -> dict[str, Any]:
        if self._folders is not None:
            changed = any(same(path, args.path) for path in self.repositories())
            for path in self._folders.paths():
                if same(path, args.path):
                    self._folders.remove(path)
        with self._lock:
            state = self._state()
            kept = [path for path in state["repositories"] if not same(path, args.path)]
            changed = changed if self._folders is not None else len(kept) != len(state["repositories"])
            state["repositories"] = kept
            state["projects"] = {key: path for key, path in state["projects"].items() if not same(path, args.path)}
            self._save(state)
        return {"changed": changed, "_message": "Taken off the list. Its files are still on this computer."}

    def found(self, limit: int = 40) -> list[str]:
        """Git repositories in the usual places, for the user to pick from."""
        home, rows = Path.home(), []
        for start in ("Documents", "source", "dev", "Projects", "projects", "code", "Code", "Desktop", "repos", "git", "OneDrive/Documents"):
            queue = [(home / start, 0)]
            while queue and len(rows) < limit:
                folder, depth = queue.pop(0)
                try:
                    if (folder / ".git").is_dir():
                        if not any(same(folder, row) for row in rows):
                            rows.append(str(folder))
                        # A checkout can sit inside another one; look one level in, no further.
                        queue += [(Path(entry.path), 9) for entry in os.scandir(folder)
                                  if entry.is_dir(follow_symlinks=False) and os.path.isdir(os.path.join(entry.path, ".git"))]
                        continue
                    if depth < 4:
                        queue += [(Path(entry.path), depth + 1) for entry in os.scandir(folder)
                                  if entry.is_dir(follow_symlinks=False) and not entry.name.startswith((".", "$")) and entry.name.casefold() not in _SKIP]
                except OSError:
                    continue
        known = self.repositories()
        return [row for row in rows if not any(same(row, path) for path in known)]

    def _clone(self, repo: str) -> str:
        valid_repo(repo)
        target = self.folder / "repositories" / repo.replace("/", "--")
        if target.is_dir() and self._list(target):
            return str(target)
        if target.exists():
            raise GitHubWorkspaceError("A folder for this repository is already there but isn't a git repository.")
        self.clone(f"https://github.com/{repo}.git", target, "--filter=blob:none")
        return str(target)

    @staticmethod
    def clone(url: str, target: Path, *options: str) -> None:
        """Copy a repository into a folder that isn't there yet, or is empty."""
        there = target.exists()
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
        except OSError:
            raise GitHubWorkspaceError("Vellum can't make a folder there.") from None
        helper = ["-c", "credential.https://github.com.helper=", "-c", "credential.https://github.com.helper=!gh auth git-credential"] if shutil.which("gh") else []
        try:
            git(target.parent, "clone", *options, *helper, "--", url, str(target), timeout=900, env={"GIT_ALLOW_PROTOCOL": "https:ssh"})
        except GitHubWorkspaceError as exc:
            if not there:
                shutil.rmtree(target, ignore_errors=True)  # only what this clone began
            raise GitHubWorkspaceError(f"Vellum couldn't copy it to this computer: {exc}") from None

    def _remotes(self, path: str) -> dict[str, str]:
        rows = {}
        for line in git(path, "remote", "-v", check=False).splitlines():
            name, _, rest = line.partition("\t")
            match = _REMOTE.search(rest.rsplit(" (", 1)[0].strip())
            if match:
                rows.setdefault(name, match["repo"])
        return rows

    def repo_of(self, path: str) -> str:
        remotes = self._remotes(path)
        return remotes.get("origin") or next(iter(remotes.values()), "")

    def _default_branch(self, path: str, remote: str = "origin") -> str:
        named = git(path, "symbolic-ref", "--short", f"refs/remotes/{remote}/HEAD", check=False).strip().removeprefix(remote + "/")
        if named:
            return named
        refs = set(git(path, "for-each-ref", "--format=%(refname:short)", "refs/heads", f"refs/remotes/{remote}", check=False).split())
        return next((name for name in ("main", "master", "trunk", "develop") if name in refs or f"{remote}/{name}" in refs), "")

    def _home(self, *, repo: str = "", path: str = "", clone: bool = True) -> str:
        """The added repository a request means: by folder, or by its GitHub name."""
        for known in self.repositories():
            if path and (same(known, path) or any(same(row["path"], path) for row in self._list(known))):
                return known
            if repo and any(slug.casefold() == repo.casefold() for slug in self._remotes(known).values()):
                return known
        if path:
            raise GitHubWorkspaceError("Add that project first.")
        if not repo:
            raise GitHubWorkspaceError("Choose a repository.")
        if not clone:
            raise GitHubWorkspaceError(f"{repo} isn't on this computer yet.")
        made = self._clone(repo)
        self._remember(made)
        return made

    # ---- worktrees ----

    def _list(self, path: Path | str) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        try:
            text = git(path, "worktree", "list", "--porcelain", check=False)
        except GitHubWorkspaceError:
            return []
        for block in text.replace("\r", "").strip().split("\n\n"):
            fields = dict((line.split(" ", 1) + [""])[:2] for line in block.splitlines() if line)
            if fields.get("worktree"):
                rows.append({"path": str(Path(fields["worktree"])), "branch": fields.get("branch", "").removeprefix("refs/heads/"), "main": not rows,
                             "locked": "locked" in fields, "bare": "bare" in fields})
        return rows

    def info(self, row: dict[str, Any], links: dict[str, dict[str, Any]] | None = None) -> c.WorktreeInfo:
        path = row["path"]
        info = c.WorktreeInfo(path=path, name=Path(path).name, branch=row.get("branch") or "", main=bool(row.get("main")), locked=bool(row.get("locked")),
                              missing=not Path(path).is_dir(),
                              conversation_ids=[key for key, link in (self.links() if links is None else links).items() if link.get("path") and same(link["path"], path)])
        if info.missing or row.get("bare"):
            return info
        lines = git(path, "status", "--porcelain=v1", "--branch", "--untracked-files=normal", check=False).splitlines()
        head = lines[0] if lines and lines[0].startswith("##") else ""
        info.changes = len(lines) - bool(head)
        info.upstream = "..." in head
        for field in ("ahead", "behind"):
            match = re.search(field + r" (\d+)", head)
            setattr(info, field, int(match[1]) if match else 0)
        when, _, subject = git(path, "log", "-1", "--format=%ct%x09%s", check=False).strip().partition("\t")
        info.commit, info.committed_at = subject[:200], int(when) if when.isdigit() else 0
        return info

    def all(self) -> c.WorktreeList:
        links = self.links()
        with ThreadPoolExecutor(8) as pool:
            def one(path: str) -> c.LocalRepository:
                rows = self._list(path)
                if not rows:
                    return c.LocalRepository(path=path, name=Path(path).name, error="This folder is no longer a git repository.")
                trees = sorted(pool.map(lambda row: self.info(row, links), rows), key=lambda tree: (not tree.main, -tree.committed_at))
                return c.LocalRepository(path=path, name=Path(path).name, repo=self.repo_of(path), default_branch=self._default_branch(path), worktrees=trees)
            return c.WorktreeList(repositories=[one(path) for path in self.repositories()])

    def branches(self, path: str) -> c.BranchList:
        home = self._home(path=path)
        names: dict[str, None] = {}
        for name in git(home, "for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads", "refs/remotes/origin").splitlines():
            short = name.removeprefix("refs/heads/").removeprefix("refs/remotes/origin/")
            if short != "HEAD":
                names[short] = None
        return c.BranchList(branches=list(names)[:300], default_branch=self._default_branch(home))

    def _target(self, home: str, name: str) -> Path:
        slug = re.sub(r"[^A-Za-z0-9._-]+", "-", name).strip("-.")[:40] or "task"
        folder = self.folder / "worktrees" / (self.repo_of(home).replace("/", "--") or Path(home).name)
        folder.mkdir(parents=True, exist_ok=True)
        return next(path for path in (folder / (slug if not n else f"{slug}-{n + 1}") for n in range(500)) if not path.exists())

    def create(self, args: c.WorktreeCreate, *, pull: c.GitHubDetail | None = None) -> dict[str, Any]:
        """A worktree for a pull request (its branch), or for new work (a new branch)."""
        for value in (args.branch, args.base):
            if value and not _BRANCH.match(value):
                raise GitHubWorkspaceError("That isn't a usable branch name.")
        with self._making:
            home = self._home(repo=args.repo, path=args.path)
            if pull:
                path, branch, base, fresh = self._for_pull(home, args.repo, pull)
            else:
                path, branch, base, fresh = self._for_task(home, args)
        link = {"path": path, "branch": branch, "base": base, "repo": args.repo or self.repo_of(home), **({"number": pull.number} if pull else {"number": 0})}
        if args.conversation_id:
            before = self.link(args.conversation_id)
            if (before.get("repo"), before.get("number")) != (link["repo"], link["number"]):
                link |= {"auto_fix": False, "paused": "", "seen": None, "attempts": 0}
            self.set_link(args.conversation_id, **link)
        return {"changed": fresh, "worktree": {"path": path, "branch": branch, "base": base, "repo": link["repo"]},
                "_message": f"Made a worktree on {branch}." if fresh else f"Using the worktree already on {branch}."}

    def attach(self, args: c.WorktreeAttach) -> dict[str, Any]:
        """Let a chat work in a worktree that is already there, or in the project's own folder when the user picks that."""
        home, row = self.find(args.path)
        if row["main"] and not args.main:
            raise GitHubWorkspaceError("Make a worktree for this, so your main folder is left alone.")
        self.set_link(args.conversation_id, path=row["path"], branch=row["branch"], base=self._default_branch(home), repo=self.repo_of(home), number=0, auto_fix=False)
        return {"changed": True, "_message": f"This chat works in {Path(row['path']).name}."}

    def _for_task(self, home: str, args: c.WorktreeCreate) -> tuple[str, str, str, bool]:
        base = args.base or self._default_branch(home)
        if not base:
            raise GitHubWorkspaceError("Choose the branch to start from.")
        git(home, "fetch", "--quiet", "origin", base, timeout=120, check=False)  # offline: start from what is here
        local = self._has(home, f"refs/heads/{base}")
        start = f"refs/remotes/origin/{base}" if self._has(home, f"refs/remotes/origin/{base}") else f"refs/heads/{base}" if local else ""
        if not start:
            raise GitHubWorkspaceError(f"There is no branch called {base}.")
        # A branch that exists only here, or is ahead of GitHub, is what the user means by its name.
        if local and start.startswith("refs/remotes") and self._ancestor(home, start, f"refs/heads/{base}"):
            start = f"refs/heads/{base}"
        branch = args.branch
        if branch and self._has(home, f"refs/heads/{branch}"):
            raise GitHubWorkspaceError(f"A branch called {branch} already exists.")
        if not branch:
            branch = next(name for name in (f"vellum/task-{n}" for n in range(1, 9999)) if not self._has(home, f"refs/heads/{name}"))
        target = self._target(home, branch.removeprefix("vellum/"))
        git(home, "worktree", "add", "--no-track", "-b", branch, str(target), start, timeout=300)
        return str(target), branch, base, True

    def _for_pull(self, home: str, repo: str, pull: c.GitHubDetail) -> tuple[str, str, str, bool]:
        remote = next((name for name, slug in self._remotes(home).items() if slug.casefold() == repo.casefold()), "origin")
        if pull.fork:
            local, start = f"vellum/pr-{pull.number}", f"refs/vellum/pull/{pull.number}"
            git(home, "fetch", "--quiet", remote, f"+refs/pull/{pull.number}/head:{start}", timeout=300)
        else:
            if not _BRANCH.match(pull.head):
                raise GitHubWorkspaceError("Vellum can't use this pull request's branch name.")
            local, start = pull.head, f"refs/remotes/{remote}/{pull.head}"
            git(home, "fetch", "--quiet", remote, f"+refs/heads/{pull.head}:{start}", timeout=300)
        own = os.path.normcase(os.path.realpath(self.folder / "worktrees"))
        for name in dict.fromkeys((local, f"vellum/pr-{pull.number}")):
            for row in self._list(home):
                # Only a worktree, never the user's main folder, and only one that is there.
                if row["branch"] == name and not row["main"] and Path(row["path"]).is_dir() and (name != local or os.path.normcase(os.path.realpath(row["path"])).startswith(own)):
                    if not git(row["path"], "status", "--porcelain", check=False).strip():
                        git(row["path"], "merge", "--ff-only", "--quiet", start, check=False, timeout=120)
                    return row["path"], name, pull.base, False
        name = local
        if self._has(home, f"refs/heads/{local}"):
            checked_out = any(row["branch"] == local for row in self._list(home))
            if not checked_out and self._ancestor(home, f"refs/heads/{local}", start):
                target = self._target(home, f"pr-{pull.number}")
                git(home, "worktree", "add", str(target), local, timeout=300)
                git(target, "merge", "--ff-only", "--quiet", start, check=False, timeout=120)
                return str(target), local, pull.base, True
            name = f"vellum/pr-{pull.number}"  # that branch is in use or has its own commits: leave it alone
        target = self._target(home, f"pr-{pull.number}")
        if name != local and self._has(home, f"refs/heads/{name}"):
            git(home, "worktree", "add", str(target), name, timeout=300)
            git(target, "merge", "--ff-only", "--quiet", start, check=False, timeout=120)
        else:
            git(home, "worktree", "add", "--no-track", "-b", name, str(target), start, timeout=300)
            if not pull.fork:
                git(target, "branch", "--set-upstream-to", f"{remote}/{pull.head}", check=False)
        return str(target), name, pull.base, True

    @staticmethod
    def _has(home: str, ref: str) -> bool:
        return bool(git(home, "rev-parse", "--verify", "--quiet", ref + "^{commit}", check=False).strip())

    @staticmethod
    def _ancestor(home: str, older: str, newer: str) -> bool:
        return git(home, "merge-base", older, newer, check=False).strip() == git(home, "rev-parse", older, check=False).strip() != ""

    def find(self, path: str) -> tuple[str, dict[str, Any]]:
        for home in self.repositories():
            for row in self._list(home):
                if same(row["path"], path):
                    return home, row
        raise GitHubWorkspaceError("Vellum doesn't have that worktree.")

    def describe_removal(self, args: c.WorktreeRemove) -> str:
        _, row = self.find(args.path)
        info = self.info(row)
        self._removable(info, args)
        lost = f" Its {info.changes} uncommitted change{'s' if info.changes != 1 else ''} will be lost." if info.changes else ""
        return f"Remove the worktree {info.name}?{lost} Its folder is deleted; the branch {info.branch or 'it was on'} and its commits stay."

    @staticmethod
    def _removable(info: c.WorktreeInfo, args: c.WorktreeRemove) -> None:
        if info.main:
            raise GitHubWorkspaceError("This is the repository's main folder, so Vellum won't remove it.")
        if info.locked:
            raise GitHubWorkspaceError("This worktree is locked, so something else is using it.")
        if info.changes and not args.discard_changes:
            raise GitHubWorkspaceError(f"This worktree has {info.changes} uncommitted change{'s' if info.changes != 1 else ''}. Commit them first.")

    def remove(self, args: c.WorktreeRemove) -> dict[str, Any]:
        home, row = self.find(args.path)
        self._removable(self.info(row), args)
        if Path(row["path"]).is_dir():
            git(home, "worktree", "remove", *(["--force"] if args.discard_changes else []), row["path"], timeout=300)
        else:
            git(home, "worktree", "prune", timeout=60)
        for key, link in self.links().items():
            if link.get("path") and same(link["path"], row["path"]):
                self.set_link(key, path="")
        return {"changed": True, "_message": f"Removed the worktree {Path(row['path']).name}."}

    # ---- what changed in one ----

    def _since(self, path: str, base: str) -> str:
        """The commit this worktree's work starts from."""
        base = base or self._default_branch(path)
        for ref in (f"refs/remotes/origin/{base}", f"refs/heads/{base}"):
            if base and self._has(path, ref):
                found = git(path, "merge-base", "HEAD", ref, check=False).strip()
                if found:
                    return found
        return "HEAD"

    def _base(self, path: str) -> str:
        return next((str(link.get("base") or "") for link in self.links().values() if link.get("path") and same(link["path"], path)), "")

    def size(self, path: str) -> tuple[int, int]:
        text = git(path, "diff", "--no-ext-diff", "--no-textconv", "--shortstat", self._since(path, self._base(path)), check=False)
        added, removed = (re.search(rf"(\d+) {word}", text) for word in ("insertion", "deletion"))
        return int(added[1]) if added else 0, int(removed[1]) if removed else 0

    def diff(self, path: str, uncommitted: bool = False) -> c.GitHubFiles:
        _, row = self.find(path)
        folder = row["path"]
        if not Path(folder).is_dir():
            raise GitHubWorkspaceError("That worktree's folder is gone.")
        text = git(folder, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M", "--src-prefix=a/", "--dst-prefix=b/", ("HEAD" if uncommitted else self._since(folder, self._base(folder))), timeout=60,
                   check=self._has(folder, "HEAD"))
        files = parse_diff(text)
        for name in git(folder, "ls-files", "--others", "--exclude-standard", "-z").split("\0"):
            if not name or len(files) >= MAX_FILES:
                continue
            files.append(_new_file(Path(folder), name))
        return c.GitHubFiles(files=files[:MAX_FILES], truncated=len(files) >= MAX_FILES)


    def commits(self, path: str) -> c.FolderCommits:
        """The branch's own commits, or the folder's latest ones when it is on its default branch."""
        _, row = self.find(path)
        folder = row["path"]
        if not self._has(folder, "HEAD"):
            return c.FolderCommits()
        base = self._base(folder) or self._default_branch(folder)
        since = self._since(folder, base)
        own = since != "HEAD" and git(folder, "rev-parse", "--abbrev-ref", "HEAD", check=False).strip() != base
        span = [f"{since}..HEAD", "-n", "100"] if own else ["-n", "30"]
        text = git(folder, "log", "--no-color", "--format=%H%x1f%s%x1f%an%x1f%aI", *span, check=False)
        rows = [line.split("\x1f") for line in text.splitlines()]
        return c.FolderCommits(commits=[c.FolderCommit(sha=r[0], subject=r[1], author=r[2], at=r[3]) for r in rows if len(r) == 4], since=base if own else "")

    def commit_diff(self, path: str, sha: str) -> c.GitHubFiles:
        _, row = self.find(path)
        if not re.fullmatch(r"[0-9a-fA-F]{7,40}", sha):
            raise GitHubWorkspaceError("That isn't a commit.")
        text = git(row["path"], "show", "--no-color", "--no-ext-diff", "--no-textconv", "-M", "--format=", "--src-prefix=a/", "--dst-prefix=b/", sha, timeout=60)
        files = parse_diff(text)
        return c.GitHubFiles(files=files[:MAX_FILES], truncated=len(files) >= MAX_FILES)


def _new_file(folder: Path, name: str) -> c.GitHubFile:
    path = folder / name
    try:
        if path.is_symlink() or path.stat().st_size > MAX_PATCH:
            raise OSError
        raw = path.read_bytes()
        if b"\0" in raw:
            raise OSError
    except OSError:
        return c.GitHubFile(path=name, status="added", note="Too large or not text.")
    lines = raw.decode("utf-8", "replace").splitlines()
    return c.GitHubFile(path=name, status="added", additions=len(lines), patch=f"@@ -0,0 +1,{len(lines)} @@\n" + "\n".join("+" + line for line in lines) if lines else "")


def parse_diff(text: str) -> list[c.GitHubFile]:
    files: list[c.GitHubFile] = []
    for block in re.split(r"(?m)^(?=diff --git )", text):
        if not block.startswith("diff --git "):
            continue
        header, mark, body = block.partition("\n@@")
        fields = {key: match[1].rstrip("\r\t") for key, pattern in (("old", r"(?m)^--- a/(.+)$"), ("new", r"(?m)^\+\+\+ b/(.+)$"), ("from", r"(?m)^rename from (.+)$"), ("to", r"(?m)^rename to (.+)$"))
                  if (match := re.search(pattern, header))}
        named = re.match(r'diff --git "?a/(.+?)"? "?b/(.+?)"?$', header.splitlines()[0])
        path = fields.get("new") or fields.get("to") or fields.get("old") or (named[2] if named else "")
        if not path:
            continue
        patch = ("@@" + body).rstrip("\n") if mark else ""
        lines = patch.splitlines()
        status = "added" if "\nnew file mode" in header else "removed" if "\ndeleted file mode" in header else "renamed" if "from" in fields else "modified"
        files.append(c.GitHubFile(path=path, previous_path=fields.get("from", ""), status=status, additions=sum(line.startswith("+") for line in lines),
                                  deletions=sum(line.startswith("-") for line in lines), patch=patch if len(patch) <= MAX_PATCH else "",
                                  note="Too large to show here." if len(patch) > MAX_PATCH else "" if patch else "Not text." if "Binary files" in header else "No text changes to show."))
        if len(files) >= MAX_FILES:
            break
    return files


def public(conversation_id: str, record: dict[str, Any]) -> c.ChatLink:
    fields = set(c.ChatLink.model_fields) - {"conversation_id"}
    return c.ChatLink(conversation_id=conversation_id, **{key: value for key, value in record.items() if key in fields})


@lru_cache(maxsize=1)
def worktrees() -> Worktrees:
    return Worktrees(folders=SidebarFolders())


def chat_folder(conversation_id: str) -> str:
    try:
        return worktrees().chat_folder(conversation_id)
    except Exception:  # noqa: BLE001 - a chat without a worktree works as it always did
        return ""


def chat_extra_folders(conversation_id: str) -> list[str]:
    """Folders the user added to a chat besides its own (Claude Code's "Add folder"): still on this computer."""
    if not conversation_id:
        return []
    try:
        extra = worktrees().link(conversation_id).get("extra") or []
    except Exception:  # noqa: BLE001 - no registry: the chat has only its own folder
        return []
    return [str(path) for path in extra if isinstance(path, str) and Path(path).is_dir()]
