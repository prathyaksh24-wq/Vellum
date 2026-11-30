/* Settings window after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
   pages grouped by who owns them (This computer, Your account, This app), an Advanced mode switch that hides
   the pages most people never need, a "This computer" overview and a "You and your bots" page. One Settings
   window serves Vellum and Bots mode; a single bot's own settings stay in its bot panel.
   Every existing page keeps its key, content and saving code; only the grouping, labels and look change.
   Exposes window.VellumUI.SettingsShell = {Nav, Overview, BotsPage, pageLabel, TINT_KEY, HELPER_KEY}. */
(function () {
  const {useState, useEffect} = React;
  const Bots = () => window.VellumUI.Bots;
  const TINT_KEY = 'vellum-sidebar-tint', HELPER_KEY = 'vellum-bots-show-helper', BANNER_KEY = 'vellum-settings-grouped-seen';
  const TINTS = ['#3d7be0', '#14a38f', '#d6a12c', '#d9454d', '#9a6ad6'];

  // [key, label, advanced]. Keys are the old tab names, so every link into Settings still lands.
  const GROUPS = [
    {owner:'This computer', page:'Overview', icon:'monitor', items:[['Configuration', 'AI'], ['Bots', 'You and your bots', true], ['Browser', 'Desktops & browser', true], ['Computer use', 'Computer use', true],
      ['Plugins', 'Apps'], ['Automations', 'Automations'], ['Personalization', 'Personalization'], ['Archive', 'Data', true]]},
    {owner:'Your account', page:'Account', icon:'user', items:[]},
    {owner:'This app', page:'General', icon:'sparkle', items:[['Appearance', 'Appearance'], ['Responses', 'Responses', true], ['Voice', 'Voice'], ['Shortcuts', 'Shortcuts'], ['Petdex', 'Petdex', true]]},
  ];
  const LABELS = {Overview:'This computer', Account:'Your account', General:'This app', ...Object.fromEntries(GROUPS.flatMap(g => g.items.map(([k, l]) => [k, l])))};
  const pageLabel = key => LABELS[key] || key;
  const advancedOnly = key => GROUPS.some(g => g.items.some(([k, , adv]) => k === key && adv));

  function useTint() {
    const [tint, setTint] = Bots().useStored(TINT_KEY, '');
    useEffect(() => { const root = document.documentElement; if (tint) root.style.setProperty('--sidebar-tint', tint); else root.style.removeProperty('--sidebar-tint'); root.dataset.sidebarTint = tint ? 'on' : 'off'; }, [tint]);
    return [tint, setTint];
  }

  // The left column: search, three owner groups with their pages, and Advanced mode at the bottom.
  function Nav({tab, onTab, sections, query, onQuery, onClose, profileName, pluginKeys = []}) {
    const botsCount = Bots().useBotRoster().bots.length;
    const [advanced, setAdvanced] = Bots().useStored(Bots().ADV_KEY, true);
    useTint();
    const Ic = Bots().Icon, q = query.trim().toLowerCase();
    const iconFor = key => (sections.find(s => s.k === key) || {}).ic;
    const groups = GROUPS.map((g, i) => ({...g, items:[...g.items, ...(i === 0 ? pluginKeys.map(k => [k, k]) : [])]}));
    const matches = ([key, label]) => !q || label.toLowerCase().includes(q) || key.toLowerCase().includes(q);
    const subFor = g => g.owner === 'This computer' ? (botsCount === 1 ? '1 bot' : botsCount + ' bots') : g.owner === 'Your account' ? (profileName || 'Not signed in') : 'Updates with the app';
    let shown = 0;
    const nav = groups.map(g => {
      const items = g.items.filter(it => (advanced || !it[2] || q) && matches(it));
      const head = !q || g.owner.toLowerCase().includes(q) || pageLabel(g.page).toLowerCase().includes(q);
      shown += items.length + (head ? 1 : 0);
      return <div className="ss-group" key={g.owner}>
        {head && <button type="button" className={'ss-owner' + (tab === g.page ? ' on' : '')} aria-current={tab === g.page ? 'page' : undefined} onClick={() => onTab(g.page)}>
          <span className="ss-owner-ic"><Ic n={g.icon} s={15}/></span><span><b>{g.owner}</b><small>{subFor(g)}</small></span></button>}
        {items.map(([key, label, adv]) => <button type="button" key={key} className={'set-item ss-item' + (tab === key ? ' on' : '')} aria-current={tab === key ? 'page' : undefined} onClick={() => onTab(key)}>
          <span className="sb-ic">{iconFor(key)}</span>{label}{adv && !advanced && <span className="ss-adv">Advanced</span>}</button>)}
      </div>;
    });
    return <>
      <button type="button" className="settings-back ss-close" aria-label="Close settings" title="Close  Esc" onClick={onClose}><Ic n="x" s={16}/></button>
      <label className="settings-search ss-search"><Ic n="search" s={15}/><input type="search" aria-label="Search settings" placeholder="Search settings" value={query} onChange={e => onQuery(e.target.value)}/><kbd>/</kbd></label>
      <nav aria-label="Settings sections">{nav}{q && !shown && <p className="settings-search-empty" role="status">Nothing matches “{query}”</p>}</nav>
      <div className="ss-adv-row" title="More tools in the sidebar and every setting here."><span>Advanced mode</span>
        <button type="button" role="switch" aria-checked={advanced} className={'bm-sw' + (advanced ? ' on' : '')} onClick={() => { setAdvanced(!advanced); if (!advanced) return; if (advancedOnly(tab)) onTab('Overview'); }}/></div>
    </>;
  }

  const Row = ({title, sub, children, onClick}) => onClick
    ? <button type="button" className="ss-row click" onClick={onClick}><span className="ss-row-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</button>
    : <div className="ss-row"><span className="ss-row-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</div>;
  const Chevron = ({text}) => { const Ic = Bots().Icon; return <span className="ss-v">{text}<Ic n="right" s={14}/></span>; };

  // This computer: what is set up at a glance, and how the sidebar looks.
  function Overview({onTab, providerKeys = {}, localModels = 0, apps = []}) {
    const [seen, setSeen] = Bots().useStored(BANNER_KEY, false);
    const [tint, setTint] = useTint();
    const [helper, setHelper] = Bots().useStored(HELPER_KEY, true);
    const roster = Bots().useBotRoster();
    const Ic = Bots().Icon;
    const ready = Object.values(providerKeys || {}).filter(Boolean).length + (localModels ? 1 : 0);
    // Connected apps are connectors that are signed in and working, not every installed plugin.
    const [connected, setConnected] = useState(null);
    useEffect(() => {
      const client = window.VellumApi?.client; if (!client) return;
      client.request('/api/plugins').then(data => { const list = data?.plugins || (Array.isArray(data) ? data : []);
        setConnected(list.filter(p => p && p.type === 'connector' && ['ready', 'configured'].includes(p.status)).length); }).catch(() => setConnected(null));
    }, []);
    return <div className="ss-page">
      <div className="ss-h"><h1>This computer</h1><p>Vellum · Updates with the app</p></div>
      {!seen && <div className="ss-banner">Settings are now grouped: This computer, your account and this app.<button type="button" className="bm-ib small" aria-label="Dismiss" onClick={() => setSeen(true)}><Ic n="x" s={14}/></button></div>}
      <h2 className="ss-sec">At a glance</h2>
      <div className="ss-group-card">
        <Row title="AI" onClick={() => onTab('Configuration')}><Chevron text={ready ? ready + ' ready' : 'Add a key to start'}/></Row>
        <Row title="Apps" onClick={() => onTab('Plugins')}><Chevron text={connected == null ? '' : connected ? connected + ' connected' : 'None yet'}/></Row>
        <Row title="Bots" onClick={() => onTab('Bots')}><Chevron text={roster.bots.length ? roster.bots.length + (roster.bots.length === 1 ? ' bot' : ' bots') : 'None yet'}/></Row>
      </div>
      <h2 className="ss-sec">In the sidebar</h2>
      <div className="ss-group-card">
        <Row title="Sidebar color" sub="Tints the top of the sidebar.">
          <span className="ss-swatches"><button type="button" className={'ss-none' + (!tint ? ' on' : '')} aria-label="No color" aria-pressed={!tint} onClick={() => setTint('')}/>
            {TINTS.map(c => <button key={c} type="button" style={{background:c}} className={tint === c ? 'on' : ''} aria-label={'Color ' + c} aria-pressed={tint === c} onClick={() => setTint(c)}/>)}
            <label className="ss-pick" title="Any color"><Ic n="pencil" s={13}/><input type="color" value={tint || '#14a38f'} onChange={e => setTint(e.target.value)}/></label></span>
        </Row>
        <Row title="Show Vellum in the Bots sidebar" sub="Your helper. Hidden, it keeps working and search still finds it.">
          <button type="button" role="switch" aria-checked={helper} className={'bm-sw' + (helper ? ' on' : '')} onClick={() => setHelper(!helper)}/></Row>
      </div>
    </div>;
  }

  // You and your bots: the Chief of Staff and every bot's paused state. A bot's own settings stay in its panel.
  function BotsPage() {
    const roster = Bots().useBotRoster();
    const [error, setError] = useState('');
    const Face = window.VellumUI.BotFace;
    const run = promise => promise.then(() => setError('')).catch(err => setError(String(err?.detail?.message || err?.message || err)));
    return <div className="ss-page">
      <div className="ss-h"><h1>You and your bots</h1><p>For all your bots. Each bot's own settings open from its name in its chat.</p></div>
      <h2 className="ss-sec">Chief of Staff</h2>
      <p className="ss-note">Your main point of contact. It checks in on its own and coordinates work with your other bots.</p>
      <div className="ss-group-card">
        {roster.bots.map(bot => <button type="button" key={bot.id} className="ss-row click" aria-pressed={bot.id === roster.chief} onClick={() => run(roster.setChief(bot.id === roster.chief ? null : bot.id))}>
          <span className={'bm-radio' + (bot.id === roster.chief ? ' on' : '')}/><Face bot={bot.id} face={bot.face} size={30}/>
          <span className="ss-row-t"><b>{bot.name}{bot.id === roster.chief && <span className="ss-badge">Chief of Staff</span>}</b><small>{bot.job || 'No job yet'}</small></span></button>)}
        {roster.loaded && !roster.bots.length && <Row title="No bots yet" sub="Make one with + in Bots mode."/>}
      </div>
      <h2 className="ss-sec">Your bots</h2>
      <div className="ss-group-card">
        {roster.bots.map(bot => <Row key={bot.id} title={bot.name} sub={bot.paused ? 'Paused' : 'Ready'}>
          <button type="button" className="bm-btn ghost small" onClick={() => run(roster.update(bot.id, {paused:!bot.paused}))}>{bot.paused ? 'Resume' : 'Pause'}</button></Row>)}
        {roster.bots.length > 1 && <Row title="Every bot"><span className="ss-actions"><button type="button" className="bm-btn ghost small" onClick={() => run(roster.pauseAll(true))}>Pause all</button><button type="button" className="bm-btn ghost small" onClick={() => run(roster.pauseAll(false))}>Resume all</button></span></Row>}
      </div>
      <h2 className="ss-sec">New bots</h2>
      <div className="ss-group-card"><Row title="A new bot names itself and speaks first" sub="It gets its own face, says hello and offers starting points that fit you. Rename it any time."/></div>
      {error && <p className="bm-error" role="alert">{error}</p>}
    </div>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.SettingsShell = {Nav, Overview, BotsPage, pageLabel, advancedOnly, TINT_KEY, HELPER_KEY, GROUPS};
})();
