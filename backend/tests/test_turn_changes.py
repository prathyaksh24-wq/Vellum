"""The Diff tab's turns and commits: what each reply changed, even with no project or after a commit and push."""
import asyncio
import contextlib

from agent.cli_engines import protocols, turn_changes
from agent.plugins.github_workspace import GitHubWorkspaceError
from test_git_projects import made, run  # noqa: F401 - the fixture

import pytest


@pytest.fixture
def store(tmp_path, monkeypatch):
    from agent.cli_engines import acp_registry
    monkeypatch.setattr(acp_registry, "data_dir", lambda: tmp_path / "engines")
    return tmp_path


def test_a_turn_keeps_each_file_as_it_was_and_as_it_became(tmp_path):
    work, other = tmp_path / "chat", tmp_path / "repo"
    work.mkdir(), other.mkdir()
    (other / "side.css").write_text("a\nb\nc\n")
    record = turn_changes.Recorder(str(work))
    record.event({"before": [str(other / "side.css"), "new.txt"]})
    (other / "side.css").write_text("a\nB\nc\n")
    record.event({"after": [str(other / "side.css")]})
    (other / "side.css").write_text("a\nB\nc\nd\n")  # changed twice in one reply: one diff from the start
    record.event({"after": [str(other / "side.css")]})
    (work / "new.txt").write_text("hi\n")
    record.event({"after": ["new.txt"]})
    files = {f.path: f for f in record.files()}
    side = next(f for f in files.values() if f.path.endswith("side.css"))
    assert (side.status, side.additions, side.deletions) == ("modified", 2, 1)
    assert "-b\n+B" in side.patch and side.patch.startswith("@@")
    assert (files["new.txt"].status, files["new.txt"].additions) == ("added", 1)


def test_reported_texts_and_unchanged_files(tmp_path):
    record = turn_changes.Recorder(str(tmp_path))
    record.event({"given": [{"path": "x.py", "old": "1\n", "new": "2\n"}, {"path": "same.py", "old": "s", "new": "s"}]})
    (tmp_path / "gone.txt").write_text("bye\n")
    record.event({"before": ["gone.txt"]})
    (tmp_path / "gone.txt").unlink()
    record.event({"after": ["gone.txt"]})
    assert sorted((f.path, f.status) for f in record.files()) == [("gone.txt", "removed"), ("x.py", "modified")]


def test_turns_are_kept_per_chat_newest_first(store, tmp_path):
    record = turn_changes.Recorder(str(tmp_path))
    record.event({"given": [{"path": "a.txt", "old": "", "new": "x\n"}]})
    turn_changes.save("chat", "hide   the sidebar\nscrollbar", record.files())
    turn_changes.save("chat", "nothing", [])  # a reply that changed nothing isn't a turn
    turn_changes.save("chat", "again", record.files())
    listed = turn_changes.turns("chat").turns
    assert [(t.number, t.prompt, t.files, t.additions) for t in listed] == [(2, "again", 1, 1), (1, "hide the sidebar scrollbar", 1, 1)]
    assert turn_changes.turn("chat", 1).files[0].path == "a.txt"
    assert turn_changes.turns("other").turns == []
    with pytest.raises(GitHubWorkspaceError):
        turn_changes.turn("chat", 7)


def test_each_app_says_which_files_it_changes():
    assert protocols.claude_edit_target("Edit", {"file_path": "C:/r/a.css"}) == "C:/r/a.css"
    assert protocols.claude_edit_target("Read", {"file_path": "C:/r/a.css"}) == ""
    item = {"type": "fileChange", "changes": [{"path": "a.css", "kind": {"type": "update", "move_path": "b.css"}}]}
    assert protocols.codex_changes(item, done=False) == {"before": ["a.css", "b.css"]}
    assert protocols.codex_changes({**item, "status": "completed"}, done=True) == {"after": ["a.css", "b.css"]}
    assert protocols.codex_changes({**item, "status": "declined"}, done=True) is None
    update = {"status": "completed", "content": [{"type": "diff", "path": "/r/a.css", "oldText": "a", "newText": "b"}, {"type": "content"}]}
    assert protocols.acp_changes(update) == {"given": [{"path": "/r/a.css", "old": "a", "new": "b"}]}


def test_a_committed_and_pushed_change_is_still_in_the_folders_commits(made):
    (made.home / "a.txt").write_text("one\ntwo\n")
    run(made.home, "commit", "-am", "Hide main sidebar scrollbar")
    run(made.home, "push")
    listed = made.trees.commits(str(made.home))
    assert listed.since == "" and [x.subject for x in listed.commits] == ["Hide main sidebar scrollbar", "first"]
    files = made.trees.commit_diff(str(made.home), listed.commits[0].sha).files
    assert [(f.path, f.additions, f.deletions) for f in files] == [("a.txt", 1, 0)]
    with pytest.raises(GitHubWorkspaceError):
        made.trees.commit_diff(str(made.home), "main; rm -rf")


def test_a_branch_lists_only_its_own_commits(made):
    run(made.home, "switch", "-c", "feature")
    (made.home / "b.txt").write_text("b\n")
    run(made.home, "add", ".")
    run(made.home, "commit", "-m", "Add b")
    listed = made.trees.commits(str(made.home))
    assert (listed.since, [x.subject for x in listed.commits]) == ("main", ["Add b"])


def test_a_claude_reply_records_its_edit(tmp_path):
    target = tmp_path / "a.txt"
    target.write_text("old\n")

    class Process:
        def __init__(self):
            self.lines = [
                {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "t1", "name": "Edit", "input": {"file_path": str(target)}}]}},
                {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "ok"}]}},
                {"type": "result", "subtype": "success"},
            ]

        async def send(self, _):
            pass

        async def receive(self, _):
            line = self.lines.pop(0)
            if line["type"] == "user":
                target.write_text("new\n")  # the app changed it between the two messages
            return line

    turn = protocols.Turn(app=protocols.App(command=[], env={}, cwd=str(tmp_path)), model="", prompt=lambda _: "hi", ask=None)

    async def collect():
        held = protocols._Held(Process(), (), contextlib.ExitStack(), turn)  # the app as Vellum keeps it between replies
        return [e async for e in protocols._claude_events(held, turn) if e[0] == "changes"]

    events = asyncio.run(collect())
    assert events == [("changes", {"before": [str(target)]}), ("changes", {"after": [str(target)]})]
