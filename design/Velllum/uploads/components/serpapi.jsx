(function () {
  const {useEffect,useRef,useState}=React;
  function SerpApiConnection({enabled=true,onChanged,render}) {
    const api=window.VellumApi;
    const [status,setStatus]=useState(null),[key,setKey]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const [pending,setPending]=useState(null),[tools,setTools]=useState(null),[query,setQuery]=useState('');
    const mounted=useRef(false),pendingRef=useRef(null);
    const refresh=async()=>{const value=await api.plugins.serpapiStatus();if(mounted.current)setStatus(value);};
    useEffect(()=>{mounted.current=true;refresh().catch(err=>{if(mounted.current)setError(err.message);});return()=>{mounted.current=false;const value=pendingRef.current;if(value)api.appActions.cancel(value.receipt.confirmation.token,{source:'ui'}).catch(()=>{});};},[enabled]);
    const dispatch=async(action_id,args={})=>{
      const request={request_id:'serpapi_'+crypto.randomUUID(),action_id,arguments:args};
      const receipt=await api.appActions.dispatch(request,{source:'ui'});
      if(!mounted.current){if(receipt.confirmation)await api.appActions.cancel(receipt.confirmation.token,{source:'ui'}).catch(()=>{});return;}
      if(receipt.status==='confirmation_required'){const value={request,receipt};pendingRef.current=value;setPending(value);return;}
      if(receipt.status!=='applied')throw new Error(receipt.message||'SerpAPI did not complete this action.');
      return receipt.result;
    };
    const run=async(action,args={})=>{setBusy(true);setError('');try{await dispatch(action,args);await refresh();onChanged?.();}catch(err){if(mounted.current)setError(err.message);}finally{if(mounted.current)setBusy(false);}};
    const connect=async event=>{
      event.preventDefault();setBusy(true);setError('');let reference;
      try {
        const staged=await api.plugins.serpapiStage(key);reference=staged.credential_id;setKey('');
        await dispatch('serpapi.connection.connect',{credential_id:reference});await refresh();onChanged?.();
      } catch(err) {if(mounted.current)setError(err.message);} finally {
        if(reference)await api.plugins.serpapiDiscard(reference).catch(()=>{});
        if(mounted.current)setBusy(false);
      }
    };
    const decide=async confirm=>{if(!pending)return;setBusy(true);setError('');const value=pending;try{const receipt=confirm?await api.appActions.confirm(value.receipt.confirmation.token,value.request,{source:'ui'}):await api.appActions.cancel(value.receipt.confirmation.token,{source:'ui'});if(confirm&&receipt.status!=='applied')throw new Error(receipt.message||'SerpAPI did not disconnect.');await refresh();onChanged?.();}catch(err){if(mounted.current)setError(err.message);}finally{pendingRef.current=null;if(mounted.current){setPending(null);setBusy(false);}}};
    const browse=async()=>{setBusy(true);setError('');try{const value=await api.plugins.serpapiMcpTools(true);if(mounted.current)setTools(value.tools);await refresh();}catch(err){if(mounted.current)setError(err.message);}finally{if(mounted.current)setBusy(false);}};
    const connected=enabled&&status?.connected;
    const filtered=tools?.filter(tool=>(tool.name+' '+tool.description).toLowerCase().includes(query.toLowerCase()));
    if(render)return render({status,busy,error,pending,tools,browse,run,connect,decide,key,setKey});
    return <><window.VellumUI.WebSearchSettings/><section className="product-hunt-workspace" aria-label={window.VellumI18n.t("SerpAPI connection")} aria-busy={busy}>
      <div className="product-hunt-summary"><div><h2>{connected?'Connected to SerpAPI':'Connect SerpAPI'}</h2><p>{status?.message||'Checking SerpAPI connection…'}</p></div><img src="/design-uploads/assets/plugins/serpapi.png" alt={window.VellumI18n.t("SerpAPI")} width="32" height="32"/></div>
      <p className="product-hunt-privacy"><T>Search Google, YouTube, news, shopping and other supported engines. Vellum’s existing web search and the official MCP tools share this saved key. SerpAPI currently uses API-key authentication.</T></p>
      {connected&&<p className="linear-identity">{status.account_name} <T>· API key ·</T> {status.mcp_tool_count} <T>published tools</T></p>}
      <form onSubmit={connect}><label><T>SerpAPI key</T><input type="password" autoComplete="off" spellCheck={false} value={key} onChange={event=>setKey(event.target.value)} disabled={!enabled||busy||!!pending} placeholder={window.VellumI18n.t("Enter your key from the SerpAPI dashboard")}/></label><button type="submit" className="btn primary" disabled={!enabled||!status||busy||!!pending||!key.trim()}>{busy?'Connecting…':status?.configured?'Replace key':'Connect SerpAPI'}</button></form>
      <div className="product-hunt-actions">
        {status?.configured_key_available&&status.auth_type!=='configured_api_key'&&<button className="btn" disabled={!enabled||busy||!!pending} onClick={()=>run('serpapi.connection.use_configured')}><T>Use configured API key</T></button>}
        {status?.configured&&<><button className="btn" disabled={!enabled||busy||!!pending} onClick={()=>run('serpapi.connection.verify')}><T>Verify connection</T></button><button className="btn" disabled={!enabled||busy||!!pending} onClick={()=>run('serpapi.connection.disconnect')}><T>Disconnect</T></button></>}
      </div>
      {!enabled&&<p><T>Enable SerpAPI in the plugin controls to use this connection.</T></p>}
      {pending&&<div className="plugin-setup-review" role="group" aria-label={window.VellumI18n.t("Review SerpAPI disconnection")}><h3><T>Disconnect SerpAPI?</T></h3><p><T>Remove its saved key from this device. Vellum will stop using this connection for web search and MCP tools.</T></p><button className="btn" disabled={busy} onClick={()=>decide(false)}><T>Cancel</T></button><button className="btn primary" disabled={busy} onClick={()=>decide(true)}><T>Confirm disconnect</T></button></div>}
      {error&&<p className="plugins-error" role="alert">{error}</p>}
      <p className="product-hunt-privacy"><T>The key stays in this device’s system credential store. Only an expiring reference enters Vellum’s connection action. Other users connect their own SerpAPI key.</T></p>
      <div className="product-hunt-links"><a href="https://github.com/serpapi/serpapi-mcp" target="_blank" rel="noopener noreferrer"><T>Official source and tool coverage ↗</T></a><a href="https://serpapi.com/dashboard" target="_blank" rel="noopener noreferrer"><T>Open SerpAPI dashboard ↗</T></a></div>
      <details className="linear-coverage"><summary><T>Tools provided by SerpAPI</T></summary><p><T>All engines and provider parameters remain available through the search tool. The current host displays tool results; SerpAPI’s embedded table/dashboard app UI is not rendered here.</T></p><button className="btn" disabled={!enabled||!status?.configured||busy||!!pending} onClick={browse}>{tools?'Refresh tools':'Browse tools'}</button>
        {tools&&<><label><T>Find a tool</T><input value={query} onChange={event=>setQuery(event.target.value)} placeholder={window.VellumI18n.t("Search operations…")}/></label>{filtered.length===0?<p><T>No tools match this search.</T></p>:<ul className="linear-operations">{filtered.map(tool=><li key={tool.name}><details><summary><img src="/design-uploads/assets/plugins/serpapi.png" alt="" width="16" height="16"/>{' '}{tool.name} · {tool.read_only?'Read':'Review required'}</summary><p>{tool.description}</p><pre>{JSON.stringify(tool.input_schema,null,2)}</pre></details></li>)}</ul>}</>}
      </details>
    </section></>;
  }
  window.VellumUI=window.VellumUI||{};window.VellumUI.SerpApiConnection=SerpApiConnection;
})();
