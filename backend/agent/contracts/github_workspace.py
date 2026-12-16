"""What Vellum's GitHub page, worktrees and chat pull-request bar read and change."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

REPO_PATTERN = r"^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class GitHubLabel(BaseModel):
    name: str
    color: str = ""


class GitHubPerson(BaseModel):
    login: str
    avatar: str = ""


class GitHubItem(BaseModel):
    """A pull request or an issue, as a row."""
    kind: Literal["pull", "issue"]
    repo: str
    number: int
    title: str
    url: str
    state: Literal["open", "draft", "merged", "closed"]
    author: str = ""
    avatar: str = ""
    people: list[GitHubPerson] = []
    group: Literal["reviewing", "authored", "others"] = "others"
    created_at: str = ""
    updated_at: str = ""
    comments: int = 0
    labels: list[GitHubLabel] = []
    additions: int = 0
    deletions: int = 0
    head: str = ""
    base: str = ""
    checks: Literal["", "passing", "failing", "running"] = ""
    conflict: bool = False
    review: str = ""


class GitHubItemList(BaseModel):
    items: list[GitHubItem] = []
    total: int = 0
    next_cursor: str = ""


class GitHubCheck(BaseModel):
    id: str
    name: str
    group: str = ""
    state: Literal["failing", "cancelled", "running", "passed", "skipped"]
    detail: str = ""
    url: str = ""
    job_id: int = 0
    run_id: int = 0
    seconds: int = 0


class GitHubThread(BaseModel):
    path: str = ""
    line: int = 0
    resolved: bool = False
    outdated: bool = False
    comments: list[dict[str, Any]] = []


class GitHubEvent(BaseModel):
    id: str
    kind: Literal["comment", "review", "commit"]
    author: str = ""
    at: str = ""
    body: str = ""
    state: str = ""
    url: str = ""
    trusted: bool = False


class GitHubDetail(GitHubItem):
    body: str = ""
    viewer: str = ""
    can_update: bool = False
    can_merge: bool = False
    fork: bool = False
    head_sha: str = ""
    changed_files: int = 0
    commits: int = 0
    mergeable: str = ""
    merge_state: str = ""
    merge_methods: list[str] = []
    reviewers: list[str] = []
    assignees: list[str] = []
    check_list: list[GitHubCheck] = []
    threads: list[GitHubThread] = []
    timeline: list[GitHubEvent] = []


class GitHubFile(BaseModel):
    path: str
    previous_path: str = ""
    status: str = "modified"
    additions: int = 0
    deletions: int = 0
    patch: str = ""
    note: str = ""


class GitHubFiles(BaseModel):
    files: list[GitHubFile] = []
    truncated: bool = False


class ChatTurn(BaseModel):
    """One reply that changed files, as the Diff tab lists it."""
    number: int
    at: str = ""
    prompt: str = ""
    files: int = 0
    additions: int = 0
    deletions: int = 0


class ChatTurns(BaseModel):
    turns: list[ChatTurn] = []  # newest first


class FolderCommit(BaseModel):
    sha: str
    subject: str = ""
    author: str = ""
    at: str = ""


class FolderCommits(BaseModel):
    commits: list[FolderCommit] = []  # newest first
    since: str = ""  # the branch they are on top of; empty: the folder's latest commits


class GitHubLog(BaseModel):
    text: str = ""
    truncated: bool = False


class GitHubRepositories(BaseModel):
    repositories: list[str] = []


class GitHubBranches(BaseModel):
    """A GitHub repository's branches, its default first, for choosing what a clone checks out."""
    repo: str
    default: str = ""
    branches: list[str] = []


class ChatLink(BaseModel):
    """The worktree and pull request one chat works on."""
    conversation_id: str
    repo: str = ""
    number: int = 0
    path: str = ""
    branch: str = ""
    base: str = ""
    auto_fix: bool = False
    paused: str = ""


class WorktreeInfo(BaseModel):
    path: str
    name: str
    branch: str = ""
    main: bool = False
    missing: bool = False
    locked: bool = False
    changes: int = 0
    ahead: int = 0
    behind: int = 0
    upstream: bool = False
    commit: str = ""
    committed_at: int = 0
    conversation_ids: list[str] = []


