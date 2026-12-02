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
  const {useState, useEffect} = React;
  const Bots = () => window.VellumUI.Bots;
  const TINT_KEY = 'vellum-sidebar-tint', HELPER_KEY = 'vellum-bots-show-helper', BANNER_KEY = 'vellum-settings-grouped-seen', PREF_KEY = 'vellum-bots-settings-prefs';
  const TINTS = ['#3d7be0', '#14a38f', '#d6a12c', '#d9454d', '#9a6ad6'];
  const LATER = 'This needs the backend, which comes next.';

  // [id, label, icon, advancedOnly]; owner rows (overview/account/app) are pages too.
  const PAGES = [
    {owner:'This computer', page:'overview', icon:'laptop', items:[['devices', 'Devices', 'network'], ['ai', 'AI', 'sparkle'], ['bots', 'You and your bots', 'bot', true],
      ['desktops', 'Desktops & browser', 'monitor', true], ['vault', 'Vault', 'lock'], ['usage', 'Spending', 'coins'], ['transfer', 'Import & export', 'swap'],
      ['data', 'Data', 'archive', true], ['features', 'Features', 'toggle']]},
    {owner:'Your account', page:'account', icon:'user', items:[['plan', 'Plan & billing', 'card']]},
    {owner:'This app', page:'app', icon:'palette', items:[['general', 'General', 'sliders', true], ['appearance', 'Appearance', 'palette']]},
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
    ['appearance', 'Layout', null, true]];
  const advancedPage = page => PAGES.some(g => g.items.some(([p, , , adv]) => p === page && adv));
  const labelOf = page => { for (const g of PAGES) { if (g.page === page) return g.owner; const it = g.items.find(([p]) => p === page); if (it) return it[1]; } return page; };
  const pageFor = tab => ({Bots:'bots', AI:'ai', Configuration:'ai', Desktops:'desktops', Account:'account', Profile:'account', Appearance:'appearance', App:'app'})[tab] || 'overview';

  // ---------- small parts ----------
  const Ic = props => { const I = Bots().Icon; return <I {...props}/>; };
  function useTint() {
    const [tint, setTint] = Bots().useStored(TINT_KEY, '');
    useEffect(() => { const root = document.documentElement; if (tint) root.style.setProperty('--sidebar-tint', tint); else root.style.removeProperty('--sidebar-tint'); root.dataset.sidebarTint = tint ? 'on' : 'off'; }, [tint]);
    return [tint, setTint];
  }
  // Choices that have no backend yet stay on this device, so the screens behave while the backend is built.
  function usePref(key, initial) {
    const [all, setAll] = Bots().useStored(PREF_KEY, {});
    return [key in (all || {}) ? all[key] : initial, value => setAll(current => ({...(current || {}), [key]:value}))];
  }
  const Row = ({title, sub, children, onClick, icon}) => onClick
    ? <button type="button" className="ss-row click" onClick={onClick}>{icon}<span className="ss-row-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</button>
    : <div className="ss-row">{icon}<span className="ss-row-t"><b>{title}</b>{sub && <small>{sub}</small>}</span>{children}</div>;
  const Chevron = ({text}) => <span className="ss-v">{text}<Ic n="right" s={14}/></span>;
  const Switch = ({on, onChange, label}) => <button type="button" role="switch" aria-label={label} aria-checked={!!on} className={'bm-sw' + (on ? ' on' : '')} onClick={() => onChange(!on)}/>;
  const Pref = ({k, initial = false, label}) => { const [on, set] = usePref(k, initial); return <Switch on={on} onChange={set} label={label}/>; };
  const Select = ({k, options, label}) => { const [v, set] = usePref(k, options[0]);
    return <select className="ss-select" aria-label={label} value={v} onChange={e => set(e.target.value)}>{options.map(o => <option key={o}>{o}</option>)}</select>; };
  const Btn = ({children, kind = '', onClick, disabled}) => <button type="button" className={'bm-btn small ' + kind} disabled={disabled} onClick={onClick}>{children}</button>;
  function Later({children, kind = 'ghost'}) {
    const [said, setSaid] = useState(false);
    useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(false), 2600); return () => clearTimeout(t); }, [said]);
    return <span className="ss-later">{said && <span className="ss-later-tip" role="status">{LATER}</span>}<Btn kind={kind} onClick={() => setSaid(true)}>{children}</Btn></span>;
  }
  function Group({title, adv, advanced, note, action, children}) {
    if (adv && !advanced) return null;
    return <>
      <h2 className="ss-sec">{title}{adv && <span className="ss-adv">Advanced</span>}{action && <span className="ss-sec-act">{action}</span>}</h2>
      {note && <p className="ss-note">{note}</p>}
      <div className="ss-group-card">{children}</div>
    </>;
  }
  const Head = ({title, sub, forComputer}) => <div className="ss-h"><h1>{title}</h1>
    {forComputer ? <p className="ss-for"><Ic n="laptop" s={14}/>For <b>This computer</b></p> : <p>{sub}</p>}</div>;
  const Logo = ({src, n}) => <span className="ss-logo">{src ? <img src={'provider-icons/' + src} alt=""/> : <Ic n={n || 'sparkle'} s={15}/>}</span>;
  function SidebarColor({custom = true}) {
    const [tint, setTint] = useTint();
    return <span className="ss-swatches">
      {custom && <label className="ss-pick" title="Pick any color"><Ic n="pencil" s={13}/><input type="color" value={tint || '#14a38f'} onChange={e => setTint(e.target.value)}/></label>}
      <button type="button" className={'ss-none' + (!tint ? ' on' : '')} aria-label="No color" aria-pressed={!tint} onClick={() => setTint('')}/>
      {TINTS.map(c => <button key={c} type="button" style={{background:c}} className={tint === c ? 'on' : ''} aria-label={'Color ' + c} aria-pressed={tint === c} onClick={() => setTint(c)}/>)}</span>;
  }
  function useEngines() {
    const [engines, setEngines] = useState(null);
    const load = (fresh) => window.VellumApi?.engines?.list(!!fresh).then(res => setEngines(res.engines || [])).catch(() => setEngines([]));
    useEffect(() => { load(false); }, []);
    return [engines, load, setEngines];
  }

  // ---------- This computer ----------
  function Overview({go, advanced, onConnectApps}) {
    const [seen, setSeen] = Bots().useStored(BANNER_KEY, false);
    const [helper, setHelper] = Bots().useStored(HELPER_KEY, true);
    const [picture, setPicture] = usePref('sidebarPicture', false);
    const [engines] = useEngines();
    const ready = (engines || []).filter(e => e.status === 'ready').length;
    const [connected, setConnected] = useState(null);
    useEffect(() => {
      const client = window.VellumApi?.client; if (!client) return;
      client.request('/api/plugins').then(data => { const list = data?.plugins || (Array.isArray(data) ? data : []);
        setConnected(list.filter(p => p && p.type === 'connector' && ['ready', 'configured'].includes(p.status)).length); }).catch(() => setConnected(null));
    }, []);
    return <div className="ss-page">
      <Head title="This computer" sub="Vellum · Updates with the app"/>
      {!seen && <div className="ss-banner">Settings are now grouped: This computer, your account and this app.<button type="button" className="bm-ib small" aria-label="Dismiss" onClick={() => setSeen(true)}><Ic n="x" s={14}/></button></div>}
      <Group title="At a glance">
        <Row title="Devices" onClick={() => go('devices')}><Chevron text="Not set up"/></Row>
        <Row title="AI" onClick={() => go('ai')}><Chevron text={engines == null ? '' : ready ? ready + ' ready' : 'Add a key to start'}/></Row>
        {advanced && <Row title="Apps" onClick={onConnectApps}><span className="ss-v">{connected == null ? '' : connected ? connected + ' connected' : 'None yet'} ↗</span></Row>}
      </Group>
      <Group title="Address" adv advanced={advanced}>
        <Row title="http://localhost:8000" sub="Open this computer's bots from a browser on the same network."><Later>Copy</Later></Row>
      </Group>
      <Group title="In the sidebar">
        <Row title="Sidebar color" sub="Tints the top of the sidebar and This computer's circle."><SidebarColor/></Row>
        <Row title="Sidebar picture" sub="An image faded into the top of the sidebar."><Btn onClick={() => setPicture(!picture)}>{picture ? 'Remove' : 'Use an image'}</Btn></Row>
        <Row title="Show Vellum in the sidebar" sub="Your helper. Hidden, it keeps working and search still finds it."><Switch on={helper} onChange={setHelper} label="Show Vellum in the sidebar"/></Row>
      </Group>
    </div>;
  }

  function Devices({advanced}) {
    return <div className="ss-page">
      <Head title="Devices" forComputer/>
      <div className="ss-toolbar"><Later kind="primary"><Ic n="plus" s={14}/>Add a device</Later></div>
      <div className="ss-map"><span className="ss-map-here"><Ic n="laptop" s={18}/>This computer<small>You’re here</small></span>
        <p>Nothing else is connected yet. Add a phone, a computer or your own server.</p></div>
      <Group title="Phones and tablets"><Row title="Add a phone" sub="Scan a code with the phone app to chat and approve from anywhere."><Later>Add a phone</Later></Row></Group>
      <Group title="How your phone reaches this computer">
        <Row title="Same Wi-Fi"><Pref k="wifi" initial label="Same Wi-Fi"/></Row>
        <Row title="Anywhere, through Vellum"><Pref k="relay" label="Anywhere, through Vellum"/></Row>
        <Row title="Keep this computer awake" sub="So bots can work while you are away."><Pref k="awake" label="Keep this computer awake"/></Row>
        {advanced && <Row title="HTTPS address" sub="For your own domain or tunnel."><Later>Set up</Later></Row>}
      </Group>
      <Group title="Always-on home">
        <Row title="Use this computer as an always-on home" sub="Bots keep running when you close the app."><Pref k="alwaysOn" label="Always-on home"/></Row>
        <Row title="Add a Mac mini or other always-on computer"><Later>Add</Later></Row>
      </Group>
      <Group title="Private network"><Row title="Your other computers" sub="None yet"><Later>Connect</Later></Row></Group>
    </div>;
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
    return <details className="ss-details"><summary>CLI path and updates</summary>
      <p className="ss-hint">Set CLI points a model provider at a specific executable: a versioned build, a wrapper script, or an absolute path.</p>
      <div className="ss-cli"><span>{BIN[provider]}</span><span className="ss-dim">{info?.installed ? (info.version || 'installed') + ' · ' + info.path : 'Not found'}</span></div>
      <div className="ss-inline"><input className="ss-input" placeholder={'Full path to ' + BIN[provider]} value={path} onChange={e => setPath(e.target.value)}/>
        <Btn disabled={busy || !path.trim()} onClick={() => save(path.trim())}>Set CLI…</Btn>
        {info?.custom_path && <Btn kind="ghost" disabled={busy} onClick={() => { setPath(''); save(''); }}>Use automatic</Btn>}</div>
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
        <div className="ss-setup-h"><Ic n="download" s={16}/><span><b>Set up {p.n}</b>
          <small>{here ? (info.install?.download_mb ? `Vellum downloads ${p.n}'s own build and checks it before installing. No terminal needed; sign-in may follow.`
            : 'Vellum installs the command-line app on the machine it runs on, as its own user, in its own folder. No terminal needed; sign-in may follow.')
            : 'Install the command-line app once. Models will appear here as soon as it’s ready; sign-in may follow.'}</small></span></div>
        <p className="ss-error">`{BIN[p.id]}` isn't installed, or isn't on this app's PATH. Install it for the user running Vellum or use Set CLI, then check again.</p>
        {here ? <>
          <button type="button" className="ss-wide primary" disabled={busy} onClick={install}><Ic n={busy ? 'refresh' : 'download'} s={14}/>{busy ? 'Installing. This can take a minute.' : `Install ${p.n} here`}</button>
          {info.install?.download_mb && !busy && <p className="ss-hint">About {info.install.download_mb} MB download. Vellum checks it before installing.</p>}
        </> : <p className="ss-hint">There isn't a one-line installer for this platform. Use the setup guide below.</p>}
        {msg && <p className={msg.ok ? 'ss-ok-text' : 'ss-error'} role="status">{msg.text}</p>}
        {command && <details className="ss-details boxed"><summary>Prefer a terminal?</summary><CommandBox command={command} provider={p.id} kind="install" label="Open install in Terminal"/></details>}
      </div>}
      {!missing && info.status !== 'ready' && info.sign_in_command && <div className="ss-setup-card">
        <div className="ss-setup-h"><Ic n="user" s={16}/><span><b>Sign in to {p.n}</b><small>Finish the account sign-in in Terminal. Come back afterward and choose Check again.</small></span></div>
        <CommandBox command={info.sign_in_command} provider={p.id} kind="sign_in" label="Open sign-in in Terminal"/>
      </div>}
      {!missing && info.status === 'ready' && <p className="ss-ok-text">Ready{info.version ? ' · ' + info.version : ''}. Choose {p.n} for a bot in its Model settings.</p>}
      <p className="ss-hint">Install and sign in on the computer running Vellum, as the same user. Then choose Check again. No app restart needed.</p>
      {missing && <p className="ss-hint">Already installed but still not detected? Expand CLI path and updates below and use Set CLI to choose the executable.</p>}
      <div className="ss-inline"><button type="button" className="ss-link strong" disabled={checking} onClick={check}>{checking ? 'Checking…' : 'Check again'}</button></div>
      <a className="ss-guide" href={info.docs} target="_blank" rel="noreferrer"><Ic n="right" s={13}/>View setup guide</a>
      <CliPath provider={p.id} info={info} onChanged={ai.loadClis}/>
    </div>;
  }

  function EngineSetup({p, ai}) {
    const ES = window.VellumUI.EnginesSettings || {};
    const e = (ai.engines || []).find(x => x.id === p.id);
    if (e && e.status !== 'missing' && ES.EngineCard) return <div className="ss-setup"><ES.EngineCard engine={e} onChanged={next => next && ai.setEngines(list => (list || []).map(x => x.id === next.id ? next : x))}/></div>;
    const command = ES.INSTALL?.[p.id];
    return <div className="ss-setup"><div className="ss-setup-card">
      <div className="ss-setup-h"><Ic n="download" s={16}/><span><b>Set up {p.n}</b><small>Install the command-line app once, then sign in with your account. Models will appear here as soon as it’s ready.</small></span></div>
      <p className="ss-error">`{p.id}` isn't installed, or isn't on this app's PATH.</p>
      {command && <CommandBox command={command}/>}
    </div>
      <p className="ss-hint">Install and sign in on the computer running Vellum, as the same user. Then choose Check again. No app restart needed.</p>
      <button type="button" className="ss-link strong" onClick={() => ai.loadEngines(false)}>Check again</button></div>;
  }

  function OllamaSetup({ai}) {
    const n = ollamaModels(ai.ollama);
    return <div className="ss-setup"><p className="ss-hint">{ai.ollama?.running || n ? `Ollama is running${n ? ' with ' + n + (n === 1 ? ' model' : ' models') : ''}. Its models are in the model picker.` :
      'Ollama runs models on this computer or your network. No key needed. Install it from ollama.com, pull a model, then choose Check again.'}</p>
      <div className="ss-inline"><button type="button" className="ss-link strong" onClick={() => ai.all(false)}>Check again</button></div>
      <a className="ss-guide" href="https://ollama.com/download" target="_blank" rel="noreferrer"><Ic n="right" s={13}/>View setup guide</a></div>;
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
    if (entry.kind === 'elsewhere') return <div className="ss-inline"><span className="ss-dim">Set up in {entry.where === 'devices' ? 'Devices' : 'Desktops & browser'}</span>
      <button type="button" className="ss-link strong" onClick={() => go(entry.where)}>Open</button></div>;
    const state = entry.check?.state;
    return <div className="ss-keyfield">
      {entry.configured && !replacing ? <div className="ss-inline">
        <span className={'ss-saved ' + (state === 'rejected' ? 'bad' : state === 'works' ? 'good' : '')}>{entry.kind === 'url' ? 'Address saved' : 'Key saved'}{state ? ' · ' + CHECK_TEXT[state] : ''}</span>
        <Btn kind="ghost" disabled={!!busy} onClick={() => setReplacing(true)}>Replace</Btn>
        {entry.checkable && <Btn kind="ghost" disabled={!!busy} onClick={recheck}>{busy === 'check' ? 'Checking…' : 'Check'}</Btn>}
        <Btn kind="ghost" disabled={!!busy} onClick={clear}>{busy === 'clear' ? 'Clearing…' : 'Clear'}</Btn>
      </div> : <div className="ss-inline">
        <input className="ss-input" data-key-input="" type={entry.kind === 'url' ? 'url' : 'password'} autoComplete="off" spellCheck={false}
          placeholder={entry.kind === 'url' ? 'http://localhost:1234' : 'Paste key'} aria-label={entry.label} value={value}
          onChange={e => setValue(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && value.trim()) save(); }}/>
        <Btn kind="primary" disabled={!value.trim() || !!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save'}</Btn>
        {replacing && <Btn kind="ghost" onClick={() => { setReplacing(false); setValue(''); }}>Cancel</Btn>}
      </div>}
      {msg && <p className="ss-hint" role="status">{msg}</p>}
    </div>;
  }

  function KeyRows({rows, onChanged, go}) {
    return rows.map(entry => <div key={entry.id} className="ss-keyrow" data-key-row={entry.id}>
      <div className="ss-row"><Logo src={entry.logo} n={entry.kind === 'elsewhere' ? 'monitor' : 'lock'}/>
        <span className="ss-row-t"><b>{entry.label}</b><small>{entry.purpose}</small></span>
        {entry.configured && <span className="ss-connected"><i className="ss-ok"/>Connected</span>}</div>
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
    if (!ai.keys) return <div className="ss-row"><span className="ss-dim">Loading…</span></div>;
    const toggle = id => setOpen(cur => { const next = new Set(cur); next.has(id) ? next.delete(id) : next.add(id); return next; });
    return sections.map(s => <div key={s.id} className="ss-fold" data-keys-section={s.id}>
      <button type="button" className="ss-row click" aria-expanded={open.has(s.id)} onClick={() => toggle(s.id)}>
        <span className="ss-row-t"><b>{s.title}</b><small>{s.purpose}</small></span>
        {connected(s.id) > 0 && <span className="ss-v">{connected(s.id)} connected</span>}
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
      <Head title="AI" forComputer/>
      <h2 className="ss-sec">Providers<span className="ss-sec-act"><button type="button" className="ss-link" disabled={checking} onClick={check}>{checking ? 'Checking…' : 'Check again'}</button></span></h2>
      <div className="ss-group-card">
        {PROVIDERS.map(p => { const st = providerStatus(p, ai), isOpen = open === p.id;
          return <div key={p.id} className={'ss-prov' + (isOpen ? ' open' : '')}>
            <Row icon={<Logo src={p.logo}/>} title={p.n} sub={<>{st.ready && <i className="ss-ok"/>}{st.attention && <i className="ss-ok warn"/>}{st.text}{st.update && <span className="ss-warn"> · Update available</span>}</>}>
              <Btn onClick={() => setOpen(isOpen ? null : p.id)}>{isOpen ? 'Close' : st.ready ? 'Manage' : 'Set up'}</Btn></Row>
            {isOpen && panel(p)}
          </div>; })}
        <button type="button" className="ss-row click" aria-expanded={more} onClick={() => setMore(!more)}><span className="ss-row-t"><b>More providers</b></span>
          <span className="ss-v">{moreRows.length}</span><Ic n="right" s={14} className={'ss-chev' + (more ? ' open' : '')}/></button>
        {more && <div className="ss-fold-body"><KeyRows rows={moreRows.map(r => ({...r.entry, label:r.n, logo:r.logo || r.entry.logo}))} onChanged={ai.loadKeys} go={go}/></div>}
      </div>
      {advanced ? <>
        <h2 className="ss-sec">Other services</h2>
        <p className="ss-note">Keys for voices, computers, apps and helpers, beyond your main models.</p>
        {keysBlock}
      </> : <div className="ss-group-card">
        <button type="button" className="ss-row click" aria-expanded={keysOpen} onClick={() => setKeysOpen(!keysOpen)}>
          <span className="ss-row-t"><b>Other services</b><small>Keys for voices, computers, apps and helpers, beyond your main models.</small></span>
          <span className="ss-v">{sectionCount}</span><Ic n="right" s={14} className={'ss-chev' + (keysOpen ? ' open' : '')}/></button>
        {keysOpen && <div className="ss-fold-body"><KeySections ai={ai} go={go}/></div>}
      </div>}
      <Group title="Backup model" adv advanced={advanced}>
        <Row title="Automatic recovery" sub="If a provider fails before it starts, try a backup once."><Pref k="recovery" initial label="Automatic recovery"/></Row>
        <Row title="Backup provider"><Select k="backupProvider" label="Backup provider" options={['Choose a provider', 'Claude', 'Codex', 'OpenRouter', 'Ollama']}/></Row>
        <Row title="Backup model"><Select k="backupModel" label="Backup model" options={['Choose a model']}/></Row>
      </Group>
      <Group title="Routing and extraction" adv advanced={advanced}>
        <Row title="Decision model" sub="The small model that routes and extracts."><Select k="decision" label="Decision model" options={['Automatic', 'OpenRouter', 'Ollama']}/></Row>
      </Group>
      <Group title="Images" adv advanced={advanced}>
        <Row title="Image generation"><Select k="images" label="Image generation" options={['Off', 'OpenAI', 'Gemini']}/></Row>
      </Group>
    </div>;
  }

  function BotsPage({profile, advanced}) {
    const roster = Bots().useBotRoster();
    const [error, setError] = useState('');
    const Face = window.VellumUI.BotFace;
    const run = promise => promise.then(() => setError('')).catch(err => setError(String(err?.detail?.message || err?.message || err)));
    return <div className="ss-page">
      <Head title="You and your bots" sub="What bots on This computer know about you, and settings for all of them."/>
      <Group title="Chief of Staff" note="Your main point of contact. It checks in on its own and coordinates work with your other bots.">
        {roster.bots.map(bot => <button type="button" key={bot.id} className="ss-row click" aria-pressed={bot.id === roster.chief} onClick={() => run(roster.setChief(bot.id === roster.chief ? null : bot.id))}>
          <span className={'bm-radio' + (bot.id === roster.chief ? ' on' : '')}/><Face bot={bot.id} face={bot.face} size={30}/>
          <span className="ss-row-t"><b>{bot.name}{bot.id === roster.chief && <span className="ss-badge">Chief of Staff</span>}</b><small>{bot.job || 'No job yet'}</small></span></button>)}
        {roster.loaded && !roster.bots.length && <Row title="Make a bot first."/>}
      </Group>
      <Group title="About you">
        <Row title="Your name" sub="Your name and photo here are also the ones Vellum shows for you."><span className="ss-v">{profile?.displayName || 'Add your name'}</span></Row>
        <Row title="Email me when I'm away" sub="One email when a bot is waiting on your answer or work you asked for finishes while you're not in the app."><Pref k="awayEmails" label="Email me when I'm away"/></Row>
      </Group>
      <Group title="Your bots">
        {roster.bots.map(bot => <Row key={bot.id} title={bot.name} sub={bot.paused ? 'Paused' : 'Ready'}>
          <Btn kind="ghost" onClick={() => run(roster.update(bot.id, {paused:!bot.paused}))}>{bot.paused ? 'Resume' : 'Pause'}</Btn></Row>)}
        {roster.bots.length > 1 && <Row title="Every bot"><span className="ss-actions"><Btn kind="ghost" onClick={() => run(roster.pauseAll(true))}>Pause all</Btn><Btn kind="ghost" onClick={() => run(roster.pauseAll(false))}>Resume all</Btn></span></Row>}
      </Group>
      <Group title="New bots"><Row title="Defaults for new bots" sub="Starting role, model and who can see it."><Later>Change</Later></Row></Group>
      <Group title="Teammates on other servers" adv advanced={advanced}><Row title="None yet" sub="Bots on another server you can hand work to."><Later>Add</Later></Row></Group>
      <Group title="Limits" adv advanced={advanced}>
        <Row title="Parallel threads" sub="Choose how much each bot can work on at once."><Select k="parallel" label="Parallel threads" options={['3', '1', '2', '5', '10']}/></Row>
        <Row title="Group turns" sub="How many turns bots take in a group chat before you're asked."><Select k="groupTurns" label="Group turns" options={['10', '5', '20']}/></Row>
      </Group>
      <Group title="Skills"><Row title="Skills" sub="Brought in from Claude Code and Codex, or written by your bots."><Later>Open</Later></Row></Group>
      <Group title="Early features" adv advanced={advanced}><Row title="Bots write their own skills" sub="A bot can save what worked as a skill to use again."><Pref k="earlySkills" label="Bots write their own skills"/></Row></Group>
      {error && <p className="bm-error" role="alert">{error}</p>}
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
      <Head title="Desktops & browser" sub="Where your bots open websites and use apps."/>
      <Group title="Browser">
        <Row title="Built-in browser" sub="Bots browse in their own browser you can watch and take over; sign-ins stay separate from yours."><Pref k="builtInBrowser" initial label="Built-in browser"/></Row>
        <Row title="Signed-in sites" sub="Sites your bots can open signed in."><Later>Manage</Later></Row>
      </Group>
      <Group title="Desktops">
        <Row title="Private desktops" sub="Your bots get their own desktop on this computer, kept apart from yours (WSL2 + Podman on Windows)."><span className="ss-v">{engineText}</span></Row>
        {roster.bots.map(bot => { const s = status[bot.id], state = s?.state;
          return <Row key={bot.id} title={bot.name} sub={!s ? 'Checking…' : DESKTOP_STATE[state] || 'Unavailable'}>
            {s && s.engine === 'running' && <Btn kind="ghost" disabled={busy === bot.id} onClick={() => act(bot.id, state === 'on' ? 'stop' : 'start')}>{busy === bot.id ? '…' : state === 'on' ? 'Stop' : 'Start'}</Btn>}</Row>; })}
        <Row title="Cloud desktops" sub="Your bots get a desktop online, so nothing runs on this computer."><Later>Set up</Later></Row>
        <Row title="Your own servers" sub="A Linux server of yours, reached over SSH."><Later>Add</Later></Row>
      </Group>
      <Group title="Automation" adv advanced={advanced}>
        <Row title="Repeat computer tasks without AI" sub="Saved steps replay without spending tokens."><Pref k="savedSteps" label="Repeat computer tasks without AI"/></Row>
      </Group>
      {error && <p className="bm-error" role="alert">{error}</p>}
    </div>;
  }

  function VaultPage() {
    return <div className="ss-page">
      <Head title="Vault" forComputer/>
      <Group title="Vault" note="Bots ask before using a saved login. Passwords never reach the model.">
        <Row title="Logins your bots can use" sub="None yet"><Later>Add a login</Later></Row>
        <Row icon={<Logo n="lock"/>} title="1Password" sub="Not connected"><Later>Connect</Later></Row>
        <Row icon={<Logo n="lock"/>} title="Bitwarden" sub="Not connected"><Later>Connect</Later></Row>
      </Group>
    </div>;
  }

  function SpendingPage() {
    const roster = Bots().useBotRoster();
    return <div className="ss-page">
      <Head title="Spending" forComputer/>
      <div className="ss-group-card"><Row title="This week" sub="Runs and tokens, billed to your own AI accounts."><Later>Export CSV</Later></Row>
        <div className="ss-spend">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d}><i/>{d}</div>)}</div></div>
      <Group title="By bot">{roster.bots.map(b => <Row key={b.id} title={b.name} sub="No runs counted yet"><span className="ss-v">Your plan</span></Row>)}
        {roster.loaded && !roster.bots.length && <Row title="No bots yet"/>}</Group>
      <Group title="AI plan limits"><Row title="Claude and Codex usage" sub="See each account's limits under AI."><span className="ss-v">↗</span></Row></Group>
    </div>;
  }

  function TransferPage() {
    const [skills, setSkills] = usePref('bringSkills', true), [tools, setTools] = usePref('bringTools', true);
    return <div className="ss-page">
      <Head title="Import & export" forComputer/>
      <Group title="Bring things in">
        <Row icon={<Logo src="grok.svg"/>} title="Move from Grok Bot" sub="Bring a bot over with its skills, routines, memories, apps and chats."><Later>Start</Later></Row>
        <div className="ss-row block"><span className="ss-row-t"><b>From your AI apps</b><small>Skills and MCP tools from Claude Code, Codex, Cursor, Claude Desktop, Gemini, Hermes Agent and OpenClaw on this computer. Tools arrive switched off; logins and history aren't copied.</small></span>
          <div className="ss-sub"><Logo src="claude-color.svg"/><span className="ss-row-t"><b>Skills</b><small>From Claude Code and Codex</small></span><Switch on={skills} onChange={setSkills} label="Bring in skills"/></div>
          <div className="ss-sub"><Logo src="openai.svg"/><span className="ss-row-t"><b>Tools</b><small>MCP servers, switched off until you turn them on</small></span><Switch on={tools} onChange={setTools} label="Bring in tools"/></div>
          <div className="ss-right"><Later kind="">Bring them in</Later></div></div>
        <Row title="Import backup" sub="Bring back bots and conversations from a backup file."><Later>Choose file…</Later></Row>
      </Group>
      <Group title="Take things out"><Row title="Export full backup" sub="Password-protected. Saved logins are not included."><Later>Export…</Later></Row></Group>
      <Group title="Move to My Cloud"><Row title="Move everything to a Cloud" sub="Bots, chats and files move; this computer keeps a copy until you remove it."><Later>Add a Cloud first</Later></Row></Group>
    </div>;
  }

  function DataPage() {
    return <div className="ss-page">
      <Head title="Data" forComputer/>
      <Group title="Storage">
        <Row title="Attachments and files" sub="What your bots saved on this computer."><Later>Clear attachments</Later></Row>
        <Row title="Clean up old threads" sub="Archived threads older than 90 days."><Pref k="cleanup" label="Clean up old threads"/></Row>
      </Group>
      <Group title="Activity"><Row title="What your bots did" sub="Every run, tool and approval, kept on this computer."><Later>Open</Later></Row></Group>
    </div>;
  }

  function FeaturesPage() {
    return <div className="ss-page">
      <Head title="Features" forComputer/>
      <Group title="Features">
        <Row title="Skill Burger" sub="Save a bot's run as steps you can run again"><Pref k="skillBurger" initial label="Skill Burger"/></Row>
        <Row title="Thread tabs" sub="Show a bot's threads as tabs above the chat"><Pref k="threadTabs" label="Thread tabs"/></Row>
        <Row title="Suggested replies" sub="After a bot replies, suggest what you might say next. The bot's own AI writes it with its smallest model, which uses a little of your plan or API credit."><Pref k="suggested" label="Suggested replies"/></Row>
      </Group>
    </div>;
  }

  // ---------- Your account ----------
  function AccountPage({profile}) {
    const signedIn = !!profile?.email;
    return <div className="ss-page">
      <Head title="Your account" sub={signedIn ? profile.email : 'Not signed in'}/>
      <Group title="Your account">
        <Row title="Your name, photo and about you" sub="On This computer"><span className="ss-v">{profile?.displayName || 'Add your name'}</span></Row>
        <Row icon={<Logo n="user"/>} title="Vellum account" sub={signedIn ? 'Signed in · ' + profile.email : 'Not signed in'}>{!signedIn && <Later kind="primary">Sign in</Later>}</Row>
      </Group>
      <Group title="Organization"><Row title="Sign in with your organization"><Later>Sign in</Later></Row></Group>
      <Group title="Emails from Vellum"><Row title="Product news"><Pref k="productNews" label="Product news"/></Row></Group>
    </div>;
  }
  function PlanPage() {
    return <div className="ss-page">
      <Head title="Plan & billing" sub="Free"/>
      <Group title="Plan & billing">
        <Row title="Free" sub="Everything runs on this computer with your own AI accounts."><Later kind="primary">Add a Cloud</Later></Row>
        <Row title="This computer and My Cloud together" sub="Bots on both places see each other."><Pref k="together" label="Together"/></Row>
      </Group>
      <Group title="This week"><Row title="Cloud desktop hours" sub="0 of 0"><span className="ss-bar"><i style={{width:'0%'}}/></span></Row></Group>
    </div>;
  }

  // ---------- This app ----------
  function AppPage({advanced, onShortcuts}) {
    return <div className="ss-page">
      <Head title="This app" sub="Updates with the app"/>
      <Group title="Updates"><Row title="You're up to date" sub="Vellum shows Update available in the rail when a new version is ready."><Later>Check for updates</Later></Row></Group>
      {!advanced && <Group title="Language and notifications">
        <Row title="Language"><Select k="language" label="Language" options={['Follow system', 'English', 'हिन्दी']}/></Row>
        <Row title="Notifications" sub="Only while the app is open. Questions, approvals and warnings always show."><Pref k="notifications" initial label="Notifications"/></Row>
      </Group>}
      <Group title="Your computers" note="Switching places doesn't move your bots or conversations.">
        <Row title="This computer" sub="Local bots and conversations"><span className="ss-badge">Current</span></Row>
        <Row title="Connect to another computer"><Later>Connect</Later></Row>
      </Group>
      <Group title="Help">
        <Row icon={<Logo n="search"/>} title="Help Center"><Later>Open</Later></Row>
        <Row icon={<Logo n="chat"/>} title="Send feedback"><Later>Send</Later></Row>
        <Row icon={<Logo n="list"/>} title="Keyboard shortcuts" onClick={onShortcuts}><Chevron/></Row>
      </Group>
      <Group title="Logs and diagnostics"><Row title="Export diagnostics…" sub="A file for support, with secrets removed. Check it before you send it."><Later>Export…</Later></Row></Group>
      <Group title="About Vellum"><Row title="Vellum" sub="Bots mode layout adapted from OpenMausBot (Apache-2.0)."/></Group>
    </div>;
  }
  function GeneralPage() {
    return <div className="ss-page">
      <Head title="General" sub="For this device"/>
      <Group title="Language and typing">
        <Row title="Language"><Select k="language" label="Language" options={['Follow system', 'English', 'हिन्दी']}/></Row>
        <Row title="Send messages with" sub="Pick Shift+Enter or Ctrl+Enter if Enter confirms typed text, as in Japanese input."><Select k="sendKey" label="Send messages with" options={['Enter', 'Shift+Enter', 'Ctrl+Enter']}/></Row>
        <Row title="Talk shortcut"><Select k="talk" label="Talk shortcut" options={['Off', 'Hold Right Alt']}/></Row>
      </Group>
      <Group title="Notifications">
        <Row title="When a bot needs you" sub="Only while the app is open. Questions, approvals and warnings always show."><Pref k="notifyNeeds" initial label="When a bot needs you"/></Row>
        <Row title="When a bot finishes"><Pref k="notifyDone" initial label="When a bot finishes"/></Row>
        <Row title="Sounds" sub="Plays a sound when a bot finishes or needs you."><Pref k="sounds" label="Sounds"/></Row>
        <Row title="Notification feed" sub="A bell on the right that keeps your last 500 notifications."><Pref k="feed" initial label="Notification feed"/></Row>
      </Group>
      <Group title="Startup"><Row title="Open at login" sub="Starts when you sign in, so your bots are ready."><Pref k="openAtLogin" label="Open at login"/></Row></Group>
      <Group title="Privacy"><Row title="Share anonymous usage" sub="Anonymous usage events. Never your messages, files or keys."><Pref k="analytics" label="Share anonymous usage"/></Row></Group>
    </div>;
  }
  function AppearancePage({theme, onTheme, advanced}) {
    const [themes, setThemes] = useState(false);
    const skins = window.VellumUI.AppThemeSkins?.list?.() || [];
    return <div className="ss-page">
      <Head title="Appearance" sub="For this device"/>
      <Group title="Look">
        <Row title="Light or dark" sub="Follows your computer: Daylight when it is light, Midnight when it is dark.">{onTheme && <span className="ss-seg">{[['light', 'Light'], ['dark', 'Dark']].map(([id, label]) =>
          <button key={id} type="button" className={theme === id ? 'on' : ''} aria-pressed={theme === id} onClick={() => theme !== id && onTheme(id)}>{label}</button>)}</span>}</Row>
        <Row title="Theme" sub="Color themes for the whole app."><Btn kind="ghost" onClick={() => setThemes(!themes)}>{themes ? 'Hide themes' : 'Browse themes'}</Btn></Row>
        {themes && <div className="ss-row block"><small className="ss-hint">{skins.length ? 'Pick a theme.' : 'Themes are in Vellum mode Settings › Appearance for now.'}</small></div>}
        <Row title="Use the bot's color for my messages"><Pref k="botBubbles" label="Use the bot's color for my messages"/></Row>
        <Row title="Sidebar color"><SidebarColor custom={false}/></Row>
      </Group>
      <Group title="Chat">
        <Row title="Chat width"><Select k="chatWidth" label="Chat width" options={['Comfortable', 'Wide']}/></Row>
        <Row title="Text size"><Select k="textSize" label="Text size" options={['Default', 'Large']}/></Row>
        <Row title="Tool calls" sub="How much of a run shows in the chat."><Select k="toolCalls" label="Tool calls" options={['Summary', 'Every step']}/></Row>
      </Group>
      <Group title="Layout" adv advanced={advanced}>
        <Row title="Pinned panels" sub="Keep the bot panel open beside the chat."><Pref k="pinned" label="Pinned panels"/></Row>
        <Row title="Show your computers in the rail"><Pref k="railComputers" initial label="Show your computers in the rail"/></Row>
      </Group>
    </div>;
  }

  function Results({query, go, advanced}) {
    const q = query.trim().toLowerCase();
    const hits = INDEX.filter(([page, title, section]) => [title, section, labelOf(page)].some(w => w && w.toLowerCase().includes(q)));
    return <div className="ss-page">
      <div className="ss-h"><h1>Settings</h1><p>Results for “{query}”</p></div>
      {hits.length ? <div className="ss-group-card">{hits.map(([page, title, section, adv]) => <Row key={page + title} title={title}
        sub={labelOf(page) + (section ? ' › ' + section : '') + ((adv || advancedPage(page)) && !advanced ? ' · Advanced' : '')} onClick={() => go(page, adv)}><Chevron/></Row>)}</div>
        : <p className="settings-search-empty" role="status">Nothing matches “{query}”</p>}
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
    const props = {advanced, profile};
    const body = searching ? <Results query={query} go={go} advanced={advanced}/>
      : page === 'devices' ? <Devices {...props}/> : page === 'ai' ? <AiPage {...props} go={go}/> : page === 'bots' ? <BotsPage {...props}/>
      : page === 'desktops' ? <DesktopsPage {...props}/> : page === 'vault' ? <VaultPage/> : page === 'usage' ? <SpendingPage/>
      : page === 'transfer' ? <TransferPage/> : page === 'data' ? <DataPage/> : page === 'features' ? <FeaturesPage/>
      : page === 'account' ? <AccountPage profile={profile}/> : page === 'plan' ? <PlanPage/>
      : page === 'app' ? <AppPage advanced={advanced} onShortcuts={onShortcuts}/> : page === 'general' ? <GeneralPage/>
      : page === 'appearance' ? <AppearancePage theme={theme} onTheme={onTheme} advanced={advanced}/>
      : <Overview go={go} advanced={advanced} onConnectApps={onConnectApps}/>;
    // A click on the dimmed app around the window closes Settings, as in OpenMausBot.
    return <><div className="ss-scrim" aria-hidden="true" onMouseDown={e => { if (e.button === 0 && !document.querySelector('.ss-dialog')) onClose?.(); }}/>
    <section className="settings-page mb-settings" aria-label="Settings" data-ui-reference="settings">
      <div className="set-nav">
        <label className="settings-search ss-search"><Ic n="search" s={15}/><input type="search" aria-label="Search settings" placeholder="Search settings" value={query} onChange={e => setQuery(e.target.value)}/><kbd>/</kbd></label>
        <nav aria-label="Settings sections">{PAGES.map(g => <div className="ss-group" key={g.page}>
          <button type="button" className={'ss-owner' + (page === g.page && !searching ? ' on' : '')} aria-current={page === g.page && !searching ? 'page' : undefined} onClick={() => go(g.page)}>
            <span className="ss-owner-ic"><Ic n={g.icon} s={15}/></span><span><b>{g.owner}</b><small>{subFor(g)}</small></span></button>
          {g.items.filter(([, , , adv]) => advanced || !adv).map(([key, label, icon]) => <button type="button" key={key} className={'set-item ss-item' + (page === key && !searching ? ' on' : '')} aria-current={page === key && !searching ? 'page' : undefined} onClick={() => go(key)}>
            <span className="sb-ic"><Ic n={icon} s={16}/></span>{label}</button>)}
        </div>)}</nav>
        <div className="ss-adv-row" title="More tools in the sidebar and every setting here."><span>Advanced mode</span><Switch on={advanced} onChange={setAdvanced} label="Advanced mode"/></div>
      </div>
      <div className="set-body">
        <button type="button" className="settings-back ss-close" aria-label="Close settings" title="Close  Esc" onClick={onClose}><Ic n="x" s={16}/></button>
        <div className="settings-content" key={page + (searching ? ':q' : '')}>{body}</div>
      </div>
    </section></>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.SettingsShell = {BotsSettings, TINT_KEY, HELPER_KEY, PAGES};
})();
