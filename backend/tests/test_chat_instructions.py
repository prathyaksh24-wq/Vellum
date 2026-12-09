"""The Activity panel's instruction files: which files each app reads, and saving only those."""
import pytest

from agent.plugins import chat_instructions as ci


@pytest.fixture
def chat(tmp_path, monkeypatch):
    project = tmp_path / "project"
    project.mkdir()
    (project / "README.md").write_text("# Demo\nRun `make test`.\n", encoding="utf-8")
    monkeypatch.setattr(ci, "_folder", lambda conversation_id: str(project) if conversation_id == "c1" else "")
    claude_home, codex_home = tmp_path / "claude-home", tmp_path / "codex-home"
    apps = {"claude-model": ("claude", str(claude_home)), "codex-model": ("codex", str(codex_home))}
    monkeypatch.setattr(ci, "_app_of", lambda model: apps.get(model, ("vellum", "")))
    return project, claude_home, codex_home


def test_claude_reads_its_three_files(chat):
    project, claude_home, _ = chat
    (project / "CLAUDE.md").write_text("Use pytest.", encoding="utf-8")
    info = ci.instructions("c1", "claude-model")
    files = {f.scope: f for f in info.files}
    assert info.app == "claude" and info.name == "project"
    assert files["project"].exists and files["project"].text == "Use pytest." and files["project"].file == "CLAUDE.md"
    assert files["local"].file == ".claude/rules/personal/instructions.md" and not files["local"].exists
    assert files["personal"].file == (claude_home / "CLAUDE.md").as_posix()


def test_codex_and_vellum_read_agents_md(chat):
    project, _, codex_home = chat
    assert [(f.scope, f.file) for f in ci.instructions("c1", "codex-model").files] == [("project", "AGENTS.md"), ("personal", (codex_home / "AGENTS.md").as_posix())]
    assert [(f.scope, f.file) for f in ci.instructions("c1", "").files] == [("project", "AGENTS.md")]


def test_saving_writes_only_the_chosen_file(chat):
    project, claude_home, _ = chat
    ci.save("c1", "claude-model", "local", "Keep replies short.\r\n")
    assert (project / ".claude" / "rules" / "personal" / "instructions.md").read_text(encoding="utf-8") == "Keep replies short.\n"
    ci.save("c1", "claude-model", "personal", "Everywhere: tabs.")
    assert (claude_home / "CLAUDE.md").read_text(encoding="utf-8") == "Everywhere: tabs."
    assert not (project / "CLAUDE.md").exists()


def test_a_chat_without_a_folder_cannot_save_project_instructions(chat):
    with pytest.raises(ci.InstructionsError):
        ci.save("other", "claude-model", "project", "x")


def test_a_draft_uses_project_facts(chat, monkeypatch):
    seen = {}
    monkeypatch.setattr("agent.conversations.titles._local_model", lambda: True)
    monkeypatch.setattr("agent.memory.learner.ask_model", lambda system, prompt, timeout=0: seen.update(system=system, prompt=prompt) or "  # Demo\n- Test with make test  ")
    assert ci.draft("c1", "claude-model", "project") == "# Demo\n- Test with make test"
    assert "CLAUDE.md" in seen["system"] and "make test" in seen["prompt"]