class LocalRepository(BaseModel):
    path: str
    name: str
    repo: str = ""
    default_branch: str = ""
    error: str = ""
    worktrees: list[WorktreeInfo] = []


class WorktreeList(BaseModel):
    repositories: list[LocalRepository] = []


class FoundRepositories(BaseModel):
    found: list[str] = []


class BranchList(BaseModel):
    branches: list[str] = []
    default_branch: str = ""


class ProjectInfo(BaseModel):
    """A folder the user added; its pull requests and issues are what the pages list."""
    path: str
    name: str
    repo: str = ""
    branch: str = ""
    project_ids: list[str] = []
    error: str = ""


class ProjectList(BaseModel):
    projects: list[ProjectInfo] = []
    machine: str = ""
    new_root: str = ""


class FolderInfo(BaseModel):
    name: str
    path: str
    git: bool = False


class FolderList(BaseModel):
    path: str = ""
    parent: str = ""
    exists: bool = False
    broad: bool = False
    git: bool = False
    folders: list[FolderInfo] = []


class EditorInfo(BaseModel):
    id: str
    name: str


class ProjectScript(Strict):
    name: str = Field(min_length=1, max_length=60)
    command: str = Field(min_length=1, max_length=1000)


class ChangedFile(BaseModel):
    path: str
    previous_path: str = ""
    status: Literal["added", "removed", "renamed", "modified"] = "modified"
    conflict: bool = False
    secret: bool = False


class ChangedFiles(BaseModel):
    files: list[ChangedFile] = []


class BranchMenu(BranchList):
    current: str = ""
    worktrees: list[WorktreeInfo] = []


class ChatStatus(BaseModel):
    """What the bar above a chat's message box shows."""
    link: ChatLink | None = None
    pull: GitHubDetail | None = None
    worktree: WorktreeInfo | None = None
    additions: int = 0
    deletions: int = 0
    error: str = ""


class ChatPull(BaseModel):
    """What the sidebar shows beside a chat that has a pull request."""
    conversation_id: str
    repo: str
    number: int
    title: str = ""
    url: str = ""
    state: Literal["open", "draft", "merged", "closed"] = "open"
    additions: int = 0
    deletions: int = 0
    checks: str = ""


class ChatDetails(BaseModel):
    """The card a chat's details button opens."""
    machine: str = ""
    link: ChatLink | None = None
    folder: str = ""
    home: str = ""
    name: str = ""
    worktree: bool = False
    repo: str = ""
    remote: bool = False
    commits: bool = False
    branch: str = ""
    default_branch: str = ""
    ahead: int = 0
    behind: int = 0
    upstream: bool = False
    changes: int = 0
    additions: int = 0
    deletions: int = 0
    compared: str = ""
    pull: ChatPull | None = None
    editors: list[EditorInfo] = []
    scripts: list[ProjectScript] = []
    error: str = ""


class ChatPullList(BaseModel):
    pulls: list[ChatPull] = []


class ChatLinks(BaseModel):
    links: list[ChatLink] = []


class AutoFixEvent(BaseModel):
    conversation_id: str
    kind: Literal["checks", "conflict", "comments"]
    title: str
    prompt: str


class AutoFixEvents(BaseModel):
    events: list[AutoFixEvent] = []


class ClaimRequest(Strict):
    busy: list[str] = Field(default=[], max_length=200)


class PromptText(BaseModel):
    prompt: str


PromptKind = Literal["fix_checks", "resolve_conflicts", "address_comments", "review", "review_and_fix", "fix_issue", "triage_issue", "create_pr"]


# ---- App Action arguments ----

class PullMerge(Strict):
    repo: str = Field(pattern=REPO_PATTERN)
    number: int = Field(ge=1)
    method: Literal["merge", "squash", "rebase"] = "squash"
    head_sha: str = Field(pattern=r"^[0-9a-f]{40}$", description="The head commit the user reviewed; a newer push stops the merge.")


class ItemUpdate(Strict):
    repo: str = Field(pattern=REPO_PATTERN)
    number: int = Field(ge=1)
    kind: Literal["pull", "issue"] = "pull"
    change: Literal["comment", "approve", "request_changes", "ready", "draft", "close", "reopen", "update_branch", "rerun_checks"]
    body: str = Field(default="", max_length=60_000)


