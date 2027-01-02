/* "Found on this computer" in Settings › AI, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and
   OpenMausBot contributors): Claude Code and Codex with the account they're signed in to, how much of the plan
   is used, an Update now button when a newer version is out, and bringing their skills and MCP servers into Vellum.
   A bot chooses to run on one of them in its own panel (Model › Runs on).
   Exposes window.VellumUI.EnginesSettings = {Section, EngineLogo, ENGINE_NAMES}. */
(function () {
  const {useState, useEffect, useCallback} = React;
  const api = () => window.VellumApi.engines;
  const Ic = props => { const I = window.VellumUI.Bots.Icon; return <I {...props}/>; };
  const ENGINE_NAMES = {vellum:'Vellum', claude:'Claude Code', codex:'Codex'};
  const LOGOS = {claude:'provider-icons/claude-color.svg', codex:'provider-icons/openai.svg'};
  const INSTALL = {claude:'npm install -g @anthropic-ai/claude-code', codex:'npm install -g @openai/codex'};
  const SIGN_IN = {claude:'claude', codex:'codex login'};
  const errText = err => String(err?.detail?.message || err?.message || err || 'Something went wrong.');

  const EngineLogo = ({id, size = 28}) => LOGOS[id]
    ? <img className={'eg-logo eg-' + id} src={LOGOS[id]} width={size} height={size} alt=""/>
    : <span className="eg-logo" style={{width:size, height:size}}/>;

  function resetsIn(iso) {
    if (!iso) return '';
    const ms = new Date(iso).getTime() - Date.now();
    if (!(ms > 0)) return 'Resets soon';
    const h = Math.floor(ms / 3600000), m = Math.round((ms % 3600000) / 60000);
    if (h >= 48) return 'Resets ' + (window.VellumGeneral?.formatDate ? window.VellumGeneral.formatDate(iso, {weekday:'short'}) : new Date(iso).toLocaleDateString(undefined, {weekday:'short'})) + ' ' + (window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(iso) : new Date(iso).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'}));
    return 'Resets in ' + (h ? h + ' h ' : '') + m + ' min';
  }
  const usageFill = used => window.VellumGeneral?.usageFill ? window.VellumGeneral.usageFill(used) : used;
  const usageLabel = used => window.VellumGeneral?.usageLabel ? window.VellumGeneral.usageLabel(used) : Math.round(used) + '% used';

  function Usage({engine, fetchUsage}) {
    const [data, setData] = useState(null);
    const load = useCallback(fresh => (fetchUsage ? fetchUsage(fresh) : api().usage(engine, fresh)).then(setData).catch(err => setData({ok:false, error:errText(err)})), [engine, fetchUsage]);
    useEffect(() => { load(false); }, [load]);
    if (!data) return <p className="eg-dim"><T>Checking usage…</T></p>;
    if (!data.ok) return <p className="eg-dim">{data.error}</p>;
    return <div className="eg-usage">
      {data.windows.map(w => <div key={w.label} className="eg-bar-row">
        <span className="eg-bar-label">{w.label}<small>{resetsIn(w.resets_at)}</small></span>
        <span className={'eg-bar' + (w.used_percent >= 90 ? ' hot' : w.used_percent >= 75 ? ' warm' : '')} role="meter" aria-label={w.label + ' used'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={usageFill(w.used_percent)}>
          <span style={{width:usageFill(w.used_percent) + '%'}}/></span>
        <span className="eg-pct">{usageLabel(w.used_percent)}</span>
      </div>)}
      {!data.windows.length && <p className="eg-dim"><T>No limits reported.</T></p>}
      <button type="button" className="bm-btn ghost small" onClick={() => load(true)}><Ic n="refresh" s={13}/><T>Check again</T></button>
    </div>;
  }

  function BringIn({engine}) {
    const [data, setData] = useState(null), [picked, setPicked] = useState({}), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [error, setError] = useState('');
    const load = useCallback(() => api().imports(engine).then(setData).catch(err => setError(errText(err))), [engine]);
    useEffect(() => { load(); }, [load]);
    if (error && !data) return <p className="bm-error" role="alert">{error}</p>;
    if (!data) return <p className="eg-dim"><T>Looking for skills and MCP servers…</T></p>;
    const key = (kind, name) => kind + ':' + name;
    const toggle = (kind, name) => setPicked(p => ({...p, [key(kind, name)]:!p[key(kind, name)]}));
    const chosen = kind => Object.keys(picked).filter(k => picked[k] && k.startsWith(kind + ':')).map(k => k.slice(kind.length + 1));
    const count = chosen('skill').length + chosen('mcp').length;
    const run = body => { setBusy(true); setError(''); setNote('');
      return api().bringIn(engine, body).then(res => {
        const ok = res.results.filter(r => r.ok), bad = res.results.filter(r => !r.ok);
        setNote(ok.length ? (ok.length === 1 ? '1 item updated.' : ok.length + ' items updated.') : '');
        setError(bad.map(r => r.message).join(' '));
        setPicked({}); return load();
      }).catch(err => setError(errText(err))).finally(() => setBusy(false)); };
    const row = (kind, item, sub) => <label key={key(kind, item.name)} className={'eg-pick' + (item.in_vellum ? ' in' : '')}>
      {item.in_vellum ? <span className="eg-in"><Ic n="check" s={13}/></span>
        : <input type="checkbox" checked={!!picked[key(kind, item.name)]} onChange={() => toggle(kind, item.name)}/>}
      <span className="eg-pick-t"><b>{item.name}</b><small>{sub}</small></span>
      {kind === 'mcp' && item.in_vellum && <button type="button" className="bm-btn ghost small" disabled={busy} onClick={e => { e.preventDefault(); run({remove_mcp_servers:[item.name]}); }}><T>Stop using</T></button>}
    </label>;
    const freshSkills = data.skills.filter(s => !s.in_vellum).length, freshMcp = data.mcp_servers.filter(s => !s.in_vellum).length;
    return <div className="eg-bring">
      <h4><T>Skills</T> <span>{data.skills.length}</span></h4>
      <p className="eg-dim"><T>Copied into Vellum's skills after a safety check.</T> {ENGINE_NAMES[engine]}<T>'s own files stay as they are.</T></p>
      <div className="eg-list">{data.skills.map(s => row('skill', s, s.in_vellum ? 'In Vellum' : (s.description || 'No description')))}
        {!data.skills.length && <p className="eg-dim">{ENGINE_NAMES[engine]} <T>has no skills yet.</T></p>}</div>
      <h4><T>MCP servers</T> <span>{data.mcp_servers.length}</span></h4>
      <p className="eg-dim"><T>Vellum uses them from</T> {ENGINE_NAMES[engine]}<T>'s settings, so keys there aren't copied. Anything that changes things still asks you first.</T></p>
      <div className="eg-list">{data.mcp_servers.map(s => row('mcp', s, (s.in_vellum ? 'In Vellum · ' : '') + (s.transport === 'http' ? s.target : 'Runs ' + (s.target || 'a local command')) + (s.needs_keys.length ? ' · uses ' + (s.needs_keys.length > 2 ? s.needs_keys.length + ' settings from ' + ENGINE_NAMES[engine] : s.needs_keys.join(', ')) : '')))}
        {!data.mcp_servers.length && <p className="eg-dim">{ENGINE_NAMES[engine]} <T>has no MCP servers set up.</T></p>}</div>
      <div className="eg-actions">
        {(freshSkills + freshMcp) > 1 && <button type="button" className="bm-btn ghost small" disabled={busy} onClick={() => setPicked(Object.fromEntries([...data.skills.filter(s => !s.in_vellum).map(s => [key('skill', s.name), true]), ...data.mcp_servers.filter(s => !s.in_vellum).map(s => [key('mcp', s.name), true])]))}><T>Select all</T></button>}
        <button type="button" className="bm-btn primary small" disabled={busy || !count} onClick={() => run({skills:chosen('skill'), mcp_servers:chosen('mcp')})}>{busy ? 'Bringing in…' : count ? 'Bring in ' + count : 'Bring in'}</button>
      </div>
      {(note || error) && <p className={error ? 'bm-error' : 'bm-saved'} role="status">{error || note}</p>}
    </div>;
  }

  function EngineCard({engine, onChanged}) {
    const [open, setOpen] = useState(false), [updating, setUpdating] = useState(false), [msg, setMsg] = useState(''), [error, setError] = useState('');
    const e = engine, acct = e.account || {};
    const update = () => { setUpdating(true); setError(''); setMsg('');
      api().update(e.id).then(res => { if (res.ok) setMsg(res.message); else setError(res.message); onChanged(res.engine); })
        .catch(err => setError(errText(err))).finally(() => setUpdating(false)); };
    // A personal Claude account's organization is just "<email>'s Organization": leave it out.
    const org = acct.organization && !(acct.email && acct.organization.includes(acct.email)) ? acct.organization : null;
    const who = [acct.email, org, acct.plan].filter(Boolean).join(' · ');
    const status = {ready:who ? 'Signed in · ' + who : 'Signed in', signed_out:'Not signed in', expired:'Sign-in ended', missing:'Not installed'}[e.status];
    return <div className={'eg-card' + (e.status === 'ready' ? '' : ' muted')}>
      <div className="eg-head">
        <EngineLogo id={e.id}/>
        <span className="eg-title"><b>{e.name === 'Claude' ? 'Claude Code' : e.name}{e.version && <span className="eg-ver">{e.version}</span>}</b><small>{status}</small></span>
        <span className={'eg-state ' + e.status}>{e.status === 'ready' ? 'Ready' : e.status === 'missing' ? 'Not found' : 'Needs attention'}</span>
      </div>
      {e.status === 'missing' && <p className="eg-dim"><T>Install it, then check again:</T> <code>{INSTALL[e.id]}</code></p>}
      {(e.status === 'signed_out' || e.status === 'expired') && <p className="eg-dim"><T>Run</T> <code>{SIGN_IN[e.id]}</code> <T>in a terminal and sign in, then check again.</T></p>}
      {e.update_available && <div className="eg-update"><span><b><T>Version</T> {e.latest} <T>is out.</T></b> <T>You have</T> {e.version}.</span>
        <button type="button" className="bm-btn primary small" disabled={updating} onClick={update}>{updating ? 'Updating…' : 'Update now'}</button></div>}
      {(msg || error) && <p className={error ? 'bm-error' : 'bm-saved'} role="status">{error || msg}</p>}
      {e.status === 'ready' && <Usage engine={e.id}/>}
      {e.installed && <div className={'eg-more' + (open ? ' open' : '')}>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><Ic n="plug" s={14}/><T>Skills and MCP servers</T><Ic n="down" s={14} className="chev"/></button>
        {open && <BringIn engine={e.id}/>}
      </div>}
    </div>;
  }

  function Section() {
    const [engines, setEngines] = useState(null), [error, setError] = useState(''), [checking, setChecking] = useState(false);
    const load = useCallback(() => { setChecking(true); return api().list().then(res => { setEngines(res.engines); setError(''); })
      .catch(err => setError(errText(err))).finally(() => setChecking(false)); }, []);
    useEffect(() => { load(); }, [load]);
    const replace = next => next && setEngines(list => (list || []).map(e => e.id === next.id ? next : e));
    return <section className="eg-section" aria-label={window.VellumI18n.t("Found on this computer")}>
      <div className="cfg-provider-heading"><div><h2><T>Found on this computer</T></h2><p><T>AI apps your bots can run on, with your own sign-in and plan. Choose one for a bot in its Model settings.</T></p></div>
        <button type="button" className="bm-btn ghost small" disabled={checking} onClick={load}><Ic n="refresh" s={13}/>{checking ? 'Checking…' : 'Check again'}</button></div>
      {error && <p className="bm-error" role="alert">{error}</p>}
      {!engines && !error && <p className="eg-dim"><T>Looking for Claude Code and Codex…</T></p>}
      <div className="eg-grid">{(engines || []).map(e => <EngineCard key={e.id} engine={e} onChanged={replace}/>)}</div>
    </section>;
  }

  // A bot's Model section: what answers for it (Vellum, Claude Code or Codex) and that app's model.
  function BotEngine({bot, vellumModels, onSave}) {
    const [engines, setEngines] = useState(null), [models, setModels] = useState([]), [fallback, setFallback] = useState(null);
    const engine = bot.engine || 'vellum';
    useEffect(() => { api().list(false).then(res => setEngines(res.engines)).catch(() => setEngines([])); }, []);
    useEffect(() => { if (engine === 'vellum') { setModels([]); return; }
      api().models(engine).then(res => { setModels(res.models || []); setFallback(res.default || null); }).catch(() => setModels([])); }, [engine]);
    const info = id => (engines || []).find(e => e.id === id);
    const sub = id => { const e = info(id); if (!engines) return 'Checking…'; if (!e || e.status === 'missing') return 'Not on this computer';
      if (e.status !== 'ready') return 'Sign in to use it'; return [e.account?.plan, 'its own tools and your plan'].filter(Boolean).join(' · '); };
    const list = engine === 'vellum' ? (vellumModels || []) : models;
    return <>
      <div className="bm-label"><T>Runs on</T></div>
      <div className="bm-engines" role="radiogroup" aria-label={window.VellumI18n.t("Runs on")}>
        <button type="button" role="radio" className="bm-engine" aria-pressed={engine === 'vellum'} aria-checked={engine === 'vellum'} onClick={() => engine !== 'vellum' && onSave({engine:'vellum'}, 'Runs on Vellum')}>
          <Ic n="bot" s={20}/><span><T>Vellum</T><small><T>Vellum's tools, apps and memory</T></small></span></button>
        {['claude', 'codex'].map(id => { const usable = info(id)?.status === 'ready' || engine === id;
          return <button key={id} type="button" role="radio" className="bm-engine" aria-pressed={engine === id} aria-checked={engine === id} disabled={!usable}
            onClick={() => engine !== id && onSave({engine:id}, 'Runs on ' + ENGINE_NAMES[id])}><EngineLogo id={id} size={22}/><span>{ENGINE_NAMES[id]}<small>{sub(id)}</small></span></button>; })}
      </div>
      {engine !== 'vellum' && <p className="bm-hint">{ENGINE_NAMES[engine]} <T>answers in</T> {bot.name}<T>'s own folder with its own tools. Vellum's app actions don't run in these chats.</T></p>}
      <label className="bm-label"><T>Model</T><select className="bm-field" value={bot.model || ''} onChange={e => onSave({model:e.target.value || null}, 'Saved')}>
        <option value="">{engine === 'vellum' ? 'Same as the composer' : 'Default' + (fallback ? ' (' + fallback.label + ')' : '')}</option>
        {list.map(m => <option key={m.id} value={m.id}>{m.label || m.name || m.id}</option>)}</select></label>
    </>;
  }

  // The composer's model chip in a bot that runs on Claude Code or Codex: that app's models by name, saved on
  // the bot (the app, not Vellum's model list, answers there). With no model picked, the chip names the model
  // the app uses by default, and picking that one again keeps following the app's default. Null for Vellum bots.
  const VENDOR = {claude:'anthropic', codex:'openai'};
  const modelCache = {};
  function useEngineComposer(bot, onUpdateBot) {
    const engine = bot && ['claude', 'codex'].includes(bot.engine) ? bot.engine : null;
    const [data, setData] = useState(engine ? modelCache[engine] || {models:[]} : {models:[]});
    useEffect(() => { if (!engine) return; let live = true;
      setData(modelCache[engine] || {models:[]});
      api().models(engine).then(res => { modelCache[engine] = {models:res.models || [], default:res.default || null}; if (live) setData(modelCache[engine]); }).catch(() => {});
      return () => { live = false; }; }, [engine]);
    if (!engine) return null;
    const tag = {provider:VENDOR[engine], source_label:ENGINE_NAMES[engine]};
    const list = data.models.map(m => ({id:m.id, label:m.label || m.id, ...tag}));
    const fallback = data.default;
    if (fallback && !list.some(m => m.id === fallback.id)) list.unshift({id:fallback.id, label:fallback.label || fallback.id, ...tag});
    if (bot.model && !list.some(m => m.id === bot.model)) list.push({id:bot.model, label:bot.model, ...tag});
    return {models:list, model:bot.model || fallback?.id || '',
      setModel:id => onUpdateBot({model:id === fallback?.id ? null : id}),
      // No provider switching or Vellum effort levels: the app chooses those itself.
      extras:{providerSources:[], onProviderChange:undefined, onReasoningChange:undefined}};
  }

  // Every ready app's models for the Bots model menu: [{engine, label, provider, models:[{id,label}], default}].
  let readyCache = null;
  function useEngineModels() {
    const [groups, setGroups] = useState(() => readyCache || []);
    useEffect(() => { let live = true;
      api().list(false).then(res => Promise.all((res.engines || []).filter(e => e.installed && e.status === 'ready' && VENDOR[e.id]).map(e =>
        (modelCache[e.id] ? Promise.resolve(modelCache[e.id]) : api().models(e.id).then(m => (modelCache[e.id] = {models:m.models || [], default:m.default || null})))
          .then(m => ({engine:e.id, label:ENGINE_NAMES[e.id], provider:VENDOR[e.id], models:m.models, default:m.default})).catch(() => null))))
        .then(list => { readyCache = list.filter(Boolean); if (live) setGroups(readyCache); }).catch(() => {});
      return () => { live = false; }; }, []);
    return groups;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.EnginesSettings = {Section, EngineCard, Usage, BringIn, BotEngine, EngineLogo, ENGINE_NAMES, INSTALL, SIGN_IN, useEngineComposer, useEngineModels};
})();
