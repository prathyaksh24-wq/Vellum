"""Projects, and what a chat's details card does in one."""
import os
import shutil
import subprocess
from types import SimpleNamespace

import pytest

from agent.contracts import github_workspace as c
from agent.plugins.git_projects import Projects
from agent.plugins.git_worktrees import Worktrees
from agent.plugins.github_workspace import GitHubWorkspaceError


def run(folder, *args):
    return subprocess.run(["git", *args], cwd=folder, check=True, capture_output=True, text=True).stdout


@pytest.fixture
def made(tmp_path, monkeypatch):
    """A project with a remote, and the calls made to GitHub."""
    if not shutil.which("git"):
        pytest.skip("git is not installed")
    for key, value in {"GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}.items():
        monkeypatch.setenv(key, value)
    bare, home = tmp_path / "origin.git", tmp_path / "home"
    run(tmp_path, "init", "--bare", "-b", "main", str(bare))
    run(tmp_path, "init", "-b", "main", str(home))
    (home / "a.txt").write_text("one\n")
    run(home, "add", ".")
    run(home, "commit", "-m", "first")
    run(home, "remote", "add", "origin", str(bare))
    run(home, "push", "-u", "origin", "main")
    trees = Worktrees(tmp_path / "state")
    trees._remember(str(home))
    asked = []
    github = SimpleNamespace(open_pull=lambda repo, **more: asked.append((repo, more)) or (9, "https://github.com/o/r/pull/9"), badges=lambda rows: [None for _ in rows])
    monkeypatch.setattr(trees, "repo_of", lambda path: "o/r")
    return SimpleNamespace(projects=Projects(trees, github, ask=lambda *_: '{"message": "Say two."}'), trees=trees, home=home, bare=bare, asked=asked)


def test_a_new_project_is_a_git_folder_with_a_safe_name(made, tmp_path):
    added = made.projects.add(c.RepositoryAdd(name="Fresh", parent=str(tmp_path)))
    assert os.path.isdir(os.path.join(added["path"], ".git"))
    assert added["path"] in made.trees.repositories()
    for name in ("../up", "a/b", "con", ".git", "Fresh"):
        if name == "Fresh":
            (tmp_path / "Fresh" / "file").write_text("x")
        with pytest.raises(GitHubWorkspaceError):
            made.projects.add(c.RepositoryAdd(name=name, parent=str(tmp_path)))


def test_a_plain_folder_is_only_set_up_when_asked(made, tmp_path):
    (tmp_path / "plain").mkdir()
    with pytest.raises(GitHubWorkspaceError, match="isn't a git"):
        made.projects.add(c.RepositoryAdd(path=str(tmp_path / "plain")))
    made.projects.add(c.RepositoryAdd(path=str(tmp_path / "plain"), init=True))
    assert (tmp_path / "plain" / ".git").is_dir()


def test_a_whole_home_folder_never_becomes_a_project(made, tmp_path, monkeypatch):
    home = tmp_path / "users" / "me"
    home.mkdir(parents=True)
    monkeypatch.setattr("pathlib.Path.home", lambda: home)
    for folder in (home, home.parent):
        assert made.projects.folders(str(folder)).broad
        with pytest.raises(GitHubWorkspaceError, match="inside this one"):
            made.projects.add(c.RepositoryAdd(path=str(folder), init=True))
    assert not (home / ".git").exists()


@pytest.mark.parametrize("url", ["ext::sh -c x", "file:///etc", "--upload-pack=x", "http://x/y", "C:\\x", "-x@host:y"])
def test_only_web_and_ssh_addresses_are_copied(made, tmp_path, url):
    with pytest.raises(GitHubWorkspaceError, match="https or ssh"):
        made.projects.add(c.RepositoryAdd(url=url, parent=str(tmp_path)))


def test_folders_to_pick_from(made, tmp_path):
    inside = made.projects.folders(str(tmp_path) + os.sep)
    assert ("home", True) in [(row.name, row.git) for row in inside.folders]
    typing = made.projects.folders(str(tmp_path / "ho"))
    assert [row.name for row in typing.folders] == ["home"] and not typing.exists
    for path in ("relative", "\\\\server\\share"):
        with pytest.raises(GitHubWorkspaceError):
            made.projects.folders(path)


def test_a_chat_works_in_its_worktree_or_its_projects_folder(made, monkeypatch):
    monkeypatch.setattr(made.trees, "_project_of", lambda chat: "p1" if chat == "chat" else "")
    assert made.trees.chat_folder("chat") == ""
    made.projects.link_project(c.ProjectLink(project_id="p1", path=str(made.home)))
    assert made.trees.chat_folder("chat") == str(made.home) and made.trees.chat_folder("other") == ""
    tree = made.trees.create(c.WorktreeCreate(path=str(made.home), branch="own", conversation_id="chat"))["worktree"]["path"]
    assert made.trees.chat_folder("chat") == tree
    assert made.projects.details("chat").worktree and not made.projects.details("other").folder
    made.trees.forget(c.RepositoryForget(path=str(made.home)))
    assert made.trees.projects_at(str(made.home)) == []


def test_the_card_counts_what_is_not_committed(made):
    made.trees.attach(c.WorktreeAttach(path=str(made.home), conversation_id="chat", main=True))
    (made.home / "a.txt").write_text("one\ntwo\n")
    (made.home / "new.txt").write_text("x\ny\n")
    card = made.projects.details("chat")
    assert (card.branch, card.changes, card.additions, card.deletions, card.worktree) == ("main", 2, 3, 0, False)


def test_commit_push_and_pull_request(made):
    made.trees.attach(c.WorktreeAttach(path=str(made.home), conversation_id="chat", main=True))
    (made.home / "a.txt").write_text("two\n")
    path = str(made.home)
    with pytest.raises(GitHubWorkspaceError, match="its own branch"):
        made.projects.publish(c.ChangesPublish(path=path, commit=True, push=True, pull_request=True))
    done = made.projects.publish(c.ChangesPublish(path=path, commit=True, push=True, pull_request=True, new_branch=True, conversation_id="chat"))
    assert (done["message"], done["branch"], done["pull"]["number"]) == ("Say two", "vellum/say-two", 9)
    assert made.asked == [("o/r", {"head": "vellum/say-two", "base": "main", "title": "Say two", "body": "- Say two"})]
    assert "vellum/say-two" in run(made.bare, "branch")
    link = made.trees.link("chat")
    assert (link["number"], link["branch"]) == (9, "vellum/say-two")
    # Going back leaves that pull request behind.
    made.projects.switch(c.BranchSwitch(path=path, branch="main"))
    assert made.trees.link("chat")["number"] == 0


def test_only_the_chosen_files_are_committed_and_never_a_secret_by_itself(made):
    for name in ("keep.txt", "odd[1].txt", ".env"):
        (made.home / name).write_text("x\n")
    run(made.home, "add", "keep.txt")
    path = str(made.home)
    assert {row.path: row.secret for row in made.projects.changed(path).files}[".env"]
    made.projects.publish(c.ChangesPublish(path=path, commit=True, message="one", files=["odd[1].txt"]))
    assert run(made.home, "show", "--name-only", "--format=").split() == ["odd[1].txt"]
    made.projects.publish(c.ChangesPublish(path=path, commit=True, message="rest"))
    assert run(made.home, "show", "--name-only", "--format=").split() == ["keep.txt"]
    with pytest.raises(GitHubWorkspaceError, match="Choose what"):
        made.projects.publish(c.ChangesPublish(path=path, commit=True, message="none"))


def test_a_commit_message_never_waits_on_a_model(made):
    def broken(*_):
        raise RuntimeError

    made.projects._ask = broken
    (made.home / "b.txt").write_text("x\n")
    assert made.projects.publish(c.ChangesPublish(path=str(made.home), commit=True))["message"] == "Add b.txt"


def test_switching_never_loses_work(made):
    path = str(made.home)
    made.projects.switch(c.BranchSwitch(path=path, branch="other", create=True))
    (made.home / "a.txt").write_text("other\n")
    made.projects.publish(c.ChangesPublish(path=path, commit=True, message="other"))
    made.projects.switch(c.BranchSwitch(path=path, branch="main"))
    (made.home / "a.txt").write_text("mine\n")
    with pytest.raises(GitHubWorkspaceError, match="Commit them first"):
        made.projects.switch(c.BranchSwitch(path=path, branch="other"))
    assert (made.home / "a.txt").read_text() == "mine\n"
    with pytest.raises(GitHubWorkspaceError):
        made.projects.switch(c.BranchSwitch(path=path, branch="-f"))


def test_nothing_is_done_outside_the_users_projects(made, tmp_path):
    (tmp_path / "elsewhere").mkdir()
    for call in (lambda p: made.projects.open(c.FolderOpen(path=p)), lambda p: made.projects.changed(p), lambda p: made.projects.publish(c.ChangesPublish(path=p, commit=True)),
                 lambda p: made.projects.save_scripts(c.ScriptsSave(path=p, scripts=[]))):
        with pytest.raises(GitHubWorkspaceError):
            call(str(tmp_path / "elsewhere"))


def test_a_commit_without_a_git_name_uses_the_github_account(made, tmp_path, monkeypatch):
    for key in ("GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"):
        monkeypatch.delenv(key)
    for key in ("GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"):
        monkeypatch.setenv(key, str(tmp_path / "none"))
    (made.home / "a.txt").write_text("two\n")

    def refuse():
        raise GitHubWorkspaceError("not connected")

    made.projects.github.author = refuse
    with pytest.raises(GitHubWorkspaceError, match="your name"):
        made.projects.publish(c.ChangesPublish(path=str(made.home), commit=True, new_branch=True, message="two"))
    made.projects.github.author = lambda: ("Me", "1+me@users.noreply.github.com")
    made.projects.publish(c.ChangesPublish(path=str(made.home), commit=True, message="two"))
    assert run(made.home, "log", "-1", "--format=%an %ae %cn").strip() == "Me 1+me@users.noreply.github.com Me"


def test_a_commit_that_fails_leaves_the_branch_as_it_was(made):
    hook = made.home / ".git" / "hooks" / "pre-commit"
    hook.parent.mkdir(exist_ok=True)
    hook.write_text("#!/bin/sh\necho no >&2\nexit 1\n")
    hook.chmod(0o755)
    (made.home / "a.txt").write_text("two\n")
    with pytest.raises(GitHubWorkspaceError):
        made.projects.publish(c.ChangesPublish(path=str(made.home), commit=True, new_branch=True, message="two"))
    assert run(made.home, "branch", "--format=%(refname:short)").split() == ["main"]
    assert run(made.home, "branch", "--show-current").strip() == "main" and (made.home / "a.txt").read_text() == "two\n"


def test_scripts_belong_to_the_project(made):
    made.projects.save_scripts(c.ScriptsSave(path=str(made.home), scripts=[c.ProjectScript(name="Dev", command="npm run dev")]))
    made.trees.attach(c.WorktreeAttach(path=str(made.home), conversation_id="chat", main=True))
    assert [row.command for row in made.projects.details("chat").scripts] == ["npm run dev"]


@pytest.mark.parametrize("action,arguments,asks", [
    ("github.changes.publish", {"commit": True, "push": True, "message": "Say two."}, "Commit and push on main?"),
    ("github.item.update", {"repo": "o/r", "number": 7, "change": "close"}, "Close o/r#7?"),
    ("github.repository.publish", {"name": "demo"}, "Publish demo on GitHub as a private repository?"),
])
def test_what_reaches_github_waits_for_the_user(made, tmp_path, monkeypatch, action, arguments, asks):
    from pathlib import Path

    from agent.app_actions.models import AppActionContext, AppActionRequest
    from agent.app_actions.runtime import AppActionRuntime
    from agent.plugins.github_controls import github_contribution
    from agent.plugins.registry import PluginRegistry

    done = []
    monkeypatch.setattr("agent.plugins.git_worktrees.worktrees", lambda: made.trees)
    monkeypatch.setattr("agent.plugins.git_projects.projects", lambda: SimpleNamespace(
        publish=lambda args: done.append(args) or {"changed": True}, publish_repository=lambda args: done.append(args) or {"changed": True}))
    monkeypatch.setattr("agent.plugins.github_workspace.github_workspace", lambda: SimpleNamespace(update=lambda args: done.append(args) or {"changed": True}))
    registry = PluginRegistry(Path(__file__).resolve().parents[2] / "plugins", state_path=tmp_path / "plugins.json")
    runtime = AppActionRuntime(plugin_registry=registry)
    runtime.register_plugin_contribution(github_contribution(service=SimpleNamespace()))
    if action != "github.item.update":
        arguments = arguments | {"path": str(made.home)}
    request, context = AppActionRequest(request_id="r1", action_id=action, arguments=arguments), AppActionContext(source="ui")
    asked = runtime.dispatch(request, context)
    assert (asked.status, asked.message, done) == ("confirmation_required", asks, [])
    assert runtime.confirm(asked.confirmation.token, request, context).status == "applied"
    assert len(done) == 1
    assert runtime.dispatch(request.model_copy(update={"request_id": "r2"}), AppActionContext(source="nlp")).status != "applied"
    assert len(done) == 1


def test_a_clone_is_named_without_its_owner():
    from agent.plugins.git_projects import project_name
    assert project_name("C:/x/prathyaksh24-wq--Vellum") == "Vellum"
    assert project_name("/x/demo-repo") == "demo-repo"


def test_find_my_projects_reads_only_session_folders(made, tmp_path, monkeypatch):
    import json
    user = tmp_path / "user"
    monkeypatch.setattr("pathlib.Path.home", lambda: user)
    monkeypatch.setenv("TEMP", str(tmp_path / "elsewhere"))
    monkeypatch.setenv("TMPDIR", str(tmp_path / "elsewhere"))
    other = tmp_path / "other"
    run(tmp_path, "init", "-b", "main", str(other))
    (other / "sub").mkdir()
    claude = user / ".claude" / "projects" / "p"
    claude.mkdir(parents=True)
    (claude / "s.jsonl").write_text(json.dumps({"type": "user", "cwd": str(other / "sub"), "message": "secret words"}) + "\n")
    codex = user / ".codex" / "sessions" / "2026"
    codex.mkdir(parents=True)
    (codex / "r.jsonl").write_text(json.dumps({"type": "session_meta", "payload": {"cwd": str(made.home)}}) + "\n")
    found = made.projects.found()
    assert found.searched == ["Claude Code", "Codex"]
    rows = {os.path.normcase(os.path.realpath(row.path)): row for row in found.projects}
    assert rows[os.path.normcase(os.path.realpath(other))].sources == ["Claude Code"]
    home = rows[os.path.normcase(os.path.realpath(made.home))]
    assert home.added and home.name == "r" and home.sources == ["Codex"]
