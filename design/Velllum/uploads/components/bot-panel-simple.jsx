/* The bot panel in Simple mode, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot
   contributors): src/components/bot-panel/PanelShell.tsx, PanelHero.tsx, DetailsTab.tsx, LibraryTab.tsx,
   ComputerTab.tsx, Keeps.tsx, Conversations.tsx, rows.tsx and pages.tsx. Round buttons, a hero, three tabs and
   flat rows that drill into pages. Fields the bots store keeps save through onUpdate; the rest are the bot's settings
   kept by the backend (api/bot-settings.js), shared with the Advanced panel and the computer panel. */
(function () {
  const {useState, useEffect, useRef} = React;
  const UI = window.VellumUI = window.VellumUI || {};
  const R = UI.BotsRoutines;
  if (!R) return;
  const Ic = props => (UI.BotsOrg ? <UI.BotsOrg.Icon n={props.n} s={props.s} className={props.className}/> : <R.Ic n={props.n} s={props.s} className={props.className}/>);
  const cx = (...parts) => parts.filter(Boolean).join(' ');
  const readLocal = id => window.VellumBotSettings.read(id);
  function useLocal(botId, worksOn) {
    const [local, setLocal] = useState(() => readLocal(botId));
    useEffect(() => { window.VellumBotSettings.load(botId, worksOn).then(next => {
      // This panel used to keep memoryOff on the device; the bot's setting is memoryEnabled.
      if (next.memoryOff !== undefined) next = window.VellumBotSettings.patch(botId, {memoryEnabled:!next.memoryOff, memoryOff:undefined});
      setLocal(next); }); }, [botId, worksOn]);
    useEffect(() => { setLocal(readLocal(botId)); const sync = e => { if (!e.detail || e.detail.id === botId) setLocal(readLocal(botId)); }; window.addEventListener('vellum-bot-panel-local', sync); return () => window.removeEventListener('vellum-bot-panel-local', sync); }, [botId]);
    return [local, p => setLocal(window.VellumBotSettings.patch(botId, p))];
  }
  // OpenMausBot's memory-notes.ts: a note is a bullet of MEMORY.md or of a topic file, or a topic file without bullets.
  const BULLET = /^\s*[-*]\s+(.+?)\s*$/;
  const hasNotes = view => !!view && [view.index, ...view.topics.map(t => t.text)].some(text => String(text || '').split('\n').some(line => BULLET.test(line)) || false)
    || !!view && view.topics.some(t => String(t.text || '').replace(/^#+\s*/gm, '').trim());
  function useMemory(botId, on) {
    const [view, setView] = useState(null);
    useEffect(() => { setView(null); if (!on) return; window.VellumApi.botSettings.memory.view(botId).then(setView).catch(() => setView({error:true})); }, [botId, on]);
    return view;
  }
  // OpenMausBot's MemoryText: one notes file as plain text, saved as the person types (700 ms) and on leaving it.
  function MemoryText({botId, name, label, text: initial}) {
    const [text, setText] = useState(initial), [status, setStatus] = useState('');
    const field = useRef(null), timer = useRef(null), latest = useRef(initial), onDisk = useRef(initial);
    useEffect(() => { const el = field.current; if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; } }, [text]);
    const persist = () => {
      clearTimeout(timer.current); timer.current = null;
      const draft = latest.current;
      if (draft === onDisk.current) return;
      setStatus('Saving…');
      window.VellumApi.botSettings.memory.write(botId, name, draft)
        .then(() => { onDisk.current = draft; setStatus('Saved'); setTimeout(() => setStatus(cur => cur === 'Saved' ? '' : cur), 1200); })
        .catch(() => setStatus('Couldn’t read the memory file just now.'));
    };
    const persistRef = useRef(persist); persistRef.current = persist;
    useEffect(() => () => persistRef.current(), []);
    const id = 'sp-mem-' + name.replace(/[^a-z0-9]+/gi, '-');
    return <section className="sp-mem">
      <div className="sp-mem-head"><h3 id={id}>{label}</h3><span role="status" aria-live="polite">{status}</span></div>
      <textarea ref={field} dir="auto" rows={1} spellCheck aria-labelledby={id} className="sp-mem-text" value={text}
        placeholder={window.VellumI18n.t("Nothing remembered here yet. Write anything you want it to know.")}
        onChange={e => { latest.current = e.target.value; setText(e.target.value); setStatus(''); clearTimeout(timer.current); timer.current = setTimeout(() => persistRef.current(), 700); }}
        onBlur={() => persistRef.current()}/>
    </section>;
  }
  function MemoryPage({bot, local}) {
    const on = local.memoryEnabled !== false;
    const view = useMemory(bot.id, on);
    if (!on) return <div className="sp-card"><div className="sp-row"><span className="sp-hint">{'Memory is off for ' + bot.name + '.'}</span></div></div>;
    if (view?.error) return <div className="sp-card"><div className="sp-row"><span className="sp-hint warn"><T>Couldn’t read the memory file just now.</T></span></div></div>;
    if (!view) return <div className="sp-card"><div className="sp-row"><span className="sp-hint"><T>Checking…</T></span></div></div>;
    return <div className="sp-mem-list" key={bot.id}>
      <MemoryText botId={bot.id} name="MEMORY.md" label={window.VellumI18n.t("Everywhere")} text={view.index}/>
      {view.topics.map(t => <MemoryText key={t.name} botId={bot.id} name={t.name} label={t.name.replace(/\.md$/, '')} text={t.text}/>)}
    </div>;
  }
  const WHERE = [[null, 'Auto', 'sparkles'], ['cloud', 'Cloud', 'cloud'], ['vm', 'Private', 'box'], ['local', 'This computer', 'monitor'], ['browser', 'Browser', 'globe'], ['off', 'Off', 'power']];
  const whereLabel = mode => (WHERE.find(w => w[0] === (mode ?? null)) || WHERE[0])[1];

  /* ---------- rows (rows.tsx) ---------- */
  const CardLabel = ({children}) => <div className="sp-label">{children}</div>;
  const RowIcon = ({n}) => <span className="sp-row-ic"><Ic n={n} s={16}/></span>;
  const NavRow = ({icon, title, hint, value, onClick, danger, disabled, drill = true}) => <button type="button" className="sp-row sp-nav" disabled={disabled} onClick={onClick}>
    {icon && <RowIcon n={icon}/>}<span className="sp-row-text"><span className={cx('sp-title', danger && 'danger')}>{title}</span>{hint && <span className="sp-hint">{hint}</span>}</span>
    {value != null && <span className="sp-value"><span className="om-trunc">{value}</span></span>}{drill && <Ic n="right" s={15} className="sp-chev"/>}
  </button>;
  const ItemRow = ({icon, title, kbd, value, onClick, disabled}) => <button type="button" className="sp-row sp-nav" disabled={disabled} onClick={onClick}>
    <RowIcon n={icon}/><span className="sp-row-text"><span className="sp-title">{title}</span></span>{kbd && <kbd className="sp-kbd">{kbd}</kbd>}{value != null && <span className="sp-value">{value}</span>}{!kbd && value != null && <Ic n="right" s={15} className="sp-chev"/>}
  </button>;
  const RoundButton = ({icon, label, onClick, active}) => <button type="button" className={cx('sp-round', active && 'on')} aria-label={label} title={label} onClick={onClick}><Ic n={icon} s={16}/></button>;

  /* ---------- pages (pages.tsx) ---------- */
  function SettingsPage({bot, user, isChief, onUpdate, onChief, onDelete}) {
    const [instructions, setInstructions] = useState(bot.instructions || ''), [note, setNote] = useState('');
    const save = (patch, done) => Promise.resolve(onUpdate(patch)).then(() => { setNote(done || 'Saved'); setTimeout(() => setNote(''), 1500); }).catch(err => setNote(String(err?.message || err)));
    if (!user) return <div className="sp-surface"><div className="sp-card"><div className="sp-row"><span className="sp-hint">{bot.name + ' is built into Vellum, so its settings can’t be changed here.'}</span></div></div></div>;
    return <div className="sp-surface">
      <div className="sp-card">
        <label className="sp-row col"><span className="sp-title"><T>Name</T></span><input className="sp-input" defaultValue={bot.name} key={'n' + bot.name} maxLength={40} onBlur={e => { const v = e.target.value.trim(); if (v && v !== bot.name) save({name:v}, 'Renamed'); }} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}/></label>
        <label className="sp-row col"><span className="sp-title"><T>What it does</T></span><input className="sp-input" defaultValue={bot.job || ''} key={'j' + bot.id} placeholder={window.VellumI18n.t("A short blurb")} maxLength={120} onBlur={e => { if (e.target.value.trim() !== (bot.job || '')) save({job:e.target.value}); }}/></label>
      </div>
      <CardLabel><T>Instructions</T></CardLabel>
      <div className="sp-card"><div className="sp-row col">
        <textarea className="sp-input area" value={instructions} maxLength={8000} placeholder={'How should ' + bot.name + ' work? What should it always or never do?'} onChange={e => setInstructions(e.target.value)}/>
        <button type="button" className="sp-btn" disabled={instructions === (bot.instructions || '')} onClick={() => save({instructions})}><T>Save</T></button>
      </div></div>
      <CardLabel>{'Before ' + bot.name + ' acts'}</CardLabel>
      <div className="sp-card">{[['ask', 'Ask me first', 'Checks before changes'], ['full', 'Just do it', 'Acts without checking']].map(([v, l, h]) => <button key={v} type="button" className="sp-row sp-nav" onClick={() => save({approval:v})}>
        <span className="sp-radio">{(bot.approval || 'ask') === v && <Ic n="check" s={16}/>}</span><span className="sp-row-text"><span className="sp-title">{l}</span><span className="sp-hint">{h}</span></span></button>)}</div>
      <div className="sp-card mt3">
        <NavRow icon="crown" title={isChief ? 'Chief of Staff' : 'Make Chief of Staff'} hint="Your main point of contact." value={isChief ? 'On' : 'Off'} onClick={onChief}/>
        <NavRow icon={bot.paused ? 'play' : 'pause'} title={bot.paused ? 'Resume bot' : 'Pause bot'} drill={false} onClick={() => save({paused:!bot.paused}, bot.paused ? 'Resumed' : 'Paused')}/>
        <NavRow icon="trash" title={window.VellumI18n.t("Delete bot")} danger drill={false} onClick={onDelete}/>
      </div>
      {note && <p className="sp-note" role="status">{note}</p>}
    </div>;
  }
  function WherePage({bot, local, patchLocal, onComputer}) {
    const mode = local.worksOn === undefined ? null : local.worksOn;
    return <div className="sp-surface">
      <div className="sp-where">{WHERE.map(([m, label, icon]) => <button key={m ?? 'auto'} type="button" disabled={m === 'cloud'} aria-pressed={mode === m} onClick={() => patchLocal({worksOn:m})} className={cx('sp-where-btn', mode === m && 'on')}>
        <Ic n={icon} s={16}/><span className="om-trunc">{label}</span></button>)}</div>
      <p className="sp-help">{mode === 'local' ? bot.name + ' can use your files and apps here.' : mode === 'vm' ? bot.name + ' works on its private desktop, apart from your files.' : mode === 'browser' ? bot.name + ' only uses websites.' : mode === 'off' ? bot.name + ' has no computer access.' : 'Vellum picks where ' + bot.name + ' works for each task.'}</p>
      <button type="button" className="sp-btn mt3" onClick={onComputer}><Ic n="monitor" s={14}/><T>Open the Screen panel</T></button>
    </div>;
  }
  function RoutinesPage({bot, threads}) {
    const routines = R.useRoutines(bot.id), [editing, setEditing] = useState(null);
    return <div className="sp-surface om-root">
      <button type="button" className="oc-create" onClick={() => setEditing('new')}><Ic n="plus" s={14}/><T>Create schedule</T></button>
      <div className="mt3"><R.RoutineList routines={routines} bots={[bot]} onOpen={setEditing} onLogs={r => window.dispatchEvent(new CustomEvent('vellum-bots-run-logs', {detail:{routineId:r && r.id}}))} onToggle={r => R.store.patch(r.id, {enabled:!r.enabled})}/></div>
      {editing && <R.RoutineEditor routine={editing === 'new' ? undefined : editing} bots={[bot]} lockedBotId={bot.id} advanced={false} threadsFor={() => (threads || []).map(t => ({id:t.id, title:t.title}))} onClose={() => setEditing(null)}/>}
    </div>;
  }
  const PAGE_TITLE = {apps:'Apps it can use', settings:'Bot settings', memory:'What it remembers', skills:'Skills', folder:'Working folder', routines:'Routines', where:'Where {name} works'};
  const PAGE_INTRO = {apps:'Switch on the apps {name} may use. Everything else stays off.', skills:'Step-by-step know-how {name} has learned. It uses one when a task calls for it.', folder:'Where {name} runs its shell and file tools.'};

  /* ---------- the panel (PanelShell.tsx) ---------- */
  function SimplePanel(props) {
    const {bot, isChief, user, models, threads, activeThreadId, initialSection, onUpdate, onChief, onOpenThread, onComputer, onDelete, onClose} = props;
    const [local, patchLocal] = useLocal(bot.id, bot.works_on);
    const [tab, setTab] = useState('details'), [page, setPage] = useState(null), [shareOpen, setShareOpen] = useState(false), [folder, setFolder] = useState(local.folder || '');
    const routines = R.useRoutines(bot.id), on = routines.filter(r => r.enabled).length;
    const memView = useMemory(bot.id, local.memoryEnabled !== false && !page);
    const appsState = UI.BotsApps.useApps();
    UI.BotsMcp.useMcp();  // re-renders when the servers change, for the row's names
    const appsOn = window.VellumBotApps.enabled(local, (appsState.apps || []).filter(a => a.connected).map(a => a.slug))
      .map(slug => ((appsState.apps || []).find(a => a.slug === slug) || {label:slug}).label)
      .concat(window.VellumBotMcp.enabled(local));
    useEffect(() => { const s = String(initialSection || '').toLowerCase(); if (s === 'identity' || s === 'soul' || s === 'permissions') setPage('settings'); else if (s === 'access') setTab('computer'); else if (s === 'routines') setPage('routines'); }, [initialSection]);
    useEffect(() => { setPage(null); setTab('details'); setFolder(readLocal(bot.id).folder || ''); }, [bot.id]);
    const Face = UI.BotFace;
    const title = page && PAGE_TITLE[page].replace('{name}', bot.name), intro = page && PAGE_INTRO[page] && PAGE_INTRO[page].replace('{name}', bot.name);
    const back = () => setPage(null);
    const model = bot.engine && bot.engine !== 'vellum' ? (bot.engine === 'claude' ? 'Claude Code' : 'Codex') : bot.model ? ((models || []).find(m => m.id === bot.model)?.label || bot.model) : 'Default';
    let body;
    if (page === 'settings') body = <SettingsPage bot={bot} user={user} isChief={isChief} onUpdate={onUpdate} onChief={onChief} onDelete={onDelete}/>;
    else if (page === 'where') body = <WherePage bot={bot} local={local} patchLocal={patchLocal} onComputer={onComputer}/>;
    else if (page === 'routines') body = <RoutinesPage bot={bot} threads={threads}/>;
    else if (page === 'apps') body = <React.Fragment><UI.BotsApps.BotAppsList bot={bot} settings={local} onPatch={patchLocal}/>
      <div className="sp-subhead"><T>MCP servers</T></div><UI.BotsMcp.BotMcpList bot={bot} settings={local} onPatch={patchLocal}/></React.Fragment>;
    else if (page === 'memory') body = <MemoryPage bot={bot} local={local}/>;
    else if (page === 'skills') body = <div className="sp-surface"><div className="sp-card"><div className="sp-row"><span className="sp-hint"><T>No skills yet. Ask</T> {bot.name} <T>to remember how to do something, and it saves the steps as a skill.</T></span></div></div></div>;
    else if (page === 'folder') body = <div className="sp-surface"><div className="sp-card"><form className="sp-row" onSubmit={e => { e.preventDefault(); patchLocal({folder:folder.trim()}); }}>
      <input className="sp-input" value={folder} onChange={e => setFolder(e.target.value)} placeholder={window.VellumI18n.t("Private bot folder, or an absolute path")} aria-label={window.VellumI18n.t("Working folder")}/><button type="submit" className="sp-btn" disabled={folder.trim() === (local.folder || '')}><T>Save</T></button></form></div>
      <p className="sp-help">{local.folder ? 'New conversations start in ' + local.folder + '.' : 'New conversations start in this bot’s private folder.'}</p></div>;
    else if (tab === 'library') body = <div className="sp-empty"><Ic n="book" s={22}/><p><T>Pages, files, and apps this bot makes show up here</T></p></div>;
    else if (tab === 'computer') body = <div>
      <CardLabel><T>Computer</T></CardLabel>
      <div className="sp-flat">
        <NavRow icon="monitor" title={bot.name + '’s screen'} hint="Watch it work, or take over." onClick={onComputer}/>
        <NavRow icon="sparkles" title={'Where ' + bot.name + ' works'} value={whereLabel(local.worksOn)} onClick={() => setPage('where')}/>
        {user && <NavRow icon="apps" title={window.VellumI18n.t("Apps it can use")} value={appsOn.length ? appsOn.join(', ') : 'None yet'} onClick={() => setPage('apps')}/>}
        <NavRow icon="globe" title={window.VellumI18n.t("Browser")} value={local.browser === false ? 'Off' : 'On'} onClick={() => patchLocal({browser:local.browser === false})} drill={false}/>
        <NavRow icon="folderInput" title={window.VellumI18n.t("Working folder")} value={local.folder ? local.folder.split(/[\\/]/).pop() : 'Private'} onClick={() => setPage('folder')}/>
      </div>
    </div>;
    else body = <div>
      <section className="sp-flat pt2">
        <div className="sp-row"><RowIcon n="sparkles"/><span className="sp-row-text"><span className="sp-title"><T>Model</T></span></span>
          {user && (bot.engine || 'vellum') === 'vellum' ? <R.Select size="sm" aria-label={window.VellumI18n.t("Model")} value={bot.model || ''} onChange={e => onUpdate({model:e.target.value || null})}><option value=""><T>Default</T></option>{(models || []).map(m => <option key={m.id} value={m.id}>{m.label || m.name || m.id}</option>)}</R.Select> : <span className="sp-value">{model}</span>}</div>
        <div className="sp-row"><RowIcon n="sparkles"/><span className="sp-row-text"><span className="sp-title"><T>Reasoning</T></span></span>
          <R.Select size="sm" aria-label={window.VellumI18n.t("Reasoning")} disabled={!user} value={bot.reasoning || 'default'} onChange={e => onUpdate({reasoning:e.target.value})}>{['default', 'low', 'medium', 'high'].map(v => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}</R.Select></div>
      </section>
      <section className="sp-flat">
        <NavRow icon="brain" title={window.VellumI18n.t("What it remembers")} value={local.memoryEnabled === false ? 'Off' : memView && (memView.error || !hasNotes(memView)) ? 'Nothing yet' : undefined} onClick={() => setPage('memory')}/>
        <NavRow icon="zap" title={window.VellumI18n.t("Skills")} value="None" onClick={() => setPage('skills')}/>
        <NavRow icon="folderInput" title={window.VellumI18n.t("Working folder")} value={local.folder ? local.folder.split(/[\\/]/).pop() : 'Private'} onClick={() => setPage('folder')}/>
        <NavRow icon="calendarClock" title={window.VellumI18n.t("Routines")} value={on ? on + ' on' : 'None'} onClick={() => setPage('routines')}/>
      </section>
      <CardLabel><T>Conversations</T></CardLabel>
      <button type="button" className="sp-action" onClick={props.onNewThread}><Ic n="squarePen" s={16}/><T>New conversation</T></button>
      {(threads || []).length > 1 && <div className="sp-threads">{threads.slice(0, 8).map(t => <button key={t.id} type="button" className={cx('sp-thread', t.id === activeThreadId && 'on')} onClick={() => onOpenThread(t.id)}><span className="om-trunc">{t.title || 'New conversation'}</span></button>)}</div>}
      <CardLabel><T>This conversation</T></CardLabel>
      <div className="sp-flat">
        <ItemRow icon="search" title={window.VellumI18n.t("Find in conversation")} kbd="Ctrl F" onClick={props.onFind}/>
        <ItemRow icon="reload" title={window.VellumI18n.t("Start fresh")} kbd="Ctrl Shift K" onClick={props.onStartFresh}/>
        <ItemRow icon="star" title={window.VellumI18n.t("Set as main thread")} disabled onClick={() => {}}/>
        <ItemRow icon="clock" title={window.VellumI18n.t("Usage")} value="" onClick={() => setPage(null)}/>
        <ItemRow icon="file" title={window.VellumI18n.t("Activity")} value="" onClick={props.onOpenActivity}/>
        <ItemRow icon="settings" title={window.VellumI18n.t("Inspector")} value="" onClick={props.onOpenActivity}/>
      </div>
    </div>;
    return <aside className="sp-panel om-root om-panel-in" aria-label={bot.name + "'s profile"}>
      <div className="sp-top">
        <div className="sp-share-wrap"><RoundButton icon="upload" label={window.VellumI18n.t("Share")} active={shareOpen} onClick={() => setShareOpen(v => !v)}/>
          {shareOpen && <div className="og-add-menu right om-pop-in sp-share-menu" onMouseLeave={() => setShareOpen(false)}>
            <button type="button" onClick={() => { setShareOpen(false); props.onCopyMarkdown && props.onCopyMarkdown(); }}><Ic n="file" s={14}/><T>Copy conversation</T></button>
            <button type="button" onClick={() => { setShareOpen(false); props.onDownload && props.onDownload(); }}><Ic n="folderInput" s={14}/><T>Download conversation</T></button></div>}</div>
        <RoundButton icon="settings" label={window.VellumI18n.t("Bot settings")} active={page === 'settings'} onClick={() => setPage('settings')}/>
        <RoundButton icon="x" label={window.VellumI18n.t("Close settings")} onClick={onClose}/>
      </div>
      <div className="sp-body">
        {page === null ? <>
          <div className="sp-hero">
            <span className="sp-hero-face">{Face && <Face bot={bot.id} face={bot.face} size={72} state="idle" label={bot.name}/>}{isChief && <span className="sp-hero-crown"><Ic n="crown" s={12}/></span>}</span>
            <div className="sp-hero-name">{bot.name}</div>
          </div>
          <div role="tablist" aria-label={window.VellumI18n.t("Bot settings")} className="sp-tabs"><div className="sp-tabs-pill">
            {[['details', 'Details'], ['library', 'Library'], ['computer', 'Computer']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={cx('sp-tab', tab === id && 'on')} onClick={() => setTab(id)}>{label}</button>)}
          </div></div>
          <div role="tabpanel">{body}</div>
        </> : <div>
          <button type="button" className="sp-back" onClick={back}><Ic n="left" s={15}/>{tab === 'computer' ? 'Computer' : tab === 'library' ? 'Library' : 'Details'}</button>
          <h3 className="sp-page-title">{title}</h3>{intro && <p className="sp-page-intro">{intro}</p>}
          <div className="mt4">{body}</div>
        </div>}
      </div>
    </aside>;
  }
  UI.BotPanelSimple = {Panel:SimplePanel};
})();
