import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(resolve(here, "../../design/Velllum/uploads/Vellum Default Re-designed.html"), "utf8");
const pluginWorkspace = readFileSync(resolve(here, "../../design/Velllum/uploads/components/plugin-workspace.jsx"), "utf8");
const memoryPage = readFileSync(resolve(here, "../../design/Velllum/uploads/components/memory-page.jsx"), "utf8");
const analyticsPage = readFileSync(resolve(here, "../../design/Velllum/uploads/components/analytics-page.jsx"), "utf8");
const composerEditor = readFileSync(resolve(here, "../../design/Velllum/uploads/components/composer-editor.js"), "utf8");
const selectComponent = readFileSync(
  resolve(here, "../../design/Velllum/uploads/components/v-select.jsx"),
  "utf8",
);
const booksView = readFileSync(
  resolve(here, "../../design/Velllum/uploads/components/books-view.jsx"),
  "utf8",
);
const mcpSetup = readFileSync(
  resolve(here, "terminal/vellum/setup/screens/09-mcp.jsx"),
  "utf8",
);

describe("Vellum default redesigned frontend", () => {
  test('dictation keeps the text field available and draws live voice inside it', () => {
    expect(html).toContain("const dictationActive = !['idle','error'].includes(dictation.state);");
    expect(html).toContain("!text && (animated");
    expect(html).toContain("COMPOSER_PLACEHOLDER");
    const field = html.slice(html.indexOf("<div className={'ta-wrap' + (mound && listening ? ' ta-voice' : '')}>"));
    expect(field.slice(0, field.indexOf('<div className="crow crow-rel">'))).toMatch(/<RichComposerEditor[\s\S]*<VoiceMound[\s\S]*<DictationHint/);
    expect(html).toContain('const recordingUi = mound ? listening : dictationActive;');
    expect(html).toContain('<span className="gmv-sr" role="status">');
    expect(html).toMatch(/createDictation\(\{\s*immediate:true,\s*onEmpty:/);
    expect(html).toContain('{(!dictationActive || mound) && (voiceState');
    expect(html).toContain('onPartial:partial => writeLive(partial)');
    expect(html).toContain("onDiscard:() => writeLive('', true)");
    expect(html).toContain('{(recordingUi || stripLeaving) && dictationUi}');
    expect(html).toContain('{dictation.error && dictationUi}');
    expect(html).not.toContain('.dictation-draft-empty');
  });

  test('each chat keeps its own composer draft', () => {
    expect(html).toContain("const COMPOSER_DRAFTS_KEY = 'vellum.composer.drafts'");
    expect(html).toContain("const draftId = chat?.id || (sideChat ? 'side' : 'new')");
    expect(html).toContain('sessionStorage.setItem(COMPOSER_DRAFTS_KEY, JSON.stringify(next))');
  });
  test('offers manual compaction through the existing composer slash menu', () => {
    expect(html).toContain("k: 'compact', label: 'Compact context'");
    expect(html).toMatch(/item\.run\s*===\s*'compact'/);
    expect(html).toContain("taRef.current?.replaceActiveToken('/compact')");
  });
  test("the production inline React script parses as JSX", () => {
    const require = createRequire(import.meta.url);
    const babel = createRequire(require.resolve('@vitejs/plugin-react'))('@babel/parser');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const scripts = [...doc.querySelectorAll('script[type="text/babel"]')].filter(script => !script.src);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(() => babel.parse(script.textContent, {sourceType:'script',plugins:['jsx']})).not.toThrow();
    }
  });
  test("binds every React hook used at application startup", () => {
    expect(html).toContain("const {useState, useRef, useEffect, useLayoutEffect, useMemo} = React;");
    expect(html).toContain("const availableAgents = useMemo(");
  });

  test("connects the Books view through separate API, state, presentation and bundled graphics", () => {
    expect(html).toContain('<script src="api/books.js"></script>');
    expect(html).toContain('<script src="components/books-state.js"></script>');
    expect(html).toContain('src="components/books-view.jsx"');
    expect(html).toContain('src="/books-entry.js"');
    // Books lives inside Library; its chat goes to the Books bot, not an embedded agent view.
    expect(html).toContain("BooksView libraryOnly");
    expect(html).toContain("bookDraft.text");
    expect(html).not.toContain("IcArrowLeft");
  });

  test("routes composer EPUBs through the canonical Book-to-Skill import", () => {
    expect(booksView).toContain("BooksImportDialog:ImportDialog");
    expect(html).toContain("API.books.importEpub(file, consent)");
    expect(html).toContain("book_import_id:result.book.id");
    expect(html).toContain("result.book?.skill_status !== 'compiled'");
    expect(html).toContain("const regularFiles = files.filter(file => !isEpubFile(file))");
    expect(html).not.toContain("reader.readAsDataURL(epub)");
  });

  test("routes Knowledge, Books, YouTube, and feed mutations through App Actions", () => {
    expect(html).not.toContain("knowledge.health.check");
    expect(html).not.toContain("knowledge.index.rebuild");
    expect(html).toContain("dispatchKnowledgeAction('composer.attachment.import', {source:'picker'})");
    expect(html).toContain("onAction('youtube.connection.start'");
    expect(html).toContain("onAction('youtube.sync'");
    expect(html).toContain("dispatchKnowledgeAction('youtube.connection.disconnect'");
    expect(html).toContain("dispatchKnowledgeAction('plugin.state.set'");
    expect(html).toContain("receipt.action_id === 'book.import'");
    expect(html).not.toContain("tab === 'Feeds'");
    expect(html).not.toContain("runWikiAction(() => API.knowledge.indexRebuild())");
    expect(html).not.toContain("runWikiAction(() => API.knowledge.lint())");
    expect(html).not.toContain("sources: [item, ...(p.sources || [])]");
  });

  test("wires Settings General to device settings and T3 Code rows", () => {
    const settings = readFileSync(resolve(here, "../../design/Velllum/uploads/components/t3-settings.jsx"), "utf8");
    expect(html).toContain('<script src="components/general-settings.js?v=20261228-general3"></script>');
    expect(html).toContain('<script src="api/telemetry.js?v=20261228-telemetry"></script>');
    expect(html).toContain('<script src="components/gt-react.js?v=20261228-gt1"></script>');
    expect(html).toContain('<script src="i18n/runtime.js?v=20261228-gt1"></script>');
    expect(html).toContain('window.VellumI18n?.t ? window.VellumI18n.t(raw) : raw');
    expect(html).toContain("if (projectNotice.done && window.VellumGeneral?.allowNotice({kind:'done'}) !== false)");
    expect(html).toContain("document.querySelector('[data-settings-search]')?.focus()");
    expect(html).toContain("<t3Pages.General general={generalPreferences} onDeviceSettings={onDeviceSettings}/>");
    expect(settings).toContain("Only when a thread needs you");
    expect(settings).toContain("Connect join requests");
    expect(settings).toContain("Show usage consumed");
    expect(settings).toContain("telemetry_level");
    expect(settings).toContain("VellumApi?.telemetry?.status");
    expect(settings).toContain("Telemetry status is unavailable.");
    expect(settings).toContain("['minimal','Minimal']");
    expect(settings).toContain("onDeviceSettings?.({general:patch})");
    expect(html).toContain("workingIds.has(chat.id)");
    expect(html).toContain("if (now - lastPress < 600) { lastPress = 0; clearTimeout(holdTimer); quit(); return; }");
    expect(html).toContain("window.VellumGeneral?.publish(next.values.general);");
  });

  test("loads the modular frontend API bridge used by backend integrations", () => {
    expect(html).toMatch(/<script src="api\/client\.js(?:\?[^\"]+)?"><\/script>/);
    expect(html).toMatch(/<script src="api\/chat\.js(?:\?[^\"]+)?"><\/script>/);
    expect(html).toContain('<script src="api/app-actions.js"></script>');
    expect(html).toMatch(/<script src="components\/app-action-runtime\.js(?:\?[^\"]+)?"><\/script>/);
    expect(html).toContain('<script src="components/observability-action-runtime.js"></script>');
    expect(html).toContain('<script src="components/attachment-runtime.js"></script>');
    expect(html).toContain('<script src="api/conversations.js"></script>');
    expect(html).toMatch(/<script src="api\/plugins\.js(?:\?[^\"]+)?"><\/script>/);
    expect(html).toMatch(/<script src="api\/settings\.js(?:\?[^\"]+)?"><\/script>/);
    expect(html).toMatch(/<script src="api\/knowledge\.js(?:\?[^\"]+)?"><\/script>/);
    expect(html).toContain('<script src="api/runtimes.js"></script>');
  });

  test('rail search opens the command palette and the sidebar tray has no second Search row', () => {
    expect(html).toContain("const openCommands = () => setCommandScope('all')");
    expect(html).toContain('onSearch={openCommands}');
    expect(html).not.toContain("{id:'search', label:'Search'");
    expect(html).toContain(".filter(source=>source.value!=='openai')");
    expect(html).not.toContain("pv-key-mark");
    expect(html).toContain("id:'cloudbreaker'");
    expect(html).toContain("id:'cloudbreaker-bright'");
    expect(html).toContain("localStorage.getItem('vellum.scheduled.collapsed')");
    expect(html).toContain('sidebarPinned={sidebarPinned}');
  });

  test("routes submitted NLP and sidebar controls through App Action receipts", () => {
    expect(html).toContain("action_context: workspaceActionRuntimeRef.current.context('nlp', chatId)");
    expect(html).toContain("actionReceipt: (receipt, turn) =>");
    expect(html).toContain("workspaceActionRuntimeRef.current.applyReceipt(receipt)");
    expect(html).toContain("dispatchSidebarVisibility(!sidebarPinned,{learn:true})");
    expect(html).toContain("setSidebarPeeking(false)");
    expect(html).toContain("toggleContextualSidebar");
    expect(html).toContain("className=\"toast-action\"");
    expect(html).toContain("adaptiveRuleReceipt");
    expect(html).toContain("Don't learn this");
    expect(html).not.toContain("setSidebarPinned");
  });

  test("keeps mixed App Action turns in the visible conversation", () => {
    expect(html).not.toContain('rollbackAppActionTurn');
  });

  test("normalizes picker, drop, paste, and NLP attachment routes through one record path", () => {
    expect(html).toContain("AttachmentRuntime.prepareFiles(files, attach, API.appActions)");
    expect(html).toContain("onDrop={event =>");
    expect(html).toContain("onPasteFiles={prepareComposerFiles}");
    expect(composerEditor).toContain("handlePaste(_view,event)");
    expect(composerEditor).toContain("latest.current.onPasteFiles?.(files)");
    expect(html).toContain("vellum:attachment-action");
    expect(html).toContain("result.attachments");
  });

  test("routes fork, native-window, and share controls through conversation actions", () => {
    expect(html).toContain("dispatchConversationAction('conversation.fork'");
    expect(html).toContain("dispatchConversationAction('conversation.window.open'");
    expect(html).toContain("dispatchConversationAction('conversation.share'");
    expect(html).toContain("invoke('open_conversation_window'");
    expect(html).toContain("through_message_id:messageId");
    expect(html).toContain("conversationActionRuntimeRef.current.cancel");
    expect(html).toContain("Local export ready:");
    expect(html).not.toContain('title="Sharing is not in this preview"');
  });

  test("loads the shared select component outside the application shell", () => {
    expect(html).toContain('src="components/v-select.jsx"');
    expect(html).toContain("const VSelect = window.VellumUI.VSelect");
    expect(html).not.toContain("const normalizeSelectOptions");
    expect(selectComponent).toContain("window.VellumUI");
    expect(selectComponent).toContain('role="combobox"');
    expect(selectComponent).toContain('role="listbox"');
    expect(selectComponent).toContain('event.key === "ArrowDown"');
  });

  test("keeps the approved web UI shell instead of the old desktop chrome", () => {
    expect(html).toContain("galaxy-container");
    expect(html).toContain("AppBackground");
    expect(html).toContain("dock-layer");
    expect(html).toContain("Show dock");
    expect(html).toContain("Dock position");
    expect(html).not.toContain('class="titlebar"');
  });

  test("includes Spotify plugin controls and player API integration", () => {
    expect(html).toContain("const SpotifyAPI");
    expect(html).toContain("API.plugins.spotifyStatus()");
    expect(html).toContain("API.plugins.spotifyStart(clientId)");
    expect(html).toContain("API.plugins.spotifyAction(body)");
    expect(html).toContain("SpotifyPlayer");
  });

  test("uses backend-owned YouTube OAuth without collecting credentials in the UI", () => {
    expect(html).toContain("const YouTubeAPI");
    expect(html).toContain("YouTubeAPI.intelligenceStatus()");
    expect(html).toContain("API.plugins.youtubeOAuthStart()");
    expect(html).toContain("API.plugins.youtubeSync");
    expect(html).toContain("API.plugins.youtubeDisconnect()");
    expect(html).not.toContain("clientSecret");
    expect(html).not.toContain("Email or phone");
    expect(html).not.toContain("Manage videos and drafts on your behalf");
  });

  test("installs Discord through the backend-owned bot authorization contract", () => {
    expect(pluginWorkspace).toContain("window.VellumApi.plugins.discordInstall()");
    expect(pluginWorkspace).toContain("vellum-discord-install");
    expect(pluginWorkspace).toContain("Install bot");
    expect(pluginWorkspace).not.toContain("DISCORD_BOT_TOKEN");
    expect(html).not.toContain("DISCORD_BOT_TOKEN");
  });

  test("provides confirmation-gated Discord operations in the plugin detail", () => {
    expect(html).toContain("const DiscordWorkspace");
    expect(html).toContain("API.plugins.discordMessages");
    expect(html).toContain("API.plugins.discordReply");
    expect(html).toContain("API.plugins.discordEditOwn");
    expect(html).toContain("API.plugins.discordDeleteOwn");
    expect(html).toContain("API.plugins.discordReact");
    expect(html).toContain("API.plugins.discordCreateThread");
    expect(html).toContain("API.plugins.discordSendAttachment");
    expect(html).toContain("Confirm Discord action");
  });

  test("uses the backend-owned Google Calendar plugin without the legacy MCP duplicate", () => {
    const calendar=readFileSync(resolve(here,"../../design/Velllum/uploads/components/calendar-workspace.jsx"),"utf8");
    expect(html).toContain("const CalendarWorkspace = window.VellumUI.CalendarWorkspace");
    expect(html).toContain('src="components/calendar-workspace.jsx"');
    for(const call of ["calendarEvents","calendarAvailability"]){
      expect(calendar.includes("api."+call)).toBe(true);
    }
    expect(calendar.includes("calendar.connection.start")).toBe(true);
    expect(calendar.includes("calendar.connection.disconnect")).toBe(true);
    expect(calendar.includes("calendar.event.${pending.kind}")).toBe(true);
    expect(calendar.includes("Confirm Google Calendar")).toBe(true);
    expect(html.includes("@modelcontextprotocol/server-gcal")).toBe(false);
    expect(mcpSetup.includes("mcp://gcal")).toBe(false);
  });

  test("keeps model selection request-scoped and persisted with conversations", () => {
    expect(html).toContain("API.settings.models()");
    expect(html).toContain("pickerModels(data)");
    expect(html).toContain("modelMetadata.model_provider");
    expect(html).toContain("model: turnModel");
    expect(html).toContain("model: modelId");
    // Each chat resolves its own model; a composer's source switch never writes the app default.
    expect(html).toContain("resolveModel(chat.model)");
    expect(html).not.toContain("setSelModel");
    const provider = html.slice(html.indexOf("const selectComposerProvider"), html.indexOf("const updateMemorySettings"));
    expect(provider).not.toContain("settings.default_model.set");
    expect(provider).not.toContain("selectModelProvider");
    expect(html).toContain("MODEL_SOURCES");
    expect(html).toContain("modelVendor");
    expect(html).toContain("value:'openai'");
    expect(html).toContain("anthropic");
    expect(html).toContain("dispatchConversationAction('model.select', {model_id:id}, {conversationId:modelTarget.thread_id || modelTarget.id})");
    expect(html).toContain("updateChat(chatId, chat => ({...chat, model: id}), true)");
    expect(html).not.toContain("API.settings.setActiveModel(id)");
  });

  test("routes visible agent, model, and per-chat memory controls through App Actions", () => {
    expect(html).toContain("dispatchConversationAction('agent.select', {agent:id})");
    expect(html).toContain('window.VellumUI.AgentCatalog.merge(AGENTS, subagents');
    expect(html).toContain('agents={availableAgents}');
    expect(html).toContain('agents: availableAgents');
    expect(html).toContain("dispatchConversationAction('model.select', {model_id:id}, {conversationId:modelTarget.thread_id || modelTarget.id})");
    expect(html).toContain("dispatchConversationAction('memory.conversation.set', {enabled})");
    expect(html).toContain("store: opts.storeToMemory !== false");
    expect(html).toContain("reasoning_mode: opts.reasoningMode || null");
    expect(html).toContain("applySessionControl: (controlPatch, receipt)");
  });

  test("routes plugin and skill lifecycle controls through App Actions", () => {
    expect(html).toContain("dispatchKnowledgeAction('plugin.state.set',{plugin_id:pluginId,enabled})");
    expect(html).toContain("onSkillAction('skill.mutation.submit'");
    expect(html).toContain("onSkillAction('skill.mutation.approve'");
    expect(html).toContain("onSkillAction('skill.mutation.reject'");
    expect(html).toContain("onSkillAction('skill.uninstall'");
  });

  test("routes observability navigation and controls through App Actions", () => {
    expect(html).toContain("dispatchObservabilityAction('observability.open', {})");
    expect(analyticsPage).toContain("dispatchControl('observability.stream.set', {enabled:true})");
    expect(analyticsPage).toContain("dispatchControl('observability.stream.set', {enabled:paused})");
    expect(analyticsPage).toContain("dispatchControl('observability.refresh', {period})");
    expect(html).toContain("ObservabilityActions.applyReceipt(current, receipt)");
    expect(html).toContain("navigation.view === 'ledger'");
    expect(analyticsPage).not.toContain("onClick={() => setPaused");
    // Analytics is the @vellum/ui-analytics harness plugin: by default a Settings
    // section (with the Settings sidebar), and the harness can move it (ADR 0009).
    expect(html).toContain("<window.VellumUI.AnalyticsPage control={app.analyticsControl} onAction={app.onAnalyticsAction} embedded/>");
    expect(html).toContain("if (placement !== 'sidebar') ctx.slots.inject('settings.sections'");
    expect(html).toContain("setSettingsTab(v === 'ledger' ? 'Analytics'");
    expect(html).toContain("{!hidePreviewRail && <ConversationPreviewRail messages={msgs}/>}");
    expect(html).not.toContain("CB_DATA");
  });

  test("keeps the main interface free of legacy coding launch controls", () => {
    expect(html).not.toContain("coding.workspace.open");
    expect(html).not.toContain("onCoding");
    expect(html).not.toContain("coding room");
    expect(html).not.toContain("The coding mode handles this better");
    expect(html).not.toContain("coding-action-runtime.js");
    expect(html).not.toContain("window.location.assign('vellum-workspace.html')");
  });

  test("applies automation receipts from chat and visible controls to one UI state", () => {
    expect(html).toContain("const applyAutomationReceipt = receipt =>");
    expect(html).toContain("String(receipt.action_id || '').startsWith('automation.')");
    expect(html).toContain("const dispatchAutomationAction = async (actionId, arguments_, options = {}) =>");
    expect(html).toContain("applyAutomationReceipt(receipt)");
    expect(html).toContain("applyAppActionReceipt(confirmed)");
  });

  test("does not contain unresolved Git conflict markers", () => {
    expect(html).not.toMatch(/^(<<<<<<<|=======|>>>>>>>)/m);
  });

  test("includes routing, OpenRouter, memory, and source-aware plugin management", () => {
    expect(html).toContain("OpenRouter");
    const overview=readFileSync(resolve(here,"../../design/Velllum/uploads/components/settings-overview.jsx"),"utf8");
    expect(overview).toContain("Direct model selection for this connection is not available");
    expect(memoryPage).toContain("act('memory.dreaming.run', {})");
    expect(pluginWorkspace).toContain('aria-label={window.VellumI18n.t("Plugin information")}');
    expect(pluginWorkspace).toContain("p.source");
    expect(pluginWorkspace).toContain("components(p).filter(row=>row.kind==='mcp')");
    expect(pluginWorkspace).toContain('aria-label={window.VellumI18n.t("MCP servers")}');
    expect(html).toContain("API.runtimes.subagents()");
  });

  test("uses one live memory state without the retired Vault or wiki views", () => {
    expect(html).toContain("{view === 'memory' && <window.VellumUI.MemoryPage onMemoryAction={dispatchMemoryAction}");
    expect(html).toContain('src="components/memory-page.jsx?v=');
    expect(html).not.toContain("MemoryConsole");
    expect(html).not.toContain("KnowledgeGraphView");
    expect(html).not.toContain("API.knowledge.search(");
    expect(html).not.toContain("API.conversations.attachContext");
  });
});
