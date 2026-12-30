from pathlib import Path
import re


ROOT = Path(__file__).resolve().parents[2]
UI_PATH = ROOT / "design" / "Velllum" / "uploads" / "Vellum Default Re-designed.html"
SETTINGS_SHELL_PATH = ROOT / "design" / "Velllum" / "uploads" / "components" / "settings-shell.jsx"
API_START_PATH = ROOT / "scripts" / "start-api.ps1"


def test_registered_surfaces_expose_stable_ui_references_and_accessible_settings() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")

    assert 'data-ui-reference="workspace"' in ui_source
    assert 'data-ui-reference="sidebar"' in ui_source
    assert 'data-ui-reference="settings"' in ui_source
    assert 'data-ui-reference="right-panel"' in ui_source
    assert 'data-ui-reference="composer"' in ui_source
    assert 'data-ui-reference="composer.send"' in ui_source
    settings = ui_source.split('const SettingsModal =', 1)[1].split('const AUTOMATION_DESTINATIONS', 1)[0]
    assert "className={'settings-page" in settings
    assert 'aria-label={window.VellumI18n.t("Settings")} data-ui-reference="settings"' in settings
    # Vellum mode keeps the full-screen Settings with its own section list and Back to Vellum.
    assert 'aria-label={window.VellumI18n.t("Settings sections")}' in settings
    assert 'Back to Vellum' in settings
    assert "mb-settings" not in settings
    # Bots mode has its own window (components/settings-shell.jsx) with bot pages only.
    assert "<SettingsModal botsMode={shellMode==='bots'}" in ui_source
    assert "if (botsMode) return <window.VellumUI.SettingsShell.BotsSettings" in settings
    settings_shell = SETTINGS_SHELL_PATH.read_text(encoding="utf-8")
    assert 'aria-label={window.VellumI18n.t("Settings sections")}' in settings_shell
    assert 'data-ui-reference="settings"' in settings_shell
    # Its pages are OpenMausBot's own, never Vellum mode's (Voice, Shortcuts, Petdex, Personalization, ...).
    for vellum_page in ("Dictation.Settings", "Petdex", "Personalization", "sections={SECTIONS}", "'Voice'", "'Shortcuts'"):
        assert vellum_page not in settings_shell
    for page in ("['devices', 'Devices'", "['vault', 'Vault'", "['usage', 'Spending'", "['transfer', 'Import & export'", "['plan', 'Plan & billing'"):
        assert page in settings_shell
    # Advanced mode alone shows these pages, as in OpenMausBot.
    for page in ("['bots', 'You and your bots', 'bot', true]", "['desktops', 'Desktops & browser', 'monitor', true]", "['data', 'Data', 'archive', true]", "['general', 'General', 'sliders', true]"):
        assert page in settings_shell
    assert 'role="dialog"' not in settings
    assert 'aria-modal="true"' not in settings
    assert "aria-label={sendLabel}" in ui_source


def test_visible_workspace_controls_dispatch_through_app_actions() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")

    assert "AppActions.createWorkspaceLayoutRuntime" in ui_source
    assert "dispatchSurfacePresentation('workspace', {properties:{theme:nextTheme}}, {learn:true})" in ui_source
    assert "dispatchSurfacePresentation('settings', {visible:true})" in ui_source
    assert "dispatchSurfacePresentation('right-panel',{visible,properties}" in ui_source
    assert "properties:{...without,content:'browser',layout:mode,active_item:''}" in ui_source
    assert "dispatchSurfacePresentation('chat-details',presentation,options)" in ui_source
    appearance = ui_source.split("{tab === 'Appearance' && (", 1)[1].split("{tab === '", 1)[0]
    assert "Workspace layout controls" not in appearance
    assert "Adaptive UI" not in appearance
    assert "onSurfaceChange" not in appearance
    assert "<T>Live & animated</T>" in appearance
    assert "Static scenes" in appearance


def test_interface_actions_retain_submitted_chat_turns_and_receipts() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")

    requested = re.findall(r"actionRequested: \(request, turn\) => \{(.*?)\n\s*\},", ui_source, re.S)
    assert len(requested) == 2  # Main and specialist chats.
    for handler in requested:
        assert "conversationActionRuntimeRef.current.rememberRequest(request);" in handler
        assert "onAppAction" not in handler
    assert "rollbackAppActionTurn" not in ui_source
    assert "messages:c.messages.filter(m => m.id !== userMsg.id && m.id !== aMsg.id)" not in ui_source
    assert ui_source.count("applyAppActionReceipt(receipt, {notify:true, turn});") == 2
    assert "action_message: opts.submittedText || message" in ui_source
    assert "setAgentConvos(ac =>" in ui_source


def test_chat_navigation_preserves_in_progress_turns_and_persists_user_message() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")

    assert "const mergeConversationUpdate = (localChat, serverChat) =>" in ui_source
    assert "hasActiveTurn" in ui_source
    assert "messages: localChat.messages" in ui_source
    assert "mergeConversationUpdate(chat, conversation)" in ui_source
    assert "saveConversation({...record, messages:[userMsg]})" in ui_source
    assert "messages: [...c.messages, userMsg]" in ui_source
    assert "clearTurnTimers(assistantId);" in ui_source


def test_composer_queues_a_message_while_a_turn_is_running() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")

    assert "const turnQueueRef = useRef({});" in ui_source
    assert "const enqueueTurn = (queueKey, task) =>" in ui_source
    assert "if (busy && !text.trim())" in ui_source
    # A follow-up sent while a turn runs steers it (default) or waits in the
    # follow-up tray; Ctrl+Enter does the opposite once.
    assert "deliveryMode: busy ? ((followUpMode === 'steer') !== invertFollowUp ? 'steer' : 'queue') : 'send'" in ui_source
    assert "API.chat.steer({thread_id: followUpThread(chatId)" in ui_source
    assert "API.chat.reclaimSteer(" in ui_source
    assert "steerAccepted: data => acceptSteers(chatId, assistantId" in ui_source
    assert "<FollowUpTray items={followUps}" in ui_source
    assert "enqueueTurn('chat:' + chatId" in ui_source
    assert "Queued — this message will run after the current response." in ui_source
    assert "m.streaming && !m.queued" in ui_source


def test_visible_answer_uses_shared_renderer_without_flattening_markdown() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")
    response = (UI_PATH.parent / "components" / "agent-response.js").read_text(encoding="utf-8")
    assert "window.VellumUI.StreamingResponse" in ui_source
    assert "AnswerMarkdown" in response
    assert "useStreamingText" in response
    assert "cleanVisibleAnswer(msg.text)" not in ui_source


def test_api_launcher_exposes_project_cli_dependencies_to_provider_discovery() -> None:
    script = API_START_PATH.read_text(encoding="utf-8")

    assert '$venvScripts = Join-Path $Root ".venv\\Scripts"' in script
    assert '$env:PATH = "$venvScripts;$env:PATH"' in script


def test_x_connect_flow_uses_agent_reach_as_primary_and_oauth_as_optional() -> None:
    ui_source = UI_PATH.read_text(encoding="utf-8")

    assert "/api/x/agent-reach/connect" in ui_source
    assert "Connect with Agent Reach" in ui_source
    assert "Connect official X API (optional)" in ui_source
    assert "Cookie-Editor JSON export" in ui_source
