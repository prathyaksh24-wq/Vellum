/* Faithful handoff presentation over Vellum's canonical plugin/skill owners. */
(function () {
  const {
    useState,
    useEffect,
    useRef,
    createContext,
    useContext
  } = React;
  const A = window.VellumPluginDesignAssets,
    X = createContext(null),
    useX = () => useContext(X);
  const name = x => x.display_name || x.normalized_name || x.name || x.id;
  const components=p=>window.VellumComposer?.componentsForPlugin(p) || [...(p.apps||[]).map(row=>({...row,kind:'app'})),...(p.mcp_connectors||[]).map(row=>({...row,kind:'mcp'}))];
  const normalize = x => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const brand = p => ({
    'googledrive': 'gdrive',
    'googlecalendar': 'gcal'
  })[normalize(p.name)] || normalize(p.name);
  const pluginIcons={"plus": "Plus", "dots": "DotsHorizontal", "chevR": "ChevronRight", "chevD": "ChevronDown", "search": "Search", "refresh": "ArrowRotateCw", "gear": "SettingsCog", "back": "ArrowLeft", "fwd": "ArrowRight", "panel": "SidebarLeft", "home": "Home", "chat": "Chat", "clock": "Clock", "lib": "BookOpen", "plug": "ConnectApps", "git": "Branch", "check": "Check", "x": "X", "close": "X", "external": "ExternalLink", "download": "Download", "trash": "Trash", "terminal": "Terminal", "code": "Code", "info": "InfoCircle", "link": "Link", "shield": "ShieldCheck", "key": "Key", "folder": "Folder", "file": "File"};
  const Ic = ({
    n,
    s = 18
  }) => pluginIcons[n]?<window.VellumUI.AppIcon name={pluginIcons[n]} size={s}/>:<svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{
    __html: A.I[n] || A.I.plug
  }} />;
  const link = value => {
    try {
      const u = new URL(value);
      return ['https:', 'http:'].includes(u.protocol) ? u.href : null;
    } catch {
      return null;
    }
  };
  function Tile({
    p,
    sz = 46,
    i = 26,
    r = 12
  }) {
    const {
        Logo
      } = useX(),
      b = A.logos[brand(p)];
    return <span className="t" style={{
      width: sz,
      height: sz,
      borderRadius: r,
      background: b?.gradient ? 'linear-gradient(135deg,#00C4CC,#7D2AE8)' : b ? '#fff' : 'var(--panel,#202020)'
    }}>{b ? <span style={{
        width: i,
        height: i,
        display: 'flex'
      }} dangerouslySetInnerHTML={{
        __html: b.svg
      }} /> : Logo ? <Logo c={p} size={i} /> : <Ic n="plug" s={i} />}</span>;
  }
  function ActionLink(props) {
    return <button type="button" className={props.className} style={props.style} aria-label={props['aria-label']} aria-expanded={props['aria-expanded']} onClick={event => {
      props.onClick?.(event);
    }}>{props.children}</button>;
  }
  const Sw = ({
    value,
    onChange,
    label,
    disabled
  }) => {
    const [pending,setPending]=useState(null),{setError}=useX();
    return <button type="button" className={'sw' + ((pending ?? value) ? ' on' : '')} role="switch" aria-checked={!!value} aria-busy={pending!==null} aria-label={label} title={pending!==null?'Saving…':undefined} disabled={disabled || pending!==null} onClick={async e => {
      e.stopPropagation();
      const next=!value;setPending(next);
      try{await onChange(next);}catch(error){setError(error.message||'This change could not be saved.');}finally{setPending(null);}
    }}><i /></button>;
  };
  const Search = ({
    q,
    setQ,
    ph
  }) => <label className="sb"><span className="vh">{ph}</span><Ic n="search" s={16} /><input type="search" placeholder={ph} value={q} onChange={e => setQ(e.target.value)} /></label>;
  function Pop({
    items,
    close,
    style,
    cls = ''
  }) {
    const ref = useRef();
    useEffect(() => {
      const f = e => {
        if (e.key === 'Escape' || !ref.current?.contains(e.target)) close();
      };
      document.addEventListener('pointerdown', f);
      document.addEventListener('keydown', f);
      return () => {
        document.removeEventListener('pointerdown', f);
        document.removeEventListener('keydown', f);
      };
    }, [close]);
    return <div ref={ref} className={'mu ' + cls} role="menu" style={style}>{items.map((x, i) => x.label === '-' ? <hr key={i} /> : <button role="menuitem" key={i} disabled={x.disabled} title={x.reason} className={x.danger ? 'rd' : ''} onClick={e => {
        e.stopPropagation();
        close();
        x.action?.();
      }}>{x.icon && <Ic n={x.icon} s={16} />}{x.label}</button>)}</div>;
  }
  function Dlg({
    w = 560,
    close,
    label,
    className = '',
    children
  }) {
    const ref = useRef(),
      previous = useRef(document.activeElement);
    useEffect(() => {
      ref.current?.focus();
      const f = e => {
        if (e.key === 'Escape') {
          e.stopImmediatePropagation();
          close();
        }
        if (e.key === 'Tab') {
          const nodes = [...ref.current.querySelectorAll('button,input:not([hidden]),select,textarea,a[href],[tabindex="0"]')].filter(n => !n.disabled);
          if (!nodes.length) {
            e.preventDefault();
            return;
          }
          if (e.shiftKey && (document.activeElement === nodes[0] || document.activeElement === ref.current)) {
            e.preventDefault();
            nodes.at(-1).focus();
          } else if (!e.shiftKey && (document.activeElement === nodes.at(-1) || document.activeElement === ref.current)) {
            e.preventDefault();
            nodes[0].focus();
          }
        }
      };
      document.addEventListener('keydown', f, true);
      return () => {
        document.removeEventListener('keydown', f, true);
        previous.current?.focus?.();
      };
    }, []);
    return <div className="ov" onMouseDown={e => e.target === e.currentTarget && close()}><div ref={ref} className={className ? `dl ${className}` : 'dl'} style={{
        width: w
      }} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}>{children}</div></div>;
  }
  const DH = ({
    p,
    t,
    sub,
    close
  }) => <div className="dh">{p && <Tile p={p} sz={44} i={26} r={10} />}<div><h2>{t}</h2>{sub}</div><button className="ib" aria-label={window.VellumI18n.t("Close")} onClick={close}><Ic n="x" /></button></div>;
  function Add({
    settings
  }) {
    const {
        setDlg, createPlugin
      } = useX(),
      [open, setOpen] = useState(false),
      trigger = useRef(null);
    const openDialog = kind => {
      trigger.current?.focus();
      setDlg({t: kind});
    };
    return <><button ref={trigger} className={settings ? 'addb wt' : 'add'} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><T>Add</T> <Ic n="chevD" s={14} /></button>{open && <Pop cls="am" close={() => setOpen(false)} items={[...(createPlugin ? [{
        icon: 'plug',
        label: 'Create plugin',
        action: createPlugin
      }] : []), {
        icon: 'plus',
        label: 'Add a marketplace',
        action: () => openDialog('marketplace')
      }, {
        icon: 'file',
        label: 'Upload plugin archive',
        action: () => openDialog('archive')
      }, {
        icon: 'mcp',
        label: 'Add custom MCP server',
        action: () => openDialog('mcp')
      }]} />}</>;
  }
  function usePluginMenus(p) {
    const {
      go,
      setDlg,
      tryNow
    } = useX();
    return [{
      icon: 'chat',
      label: 'Try now',
      action: () => tryNow(p)
    }, {
      icon: 'gear',
      label: 'Manage',
      action: () => setDlg({
        t: 'manage',
        p
      })
    }, {
      icon: 'gear',
      label: 'Plugin settings',
      action: () => go({
        v: 'settings',
        p: p.id
      })
    }, {
      label: '-'
    }, {
      icon: 'trash',
      label: 'Uninstall',
      danger: true,
      disabled: p.protected || p.required || p.manageable === false,
      reason: p.protected ? 'Required by Vellum' : undefined,
      action: () => setDlg({
        t: 'uninstall',
        p
      })
    }];
  }
  function Row({
    p
  }) {
    const {
        go,
        setDlg
      } = useX(),
      [open, setOpen] = useState(false),
      items = usePluginMenus(p);
    return <div className={'r' + (open ? ' hi' : '')} role="button" tabIndex={0} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && go({
      v: 'detail',
      p: p.id
    })} onClick={() => go({
      v: 'detail',
      p: p.id
    })}><Tile p={p} /><div className="m"><b>{p.name}</b><span>{p.description || p.notes}</span></div><button className="a" aria-label={(p.installed === false ? 'Install ' : 'Manage ') + p.name} onClick={e => {
        e.stopPropagation();
        p.installed === false ? setDlg({
          t: 'install',
          p
        }) : setOpen(!open);
      }}><Ic n={p.installed === false ? 'plus' : 'dots'} s={22} /></button>{open && <Pop close={() => setOpen(false)} items={items} />}</div>;
  }
  function Directory({
    category
  }) {
    const {
        plugins,
        go,
        refresh,
        loading
      } = useX(),
      [q, setQ] = useState(''),
      [seg, setSeg] = useState('Public');
    const sections = A.SECS.filter(([title]) => ['Popular', 'New & Noteworthy'].includes(title)).map(([title, keys]) => [title, keys.map(k => plugins.find(p => brand(p) === k)).filter(Boolean)]);
    const groups = new Map();
    for (const plugin of plugins) {
      const category = plugin.category || 'Other';
      if (!groups.has(category)) groups.set(category, new Map());
      groups.get(category).set(plugin.id, plugin);
    }
    const order = ['CRM & Communication', 'Productivity', 'Creativity', 'Developer Tools', 'Web & Research', 'Data & Analytics', 'Memory & Knowledge', 'Food & Experiences', 'Media & Entertainment', 'Automation', 'Writing & Documents', 'Personalization', 'Security'];
    for (const category of [...groups.keys()].sort((a, b) => (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)) || a.localeCompare(b))) {
      sections.push([category, [...groups.get(category).values()].sort((a, b) => a.name.localeCompare(b.name))]);
    }
    const match = p => (p.name + ' ' + p.description).toLowerCase().includes(q.toLowerCase()) && (seg !== 'Personal' || p.id.startsWith('custom-'));
    return <div className="cc">{category ? <><nav className="bc"><ActionLink onClick={() => go({
            v: 'directory'
          })}><T>Plugins</T></ActionLink><Ic n="chevR" s={14} /><b>{category}</b></nav><h1>{category}</h1><p className="sub"><T>A curated selection of useful and noteworthy plugins.</T></p></> : <><div className="hd"><div><h1><T>Plugins</T></h1><p className="sub"><T>Connect plugins to let Vellum work across your tools</T></p></div><div className="tl"><Search q={q} setQ={setQ} ph="Search plugins" /><button className="ib" aria-label={window.VellumI18n.t("Refresh")} disabled={loading} onClick={refresh}><Ic n="refresh" /></button><button className="ib f" aria-label={window.VellumI18n.t("Manage plugins")} onClick={() => go({
              v: 'settings'
            })}><Ic n="gear" /></button><Add /></div></div><div className="seg">{['Public', 'Personal'].map(s => <button key={s} className={seg === s ? 'on' : ''} onClick={() => setSeg(s)}>{s}</button>)}</div></>}{loading && <p className="notice" role="status"><T>Loading your plugins…</T></p>}{sections.filter(([t]) => !category || t === category).map(([t, list]) => {
        const rows = list.filter(match);
        return rows.length > 0 && <section key={t}>{!category && <ActionLink className="sh" onClick={() => go({
            v: 'category',
            category: t
          })}>{t}<Ic n="chevR" s={16} /></ActionLink>}<div className="g">{rows.map(p => <Row key={p.id} p={p} />)}</div></section>;
      })}{!loading && !plugins.some(match) && <p className="notice">{seg === 'Personal' ? 'No personal plugins yet. Use Add → Create plugin to make one.' : 'No plugins match this search.'}</p>}</div>;
  }
  const OWNERS = {
    linear: 'LinearWorkspace',
    github: 'GitHubConnection',
    slack: 'SlackConnection',
    airtable: 'AirtableConnection',
    notion: 'NotionConnection',
    apify: 'ApifyConnection',
    firecrawl: 'FirecrawlConnection',
    exa: 'ExaConnection',
    tavily: 'TavilyConnection',
    supabase: 'SupabaseConnection',
    vercel: 'VercelConnection',
    clickup: 'ClickUpConnection',
    hubspot: 'HubSpotConnection',
    asana: 'AsanaConnection',
    swiggy: 'SwiggyConnection',
    district: 'DistrictConnection',
    serpapi: 'SerpApiConnection',
    'app-69b7bed23a9481919d2378ab225cddeb': 'ProductHuntWorkspace'
  };
  function KeyedConnection({p,children}) {
    const {refresh}=useX(),api=window.VellumApi;
    const [status,setStatus]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const [key,setKey]=useState(''),[tools,setTools]=useState(null),[pending,setPending]=useState(null);
    const active=useRef(true),review=useRef(null);
    useEffect(()=>{active.current=true;api.plugins.keyedMcpStatus(p.id).then(v=>{if(active.current)setStatus(v);}).catch(()=>{if(active.current)setError('Connection status could not be read.');});return()=>{active.current=false;if(review.current)api.appActions.cancel(review.current.receipt.confirmation.token,{source:'ui'}).catch(()=>{});};},[p.id,p.enabled]);
    const accept=(receipt,request)=>{
      if(receipt.status==='confirmation_required'){const next={receipt,request,message:receipt.message};review.current=next;setPending(next);return;}
      if(receipt.status!=='applied')throw Error(receipt.message||'The connection change did not complete.');
      if(receipt.result?.connection)setStatus(receipt.result.connection);
      refresh();
    };
    const run=async(action_id,args={})=>{
      if(busy||p.enabled===false)return;
      setBusy(true);setError('');
      try{const request={request_id:p.id+'_'+crypto.randomUUID(),action_id,arguments:args};const receipt=await api.appActions.dispatch(request,{source:'ui'});if(active.current)accept(receipt,request);else if(receipt.status==='confirmation_required')await api.appActions.cancel(receipt.confirmation.token,{source:'ui'});}
      catch(e){if(active.current)setError(e.message||'The connection request failed.');}
      finally{if(active.current)setBusy(false);}
    };
    const stage=async event=>{
      event?.preventDefault();if(busy||pending||p.enabled===false||!key.trim())return;
      setBusy(true);setError('');let reference;
      try{reference=await api.plugins.keyedMcpStage(p.id,key.trim());setKey('');const receipt=await api.appActions.dispatch({request_id:p.id+'_'+crypto.randomUUID(),action_id:p.id+'.connection.connect',arguments:{credential_id:reference.credential_id}},{source:'ui'});if(active.current)accept(receipt);}
      catch(e){if(active.current)setError(e.message||'The key could not be verified.');}
      finally{if(reference)await api.plugins.keyedMcpDiscard(p.id,reference.credential_id).catch(()=>{});if(active.current)setBusy(false);}
    };
    const decide=async confirmed=>{
      if(busy||!review.current)return;setBusy(true);setError('');
      const token=review.current.receipt.confirmation.token;
      try{const receipt=confirmed?await api.appActions.confirm(token,review.current.request,{source:'ui'}):await api.appActions.cancel(token,{source:'ui'});review.current=null;setPending(null);if(confirmed)accept(receipt);}
      catch(e){setError(e.message||'The review could not be completed.');}
      finally{setBusy(false);}
    };
    const browse=async()=>{if(busy||p.enabled===false)return;setBusy(true);setError('');try{const value=await api.plugins.keyedMcpTools(p.id);if(active.current)setTools(value.tools);}catch(e){if(active.current)setError(e.message||'The catalog is unavailable.');}finally{if(active.current)setBusy(false);}};
    return children({apiKey:true,status,busy,error,key,setKey,stage,run,tools,browse,pending,decide});
  }
  function DiscordConnection({p,children}) {
    const [status,setStatus]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const readStatus=async()=>{
      setBusy(true);setError('');
      try{const next=await window.VellumApi.plugins.discordStatus();setStatus({...next,message:next.connected?'Discord bot connection verified.':next.configured?'Verify the bot connection and install it in the intended server.':'Discord bot setup is managed by the backend.'});}
      catch(e){setError(e.message||'Discord status could not be read.');}
      finally{setBusy(false);}
    };
    useEffect(()=>{if(p.enabled!==false)readStatus();},[p.enabled]);
    const watch=useRef(0);
    useEffect(()=>()=>{clearTimeout(watch.current);},[]);
    const guildIds=async()=>(await window.VellumApi.plugins.discordGuilds()).items.map(guild=>String(guild.id));
    // Discord's page never reports back, so the new server appearing is what says it is done.
    const returnWhenAdded=before=>{
      const until=Date.now()+600000;
      const check=async()=>{
        const now=await guildIds().catch(()=>[]);
        if(now.some(id=>!before.includes(id))){window.VellumDesktop.invoke('open_vellum_window').catch(()=>{});readStatus();return;}
        if(Date.now()<until)watch.current=setTimeout(check,4000);
      };
      clearTimeout(watch.current);watch.current=setTimeout(check,4000);
    };
    const connect=async()=>{
      if(busy||p.enabled===false)return;
      const popup=window.open('','vellum-discord-install','width=720,height=760');
      setBusy(true);setError('');
      try{
        const result=await window.VellumApi.plugins.discordInstall();
        const target=new URL(result.authorization_url);
        if(target.origin!=='https://discord.com'||target.pathname!=='/oauth2/authorize'||target.username||target.password)throw Error('Discord returned an invalid bot authorization URL.');
        const before=window.VellumDesktop?.runtime==='electron'?await guildIds().catch(()=>null):null;
        if(popup)popup.location.href=target.href;else window.open(target.href,'_blank','noopener,noreferrer');
        if(before)returnWhenAdded(before);
      }catch(e){popup?.close();setError(e.message||'Discord installation could not be started.');}
      finally{setBusy(false);}
    };
    return children({bot:true,status,busy,error,connect,readStatus});
  }
  function PublicMcpConnection({p, children}) {
    const [tools,setTools]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('');
    const enabled=p.enabled!==false && p.installed!==false;
    useEffect(()=>{if(!enabled)setTools(null);},[enabled]);
    const browse=async()=>{
      if(!enabled||busy)return;
      setBusy(true);setError('');
      try{const result=await window.VellumApi.plugins.connectorTools(p.id,p.mcp_connectors[0].name);setTools(result.tools);}
      catch(e){setTools(null);setError(e.message||'The public MCP server could not be reached.');}
      finally{setBusy(false);}
    };
    return children({anonymous:true,tools:enabled?tools:null,busy,error,browse,status:{configured:enabled,connected:enabled&&tools!==null,
      message:enabled?'Public MCP server. No sign-in or API key required.':'Enable this plugin to use its public MCP server.'}});
  }
  function YouTubeConnection({children}) {
    const [status,setStatus]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('');
    const active=useRef(false);
    const readStatus=async()=>{
      if(!active.current)return;
      setBusy(true);
      try{const next=await window.VellumApi.plugins.youtubeStatus();if(active.current){setStatus(next);setError('');}}
      catch(_){if(active.current)setError('YouTube connection status is unavailable. Refresh or open the connection to retry.');}
      finally{if(active.current)setBusy(false);}
    };
    useEffect(()=>{
      active.current=true;readStatus();
      const complete=event=>{if(event.origin===window.location.origin && event.data?.type==='vellum:youtube-oauth-complete')readStatus();};
      window.addEventListener('focus',readStatus);window.addEventListener('message',complete);
      return()=>{active.current=false;window.removeEventListener('focus',readStatus);window.removeEventListener('message',complete);};
    },[]);
    return children({youtube:true,status,busy,error,readStatus,
      connect:()=>window.dispatchEvent(new Event('vellum:youtube-connection-open'))});
  }
  function Connection({
    p,
    children
  }) {
    const {
        refresh
      } = useX(),
      google = ['google-workspace', 'gmail', 'google-drive', 'google-calendar', 'google-contacts'].includes(p.id),
      C = window.VellumUI[google ? 'GoogleConnections' : OWNERS[p.id]];
    const previousStatus = useRef(null);
    const syncStatus = next => {
      const key = JSON.stringify([next.status, next.configured, next.connected]);
      const old = previousStatus.current;
      previousStatus.current = key;
      if (old !== null && key !== old) refresh();
    };
    if(p.id==='youtube')return <YouTubeConnection>{children}</YouTubeConnection>;
    if(['brave','context7'].includes(p.id))return <KeyedConnection p={p}>{children}</KeyedConnection>;
    if(p.id==='discord')return <DiscordConnection p={p}>{children}</DiscordConnection>;
    if(p.metadata?.connection?.anonymous)return <PublicMcpConnection p={p}>{children}</PublicMcpConnection>;
    return C ? <C enabled={p.enabled !== false} onStatus={syncStatus} onChanged={refresh} revision={p.enabled} render={children} /> : children({
      status: p.metadata?.connection || {
        connected: p.configured && p.status === 'ready'
      },
      unsupported: true
    });
  }
  function Feedback({
    c,
    p
  }) {
    const {setError}=useX();
    return <>{c.status?.configured && !c.status.connected && !c.error && <p className="notice" role="status">{c.status.message}</p>}{c.error && <p className="error" role="alert">{c.error}</p>}{c.flow && <p className="notice" role="status">{c.flow.message || 'Waiting for authorization…'}{c.flow.status === 'pending' && <button className="bs" disabled={c.busy} onClick={() => c.continueSignIn ? c.continueSignIn() : window.VellumApi.plugins.openOAuthFlow(p.id,c.flow.flow_id).catch(e=>setError(e.message))}><T>Continue to</T> {p.name}</button>}{c.flow.status === 'pending' && c.run && <button className="bs" disabled={c.busy} onClick={() => c.cancelSignIn ? c.cancelSignIn() : c.run(p.id + '.connection.oauth.cancel', {
          flow_id: c.flow.flow_id
        })}><T>Cancel sign-in</T></button>}</p>}{c.pending && <div className="ds" role="group" aria-label={window.VellumI18n.t("Review connection change")}><h3><T>Review connection change</T></h3><p>{c.pending.receipt?.message || 'Review this change before applying it.'}</p><div className="df"><button className="bs" disabled={c.busy} onClick={() => c.decide(false)}><T>Cancel</T></button><button className="bt" disabled={c.busy} onClick={() => c.decide(true)}><T>Confirm</T></button></div></div>}</>;
  }
  function Setup({
    c,
    p
  }) {
    if (c.reviewSetup) return <details className="ds" open={!c.status?.app_registered}><summary><T>Set up your</T> {p.name} <T>app</T></summary><label className="fd"><T>Client ID</T><input className="fi" value={c.clientId} onChange={e => c.setClientId(e.target.value)} autoComplete="off" /></label><label className="fd"><T>Client secret</T><input className="fi" type="password" value={c.clientSecret} onChange={e => c.setClientSecret(e.target.value)} autoComplete="off" /></label><button className="bs" disabled={c.busy || !c.clientId || !c.clientSecret} onClick={c.reviewSetup}><T>Review app setup</T></button></details>;
    if (p.id === 'slack' && !c.status?.oauth_available) return <div className="ds"><h3><T>Set up your Slack app</T></h3>{c.setup && <details><summary><T>App manifest</T></summary><pre className="tool-schema">{JSON.stringify(c.setup.manifest, null, 2)}</pre></details>}<label className="fd"><T>App ID</T><input className="fi" value={c.appId} onChange={e => c.setAppId(e.target.value)} /></label><label className="fd"><T>Client ID</T><input className="fi" value={c.clientId} onChange={e => c.setClientId(e.target.value)} /></label><button className="bs" disabled={c.busy || !c.appId || !c.clientId} onClick={() => c.run('slack.connection.configure', {
        app_id: c.appId.trim(),
        client_id: c.clientId.trim()
      })}><T>Save app registration</T></button></div>;
    if (c.stage || p.id === 'serpapi') return <form className="ds" onSubmit={c.stage || c.connect}><label className="fd">{c.apiKey || p.id === 'serpapi' ? 'API key' : 'Developer token'}<input type="password" className="fi" autoComplete="off" value={c.token ?? c.key ?? ''} onChange={e => (c.setToken || c.setKey)(e.target.value)} /></label><button className="bt" disabled={c.busy || !!c.pending || !(c.token || c.key)}>{c.apiKey?'Verify and connect':'Review connection'}</button></form>;
    return null;
  }
  function GoogleChooser({
    p,
    c
  }) {
    return <Dlg w={560} close={() => c.setOpen(false)} label={window.VellumI18n.t("Choose Google plugins to install")}><DH p={p} t="Choose Google plugins to install" close={() => c.setOpen(false)} /><p className="sub"><T>You can revisit this anytime in settings</T></p><div className="ds">{c.status?.services?.map(s => <div className="ln" key={s.id}><span className="gr">{s.name}</span><Sw value={c.selected.includes(s.id)} label={s.name} onChange={v => c.setSelected(old => v ? [...old, s.id] : old.filter(x => x !== s.id))} /></div>)}</div><label className="fd"><T>Access</T><select className="fi" value={c.access} onChange={e => c.setAccess(e.target.value)}><option value="read"><T>Read</T></option><option value="manage"><T>Read, create, edit and delete</T></option></select></label><Feedback p={p} c={c} /><div className="df"><button className="bs" onClick={() => c.setOpen(false)}><T>Cancel</T></button><button className="bt" disabled={c.busy} onClick={c.install}><T>Install selected plugins</T></button></div></Dlg>;
  }
  function Accounts({
    p,
    c
  }) {
    const [menu, setMenu] = useState(false),
      {
        setError
      } = useX(),
      connected = c.status?.connected,
      account = c.status?.email || c.status?.account_name || c.status?.workspace_name || 'Authorized account',
      connect = () => c.choose ? c.choose() : c.connect?.();
    if(c.youtube)return <section className="ds" aria-label={window.VellumI18n.t("YouTube Google connection")}><h2 className="h2s"><T>YouTube Google connection</T></h2>
      <p className="notice">{c.status?.channel_title || (c.busy?'Checking connection…':'Read-only YouTube access')}</p>
      {c.status?.authorization_required ? <p className="error" role="alert"><T>Reconnect with Google to resume upload notifications. Saved uploads and creator choices are retained.</T></p> : c.status?.connected && <p className="notice"><T>Google connection ready.</T></p>}
      {c.status?.authorization_expires_at && <p className="notice" role={c.status.authorization_expiring?'alert':'status'}><T>Google access expires</T> {new Date(c.status.authorization_expires_at).toLocaleString()}. Renew access before then to keep notifications running.</p>}
      <div className="df"><button className="bt" disabled={p.enabled===false} onClick={c.connect}>{c.status?.authorization_required?'Reconnect with Google':c.status?.connected?'Manage Google connection':'Connect with Google'}</button><button className="bs" disabled={c.busy} onClick={c.readStatus}><T>Refresh status</T></button></div><Feedback p={p} c={c}/>
    </section>;
    if(c.apiKey)return <div className="ds"><h2 className="h2s">{p.name} <T>connection</T></h2><p className="notice">{c.status?.message||'Checking connection…'}</p><Setup p={p} c={c}/><div className="df">{c.status?.configured_key_available&&<button className="bs" disabled={c.busy||!!c.pending||p.enabled===false} onClick={()=>c.run(p.id+'.connection.use_configured')}><T>Use configured API key</T></button>}{c.status?.configured&&<><button className="bs" disabled={c.busy||!!c.pending||p.enabled===false} onClick={()=>c.run(p.id+'.connection.verify')}><T>Verify connection</T></button><button className="bs rd" disabled={c.busy||!!c.pending} onClick={()=>c.run(p.id+'.connection.disconnect')}><T>Disconnect</T></button></>}</div><Feedback p={p} c={c}/></div>;
    if(c.bot)return <div className="ds"><h2 className="h2s"><T>Discord bot connection</T></h2><p className="notice">{c.status?.message||'Checking Discord connection…'}</p><div className="df"><button className="bt" disabled={c.busy||p.enabled===false} onClick={c.connect}><T>Install bot</T></button><button className="bs" disabled={c.busy||p.enabled===false} onClick={c.readStatus}><T>Verify connection</T></button></div><Feedback p={p} c={c}/></div>;
    if(c.anonymous)return <div className="ds"><h2 className="h2s"><T>Public MCP connection</T></h2><p className="notice">{c.status.message}</p><button className="bs" disabled={c.busy||p.enabled===false} onClick={c.browse}>{c.busy?'Verifying…':'Verify connection'}</button>{c.tools&&<p className="notice" role="status"><T>Connected ·</T> {c.tools.length} <T>published tools available</T></p>}<Feedback p={p} c={c}/></div>;
    return <><Setup p={p} c={c} />{connected ? <><h2 className="h2s"><T>Connected accounts</T></h2><div className="lc" style={{
          marginTop: 0
        }}><div className="li"><span className="av2">{account[0]?.toUpperCase()}</span><span className="gr">{account}</span><button className="ib" aria-label={window.VellumI18n.t("Account actions")} aria-haspopup="menu" onClick={() => setMenu(!menu)}><Ic n="dots" /></button>{menu && <Pop close={() => setMenu(false)} style={{
              top: 54,
              width: 200
            }} items={[{
              icon: 'pencil',
              label: 'Rename account',
              disabled: true,
              reason: 'The provider supplies this account name.'
            }, {
              icon: 'refresh',
              label: 'Reconnect',
              action: connect
            }, {
              icon: 'x',
              label: 'Disconnect',
              danger: true,
              action: () => c.disconnect ? c.disconnect() : c.run?.((p.id.startsWith('app-') ? 'producthunt' : p.id) + '.connection.disconnect')
            }]} />}</div><div className="li" role="button" tabIndex={0} onClick={() => setError('This connector supports one account on this device. Reconnect to change accounts.')} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && setError('Reconnect to change accounts.')}><span className="pls"><Ic n="plus" /></span><span><T>Connect another account</T></span></div></div></> : <div className="lc" style={{
        marginTop: 28
      }}><div className="li" style={{
          minHeight: 64
        }}><span className="gr">{p.name}</span><button className="cb" disabled={p.enabled === false || c.busy || !!c.pending || c.flow?.status === 'pending' || c.unsupported || !c.connect && !c.choose} onClick={connect}>{c.busy ? 'Connecting…' : c.status?.configured ? 'Reconnect' : 'Connect'}</button></div></div>}{p.id === 'swiggy' && c.status?.services && <div className="ds">{c.status.services.map(s => <div className="ln" key={s.id}><span className="gr">{s.name}</span><Sw label={s.name} value={s.enabled} disabled={c.busy} onChange={v => c.run('swiggy.connection.configure', {
            services: c.status.services.filter(x => x.id === s.id ? v : x.enabled).map(x => x.id)
          })} /></div>)}</div>}{c.unsupported && <p className="notice">{p.notes || 'Managed by its source installation.'}</p>}<Feedback p={p} c={c} />{c.open && <GoogleChooser p={p} c={c} />}</>;
  }
  function Detail({
    p,
    settings = false
  }) {
    const {
        go,
        setDlg,
        tryNow,
        skills,
        renderDiscord
      } = useX(),
      [workspaceOpen,setWorkspaceOpen]=useState(false),
      [open, setOpen] = useState(false),
      items = usePluginMenus(p),
      ss = skills.filter(s => s.owner_plugin === p.id),
      included = ss.length ? ss : p.skills || [],
      appItems=components(p).filter(row=>row.kind==='app'),
      mcpItems=components(p).filter(row=>row.kind==='mcp'),
      meta = p.metadata || {},
      info = [['Developer', p.developer || meta.provider || 'Not supplied'], ['Version', p.version || 'Not supplied'], ['Website', meta.website || p.website], ['Source', meta.integration || p.source], ['Authorization supported', meta.connection?.auth_type || 'Provider managed'], ['Authorization used', meta.connection?.auth_type || 'Not connected']];
    return <div className="cc"><nav className="bc" aria-label={window.VellumI18n.t("Breadcrumb")}><ActionLink onClick={() => go({
          v: settings ? 'settings' : 'directory'
        })}>{settings ? 'Plugin settings' : 'Plugins'}</ActionLink><Ic n="chevR" s={14} /><b>{p.name}</b></nav>{settings ? <div className="hd3"><Tile p={p} sz={76} i={44} r={18} /><div className="gr"><h1 style={{
            fontSize: 24
          }}>{p.name}</h1><span style={{
            color: 'var(--dim,#B4B4B4)',
            fontSize: 13
          }}>{p.description}</span></div><button className="bo" onClick={() => go({
          v: 'detail',
          p: p.id
        })}><T>View details</T></button><button className="dn2" disabled={p.protected || p.required || p.manageable === false} onClick={() => setDlg({
          t: 'uninstall',
          p
        })}><T>Uninstall</T></button></div> : <div className="dc" style={{
        paddingTop: 8
      }}><Tile p={p} sz={76} i={44} r={18} /><div className="dt"><h1 style={{
            fontSize: 24
          }}>{p.name}</h1><div className="dact" style={{
            position: 'relative'
          }}>{p.installed !== false ? <><button className="ib" aria-label={window.VellumI18n.t("More actions")} aria-haspopup="menu" onClick={() => setOpen(!open)}><Ic n="dots" s={20} /></button>{open && <Pop close={() => setOpen(false)} style={{
                top: 44
              }} items={items} />}<button className="bt" onClick={() => tryNow(p)}><Ic n="chat" s={14} /><T>Try now</T></button></> : <button className="bt" onClick={() => setDlg({
              t: 'install',
              p
            })}><Ic n="plus" s={14} /><T>Install plugin</T></button>}</div></div><p className="sub">{p.description}</p></div>}{!settings && p.id==='youtube' && <Connection key={p.id} p={p}>{c => <Accounts p={p} c={c}/>}</Connection>}{settings ? <Connection key={p.id} p={p}>{c => <Accounts p={p} c={c} />}</Connection> : <><div className="hero">{(A.prompts[brand(p)] || [p.description, p.notes || 'Use the connected account’s available tools.', meta.integration || p.category || 'Explore this plugin']).map((t, i) => <button type="button" className="pr" key={i} onClick={() => tryNow(p, t)} aria-label={`Try ${p.name}: ${t}`}><Tile p={p} sz={20} i={16} r={4} /><span className="pr-text"><b>{p.name}</b> {t}</span><span className="ar" aria-hidden="true"><Ic n="fwd" s={14} /></span></button>)}</div><p className="ds0">{p.notes || p.description}</p><h2 className="sc"><T>Apps</T> <span>{appItems.length}</span></h2>{appItems.map(a => <div className="sr" role="button" tabIndex={0} key={a.id || a.name} onClick={() => setDlg({
          t: 'app',
          p,
          app: a
        })} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && setDlg({
          t: 'app',
          p,
          app: a
        })}><Tile p={p} sz={44} i={26} r={10} /><div className="m"><b>{name(a)}</b><span>{a.description || p.description}</span></div><Ic n="chevR" s={16} /></div>)}</>}{p.id==='discord'&&renderDiscord&&<details className="ds" onToggle={e=>setWorkspaceOpen(e.currentTarget.open)}><summary><T>Discord workspace and data import</T></summary>{workspaceOpen&&renderDiscord()}</details>}{mcpItems.length>0&&<section aria-label={window.VellumI18n.t("MCP servers")}><h2 className="sc"><T>MCP servers</T> <span>{mcpItems.length}</span></h2>{mcpItems.map(server=><div className="sr" role="button" tabIndex={0} key={server.name||server.id} aria-label={'Open MCP server '+name(server)} onClick={()=>setDlg({t:'app',p,app:server,mcp:true})} onKeyDown={e=>e.target===e.currentTarget&&e.key==='Enter'&&setDlg({t:'app',p,app:server,mcp:true})}><Tile p={p} sz={44} i={26} r={10}/><div className="m"><b>{name(server)}</b><span>{server.description||p.description}</span></div><Ic n="chevR" s={16}/></div>)}</section>}{included.length > 0 && <><h2 className={settings ? 'h2s' : 'sc'}><T>Skills</T> <span>{included.length}</span></h2><div className={settings ? 'lc' : ''} style={settings ? {
          marginTop: 0
        } : undefined}>{included.map(s => <div className={settings ? 'li' : 'sr'} key={s.id || s.name} role="button" tabIndex={0} onClick={() => setDlg({
            t: 'skill',
            s
          })} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && setDlg({
            t: 'skill',
            s
          })}><Ic n="cubeo" s={22} /><div className="m"><b>{name(s)}</b><span>{s.description}</span></div><Ic n="chevR" s={16} /></div>)}</div></>}{settings ? <><h2 className="h2s"><T>About</T></h2><div className="lc" style={{
          marginTop: 0
        }}>{info.map(([a, b]) => <div className="ab" key={a}><span>{a}</span><span>{link(b) ? <a href={b} target="_blank" rel="noopener noreferrer">{b}</a> : b || 'Not supplied'}</span></div>)}</div></> : <><h2 className="sc"><T>Information</T></h2><dl className="in" aria-label={window.VellumI18n.t("Plugin information")}>{[['Capabilities', (p.capabilities || []).join(', ') || 'Published tools'], ...info.slice(0, 2), ['Category', p.category], ['Source', meta.integration || p.source]].map(([a, b]) => <React.Fragment key={a}><dt>{a}</dt><dd>{b}</dd></React.Fragment>)}{[['Website', meta.website || p.website], ['Documentation', meta.documentation_url]].map(([a, b]) => <React.Fragment key={a}><dt>{a}</dt><dd>{link(b) ? <a href={b} target="_blank" rel="noopener noreferrer" aria-label={a}><Ic n="globe" /></a> : 'Not supplied'}</dd></React.Fragment>)}</dl><p className="lg"><T>Manage account access and available tools in</T> <ActionLink onClick={() => go({
            v: 'settings',
            p: p.id
          })}><T>plugin settings</T></ActionLink>.</p></>}</div>;
  }
  function SkillRow({
    s
  }) {
    const {
        setDlg,
        skillAction,
        busy
      } = useX(),
      [open, setOpen] = useState(false),
      // External and plugin skills are switched on/off without touching their files;
      // only built-in skills stay locked.
      owned = s.origin === 'builtin',
      // Removing still needs files Vellum owns.
      removable = !(s.read_only || s.is_external || s.origin === 'builtin' || s.source === 'external');
    return <div className="sr2" role="button" tabIndex={0} onClick={() => setDlg({
      t: 'skill',
      s
    })} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && setDlg({
      t: 'skill',
      s
    })}><span className="ct2"><Ic n="cubeo" s={22} /></span><div className="m el"><b>{name(s)}</b><span>{s.description || s.summary}</span></div><span className="sl">{s.owner_plugin || s.origin || s.source || 'Personal'}</span><button className="ib" aria-label={'Skill actions for ' + name(s)} aria-haspopup="menu" onClick={e => {
        e.stopPropagation();
        setOpen(!open);
      }}><Ic n="dots" /></button><Sw value={s.state !== 'archived'} label={'Enable ' + name(s)} disabled={busy || owned} onChange={v => skillAction(v ? 'restore' : 'archive', s)} />{open && <Pop close={() => setOpen(false)} style={{
        right: 60,
        top: 66,
        width: 170
      }} items={[{
        label: 'Open',
        action: () => setDlg({
          t: 'skill',
          s
        })
      }, {
        label: 'Details',
        action: () => setDlg({
          t: 'skill',
          s,
          details: true
        })
      }, {
        label: 'Remove',
        danger: true,
        disabled: !removable,
        reason: 'Owned by an external installation.',
        action: () => skillAction('remove', s)
      }]} />}</div>;
  }
  // "Learned by Vellum" (backend agent/handoffs.py): skills written when a cloud model finished a task
  // the local model couldn't. Learning, then "<local> handles it" after enough wins, or Retired.
  const learnedDate = value => {
    const d = new Date(value);
    return isNaN(d) ? '' : d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
  };
  const learnedStatus = (s, local) => s.status === 'retired' ? 'Retired' : s.paused ? 'Paused' : s.status === 'solo' ? local + ' handles it' : 'Learning';
  const learnedPill = s => 'lsk-pill ' + (s.status !== 'retired' && s.paused ? 'paused' : s.status);
  const pausedNote = s => 'Paused: ' + (s.app ? s.app + ' isn’t connected' : 'a tool it needs is off') + '. It comes back when ' + (s.app ? 'you connect ' + s.app + ' again in Plugins.' : 'that tool is on again.');
  async function changeLearned(name, change) {
    const receipt = await window.VellumApi.appActions.dispatch({action_id: 'skills.learned.update', arguments: {name, change}}, {source: 'ui'});
    if (receipt?.status !== 'applied') throw new Error(receipt?.error?.message || 'That change did not save.');
    return receipt;
  }
  function LearnedSkills({learned, local, open}) {
    if (!learned.length) return null;
    return <><h2 className="shd" style={{
        marginTop: 34
      }}><T>Learned by Vellum</T></h2><p className="lsk-note"><T>Written when a cloud model finished a task</T> {local} <T>couldn’t.</T> {local} <T>tries these first next time.</T></p><div className="sgrid" style={{
        marginTop: 8
      }}>{learned.map(s => <div className="sk3" role="button" tabIndex={0} key={s.name} onClick={() => open(s)} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && open(s)}><Ic n="cubeo" s={32} /><div className="m"><b>{s.title}</b><span><T>Taught by</T> {s.taught_by} · {learnedDate(s.created_at)} <T>· used</T> {s.used}<T>×, worked</T> {s.worked}×</span></div><span className={learnedPill(s)}>{learnedStatus(s, local)}</span></div>)}</div></>;
  }
  function LearnedSkillDlg({s, local, close, changed}) {
    const [busy, setBusy] = useState(''),
      [error, setError] = useState(''),
      [sure, setSure] = useState(false);
    const change = async c => {
      setBusy(c);
      setError('');
      try {
        await changeLearned(s.name, c);
        await changed(c === 'delete');
      } catch (e) {
        setError(e.message || 'That change did not save.');
      } finally {
        setBusy('');
      }
    };
    const progress = s.status === 'solo' ? local + ' does this on its own now.' : s.status === 'retired' ? s.stopped && s.failed < 2 ? 'Vellum stopped using it, so this task is handed off again.' : 'It kept failing, so Vellum hands this task off again.' : 'After ' + s.needed + ' wins ' + local + ' handles it without the cloud (' + s.worked + ' of ' + s.needed + ' so far).';
    return <Dlg w={600} close={close} label={s.title + ' skill'}><div className="dh"><Ic n="cubeo" s={36} /><div><h2>{s.title}</h2><span className={learnedPill(s)} style={{
            marginTop: 6
          }}>{learnedStatus(s, local)}</span></div><button className="ib" aria-label={window.VellumI18n.t("Close")} onClick={close}><Ic n="x" /></button></div><div className="lsk-body"><p className="lsk-note"><T>Learned by Vellum · taught by</T> {s.taught_by} <T>on</T> {learnedDate(s.created_at)}</p>{s.paused && s.status !== 'retired' && <p className="lsk-note lsk-paused" role="status">{pausedNote(s)}</p>}{s.builds_on && <p className="lsk-note"><T>Builds on the</T> {s.builds_on} <T>skill; this one adds what it missed.</T></p>}<h3><T>Steps</T> {local} <T>follows</T></h3>{s.steps.length ? <ol>{s.steps.map((t, i) => <li key={i}>{t}</li>)}</ol> : <p className="lsk-note"><T>The steps file is missing.</T></p>}{s.tools?.length > 0 && <><h3><T>Tools it uses</T></h3><p className="lsk-note">{s.tools.join(', ')}</p></>}<h3><T>How it’s going</T></h3><p><T>Used</T> {s.used}<T>× · worked</T> {s.worked}×. {progress}</p><h3><T>Who can use it</T></h3><div className="seg lsk-seg">{['private', 'shareable'].map(v => <button key={v} className={s.sensitivity === v ? 'on' : ''} disabled={!!busy} aria-pressed={s.sensitivity === v} onClick={() => s.sensitivity !== v && change(v)}>{v === 'private' ? 'Private' : 'Shareable'}</button>)}</div><p className="lsk-note">{s.sensitivity === 'private' ? 'Only Vellum uses it.' : 'Coding agents (Claude Code, Codex) may use it too.'}</p>{error && <p className="error" role="alert">{error}</p>}<div className="lsk-acts">{s.stopped ? <button className="bs" disabled={!!busy} onClick={() => change('resume')}><T>Use again</T></button> : <button className="bs" disabled={!!busy} onClick={() => change('stop')}><T>Stop using</T></button>}{sure ? <button className="bs rd" disabled={!!busy} onClick={() => change('delete')}><T>Delete for good</T></button> : <button className="bs rd" disabled={!!busy} onClick={() => setSure(true)}><T>Delete</T></button>}</div></div></Dlg>;
  }
  function Skills() {
    const {
        skills,
        refresh,
        setDlg,
        go
      } = useX(),
      [tab, setTab] = useState('Personal'),
      [q, setQ] = useState(''),
      [showAll, setShowAll] = useState(false),
      [learned, setLearned] = useState({skills: [], local: 'Your local model'}),
      [openLearned, setOpenLearned] = useState(null),
      learnedNames = new Set(learned.skills.map(s => s.name)),
      rows = skills.filter(s => !learnedNames.has(name(s)) && name(s).toLowerCase().includes(q.toLowerCase())),
      personal = s => !s.owner_plugin && !['builtin', 'system'].includes(s.origin);
    const loadLearned = () => (window.VellumApi.plugins.learnedSkills?.() || Promise.resolve({})).then(body => {
      setLearned({skills: body.skills || [], local: body.local || 'Your local model'});
      return body.skills || [];
    }).catch(() => []);
    useEffect(() => {
      loadLearned();
    }, [skills]);
    const shownLearned = learned.skills.filter(s => s.title.toLowerCase().includes(q.toLowerCase()));
    return <div className="cc"><div className="hd"><div><h1><T>Skills</T></h1><p className="sub"><T>Extend Vellum with task-specific skills</T></p></div><div className="tl"><Search q={q} setQ={setQ} ph="Search skills" /><button className="ib" aria-label={window.VellumI18n.t("Refresh skills")} onClick={refresh}><Ic n="refresh" /></button><button className="ib" aria-label={window.VellumI18n.t("Manage skills")} onClick={() => go({
            v: 'settings',
            tab: 'skills'
          })}><Ic n="gear" /></button><button className="addp" onClick={() => setDlg({
            t: 'skillAdd'
          })}><T>Add</T></button></div></div><LearnedSkills learned={shownLearned} local={learned.local} open={setOpenLearned} />{openLearned && <LearnedSkillDlg s={learned.skills.find(s => s.name === openLearned.name) || openLearned} local={learned.local} close={() => setOpenLearned(null)} changed={async gone => {
        await loadLearned();
        if (gone) setOpenLearned(null);
        refresh();
      }} />}<h2 className="shd" style={{
        marginTop: 34
      }}><T>Installed</T></h2><div className="sgrid" style={{
        marginTop: 14
      }}>{(showAll ? rows : rows.slice(0, 6)).map(s => <div className="sk3" role="button" tabIndex={0} key={s.id || s.name} onClick={() => setDlg({
          t: 'skill',
          s
        })} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && setDlg({
          t: 'skill',
          s
        })}><Ic n="cubeo" s={32} /><div className="m"><b>{name(s)}</b><span>{s.description}</span></div><span className="ok2"><Ic n="check" /></span></div>)}</div>{rows.length > 6 && <ActionLink className="more" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show less' : 'See ' + (rows.length - 6) + ' more'}</ActionLink>}<div className="seg" style={{
        marginTop: 40
      }}>{['Personal', 'System'].map(t => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div><div style={{
        marginTop: 14
      }}>{rows.filter(s => tab === 'Personal' ? personal(s) : !personal(s)).map(s => <SkillRow key={s.id || s.name} s={s} />)}</div></div>;
  }
  function Settings({
    tab = 'plugins',
    plugin
  }) {
    const {
        plugins: catalog,
        skills,
        skillsLoaded,
        go,
        setDlg,
        changePlugin,
        busy
      } = useX(),
      plugins = catalog.filter(p => p.installed !== false),
      packages = plugins.filter(p=>p.relationships?.is_package!==false && p.source!=='mcp_configuration'),
      [q, setQ] = useState('');
    if (plugin) {
      const p = plugins.find(p => p.id === plugin);
      return p ? <Detail p={p} settings /> : <div className="cc"><T>Plugin no longer available.</T></div>;
    }
    const apps = plugins.flatMap(p => components(p).filter(row=>row.kind==='app').map(item => ({
        p,
        item
      }))),
      mcps = plugins.flatMap(p => components(p).filter(row=>row.kind==='mcp').map(item => ({
        p,
        item
      }))),
      cnt = {
        plugins: packages.length,
        apps: apps.length,
        mcps: mcps.length,
        skills: skillsLoaded ? skills.length : '…'
      },
      match = t => String(t).toLowerCase().includes(q.toLowerCase());
    return <div className="cc"><div className="hd"><div><h1><T>Plugins</T></h1><p className="sub"><T>Manage plugins, apps, MCPs, and skills</T></p></div><div className="tl"><button className="bo" onClick={() => go({
            v: 'directory'
          })}><T>Browse directory</T></button><Add settings /></div></div><div className="hd" style={{
        marginTop: 34,
        alignItems: 'center'
      }}><div className="pl">{[['plugins', 'Plugins'], ['apps', 'Apps'], ['mcps', 'MCPs'], ['skills', 'Skills']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => {
            setQ('');
            go({
              v: 'settings',
              tab: k
            });
          }}>{l}<i>{cnt[k]}</i></button>)}</div><Search q={q} setQ={setQ} ph={{
          plugins: 'Search plugins',
          apps: 'Search apps',
          mcps: 'Search MCP servers',
          skills: 'Search skills'
        }[tab]} /></div>{tab === 'plugins' && <div className="lc">{packages.filter(p => match(p.name)).map(p => <div className="li" role="button" tabIndex={0} key={p.id} onClick={() => go({
          v: 'settings',
          p: p.id
        })} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && go({
          v: 'settings',
          p: p.id
        })}><Tile p={p} sz={44} i={26} /><div className="m"><b>{p.name}</b><span>{p.description}</span></div><Sw value={p.enabled !== false} label={'Enable ' + p.name} disabled={busy || p.required || p.manageable === false} onChange={v => changePlugin(p, v)} /><Ic n="chevR" s={16} /></div>)}</div>}{tab === 'apps' && <div className="lc">{apps.filter(({
          p,
          item
        }) => match(name(item) + ' ' + p.name)).map(({
          p,
          item
        }, i) => <div className="li" role="button" tabIndex={0} key={p.id + i} onClick={() => setDlg({
          t: 'app',
          p,
          app: item
        })} onKeyDown={e => e.target === e.currentTarget && e.key === 'Enter' && setDlg({
          t: 'app',
          p,
          app: item
        })}><Tile p={p} sz={44} i={26} /><div className="m el"><b>{name(item)}</b><span>{item.description || p.description}</span></div><Sw value={p.enabled !== false} label={'Enable ' + name(item)} disabled={busy || p.required || p.manageable === false} onChange={v => changePlugin(p, v)} /><Ic n="chevR" s={16} /></div>)}</div>}{tab === 'mcps' && <>{[['Servers', true], ['From plugins', false]].map(([label, custom]) => <React.Fragment key={label}><h2 className="h2s" style={{
            fontSize: 15,
            marginTop: 40
          }}>{label}</h2><div className="lc" style={{
            marginTop: 0
          }}>{mcps.filter(({
              p,
              item
            }) => (p.relationships?.is_package===false || p.source==='mcp_configuration') === custom && match(name(item) + ' ' + p.name)).map(({
              p,
              item
            }, i) => <div className="li" style={{
              minHeight: custom ? 64 : 52
            }} key={p.id + i}><ActionLink className="gr" style={{
                color: 'inherit'
              }} onClick={() => setDlg({
                t: 'app',
                p,
                app: item,
                mcp: true
              })}>{name(item)}</ActionLink><button className={custom ? 'ib' : 'bo'} aria-label={'Configure ' + name(item)} onClick={() => go({
                v: 'settings',
                p: p.id
              })}>{custom ? <Ic n="gear" /> : p.metadata?.connection?.connected ? 'Manage' : 'Authenticate'}</button>{custom && <Sw value={p.enabled !== false} label={'Enable ' + name(item)} disabled={busy || p.required || p.manageable===false} onChange={v => changePlugin(p, v)} />}</div>)}</div></React.Fragment>)}<h2 className="h2s" style={{
          fontSize: 15
        }}><T>MCP Apps</T></h2><div className="lc" style={{
          marginTop: 0
        }}><div className="li"><div className="m"><b><T>App data</T></b><span><T>Clear site data and cache from all MCP apps</T></span></div><button className="bo" disabled title={window.VellumI18n.t("Vellum does not yet host MCP app widgets or their site-data store.")}><T>Clear all app data</T></button></div></div></>}{tab === 'skills' && <div style={{
        marginTop: 26
      }}>{skills.filter(s => match(name(s) + ' ' + s.description)).map(s => <SkillRow key={s.id || s.name} s={s} />)}</div>}</div>;
  }
  function ToolGroups({
    tools
  }) {
    const [expanded, setExpanded] = useState(null),
      groups = [['w', 'Write', tools.filter(t => !t.read_only)], ['r', 'Read', tools.filter(t => t.read_only)]];
    return <><p style={{
        margin: '18px 0 0',
        color: 'var(--dim,#BDBDBD)'
      }}><T>The app contains</T> {tools.length} <T>tools (</T>{groups[0][2].length} <T>write,</T> {groups[1][2].length} <T>read)</T></p><div className="gc" style={{
        marginTop: 18
      }}>{groups.map(([id, label, list]) => <React.Fragment key={id}><button className="gcr" style={{
            width: '100%',
            background: 'none',
            border: 0,
            cursor: 'pointer'
          }} aria-expanded={expanded === id} onClick={() => setExpanded(expanded === id ? null : id)}><span>{label} <span style={{
                color: 'var(--dim,#9A9A9A)'
              }}>{list.length}</span></span><Ic n={expanded === id ? 'chevD' : 'chevR'} s={16} /></button>{expanded === id && list.map(t => <div className="tr2" key={t.name || t.id}><span>{t.name || t.id}</span><span>{t.description}{t.input_schema && <details><summary><T>Schema</T></summary><pre className="tool-schema">{JSON.stringify(t.input_schema, null, 2)}</pre></details>}</span></div>)}</React.Fragment>)}</div></>;
  }
  function PublishedTools({
    p,
    c
  }) {
    const [googleTools, setGoogleTools] = useState(null),
      [error, setError] = useState(''),
      started = useRef(false);
    useEffect(() => {
      if (started.current || !c.status?.configured && !c.unsupported) return;
      started.current = true;
      if (c.browse) {
        c.browse();
        return;
      }
      const service = {
        'gmail': 'gmail',
        'google-drive': 'drive',
        'google-calendar': 'calendar',
        'google-contacts': 'contacts'
      }[p.id];
      if (service) {
        let cancelled = false;
        (async () => {
          const rows = [];
          let offset = 0;
          do {
            const page = await window.VellumApi.plugins.googleCatalog({
              service,
              offset,
              limit: 100
            });
            rows.push(...page.methods.map(m => ({
              name: m.method_id,
              description: m.description,
              read_only: m.read_only
            })));
            offset = page.next_offset;
          } while (offset != null);
          if (!cancelled) setGoogleTools(rows);
        })().catch(e => !cancelled && setError(e.message));
        return () => {
          cancelled = true;
        };
      }
    }, [c.status?.configured]);
    const tools = c.tools || googleTools;
    return <>{tools ? <ToolGroups tools={tools} /> : <p className="notice" role="status">{c.browse || ['gmail', 'google-drive', 'google-calendar', 'google-contacts'].includes(p.id) ? 'Loading published tools…' : (p.tools || []).length + ' registered tool entries. This provider does not expose an inspectable catalog here.'}</p>}{error && <p className="error" role="alert">{error}</p>}</>;
  }
  function AppDialog({
    p,
    app,
    mcp = false,
    close
  }) {
    const {
      changePlugin,
      busy
    } = useX();
    return <Dlg w={750} close={close} label={p.name + (mcp ? ' MCP server' : ' app')}><div className="dh" style={{
        alignItems: 'flex-start'
      }}><Tile p={p} sz={50} i={28} r={14} /><span style={{
          flex: 1
        }} /><Sw value={p.enabled !== false} label={'Enable ' + p.name} disabled={busy || p.required || p.manageable === false} onChange={v => changePlugin(p, v)} /><button className="ib" aria-label={window.VellumI18n.t("Close")} onClick={close}><Ic n="x" /></button></div><h2 style={{
        margin: '18px 0 0',
        fontSize: 24
      }}>{app ? name(app) : p.name} <span style={{
          fontWeight: 400,
          color: 'var(--dim,#B4B4B4)'
        }}>{mcp ? 'MCP server' : 'App'}</span></h2><p style={{
        margin: '10px 0 0',
        fontSize: 16,
        lineHeight: 1.9,
        color: 'var(--dim,#C8C8C8)'
      }}>{app?.description || p.description}</p><Connection p={p}>{c => <><PublishedTools p={p} c={c} /><Feedback p={p} c={c} /></>}</Connection><div className="df" style={{
        justifyContent: 'flex-end'
      }}><button className="bt" onClick={close}><T>Close</T></button></div></Dlg>;
  }
  function SkillDialog({
    s,
    details,
    close
  }) {
    const {
        skillAction,
        busy
      } = useX(),
      [detail, setDetail] = useState(null),
      [error, setError] = useState(''),
      [raw, setRaw] = useState(false),
      n = name(s),
      Markdown = window.VellumUI.AnswerMarkdown;
    useEffect(() => {
      const c = new AbortController();
      window.VellumApi.plugins.skillDetail(n, c.signal).then(setDetail).catch(e => {
        if (!c.signal.aborted) setError(e.message);
      });
      return () => c.abort();
    }, [n]);
    return <Dlg w={750} close={close} label={n + ' skill'}><div className="dh"><Ic n="cubeo" s={36} /><div><h2>{n}</h2><span className="tg" style={{
            marginTop: 6,
            display: 'inline-block'
          }}><T>SKILL.md</T></span></div><Sw label={'Enable ' + n} value={s.state !== 'archived'} disabled={busy || s.origin === 'builtin'} onChange={v => skillAction(v ? 'restore' : 'archive', s)} /><button className="ib" aria-label={window.VellumI18n.t("Close")} onClick={close}><Ic n="x" /></button></div><div className="mdc"><span><T>Name</T></span><span>{n}</span><span><T>Description</T></span><span>{detail?.description || s.description}</span>{details && <><span><T>Source</T></span><span>{detail?.provenance?.repository_url || detail?.provenance?.source || s.source}</span><span><T>Owner</T></span><span>{detail?.owner_plugin || s.owner_plugin || 'Personal'}</span></>}</div>{error ? <p className="error" role="alert">{error}</p> : detail ? <><div className="df"><button className="bs" onClick={() => setRaw(!raw)}>{raw ? 'Preview' : 'Source'}</button><button className="bs" disabled={!detail.skill_md} onClick={() => navigator.clipboard.writeText(detail.skill_md).catch(() => setError('Clipboard is unavailable. Select and copy the source.'))}><T>Copy Markdown</T></button>{window.VellumDesktop && <button className="bs" onClick={() => window.VellumDesktop.invoke('skill_file', {
            name: n,
            operation: 'open'
          }).catch(() => setError('The file could not be opened.'))}><T>Open file</T></button>}</div><div className="md">{detail.skill_md ? raw || !Markdown ? <pre>{detail.skill_md}</pre> : <Markdown text={detail.skill_md} /> : <p><T>SKILL.md is unavailable from this source.</T></p>}</div></> : <p className="notice" role="status"><T>Loading SKILL.md…</T></p>}</Dlg>;
  }
  function Uninstall({
    p,
    close
  }) {
    const {
        applyReviewed,
        busy
      } = useX(),
      [error, setError] = useState('');
    return <Dlg w={480} close={close} label={'Uninstall ' + p.name}><div className="wi"><Ic n="warn" s={22} /></div><h2 style={{
        margin: 0,
        fontSize: 18
      }}><T>Uninstall</T> {p.name}?</h2><p style={{
        color: 'var(--dim,#BDBDBD)',
        lineHeight: 1.8,
        margin: '10px 0 0'
      }}><T>This removes</T> {p.name} <T>and its tools from your Vellum installation. Your</T> {p.name} <T>account, source files and data aren’t deleted.</T></p><label className="ck" title={window.VellumI18n.t("Disconnect separately in the account menu before uninstalling.")}><input type="checkbox" disabled checked={false} readOnly /> <T>Also disconnect my</T> {p.name} <T>account</T></label>{error && <p className="error" role="alert">{error}</p>}<div className="df" style={{
        justifyContent: 'flex-end'
      }}><button className="bs" disabled={busy} onClick={close}><T>Cancel</T></button><button className="bt dn" disabled={busy} onClick={async () => {
          try {
            await applyReviewed('plugin.uninstall', {
              plugin_id: p.id
            });
            close();
          } catch (e) {
            setError(e.message);
          }
        }}><T>Uninstall</T></button></div></Dlg>;
  }
  function Manage({
    p,
    close,
    install = false
  }) {
    const {
        changePlugin,
        submit,
        setDlg,
        skillAction,
        busy
      } = useX(),
      [step, setStep] = useState(install ? 0 : 1);
    const canRemove = !p.protected && !p.required && p.manageable !== false;
    return <Dlg w={install ? 560 : 720} close={close} label={(install ? 'Install ' : 'Manage ') + p.name}>
      <DH p={p} t={(install ? 'Install ' : '') + p.name} close={close} sub={<span className={install ? 'sub' : 'ok'} style={{
        margin: 0,
        fontSize: 12
      }}>{install ? 'Step ' + (step + 1) + ' of 3' : (p.installed !== false ? 'Installed' : 'Not installed') + ' · v' + (p.version || '—')}</span>} />
      {install && <ol className="stp">{['Review permissions', 'Connect ' + p.name + ' account', 'Install plugin'].map((t, i) => <li key={t}><span className={'d' + (i === step ? ' c' : '')} style={i > step ? {
            background: '#444'
          } : undefined}>{i < step ? <Ic n="check" s={13} /> : i + 1}</span>{t}</li>)}</ol>}
      {install && step === 0 ? <><div className="ds"><h3><T>This plugin can</T></h3>{(p.capabilities || []).length ? p.capabilities.map(t => <div className="ln" key={t}><div className="gr">{t}</div></div>) : <p><T>Use the tools and permissions published by</T> {p.name}. Review account access on its consent screen.</p>}</div><div className="df" style={{
          justifyContent: 'flex-end'
        }}><button className="bs" onClick={close}><T>Cancel</T></button><button className="bt" disabled={busy} onClick={async () => {
            if (p.installed === false) await submit('plugin.install', {
              plugin_id: p.id
            });else if (p.enabled === false && !(await changePlugin(p, true))) return;
            setStep(1);
          }}><T>Continue</T></button></div></> : <Connection p={p}>{c => {
          const connected = !!c.status?.connected,
            provider = p.id.startsWith('app-') ? 'producthunt' : p.id,
            connect = () => c.choose ? c.choose() : c.connect?.();
          if(c.anonymous||c.bot||c.apiKey)return <><Accounts p={p} c={c}/>{(c.anonymous||c.apiKey)&&<PublishedTools p={p} c={c}/>}<div className="df"><button className="bs" onClick={close}><T>Close</T></button>{!install&&<button className="bs rd" disabled={!canRemove} onClick={()=>setDlg({t:'uninstall',p})}><T>Uninstall</T></button>}{install&&<button className="bt" disabled={!connected} onClick={close}><T>Done</T></button>}</div></>;
          return <><Setup c={c} p={p} />{install ? <p style={{
              color: 'var(--dim,#BDBDBD)',
              lineHeight: 1.8
            }}><T>Sign in so Vellum can act on your</T> {p.name} <T>workspace. You can disconnect anytime in settings.</T></p> : <>
          <div className="ds"><h3><T>Connection</T></h3><div className="ln"><div className="gr"><b>{connected ? 'Workspace connected' : 'Not connected'}</b><span>{connected ? c.status.email || c.status.account_name || 'Vellum can use the authorized workspace.' : 'Connect your account to use its tools.'}</span></div><button className="bs" disabled={c.busy || p.enabled === false || !c.connect && !c.choose || !!c.pending || c.flow?.status === 'pending'} onClick={connect}>{c.status?.configured || connected ? 'Reconnect' : 'Sign in with '+p.name}</button><button className="bs" disabled={!connected || c.busy || !!c.pending} onClick={() => c.disconnect ? c.disconnect() : c.run?.(provider + '.connection.disconnect')}><T>Disconnect</T></button></div></div>
          <div className="ds"><h3><T>Permissions</T></h3><div className="ln"><div className="gr"><T>Read your</T> {p.name} <T>content</T></div><span className="tg"><T>Read</T></span><Sw value={connected} label={window.VellumI18n.t("Read")} disabled onChange={() => {}} /></div><div className="ln"><div className="gr"><T>Create and update items</T></div><span className="tg"><T>Write</T></span><Sw value={connected && c.status?.auth_type === 'oauth'} label={window.VellumI18n.t("Write")} disabled onChange={() => {}} /></div><div className="ln"><div className="gr"><T>Delete items</T></div><span className="pill mute"><T>Provider permissions</T></span></div></div>
          {(p.skills || []).length > 0 && <div className="ds"><h3><T>Included</T></h3>{p.skills.map(s => <div className="ln" key={s.id || s.name}><Ic n="cubeo" /><div className="gr"><b>{name(s)}</b><span><T>Skill</T></span></div><Sw value={s.enabled !== false} label={name(s)} disabled={s.read_only || s.owner_plugin || busy} onChange={v => skillAction(v ? 'restore' : 'archive', s)} /></div>)}</div>}
        </>}
        {install && step === 2 && <><div className="pg" role="progressbar" aria-label={window.VellumI18n.t("Install progress")} aria-valuenow={100} aria-valuemin={0} aria-valuemax={100}><i style={{
                  width: '100%'
                }} /></div><ul className="stp" style={{
                marginTop: 14,
                color: '#A8A8A8'
              }}>{['Enabled ' + p.name, 'Verified account connection', String(c.status?.mcp_tool_count ?? p.tools?.length ?? 0) + ' available tools'].map(t => <li key={t}><Ic n="check" s={16} />{t}</li>)}</ul></>}
        <Feedback c={c} p={p} />{c.open && <GoogleChooser c={c} p={p} />}
        <div className="df" style={install ? {
              justifyContent: 'flex-end'
            } : undefined}>{install ? <button className="bs" onClick={() => setStep(Math.max(0, step - 1))}><T>Back</T></button> : <button className="bs rd" disabled={!canRemove} onClick={() => setDlg({
                t: 'uninstall',
                p
              })}><Ic n="trash" s={14} /> <T>Uninstall</T></button>}{install && step === 1 && !connected ? <button className="bt" disabled={c.busy || p.enabled === false || !c.connect && !c.choose || !!c.pending} onClick={connect}><T>Connect</T> {p.name}</button> : <button className="bt" disabled={install && step === 2 && !connected} onClick={() => install && step === 1 ? setStep(2) : close()}>{install && step === 1 ? 'Install plugin' : 'Done'}</button>}</div></>;
        }}</Connection>}
    </Dlg>;
  }
  const Field = ({
    label,
    value,
    setValue,
    placeholder,
    multiline = false
  }) => {
    const id = React.useId();
    return <div className="fd"><label htmlFor={id}>{label}</label>{multiline ? <textarea id={id} className="fi" value={value} onChange={e => setValue(e.target.value)} placeholder={placeholder} /> : <input id={id} className="fi" value={value} onChange={e => setValue(e.target.value)} placeholder={placeholder} />}</div>;
  };
  function AddDialog({
    kind,
    close
  }) {
    const {
        submit,
        setDlg
      } = useX(),
      [n, sn] = useState(''),
      [d, sd] = useState(''),
      [source, ss] = useState(''),
      [ref, sr] = useState(''),
      [paths, sp] = useState(''),
      [url, su] = useState(''),
      [tab, st] = useState('Server URL'),
      [auth, sa] = useState('None'),
      [ack, sc] = useState(false),
      [file, sf] = useState(null),
      [dragging, setDragging] = useState(false),
      fileInput = useRef(null),
      [busy, sb] = useState(false),
      [error, se] = useState(''),
      label = {
        marketplace: 'Add plugin marketplace',
        archive: 'New Plugin',
        mcp: 'Add custom MCP server',
        skillAdd: 'Add skill'
      }[kind];
    const save = async () => {
      sb(true);
      se('');
      try {
        let action = 'plugin.add',
          body = {
            kind: kind === 'archive' ? 'archive' : kind === 'mcp' ? 'mcp' : 'create',
            name: n.trim() || file?.name.replace(/\.zip$/i, '') || 'New plugin',
            description: d
          };
        if (kind === 'marketplace') {
          if (ref.trim()) throw Error('This source supports its default Git ref only.');
          if (paths.includes('\n')) throw Error('Use one relative skills directory.');
          action = 'plugin.marketplace.add';
          body = {
            repo: source.trim().replace(/^https:\/\/github.com\//, '').replace(/^git@github.com:/, '').replace(/\.git$/, '').replace(/\/$/, ''),
            path: paths.trim() || 'skills/'
          };
        }
        if (kind === 'mcp') {
          if (auth !== 'None') throw Error('Arbitrary-server OAuth setup is not available yet. Use a supported provider or an unauthenticated endpoint.');
          if (tab !== 'Server URL') throw Error('Configure a tunnel outside Vellum, then add its public server URL.');
          body = {
            ...body,
            transport: 'http',
            url: url.trim()
          };
        }
        if (kind === 'archive') {
          if (!file || !file.name.toLowerCase().endsWith('.zip')) throw Error('Vellum currently accepts declarative ZIP plugin archives.');
          if (file.size > 2 * 1024 * 1024) throw Error('The backend archive limit is 2 MiB.');
          const bytes = new Uint8Array(await file.arrayBuffer());
          let raw = '';
          for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
          body.archive_b64 = btoa(raw);
        }
        if (kind === 'skillAdd') {
          action = 'skill.mutation.submit';
          body = {
            operation: 'install',
            identifier: source.trim(),
            category: 'community'
          };
        }
        await submit(action, body);
        close();
      } catch (e) {
        se(e.message);
      } finally {
        sb(false);
      }
    };
    const valid = kind === 'marketplace' || kind === 'skillAdd' ? source.trim() : kind === 'archive' ? file : kind === 'mcp' ? n.trim() && url.trim() && ack : n.trim();
    return <Dlg w={kind === 'archive' ? 512 : 600} className={`plugin-add-dialog plugin-add-${kind}`} close={close} label={label}>
      <DH t={label} close={close} sub={kind === 'marketplace' ? <p className="sub"><T>Add from a public GitHub repository.</T></p> : null} />
      <div className="plugin-add-fields">
        {kind === 'marketplace' && <>
          <Field label={window.VellumI18n.t("Source")} value={source} setValue={ss} placeholder={window.VellumI18n.t("vellum/plugins or git@github.com:org/repo.git")} />
          <Field label={window.VellumI18n.t("Git ref")} value={ref} setValue={sr} placeholder={window.VellumI18n.t("Default branch")} />
          <Field label={window.VellumI18n.t("Sparse paths")} value={paths} setValue={sp} placeholder={window.VellumI18n.t("plugins/vellum")} multiline />
        </>}
        {kind === 'skillAdd' && <Field label={window.VellumI18n.t("Skill source")} value={source} setValue={ss} placeholder={window.VellumI18n.t("Marketplace skill identifier")} />}
        {kind === 'archive' && <>
          <input ref={fileInput} type="file" hidden accept=".zip,application/zip" onChange={e => sf(e.target.files[0] || null)} />
          <button type="button" className="dz" data-dragging={dragging} onClick={() => fileInput.current?.click()}
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
            onDrop={e => { e.preventDefault(); setDragging(false); sf(e.dataTransfer.files[0] || null); }}>
            <window.VellumUI.AppIcon name="UploadDocuments" size={22} />
            <span>{file ? file.name : <><T>Drag and drop your plugin here, or</T> <span className="lk"><T>click to upload</T></span></>}</span>
            <small><T>Only .zip archives are supported</T></small>
            <small><T>Maximum size: 2 MiB</T></small>
          </button>
        </>}
        {kind === 'mcp' && <>
          <div className="plugin-icon-field">
            <button className="ch" disabled title={window.VellumI18n.t("Custom icon storage is not supported by this backend yet.")}><T>Choose icon</T></button>
            <span><T>Optional PNG, up to 10 KB</T></span>
          </div>
          <Field label={window.VellumI18n.t("Name")} value={n} setValue={sn} placeholder={window.VellumI18n.t("Custom Tool")} />
          <Field label={window.VellumI18n.t("Description (optional)")} value={d} setValue={sd} placeholder={window.VellumI18n.t("Explain what it does in a few words")} />
          <div className="fd">
            <span><T>Connection</T></span>
            <div className="cn" role="group" aria-label={window.VellumI18n.t("Connection type")}>
              {['Server URL', 'Tunnel'].map(t => <button key={t} className={tab === t ? 'on' : ''} aria-pressed={tab === t} onClick={() => st(t)}>{t}</button>)}
            </div>
            <input className="fi" aria-label={tab} placeholder="https://example.com/mcp" value={url} onChange={e => su(e.target.value)} />
          </div>
          <label className="fd"><T>Authentication</T>
            <select className="fi" value={auth} onChange={e => sa(e.target.value)}><option><T>OAuth</T></option><option><T>API key</T></option><option><T>None</T></option></select>
          </label>
          <button className="adv" disabled>
            <span className="gr"><b><T>Advanced OAuth settings</T></b><span><T>Review discovered OAuth settings, or enter them manually, then choose a client setup method and configure default scopes.</T></span></span>
            <Ic n="chevR" s={16} />
          </button>
          <div className="wn"><Ic n="warn" /><span><T>Custom MCP servers introduce risk.</T></span></div>
          <label className="cs">
            <input type="checkbox" checked={ack} onChange={e => sc(e.target.checked)} />
            <span className="gr"><b><T>I understand and want to continue</T></b><span><T>Only connect to MCP servers you trust. An untrusted server may access or steal information shared through app use, or trick Vellum into using tools in unintended ways, including changing or deleting data.</T></span></span>
          </label>
        </>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="df">
        {kind === 'archive' && <button className="bs sec2" onClick={() => setDlg({t: 'mcp'})}><T>Add custom MCP server</T></button>}
        {kind === 'mcp' && <button className="bs sec2" onClick={() => setDlg({t: 'archive'})}><T>Upload plugin archive</T></button>}
        <div className="plugin-add-actions">
          <button className="bs" disabled={busy} onClick={close}><T>Cancel</T></button>
          <button className="bt" disabled={busy || !valid} onClick={save}>{busy ? 'Checking…' : kind === 'marketplace' ? 'Add marketplace' : kind === 'mcp' ? 'Create as a plugin' : kind === 'skillAdd' ? 'Review skill' : 'Add plugin'}</button>
        </div>
      </div>
    </Dlg>;
  }
  function Review({
    pending,
    close
  }) {
    const {
      decide,
      plugins,
      busy
    } = useX();
    return <Dlg close={close} label={window.VellumI18n.t("Review change")}><DH t="Review change" close={close} /><p className="notice">{pending.receipt.message}</p><div className="mdc"><span><T>Action</T></span><span>{pending.request.action_id}</span><span><T>Target</T></span><span>{plugins.find(p=>p.id===pending.request.arguments.plugin_id)?.name || pending.request.arguments.name || pending.request.arguments.repo || pending.request.arguments.operation}</span></div><div className="df"><button className="bs" disabled={busy} onClick={() => decide(false)}><T>Cancel</T></button><button className="bt" disabled={busy} onClick={() => decide(true)}><T>Confirm</T></button></div></Dlg>;
  }
  function Workspace({
    sidebarPeeking=false, onPreviewEnter, onPreviewLeave, navigationTarget,
    sidebarVisible=true,
    onSidebarVisibility,
    SidebarIcon,
    initialRoute,
    apps = [],
    mode = 'manage',
    catalogState,
    onRetry,
    onPluginState,
    onAdd,
    onConfirmAdd,
    onCancelAdd,
    onSkillAction,
    onManage,
    onBrowse,
    onNavigateSettings,
    onExit,
    Logo,
    renderDiscord,
    onTry,
    onCreatePlugin
  }) {
    const [r, setR] = useState(initialRoute || {
        v: mode === 'directory' ? 'directory' : 'settings',
        tab: 'plugins'
      }),
      [dlg, setDlg] = useState(null),
      [error, setError] = useState(''),
      [busy, setBusy] = useState(false),
      [skills, setSkills] = useState([]),
      [skillsLoaded, setSkillsLoaded] = useState(false),
      skillsRequested = useRef(false),
      [pending, setPending] = useState(null),
      mounted = useRef(true),
      pendingRef = useRef(null),
      scroll = useRef(null),
      rootRef = useRef(null),
      sidebarMotionRef = useRef(null),
      plugins = apps.map(p => ({
        ...p,
        apps: p.apps || [],
        skills: p.skills || [],
        mcp_connectors: p.mcp_connectors || []
      }));
    React.useLayoutEffect(() => {
      const node = rootRef.current;
      if (!node || !window.VellumMotion) return;
      const controller = window.VellumMotion.createSidebarMotion(node, {layout: 'margin', innerSelector: ':scope > .bd > .ct > .pn', width: 260});
      sidebarMotionRef.current = controller;
      return () => {
        controller.destroy();
        if (sidebarMotionRef.current === controller) sidebarMotionRef.current = null;
      };
    }, []);
    React.useLayoutEffect(() => {
      sidebarMotionRef.current?.update({open: mode === 'directory' && (sidebarVisible || sidebarPeeking), width: 260});
    }, [mode, sidebarVisible, sidebarPeeking]);
    useEffect(() => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        const p = pendingRef.current;
        if (p && !p.mutation) onCancelAdd?.(p.receipt).catch(() => {});
      };
    }, []);
    const loadSkills = async () => {
      try {
        let rows = [],
          cursor = '',
          seen = new Set();
        do {
          const result = await window.VellumApi.plugins.skillsCatalog({
            view: 'installed',
            limit: 100,
            ...(cursor ? {
              cursor
            } : {})
          });
          rows.push(...(result.items || []));
          const next = result.next_cursor || '';
          if (next && seen.has(next)) throw Error('The skill catalog returned a repeated page cursor.');
          seen.add(next);
          cursor = next;
        } while (cursor);
        if (mounted.current) {
          setSkills(rows);
          setSkillsLoaded(true);
        }
      } catch (e) {
        if (mounted.current) setError(e.message || 'Skills are unavailable.');
      }
    };
    useEffect(() => {
      if ((mode !== 'directory' || r.v === 'skills') && !skillsRequested.current) {
        skillsRequested.current = true;
        loadSkills();
      }
    }, [mode, r.v]);
    const refresh = async () => {
      await onRetry?.();
      if (skillsRequested.current) await loadSkills();
    };
    useEffect(() => {
      const q = new URLSearchParams(location.search),
        p = plugins.find(p => q.has((p.id === 'google-workspace' ? 'google' : p.id) + '_oauth'));
      if (p) setR({
        v: 'settings',
        p: p.id
      });
    }, [apps]);
    const go = next => {
      setError('');
      setDlg(null);
      if (next.v === 'settings' && mode === 'directory' && onManage) onManage(next);else if (next.v === 'directory' && mode !== 'directory' && onBrowse) onBrowse();else setR(next);
      scroll.current?.scrollTo?.(0, 0);
    };
    useEffect(()=>{if(navigationTarget)go(navigationTarget);},[navigationTarget]);
    const sidebarToggleRef=useRef(null),sidebarHideRef=useRef(null),sidebarFocusPending=useRef(false);
    useEffect(()=>{if(sidebarFocusPending.current&&!busy){(sidebarVisible?sidebarHideRef:sidebarToggleRef).current?.focus();sidebarFocusPending.current=false;}},[sidebarVisible,busy]);
    const toggleSidebar=async()=>{
      if(busy||!onSidebarVisibility)return;
      sidebarFocusPending.current=true;
      setBusy(true);setError('');
      try{const receipt=await onSidebarVisibility(!sidebarVisible);if(receipt?.status!=='applied')throw Error(receipt?.message||'Plugin sidebar visibility was not saved.');}
      catch(error){setError(error.message);}finally{setBusy(false);}
    };
    const changePlugin = async (p, value) => {
      if (busy) return false;
      setBusy(true);
      setError('');
      try {
        const receipt = await onPluginState(p.id, value);
        if (receipt?.status !== 'applied') throw Error(receipt?.message || 'Plugin state was not saved.');
        Promise.resolve(onRetry?.()).catch(() => {});
        return true;
      } catch (e) {
        setError(e.message);
        return false;
      } finally {
        setBusy(false);
      }
    };
    const submit = async (action_id, args) => {
      const request = {
          action_id,
          arguments: args
        },
        receipt = await onAdd(action_id, args);
      if (receipt?.status === 'confirmation_required') {
        const p = {
          request,
          receipt
        };
        pendingRef.current = p;
        setPending(p);
        return receipt;
      }
      if (receipt?.status !== 'applied') throw Error(receipt?.message || 'The change was not applied.');
      const mutation = receipt.result?.mutation;
      if (mutation?.status === 'pending' && action_id === 'skill.mutation.submit' && args?.operation === 'install') {
        // Clicking Add/Install is the approval; apply the staged package instead of leaving it pending.
        const approved = await onSkillAction('skill.mutation.approve', {mutation_id: mutation.id});
        if (approved?.status !== 'applied') throw Error(approved?.message || 'The skill could not be installed.');
        await refresh();
        return approved;
      }
      if (mutation?.status === 'pending') {
        const p = {
          mutation,
          request,
          receipt
        };
        pendingRef.current = p;
        setPending(p);
      }
      await refresh();
      return receipt;
    };
    const applyReviewed=async(action_id,args)=>{
      setBusy(true);
      try{
        let receipt=await onAdd(action_id,args);
        if(receipt?.status==='confirmation_required')receipt=await onConfirmAdd(receipt);
        if(receipt?.status!=='applied')throw Error(receipt?.message||'The installation change was not applied.');
        await refresh();
        return receipt;
      }finally{setBusy(false);}
    };
    const decide = async confirmed => {
      const p = pending;
      if (!p || busy) return;
      setBusy(true);
      setError('');
      try {
        const receipt = p.mutation ? await onSkillAction(confirmed ? 'skill.mutation.approve' : 'skill.mutation.reject', {
          mutation_id: p.mutation.id
        }) : await (confirmed ? onConfirmAdd(p.receipt) : onCancelAdd(p.receipt));
        if (confirmed && receipt?.status !== 'applied') throw Error(receipt?.message || 'The change was not applied.');
        pendingRef.current = null;
        setPending(null);
        await refresh();
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    };
    const skillAction = async (operation, s) => {
      setBusy(true);
      setError('');
      try {
        await submit('skill.mutation.submit', {
          operation,
          name: name(s)
        });
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    };
    const tryNow = (p, text) => onTry ? onTry(p, text) : setError('Return to chat and ask Vellum to use ' + p.name + '.');
    const settings = r.v === 'settings',
      p = plugins.find(p => p.id === r.p),
      close = () => setDlg(null);
    return <X.Provider value={{
      plugins,
      skills,
      skillsLoaded,
      go,
      setDlg,
      refresh,
      changePlugin,
      skillAction,
      submit,
      applyReviewed,
      decide,
      setError,
      busy,
      Logo,
      renderDiscord,
      tryNow,
      createPlugin: onCreatePlugin,
      loading: catalogState?.loading
    }}><div ref={rootRef} className="vplug" data-ui-reference="plugins" data-sidebar-layout={mode} data-variant="inset" data-collapsible="offcanvas" data-sidebar-state={sidebarVisible?'open':'closed'}><div className="bd"><div className="ct">{mode === 'directory' && <aside id="vellum-plugin-sidebar" data-ui-reference="plugin-sidebar" className="pn" aria-label={window.VellumI18n.t("Plugins sidebar")} data-shell-overlay={sidebarPeeking&&!sidebarVisible?'true':undefined} data-sidebar-preview={sidebarPeeking&&!sidebarVisible} onPointerEnter={onPreviewEnter} onPointerLeave={onPreviewLeave} inert={!sidebarVisible&&!sidebarPeeking} aria-hidden={!sidebarVisible&&!sidebarPeeking}><div className="pnh"><h2><T>Customize</T></h2>{onSidebarVisibility&&<button ref={sidebarHideRef} className="ib" aria-label={window.VellumI18n.t("Hide plugin sidebar")} aria-controls="vellum-plugin-sidebar" aria-expanded="true" disabled={busy} onClick={toggleSidebar}>{SidebarIcon?<SidebarIcon size={18}/>:<Ic n="window"/>}</button>}</div><ActionLink className={'ni2' + (r.v !== 'skills' ? ' on' : '')} onClick={() => go({
                v: 'directory'
              })}><Ic n="plug" /><T>Plugins</T></ActionLink><ActionLink className={'ni2' + (r.v === 'skills' ? ' on' : '')} onClick={() => go({
                v: 'skills'
              })}><Ic n="grid" /><T>Skills</T></ActionLink><div className="lbl"><T>Installed</T></div>{plugins.filter(p => p.installed !== false).map(p => <ActionLink key={p.id} className="pi" onClick={() => go({
                v: 'detail',
                p: p.id
              })}><Tile p={p} sz={22} i={14} r={6} />{p.name}</ActionLink>)}</aside>}{mode==='directory'&&sidebarVisible&&<button type="button" className="plugin-sidebar-backdrop" aria-label={window.VellumI18n.t("Close plugin sidebar")} disabled={busy} onClick={toggleSidebar}/>}<main className="mn" ref={scroll}>{mode==='directory'&&!sidebarVisible&&<button ref={sidebarToggleRef} className="ib plugin-sidebar-reveal" aria-label={window.VellumI18n.t("Show plugin sidebar")} aria-controls="vellum-plugin-sidebar" aria-expanded="false" disabled={busy} onClick={toggleSidebar}>{SidebarIcon?<SidebarIcon size={18}/>:<Ic n="window"/>}</button>}{(error || catalogState?.error) && <div className="cc" style={{
                paddingBottom: 0
              }}><p className="error" role="alert">{error || catalogState.error}</p><button className="bs" onClick={refresh}><T>Retry</T></button></div>}{r.v === 'directory' && <Directory />}{r.v === 'category' && <Directory category={r.category} />} {r.v === 'detail' && p && <Detail key={p.id} p={p} />} {r.v === 'skills' && <Skills />}{settings && <Settings key={r.tab || r.p || 'plugins'} tab={r.tab} plugin={r.p} />}</main></div></div>{dlg?.t === 'uninstall' && <Uninstall p={dlg.p} close={close} />} {dlg?.t === 'manage' && <Manage p={plugins.find(p => p.id === dlg.p.id) || dlg.p} close={close} />} {dlg?.t === 'install' && <Manage p={plugins.find(p => p.id === dlg.p.id) || dlg.p} close={close} install />}{dlg?.t === 'app' && <AppDialog p={plugins.find(p => p.id === dlg.p.id) || dlg.p} app={dlg.app} mcp={dlg.mcp} close={close} />} {dlg?.t === 'skill' && <SkillDialog s={dlg.s} details={dlg.details} close={close} />} {['archive', 'marketplace', 'mcp', 'skillAdd'].includes(dlg?.t) && <AddDialog kind={dlg.t} close={close} />} {pending && <Review pending={pending} close={() => decide(false)} />}</div></X.Provider>;
  }
  window.VellumUI = window.VellumUI || {};
  window.VellumUI.PluginWorkspace = Workspace;
})();
