/* Settings › Providers: the AI accounts Vellum can answer with through their own apps on this computer (Claude,
   ChatGPT through Codex, agents that speak ACP), laid out like T3 Code's Providers page. Every change is a
   providers.* App Action. Exposes window.VellumUI.ProvidersSettings = {Page, Logo, splitVisible, effortChoices, signIn}. */
(function () {
  const {useState, useEffect, useRef, useCallback} = React;
  const PATHS = {
    plus:'M12 5v14M5 12h14', refresh:'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6', up:'M12 19V5M6 11l6-6 6 6', down:'M12 5v14M6 13l6 6 6-6', check:'M5 12.5l4.5 4.5L19 7', x:'M6 6l12 12M18 6L6 18',
    laptop:'M4 5h16v11H4zM2 20h20', desktop:'M3 4h18v12H3zM8 20h8M12 16v4', server:'M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.01M7 16.5h.01', search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
    star:'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z', trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', link:'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
    lock:'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', terminal:'M4 6l6 6-6 6M12 18h8',
  };
  const Ic = ({n, s = 15, fill = 'none'}) => <svg width={s} height={s} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]}/></svg>;
  const ACCENTS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899'];
  const MONO = /^(openai|grok|opencode)\.svg$/;
  const errorText = err => String(err?.detail?.message || err?.message || err || 'That didn’t work.');

  function Logo({icon, name, size = 18}) {
    const [broken, setBroken] = useState(false);
    useEffect(() => setBroken(false), [icon]);
    if (!icon || broken) return <span className="pv-logo pv-letter" style={{width:size, height:size, fontSize:size * .6}} aria-hidden="true">{String(name || '?').slice(0, 1).toUpperCase()}</span>;
    if (MONO.test(icon)) return <span className="pv-logo pv-mono" style={{width:size, height:size, maskImage:`url(provider-icons/${icon})`, WebkitMaskImage:`url(provider-icons/${icon})`}} aria-hidden="true"/>;
    const remote = /^https:/.test(icon);
    return <img className={'pv-logo' + (remote ? ' pv-remote' : '')} src={remote ? icon : 'provider-icons/' + icon} width={size} height={size} alt="" onError={() => setBroken(true)}/>;
  }
  const Device = ({device, s = 14}) => device ? <span className="pv-device"><Ic n={device.kind === 'laptop' ? 'laptop' : device.kind === 'server' ? 'server' : 'desktop'} s={s}/>{device.name}</span> : null;
  const Toggle = ({on, label, onChange, disabled}) => <button type="button" role="switch" aria-checked={!!on} aria-label={label} disabled={disabled} className={'pv-toggle' + (on ? ' on' : '')}
    onClick={event => { event.stopPropagation(); onChange(!on); }}><span/></button>;

  function ago(seconds) {
    if (!seconds) return 'Not checked yet';
    const past = Math.max(0, Date.now() / 1000 - seconds);
    return past < 60 ? 'Checked just now' : past < 3600 ? `Checked ${Math.floor(past / 60)}m ago` : `Checked ${Math.floor(past / 3600)}h ago`;
  }
  function subtitle(p) {
    if (!p.enabled) return 'Disabled';
    if (p.install_state === 'downloading') return p.install_progress != null ? `Downloading… ${p.install_progress}%` : 'Downloading…';
    if (p.install_state === 'verifying') return 'Verifying…';
    if (p.install_state === 'failed') return 'Install failed';
    if (p.status === 'checking') return 'Checking…';
    if (!p.installed) return 'Not installed';
    if (p.auth.status === 'unauthenticated') return 'Not signed in';
    if (p.status === 'error') return 'Needs attention';
    return ['Authenticated', p.auth.label].filter(Boolean).join(' · ');
  }

  // The user's own click is the confirmation, as elsewhere in Settings. Where it matters, `ask` shows the question first.
  async function act(actionId, args, ask) {
    const api = window.VellumApi?.appActions;
    if (!api) throw new Error('Vellum is still starting.');
    const request = {action_id:actionId, arguments:args || {}}, context = {source:'ui'};
    let receipt = await api.dispatch(request, context);
    if (receipt?.status === 'confirmation_required' && receipt.confirmation) {
      if (ask && !await ask(receipt.message)) { await api.cancel(receipt.confirmation.token, context).catch(() => {}); return null; }
      receipt = await api.confirm(receipt.confirmation.token, request, context);
    }
    if (!receipt || ['failed', 'denied', 'unavailable'].includes(receipt.status)) throw new Error(receipt?.message || 'That didn’t work.');
    return receipt;
  }

  function Dialog({label, className, onClose, children}) {
    const ref = useRef(null);
    useEffect(() => {
      const el = ref.current;
      if (el.showModal) el.showModal(); else el.setAttribute('open', '');
      window.dispatchEvent(new Event('vellum:shell-overlay'));
      return () => { el.close?.(); requestAnimationFrame(() => window.dispatchEvent(new Event('vellum:shell-overlay'))); };
    }, []);
    return <dialog ref={ref} className={'pv-dialog ' + (className || '')} aria-label={label} data-shell-overlay="true" onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>{children}</dialog>;
  }

  function SelectField({value, options, label, onChange}) {
    const VSelect = window.VellumUI?.VSelect;
    if (VSelect) {
      return <VSelect value={value} onValueChange={onChange} ariaLabel={label} className="pv-select"
        options={options.map(o => ({value:o.id, label:o.label}))}/>;
    }
    return <select className="pv-input" aria-label={label} value={value} onChange={e => onChange(e.target.value)}>{options.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select>;
  }
  // Saves when you leave the field or press Enter.
  function Field({value, onSave, label, placeholder, mono, numeric}) {
    const [draft, setDraft] = useState(value || '');
    useEffect(() => setDraft(value || ''), [value]);
    const save = () => { if (draft.trim() !== (value || '')) onSave(draft.trim()); };
    return <input className={'pv-input' + (mono ? ' mono' : '')} aria-label={label} placeholder={placeholder} inputMode={numeric ? 'numeric' : undefined} value={draft} spellCheck={false} onChange={event => setDraft(event.target.value)} onBlur={save}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.stopPropagation(); setDraft(value || ''); } }}/>;
  }

  function Accent({value, onChange}) {
    const [open, setOpen] = useState(false);
    return <span className="pv-accent">
      <button type="button" className={'pv-accent-dot' + (value ? ' set' : '')} style={value ? {background:value} : undefined} aria-label={window.VellumI18n.t("Accent color")} aria-expanded={open} onClick={() => setOpen(!open)}>{!value && <Ic n="plus" s={12}/>}</button>
      {open && <span className="pv-accent-menu" role="group" aria-label={window.VellumI18n.t("Accent colors")}>
        {ACCENTS.map(color => <button type="button" key={color} style={{background:color}} aria-label={color} aria-pressed={value === color} onClick={() => { onChange(color); setOpen(false); }}/>)}
        <button type="button" className="none" aria-label={window.VellumI18n.t("No color")} onClick={() => { onChange(''); setOpen(false); }}><Ic n="x" s={11}/></button>
      </span>}
    </span>;
  }

  const Row = ({title, help, children, stack}) => <div className={'pv-row' + (stack ? ' stack' : '')}><div className="pv-row-t"><b>{title}</b>{help && <small>{help}</small>}</div><div className="pv-row-v">{children}</div></div>;
  const Section = ({title, children, end}) => <section className="pv-sec" aria-label={title}><h3>{title}{end}</h3>{children}</section>;

  function Variables({provider, save, onError}) {
    const [rows, setRows] = useState(provider.env), [dirty, setDirty] = useState(false);
    useEffect(() => { if (!dirty) setRows(provider.env); }, [provider.env, dirty]);
    const edit = (index, patch) => { setDirty(true); setRows(list => list.map((row, i) => i === index ? {...row, ...patch} : row)); };
    const store = async () => {
      const ok = await save({env:rows.map(r => ({name:r.name.trim(), sensitive:!!r.sensitive, value:r.sensitive ? '' : r.value}))});
      if (!ok) return;
      try { for (const row of rows) if (row.sensitive && row.value) await window.VellumApi.providers.setSecret(provider.id, row.name.trim(), row.value); setDirty(false); }
      catch (err) { onError(errorText(err)); }
    };
    return <>
      <Row title={window.VellumI18n.t("Variables")} help="API keys, base URLs, and other per-instance CLI settings."><button type="button" className="pv-btn" onClick={() => { setDirty(true); setRows([...rows, {name:'', value:'', sensitive:false}]); }}><Ic n="plus" s={13}/><T>Add variable</T></button></Row>
      {rows.map((row, i) => <div className="pv-var" key={i}>
        <input className="pv-input mono" aria-label={window.VellumI18n.t("Variable name")} placeholder={window.VellumI18n.t("NAME")} value={row.name} spellCheck={false} onChange={e => edit(i, {name:e.target.value})}/>
        <input className="pv-input mono" aria-label={window.VellumI18n.t("Variable value")} type={row.sensitive ? 'password' : 'text'} autoComplete="off" placeholder={row.sensitive ? 'Saved in your credential store' : 'value'} value={row.value} spellCheck={false} onChange={e => edit(i, {value:e.target.value})}/>
        <button type="button" className={'pv-icon' + (row.sensitive ? ' on' : '')} aria-pressed={!!row.sensitive} aria-label={window.VellumI18n.t("Keep secret")} data-tip="Keep secret" onClick={() => edit(i, {sensitive:!row.sensitive})}><Ic n="lock" s={14}/></button>
        <button type="button" className="pv-icon" aria-label={'Remove ' + (row.name || 'variable')} data-tip="Remove" onClick={() => { setDirty(true); setRows(rows.filter((_, j) => j !== i)); }}><Ic n="trash" s={14}/></button>
      </div>)}
      {dirty && <div className="pv-end"><button type="button" className="pv-btn ghost" onClick={() => setDirty(false)}><T>Cancel</T></button><button type="button" className="pv-btn primary" onClick={store}><T>Save variables</T></button></div>}
    </>;
  }

  function Models({provider, save}) {
    const [adding, setAdding] = useState(false), [draft, setDraft] = useState('');
    const list = provider.models, slugs = list.map(m => m.slug);
    const hidden = list.filter(m => m.hidden).map(m => m.slug), favorites = list.filter(m => m.favorite).map(m => m.slug), custom = list.filter(m => m.custom).map(m => m.slug);
    const flip = (values, slug) => values.includes(slug) ? values.filter(v => v !== slug) : [...values, slug];
    const move = (index, by) => { const order = [...slugs]; const [slug] = order.splice(index, 1); order.splice(index + by, 0, slug); save({models:{order}}); };
    const allOff = list.length > 0 && hidden.length === list.length;
    const addCustom = () => { const slug = draft.trim(); if (slug && !slugs.includes(slug)) save({models:{custom:[...custom, slug]}}); setDraft(''); setAdding(false); };
    return <Section title={window.VellumI18n.t("Models")} end={list.length > 0 && <span className="pv-sec-end"><button type="button" className="pv-link" onClick={() => save({models:{hidden:allOff ? [] : slugs}})}>{allOff ? 'Enable all' : 'Disable all'}</button><i>·</i>{list.length} <T>model</T>{list.length === 1 ? '' : 's'}</span>}>
      <p className="pv-note"><T>Choose which models appear in the composer’s picker. Starred models come first.</T></p>
      <div className="pv-models">
        {list.map((m, i) => <div className={'pv-model' + (m.hidden ? ' off' : '')} key={m.slug}>
          <button type="button" className={'pv-icon star' + (m.favorite ? ' on' : '')} aria-pressed={m.favorite} aria-label={(m.favorite ? 'Unstar ' : 'Star ') + m.name} onClick={() => save({models:{favorites:flip(favorites, m.slug)}})}><Ic n="star" s={14} fill={m.favorite ? 'currentColor' : 'none'}/></button>
          <span className="pv-model-t"><b>{m.name}</b>{m.slug !== m.name && <code>{m.slug}</code>}</span>
          {m.custom && <button type="button" className="pv-icon" aria-label={'Remove ' + m.name} onClick={() => save({models:{custom:custom.filter(s => s !== m.slug)}})}><Ic n="trash" s={13}/></button>}
          <button type="button" className="pv-icon" disabled={i === 0} aria-label={'Move ' + m.name + ' up'} onClick={() => move(i, -1)}><Ic n="up" s={13}/></button>
          <button type="button" className="pv-icon" disabled={i === list.length - 1} aria-label={'Move ' + m.name + ' down'} onClick={() => move(i, 1)}><Ic n="down" s={13}/></button>
          <Toggle on={!m.hidden} label={'Show ' + m.name} onChange={() => save({models:{hidden:flip(hidden, m.slug)}})}/>
        </div>)}
        {!list.length && <p className="pv-note">{provider.status === 'checking' ? 'Checking for models…' : 'Models appear here once it’s signed in.'}</p>}
      </div>
      {adding ? <form className="pv-var" onSubmit={e => { e.preventDefault(); addCustom(); }}><input className="pv-input mono" autoFocus aria-label={window.VellumI18n.t("Model name")} placeholder={window.VellumI18n.t("model-name")} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setAdding(false); } }}/><button type="submit" className="pv-btn primary"><T>Add</T></button></form>
        : <button type="button" className="pv-btn ghost" onClick={() => setAdding(true)}><Ic n="plus" s={13}/><T>Add custom model</T></button>}
    </Section>;
  }

  function Detail({provider:p, device, run, busy, onError, onReload}) {
    const [shown, setShown] = useState(false), [callbackDraft, setCallbackDraft] = useState(''), [submittingCb, setSubmittingCb] = useState(false);
    useEffect(() => { if (!p.auth_url) setCallbackDraft(''); }, [p.auth_url]);
    const save = patch => run('providers.update', {provider:p.id, ...patch});
    const signedIn = p.auth.status === 'authenticated';
    const authMethod = p.config?.auth_method || 'oauth-personal';
    const hasUsage = ['claude', 'codex'].includes(p.driver) || (p.driver === 'antigravity' && ['oauth-personal', 'oauth-business'].includes(authMethod));
    const fetchUsage = useCallback(fresh => window.VellumApi.providers.usage(p.id, fresh), [p.id]);
    const email = p.auth.email && <button type="button" className={'pv-email' + (shown ? ' shown' : '')} aria-label={shown ? 'Hide email' : 'Show email'} onClick={() => setShown(!shown)}>{shown ? p.auth.email : p.auth.email.replace(/[^@.]/g, '•')}</button>;
    const Usage = window.VellumUI.EnginesSettings?.Usage;
    const submitCallback = async () => {
      const value = callbackDraft.trim();
      if (!value || submittingCb) return;
      setSubmittingCb(true);
      try { await window.VellumApi.providers.submitAuthCallback(p.id, value); setCallbackDraft(''); onReload?.(); }
      catch (err) { onError(errorText(err)); }
      finally { setSubmittingCb(false); }
    };
    const visibleFields = p.fields.filter(f => !(p.driver === 'antigravity' && ['gcp_project', 'gcp_location'].includes(f.key) && !['oauth-business', 'agent-platform'].includes(authMethod)));
    return <div className="pv-detail">
      <header className="pv-detail-head"><Logo icon={p.icon} name={p.name} size={22}/><h2>{p.name}</h2>{p.version && <code>v{p.version}</code>}
        {p.update_available && <button type="button" className="pv-btn" disabled={!!busy} onClick={() => run('providers.update_app', {provider:p.id})}><Ic n="up" s={13}/>{busy === 'providers.update_app' ? 'Updating…' : 'Update to ' + p.latest}</button>}</header>
      <Section title={window.VellumI18n.t("Status")}><div className="pv-status"><span className={'pv-dot ' + (p.enabled ? p.status : 'disabled')}/><span>
        {signedIn && p.enabled ? <><T>Authenticated</T>{email && <> <T>as</T> {email}</>}{p.auth.label && <> · {p.auth.label}</>}</> : <>{p.enabled && p.message || subtitle(p)}{!p.installed && p.install_command && <> <T>Install it with</T> <code>{p.install_command}</code>, then check again.</>}</>}
      </span></div></Section>
      <Row title={window.VellumI18n.t("Display name")} help="Shown in the provider list and the model picker."><Accent value={p.accent} onChange={accent => save({accent})}/><Field label={window.VellumI18n.t("Display name")} value={p.name} placeholder={p.driver_name} onSave={name => save({name})}/></Row>
      {hasUsage && <><Row title={window.VellumI18n.t("Usage access")} help="Reads how much of the plan is used."><Toggle on={p.usage_access} label={window.VellumI18n.t("Usage access")} onChange={usage_access => save({usage_access})}/></Row>
        {p.usage_access && signedIn && p.enabled && Usage && <div className="pv-usage"><Usage engine={p.driver} fetchUsage={fetchUsage}/></div>}</>}
      <Row title={window.VellumI18n.t("Vellum tools")} help="Lets it use your apps, chats, schedule and settings in Vellum."><Toggle on={p.vellum_tools} label={window.VellumI18n.t("Vellum tools")} onChange={vellum_tools => save({vellum_tools})}/></Row>
      <Section title={window.VellumI18n.t("Setup")}>
        <Row title={window.VellumI18n.t("Environment")} help="Device that runs this provider."><Device device={device}/></Row>
        <Row title={window.VellumI18n.t("Runtime")} help={'Install and manage ' + p.driver_name + '.'}>
          {p.install_state === 'downloading' || p.install_state === 'verifying' ? <span className="pv-install">
            <span className="pv-dim">{p.install_state === 'verifying' ? 'Verifying…' : p.install_downloaded_mb != null && p.install_total_mb != null ? `${p.install_downloaded_mb} / ${p.install_total_mb} MB` : 'Downloading…'}</span>
            <span className="pv-progress" role="progressbar" aria-valuenow={p.install_progress ?? undefined} aria-valuemin={0} aria-valuemax={100}><span style={{width:(p.install_progress ?? 100) + '%'}} className={p.install_progress == null ? 'indet' : ''}/></span>
          </span> : p.installed ? <span className="pv-dim"><T>Installed.</T></span> : p.can_install ? <button type="button" className="pv-btn primary" disabled={!!busy} onClick={() => run('providers.update_app', {provider:p.id})}>{p.install_state === 'failed' ? 'Retry installation' : 'Install ' + p.driver_name}</button> : <span className="pv-dim">{p.status === 'checking' ? 'Checking…' : 'Not installed.'}{p.docs && <a className="pv-link" href={p.docs} target="_blank" rel="noreferrer"><T>Get it</T></a>}</span>}
        </Row>
        <Row title={window.VellumI18n.t("Account")} help={signedIn ? <><T>Signed in</T>{email && <> <T>as</T> {email}</>}.</> : p.auth_url ? 'Open the Google sign-in link, or paste the redirect URL or code below.' : 'Sign in with your own account.'}>
          {p.auth_url && !signedIn && <a className="pv-btn primary" href={p.auth_url} target="_blank" rel="noreferrer"><Ic n="link" s={13}/><T>Open sign-in link</T></a>}
          {p.can_sign_in && !p.auth_url && <button type="button" className={'pv-btn' + (signedIn ? '' : ' primary')} disabled={!!busy} onClick={() => run('providers.sign_in', {provider:p.id})}>{signedIn ? 'Change account' : 'Sign in'}</button>}
          {p.can_sign_out && <button type="button" className="pv-btn" disabled={!!busy} onClick={() => run('providers.sign_out', {provider:p.id}, true)}><T>Sign out</T></button>}
          {!p.can_sign_in && !p.can_sign_out && !p.auth_url && <span className="pv-dim">{signedIn ? 'Managed by its own app.' : '—'}</span>}
        </Row>
        {p.auth_url && !signedIn && <form className="pv-var pv-callback" onSubmit={e => { e.preventDefault(); submitCallback(); }}>
          <input className="pv-input mono" aria-label="Redirect URL or sign-in code" placeholder="Paste redirect URL or code…" value={callbackDraft} spellCheck={false} onChange={e => setCallbackDraft(e.target.value)}/>
          <button type="submit" className="pv-btn" disabled={!callbackDraft.trim() || submittingCb}>{submittingCb ? 'Sending…' : 'Complete'}</button>
        </form>}
      </Section>
      {visibleFields.length > 0 && <Section title={window.VellumI18n.t("Runtime")}>{visibleFields.map(f => <Row key={f.key} stack={!f.options?.length} title={f.label} help={f.help}>
        {f.options?.length ? <SelectField label={f.label} value={p.config[f.key] || f.placeholder || f.options[0].id} options={f.options} onChange={value => save({config:{[f.key]:value}})}/>
          : <Field label={f.label} value={p.config[f.key]} placeholder={f.placeholder} mono onSave={value => save({config:{[f.key]:value}})}/>}
      </Row>)}</Section>}
      <Section title={window.VellumI18n.t("Environment")}><Variables provider={p} save={save} onError={onError}/></Section>
      <Models provider={p} save={save}/>
      {!p.default && <div className="pv-end"><button type="button" className="pv-btn danger" disabled={!!busy} onClick={() => run('providers.remove', {provider:p.id}, true)}><Ic n="trash" s={13}/><T>Remove provider</T></button></div>}
    </div>;
  }

  // ---------------------------------------------------------------- Add provider
  const STEPS = ['Provider', 'Identity', 'Config'];
  function AddDialog({view, onClose, onAdded}) {
    const [step, setStep] = useState(0), [driver, setDriver] = useState('codex'), [agent, setAgent] = useState(null), [more, setMore] = useState(false);
    const [registry, setRegistry] = useState(null), [query, setQuery] = useState('');
    const [name, setName] = useState(''), [id, setId] = useState(''), [accent, setAccent] = useState(''), [config, setConfig] = useState({});
    const [busy, setBusy] = useState(''), [error, setError] = useState('');
    const drivers = view.drivers, chosen = drivers.find(d => d.id === driver);
    const taken = view.instances.map(p => p.id);
    useEffect(() => { if (more && !registry) window.VellumApi.providers.registry().then(setRegistry).catch(err => setRegistry({agents:[], error:errorText(err)})); }, [more, registry]);
    const freeId = wanted => {
      const base = /^[A-Za-z]/.test(wanted) ? wanted.replace(/[^A-Za-z0-9_-]/g, '_') : 'agent_' + wanted;
      let next = base, n = 2;
      while (taken.includes(next)) next = base + '_' + n++;
      return next;
    };
    const pick = value => { setDriver(value); setAgent(null); setConfig({}); setError(''); };
    const identify = (nextDriver, nextAgent) => {
      setDriver(nextDriver); setAgent(nextAgent); setConfig({}); setError(''); setName('');
      setId(nextAgent ? freeId(nextAgent.id) : drivers.find(d => d.id === nextDriver)?.next_id || 'agent');
      setStep(1);
    };
    const back = () => { if (step === 1) { setAgent(null); if (driver === 'acp') setDriver('codex'); } setStep(step - 1); setError(''); };
    const fields = agent ? [{key:'launch_args', label:'Launch arguments', help:'Additional arguments passed to this agent when it starts.'}] : chosen?.fields || [];
    const idOk = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(id), idFree = !taken.includes(id);
    const add = async (given, signIn) => {
      setBusy(signIn ? 'sign' : 'add'); setError('');
      try {
        const receipt = await act('providers.add', given);
        const added = receipt?.result?.provider || given.id;
        let note = receipt?.message || '';
        if (signIn) note = (await act('providers.sign_in', {provider:added}))?.message || note;
        onAdded(added, note, signIn);
      } catch (err) { setError(errorText(err)); setBusy(''); }
    };
    // A second account of the same kind keeps its own sign-in in its own folder.
    const signInNew = () => add({driver, id:chosen.next_id, config:{home_path:`~/.${driver}-${chosen.next_id}`}}, true);
    const tile = d => <button type="button" key={d.id} className={'pv-tile' + (driver === d.id ? ' on' : '')} aria-pressed={driver === d.id} onClick={() => pick(d.id)}><Logo icon={d.icon} name={d.name} size={20}/><b>{d.name}</b>{d.badge && <em>{d.badge}</em>}{driver === d.id && <span className="pv-tick"><Ic n="check" s={11}/></span>}</button>;
    const hits = (registry?.agents || []).filter(a => `${a.name} ${a.description} ${a.id}`.toLowerCase().includes(query.trim().toLowerCase()));
    const account = !agent && ['codex', 'claude'].includes(driver);
    return <Dialog label={window.VellumI18n.t("Add provider")} className="pv-add" onClose={() => { if (!busy) onClose(); }}>
      <header><h2><T>Add provider</T></h2><p><T>Add an account or configure a provider on</T> {view.device.name}.</p><button type="button" className="pv-icon pv-x" aria-label={window.VellumI18n.t("Close")} disabled={!!busy} onClick={onClose}><Ic n="x" s={16}/></button></header>
      <ol className="pv-steps">{STEPS.map((label, i) => <li key={label} className={i === step ? 'now' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}><span>{i < step ? <Ic n="check" s={12}/> : i + 1}</span>{label}</li>)}</ol>
      <div className="pv-add-body">
        {step === 0 && <>
          <div className="pv-tiles">{drivers.filter(d => !d.more || (more && d.id !== 'acp')).map(tile)}</div>
          {!more ? <button type="button" className="pv-more" onClick={() => setMore(true)}><T>Show more</T></button> : <>
            <div className="pv-or"><span><T>Or choose from ACP Registry</T></span></div>
            <label className="pv-search"><Ic n="search" s={14}/><input type="search" aria-label={window.VellumI18n.t("Search agents")} placeholder={window.VellumI18n.t("Search agents…")} value={query} onChange={e => setQuery(e.target.value)}/></label>
            <div className="pv-reg" role="list">
              <div className="pv-reg-row" role="listitem"><span className="pv-reg-ic"><Ic n="terminal" s={16}/></span><span className="pv-reg-t"><b><T>Enter manually</T></b><small><T>Local ACP command</T></small></span><button type="button" className="pv-btn" onClick={() => identify('acp', null)}><T>Add</T></button></div>
              {hits.map(a => <div className="pv-reg-row" role="listitem" key={a.id}><span className="pv-reg-ic"><Logo icon={a.icon} name={a.name} size={18}/></span><span className="pv-reg-t"><b>{a.name}</b><small>{a.description}</small></span>
                {a.link && <a className="pv-icon" href={a.link} target="_blank" rel="noreferrer" aria-label={a.name + ' website'}><Ic n="link" s={14}/></a>}<button type="button" className="pv-btn" aria-label={'Add ' + a.name} onClick={() => identify('acp', a)}><T>Add</T></button></div>)}
              {!registry && <p className="pv-note"><T>Loading the ACP Registry…</T></p>}
              {registry?.error && <p className="pv-note" role="alert">{registry.error}</p>}
              {registry && !hits.length && query && <p className="pv-note"><T>No agents match “</T>{query}”.</p>}
            </div></>}
        </>}
        {step === 1 && <div className="pv-form">
          <label><b><T>Label</T></b><input className="pv-input" autoFocus placeholder={agent ? agent.name : chosen?.name} value={name} maxLength={60} onChange={e => setName(e.target.value)}/><small><T>Shown in the provider list.</T></small></label>
          <label><b><T>Instance ID</T></b><input className="pv-input mono" value={id} maxLength={41} spellCheck={false} aria-invalid={!idOk || !idFree} onChange={e => setId(e.target.value)}/><small>{!idFree ? id + ' is already in use.' : 'Letters, digits, ‘-’, or ‘_’.'}</small></label>
          <div className="pv-form-l"><b><T>Accent color</T></b><span className="pv-colors">{ACCENTS.map(c => <button type="button" key={c} style={{background:c}} aria-label={c} aria-pressed={accent === c} onClick={() => setAccent(accent === c ? '' : c)}/>)}</span><small><T>Optional marker shown in the picker.</T></small></div>
        </div>}
        {step === 2 && <div className="pv-form">
          {fields.filter(f => !(driver === 'antigravity' && ['gcp_project', 'gcp_location'].includes(f.key) && !['oauth-business', 'agent-platform'].includes(config.auth_method || 'oauth-personal'))).map((f, i) => <label key={f.key}><b>{f.label}</b>
            {f.options?.length ? <SelectField label={f.label} value={config[f.key] || f.placeholder || f.options[0].id} options={f.options} onChange={value => setConfig({...config, [f.key]:value})}/>
              : <input className="pv-input mono" autoFocus={i === 0} placeholder={f.placeholder} value={config[f.key] || ''} spellCheck={false} onChange={e => setConfig({...config, [f.key]:e.target.value})}/>}
            <small>{f.help}</small></label>)}
          {agent && <p className="pv-note"><T>Vellum downloads</T> {agent.name}<T>’s</T> {agent.install === 'download' ? 'program' : 'package'} <T>and runs it on this computer.</T></p>}
        </div>}
        {error && <p className="pv-error" role="alert">{error}</p>}
      </div>
      <footer>
        {step === 0 ? <button type="button" className="pv-btn" disabled={!!busy} onClick={onClose}><T>Cancel</T></button> : <button type="button" className="pv-btn" disabled={!!busy} onClick={back}><T>Back</T></button>}
        {step === 0 && account && <><button type="button" className="pv-btn" disabled={!!busy} onClick={() => identify(driver, null)}><T>Configure manually</T></button><button type="button" className="pv-btn primary" disabled={!!busy} onClick={signInNew}>{busy === 'sign' ? 'Opening sign-in…' : 'Sign in to ' + chosen.name}</button></>}
        {step === 0 && !account && <button type="button" className="pv-btn primary" onClick={() => identify(driver, null)}><T>Next</T></button>}
        {step === 1 && <button type="button" className="pv-btn primary" disabled={!idOk || !idFree} onClick={() => setStep(2)}><T>Next</T></button>}
        {step === 2 && <button type="button" className="pv-btn primary" disabled={!!busy || (driver === 'acp' && !agent && !config.command?.trim())} onClick={() => add({...(agent ? {agent:agent.id} : {driver}), id, name, accent, config})}>{busy ? (agent ? 'Downloading…' : 'Adding…') : 'Add instance'}</button>}
      </footer>
    </Dialog>;
  }

  function Page() {
    const [view, setView] = useState(null), [selected, setSelected] = useState(''), [adding, setAdding] = useState(false), [busy, setBusy] = useState(''), [note, setNote] = useState(''), [error, setError] = useState('');
    const [question, setQuestion] = useState(null), [signingIn, setSigningIn] = useState('');
    const mark = useRef('');
    const load = useCallback(() => window.VellumApi.providers.view().then(next => {
      setView(next);
      // The composer's picker follows what is usable now.
      const now = JSON.stringify(next.instances.map(p => [p.id, p.enabled, p.status, p.name, p.accent, p.models.map(m => [m.slug, m.hidden, m.favorite])]));
      if (mark.current && mark.current !== now) window.dispatchEvent(new Event('vellum:model-provider-changed'));
      mark.current = now;
      return next;
    }).catch(err => setError(errorText(err))), []);
    useEffect(() => { load(); }, [load]);
    const checking = !!view?.instances.some(p => p.status === 'checking' || p.install_state === 'downloading' || p.install_state === 'verifying');
    useEffect(() => { const timer = setInterval(load, checking || signingIn ? 1500 : 20000); return () => clearInterval(timer); }, [checking, signingIn, load]);
    const ask = message => new Promise(resolve => setQuestion({message, answer:yes => { setQuestion(null); resolve(yes); }}));
    const run = useCallback(async (actionId, args, confirm) => {
      setBusy(actionId); setError(''); if (actionId !== 'providers.update') setNote('');
      try {
        const receipt = await act(actionId, args, confirm ? ask : null);
        if (receipt && !['providers.update', 'providers.check', 'providers.interval'].includes(actionId)) setNote(receipt.message || '');
        if (actionId === 'providers.sign_in') setSigningIn(args.provider);
        await load();
        return !!receipt;
      } catch (err) { await load(); setError(errorText(err)); return false; }
      finally { setBusy(''); }
    }, [load]);
    // Back from the browser or the sign-in window: see whether it worked.
    useEffect(() => { if (!signingIn) return; const back = () => run('providers.check', {provider:signingIn}); window.addEventListener('focus', back); return () => window.removeEventListener('focus', back); }, [signingIn, run]);
    useEffect(() => { const p = view?.instances.find(x => x.id === signingIn); if (p && p.auth.status === 'authenticated' && p.status === 'ready') { setSigningIn(''); setNote(p.name + ' is signed in.'); } }, [view, signingIn]);
    if (!view) return <div className="pv-page"><header className="pv-head"><h1><T>Providers</T></h1></header>{error ? <p className="pv-error" role="alert">{error}</p> : <p className="pv-note"><T>Looking for your AI accounts…</T></p>}</div>;
    const current = view.instances.find(p => p.id === selected) || view.instances[0];
    const updates = view.instances.filter(p => p.enabled && p.update_available).length;
    const working = busy === 'providers.check' || checking;
    return <div className="pv-page">
      <p className="pv-scope"><T>Applying settings on</T> <Device device={view.device}/></p>
      <header className="pv-head"><h1><T>Providers</T></h1><button type="button" className="pv-icon" aria-label={window.VellumI18n.t("Add provider")} data-tip="Add provider" onClick={() => setAdding(true)}><Ic n="plus" s={16}/></button>
        <span className="pv-head-end">{updates > 0 && <button type="button" className="pv-btn" disabled={!!busy} onClick={() => run('providers.update_app', {})}>{busy === 'providers.update_app' ? 'Updating…' : 'Update all'}</button>}
          <button type="button" className={'pv-checked' + (working ? ' spin' : '')} disabled={working} onClick={() => run('providers.check', {})}><Ic n="refresh" s={13}/>{working ? 'Checking…' : ago(view.checked_at)}</button></span></header>
      {(error || note) && <p className={error ? 'pv-error' : 'pv-said'} role={error ? 'alert' : 'status'}>{error || note}</p>}
      <div className="pv-card">
        <div className="pv-list" role="listbox" aria-label={window.VellumI18n.t("Providers")}>
          {view.instances.map(p => <div key={p.id} role="option" tabIndex={0} aria-selected={p.id === current.id} className={'pv-item' + (p.id === current.id ? ' on' : '') + (p.enabled ? '' : ' off')} style={p.accent ? {'--pv-accent':p.accent} : undefined}
            onClick={() => setSelected(p.id)} onKeyDown={e => { if (e.target === e.currentTarget && ['Enter', ' '].includes(e.key)) { e.preventDefault(); setSelected(p.id); } }}>
            <Logo icon={p.icon} name={p.name}/><span className="pv-item-t"><span><b>{p.name}</b>{p.version && <code>v{p.version}</code>}{p.update_available && <span className="pv-up" data-tip={'Version ' + p.latest + ' is out'}><Ic n="up" s={10}/></span>}</span><small>{subtitle(p)}</small></span>
            <Toggle on={p.enabled} label={'Use ' + p.name} onChange={enabled => run('providers.update', {provider:p.id, enabled})}/>
          </div>)}
          <button type="button" className="pv-item pv-item-add" onClick={() => setAdding(true)}><Ic n="plus" s={15}/><T>Add provider</T></button>
        </div>
        <Detail key={current.id} provider={current} device={view.device} run={run} busy={busy} onError={setError} onReload={load}/>
      </div>
      <section className="pv-advanced" aria-label={window.VellumI18n.t("Advanced")}><h3><T>Advanced</T></h3><div className="pv-adv-card"><Row title={window.VellumI18n.t("Health check interval")} help="Refresh provider status, versions, and models in the background. Set to 0 to disable.">
        <span className="pv-stepper"><button type="button" aria-label={window.VellumI18n.t("Less")} disabled={view.health_interval <= 0} onClick={() => run('providers.interval', {seconds:Math.max(0, view.health_interval - 30)})}>−</button>
          <Field label={window.VellumI18n.t("Health check interval in seconds")} numeric value={String(view.health_interval)} onSave={v => run('providers.interval', {seconds:Math.max(0, Math.min(86400, parseInt(v, 10) || 0))})}/>
          <button type="button" aria-label={window.VellumI18n.t("More")} onClick={() => run('providers.interval', {seconds:view.health_interval + 30})}>+</button></span><span className="pv-dim"><T>seconds</T></span></Row></div></section>
      {adding && <AddDialog view={view} onClose={() => setAdding(false)} onAdded={(id, text, signIn) => { setAdding(false); setSelected(id); setNote(text); if (signIn) setSigningIn(id); load(); }}/>}
      {question && <Dialog label={question.message} className="pv-ask" onClose={() => question.answer(false)}><p>{question.message}</p><footer><button type="button" className="pv-btn" autoFocus onClick={() => question.answer(false)}><T>Cancel</T></button><button type="button" className="pv-btn danger" onClick={() => question.answer(true)}>{/^Sign out/.test(question.message) ? 'Sign out' : 'Remove'}</button></footer></Dialog>}
    </div>;
  }

  // ---------------------------------------------------------------- for the composer's model picker
  // Starred models first; models the provider calls legacy wait behind "Show more", except the one in use.
  function splitVisible(models, current) {
    const first = [...models].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite));
    const main = first.filter(m => !m.legacy || m.favorite || m.id === current);
    return main.length ? {main, rest:first.filter(m => !main.includes(m))} : {main:first, rest:[]};
  }
  // Vellum's names for the provider's own effort levels, in its order.
  const EFFORTS = {low:['light', 'Low'], medium:['medium', 'Medium'], high:['high', 'High'], xhigh:['extra high', 'Extra High'], max:['max', 'Max']};
  const effortChoices = model => (model?.efforts || []).map(e => EFFORTS[e.id]).filter(Boolean);

  // Sign in from the picker: start it, then watch for it to finish so the models appear by themselves.
  let watching = 0;
  async function signIn(provider) {
    const receipt = await act('providers.sign_in', {provider});
    const mine = ++watching, until = Date.now() + 5 * 60000;
    const look = async () => {
      if (mine !== watching || Date.now() > until) return;
      const now = await act('providers.check', {provider}).then(() => window.VellumApi.providers.view()).catch(() => null);
      const p = now?.instances.find(x => x.id === provider);
      if (p?.auth.status === 'authenticated') window.dispatchEvent(new Event('vellum:model-provider-changed'));
      else setTimeout(look, 4000);
    };
    setTimeout(look, 6000);
    return receipt?.message || '';
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.ProvidersSettings = {Page, Logo, splitVisible, effortChoices, signIn};
})();