class WorktreeCreate(Strict):
    repo: str = Field(default="", max_length=140, description="owner/name on GitHub. Give this or path.")
    path: str = Field(default="", max_length=600, description="A folder of a local git repository the user added.")
    pull: int = Field(default=0, ge=0, description="Work on this pull request's branch.")
    branch: str = Field(default="", max_length=180, description="Name for a new branch; Vellum names it when empty.")
    base: str = Field(default="", max_length=180, description="Branch to start from; the default branch when empty.")
    conversation_id: str = Field(default="", max_length=200, description="The chat to work in it; the current chat when Vellum calls this.")


class WorktreeAttach(Strict):
    path: str = Field(min_length=1, max_length=600)
    conversation_id: str = Field(min_length=1, max_length=200)
    main: bool = Field(default=False, description="The user chose the project's own folder rather than a worktree.")


class WorktreeRemove(Strict):
    path: str = Field(min_length=1, max_length=600)
    discard_changes: bool = Field(default=False, description="Remove it even though it has uncommitted changes.")


class RepositoryAdd(Strict):
    path: str = Field(default="", max_length=600)
    repo: str = Field(default="", max_length=140, description="owner/name to copy from GitHub: into parent, or into Vellum's own folder without one.")
    url: str = Field(default="", max_length=600, description="Address of a git repository to copy.")
    name: str = Field(default="", max_length=80, description="Make a new, empty project with this name.")
    parent: str = Field(default="", max_length=600, description="Folder the new project or copy goes in.")
    init: bool = Field(default=False, description="Set up git in path when it isn't a repository yet.")
    branch: str = Field(default="", max_length=200, description="Branch a copy checks out; its default branch when empty.")


class RepositoryForget(Strict):
    path: str = Field(min_length=1, max_length=600)


class LinkChange(Strict):
    conversation_id: str = Field(default="", max_length=200, description="The chat; an agent always links the chat it answers in.")
    repo: str = Field(default="", max_length=140)
    number: int = Field(default=0, ge=0)
    auto_fix: bool | None = None
    unlink: bool = False


class FolderTarget(Strict):
    path: str = Field(min_length=1, max_length=600)


class FolderOpen(FolderTarget):
    app: Literal["files", "code", "cursor", "windsurf", "zed"] = "files"


class ScriptsSave(FolderTarget):
    scripts: list[ProjectScript] = Field(max_length=30)


class InstructionsSave(BaseModel):
    """One of the instruction files the chat's app reads (CLAUDE.md, AGENTS.md...)."""
    model_config = ConfigDict(extra="forbid")
    conversation_id: str = Field(default="", max_length=200)
    model: str = Field(default="", max_length=300)
    scope: Literal["project", "local", "personal"]
    text: str = Field(default="", max_length=262144)


class BranchSwitch(FolderTarget):
    branch: str = Field(min_length=1, max_length=180)
    create: bool = False


class ChangesPublish(FolderTarget):
    commit: bool = False
    push: bool = False
    pull_request: bool = False
    message: str = Field(default="", max_length=5000, description="Vellum writes one when empty.")
    files: list[str] = Field(default=[], max_length=1000, description="Everything but files that look like secrets when empty.")
    new_branch: bool = False
    branch: str = Field(default="", max_length=180, description="Name for the new branch; named after the message when empty.")
    conversation_id: str = Field(default="", max_length=200)


class RepositoryPublish(FolderTarget):
    name: str = Field(pattern=r"^[A-Za-z0-9._-]{1,100}$")
    private: bool = True


class ProjectLink(Strict):
    project_id: str = Field(min_length=1, max_length=80)
    path: str = Field(default="", max_length=600, description="Empty takes the folder away.")


class FoundProject(BaseModel):
    """A git repository the user worked in with Claude Code or Codex, found from their session history."""
    path: str
    name: str
    repo: str = ""
    added: bool = False
    sources: list[str] = Field(default_factory=list)


class FoundProjects(BaseModel):
    projects: list[FoundProject] = Field(default_factory=list)
    searched: list[str] = Field(default_factory=list)
