/* Bots mode Settings, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors).
   Its own window, separate from Vellum mode's full-screen Settings, and holds bot settings only.
   Pages, order, wording and Advanced mode follow OpenMausBot's settings index (read from its shipped UI):
     This computer: Overview, Devices, AI, You and your bots*, Desktops & browser*, Vault, Spending,
                    Import & export, Data*, Features
     Your account:  Account, Plan & billing
     This app:      This app, General*, Appearance
   * only with Advanced mode on. Advanced mode also shows: Address (overview), HTTPS address (devices),
   Backup model, Routing and extraction, Images (AI), Teammates on other servers, Limits, Early features
   (bots), Repeat computer tasks without AI (desktops) and Layout (appearance). With it off, This app
   carries Language and notifications in General's place.
   UI first: pages backed by Vellum today (bots, Claude Code/Codex, bot desktops, sidebar, light/dark) are live;
   the rest keep their choices on this device until their backend exists, and actions that need one say so.
   Exposes window.VellumUI.SettingsShell = {BotsSettings, TINT_KEY, HELPER_KEY, PAGES}. */
(function () {
  const {useState, useEffect, useRef} = React;
  const Bots = () => window.VellumUI.Bots;
  const TINT_KEY = 'vellum-sidebar-tint', HELPER_KEY = 'vellum-bots-show-helper', BANNER_KEY = 'vellum-settings-grouped-seen';
  const TINTS = ['#3d7be0', '#14a38f', '#d6a12c', '#d9454d', '#9a6ad6'];

  // [id, label, icon, advancedOnly]; owner rows (overview/account/app) are pages too.
  const PAGES = [
    {owner:'This computer', page:'overview', icon:'laptop', items:[['devices', 'Devices', 'network'], ['ai', 'AI', 'sparkle'], ['bots', 'You and your bots', 'bot', true],
      ['desktops', 'Desktops & browser', 'monitor', true], ['vault', 'Vault', 'lock'], ['usage', 'Spending', 'coins'], ['transfer', 'Import & export', 'swap'],
      ['data', 'Data', 'archive', true], ['features', 'Features', 'toggle']]},
    {owner:'Your account', page:'account', icon:'user', items:[['plan', 'Plan & billing', 'card']]},
    {owner:'This app', page:'app', icon:'palette', items:[['general', 'General', 'sliders', true], ['appearance', 'Appearance', 'palette'], ['privacy', 'Privacy', 'lock']]},
  ];
  // Settings search, after OpenMausBot's index: [page, title, section, advanced].
  const INDEX = [
    ['devices', 'Add a device'], ['devices', 'Private network'], ['devices', 'Add a phone', 'Phones and tablets'], ['devices', 'Same Wi-Fi', 'How your phone reaches this computer'],
    ['devices', 'Anywhere, through Vellum', 'How your phone reaches this computer'], ['devices', 'Keep this computer awake', 'How your phone reaches this computer'],
    ['devices', 'Use this computer as an always-on home', 'Always-on home'], ['devices', 'HTTPS address', 'How your phone reaches this computer', true],
    ['overview', 'Address', null, true], ['overview', 'Sidebar color', 'In the sidebar'], ['overview', 'Sidebar picture', 'In the sidebar'], ['overview', 'Show Vellum in the sidebar', 'In the sidebar'],
    ['ai', 'Providers'], ['ai', 'Other services'], ['ai', 'Automatic recovery', 'Backup model', true], ['ai', 'Routing and extraction', null, true], ['ai', 'Images', null, true],
    ['bots', 'About you', null, true], ['bots', "Email me when I'm away", 'About you', true], ['bots', 'New bots', null, true], ['bots', 'Chief of Staff', null, true],
    ['bots', 'Teammates on other servers', null, true], ['bots', 'Parallel threads', 'Limits', true], ['bots', 'Group turns', 'Limits', true], ['bots', 'Skills', null, true], ['bots', 'Early features', null, true],
    ['desktops', 'Built-in browser', null, true], ['desktops', 'Desktops', null, true], ['desktops', 'Repeat computer tasks without AI', 'Automation', true],
    ['vault', 'Vault'], ['usage', 'Spending'], ['transfer', 'Move from Grok Bot', 'Bring things in'], ['transfer', 'From your AI apps', 'Bring things in'],
    ['transfer', 'Import backup', 'Bring things in'], ['transfer', 'Export full backup', 'Take things out'], ['data', 'Storage', null, true], ['data', 'Activity', null, true],
    ['features', 'Skill Burger'], ['features', 'Thread tabs'], ['features', 'Suggested replies'], ['account', 'Your account'], ['account', 'Emails from Vellum'],
    ['plan', 'Plan & billing'], ['plan', 'This week', 'Plan & billing'], ['app', 'Updates'], ['app', 'Your computers'], ['app', 'Help'],
    ['general', 'Language', 'Language and typing', true], ['general', 'Send messages with', 'Language and typing', true], ['general', 'Notifications', null, true],
    ['general', 'Open at login', 'Startup', true], ['general', 'Share anonymous usage', 'Privacy', true],
    ['appearance', 'Light or dark', 'Look'], ['appearance', 'Theme', 'Look'], ['appearance', "Use the bot's color for my messages", 'Look'], ['appearance', 'Chat width', 'Chat'],
    ['bots', 'Your name', 'About you', true], ['bots', 'About me', 'About you', true], ['bots', 'Rules for every bot', 'About you', true], ['bots', 'Effort for new bots', 'New bots', true],
    ['bots', 'Stop a group turn after', 'Limits', true], ['bots', 'Tool time limit', 'Limits', true], ['devices', "This computer's name", 'This computer'],
    ['data', 'Delete old event logs', 'Event log cleanup', true], ['data', 'Limit each event log', 'Event log cleanup', true], ['usage', 'Export CSV', 'Spending'],
    ['privacy', 'Off the grid', 'Privacy'], ['privacy', 'Usage data', 'Privacy']];
  const advancedPage = page => PAGES.some(g => g.items.some(([p, , , adv]) => p === page && adv));
  const labelOf = page => { for (const g of PAGES) { if (g.page === page) return g.owner; const it = g.items.find(([p]) => p === page); if (it) return it[1]; } return page; };
  const pageFor = tab => ({Bots:'bots', AI:'ai', Configuration:'ai', Desktops:'desktops', Account:'account', Profile:'account', Appearance:'appearance', App:'app'})[tab] || 'overview';

  // The sidebar color and picture show from the moment the app opens, not only while Settings is open.
  function paintSidebar(key, value) {
    const root = document.documentElement;
    if (key === TINT_KEY) { if (value) root.style.setProperty('--sidebar-tint', value); else root.style.removeProperty('--sidebar-tint'); root.dataset.sidebarTint = value ? 'on' : 'off'; }
    if (key === 'vellum-sidebar-picture') { if (value) root.style.setProperty('--sidebar-picture', 'url("' + value + '")'); else root.style.removeProperty('--sidebar-picture'); root.dataset.sidebarPicture = value ? 'on' : 'off'; }
  }
  [TINT_KEY, 'vellum-sidebar-picture'].forEach(key => { try { const raw = localStorage.getItem(key); if (raw) paintSidebar(key, JSON.parse(raw)); } catch (_) {} });
  window.addEventListener('vellum:stored', e => e.detail && paintSidebar(e.detail.key, e.detail.value));
  // ---------- small parts ----------
  const Ic = props => { const I = Bots().Icon; return <I {...props}/>; };
  function useTint() {
    const [tint, setTint] = Bots().useStored(TINT_KEY, '');
    useEffect(() => paintSidebar(TINT_KEY, tint), [tint]);
    return [tint, setTint];
  }
  const Row = ({title, sub, children, onClick, icon}) => onClick
    ? <button type="button" className="ss-row click" onClick={onClick}>{icon}<span className="ss-row-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</button>
    : <div className="ss-row">{icon}<span className="ss-row-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</div>;
  const Chevron = ({text}) => <span className="ss-v">{text}<Ic n="right" s={14}/></span>;
  const Switch = ({on, onChange, label}) => <button type="button" role="switch" aria-label={label} aria-checked={!!on} className={'bm-sw' + (on ? ' on' : '')} onClick={() => onChange(!on)}/>;
  // A row OpenMausBot has that Vellum's bots can't act on yet: shown, so the page matches, but never a switch that does nothing.
  const Soon = ({text = 'Not in Vellum yet'}) => <span className="ss-soon">{text}</span>;
  // A dropdown drawn by Vellum, as in OpenMausBot: a button and a floating list that no card edge can clip.
  // options: [[value, label], ...]
  function Pick({value, options, onChange, label, disabled}) {
    const [open, setOpen] = useState(false), [box, setBox] = useState(null), [hot, setHot] = useState(-1);
    const btn = useRef(null), list = useRef(null);
    const index = options.findIndex(([v]) => v === value);
    const current = options[index];
    const show = () => { if (disabled) return; const r = btn.current.getBoundingClientRect(), below = window.innerHeight - r.bottom;
      const tall = Math.min(300, options.length * 38 + 14), up = below < tall + 12 && r.top > below;
      setBox({left:Math.max(8, Math.min(r.right - Math.max(r.width, 170), window.innerWidth - 230)), minWidth:Math.max(r.width, 170), top:up ? undefined : r.bottom + 6, bottom:up ? window.innerHeight - r.top + 6 : undefined, maxHeight:tall});
      setHot(Math.max(0, index)); setOpen(true); };
    const choose = i => { setOpen(false); btn.current?.focus(); if (options[i] && options[i][0] !== value) onChange(options[i][0]); };
    useEffect(() => { if (!open) return;
      const away = e => { if (!list.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false); };
      const shut = () => setOpen(false);
      document.addEventListener('mousedown', away, true); window.addEventListener('resize', shut); document.addEventListener('scroll', shut, true);
      return () => { document.removeEventListener('mousedown', away, true); window.removeEventListener('resize', shut); document.removeEventListener('scroll', shut, true); }; }, [open]);
    const keys = e => {
      if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); } return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setHot(h => Math.min(options.length - 1, h + 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setHot(h => Math.max(0, h - 1)); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(hot); }
      else if (e.key === 'Tab') setOpen(false);
    };
    return <>
      <button ref={btn} type="button" className="ss-pick-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label} disabled={disabled}
        onClick={() => open ? setOpen(false) : show()} onKeyDown={keys}><span>{current ? current[1] : ''}</span><Ic n="down" s={13}/></button>
      {open && box && ReactDOM.createPortal(<div ref={list} className="ss-pick-list" role="listbox" aria-label={label} style={{position:'fixed', ...box}}>
        {options.map(([v, text], i) => <button key={String(v)} type="button" role="option" aria-selected={v === value} className={'ss-pick-opt' + (i === hot ? ' hot' : '')}
          onMouseEnter={() => setHot(i)} onMouseDown={e => e.preventDefault()} onClick={() => choose(i)}>{text}{v === value && <Ic n="check" s={13}/>}</button>)}
      </div>, document.body)}
    </>;
  }
  const Btn = ({children, kind = '', onClick, disabled}) => <button type="button" className={'bm-btn small ' + kind} disabled={disabled} onClick={onClick}>{children}</button>;
  function Group({title, adv, advanced, note, action, children}) {
    if (adv && !advanced) return null;
    return <>
      <h2 className="ss-sec">{title}{adv && <span className="ss-adv"><T>Advanced</T></span>}{action && <span className="ss-sec-act">{action}</span>}</h2>
      {note && <p className="ss-note">{note}</p>}
      <div className="ss-group-card">{children}</div>
    </>;
  }
  const Head = ({title, sub, forComputer}) => <div className="ss-h"><h1>{title}</h1>
    {forComputer && <p className={'ss-for' + (sub ? ' tight' : '')}><Ic n="laptop" s={14}/><T>For</T> <b><T>This computer</T></b></p>}{sub && <p>{sub}</p>}</div>;
  const Logo = ({src, n}) => <span className="ss-logo">{src ? <img src={'provider-icons/' + src} alt=""/> : <Ic n={n || 'sparkle'} s={15}/>}</span>;
  function SidebarColor({custom = true}) {
    const [tint, setTint] = useTint();
    return <span className="ss-swatches">
      {custom && <label className="ss-pick" title={window.VellumI18n.t("Pick any color")}><Ic n="pencil" s={13}/><input type="color" value={tint || '#14a38f'} onChange={e => setTint(e.target.value)}/></label>}
      <button type="button" className={'ss-none' + (!tint ? ' on' : '')} aria-label={window.VellumI18n.t("No color")} aria-pressed={!tint} onClick={() => setTint('')}/>
      {TINTS.map(c => <button key={c} type="button" style={{background:c}} className={tint === c ? 'on' : ''} aria-label={'Color ' + c} aria-pressed={tint === c} onClick={() => setTint(c)}/>)}</span>;
  }
  function useEngines() {
    const [engines, setEngines] = useState(null);
    const load = (fresh) => window.VellumApi?.engines?.list(!!fresh).then(res => setEngines(res.engines || [])).catch(() => setEngines([]));
    useEffect(() => { load(false); }, []);
    return [engines, load, setEngines];
  }

  // ---------- settings every bot on This computer shares, kept by the backend (data/bots/place.json) ----------
  const placeState = {value:null, error:'', listeners:new Set(), loading:null};
  const publishPlace = value => { placeState.value = value; placeState.listeners.forEach(fn => fn(value)); return value; };
  function loadPlace() {
    const api = window.VellumApi?.botsPlace;
    if (!api) return Promise.resolve(null);
    if (!placeState.loading) placeState.loading = api.get().then(publishPlace).catch(err => { placeState.error = errorText(err); placeState.listeners.forEach(fn => fn(placeState.value)); return null; }).finally(() => { placeState.loading = null; });
    return placeState.loading;
  }
  function usePlace() {
    const [value, setValue] = useState(placeState.value);
    useEffect(() => { placeState.listeners.add(setValue); if (!placeState.value) loadPlace(); return () => placeState.listeners.delete(setValue); }, []);
    // One change, saved at once; the screen shows it straight away and goes back if the save fails.
    const save = (section, patch) => {
      const api = window.VellumApi?.botsPlace, before = placeState.value;
      if (!api || !before) return Promise.reject(new Error('Vellum is still starting.'));
      publishPlace({...before, [section]:{...before[section], ...patch}});
      return api.patch({[section]:patch}).then(publishPlace).catch(err => { publishPlace(before); throw err; });
    };
    return [value, save];
  }
  function useSaved() {
    const [error, setError] = useState('');
    return [error, promise => promise.then(() => setError('')).catch(err => setError(errorText(err)))];
  }
  const Problem = ({text}) => text ? <p className="ss-error" role="alert">{text}</p> : null;
  function PSwitch({section, k, label, disabled}) {
    const [place, save] = usePlace(), [error, track] = useSaved();
    const on = !!place?.[section]?.[k];
    return <><Switch on={on} label={label} onChange={next => !disabled && place && track(save(section, {[k]:next}))}/>{error && <span className="ss-error-inline" role="alert">{error}</span>}</>;
  }
  function PSelect({section, k, label, options}) {
    const [place, save] = usePlace(), [error, track] = useSaved();
    return <><Pick label={label} disabled={!place} value={place?.[section]?.[k] ?? null} options={options} onChange={v => track(save(section, {[k]:v}))}/>{error && <span className="ss-error-inline" role="alert">{error}</span>}</>;
  }
  function PNumber({section, k, label, unit = 'minutes', min = 1, max = 120}) {
    const [place, save] = usePlace(), [error, track] = useSaved();
    const saved = place?.[section]?.[k];
    const [text, setText] = useState('');
    useEffect(() => { if (saved !== undefined) setText(String(saved)); }, [saved]);
    const commit = () => { const n = Number(text); if (String(n) === String(saved)) return; if (!Number.isInteger(n) || n < min || n > max) { setText(String(saved)); track(Promise.reject(new Error(label + ' is a whole number from ' + min + ' to ' + max + '.'))); return; } track(save(section, {[k]:n})); };
    return <span className="ss-num"><input className="ss-input ss-num-in" inputMode="numeric" aria-label={label} value={text} disabled={!place}
      onChange={e => setText(e.target.value.replace(/[^0-9]/g, ''))} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>{unit && <span className="ss-dim">{unit}</span>}{error && <span className="ss-error-inline" role="alert">{error}</span>}</span>;
  }
  // Text saved when you leave the field (OpenMausBot's About you saves the same way).
  function PText({section, k, label, placeholder, multiline, rows = 4, type = 'text'}) {
    const [place, save] = usePlace(), [error, track] = useSaved();
    const saved = place?.[section]?.[k] ?? '';
    const [text, setText] = useState(saved);
    useEffect(() => { setText(saved); }, [saved]);
    const commit = () => { if (text !== saved) track(save(section, {[k]:text})); };
    const props = {className:'ss-input ss-field-in', 'aria-label':label, placeholder, value:text, disabled:!place, onChange:e => setText(e.target.value), onBlur:commit};
    return <label className="ss-field"><b>{label}</b>{multiline ? <textarea rows={rows} {...props}/> : <input type={type} {...props} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>}<Problem text={error}/></label>;
  }
  // A picture made small and square in the browser, kept as a data: URL.
  function pictureFrom(file, side, square) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.type)) { reject(new Error('Choose a PNG, JPEG or WebP picture.')); return; }
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const w = img.naturalWidth, h = img.naturalHeight;
        if (Math.min(w, h) < 64) { URL.revokeObjectURL(url); reject(new Error('That picture is too small.')); return; }
        const crop = square ? Math.min(w, h) : 0, cw = square ? side : Math.min(side, w), ch = square ? side : Math.round(cw * h / w);
        const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (square) ctx.drawImage(img, (w - crop) / 2, (h - crop) / 2, crop, crop, 0, 0, cw, ch); else ctx.drawImage(img, 0, 0, cw, ch);
        URL.revokeObjectURL(url); resolve(canvas.toDataURL('image/webp', 0.85));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file isn’t a picture Vellum can read.')); };
      img.src = url;
    });
  }
  function choose(accept, then) {
    const input = document.createElement('input'); input.type = 'file'; input.accept = accept;
    input.onchange = () => { const file = input.files && input.files[0]; if (file) then(file); };
    input.click();
  }
  const SIDEBAR_PICTURE_KEY = 'vellum-sidebar-picture';
  function useSidebarPicture() {
    const [picture, setPicture] = Bots().useStored(SIDEBAR_PICTURE_KEY, '');
    useEffect(() => paintSidebar(SIDEBAR_PICTURE_KEY, picture), [picture]);
    return [picture, setPicture];
  }
  const sizeText = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1048576 ? Math.round(bytes / 1024) + ' KB' : bytes < 1073741824 ? (bytes / 1048576).toFixed(1) + ' MB' : (bytes / 1073741824).toFixed(1) + ' GB';
  function useComputer() {
    const [state, setState] = useState(null);
    const load = () => window.VellumApi?.botsPlace?.computer().then(setState).catch(() => setState({privateNetwork:{state:'unknown', peers:[]}}));
    useEffect(() => { load(); }, []);
    return [state, load];
  }

  // ---------- This computer, after OpenMausBot's Overview ----------
  function Overview({go, advanced, onConnectApps, roster}) {
    const [seen, setSeen] = Bots().useStored(BANNER_KEY, false);
    const [helper, setHelper] = Bots().useStored(HELPER_KEY, true);
    const [picture, setPicture] = useSidebarPicture();
    const [error, setError] = useState('');
    const [engines] = useEngines();
    const ready = (engines || []).filter(e => e.status === 'ready').length;
    const [connected, setConnected] = useState(null);
    useEffect(() => {
      const client = window.VellumApi?.client; if (!client || !advanced) return;
      client.request('/api/plugins').then(data => { const list = data?.plugins || (Array.isArray(data) ? data : []);
        setConnected(list.filter(p => p && p.type === 'connector' && ['ready', 'configured'].includes(p.status)).length); }).catch(() => setConnected(null));
    }, [advanced]);
    const pick = () => choose('image/png,image/jpeg,image/webp,image/gif', file => pictureFrom(file, 640, false).then(url => { setPicture(url); setError(''); }).catch(err => setError(errorText(err))));
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("This computer")} sub="Vellum · Updates with the app"/>
      {!seen && <div className="ss-banner"><T>Settings are now grouped: This computer, your account and this app.</T><button type="button" className="bm-ib small" aria-label={window.VellumI18n.t("Dismiss")} onClick={() => setSeen(true)}><Ic n="x" s={14}/></button></div>}
      <Group title={window.VellumI18n.t("At a glance")}>
        <Row title={window.VellumI18n.t("Devices")} onClick={() => go('devices')}><Chevron text="Not set up"/></Row>
        <Row title={window.VellumI18n.t("AI")} onClick={() => go('ai')}><Chevron text={engines == null ? '' : ready ? ready + ' ready' : 'Add a key to start'}/></Row>
        {advanced && <Row title={window.VellumI18n.t("Apps")} onClick={onConnectApps}><span className="ss-v">{connected == null ? '' : connected ? connected + ' connected' : 'None yet'} ↗</span></Row>}
      </Group>
      <Group title={window.VellumI18n.t("In the sidebar")}>
        <Row title={window.VellumI18n.t("Sidebar color")} sub="Tints the top of the sidebar and This computer's circle."><SidebarColor/></Row>
        <Row title={window.VellumI18n.t("Sidebar picture")} sub="An image faded into the top of the sidebar.">
          <span className="ss-actions">{picture && <img className="ss-thumb" src={picture} alt=""/>}<Btn kind="ghost" onClick={pick}>{picture ? 'Change image' : 'Choose image'}</Btn>{picture && <Btn kind="ghost" onClick={() => setPicture('')}><T>Remove</T></Btn>}</span></Row>
        <Row title={window.VellumI18n.t("Show Vellum in the sidebar")} sub="Your helper. Hidden, it keeps working and search still finds it."><Switch on={helper} onChange={setHelper} label={window.VellumI18n.t("Show Vellum in the sidebar")}/></Row>
      </Group>
      <Problem text={error}/>
    </div>;
  }

  // ---------- Devices, after OpenMausBot's Devices ----------
  const NETWORK_TEXT = {connected:'Connected', not_installed:'Not installed', signed_out:'Not signed in', not_running:'Not running', unknown:'Checking…'};
  function PrivateNetworkRow({network, onCheck}) {
    const state = network?.state || 'unknown', ok = state === 'connected';
    const line = ok ? (network.peers?.length ? network.peers.filter(p => p.online).length + ' of ' + network.peers.length + ' of your computers online' : 'No other computers on it yet')
      : state === 'not_installed' ? 'Tailscale is a free app that connects your computers privately. Install it on this computer and sign in; this page checks again when you come back.'
      : state === 'signed_out' ? 'Tailscale is installed. Sign in to it on this computer, then check again.' : 'Tailscale is installed but not running. Open it, then check again.';
    return <div className="ss-row"><span className="ss-row-ic"><Ic n="network" s={16}/></span>
      <span className="ss-row-t"><b><T>Private network</T> <span className={'ss-state' + (ok ? ' ok' : ' warn')}>{ok ? '●' : '!'} {NETWORK_TEXT[state] || state}</span></b><small>{line}</small></span>
      {!ok && <span className="ss-actions">{state === 'not_installed' && <Btn kind="ghost" onClick={() => window.open('https://tailscale.com/download', '_blank', 'noopener')}><T>Get Tailscale</T></Btn>}<Btn kind="ghost" onClick={onCheck}><T>Check again</T></Btn></span>}</div>;
  }
  function Devices({advanced, roster}) {
    const [tab, setTab] = useState('devices'), [view, setView] = useState('list');
    const [computer, reload] = useComputer();
    const [place] = usePlace();
    const [reach, setReach] = useState(false), [adding, setAdding] = useState('');
    const network = computer?.privateNetwork, peers = network?.peers || [];
    useEffect(() => { const back = () => { if (document.visibilityState === 'visible') reload(); }; document.addEventListener('visibilitychange', back); return () => document.removeEventListener('visibilitychange', back); }, []);
    const desktop = !!window.VellumDesktop?.invoke;
    const banner = network && network.state !== 'connected' && <div className="ss-callout"><Ic n="alert" s={15}/><span><button type="button" className="ss-link" onClick={() => setTab('computer')}><T>Private network</T></button>: {NETWORK_TEXT[network.state] || network.state}</span></div>;
    const notYet = what => <p className="ss-note" role="status">{what}</p>;
    return <div className="ss-page">
      <div className="ss-h ss-h-row"><div><h1><T>Devices</T></h1><p className="ss-for"><Ic n="laptop" s={14}/><T>For</T> <b>{place?.computer?.name || 'This computer'}</b></p></div>
        <span className="ss-actions"><Btn kind="ghost" onClick={() => setAdding('device')}><T>Add a device</T></Btn></span></div>
      <div className="ss-tabs-row"><span className="ss-seg">{[['devices', 'Your devices'], ['computer', 'This computer']].map(([id, label]) =>
        <button key={id} type="button" className={tab === id ? 'on' : ''} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</span>
        {tab === 'devices' && <span className="ss-seg">{[['list', 'List'], ['map', 'Map']].map(([id, label]) =>
          <button key={id} type="button" className={view === id ? 'on' : ''} aria-pressed={view === id} onClick={() => setView(id)}>{label}</button>)}</span>}</div>
      {adding && notYet(adding === 'phone' ? 'Vellum doesn’t have a phone app yet, so there is no phone to pair. When it does, adding one shows a code here.'
        : adding === 'cloud' ? 'Vellum Cloud isn’t available yet. Your bots run on this computer.' : 'Other computers join through your private network: install Tailscale on both, sign in with the same account, and they show up here.')}
      {banner}
      {tab === 'devices' ? (view === 'map'
        ? <div className="ss-map"><span className="ss-map-here"><Ic n="laptop" s={18}/>{place?.computer?.name || 'This computer'}<small><T>You’re here</T></small></span>
            {peers.map(p => <span key={p.name} className={'ss-map-peer' + (p.online ? ' on' : '')}><Ic n="laptop" s={15}/>{p.name}<small>{p.online ? 'Online' : 'Offline'}</small></span>)}
            {!peers.length && <p><T>Nothing else is connected yet. Add a phone, a computer or your own server.</T></p>}</div>
        : <>
          <Group title={window.VellumI18n.t("Phones and tablets")}><Row title={window.VellumI18n.t("No phones yet")}><button type="button" className="ss-link" onClick={() => setAdding('phone')}><T>Add a phone</T></button></Row></Group>
          <Group title={window.VellumI18n.t("Computers")}>{peers.length ? peers.map(p => <Row key={p.name} icon={<span className="ss-row-ic"><Ic n="laptop" s={15}/></span>} title={p.name} sub={(p.online ? 'Online' : 'Offline') + (p.os ? ' · ' + p.os : '') + ' · on your private network'}/>)
            : <Row title={window.VellumI18n.t("No other computers yet")}><button type="button" className="ss-link" onClick={() => setAdding('computer')}><T>Add a computer</T></button></Row>}</Group>
          <Group title={window.VellumI18n.t("Clouds and your own servers")}><Row title={window.VellumI18n.t("No Clouds or own servers yet")}><button type="button" className="ss-link" onClick={() => setAdding('cloud')}><T>Add a Cloud or own server</T></button></Row></Group>
        </>)
      : <>
        <Group title={window.VellumI18n.t("You’re here")}>
          <Row icon={<span className="ss-row-ic"><Ic n="laptop" s={16}/></span>} title={place?.computer?.name || 'This computer'} sub={<span className="ss-online"><T>● Online</T>{computer?.hostname ? ' · ' + computer.hostname : ''}</span>}>
            <span className="ss-v">{roster.bots.length === 1 ? '1 bot uses this' : roster.bots.length + ' bots use this'}</span></Row>
          <PrivateNetworkRow network={network} onCheck={reload}/>
          <div className="ss-row block"><PText section="computer" k="name" label={window.VellumI18n.t("This computer’s name")} placeholder={window.VellumI18n.t("e.g. Office PC")}/>
            <small className="ss-hint"><T>What your phone and other computers call this computer. Leave it empty to use the default.</T></small></div>
        </Group>
        <h2 className="ss-sec"><T>How your phone reaches this computer</T></h2>
        <div className="ss-group-card">{reach ? <>
          <Row title={window.VellumI18n.t("Same Wi-Fi")} sub="Works when your phone is on the same Wi-Fi as this computer. Needs Vellum’s phone app, which isn’t available yet."><Soon/></Row>
          <Row title={window.VellumI18n.t("Anywhere, through Vellum")} sub="Works away from home too. Needs Vellum’s phone app, which isn’t available yet."><Soon/></Row>
          <Row title={window.VellumI18n.t("Keep this computer awake")} sub="So scheduled work and your bots can still run while you are away. The screen may still turn off."><PSwitch section="computer" k="keepAwake" label={window.VellumI18n.t("Keep this computer awake")}/></Row>
          {computer?.keepAwakeError && <Problem text={computer.keepAwakeError}/>}
        </> : <Row title={place?.computer?.keepAwake ? 'Kept awake · No phone yet' : 'Off · Adding a phone turns these on'} onClick={() => setReach(true)}><Chevron/></Row>}</div>
        <Group title={window.VellumI18n.t("Always-on home")} note={window.VellumI18n.t("A spare computer, like a Mac mini, that runs your bots all day: your own Cloud at home, reachable from your laptop and phone.")}>
          <AlwaysOnRow desktop={desktop}/>
          <Row title={window.VellumI18n.t("Add a Mac mini or other always-on computer")} sub="Your bots keep running there while this computer sleeps or travels." onClick={() => setAdding('computer')}><Chevron/></Row>
        </Group>
        <Group title={window.VellumI18n.t("Who can use this computer")}><Row title={window.VellumI18n.t("No other computer or browser can use this one.")} sub="Vellum only listens on this computer (127.0.0.1)."/></Group>
      </>}
    </div>;
  }
  // Use this computer as an always-on home: opens at login, stays awake, and Vellum starts its server again if it stops.
  function AlwaysOnRow({desktop}) {
    const [place, save] = usePlace(), [error, track] = useSaved();
    const on = !!place?.computer?.alwaysOn;
    const set = next => track(save('computer', {alwaysOn:next}).then(() => desktop ? window.VellumDesktop.invoke('login_item', {open:next}) : null));
    return <><Row title={window.VellumI18n.t("Use this computer as an always-on home")} sub={desktop ? 'Opens at login and stays awake while it’s on.' : 'Stays awake while it’s on. Opening at login needs the desktop app.'}><Switch on={on} onChange={set} label={window.VellumI18n.t("Use this computer as an always-on home")}/></Row><Problem text={error}/></>;
  }

  // ---------- AI, after OpenMausBot's AI page ----------
  // App Actions from Settings: the user's own click is the confirmation (as in first-run setup).
  function act(actionId, args) {
    const api = window.VellumApi?.appActions;
    if (!api) return Promise.reject(new Error('Vellum is still starting.'));
    const request = {action_id:actionId, arguments:args || {}}, context = {source:'ui'};
    return api.dispatch(request, context)
      .then(r => r && r.status === 'confirmation_required' && r.confirmation ? api.confirm(r.confirmation.token, request, context) : r)
      .then(r => { if (!r || ['failed', 'denied', 'unavailable'].includes(r.status)) throw new Error((r && r.message) || 'That didn’t work.'); return r; });
  }
  const errorText = err => String(err?.detail?.message || err?.message || err || 'That didn’t work.');
  function copy(text) { try { navigator.clipboard?.writeText(text); return true; } catch (_) { return false; } }

  // Providers in OpenMausBot's order. kind: engine (Claude Code, Codex), cli (your account's app), key, local.
  const PROVIDERS = [
    {id:'claude', n:'Claude', logo:'claude-color.svg', kind:'engine', how:'Use your account'}, {id:'codex', n:'Codex', logo:'openai.svg', kind:'engine', how:'Use your account'},
    {id:'grok', n:'Grok', logo:'grok.svg', kind:'cli', how:'Use your account or a key'}, {id:'kimi', n:'Kimi', logo:'kimi-color.svg', kind:'cli', how:'Use your account or a key'},
    {id:'cursor', n:'Cursor', logo:'cursor.svg', kind:'cli', how:'Use your account or a key'},
    {id:'antigravity', n:'Google Gemini (Antigravity)', logo:'antigravity-color.svg', kind:'cli', how:'Use your account or a key'},
    {id:'mistral', n:'Mistral (Vibe)', logo:'mistral-color.svg', kind:'cli', how:'Use your account or a key'},
    {id:'openrouter', n:'OpenRouter', logo:'openrouter-color.svg', kind:'key', key:'openrouter', how:'Use a key'},
    {id:'ollama', n:'Ollama', logo:'ollama-color.svg', kind:'local', how:'Runs on this computer'}];
  const MORE_PROVIDERS = [['openai', 'OpenAI', 'openai.svg'], ['anthropic', 'Anthropic', 'claude-color.svg'], ['xai', 'xAI', 'grok.svg'], ['deepseek', 'DeepSeek', 'deepseek-color.svg'],
    ['groq', 'Groq', 'groq-color.svg'], ['cerebras', 'Cerebras', null], ['mistral_key', 'Mistral API', 'mistral-color.svg'], ['kimi_key', 'Moonshot (Kimi API)', 'moonshot-color.svg'],
    ['opencode', 'OpenCode', 'opencode.svg'], ['lm_studio', 'LM Studio', 'lm-studio-color.svg'], ['openai_compatible', 'OpenAI-compatible server', null]];
  const MORE_KEY = {mistral_key:'mistral', kimi_key:'kimi'};
  const BIN = {grok:'grok', kimi:'kimi', cursor:'cursor-agent', antigravity:'agy', mistral:'vibe-acp'};

  function useAi() {
    const [engines, setEngines] = useState(null), [clis, setClis] = useState(null), [keys, setKeys] = useState(null), [ollama, setOllama] = useState(null);
    const loadEngines = fresh => window.VellumApi?.engines?.list(!!fresh).then(res => setEngines(res.engines || [])).catch(() => setEngines([]));
    const loadClis = () => act('ai.providers.list').then(r => setClis(r.result?.providers || [])).catch(() => setClis([]));
    const loadKeys = () => act('ai.keys.list').then(r => setKeys(r.result || {sections:[], keys:[]})).catch(() => setKeys({sections:[], keys:[]}));
    const loadOllama = () => window.VellumApi?.client?.request('/api/setup/ollama', {cache:'no-store'}).then(setOllama).catch(() => setOllama({running:false}));
    const all = fresh => Promise.all([loadEngines(fresh), loadClis(), loadKeys(), loadOllama()]);
    useEffect(() => { all(false); }, []);
    return {engines, clis, keys, ollama, all, loadEngines, loadClis, loadKeys, setEngines, setClis};
  }
  const keyRow = (ai, id) => (ai.keys?.keys || []).find(k => k.id === id);
  const ollamaModels = o => (o?.models || o?.installed || []).length;

  function providerStatus(p, ai) {
    if (p.kind === 'engine') { const e = (ai.engines || []).find(x => x.id === p.id); if (!ai.engines) return {text:'Checking…'};
      if (e?.status === 'ready') return {ready:true, text:'Ready' + (e.account?.email ? ' · ' + e.account.email : ''), update:e.update_available};
      if (e && e.status !== 'missing') return {attention:true, text:'Needs attention · Sign in again'}; return {text:'Not set up · ' + p.how}; }
    if (p.kind === 'cli') { const c = (ai.clis || []).find(x => x.id === p.id); if (!ai.clis) return {text:'Checking…'};
      if (c?.status === 'ready') return {ready:true, text:'Ready' + (c.version ? ' · ' + c.version : '')};
      if (c?.status === 'installed') return {attention:true, text:'Installed · Sign in to finish'};
      const k = c?.key && keyRow(ai, c.key); if (k?.configured) return {ready:true, text:'Ready · Your key'};
      return {text:'Not set up · ' + p.how}; }
    if (p.kind === 'key') { const k = keyRow(ai, p.key); if (!ai.keys) return {text:'Checking…'};
      return k?.configured ? (k.check?.state === 'rejected' ? {attention:true, text:'Needs attention · The key was rejected'} : {ready:true, text:'Ready · Your key'}) : {text:'Not set up · ' + p.how}; }
    if (!ai.ollama) return {text:'Checking…'};
    const n = ollamaModels(ai.ollama);
    return ai.ollama.running || n ? {ready:true, text:'Ready' + (n ? ' · ' + n + (n === 1 ? ' model' : ' models') : '')} : {text:'Not set up · ' + p.how};
  }

  function CommandBox({command, provider, kind, label}) {
    const [state, setState] = useState('');
    const open = () => { const copied = copy(command); act('ai.providers.terminal', {provider, kind}).then(() => setState(copied ? 'opened' : 'opened-nocopy')).catch(err => setState('error:' + errorText(err))); };
    return <div className="ss-cmdbox">
      <div className="ss-cmd"><code>{command}</code><button type="button" className="ss-link" onClick={() => setState(copy(command) ? 'copied' : 'failed')}>
        <Ic n="copy" s={12}/>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy'}</button></div>
      {provider && <button type="button" className="ss-wide" onClick={open}><Ic n={state.startsWith('opened') ? 'check' : 'monitor'} s={14}/>{state.startsWith('opened') ? 'Terminal opened' : label}</button>}
      <p className="ss-hint" aria-live="polite">{state.startsWith('error:') ? state.slice(6) : state.startsWith('opened') ? 'Paste the command and press Enter.' : provider ? 'The command is copied when Terminal opens.' : ''}</p>
    </div>;
  }

  function CliPath({provider, info, onChanged}) {
    const [path, setPath] = useState(info?.custom_path || ''), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false);
    const save = value => { setBusy(true); setMsg(''); act('ai.providers.cli_path', {provider, path:value}).then(r => { setMsg(r.message); onChanged?.(); }).catch(err => setMsg(errorText(err))).finally(() => setBusy(false)); };
    return <details className="ss-details"><summary><T>CLI path and updates</T></summary>
      <p className="ss-hint"><T>Set CLI points a model provider at a specific executable: a versioned build, a wrapper script, or an absolute path.</T></p>
      <div className="ss-cli"><span>{BIN[provider]}</span><span className="ss-dim">{info?.installed ? (info.version || 'installed') + ' · ' + info.path : 'Not found'}</span></div>
      <div className="ss-inline"><input className="ss-input" placeholder={'Full path to ' + BIN[provider]} value={path} onChange={e => setPath(e.target.value)}/>
        <Btn disabled={busy || !path.trim()} onClick={() => save(path.trim())}><T>Set CLI…</T></Btn>
        {info?.custom_path && <Btn kind="ghost" disabled={busy} onClick={() => { setPath(''); save(''); }}><T>Use automatic</T></Btn>}</div>
      {msg && <p className="ss-hint" role="status">{msg}</p>}
    </details>;
  }

  // Set up X: the inline panel OpenMausBot opens under the provider (not a dialog).
  function CliSetup({p, ai}) {
    const info = (ai.clis || []).find(x => x.id === p.id) || {};
    const [busy, setBusy] = useState(false), [msg, setMsg] = useState(null), [checking, setChecking] = useState(false);
    const install = () => { setBusy(true); setMsg(null); act('ai.providers.install', {provider:p.id})
      .then(r => { setMsg({ok:true, text:r.message}); return ai.loadClis(); }).catch(err => setMsg({ok:false, text:errorText(err)})).finally(() => setBusy(false)); };
    const check = () => { setChecking(true); ai.loadClis().finally(() => setChecking(false)); };
    const missing = !info.installed, here = info.install?.here, command = info.install?.command;
    return <div className="ss-setup">
      {missing && <div className="ss-setup-card">
        <div className="ss-setup-h"><Ic n="download" s={16}/><span><b><T>Set up</T> {p.n}</b>
          <small>{here ? (info.install?.download_mb ? `Vellum downloads ${p.n}'s own build and checks it before installing. No terminal needed; sign-in may follow.`
            : 'Vellum installs the command-line app on the machine it runs on, as its own user, in its own folder. No terminal needed; sign-in may follow.')
            : 'Install the command-line app once. Models will appear here as soon as it’s ready; sign-in may follow.'}</small></span></div>
        <p className="ss-error">`{BIN[p.id]}<T>` isn't installed, or isn't on this app's PATH. Install it for the user running Vellum or use Set CLI, then check again.</T></p>
        {here ? <>
          <button type="button" className="ss-wide primary" disabled={busy} onClick={install}><Ic n={busy ? 'refresh' : 'download'} s={14}/>{busy ? 'Installing. This can take a minute.' : `Install ${p.n} here`}</button>
          {info.install?.download_mb && !busy && <p className="ss-hint"><T>About</T> {info.install.download_mb} <T>MB download. Vellum checks it before installing.</T></p>}
        </> : <p className="ss-hint"><T>There isn't a one-line installer for this platform. Use the setup guide below.</T></p>}
        {msg && <p className={msg.ok ? 'ss-ok-text' : 'ss-error'} role="status">{msg.text}</p>}
        {command && <details className="ss-details boxed"><summary><T>Prefer a terminal?</T></summary><CommandBox command={command} provider={p.id} kind="install" label={window.VellumI18n.t("Open install in Terminal")}/></details>}
      </div>}
      {!missing && info.status !== 'ready' && info.sign_in_command && <div className="ss-setup-card">
        <div className="ss-setup-h"><Ic n="user" s={16}/><span><b><T>Sign in to</T> {p.n}</b><small><T>Finish the account sign-in in Terminal. Come back afterward and choose Check again.</T></small></span></div>
        <CommandBox command={info.sign_in_command} provider={p.id} kind="sign_in" label={window.VellumI18n.t("Open sign-in in Terminal")}/>
      </div>}
      {!missing && info.status === 'ready' && <p className="ss-ok-text"><T>Ready</T>{info.version ? ' · ' + info.version : ''}. Choose {p.n} <T>for a bot in its Model settings.</T></p>}
      <p className="ss-hint"><T>Install and sign in on the computer running Vellum, as the same user. Then choose Check again. No app restart needed.</T></p>
      {missing && <p className="ss-hint"><T>Already installed but still not detected? Expand CLI path and updates below and use Set CLI to choose the executable.</T></p>}
      <div className="ss-inline"><button type="button" className="ss-link strong" disabled={checking} onClick={check}>{checking ? 'Checking…' : 'Check again'}</button></div>
      <a className="ss-guide" href={info.docs} target="_blank" rel="noreferrer"><Ic n="right" s={13}/><T>View setup guide</T></a>
      <CliPath provider={p.id} info={info} onChanged={ai.loadClis}/>
    </div>;
  }

  function EngineSetup({p, ai}) {
    const ES = window.VellumUI.EnginesSettings || {};
    const e = (ai.engines || []).find(x => x.id === p.id);
    if (e && e.status !== 'missing' && ES.EngineCard) return <div className="ss-setup"><ES.EngineCard engine={e} onChanged={next => next && ai.setEngines(list => (list || []).map(x => x.id === next.id ? next : x))}/></div>;
    const command = ES.INSTALL?.[p.id];
    return <div className="ss-setup"><div className="ss-setup-card">
      <div className="ss-setup-h"><Ic n="download" s={16}/><span><b><T>Set up</T> {p.n}</b><small><T>Install the command-line app once, then sign in with your account. Models will appear here as soon as it’s ready.</T></small></span></div>
      <p className="ss-error">`{p.id}<T>` isn't installed, or isn't on this app's PATH.</T></p>
      {command && <CommandBox command={command}/>}
    </div>
      <p className="ss-hint"><T>Install and sign in on the computer running Vellum, as the same user. Then choose Check again. No app restart needed.</T></p>
      <button type="button" className="ss-link strong" onClick={() => ai.loadEngines(false)}><T>Check again</T></button></div>;
  }

  function OllamaSetup({ai}) {
    const n = ollamaModels(ai.ollama);
    return <div className="ss-setup"><p className="ss-hint">{ai.ollama?.running || n ? `Ollama is running${n ? ' with ' + n + (n === 1 ? ' model' : ' models') : ''}. Its models are in the model picker.` :
      'Ollama runs models on this computer or your network. No key needed. Install it from ollama.com, pull a model, then choose Check again.'}</p>
      <div className="ss-inline"><button type="button" className="ss-link strong" onClick={() => ai.all(false)}><T>Check again</T></button></div>
      <a className="ss-guide" href="https://ollama.com/download" target="_blank" rel="noreferrer"><Ic n="right" s={13}/><T>View setup guide</T></a></div>;
  }

  // One key: paste it and it saves and checks itself (provider.credential.configure, then ai.keys.check).
  const CHECK_TEXT = {works:'Works', rejected:'The provider rejected this key', unreachable:'Couldn’t reach the provider to check it', saved:'Saved'};
  function KeyField({entry, onChanged, go}) {
    const [value, setValue] = useState(''), [busy, setBusy] = useState(''), [msg, setMsg] = useState(''), [replacing, setReplacing] = useState(false);
    const check = () => act('ai.keys.check', {key:entry.id}).then(r => setMsg(r.message));
    const save = () => { setBusy('save'); setMsg(''); act('provider.credential.configure', {provider:entry.id, secret:value.trim()})
      .then(() => { setValue(''); setReplacing(false); return check(); }).then(onChanged).catch(err => setMsg(errorText(err))).finally(() => setBusy('')); };
    const clear = () => { setBusy('clear'); setMsg(''); act('provider.credential.configure', {provider:entry.id, clear:true})
      .then(() => act('ai.keys.check', {key:entry.id})).then(() => { setMsg('Cleared.'); onChanged(); }).catch(err => setMsg(errorText(err))).finally(() => setBusy('')); };
    const recheck = () => { setBusy('check'); check().then(onChanged).catch(err => setMsg(errorText(err))).finally(() => setBusy('')); };
    if (entry.kind === 'none') return <p className="ss-hint">{entry.purpose}</p>;
    if (entry.kind === 'elsewhere') return <div className="ss-inline"><span className="ss-dim"><T>Set up in</T> {entry.where === 'devices' ? 'Devices' : 'Desktops & browser'}</span>
      <button type="button" className="ss-link strong" onClick={() => go(entry.where)}><T>Open</T></button></div>;
    const state = entry.check?.state;
    return <div className="ss-keyfield">
      {entry.configured && !replacing ? <div className="ss-inline">
        <span className={'ss-saved ' + (state === 'rejected' ? 'bad' : state === 'works' ? 'good' : '')}>{entry.kind === 'url' ? 'Address saved' : 'Key saved'}{state ? ' · ' + CHECK_TEXT[state] : ''}</span>
        <Btn kind="ghost" disabled={!!busy} onClick={() => setReplacing(true)}><T>Replace</T></Btn>
        {entry.checkable && <Btn kind="ghost" disabled={!!busy} onClick={recheck}>{busy === 'check' ? 'Checking…' : 'Check'}</Btn>}
        <Btn kind="ghost" disabled={!!busy} onClick={clear}>{busy === 'clear' ? 'Clearing…' : 'Clear'}</Btn>
      </div> : <div className="ss-inline">
        <input className="ss-input" data-key-input="" type={entry.kind === 'url' ? 'url' : 'password'} autoComplete="off" spellCheck={false}
          placeholder={entry.kind === 'url' ? 'http://localhost:1234' : 'Paste key'} aria-label={entry.label} value={value}
          onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && value.trim()) save(); }}/>
        <Btn kind="primary" disabled={!value.trim() || !!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save'}</Btn>
        {replacing && <Btn kind="ghost" onClick={() => { setReplacing(false); setValue(''); }}><T>Cancel</T></Btn>}
      </div>}
      {msg && <p className="ss-hint" role="status">{msg}</p>}
    </div>;
  }

  function KeyRows({rows, onChanged, go}) {
    return rows.map(entry => <div key={entry.id} className="ss-keyrow" data-key-row={entry.id}>
      <div className="ss-row"><Logo src={entry.logo} n={entry.kind === 'elsewhere' ? 'monitor' : 'lock'}/>
        <span className="ss-row-t"><b>{entry.label}</b><small>{entry.purpose}</small></span>
        {entry.configured && <span className="ss-connected"><i className="ss-ok"/><T>Connected</T></span>}</div>
      <div className="ss-keybody"><KeyField entry={entry} onChanged={onChanged} go={go}/></div>
    </div>);
  }

  // Other services: OpenMausBot's key sections, each folding open with how many are connected.
  function KeySections({ai, go, exclude = ['ai']}) {
    const sections = (ai.keys?.sections || []).filter(s => !exclude.includes(s.id));
    const rowsFor = id => (ai.keys?.keys || []).filter(k => k.section === id);
    const connected = id => rowsFor(id).filter(k => k.configured).length;
    const [open, setOpen] = useState(() => new Set());
    useEffect(() => { if (ai.keys) setOpen(new Set(sections.filter(s => connected(s.id) > 0).map(s => s.id))); }, [!!ai.keys]);
    if (!ai.keys) return <div className="ss-row"><span className="ss-dim"><T>Loading…</T></span></div>;
    const toggle = id => setOpen(cur => { const next = new Set(cur); next.has(id) ? next.delete(id) : next.add(id); return next; });
    return sections.map(s => <div key={s.id} className="ss-fold" data-keys-section={s.id}>
      <button type="button" className="ss-row click" aria-expanded={open.has(s.id)} onClick={() => toggle(s.id)}>
        <span className="ss-row-t"><b>{s.title}</b><small>{s.purpose}</small></span>
        {connected(s.id) > 0 && <span className="ss-v">{connected(s.id)} <T>connected</T></span>}
        <Ic n="right" s={14} className={'ss-chev' + (open.has(s.id) ? ' open' : '')}/></button>
      {open.has(s.id) && <div className="ss-fold-body"><KeyRows rows={rowsFor(s.id)} onChanged={ai.loadKeys} go={go}/></div>}
    </div>);
  }

  function AiPage({advanced, go}) {
    const ai = useAi();
    const [open, setOpen] = useState(null), [more, setMore] = useState(false), [checking, setChecking] = useState(false), [keysOpen, setKeysOpen] = useState(advanced);
    const sectionCount = (ai.keys?.sections || []).filter(s => s.id !== 'ai').length || 5;
    const check = () => { setChecking(true); ai.all(true).finally(() => setChecking(false)); };
    const panel = p => p.kind === 'engine' ? <EngineSetup p={p} ai={ai}/> : p.kind === 'cli' ? <CliSetup p={p} ai={ai}/>
      : p.kind === 'local' ? <OllamaSetup ai={ai}/> : <div className="ss-setup"><KeyRows rows={[keyRow(ai, p.key)].filter(Boolean)} onChanged={ai.loadKeys} go={go}/></div>;
    const moreRows = MORE_PROVIDERS.map(([id, n, logo]) => ({id, n, logo, entry:keyRow(ai, MORE_KEY[id] || id)})).filter(r => r.entry);
    const keysBlock = <div className="ss-group-card"><KeySections ai={ai} go={go}/></div>;
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("AI")} forComputer/>
      <h2 className="ss-sec"><T>Providers</T><span className="ss-sec-act"><button type="button" className="ss-link" disabled={checking} onClick={check}>{checking ? 'Checking…' : 'Check again'}</button></span></h2>
      <div className="ss-group-card">
        {PROVIDERS.map(p => { const st = providerStatus(p, ai), isOpen = open === p.id;
          return <div key={p.id} className={'ss-prov' + (isOpen ? ' open' : '')}>
            <Row icon={<Logo src={p.logo}/>} title={p.n} sub={<>{st.ready && <i className="ss-ok"/>}{st.attention && <i className="ss-ok warn"/>}{st.text}{st.update && <span className="ss-warn"> <T>· Update available</T></span>}</>}>
              <Btn onClick={() => setOpen(isOpen ? null : p.id)}>{isOpen ? 'Close' : st.ready ? 'Manage' : 'Set up'}</Btn></Row>
            {isOpen && panel(p)}
          </div>; })}
        <button type="button" className="ss-row click" aria-expanded={more} onClick={() => setMore(!more)}><span className="ss-row-t"><b><T>More providers</T></b></span>
          <span className="ss-v">{moreRows.length}</span><Ic n="right" s={14} className={'ss-chev' + (more ? ' open' : '')}/></button>
        {more && <div className="ss-fold-body"><KeyRows rows={moreRows.map(r => ({...r.entry, label:r.n, logo:r.logo || r.entry.logo}))} onChanged={ai.loadKeys} go={go}/></div>}
      </div>
      {advanced ? <>
        <h2 className="ss-sec"><T>Other services</T></h2>
        <p className="ss-note"><T>Keys for voices, computers, apps and helpers, beyond your main models.</T></p>
        {keysBlock}
      </> : <div className="ss-group-card">
        <button type="button" className="ss-row click" aria-expanded={keysOpen} onClick={() => setKeysOpen(!keysOpen)}>
          <span className="ss-row-t"><b><T>Other services</T></b><small><T>Keys for voices, computers, apps and helpers, beyond your main models.</T></small></span>
          <span className="ss-v">{sectionCount}</span><Ic n="right" s={14} className={'ss-chev' + (keysOpen ? ' open' : '')}/></button>
        {keysOpen && <div className="ss-fold-body"><KeySections ai={ai} go={go}/></div>}
      </div>}
      <Group title={window.VellumI18n.t("Backup model")} adv advanced={advanced}>
        <Row title={window.VellumI18n.t("Automatic recovery")} sub="If a provider fails before it starts, try a backup once."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Routing and extraction")} adv advanced={advanced}>
        <Row title={window.VellumI18n.t("Decision model")} sub="The small model that routes and extracts."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Images")} adv advanced={advanced}>
        <Row title={window.VellumI18n.t("Image generation")}><Soon/></Row>
      </Group>
    </div>;
  }

  // ---------- You and your bots, after OpenMausBot's Bots page ----------
  function ProfilePhoto() {
    const [place, save] = usePlace(), [error, track] = useSaved();
    const photo = place?.profile?.photo, name = place?.profile?.name || '';
    const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';
    const pick = () => choose('image/png,image/jpeg,image/webp', file => track(pictureFrom(file, 256, true).then(url => save('profile', {photo:url}))));
    return <div className="ss-photo">{photo ? <img src={photo} alt=""/> : <span className="ss-avatar">{initials}</span>}
      <Btn kind="ghost" onClick={pick}>{photo ? 'Change photo' : 'Choose photo'}</Btn>{photo && <Btn kind="ghost" onClick={() => track(save('profile', {photo:''}))}><T>Remove</T></Btn>}<Problem text={error}/></div>;
  }
  function BotsPage({advanced}) {
    const roster = Bots().useBotRoster();
    const [error, setError] = useState('');
    const paused = roster.bots.filter(b => b.paused);
    const run = promise => promise.then(() => setError('')).catch(err => setError(errorText(err)));
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("You and your bots")} forComputer sub="What bots on This computer know about you, and settings for all of them."/>
      {paused.length > 0 && <Group title={window.VellumI18n.t("Paused bots")} note={window.VellumI18n.t("A paused bot doesn’t answer or run its routines until you resume it.")}>
        {paused.map(bot => <Row key={bot.id} title={bot.name} sub="Paused"><Btn kind="ghost" onClick={() => run(roster.update(bot.id, {paused:false}))}><T>Resume</T></Btn></Row>)}
        {paused.length > 1 && <Row title={window.VellumI18n.t("Every paused bot")}><Btn kind="ghost" onClick={() => run(roster.pauseAll(false))}><T>Resume all</T></Btn></Row>}
      </Group>}
      <h2 className="ss-sec"><T>About you</T></h2>
      <div className="ss-group-card ss-card-pad">
        <ProfilePhoto/>
        <PText section="profile" k="name" label={window.VellumI18n.t("Your name")} placeholder={window.VellumI18n.t("Your name")}/>
        <PText section="profile" k="email" label={window.VellumI18n.t("Email")} placeholder={window.VellumI18n.t("you@example.com")} type="email"/>
        <PText section="profile" k="aboutMe" label={window.VellumI18n.t("About me")} placeholder={window.VellumI18n.t("Shared with every bot in private and group chats. Saved automatically.")} multiline rows={5}/>
        <PText section="profile" k="rules" label={window.VellumI18n.t("Rules for every bot")} placeholder={window.VellumI18n.t("Every bot follows these. A bot's own instructions win where they differ.")} multiline rows={4}/>
      </div>
      <p className="ss-foot"><T>Every bot on This computer reads these before it answers.</T></p>
      <Group title={window.VellumI18n.t("New bots")}>
        <Row title={window.VellumI18n.t("Effort for new bots")} sub="How hard a new bot thinks from its first message. A bot can change its own level.">
          <PSelect section="newBots" k="effort" label={window.VellumI18n.t("Effort for new bots")} options={[[null, 'Provider default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]}/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Teammates on other servers")} adv advanced={advanced}>
        <Row title={window.VellumI18n.t("No teammates on other servers yet.")}/>
        <Row title={window.VellumI18n.t("Add a teammate")} sub="A bot on another server that your bots may hand work to. Vellum bots can’t reach other servers yet."><Btn kind="ghost" disabled><T>Add</T></Btn></Row>
      </Group>
      <Group title={window.VellumI18n.t("Limits")} adv advanced={advanced}>
        <Row title={window.VellumI18n.t("Stop a group turn after")} sub="A group conversation stops when no bot makes progress for this long."><PNumber section="limits" k="groupTurnMinutes" label={window.VellumI18n.t("Stop a group turn after")}/></Row>
        <Row title={window.VellumI18n.t("Tool time limit")} sub="How long one app tool may run before it is stopped."><PNumber section="limits" k="toolMinutes" label={window.VellumI18n.t("Tool time limit")}/></Row>
        <Row title={window.VellumI18n.t("Parallel threads")} sub="How many of a bot's threads can run at once. Extra messages wait for a free slot.">
          <PSelect section="limits" k="parallel" label={window.VellumI18n.t("Parallel threads")} options={[1, 2, 3, 4, 5, 6, 8, 10, 12, 16].map(n => [n, String(n)])}/></Row>
        <Row title={window.VellumI18n.t("Keep prompt cache warm")} sub="Keeps long threads quick to answer after a pause. Each ping counts toward usage."><Soon/></Row>
        <Row title={window.VellumI18n.t("Lead bot can change teammates' skills")} sub="When the lead bot (Chief of Staff) turns its teammates' skills on or off. Ask me first shows you a card every time."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Early features")} adv advanced={advanced} note={window.VellumI18n.t("Early features may change while we test them.")}>
        <Row title={<><T>Bots may write their own skills</T> <span className="ss-adv"><T>Early</T></span></>} sub="Save a verification run as a skill, or ask a bot to make one. Each change shows in the chat with Undo."><Soon/></Row>
        <Row title={<><T>Learn skills automatically</T> <span className="ss-adv"><T>Early</T></span></>} sub="After enough steps, a bot reviews the conversation and may improve its own skills. It uses the bot's AI."><Soon/></Row>
        <Row title={<><T>Watch and take over the USB phone</T> <span className="ss-adv"><T>Early</T></span></>} sub="Shows the bots' USB Android phone live in the Screen panel and lets you take it over."><Soon/></Row>
      </Group>
      <Problem text={error}/>
    </div>;
  }

  const DESKTOP_STATE = {on:'Running', stopped:'Stopped', off:'Not made yet', building:'Being made…'};
  function DesktopsPage({advanced}) {
    const roster = Bots().useBotRoster();
    const [status, setStatus] = useState({}), [busy, setBusy] = useState(''), [error, setError] = useState('');
    const api = window.VellumApi?.botComputers;
    const load = id => api?.status(id).then(s => setStatus(all => ({...all, [id]:s}))).catch(() => setStatus(all => ({...all, [id]:{state:'unavailable'}})));
    useEffect(() => { roster.bots.forEach(bot => load(bot.id)); }, [roster.bots.map(b => b.id).join()]);
    const act = (id, verb) => { setBusy(id); setError(''); api[verb](id).then(() => load(id)).catch(err => setError(String(err?.detail?.message || err?.message || err))).finally(() => setBusy('')); };
    const engine = Object.values(status)[0];
    const engineText = !engine ? 'Checking…' : engine.engine === 'running' ? 'Ready' : engine.engine === 'installing' ? 'Setting up…' : 'Not set up';
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Desktops & browser")} sub="Where your bots open websites and use apps."/>
      <Group title={window.VellumI18n.t("Browser")}>
        <Row title={window.VellumI18n.t("Built-in browser")} sub="Ready. Bots browse in their own browser you can watch and take over; sign-ins stay separate from yours."><span className="ss-v"><T>On</T></span></Row>
        <Row title={window.VellumI18n.t("Close unused browsers after")} sub="An unused bot browser closes after this."><Soon/></Row>
        <Row title={window.VellumI18n.t("SOCKS5 proxy")} sub="Optional, unauthenticated SOCKS5 proxy for public websites in the built-in browser."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Desktops")}>
        <Row title={window.VellumI18n.t("Private desktops")} sub="Your bots get their own desktop on this computer, kept apart from yours (WSL2 + Podman on Windows)."><span className="ss-v">{engineText}</span></Row>
        {roster.bots.map(bot => { const s = status[bot.id], state = s?.state;
          return <Row key={bot.id} title={bot.name} sub={!s ? 'Checking…' : DESKTOP_STATE[state] || 'Unavailable'}>
            {s && s.engine === 'running' && <Btn kind="ghost" disabled={busy === bot.id} onClick={() => act(bot.id, state === 'on' ? 'stop' : 'start')}>{busy === bot.id ? '…' : state === 'on' ? 'Stop' : 'Start'}</Btn>}</Row>; })}
        <Row title={window.VellumI18n.t("Cloud desktops")} sub="Your bots get a desktop online, so nothing runs on this computer."><Soon/></Row>
        <Row title={window.VellumI18n.t("Your own servers")} sub="A Linux server of yours, reached over SSH."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Automation")} adv advanced={advanced}>
        <Row title={window.VellumI18n.t("Repeat computer tasks without AI")} sub="Saved steps replay without spending tokens."><Soon/></Row>
      </Group>
      {error && <p className="bm-error" role="alert">{error}</p>}
    </div>;
  }

  function VaultPage({go}) {
    const [said, setSaid] = useState('');
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Vault")} forComputer sub="Passwords and logins your bots can use."/>
      <Group title={window.VellumI18n.t("Saved logins and secrets")} action={<Btn kind="ghost" onClick={() => setSaid('Vellum’s bots can’t use saved logins yet. Sign in to a site in a bot’s own browser instead; the sign-in stays in that browser.')}><T>Add</T></Btn>}>
        <Row title={window.VellumI18n.t("Nothing saved yet.")}/>
      </Group>
      <p className="ss-foot"><T>Bots get passwords typed into the page, never as text.</T></p>
      {said && <p className="ss-note" role="status">{said}</p>}
      <Group title={window.VellumI18n.t("More")}>
        <Row title={window.VellumI18n.t("AI and app keys")} sub="Keys Vellum uses itself are in AI › Other services." onClick={() => go('ai')}><Chevron/></Row>
        <Row title={window.VellumI18n.t("Connect a password manager")} sub="Let bots use logins from your password manager's vaults."><Soon/></Row>
        <Row title={window.VellumI18n.t("Bitwarden")} sub="Let bots use logins and secrets from a Bitwarden account."><Soon/></Row>
      </Group>
    </div>;
  }

  // ---------- Spending, from the turns Vellum recorded on This computer ----------
  const money = n => '$' + (n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(2));
  const tokensText = n => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M tokens' : n >= 1e3 ? Math.round(n / 1e3) + 'k tokens' : n + ' tokens';
  function SpendChart({daily, metric}) {
    const w = 560, h = 150, pad = 4, values = daily.map(d => d[metric]), max = Math.max(...values, metric === 'cost' ? 0.01 : 1);
    const x = i => pad + i * (w - 2 * pad) / Math.max(1, daily.length - 1), y = v => h - pad - (v / max) * (h - 2 * pad);
    const line = values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
    const label = d => new Date(d + 'T00:00:00').toLocaleDateString(undefined, {month:'short', day:'numeric'}).toUpperCase();
    return <div className="ss-chart"><svg viewBox={'0 0 ' + w + ' ' + h} preserveAspectRatio="none" role="img" aria-label={'Daily ' + (metric === 'cost' ? 'spend' : 'tokens')}>
        <path d={line + ' L' + x(values.length - 1) + ' ' + (h - pad) + ' L' + x(0) + ' ' + (h - pad) + ' Z'} className="ss-chart-fill"/><path d={line} className="ss-chart-line"/></svg>
      <div className="ss-chart-x">{[0, Math.floor(daily.length / 2), daily.length - 1].map(i => daily[i] && <span key={i}>{label(daily[i].date)}</span>)}</div></div>;
  }
  function SpendingPage() {
    const [days, setDays] = useState(30), [metric, setMetric] = useState('cost'), [data, setData] = useState(null), [error, setError] = useState('');
    useEffect(() => { setData(null); window.VellumApi?.botsPlace?.spending(days).then(d => { setData(d); setError(''); }).catch(err => setError(errorText(err))); }, [days]);
    const csv = () => { const url = window.VellumApi?.botsPlace?.spendingCsvUrl(days); if (url) { const a = document.createElement('a'); a.href = url; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); } };
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Spending")} forComputer/>
      <div className="ss-tabs-row"><span className="ss-actions"><Pick label={window.VellumI18n.t("Period")} value={days} onChange={setDays} options={[[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days']]}/>
        <span className="ss-seg">{[['cost', 'Spend'], ['tokens', 'Tokens']].map(([id, label]) => <button key={id} type="button" className={metric === id ? 'on' : ''} aria-pressed={metric === id} onClick={() => setMetric(id)}>{label}</button>)}</span></span>
        <Btn kind="ghost" onClick={csv}><T>Export CSV</T></Btn></div>
      <Problem text={error}/>
      <div className="ss-group-card ss-card-pad">
        {!data ? <p className="ss-dim"><T>Adding it up…</T></p> : <>
          <small className="ss-dim">{metric === 'cost' ? 'Total spend' : 'Total tokens'}</small>
          <div className="ss-big">{metric === 'cost' ? money(data.cost) : tokensText(data.tokens).replace(' tokens', '')}</div>
          <small className="ss-dim">{data.turns} <T>turns ·</T> {data.days} <T>days</T>{metric === 'cost' ? ' · ' + tokensText(data.tokens) : ''}</small>
          <div className="ss-providers">{data.providers.length ? data.providers.map(p => <div key={p.provider} className="ss-prov-row"><span className="ss-dot" data-p={p.provider}/>
            <span className="ss-row-t"><b>{p.provider}</b><small>{p.turns} <T>turns ·</T> {tokensText(p.tokens)}{p.cost === 0 && p.tokens ? ' · not billed by Vellum' : ''}</small></span>
            <span className="ss-v">{metric === 'cost' ? money(p.cost) : tokensText(p.tokens)}</span></div>) : <p className="ss-dim"><T>Nothing counted in this period.</T></p>}</div>
          <h3 className="ss-sub-h"><T>Daily</T> {metric === 'cost' ? 'spend' : 'tokens'}</h3>
          <SpendChart daily={data.daily} metric={metric}/>
        </>}
      </div>
      <p className="ss-foot"><T>Counted from every reply on This computer. Accounts you sign in to (Claude, Codex) bill on their own plans, so their turns show as $0.</T></p>
    </div>;
  }

  // ---------- Import & export ----------
  function PasswordDialog({title, action, onClose, onSubmit, file}) {
    const [password, setPassword] = useState(''), [again, setAgain] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const making = !file;
    const go = () => { if (making && password !== again) { setError('The passwords don’t match.'); return; } setBusy(true); setError('');
      onSubmit(password).then(onClose).catch(err => { setError(errorText(err)); setBusy(false); }); };
    return <div className="ss-dialog-scrim" onClick={e => e.target === e.currentTarget && !busy && onClose()}><div className="ss-dialog" role="dialog" aria-label={title}>
      <div className="ss-dialog-h"><b>{title}</b></div>
      <p className="ss-note">{making ? 'Choose a password. You need it to bring this backup back; Vellum can’t open it without it. Saved logins are not included.' : 'Type the password this backup was made with. What is here now is kept beside it first.'}</p>
      <input className="ss-input" type="password" autoFocus aria-label={window.VellumI18n.t("Password")} placeholder={window.VellumI18n.t("Password")} value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => e.key === 'Enter' && !making && go()}/>
      {making && <input className="ss-input" type="password" aria-label={window.VellumI18n.t("Password again")} placeholder={window.VellumI18n.t("Password again")} value={again} onChange={e => setAgain(e.target.value)} onKeyDown={e => e.key === 'Enter' && go()}/>}
      <Problem text={error}/>
      <div className="ss-dialog-f"><Btn kind="ghost" disabled={busy} onClick={onClose}><T>Cancel</T></Btn><Btn kind="primary" disabled={busy || password.length < (making ? 8 : 1)} onClick={go}>{busy ? 'Working…' : action}</Btn></div>
    </div></div>;
  }
  function TransferPage({go}) {
    const [dialog, setDialog] = useState(null), [done, setDone] = useState('');
    const api = window.VellumApi?.botsPlace;
    const exportIt = password => api.backup(password).then(blob => { const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = 'vellum-bots-' + new Date().toISOString().slice(0, 10) + '.vellumbackup'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
      setDone('Backup saved to your Downloads. Keep the password somewhere safe.'); });
    const importIt = file => password => api.restore(file, password).then(r => { setDone('Brought back ' + r.restored + ' files. Reopen Bots to see them; what was here before is kept in ' + r.keptAt + '.'); window.dispatchEvent(new Event('vellum-bots-changed')); });
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Import & export")} forComputer/>
      <Group title={window.VellumI18n.t("Bring things in")}>
        <Row icon={<Logo src="grok.svg"/>} title={window.VellumI18n.t("Move from Grok Bot")} sub="Bring a bot over with its skills, routines, memories, apps and chats."><Soon/></Row>
        <Row title={window.VellumI18n.t("From your AI apps")} sub="Skills and tools from other AI apps on this computer. Tools arrive switched off."><Soon/></Row>
        <Row title={window.VellumI18n.t("Import backup")} sub="Bring back bots and conversations from a backup file."><Btn kind="ghost" onClick={() => choose('.vellumbackup,application/octet-stream', file => setDialog({file}))}><T>Choose file…</T></Btn></Row>
      </Group>
      <Group title={window.VellumI18n.t("Take things out")}>
        <Row title={window.VellumI18n.t("Export full backup")} sub="Password-protected. Your bots, their settings, memory, routines, group chats and files. Saved logins are not included."><Btn kind="ghost" onClick={() => setDialog({})}><T>Export…</T></Btn></Row>
      </Group>
      {done && <p className="ss-note" role="status">{done}</p>}
      {dialog && <PasswordDialog title={dialog.file ? 'Import backup' : 'Export full backup'} action={dialog.file ? 'Bring it back' : 'Export'} file={dialog.file}
        onClose={() => setDialog(null)} onSubmit={dialog.file ? importIt(dialog.file) : exportIt}/>}
    </div>;
  }

  function DataPage({advanced}) {
    const [files, setFiles] = useState(null);
    useEffect(() => { window.VellumApi?.botsPlace?.files().then(setFiles).catch(() => setFiles(null)); }, []);
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Data")} forComputer/>
      <Group title={window.VellumI18n.t("Storage")}>
        <Row title={window.VellumI18n.t("Bots' files")} sub={files ? sizeText(files.bytes) + ' in ' + files.files + ' files your bots keep on this computer' : 'Adding it up…'}/>
      </Group>
      {advanced && <Group title={window.VellumI18n.t("Event log cleanup")} note={window.VellumI18n.t("Routine run logs. Routines and their chats stay.")}>
        <Row title={window.VellumI18n.t("Delete old event logs")} sub="Remove the logs of runs that finished more than 30 days ago."><PSwitch section="data" k="deleteOldLogs" label={window.VellumI18n.t("Delete old event logs")}/></Row>
        <Row title={window.VellumI18n.t("Limit each event log")} sub="Keep the newest 50 run logs of each routine."><PSwitch section="data" k="limitLogs" label={window.VellumI18n.t("Limit each event log")}/></Row>
      </Group>}
    </div>;
  }

  function FeaturesPage({advanced}) {
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Features")} forComputer/>
      <div className="ss-group-card">
        <Row title={window.VellumI18n.t("Skill Burger")} sub="Save a bot's run as steps you can run again"><Soon/></Row>
        <Row title={window.VellumI18n.t("Thread tabs")} sub="Show a bot's threads as tabs above the chat"><Soon/></Row>
        <Row title={window.VellumI18n.t("Suggested replies")} sub="After a bot replies, suggest what you might say next. The bot's own AI writes it with its smallest model, which uses a little of your plan or API credit."><Soon/></Row>
        {advanced && <Row title={window.VellumI18n.t("Skills library")} sub="Show the Skills section in Settings, where you can browse, import and assign skills to bots"><Soon/></Row>}
      </div>
    </div>;
  }

  // ---------- Your account ----------
  function AccountPage({profile, go}) {
    const [place] = usePlace();
    const signedIn = !!profile?.email;
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Your account")} sub="Your Vellum account"/>
      <div className="ss-group-card"><Row title={window.VellumI18n.t("Your name, photo and about you")} onClick={() => go('bots')}><Chevron text={place?.profile?.name || 'You'}/></Row></div>
      <Group title={window.VellumI18n.t("Vellum account")}>
        <Row icon={<span className="ss-row-ic"><Ic n="user" s={15}/></span>} title={signedIn ? (profile.displayName || profile.email) : 'Not signed in'} sub={signedIn ? profile.email : 'Bots run on this computer without an account.'}/>
      </Group>
      <Group title={window.VellumI18n.t("Organization")}><Row title={window.VellumI18n.t("Sign in with your organization")} sub="Sign in with your work email in your browser."><Soon/></Row></Group>
    </div>;
  }
  function PlanPage() {
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Plan & billing")} sub="Your Vellum account"/>
      <Group title={window.VellumI18n.t("Plan")}><Row title={window.VellumI18n.t("No plan needed")} sub="Vellum is free: your bots run on this computer with your own AI accounts and keys."/></Group>
    </div>;
  }

  // ---------- This app ----------
  const NOTIFY_DEVICE_KEY = 'vellum-notify-on-device';
  function useLoginItem() {
    const desktop = window.VellumDesktop?.invoke;
    const [on, setOn] = useState(null), [error, setError] = useState('');
    useEffect(() => { if (desktop) window.VellumDesktop.invoke('login_item', {}).then(r => setOn(!!r.openAtLogin)).catch(() => setOn(null)); }, []);
    const set = next => window.VellumDesktop.invoke('login_item', {open:next}).then(r => { setOn(!!r.openAtLogin); setError(''); }).catch(err => setError(errorText(err)));
    return {available:!!desktop, on, set, error};
  }
  function UpdatesGroup() {
    const updates = window.VellumDesktop?.updates;
    const [state, setState] = useState(null);
    useEffect(() => { if (!updates) return; updates.get().then(setState).catch(() => {}); return updates.subscribe?.(setState); }, []);
    const ready = state?.status === 'ready' || state?.available;
    return <Group title={window.VellumI18n.t("Updates")}>
      <Row title={updates ? (ready ? 'An update is ready' : state?.status === 'installing' ? 'Installing the update…' : 'You’re on the latest version') : 'Updates come with the desktop app'}
        sub={updates ? (ready ? 'Install it now; Vellum restarts on its own.' : 'Vellum checks on its own and shows Update available in the rail.') : 'This window isn’t the desktop app.'}>
        {ready && <Btn kind="primary" onClick={() => updates.install()}><T>Install and restart</T></Btn>}</Row>
    </Group>;
  }
  function NotificationRows() {
    const [onDevice, setOnDevice] = Bots().useStored(NOTIFY_DEVICE_KEY, true);
    const test = () => window.VellumNotify?.push({title:'Notifications are on', body:'This is how Vellum tells you a bot finished or needs you.', kind:'info', native:'always'});
    return <>
      <Row title={window.VellumI18n.t("Notifications are on")} sub="Send a test to see one now."><Btn kind="ghost" onClick={test}><T>Send a test</T></Btn></Row>
      <Row title={window.VellumI18n.t("Notifications on this device")} sub="Only while the app is open. Questions, approvals and warnings always show."><Switch on={onDevice} onChange={setOnDevice} label={window.VellumI18n.t("Notifications on this device")}/></Row>
    </>;
  }
  function AppPage({advanced, onShortcuts}) {
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("This app")} sub="Vellum on this device · Updates, language, notifications and help. Looks are in Appearance."/>
      <UpdatesGroup/>
      {!advanced && <Group title={window.VellumI18n.t("Language and notifications")}>
        <Row title={window.VellumI18n.t("Language")}><Pick label={window.VellumI18n.t("Language")} value="en" onChange={() => {}} options={[['en', 'English']]}/></Row>
        <NotificationRows/>
      </Group>}
      <Group title={window.VellumI18n.t("Your computers")} note={window.VellumI18n.t("Switching places doesn't move your bots or conversations.")}>
        <Row icon={<span className="ss-row-ic"><Ic n="laptop" s={15}/></span>} title={window.VellumI18n.t("This computer")} sub="Local bots and conversations"><span className="ss-v"><T>Current</T></span></Row>
        <Row title={window.VellumI18n.t("Connect to another computer")} sub="Vellum can’t open bots on another computer yet."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Help")}>
        <Row title={window.VellumI18n.t("Keyboard shortcuts")} onClick={onShortcuts}><Chevron/></Row>
        <Row title={window.VellumI18n.t("About Vellum")} sub="Bots mode layout and settings adapted from OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors)."/>
      </Group>
    </div>;
  }
  function GeneralPage() {
    const login = useLoginItem();
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("General")} sub="Vellum on this device"/>
      <Group title={window.VellumI18n.t("Language and typing")}>
        <Row title={window.VellumI18n.t("Language")}><Pick label={window.VellumI18n.t("Language")} value="en" onChange={() => {}} options={[['en', 'English']]}/></Row>
        <Row title={window.VellumI18n.t("Send messages with")} sub="Pick Shift+Enter or Ctrl+Enter if Enter confirms typed text, as in Japanese input."><Soon/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Notifications")}><NotificationRows/>
        <Row title={window.VellumI18n.t("Notification sounds")} sub="Plays a sound when a bot finishes or needs you."><Soon/></Row></Group>
      <p className="ss-foot"><T>Away emails: This computer › You and your bots</T></p>
      <Group title={window.VellumI18n.t("Startup")}><Row title={window.VellumI18n.t("Open at login")} sub={login.available ? 'Starts when you sign in, so your bots are ready.' : 'Needs the desktop app.'}>
        {login.available ? <Switch on={!!login.on} onChange={login.set} label={window.VellumI18n.t("Open at login")}/> : <Soon text="Desktop app only"/>}</Row><Problem text={login.error}/></Group>
    </div>;
  }
  function AppearancePage({theme, onTheme, advanced}) {
    const [themes, setThemes] = useState(false);
    const skins = window.VellumUI.AppThemeSkins?.list?.() || [];
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Appearance")} sub="Vellum on this device"/>
      <Group title={window.VellumI18n.t("Look")}>
        <Row title={window.VellumI18n.t("Light or dark")}>{onTheme && <span className="ss-seg">{[['light', 'Light'], ['dark', 'Dark']].map(([id, label]) =>
          <button key={id} type="button" className={theme === id ? 'on' : ''} aria-pressed={theme === id} onClick={() => theme !== id && onTheme(id)}>{label}</button>)}</span>}</Row>
        <Row title={window.VellumI18n.t("Theme")} sub="Color themes for the whole app."><Btn kind="ghost" onClick={() => setThemes(!themes)}>{themes ? 'Hide themes' : 'Browse themes'}</Btn></Row>
        {themes && <div className="ss-row block"><small className="ss-hint">{skins.length ? 'Pick a theme.' : 'Themes are in Vellum mode Settings › Appearance for now.'}</small></div>}
        <Row title={window.VellumI18n.t("Use the bot's color for my messages")}><Soon/></Row>
        <Row title={window.VellumI18n.t("Sidebar color")}><SidebarColor custom={false}/></Row>
      </Group>
      <Group title={window.VellumI18n.t("Chat")}>
        <Row title={window.VellumI18n.t("Tool calls")} sub="Show each tool a bot runs in the chat. Errors always show."><Soon/></Row>
        <Row title={window.VellumI18n.t("Chat width")}><Soon/></Row>
      </Group>
    </div>;
  }
  function PrivacyPage() {
    return <div className="ss-page">
      <Head title={window.VellumI18n.t("Privacy")} sub="Vellum on this device"/>
      <Group title={window.VellumI18n.t("Privacy")}>
        <Row icon={<span className="ss-row-ic"><Ic n="lock" s={15}/></span>} title={window.VellumI18n.t("Off the grid")} sub="Vellum sends nothing about you or how you use it: no usage data, no daily check-in. Only the AI providers and apps you set up see what your bots send them."><span className="ss-v"><T>Always</T></span></Row>
      </Group>
    </div>;
  }

  function Results({query, go, advanced}) {
    const q = query.trim().toLowerCase();
    const hits = INDEX.filter(([page, title, section]) => [title, section, labelOf(page)].some(w => w && w.toLowerCase().includes(q)));
    return <div className="ss-page">
      <div className="ss-h"><h1><T>Settings</T></h1><p><T>Results for “</T>{query}”</p></div>
      {hits.length ? <div className="ss-group-card">{hits.map(([page, title, section, adv]) => <Row key={page + title} title={title}
        sub={labelOf(page) + (section ? ' › ' + section : '') + ((adv || advancedPage(page)) && !advanced ? ' · Advanced' : '')} onClick={() => go(page, adv)}><Chevron/></Row>)}</div>
        : <p className="settings-search-empty" role="status"><T>Nothing matches “</T>{query}”</p>}
    </div>;
  }

  // ---------- the window ----------
  function BotsSettings({initialTab, onClose, profile, theme, onTheme, onConnectApps, onShortcuts}) {
    const [page, setPage] = useState(() => pageFor(initialTab));
    const [query, setQuery] = useState('');
    const [advanced, setAdvanced] = Bots().useStored(Bots().ADV_KEY, true);
    const roster = Bots().useBotRoster();
    useTint();
    useEffect(() => { if (!advanced && advancedPage(page)) setPage('overview'); }, [advanced, page]);
    useEffect(() => { const onKey = e => { if (e.key === 'Escape' && !document.querySelector('.ss-dialog')) onClose?.(); }; window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey); }, [onClose]);
    const go = (next, adv) => { if ((adv || advancedPage(next)) && !advanced) setAdvanced(true); setPage(next); setQuery(''); };
    const subFor = g => g.page === 'overview' ? (roster.bots.length === 1 ? '1 bot' : roster.bots.length + ' bots') : g.page === 'account' ? (profile?.displayName || 'Not signed in') : 'Updates with the app';
    const searching = !!query.trim();
    const props = {advanced, profile, go, roster};
    const body = searching ? <Results query={query} go={go} advanced={advanced}/>
      : page === 'devices' ? <Devices {...props}/> : page === 'ai' ? <AiPage {...props}/> : page === 'bots' ? <BotsPage {...props}/>
      : page === 'desktops' ? <DesktopsPage {...props}/> : page === 'vault' ? <VaultPage {...props}/> : page === 'usage' ? <SpendingPage/>
      : page === 'transfer' ? <TransferPage {...props}/> : page === 'data' ? <DataPage {...props}/> : page === 'features' ? <FeaturesPage {...props}/>
      : page === 'account' ? <AccountPage {...props}/> : page === 'plan' ? <PlanPage/>
      : page === 'app' ? <AppPage advanced={advanced} onShortcuts={onShortcuts}/> : page === 'general' ? <GeneralPage/>
      : page === 'appearance' ? <AppearancePage theme={theme} onTheme={onTheme} advanced={advanced}/> : page === 'privacy' ? <PrivacyPage/>
      : <Overview {...props} onConnectApps={onConnectApps}/>;
    // A click on the dimmed app around the window closes Settings, as in OpenMausBot.
    return <><div className="ss-scrim" aria-hidden="true" onMouseDown={e => { if (e.button === 0 && !document.querySelector('.ss-dialog')) onClose?.(); }}/>
    <section className="settings-page mb-settings" aria-label={window.VellumI18n.t("Settings")} data-ui-reference="settings">
      <div className="set-nav">
        <label className="settings-search ss-search"><Ic n="search" s={15}/><input type="search" aria-label={window.VellumI18n.t("Search settings")} placeholder={window.VellumI18n.t("Search settings")} value={query} onChange={e => setQuery(e.target.value)}/><kbd>/</kbd></label>
        <nav aria-label={window.VellumI18n.t("Settings sections")}>{PAGES.map(g => <div className="ss-group" key={g.page}>
          <button type="button" className={'ss-owner' + (page === g.page && !searching ? ' on' : '')} aria-current={page === g.page && !searching ? 'page' : undefined} onClick={() => go(g.page)}>
            <span className="ss-owner-ic"><Ic n={g.icon} s={15}/></span><span><b>{g.owner}</b><small>{subFor(g)}</small></span></button>
          {g.items.filter(([, , , adv]) => advanced || !adv).map(([key, label, icon]) => <button type="button" key={key} className={'set-item ss-item' + (page === key && !searching ? ' on' : '')} aria-current={page === key && !searching ? 'page' : undefined} onClick={() => go(key)}>
            <span className="sb-ic"><Ic n={icon} s={16}/></span>{label}</button>)}
        </div>)}</nav>
        <div className="ss-adv-row" title={window.VellumI18n.t("More tools in the sidebar and every setting here.")}><span><T>Advanced mode</T></span><Switch on={advanced} onChange={setAdvanced} label={window.VellumI18n.t("Advanced mode")}/></div>
      </div>
      <div className="set-body">
        <button type="button" className="settings-back ss-close" aria-label={window.VellumI18n.t("Close settings")} title={window.VellumI18n.t("Close  Esc")} onClick={onClose}><Ic n="x" s={16}/></button>
        <div className="settings-content" key={page + (searching ? ':q' : '')}>{body}</div>
      </div>
    </section></>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.SettingsShell = {BotsSettings, TINT_KEY, HELPER_KEY, PAGES};
})();
