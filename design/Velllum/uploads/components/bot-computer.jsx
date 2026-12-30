/* A bot's computer panel in Bots mode, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot
   contributors): src/components/ComputerPanel.tsx, computer-panel-tabs.ts, WorksOnGrid.tsx,
   bot-settings/RoutinesSection.tsx and data/DataPanel.tsx. The gear opens the bot panel at Access, as OpenMausBot's
   opens Bot settings there. "Private desktop" is the bot's own Vellum computer (a local container); Cloud desktop
   waits for a Cloud. Where a bot works is kept on this device with the rest of the bot panel's local settings. */
(function () {
  const {useState, useEffect, useRef} = React;
  const UI = window.VellumUI = window.VellumUI || {};
  const R = UI.BotsRoutines;
  if (!R) return;
  const {Ic, Switch, store, useRoutines, relDay, RoutineList, RoutineEditor} = R;
  const cx = (...parts) => parts.filter(Boolean).join(' ');

  const TABS = [['computer', 'monitor', 'Screen'], ['routines', 'calendarClock', 'Routines'], ['browser', 'globe', 'Browser'], ['data', 'database', 'Data']];
  const VIEW_KEY = id => 'vellum-bot-computer-view:' + id;
  // The bot's settings, shared with the bot panel and kept by the backend (api/bot-settings.js); Works on is the bot's works_on.
  const readPanel = id => window.VellumBotSettings.read(id);
  const patchPanel = (id, patch) => window.VellumBotSettings.patch(id, patch);
  const WIDTH_KEY = 'vellum-bot-computer-width', MIN_W = 360;

  // [mode, label, description, icon, simple label] — OpenMausBot's WORKS_ON_CHOICES.
  const WORKS_ON = [
    [null, 'Auto', 'Choose automatically', 'sparkles', 'Auto'],
    ['cloud', 'Cloud desktop', 'A desktop in the cloud', 'cloud', 'Cloud'],
    ['vm', 'Private desktop', 'Sandboxed, can’t see your files', 'box', 'Private'],
    ['local', 'This computer', 'Your files and apps', 'monitor', 'This computer'],
    ['browser', 'Browser', 'Only websites', 'globe', 'Browser'],
    ['off', 'Off', 'No computer access', 'power', 'Off'],
  ];
  const placeLine = (mode, name, status) => mode === 'cloud' ? 'Connect a Cloud first.'
    : mode === 'vm' ? (status?.state === 'on' ? name + ' works on its private desktop.' : name + '’s private desktop is off. It starts when ' + name + ' needs it.')
    : mode === 'local' ? name + ' can use your files and apps here.'
    : mode === 'browser' ? name + ' only uses websites, in its own browser.'
    : mode === 'off' ? name + ' has no computer access. It can still chat and use connected apps.'
    : 'Vellum picks where ' + name + ' works for each task.';

  function usePanelLocal(botId, worksOn) {
    const [local, setLocal] = useState(() => readPanel(botId));
    useEffect(() => { window.VellumBotSettings.load(botId, worksOn).then(setLocal); }, [botId, worksOn]);
    useEffect(() => { setLocal(readPanel(botId)); const sync = e => { if (!e.detail || e.detail.id === botId) setLocal(readPanel(botId)); }; window.addEventListener('vellum-bot-panel-local', sync); return () => window.removeEventListener('vellum-bot-panel-local', sync); }, [botId]);
    return [local, patch => setLocal(patchPanel(botId, patch))];
  }

  /* ---------- the screen preview ---------- */
  // "This computer": a fresh picture of the user's own screen every two seconds while the tab shows it
  // (OpenMausBot's local preview). The backend makes it on request and keeps nothing.
  function ThisScreen({name}) {
    const [tick, setTick] = useState(0), [failed, setFailed] = useState(false);
    useEffect(() => { const timer = setInterval(() => { if (!document.hidden) setTick(t => t + 1); }, 2000); return () => clearInterval(timer); }, []);
    const base = window.VellumApi && window.VellumApi.client ? window.VellumApi.client.backendBase() : 'http://127.0.0.1:8000';
    if (failed) return <div className="oc-screen"><div className="oc-screen-empty"><Ic n="monitor" s={22}/><span className="oc-12">{name + ' works on this computer. Its screen can’t be shown right now.'}</span>
      <button type="button" className="oc-link" onClick={() => setFailed(false)}><T>Try again</T></button></div></div>;
    return <div className="oc-screen"><img className="oc-frame" alt={'This computer’s screen, where ' + name + ' works'} src={base + '/api/bot-screen/local?width=960&t=' + tick} onError={() => setFailed(true)}/></div>;
  }

  function ScreenPreview({name, mode, computer, live, onOpen, onBrowserTab}) {
    const status = computer?.status;
    const screen = status?.screen;
    const vm = mode === 'vm' || (mode == null && status?.state === 'on');
    if (vm && status?.state === 'on' && screen) {
      const src = screen.url + '#autoconnect=1&reconnect=1&resize=scale&view_only=' + (live ? 0 : 1) + '&password=' + encodeURIComponent(screen.password);
      return <div className={cx('oc-screen', live && 'live')}>
        <iframe key={src} className="oc-frame" src={src} title={name + "'s screen"}/>
        {!live && <button type="button" onClick={onOpen} className="oc-screen-open" aria-label={'Open ' + name + '’s live desktop'} title={window.VellumI18n.t("Open live desktop")}><span className="oc-open-chip"><Ic n="maximize" s={12}/><T>Open</T></span></button>}
      </div>;
    }
    // This computer, or Auto while the private desktop is off: the bot works on the user's own PC, so show it.
    if (mode === 'local' || (mode == null && !vm)) return <ThisScreen name={name}/>;
    let icon = 'monitor', text = 'Exploring this computer’s screen…', action = null, spin = false;
    if (mode === 'off') { icon = 'power'; text = name + ' has no computer access.'; }
    else if (mode === 'browser') { icon = 'globe'; text = name + ' works in its browser.'; action = <button type="button" className="oc-link" onClick={onBrowserTab}><T>Open the Browser tab</T></button>; }
    else if (mode === 'cloud') { icon = 'cloud'; text = 'Connect a Cloud first.'; }
    else if (vm) {
      if (!status) { spin = true; text = 'Checking ' + name + '’s private desktop…'; }
      else if (computer.busy) { spin = true; text = ({start:'Starting', stop:'Turning off', wipe:'Wiping', setup:'Setting up'}[computer.busy] || 'Updating') + ' ' + name + '’s private desktop…'; }
      else if (status.engine === 'missing') text = 'Private desktops run in Windows Subsystem for Linux. Turn on WSL, then come back here.';
      else if (status.engine === 'installing' || status.building || status.state === 'building') { spin = true; text = 'Setting up ' + name + '’s private desktop. The first one takes a few minutes.'; }
      else if (status.engine === 'setup_needed') { text = 'Set up private desktops on this PC. One time, about 5 minutes.'; action = <button type="button" className="oc-btn-primary sm" onClick={computer.setup}><T>Set up</T></button>; }
      else if (status.engine !== 'running') { text = 'The private desktop engine isn’t running.'; action = <button type="button" className="oc-btn-primary sm" onClick={computer.setup}><T>Start it</T></button>; }
      else { icon = 'power'; text = name + '’s private desktop is off. Its files and browser sign-ins are kept.'; action = <button type="button" className="oc-btn-primary sm" onClick={computer.start}><T>Turn on</T></button>; }
    }
    return <div className="oc-screen"><div className="oc-screen-empty">
      <Ic n={spin ? 'loader' : icon} s={spin ? 18 : 22} className={spin ? 'om-spin' : ''}/>
      <span className="oc-12">{text}</span>{action}
    </div></div>;
  }

  /* ---------- Browser tab ---------- */
  function BrowserTab({name, on, onToggle}) {
    const [url, setUrl] = useState('');
    const row = <div className="oc-switch-row"><Ic n="globe" s={15} className="om-dim"/><div className="om-min om-grow"><div className="oc-13 om-medium">{'Let ' + name + ' use a browser'}</div></div><Switch checked={on} label={'Let ' + name + ' use a browser'} onClick={onToggle}/></div>;
    if (!on) return <div className="oc-tabpanel pad5">{row}
      <div className="oc-off-card"><Ic n="globe" s={22} className="om-dim"/><div className="oc-14 om-medium"><T>The browser is off</T></div><p className="oc-12 om-dim oc-lh5">{'Turn on the built-in browser to watch ' + name + ' browse the web, and take over any time.'}</p></div>
    </div>;
    return <div className="oc-tabpanel col pad4">{row}
      <div className="oc-browser">
        <div className="oc-browser-bar">
          <button type="button" className="oc-bicon" aria-label={window.VellumI18n.t("Back")} disabled><Ic n="back" s={14}/></button>
          <button type="button" className="oc-bicon" aria-label={window.VellumI18n.t("Forward")} disabled><Ic n="fwd" s={14}/></button>
          <button type="button" className="oc-bicon" aria-label={window.VellumI18n.t("Reload")}><Ic n="reload" s={14}/></button>
          <input className="oc-url" value={url} onChange={e => setUrl(e.target.value)} placeholder={window.VellumI18n.t("Search or enter an address")} aria-label={window.VellumI18n.t("Address")}/>
          <button type="button" className="oc-bicon" aria-label={window.VellumI18n.t("Take control")} title={window.VellumI18n.t("Take control")}><Ic n="hand" s={14}/></button>
        </div>
        <div className="oc-browser-page"><Ic n="globe" s={22} className="om-dim"/><div className="oc-13 om-medium"><T>Nothing open yet</T></div><p className="oc-12 om-dim">{'When ' + name + ' browses, the page shows here. Ask it to open a site.'}</p></div>
      </div>
    </div>;
  }

  /* ---------- Data tab ---------- */
  function DataTab() {
    const [sql, setSql] = useState(''), [height, setHeight] = useState(150);
    const from = useRef(null);
    return <div className="oc-data">
      <div className="oc-data-result"><div className="oc-data-empty"><Ic n="database" s={22} className="om-dim"/><p className="oc-13 om-dim"><T>Ask your bot to load a file, or write SQL below.</T></p></div></div>
      <div role="separator" aria-orientation="horizontal" aria-label={window.VellumI18n.t("Resize SQL editor")} tabIndex={0} className="oc-data-resize"
        onPointerDown={e => { from.current = {y:e.clientY, h:height}; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => { if (from.current) setHeight(Math.max(90, Math.min(420, from.current.h - (e.clientY - from.current.y)))); }}
        onPointerUp={() => { from.current = null; }}><span/></div>
      <div className="oc-data-query" style={{height}}>
        <textarea className="oc-sql" value={sql} onChange={e => setSql(e.target.value)} spellCheck={false} placeholder={window.VellumI18n.t("SELECT * FROM …")} aria-label={window.VellumI18n.t("SQL")}/>
        <p className="oc-sql-error"/>
        <div className="oc-sources"><span className="oc-12 om-dim"><T>Tables</T></span><span className="oc-11 om-ink3"><T>None loaded yet</T></span></div>
      </div>
    </div>;
  }

  /* ---------- the panel ---------- */
  function Panel({bot, advanced = true, computer, bots, threadsFor, full, onFull, onSettings, onClose, onOpenSchedules, onRunLogs}) {
    const [view, setView] = useState(() => localStorage.getItem(VIEW_KEY(bot.id)) || 'computer');
    const [local, patchLocal] = usePanelLocal(bot.id, bot.works_on);
    const [editing, setEditing] = useState(null), [live, setLive] = useState(false);
    const [width, setWidth] = useState(() => { const stored = Number(localStorage.getItem(WIDTH_KEY)); return stored >= MIN_W ? stored : 400; });
    const routines = useRoutines(bot.id), panelRef = useRef(null), drag = useRef(null);
    useEffect(() => { setView(localStorage.getItem(VIEW_KEY(bot.id)) || 'computer'); }, [bot.id]);
    useEffect(() => { if (!full) setLive(false); }, [full]);
    const choose = next => { setView(next); try { localStorage.setItem(VIEW_KEY(bot.id), next); } catch { /* storage full */ } };
    const mode = local.worksOn === undefined ? null : local.worksOn;
    const browserOn = local.browser !== false;
    const name = bot.name;
    const status = computer?.status;
    const liveHere = live && status?.state === 'on';
    const nextRoutine = routines.filter(r => r.enabled).map(r => ({r, at:R.nextRunAt(r)})).filter(x => x.at != null).sort((a, b) => a.at - b.at)[0];
    const tabsKey = e => {
      const order = TABS.map(t => t[0]), at = order.indexOf(view);
      const next = e.key === 'ArrowRight' ? order[(at + 1) % order.length] : e.key === 'ArrowLeft' ? order[(at - 1 + order.length) % order.length] : e.key === 'Home' ? order[0] : e.key === 'End' ? order[order.length - 1] : null;
      if (!next) return; e.preventDefault(); choose(next); document.getElementById('oc-tab-' + next)?.focus();
    };
    const selectPlace = m => { patchLocal({worksOn:m}); if (m === 'vm' && status?.engine === 'running' && status.state !== 'on') computer.start(); };
    const options = WORKS_ON.map(([m, label, desc, icon, simple]) => ({m, label, desc, icon, simple, selected:mode === m, disabled:m === 'cloud'}));
    const selected = options.find(o => o.selected) || options[0];
    const resizeStart = e => { drag.current = {x:e.clientX, w:width}; e.currentTarget.setPointerCapture(e.pointerId); };
    // OpenMausBot: 360 to 960 wide, never squeezing the chat below 360.
    const resizeMove = e => { if (!drag.current) return; const chat = panelRef.current?.previousElementSibling, max = Math.min(960, Math.max(MIN_W, (panelRef.current?.offsetWidth || width) + (chat?.offsetWidth || 0) - 360));setWidth(Math.max(MIN_W, Math.min(max, drag.current.w + (drag.current.x - e.clientX)))); };
    const resizeEnd = () => { if (!drag.current) return; drag.current = null; try { localStorage.setItem(WIDTH_KEY, String(width)); } catch { /* storage full */ } };

    let body;
    if (view === 'routines') body = <div className="oc-tabpanel pad4" role="tabpanel" id="oc-panel-routines" aria-labelledby="oc-tab-routines">
      <div className="om-flexcol gap4">
        <div className="oc-card">
          <div className="om-flex gap2 om-center"><Ic n="calendarClock" s={16} className="om-accent"/><h2 className="oc-15 om-medium om-grow om-min"><T>Routines</T></h2><span className="oc-12 om-dim">{routines.length}</span></div>
          <div className="om-flex wrap gap2 mt3">
            <button type="button" onClick={() => setEditing('new')} className="oc-create"><Ic n="plus" s={14}/><T>Create schedule</T></button>
            <button type="button" onClick={() => onRunLogs?.()} className="oc-runlogs"><Ic n="file" s={13}/><T>Run logs</T></button>
          </div>
        </div>
        <RoutineList routines={routines} bots={[bot]} onOpen={r => setEditing(r)} onLogs={r => onRunLogs?.(r)} onToggle={r => store.patch(r.id, {enabled:!r.enabled})}/>
        <button type="button" onClick={onOpenSchedules} className="oc-open-schedules"><T>Open schedules</T> <Ic n="right" s={14}/></button>
      </div>
    </div>;
    else if (view === 'browser') body = <BrowserTab name={name} on={browserOn} onToggle={() => patchLocal({browser:!browserOn})}/>;
    else if (view === 'data') body = <div className="oc-tabpanel col nopad" role="tabpanel"><DataTab/></div>;
    else body = <div className="oc-tabpanel pad5" role="tabpanel" id="oc-panel-computer" aria-labelledby="oc-tab-computer">
      <div className="oc-screen-head">
        <span>{name + '’s screen'}</span>
        {liveHere ? <span className="oc-incontrol"><span className="oc-live-dot"/><T>You're in control</T></span>
          : mode === 'local' || (mode == null && status?.state !== 'on') ? <span className="oc-11"><T>this computer</T></span>
          : mode === 'vm' || status?.state === 'on' ? <span className="oc-11"><T>Private desktop</T></span> : null}
      </div>
      <ScreenPreview name={name} mode={mode} computer={computer} live={liveHere} onOpen={() => { setLive(true); onFull?.(true); }} onBrowserTab={() => choose('browser')}/>
      {liveHere && <div className="oc-live-bar"><button type="button" className="oc-btn-quiet" onClick={() => { setLive(false); onFull?.(false); }}><T>Hand back</T></button>{status?.state === 'on' && <button type="button" className="oc-btn-quiet" onClick={computer.stop}><Ic n="moon" s={14}/><T>Sleep</T></button>}</div>}
      {advanced ? <>
        <div className="oc-card mt4">
          <div className="oc-15 om-medium"><T>Works on</T></div>
          <p className="oc-12 om-dim mt1 oc-lh5"><T>Choose where this bot works.</T></p>
          <div role="group" aria-label={window.VellumI18n.t("Where this bot works")} className="oc-works-grid">
            {options.map(o => <button key={o.m ?? 'auto'} type="button" disabled={o.disabled} title={o.disabled ? 'Cloud desktops need a Cloud, which Vellum doesn’t have yet.' : undefined} aria-pressed={o.selected} onClick={() => selectPlace(o.m)} className={cx('oc-works', o.selected && 'on')}>
              <span className="oc-works-label">{o.selected ? <Ic n="check" s={14} className="om-accent"/> : <Ic n={o.icon} s={14} className="om-dim"/>}<span>{o.label}</span></span>
              <span className="oc-works-desc">{o.disabled ? 'Connect a Cloud first' : o.desc}</span>
            </button>)}
          </div>
          <div className="oc-place-line" aria-live="polite">{placeLine(selected.m, name, status)}</div>
        </div>
        <button type="button" onClick={() => choose('routines')} className="oc-routines-card">
          <Ic n="calendarClock" s={17} className="om-accent mt05"/>
          <span className="om-min om-grow"><span className="oc-14 om-medium om-block"><T>Routines</T> <span className="oc-11 om-dim ml1">{routines.length}</span></span>
            <span className="oc-12 om-dim om-block om-trunc mt1">{nextRoutine ? nextRoutine.r.name + ' · next ' + relDay(nextRoutine.at) : 'Open schedules'}</span></span>
          <Ic n="right" s={14} className="om-dim"/>
        </button>
      </> : <div className="oc-card mt4">
        <div className="oc-15 om-medium">{'Where ' + name + ' works'}</div>
        <div role="group" aria-label={window.VellumI18n.t("Where this bot works")} className="oc-works-grid three">
          {options.map(o => <button key={o.m ?? 'auto'} type="button" disabled={o.disabled} aria-pressed={o.selected} onClick={() => selectPlace(o.m)} className={cx('oc-works simple', o.selected && 'on')}>
            <Ic n={o.icon} s={16} className={o.selected ? 'om-accent' : 'om-dim'}/><span className="oc-works-simple-label">{o.simple}</span>
          </button>)}
        </div>
        <div className="oc-12 om-dim mt3 oc-lh5">{placeLine(selected.m, name, status)}</div>
      </div>}
    </div>;

    return <aside ref={panelRef} className={cx('oc-panel om-root om-panel-in', full && 'full')} style={full ? undefined : {width}} aria-label={name + '’s computer'}>
      {!full && <div role="separator" aria-orientation="vertical" aria-label={window.VellumI18n.t("Resize the Screen panel")} tabIndex={0} className="oc-resize" onPointerDown={resizeStart} onPointerMove={resizeMove} onPointerUp={resizeEnd} onPointerCancel={resizeEnd}
        onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setWidth(w => Math.max(MIN_W, w + (e.key === 'ArrowLeft' ? 24 : -24))); } }}/>}
      <div className="oc-top">
        <div className="oc-top-row">
          {advanced && <button type="button" onClick={onSettings} className="oc-top-btn left" title={window.VellumI18n.t("Bot settings")} aria-label={window.VellumI18n.t("Bot settings")}><Ic n="settings" s={18}/></button>}
          <div role="tablist" aria-label={name + '’s computer'} className="oc-tabs" onKeyDown={tabsKey} onWheel={e => { const row = e.currentTarget; if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && row.scrollWidth > row.clientWidth) row.scrollLeft += e.deltaY; }}>
            {TABS.map(([id, icon, label]) => <button key={id} id={'oc-tab-' + id} type="button" role="tab" aria-selected={view === id} tabIndex={view === id ? 0 : -1} title={label} onClick={() => choose(id)} className={cx('oc-tab', view === id && 'on')}>
              <Ic n={icon} s={13}/> {label}
              {id === 'computer' && status?.state === 'on' && <span className="oc-tab-live" role="img" aria-label={window.VellumI18n.t("Live")}/>}
            </button>)}
          </div>
          <button type="button" onClick={onClose} className="oc-top-btn right" aria-label={window.VellumI18n.t("Close the Screen panel")} title={window.VellumI18n.t("Close the Screen panel")}><Ic n="x" s={18}/></button>
        </div>
      </div>
      {body}
      {editing && <RoutineEditor routine={editing === 'new' ? undefined : editing} bots={[bot]} lockedBotId={bot.id} advanced={advanced} threadsFor={threadsFor} onClose={() => setEditing(null)}/>}
    </aside>;
  }

  UI.BotComputer = {Panel};
})();
