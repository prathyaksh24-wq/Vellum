/* Bots' connected apps, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
   its Apps window (PluginsPanel.tsx, AppTile.tsx, AppsSection.tsx) and a bot's apps list (bot-panel/pages.tsx AppsPage,
   lib/bot-app-access.ts). The apps are the person's own Composio connections (api/bot-apps.js, agent/bots/apps.py),
   kept apart from Vellum's Plugins: connecting one here never touches Vellum's sign-ins, and the reverse.
   No object-rest destructuring here: in-page Babel declares its helper globally and files using it collide. */
(function () {
  const {useState, useEffect, useMemo, useRef} = React;
  const UI = window.VellumUI = window.VellumUI || {};
  const P = {
    x:'M18 6 6 18M6 6l12 12', search:'m21 21-4.34-4.34M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
    refresh:'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5',
    right:'m9 18 6-6-6-6', plus:'M5 12h14M12 5v14', check:'M20 6 9 17l-5-5', more:'M5 12h.01M12 12h.01M19 12h.01',
    external:'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
    key:'m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4M21 2l-9.6 9.6M7.5 10.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z',
    alert:'m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
  };
  const Ic = props => <svg className={'om-ic' + (props.className ? ' ' + props.className : '')} width={props.s || 16} height={props.s || 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[props.n]}/></svg>;
  const cx = (...parts) => parts.filter(Boolean).join(' ');
  const A = () => window.VellumBotApps;

  function useApps() {
    const [state, setState] = useState(() => A() ? A().read() : {loaded:false, apps:[]});
    useEffect(() => { if (!A()) return; const off = A().subscribe(setState); A().load().catch(() => {}); return off; }, []);
    return state;
  }

  // Logos ship with Vellum (assets/plugins); other apps show their initial, so the window makes no logo requests.
  function AppLogo({app, size}) {
    const [broken, setBroken] = useState(false);
    const s = size || 28;
    if (app.logo && !broken) return <img className="ba-logo" src={'assets/plugins/' + app.logo} width={s} height={s} alt="" onError={() => setBroken(true)}/>;
    return <span className="ba-logo ba-initial" style={{width:s, height:s, fontSize:Math.round(s * .46)}} aria-hidden="true">{(app.label || app.slug || '?')[0].toUpperCase()}</span>;
  }

  /* ---------- the key (OpenMausBot keeps its Composio key in Settings; bots keep theirs here) ---------- */
  function KeySetup({onSaved}) {
    const [key, setKey] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const save = e => {
      e.preventDefault();
      setBusy(true); setError('');
      A().saveKey(key.trim()).then(() => { setKey(''); onSaved && onSaved(); }, err => setError(A().message(err))).finally(() => setBusy(false));
    };
    return <form className="ba-setup" onSubmit={save}>
      <div className="ba-setup-title"><Ic n="key" s={15}/><T>Set up connected apps for bots</T></div>
      <p><T>Bots connect apps through your own Composio account, apart from Vellum’s Plugins, so nothing Vellum has connected carries over. Paste your Composio key (it starts with ck_) from composio.dev, under For You, AI clients.</T></p>
      <div className="ba-setup-row">
        <input className="og-input" type="password" autoComplete="off" spellCheck={false} value={key} onChange={e => setKey(e.target.value)} placeholder={window.VellumI18n.t("ck_…")} aria-label={window.VellumI18n.t("Composio key")}/>
        <button type="submit" className="om-btn-primary" disabled={busy || !key.trim()}>{busy ? 'Checking…' : 'Save'}</button>
      </div>
      {error && <p role="alert" className="og-error">{error}</p>}
      <p className="ba-fine"><T>Kept in this computer’s credential store, never in a file.</T></p>
    </form>;
  }

  /* ---------- one app (AppTile.tsx) ---------- */
  function AppTile({app, waiting, onConnect, onOpenAgain, onDisconnect, usedBy, keySaved}) {
    const [menu, setMenu] = useState(false);
    const accounts = (app.accounts || []).filter(a => a.status === 'ACTIVE');
    return <div className={cx('ba-tile', app.connected && 'on')} data-app={app.slug}>
      <AppLogo app={app} size={32}/>
      <div className="ba-tile-text">
        <div className="ba-tile-name">{app.label}</div>
        <div className="ba-tile-blurb">{app.connected
          ? (accounts.length > 1 ? accounts.length + ' accounts' : accounts[0] && accounts[0].alias ? accounts[0].alias : 'Connected')
            + ' · ' + (usedBy.length ? 'Used by ' + usedBy.join(', ') : 'No bots yet')
          : waiting ? 'Waiting for sign-in…' : app.blurb || 'Connect this app for your bots'}</div>
      </div>
      {app.connected
        ? <div className="ba-tile-act">
            <span className="ba-connected"><Ic n="check" s={14}/><T>Connected</T></span>
            <button type="button" className="ba-more" aria-label={'More for ' + app.label} aria-expanded={menu} onClick={() => setMenu(!menu)}><Ic n="more" s={16}/></button>
            {menu && <div className="ba-menu om-pop-in" onMouseLeave={() => setMenu(false)}>
              <button type="button" onClick={() => { setMenu(false); onConnect(app); }}><T>Add account</T></button>
              <button type="button" className="danger" onClick={() => { setMenu(false); onDisconnect(app); }}><T>Disconnect</T></button>
            </div>}
          </div>
        : waiting
          ? <button type="button" className="ba-btn" onClick={() => onOpenAgain(app)}><Ic n="external" s={14}/><T>Open again</T></button>
          : <button type="button" className="ba-btn" disabled={!keySaved} title={keySaved ? undefined : 'Add your Composio key first'} onClick={() => onConnect(app)}><T>Connect</T></button>}
    </div>;
  }

  /* ---------- the Apps window (PluginsPanel.tsx) ---------- */
  function AppsWindow({onClose, initialView}) {
    const apps = useApps();
    const [view, setView] = useState(initialView === 'mcp' ? 'mcp' : 'apps');
    const Mcp = window.VellumUI.BotsMcp;
    const [filter, setFilter] = useState('all'), [category, setCategory] = useState(null), [search, setSearch] = useState('');
    const [waiting, setWaiting] = useState({}), [note, setNote] = useState(''), [confirm, setConfirm] = useState(null);
    const live = useRef(true), dialog = useRef(null);
    useEffect(() => { live.current = true; dialog.current && dialog.current.focus(); return () => { live.current = false; }; }, []);
    useEffect(() => { const key = e => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);
    // Which of your bots use each app: their own settings (api/bot-settings.js), loaded once.
    const [bots, setBots] = useState([]);
    useEffect(() => {
      const api = window.VellumApi && window.VellumApi.bots;
      if (!api || !window.VellumBotSettings) return;
      api.list().then(res => Promise.all((res.bots || []).map(b => window.VellumBotSettings.load(b.id, b.works_on).catch(() => null))).then(() => { if (live.current) setBots(res.bots || []); })).catch(() => {});
    }, []);
    const usedBy = slug => bots.filter(b => {
      const s = window.VellumBotSettings ? window.VellumBotSettings.read(b.id) : {};
      return A().enabled(s, A().connected().map(a => a.slug)).indexOf(slug) >= 0;
    }).map(b => b.name);

    const connect = app => {
      setNote('');
      A().connect(app.slug).then(res => {
        if (!res.opened) window.open(res.url, '_blank', 'noopener,noreferrer');
        setWaiting(w => Object.assign({}, w, {[app.slug]:res.url}));
        A().watch(app.slug, () => live.current).then(done => {
          if (!live.current) return;
          setWaiting(w => { const n = Object.assign({}, w); delete n[app.slug]; return n; });
          if (done) setNote(app.label + ' is connected. Switch it on for a bot in its settings.');
        });
      }, err => setNote(A().message(err)));
    };
    const openAgain = app => window.open(waiting[app.slug], '_blank', 'noopener,noreferrer');
    const disconnect = app => {
      setConfirm(null);
      A().disconnect(app.slug).then(() => setNote(app.label + ' is disconnected.'), err => setNote(A().message(err)));
    };

    const q = search.trim().toLowerCase();
    const matches = app => !q || (app.label + ' ' + app.slug + ' ' + (app.blurb || '')).toLowerCase().indexOf(q) >= 0;
    const list = (apps.apps || []).filter(matches);
    const connected = list.filter(a => a.connected);
    const categories = useMemo(() => {
      const count = {};
      (apps.apps || []).forEach(a => { count[a.category] = (count[a.category] || 0) + 1; });
      return Object.keys(count).filter(c => c !== 'Other').sort((x, y) => count[y] - count[x]);
    }, [apps.apps]);
    const shown = filter === 'connected' ? connected : list.filter(a => !category || a.category === category);
    const slugGuess = q.replace(/[^a-z0-9_]/g, '');
    const canTry = apps.keySaved && slugGuess.length > 1 && !(apps.apps || []).some(a => a.slug === slugGuess);
    const tile = app => <AppTile key={app.slug} app={app} waiting={waiting[app.slug]} usedBy={app.connected ? usedBy(app.slug) : []} keySaved={apps.keySaved}
      onConnect={connect} onOpenAgain={openAgain} onDisconnect={a => setConfirm(a)}/>;
    const allConnected = A() ? A().connected() : [];

    return <div className="og-scrim dark ba-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="ba-title" tabIndex={-1} className="ba-window om-root om-pop-in">
        <header className="ba-head">
          <div className="ba-head-row">
            <h2 id="ba-title">{view === 'mcp' ? 'Your MCP servers' : 'Apps'}</h2>
            <div className="ba-head-tools">
              <div className="bx-seg" role="tablist" aria-label={window.VellumI18n.t("Apps or MCP servers")}>
                {[['apps', 'Apps'], ['mcp', 'MCP servers']].map(([v, l]) => <button key={v} type="button" role="tab" aria-selected={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>{l}</button>)}
              </div>
              {view === 'apps' && <React.Fragment>
              <button type="button" className={cx('ba-pill-btn', filter === 'connected' && 'on')} aria-pressed={filter === 'connected'} onClick={() => setFilter(filter === 'connected' ? 'all' : 'connected')}>
                {allConnected.length > 0 && <span className="ba-stack" aria-hidden="true">{allConnected.slice(0, 4).map(a => <span key={a.slug}><AppLogo app={a} size={20}/></span>)}</span>}
                <span>{allConnected.length ? allConnected.length + ' connected' : 'Connected'}</span><Ic n="right" s={14}/>
              </button>
              <button type="button" className="ba-round" title={window.VellumI18n.t("Refresh connection status")} aria-label={window.VellumI18n.t("Refresh connection status")} disabled={apps.loading} onClick={() => A().load(true).catch(() => {})}><Ic n="refresh" s={16} className={apps.loading ? 'ba-spin' : ''}/></button>
              </React.Fragment>}
              {view === 'mcp' && <button type="button" className="ba-round" title={window.VellumI18n.t("Refresh MCP servers")} aria-label={window.VellumI18n.t("Refresh MCP servers")} onClick={() => window.VellumBotMcp.load(true).catch(() => {})}><Ic n="refresh" s={16}/></button>}
              <button type="button" className="ba-round" aria-label={window.VellumI18n.t("Close apps")} onClick={onClose}><Ic n="x" s={18}/></button>
            </div>
          </div>
          {view === 'mcp' && <p className="ba-sub"><T>Add an MCP server once (a command that runs on this computer, or a server at a URL) and every bot can use its tools, unless you switch it off in that bot's settings.</T></p>}
          {view === 'apps' && <React.Fragment><p className="ba-sub"><T>Connect an app once. Then choose which bots may use it.</T></p>
          <label className="ba-search"><Ic n="search" s={15}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={window.VellumI18n.t("Search apps")} aria-label={window.VellumI18n.t("Search apps")}/></label>
          <div className="ba-pills" role="group" aria-label={window.VellumI18n.t("Categories")}>
            <button type="button" className={cx('ba-pill', filter === 'all' && !category && 'on')} aria-pressed={filter === 'all' && !category} onClick={() => { setFilter('all'); setCategory(null); }}><T>All</T></button>
            {categories.map(c => <button key={c} type="button" className={cx('ba-pill', filter === 'all' && category === c && 'on')} aria-pressed={filter === 'all' && category === c} onClick={() => { setFilter('all'); setCategory(category === c ? null : c); }}>{c}</button>)}
          </div></React.Fragment>}
        </header>
        {view === 'mcp' ? <div className="ba-body">{Mcp ? <Mcp.McpPanel/> : null}</div> : <div className="ba-body">
          {apps.loaded && !apps.keySaved && <KeySetup/>}
          {apps.error && <div role="alert" className="ba-warn"><Ic n="alert" s={14}/><span>{apps.error}</span></div>}
          {note && <div role="status" className="ba-note">{note}</div>}
          {!apps.loaded && <p className="ba-empty"><T>Checking connected apps…</T></p>}
          {apps.loaded && filter === 'all' && !category && connected.length > 0 && <section className="ba-section"><h3><T>Connected</T></h3><div className="ba-grid">{connected.map(tile)}</div></section>}
          {apps.loaded && <section className="ba-section"><h3>{filter === 'connected' ? 'Connected' : category || 'All apps'}</h3>
            {shown.length ? <div className="ba-grid">{shown.filter(a => filter === 'connected' || category || !a.connected).map(tile)}</div>
              : <p className="ba-empty">{filter === 'connected' ? 'No connected apps yet. Connect one from All.' : 'No apps match that search.'}</p>}
            {canTry && filter === 'all' && <div className="ba-grid mt3">{tile({slug:slugGuess, label:search.trim(), blurb:'Connect it through Composio by its name', category:'Other', logo:null, connected:false, accounts:[]})}</div>}
          </section>}
          {apps.keySaved && <p className="ba-fine ba-foot"><T>Connections live in your Composio account.</T> <button type="button" className="og-link" onClick={() => A().forgetKey().catch(() => {})}><T>Remove the key from this computer</T></button></p>}
        </div>}
        {confirm && <div className="og-scrim" onMouseDown={e => e.target === e.currentTarget && setConfirm(null)}>
          <div role="alertdialog" aria-modal="true" aria-label={'Disconnect ' + confirm.label} className="og-room-dialog om-pop-in">
            <h2 className="og-17 om-semibold">{'Disconnect ' + confirm.label + '?'}</h2>
            <p className="ba-sub mt2"><T>Your bots stop using it. You can connect it again any time.</T></p>
            <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={() => setConfirm(null)}><T>Cancel</T></button>
              <button type="button" className="om-btn-primary ba-danger" onClick={() => disconnect(confirm)}><T>Disconnect</T></button></div>
          </div>
        </div>}
      </div>
    </div>;
  }

  /* ---------- one bot's apps (bot-panel/pages.tsx AppsPage): a switch per connected app ---------- */
  function BotAppsList({bot, settings, onPatch, compact}) {
    const apps = useApps();
    const connected = (apps.apps || []).filter(a => a.connected);
    const slugs = connected.map(a => a.slug);
    const on = A() ? A().enabled(settings || {}, slugs) : [];
    const note = !apps.loaded ? 'Checking…' : !apps.keySaved ? 'Connected apps aren’t set up yet.' : apps.error ? 'Couldn’t check your apps just now.' : !connected.length ? 'No apps connected yet.' : null;
    return <div className={cx('ba-botlist', compact && 'compact')}>
      {note && <div className="ba-botrow"><span className="ba-hint">{note}</span></div>}
      {connected.map(app => <div key={app.slug} className="ba-botrow" data-bot-app={app.slug}>
        <AppLogo app={app} size={28}/><span className="ba-botname">{app.label}</span>
        <button type="button" role="switch" aria-checked={on.indexOf(app.slug) >= 0} aria-label={bot.name + ' can use ' + app.label}
          className={cx('om-switch', on.indexOf(app.slug) >= 0 && 'on')} onClick={() => onPatch(A().switchPatch(settings || {}, slugs, app.slug, on.indexOf(app.slug) < 0))}><span/></button>
      </div>)}
      <button type="button" className="ba-botrow ba-link" onClick={() => A().open()}><Ic n="plus" s={16}/>{connected.length ? 'Connect another app' : 'Connect an app'}</button>
    </div>;
  }

  // The window mounts itself, so any bots screen opens it with VellumBotApps.open().
  let host = null, root = null;
  const close = () => { if (root) root.render(null); };
  window.addEventListener('vellum-bots-open-apps', e => {
    if (!host) { host = document.createElement('div'); host.className = 'ba-host'; document.body.appendChild(host); root = ReactDOM.createRoot(host); }
    const view = e.detail && e.detail.view;
    root.render(null);
    root.render(<AppsWindow key={view || 'apps'} initialView={view} onClose={close}/>);
  });

  UI.BotsApps = {useApps, AppLogo, AppsWindow, BotAppsList};
})();
