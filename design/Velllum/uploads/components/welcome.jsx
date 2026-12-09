/* First run, after T3 Code: one page that says which AI agents on this computer are ready, finds the
   user's projects from their Claude Code and Codex history, and (later) connects a phone. "Set up" on
   Vellum's own model opens the guided setup (onboarding.jsx). Exposes window.VellumUI.Welcome. */
(function () {
  const {useState, useEffect, useCallback} = React;
  const PATHS = {
    check:'M5 12.5l4.5 4.5L19 7', plus:'M12 5v14M5 12h14', up:'M6 15l6-6 6 6', down:'M6 9l6 6 6-6', folder:'M3 6h6l2 2h10v11H3z M14 13a2 2 0 1 0 0 .01M16 15l2 2',
    phone:'M8 3h8v18H8zM11 18h2', registry:'M4 12c2-4 4-4 6 0s4 4 6 0 4-4 6 0', refresh:'M21 12a9 9 0 1 1-2.6-6.4M21 3v6h-6',
  };
  const Ic = ({n, s = 16}) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]}/></svg>;
  const errorText = err => String(err?.detail?.message || err?.message || err || 'That didn’t work.');
  async function act(actionId, args) {
    const api = window.VellumApi.appActions, request = {request_id:'welcome_' + crypto.randomUUID(), action_id:actionId, arguments:args || {}}, context = {source:'ui'};
    let receipt = await api.dispatch(request, context);
    // The user's own click in setup is the confirmation, as in the rest of first-run setup.
    if (receipt?.status === 'confirmation_required' && receipt.confirmation) receipt = await api.confirm(receipt.confirmation.token, request, context);
    if (!receipt || ['failed', 'denied', 'unavailable'].includes(receipt.status)) throw new Error(receipt?.message || 'That didn’t work.');
    return receipt;
  }
  const ready = p => p.enabled && p.installed && p.auth.status === 'authenticated' && p.status === 'ready';
  const Logo = props => window.VellumUI.ProvidersSettings ? <window.VellumUI.ProvidersSettings.Logo {...props}/> : null;

  function Agent({p, onChanged, onError}) {
    const [busy, setBusy] = useState(false), [open, setOpen] = useState(false);
    const run = async work => { setBusy(true); onError(''); try { await work(); await onChanged(); } catch (err) { onError(errorText(err)); } finally { setBusy(false); } };
    const status = ready(p) ? <span className="wl-ok"><Ic n="check" s={13}/>Ready{p.auth.label && <em> · {p.auth.label}</em>}</span>
      : p.status === 'checking' ? 'Checking…' : !p.enabled ? 'Off' : !p.installed ? 'Not installed' : p.auth.status === 'unauthenticated' ? 'Not set up' : (p.message || 'Needs attention');
    const setUp = () => {
      if (!p.enabled) return run(() => act('providers.update', {provider:p.id, enabled:true}));
      if (!p.installed) return setOpen(!open);
      return run(() => window.VellumUI.ProvidersSettings.signIn(p.id));
    };
    return <div className="wl-agent">
      <Logo icon={p.icon} name={p.name} size={22}/>
      <div className="wl-agent-t"><b>{p.name}</b><small>{status}</small>
        {open && !p.installed && <div className="wl-install">{p.install_command ? <>Install it, then check again:<code>{p.install_command}</code></> : 'Install it from its website, then check again.'}
          <button type="button" className="wl-btn" disabled={busy} onClick={() => run(() => act('providers.check', {provider:p.id}))}><Ic n="refresh" s={13}/>Check again</button></div>}
      </div>
      {!ready(p) && p.status !== 'checking' && <button type="button" className="wl-btn primary" disabled={busy} onClick={setUp}>{busy ? 'Opening…' : !p.enabled ? 'Turn on' : 'Set up'}</button>}
    </div>;
  }

  // Vellum's own model, chosen in place (the same pickers as the guided setup).
  function VellumSetup({api, model, setModel, onError}) {
    const parts = window.VellumUI.onboardingParts || {};
    const [scan, setScan] = useState(null), [choice, setChoice] = useState(null), [keys, setKeys] = useState({}), [plans, setPlans] = useState({});
    const [ollama, setOllama] = useState(null), [busy, setBusy] = useState(false);
    useEffect(() => { if (!scan) api.hardware().then(setScan).catch(() => setScan({error: true})); }, []);
    useEffect(() => {
      if (!model?.pull || (model.pull.state !== 'pulling' && model.pull.context_state !== 'sizing')) return;
      const timer = setInterval(() => api.ollama().then(status => setModel(current => ({...current, pull:status.pull}))).catch(() => {}), 1500);
      return () => clearInterval(timer);
    }, [model?.pull?.state, model?.pull?.context_state]);
    const needsKey = choice?.kind === 'cloud' && !keys[choice.id] && !plans[choice.id] && !choice.configured;
    const use = async () => {
      setBusy(true); onError('');
      try {
        if (choice.kind === 'cloud') { if (keys[choice.id]) await api.saveKey(choice.id, keys[choice.id]); setModel({choice}); }
        else { const status = await api.ollama(); setOllama(status); if (!status.running) return; setModel({choice, pull:await api.pull(choice.id)}); }
      } catch (err) { onError(errorText(err)); } finally { setBusy(false); }
    };
    if (model?.choice) return <div className="wl-setup done">{parts.PullProgress && model.pull ? <parts.PullProgress pull={model.pull}/> : <p className="wl-note">Vellum will use {model.choice.label}.</p>}
      <button type="button" className="wl-btn small" onClick={() => setModel(null)}>Change</button></div>;
    if (!parts.Model) return null;
    return <div className="wl-setup">
      <parts.Model api={api} scan={scan} setScan={setScan} choice={choice} setChoice={setChoice} keys={keys} setKeys={setKeys} plans={plans} setPlans={setPlans}/>
      {ollama && !ollama.running && parts.OllamaNeeded && <parts.OllamaNeeded status={ollama} onRetry={use} checking={busy}/>}
      <div className="wl-setup-foot"><button type="button" className="wl-btn primary" disabled={!choice || needsKey || busy} onClick={use}>{busy ? 'Setting up…' : !choice ? 'Choose a model' : choice.kind === 'local' ? 'Download ' + choice.label : 'Use ' + choice.label}</button></div>
    </div>;
  }

  function Agents({view, reload, onVellum, vellumOpen, vellumDone, children, onError}) {
    const [more, setMore] = useState(false), [registry, setRegistry] = useState(null), [all, setAll] = useState(false), [adding, setAdding] = useState('');
    useEffect(() => { if (more && !registry) window.VellumApi.providers.registry().then(setRegistry).catch(err => setRegistry({agents:[], error:errorText(err)})); }, [more, registry]);
    const usage = view.instances.every(p => p.usage_access);
    const taken = view.instances.map(p => p.id);
    const turnOn = async agent => {
      let id = agent.id.replace(/[^A-Za-z0-9_-]/g, '_'); if (!/^[A-Za-z]/.test(id)) id = 'agent_' + id;
      for (let n = 2; taken.includes(id); n++) id = id.replace(/_\d+$/, '') + '_' + n;
      setAdding(agent.id); onError('');
      try { await act('providers.add', {agent:agent.id, id, name:agent.name}); setRegistry(null); await reload(); } catch (err) { onError(errorText(err)); } finally { setAdding(''); }
    };
    const choices = (registry?.agents || []).filter(a => !a.added);
    return <>
      {view.instances.map(p => <Agent key={p.id} p={p} onChanged={reload} onError={onError}/>)}
      <div className="wl-agent">
        <img className="wl-vellum" src="assets/brand/vellum-icon-orange.png" alt=""/>
        <div className="wl-agent-t"><b>Vellum</b><small>Its own model, on this computer or in the cloud. Optional if an agent above is ready.</small></div>
        {vellumDone ? <span className="wl-ok"><Ic n="check" s={13}/>Ready<em> · {vellumDone}</em></span> : <button type="button" className="wl-btn" aria-expanded={vellumOpen} onClick={onVellum}>{vellumOpen ? 'Close' : 'Set up'}</button>}
      </div>
      {vellumOpen && children}
      <button type="button" className="wl-more" aria-expanded={more} onClick={() => setMore(!more)}><Ic n="plus" s={17}/><span>Add more agents</span><Ic n={more ? 'up' : 'down'} s={15}/></button>
      {more && <>
        {!registry ? <p className="wl-note">Looking up agents…</p> : registry.error && !choices.length ? <p className="wl-note">{registry.error}</p> :
          <div className="wl-grid">{(all ? choices : choices.slice(0, 6)).map(a => <div key={a.id} className="wl-tile"><Logo icon={a.icon} name={a.name} size={20}/><span title={a.description}>{a.name}</span>
            <button type="button" className="wl-btn small" disabled={!!adding} onClick={() => turnOn(a)}>{adding === a.id ? 'Adding…' : 'Turn on'}</button></div>)}</div>}
        {choices.length > 6 && <div className="wl-agent wl-registry"><Ic n="registry" s={20}/><div className="wl-agent-t"><span>More agents in the ACP Registry</span></div>
          <button type="button" className="wl-btn small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Browse'}</button></div>}
      </>}
      <label className="wl-check"><input type="checkbox" checked={usage} onChange={event => { const on = event.target.checked; Promise.all(view.instances.map(p => act('providers.update', {provider:p.id, usage_access:on}))).then(reload, err => onError(errorText(err))); }}/>
        Also show my usage stats from these agents, which can read their sign-in to check limits</label>
    </>;
  }

  function Projects({onError}) {
    const [found, setFound] = useState(null), [busy, setBusy] = useState(''), [picked, setPicked] = useState({}), [added, setAdded] = useState(0);
    const find = async () => {
      setBusy('find'); onError('');
      try { const result = await window.VellumApi.github.foundProjects(); setFound(result); setPicked(Object.fromEntries(result.projects.filter(p => !p.added).map(p => [p.path, true]))); }
      catch (err) { onError(errorText(err)); } finally { setBusy(''); }
    };
    const add = async () => {
      const paths = Object.keys(picked).filter(path => picked[path]);
      setBusy('add'); onError('');
      try {
        for (const path of paths) {
          const made = (await act('github.repository.add', {path}))?.result || {};
          const row = found.projects.find(p => p.path === path);
          const project = (await act('project.create', {name:row?.name || path.split(/[\\/]/).at(-1), memory:'default'}))?.result?.project;
          if (project?.id) await act('github.project.link', {project_id:project.id, path:made.path || path});
        }
        setAdded(paths.length); setFound({...found, projects:found.projects.map(p => paths.includes(p.path) ? {...p, added:true} : p)}); setPicked({});
      } catch (err) { onError(errorText(err)); } finally { setBusy(''); }
    };
    const count = Object.values(picked).filter(Boolean).length;
    return <>
      <div className="wl-agent">
        <span className="wl-icon"><Ic n="folder" s={20}/></span>
        <div className="wl-agent-t"><b>Bring in your projects</b><small>Vellum can read your Claude Code and Codex session history to find the folders you worked in, and their git remotes.</small></div>
        {!found && <button type="button" className="wl-btn strong" disabled={!!busy} onClick={find}>{busy === 'find' ? 'Looking…' : 'Find my projects'}</button>}
      </div>
      {found && (found.projects.length ? <div className="wl-found">
        {found.projects.map(p => <label key={p.path} className={'wl-found-row' + (p.added ? ' added' : '')}>
          <input type="checkbox" disabled={p.added} checked={p.added || !!picked[p.path]} onChange={event => setPicked({...picked, [p.path]:event.target.checked})}/>
          <span><b>{p.name}</b><small>{p.repo || 'No remote'} · {p.path}</small></span><em>{p.added ? 'Added' : p.sources.join(', ')}</em></label>)}
        <div className="wl-found-foot">{added > 0 && <span className="wl-ok"><Ic n="check" s={13}/>Added {added} {added === 1 ? 'project' : 'projects'}</span>}<span className="wl-sp"/>
          <button type="button" className="wl-btn primary" disabled={!count || !!busy} onClick={add}>{busy === 'add' ? 'Adding…' : count ? `Add ${count} ${count === 1 ? 'project' : 'projects'}` : 'Add projects'}</button></div>
      </div> : <p className="wl-note">{found.searched.length ? 'No git projects turned up in your Claude Code or Codex history. You can add one from the sidebar.' : 'Claude Code and Codex history wasn’t found on this computer.'}</p>)}
    </>;
  }

  function Phone() {
    const [open, setOpen] = useState(true);
    return <>
      <div className="wl-agent"><span className="wl-icon"><Ic n="phone" s={20}/></span><div className="wl-agent-t"><b>Use Vellum on your phone</b></div>
        <button type="button" className="wl-link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}<Ic n={open ? 'up' : 'down'} s={13}/></button></div>
      {open && <div className="wl-phone">
        <ol><li><span>1</span>Get the Vellum app for your phone. <em>Coming soon.</em></li><li><span>2</span>Sign in with the same account, and your chats and projects follow you.</li></ol>
        <div className="wl-qr" aria-label="The phone app is coming soon"><Ic n="phone" s={34}/><small>Coming soon</small></div>
      </div>}
    </>;
  }

  function Welcome({api, account, onDone}) {
    const [view, setView] = useState(null), [error, setError] = useState(''), [open, setOpen] = useState(false), [model, setModel] = useState(null), [busy, setBusy] = useState(false);
    const reload = useCallback(() => window.VellumApi.providers.view().then(setView).catch(err => setError(errorText(err))), []);
    useEffect(() => { reload(); }, [reload]);
    const checking = !!view?.instances.some(p => p.status === 'checking');
    useEffect(() => { const timer = setInterval(reload, checking ? 1500 : 15000); return () => clearInterval(timer); }, [checking, reload]);
    const count = (view ? view.instances.filter(ready).length : 0) + (model?.choice ? 1 : 0), choice = model?.choice;
    const start = async () => {
      setBusy(true); setError('');
      try { await api.complete({model_kind:choice?.kind || '', model_label:choice?.label || '', apply_provider:choice?.kind === 'cloud' ? choice.id : '', pending_local_model:choice?.kind === 'local' ? choice.id : '', connectors:[], privacy:'protect_for_me', learn:true, welcome:true}); try { sessionStorage.setItem('vellum-show-start', '1'); } catch {} onDone?.({connectors:[]}); }
      catch (err) { setError(errorText(err)); setBusy(false); }
    };
    return <div className="wl">
      <main className="wl-page">
        <h1>{!view ? 'Looking for your agents…' : count ? <>You’re set. <span>{count} {count === 1 ? 'agent' : 'agents'} ready.</span></> : <>Welcome to Vellum. <span>Set up an agent to start.</span></>}</h1>
        <section className="wl-sec" aria-label="Agents"><h2>Agents</h2><div className="wl-body">{view ? <Agents view={view} reload={reload} onVellum={() => setOpen(!open)} vellumOpen={open || !!choice} vellumDone={choice?.label} onError={setError}><VellumSetup api={api} model={model} setModel={setModel} onError={setError}/></Agents> : <p className="wl-note">Checking this computer…</p>}</div></section>
        <section className="wl-sec" aria-label="Projects"><h2>Projects</h2><div className="wl-body"><Projects onError={setError}/></div></section>
        <section className="wl-sec" aria-label="Phone"><h2>Phone</h2><div className="wl-body"><Phone/></div></section>
        <footer className="wl-foot">{error && <p className="wl-error" role="alert">{error}</p>}<span className="wl-sp"/><button type="button" className="wl-btn primary big" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start'}</button></footer>
        <p className="wl-legal">Vellum keeps your chats, projects and memory on this computer. Everything here can be changed later in Settings.</p>
      </main>
    </div>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.Welcome = Welcome;
})();
