import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def test_skill_ui_uses_persisted_api_actions_and_exposes_archived_state() -> None:
    api_source = (ROOT / "design" / "Velllum" / "uploads" / "api" / "plugins.js").read_text(encoding="utf-8")
    ui_source = (ROOT / "design" / "Velllum" / "uploads" / "Vellum Default Re-designed.html").read_text(encoding="utf-8")

    assert 'client.request("/api/skills/action"' in api_source
    assert "onSkillAction('skill.mutation.submit'" in ui_source
    assert "onSkillAction('skill.mutation.approve'" in ui_source
    assert "onSkillAction('skill.mutation.reject'" in ui_source
    assert "onSkillAction('skill.uninstall'" in ui_source
    assert "['archived','Archived']" in ui_source
    assert "onSkillAction=skillActionDispatcher" in ui_source
    assert "detail.skill_md" in ui_source
    assert "repository_url" in ui_source


def test_reasoning_composer_exposes_codex_style_categorized_slash_menu() -> None:
    ui_source = (ROOT / "design" / "Velllum" / "uploads" / "Vellum Default Re-designed.html").read_text(encoding="utf-8")

    assert "buildReasoningSlashItems" in ui_source
    assert "Commands" in ui_source
    assert "Skills" in ui_source
    assert "Plugins" in ui_source
    assert "Apps" in ui_source
    assert "MCPs" in ui_source
    assert "Agents" in ui_source
    editor_source = (ROOT / "design" / "Velllum" / "uploads" / "components" / "composer-editor.js").read_text(encoding="utf-8")
    assert 'ComposerEditor' in ui_source
    assert "'Commands, skills and agents'" in editor_source
    assert "role:'listbox'" in editor_source
    assert "onOpenPlugins" in ui_source
    assert "plugin-manage" in ui_source
    workspace = (ROOT / "design" / "Velllum" / "uploads" / "components" / "plugin-workspace.jsx").read_text(encoding="utf-8")
    assert re.search(r'src="components/plugin-workspace\.jsx(?:\?[^"]*)?"', ui_source)
    for key, label in [('plugins', 'Plugins'), ('apps', 'Apps'), ('mcps', 'MCPs'), ('skills', 'Skills')]:
        assert f"['{key}', '{label}']" in workspace
    assert 'aria-label={window.VellumI18n.t("MCP servers")}' in workspace
    assert 'aria-label={window.VellumI18n.t("Plugin information")}' in workspace
    assert "p.source" in workspace
    assert "p.mcp_connectors" in workspace
    assert "onOpenSkills={() => nav('skills')}" in ui_source


def test_discord_plugin_exposes_local_data_package_import() -> None:
    api_source = (ROOT / "design" / "Velllum" / "uploads" / "api" / "plugins.js").read_text(encoding="utf-8")
    ui_source = (ROOT / "design" / "Velllum" / "uploads" / "Vellum Default Re-designed.html").read_text(encoding="utf-8")

    assert 'client.request("/api/plugins/discord/archive/import"' in api_source
    assert '"X-Vellum-Confirm":"true"' in api_source
    assert "API.plugins.discordArchiveStatus()" in ui_source
    assert "API.plugins.discordImportArchive(archiveFile)" in ui_source
    assert "authored messages · local-only" in ui_source
