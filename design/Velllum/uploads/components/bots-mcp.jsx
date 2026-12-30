/* Bots' own MCP servers, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
   McpServersPanel.tsx, McpServerEditor.tsx and a bot's MCP list (bot-settings AccessSection, lib/mcp-servers.ts).
   Shown as the MCP servers view of the bots' Apps window (bots-apps.jsx). Apart from Vellum's own MCP connectors.
   No object-rest destructuring here: in-page Babel declares its helper globally and files using it collide. */
(function () {
  const {useState, useEffect} = React;
  const UI = window.VellumUI = window.VellumUI || {};
  const P = {
    plus:'M5 12h14M12 5v14', x:'M18 6 6 18M6 6l12 12', alert:'m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
    server:'M2 4h20v6H2zM2 14h20v6H2zM6 7h.01M6 17h.01', edit:'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
    trash:'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  };
  const Ic = props => <svg className="om-ic" width={props.s || 16} height={props.s || 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[props.n]}/></svg>;
  const cx = (...parts) => parts.filter(Boolean).join(' ');
  const M = () => window.VellumBotMcp;

  function useMcp() {
    const [state, setState] = useState(() => M() ? M().read() : {loaded:false, servers:[]});
    useEffect(() => { if (!M()) return undefined; const off = M().subscribe(setState); M().load().catch(() => {}); return off; }, []);
    return state;
  }

  // Header or environment rows: a saved value stays hidden and is kept when its field is left blank.
  function Pairs({label, hint, rows, setRows, saved}) {
    const change = (i, field, value) => setRows(rows.map((r, j) => j === i ? Object.assign({}, r, {[field]:value}) : r));
    return <div className="bx-field">
      <span className="bx-label">{label}</span>
      {rows.map((r, i) => <div key={i} className="bx-pair">
        <input value={r.key} placeholder={window.VellumI18n.t("Name")} aria-label={label + ' name'} onChange={e => change(i, 'key', e.target.value)}/>
        <input type="password" value={r.value} placeholder={saved.indexOf(r.key) >= 0 ? 'Saved · leave blank to keep it' : 'Value'} aria-label={label + ' value'} onChange={e => change(i, 'value', e.target.value)}/>
        <button type="button" className="ba-round" aria-label={'Remove ' + (r.key || 'row')} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Ic n="x" s={14}/></button>
      </div>)}
      <button type="button" className="og-link" onClick={() => setRows(rows.concat([{key:'', value:''}]))}><T>Add</T> {label.toLowerCase().replace(/s$/, '')}</button>
      {hint && <span className="ba-fine">{hint}</span>}
    </div>;
  }

  function Editor({server, onDone}) {
    const isNew = !server;
    const [kind, setKind] = useState(server ? (server.type === 'stdio' ? 'stdio' : 'remote') : 'remote');
    const [type, setType] = useState(server && server.type === 'sse' ? 'sse' : 'http');
    const [name, setName] = useState(server ? server.name : ''), [url, setUrl] = useState(server && server.url || '');
    const [command, setCommand] = useState(server && server.command || ''), [args, setArgs] = useState(server ? (server.args || []).join('\n') : '');
    const saved = server ? server.secretKeys || [] : [];
    const [rows, setRows] = useState(saved.map(k => ({key:k, value:''})));
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const save = e => {
      e.preventDefault();
      const secrets = {};
      rows.filter(r => r.key.trim()).forEach(r => { secrets[r.key.trim()] = r.value; });
      const body = kind === 'stdio'
        ? {name:name.trim(), type:'stdio', command:command.trim(), args:args.split('\n').map(a => a.trim()).filter(Boolean), env:secrets}
        : {name:name.trim(), type, url:url.trim(), headers:secrets};
      if (!body.name || (kind === 'stdio' ? !body.command : !/^https?:\/\/\S+$/.test(body.url))) {
        setError(kind === 'stdio' ? 'Add a server name and executable command.' : 'Add a server name and a full http:// or https:// address.'); return;
      }
      setBusy(true); setError('');
      (isNew ? M().add(body) : M().edit(server.name, body)).then(s => onDone(s), err => { setBusy(false); setError(M().message(err)); });
    };
    return <form className="bx-editor" onSubmit={save}>
      <h3>{isNew ? 'Add MCP server' : 'Edit ' + server.name}</h3>
      <div className="bx-seg" role="radiogroup" aria-label={window.VellumI18n.t("Connection")}>
        {[['remote', 'Connect to a URL'], ['stdio', 'Run a command']].map(([v, l]) =>
          <button key={v} type="button" role="radio" aria-checked={kind === v} className={kind === v ? 'on' : ''} onClick={() => setKind(v)}>{l}</button>)}
      </div>
      <label className="bx-field"><span className="bx-label"><T>Server name</T></span><input value={name} onChange={e => setName(e.target.value)} maxLength={48} autoFocus/></label>
      {kind === 'remote' ? <React.Fragment>
        <label className="bx-field"><span className="bx-label"><T>Server URL</T></span><input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://example.com/mcp"/></label>
        <label className="bx-field"><span className="bx-label"><T>Connection</T></span>
          <select value={type} onChange={e => setType(e.target.value)}><option value="http"><T>Streamable HTTP (most servers)</T></option><option value="sse"><T>SSE (older servers)</T></option></select></label>
        <Pairs label={window.VellumI18n.t("Headers")} rows={rows} setRows={setRows} saved={saved} hint="For example Authorization, with Bearer and your key as its value. Values stay hidden; leave a saved one blank to keep it."/>
      </React.Fragment> : <React.Fragment>
        <label className="bx-field"><span className="bx-label"><T>Executable command</T></span><input value={command} onChange={e => setCommand(e.target.value)} placeholder={window.VellumI18n.t("npx")}/></label>
        <label className="bx-field"><span className="bx-label"><T>Arguments · one per line</T></span><textarea rows={3} value={args} onChange={e => setArgs(e.target.value)} placeholder={window.VellumI18n.t("-y\n@modelcontextprotocol/server-everything")}/></label>
        <Pairs label={window.VellumI18n.t("Environment variables")} rows={rows} setRows={setRows} saved={saved} hint="Values stay hidden in this computer's credential store; leave a saved one blank to keep it."/>
      </React.Fragment>}
      {error && <div role="alert" className="ba-warn"><Ic n="alert" s={14}/><span>{error}</span></div>}
      <div className="og-actions">
        <button type="button" className="om-btn-ghost" onClick={() => onDone(null)}><T>Cancel</T></button>
        <button type="submit" className="om-btn-primary" disabled={busy}>{busy ? (isNew ? 'Adding and testing…' : 'Saving…') : 'Save'}</button>
      </div>
    </form>;
  }

  function ServerRow({server, onEdit, onRemove, setNote}) {
    const [busy, setBusy] = useState('');
    const run = (what, promise, done) => { setBusy(what); promise.then(s => { setBusy(''); done && setNote(done(s)); }, err => { setBusy(''); setNote(M().message(err)); }); };
    const [waiting, setWaiting] = useState(null);
    const live = React.useRef(true);
    useEffect(() => () => { live.current = false; }, []);
    // A server that signs in (OMB mcp-oauth): Sign in opens its page in the browser and the row waits for it to come back.
    const signIn = () => {
      setBusy('sign-in'); setNote('');
      M().signIn(server.name, url => live.current && setWaiting(url), () => live.current).then(status => {
        if (!live.current) return;
        setBusy(''); setWaiting(null);
        setNote(status.status === 'done' ? 'Signed in to ' + server.name + '.' : status.error || 'Sign-in didn’t finish. Try again.');
      }, err => { if (live.current) { setBusy(''); setWaiting(null); setNote(M().message(err)); } });
    };
    const where = server.type === 'stdio' ? [server.command].concat(server.args || []).join(' ') : server.url;
    const tools = server.tools || [];
    return <div className="bx-row" data-bot-mcp={server.name}>
      <span className="bx-icon"><Ic n="server" s={18}/></span>
      <div className="bx-main">
        <div className="bx-name">{server.name}<span className={cx('bx-badge', server.enabled && 'on')}>{server.enabled ? 'On' : 'Off'}</span>
          {server.signedIn && <span className="bx-badge"><T>Signed in</T></span>}
          {server.needsSignIn && <span className="bx-badge warn"><T>Needs sign-in</T></span>}</div>
        <div className="bx-where" title={where}>{where}</div>
        {waiting && <div className="bx-err info"><T>Finish signing in in your browser…</T> <button type="button" className="og-link" onClick={() => window.open(waiting, '_blank', 'noopener,noreferrer')}><T>Open sign-in page</T></button></div>}
        {server.needsSignIn && !waiting && <div className="ba-fine"><T>This server needs you to sign in. Sign in opens it in your browser.</T></div>}
        {server.error ? <div className="bx-err">{server.error}</div>
          : <div className="ba-fine">{tools.length ? tools.length + (tools.length === 1 ? ' tool: ' : ' tools: ') + tools.slice(0, 6).map(t => t.name).join(', ') + (tools.length > 6 ? '…' : '') : server.needsSignIn ? '' : 'Not tested yet.'}</div>}
        {server.secretKeys && server.secretKeys.length > 0 && <div className="ba-fine">{(server.type === 'stdio' ? 'Secrets saved: ' : 'Headers saved: ') + server.secretKeys.join(', ')}</div>}
      </div>
      <div className="bx-actions">
        {server.type !== 'stdio' && (server.needsSignIn || busy === 'sign-in')
          && <button type="button" className="om-btn-primary" disabled={!!busy} onClick={signIn}>{busy === 'sign-in' ? 'Waiting…' : 'Sign in'}</button>}
        {server.signedIn && <button type="button" className="om-btn-ghost" disabled={!!busy} onClick={() => run('sign-out', M().signOut(server.name), s => 'Signed out of ' + s.name + '.')}><T>Sign out</T></button>}
        <button type="button" className="om-btn-ghost" disabled={!!busy} onClick={() => run('test', M().test(server.name), s => s.name + ' answered with ' + (s.tools || []).length + ' tools.')}>{busy === 'test' ? 'Testing…' : 'Test'}</button>
        <button type="button" role="switch" aria-checked={!!server.enabled} aria-label={'Turn ' + server.name + (server.enabled ? ' off' : ' on')} disabled={!!busy || (!server.enabled && !tools.length)}
          title={!server.enabled && !tools.length ? 'Test it first.' : ''} className={cx('om-switch', server.enabled && 'on')}
          onClick={() => run('switch', M().setEnabled(server.name, !server.enabled), s => s.name + ' is now ' + (s.enabled ? 'on' : 'off') + '. New messages use this change.')}><span/></button>
        <button type="button" className="ba-round" aria-label={'Edit ' + server.name} onClick={onEdit}><Ic n="edit" s={15}/></button>
        <button type="button" className="ba-round" aria-label={'Remove ' + server.name} onClick={onRemove}><Ic n="trash" s={15}/></button>
      </div>
    </div>;
  }

  // The Apps window's MCP servers view (McpServersPanel).
  function McpPanel() {
    const mcp = useMcp();
    const [editing, setEditing] = useState(undefined), [note, setNote] = useState(''), [confirm, setConfirm] = useState(null);
    const done = s => {
      setEditing(undefined);
      if (s) setNote(s.needsSignIn ? s.name + ' is saved. It needs you to sign in: click Sign in on its row.' : s.error ? s.name + ' is saved but off: ' + s.error : s.enabled ? s.name + ' is on: it answered with ' + (s.tools || []).length + ' tools.' : s.name + ' is saved.');
    };
    const remove = s => { setConfirm(null); M().remove(s.name).then(() => setNote(s.name + ' is removed.'), err => setNote(M().message(err))); };
    if (editing !== undefined) return <Editor server={editing} onDone={done}/>;
    return <div className="bx-panel">
      <div className="bx-top">
        <p className="ba-fine"><T>Commands run on this computer with the environment variables you provide; URL servers receive the headers you provide. Only add software and addresses you trust. A new server is turned on once it answers.</T></p>
        <button type="button" className="om-btn-primary" onClick={() => { setNote(''); setEditing(null); }}><Ic n="plus" s={15}/> <T>Add server</T></button>
      </div>
      {note && <div role="status" className="ba-note">{note}</div>}
      {mcp.error && <div role="alert" className="ba-warn"><Ic n="alert" s={14}/><span>{mcp.error}</span></div>}
      {!mcp.loaded ? <p className="ba-empty"><T>Loading MCP servers…</T></p>
        : !mcp.servers.length ? <div className="bx-empty"><strong><T>No MCP servers yet</T></strong><span><T>Add a trusted MCP server (a local command or a URL) to give your bots more tools.</T></span></div>
        : <div className="bx-list">{mcp.servers.map(s => <ServerRow key={s.name} server={s} setNote={setNote} onEdit={() => { setNote(''); setEditing(s); }} onRemove={() => setConfirm(s)}/>)}</div>}
      {confirm && <div className="og-scrim" onMouseDown={e => e.target === e.currentTarget && setConfirm(null)}>
        <div role="alertdialog" aria-modal="true" aria-label={'Remove ' + confirm.name} className="og-room-dialog om-pop-in">
          <h2 className="og-17 om-semibold">{'Remove the “' + confirm.name + '” MCP server?'}</h2>
          <p className="ba-sub mt2"><T>Your bots stop using its tools, and its saved headers or secrets are deleted.</T></p>
          <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={() => setConfirm(null)}><T>Cancel</T></button>
            <button type="button" className="om-btn-primary ba-danger" onClick={() => remove(confirm)}><T>Remove</T></button></div>
        </div>
      </div>}
    </div>;
  }

  // One bot's servers (AccessSection's MCP list): a switch per enabled server.
  function BotMcpList({bot, settings, onPatch, compact}) {
    const mcp = useMcp();
    const ready = mcp.servers.filter(s => s.enabled && s.tools && s.tools.length);
    const off = mcp.servers.filter(s => !(s.enabled && s.tools && s.tools.length));
    const on = M() ? M().enabled(settings || {}) : [];
    const own = settings && Array.isArray(settings.mcpServers);
    return <div className={cx('ba-botlist', compact && 'compact')}>
      {!mcp.loaded && <div className="ba-botrow"><span className="ba-hint"><T>Checking…</T></span></div>}
      {mcp.loaded && !mcp.servers.length && <div className="ba-botrow"><span className="ba-hint"><T>No MCP servers added yet.</T></span></div>}
      {ready.map(s => <div key={s.name} className="ba-botrow" data-bot-mcp-switch={s.name}>
        <span className="bx-icon sm"><Ic n="server" s={15}/></span><span className="ba-botname">{s.name}</span>
        <button type="button" role="switch" aria-checked={on.indexOf(s.name) >= 0} aria-label={'Let ' + bot.name + ' use ' + s.name}
          className={cx('om-switch', on.indexOf(s.name) >= 0 && 'on')} onClick={() => onPatch(M().switchPatch(settings || {}, s.name, on.indexOf(s.name) < 0))}><span/></button>
      </div>)}
      {off.map(s => <div key={s.name} className="ba-botrow dim" title={window.VellumI18n.t("Switched off in Apps → MCP servers. Test it and turn it on there first.")}>
        <span className="bx-icon sm"><Ic n="server" s={15}/></span><span className="ba-botname">{s.name}</span><span className="ba-hint"><T>Off</T></span>
      </div>)}
      {own && ready.length > 0 && <button type="button" className="ba-botrow ba-link" onClick={() => onPatch({mcpServers:null})}><T>Use every enabled server</T></button>}
      <button type="button" className="ba-botrow ba-link" onClick={() => M().open()}><Ic n="plus" s={16}/><T>Add an MCP server…</T></button>
    </div>;
  }

  UI.BotsMcp = {useMcp, McpPanel, BotMcpList};
})();
