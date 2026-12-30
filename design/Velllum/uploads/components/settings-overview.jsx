/* Settings presentation. Persistent changes use the existing App Action callbacks. */
(() => {
  const {useEffect,useRef,useState}=React;
  const VSelect=props=><window.VellumUI.VSelect {...props}/>;
  const Arrow=()=> <window.VellumUI.AppIcon name="ChevronRight" size={16}/>;
  const Search=()=> <window.VellumUI.AppIcon name="Search" size={17}/>;
  function ProviderLogo({provider}) {
    if(!provider?.icon)return null;
    return <span className="cfg-provider-logo" aria-hidden="true">{['ollama','openrouter','openai','opencode','kimi','xai'].includes(provider.id)?<span style={{maskImage:`url(${provider.icon})`,WebkitMaskImage:`url(${provider.icon})`}}/>:<img src={provider.icon} alt=""/>}</span>;
  }
  function Configuration({providers=[],models=[],model,onModel,onModelProvider,keys={},keyStatus={},savingKey,onKeyChange,onSaveKey,initialProvider,ModelIcon,modelIcon}) {
    const source=models[0]?.route_provider || 'ollama';
    const [selected,setSelected]=useState(initialProvider || null);
    const [query,setQuery]=useState('');
    const [filter,setFilter]=useState('all');
    const detailRef=useRef(null);
    const chooseProvider=id=>{
      setSelected(id);
      if(window.matchMedia('(max-width:850px)').matches) requestAnimationFrame(()=>detailRef.current?.scrollIntoView({block:'start'}));
    };
    useEffect(()=>{if(initialProvider)setSelected(initialProvider);},[initialProvider]);
    useEffect(()=>{
      const request=event=>{if(event.detail?.provider)setSelected(event.detail.provider);};
      window.addEventListener('vellum:provider-key-requested',request);
      return()=>window.removeEventListener('vellum:provider-key-requested',request);
    },[]);
    const ready=provider=>provider.id==='ollama' || !!keyStatus[provider.id];
    const current=providers.find(provider=>provider.id===source);
    const entry=providers.find(provider=>provider.id===selected) || current;
    const matches=providers.filter(provider=>(filter!=='connected' || ready(provider)) && `${provider.name} ${provider.description}`.toLowerCase().includes(query.toLowerCase()));
    const connected=providers.filter(ready).length;
    return <div className="settings-overview">
      <header className="settings-view-head"><div><h1><T>Configuration</T></h1><p><T>Choose a provider and default model</T></p></div><span className="cfg-local-note"><span/><T>Keys stay on this device</T></span></header>
      <section className="cfg-current" aria-label={window.VellumI18n.t("Current model")}>
        <div className="cfg-current-identity"><ProviderLogo provider={current}/><div><span className="settings-small-label"><T>Current provider</T></span><strong>{current?.name || 'Loading providers…'}</strong></div><span className="cfg-state in-use"><T>In use</T></span></div>
        <div className="cfg-current-model"><span><T>Default model</T></span><VSelect className="agent-select-control" ariaLabel={window.VellumI18n.t("Default model")} value={model} onValueChange={onModel} placeholder={window.VellumI18n.t("Choose a model")} disabled={!models.length} options={models.map(item=>({value:item.id,label:item.label,icon:modelIcon?.(item)}))}/></div>
      </section>
      {window.VellumUI.ContextWindowSettings && <window.VellumUI.ContextWindowSettings/>}
      {window.VellumUI.EnginesSettings && <window.VellumUI.EnginesSettings.Section/>}
      <div className="cfg-provider-heading"><div><h2><T>Model providers</T></h2><p><T>Add a key to connect another account.</T></p></div><span>{connected} <T>configured</T></span></div>
      <div className="cfg-provider-layout">
        <section className="cfg-provider-browser" aria-label={window.VellumI18n.t("Provider library")} id="provider-library">
          <div className="cfg-provider-tools"><label className="cfg-provider-search"><Search/><input type="search" aria-label={window.VellumI18n.t("Search providers")} placeholder={window.VellumI18n.t("Search providers")} value={query} onChange={event=>setQuery(event.target.value)}/></label><div className="cfg-provider-filter" aria-label={window.VellumI18n.t("Filter providers")}>{[['all','All'],['connected','Configured']].map(([id,label])=><button type="button" key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}>{label}</button>)}</div></div>
          <div className="cfg-provider-grid">{matches.map(provider=><button type="button" key={provider.id} className={'cfg-provider-card'+(entry?.id===provider.id?' selected':'')} aria-pressed={entry?.id===provider.id} aria-controls="provider-connection-detail" onClick={()=>chooseProvider(provider.id)}><ProviderLogo provider={provider}/><span className="cfg-card-name">{provider.name}</span><span className="cfg-card-description">{provider.description}</span><span className={'cfg-card-status'+(provider.id===source?' active':'')}>{provider.id===source?'In use':provider.id==='ollama'?'On this device':keyStatus[provider.id]?'Key saved':'Add API key'}</span></button>)}</div>
          {!matches.length && <div className="cfg-provider-empty"><T>No providers match “</T>{query}”.<button type="button" onClick={()=>{setQuery('');setFilter('all');}}><T>Clear filters</T></button></div>}
        </section>
        <section ref={detailRef} id="provider-connection-detail" className="cfg-connection-detail" aria-label={entry?entry.name+' connection':'Provider connection'}>
          {entry ? <><a className="cfg-back-to-library" href="#provider-library"><T>Back to providers</T></a><div className="cfg-detail-title"><ProviderLogo provider={entry}/><div><h2>{entry.name}</h2><span>{entry.requires_key?'API connection':'Local runtime'}</span></div></div><p className="cfg-detail-description">{entry.description}</p>
            {entry.id==='ollama' ? <div className="cfg-detail-message"><strong><T>Your local model</T></strong><div className="cfg-local-model">{ModelIcon && <ModelIcon model={{id:'ollama/gemma4:12b'}}/>}<span><T>Gemma 4 12B</T></span></div><p><T>Runs on your device through Ollama.</T></p></div> : <><div className="cfg-detail-status"><span className={'cfg-state'+(keyStatus[entry.id]?' saved':'')}>{keyStatus[entry.id]?'Key saved':'Not configured'}</span><a href={entry.key_url} target="_blank" rel="noopener noreferrer"><T>Get an API key ↗</T></a></div><label className="cfg-key-label" htmlFor={'provider-key-'+entry.id}>{keyStatus[entry.id]?'Replace API key':'API key'}</label><input id={'provider-key-'+entry.id} type="password" className="cfg-provider-key" autoComplete="off" spellCheck="false" placeholder={keyStatus[entry.id]?'Paste a new key to replace it':'Paste your '+entry.name+' API key'} value={keys[entry.id] || ''} disabled={savingKey===entry.id} onChange={event=>onKeyChange(entry.id,event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();onSaveKey(entry.id);}}}/><button type="button" className="cfg-primary-action" disabled={!!savingKey || !(keys[entry.id] || '').trim()} onClick={()=>onSaveKey(entry.id)}>{savingKey===entry.id?'Waiting for confirmation…':'Review & save key'}</button><p className="cfg-key-help"><T>Vellum asks you to confirm before saving. Your saved key is never shown here.</T></p></>}
            {entry.id===source ? <div className="cfg-detail-footer"><T>This provider is active in your model picker.</T></div> : entry.model_selection_supported ? <button type="button" className="cfg-use-provider" disabled={!ready(entry)} onClick={()=>onModelProvider(entry.id)}><T>Use</T> {entry.name}<Arrow/></button> : <div className="cfg-detail-footer"><T>You can save this API key here. Direct model selection for this connection is not available in this build.</T>{ready(providers.find(provider=>provider.id==='openrouter') || {id:'openrouter'}) && ['anthropic','kimi','xai','meta','google'].includes(entry.id) && <button type="button" className="cfg-use-provider" onClick={()=>onModelProvider('openrouter')}><T>Browse models on OpenRouter</T><Arrow/></button>}</div>}
          </> : <div className="cfg-provider-empty"><T>Loading provider connections…</T></div>}
        </section>
      </div>
      <p className="cfg-connection-footnote"><T>A saved key is a connection setting. Available models and account access are managed separately.</T></p>
    </div>;
  }
  function General({theme,onTheme,dockPosition,onDockPosition,dockLocked,onDockLocked,previewRail,followUpMode='steer',onDeviceSettings,onNavigate,model,ModelIcon}) {
    return <div className="settings-overview settings-general-view">
      <header className="settings-view-head"><div><h1><T>General</T></h1><p><T>Appearance, workspace, and privacy</T></p></div></header>
      <section className="settings-preference-section"><div className="settings-section-heading"><h2><T>Appearance</T></h2><p><T>Choose how Vellum looks</T></p></div><div className="settings-preference-list">
        <div className="settings-preference-row"><div><strong><T>Appearance mode</T></strong><p><T>Choose a light or dark interface.</T></p></div><div className="settings-theme-options">{[['light','Light'],['dark','Dark']].map(([value,label])=><button type="button" key={value} aria-pressed={theme===value} onClick={()=>{if(theme!==value)onTheme(value);}}><span className={'settings-theme-swatch '+value}/>{label}</button>)}</div></div>
        <button type="button" className="settings-preference-row settings-preference-link" onClick={()=>onNavigate('Appearance')}><span><strong><T>App themes & backgrounds</T></strong><span className="settings-row-description"><T>Choose an app theme or a background</T></span></span><Arrow/></button>
      </div></section>
      <section className="settings-preference-section"><div className="settings-section-heading"><h2><T>Workspace</T></h2><p><T>Models and navigation</T></p></div><div className="settings-preference-list">
        <button type="button" className="settings-preference-row settings-preference-link" onClick={()=>onNavigate('Providers')}><span><strong><T>Models & connections</T></strong><span className="settings-row-description"><T>Manage providers and your default model.</T></span></span><span className="settings-current-model">{ModelIcon && <ModelIcon model={model || {}}/>}<span>{model?.label || 'Choose a model'}</span><Arrow/></span></button>
        <div className="settings-preference-row"><div><strong><T>Dock position</T></strong><p><T>Choose where the dock appears</T></p></div><VSelect className="dock-pos-select" ariaLabel={window.VellumI18n.t("Dock position")} value={dockPosition} onValueChange={onDockPosition} options={[{value:'auto',label:'Automatic'},{value:'top',label:'Top'},{value:'bottom',label:'Bottom'},{value:'left',label:'Left'},{value:'right',label:'Right'}]}/></div>
        <div className="settings-preference-row"><div><strong><T>Keep dock visible</T></strong><p><T>Keep quick actions in view while you work.</T></p></div><button type="button" role="switch" aria-label={window.VellumI18n.t("Keep dock visible")} aria-checked={dockLocked} className={'settings-preference-switch'+(dockLocked?' on':'')} onClick={()=>onDockLocked(!dockLocked)}><span/></button></div>
        <div className="settings-preference-row">
          <div><strong><T>Preview rail position</T></strong><p><T>Choose which side of the chat shows prompt markers.</T></p></div>
          <VSelect className="dock-pos-select" ariaLabel={window.VellumI18n.t("Preview rail position")} value={previewRail.position}
            onValueChange={position => onDeviceSettings({preview_rail_position:position})}
            options={[{value:'left',label:'Left'},{value:'right',label:'Right'}]}/>
        </div>
        <div className="settings-preference-row">
          <div><strong><T>Preview rail visibility</T></strong><p><T>Choose when prompt markers appear in conversations.</T></p></div>
          <VSelect className="dock-pos-select" ariaLabel={window.VellumI18n.t("Preview rail visibility")} value={previewRail.visibility}
            onValueChange={visibility => onDeviceSettings({preview_rail_visibility:visibility})}
            options={[{value:'visible',label:'Always visible'},{value:'hover',label:'On hover'},{value:'hidden',label:'Hidden'}]}/>
        </div>
      </div></section>
      <section className="settings-preference-section"><div className="settings-section-heading"><h2><T>Composer</T></h2><p><T>Messages you send while Vellum is replying</T></p></div><div className="settings-preference-list">
        <div className="settings-preference-row"><div><strong><T>Follow-up behavior</T></strong><p><T>Queue follow-ups while Vellum runs or steer the current run. Press Ctrl+Enter to do the opposite for one message.</T></p></div>
          <div className="settings-segmented" role="radiogroup" aria-label={window.VellumI18n.t("Follow-up behavior")}>{[['queue','Queue'],['steer','Steer']].map(([value,label])=><button type="button" role="radio" key={value} aria-checked={followUpMode===value} className={followUpMode===value?'on':''} onClick={()=>{if(followUpMode!==value)onDeviceSettings({follow_up_mode:value});}}>{label}</button>)}</div>
        </div>
      </div></section>
      <section className="settings-preference-section"><div className="settings-section-heading"><h2><T>Personalization & privacy</T></h2><p><T>Memory, responses, and your account</T></p></div><div className="settings-preference-list"><button type="button" className="settings-preference-row settings-preference-link" onClick={()=>onNavigate('Personalization')}><span><strong><T>Personalization</T></strong><span className="settings-row-description"><T>Response preferences, memory, and sharing controls.</T></span></span><Arrow/></button><button type="button" className="settings-preference-row settings-preference-link" onClick={()=>onNavigate('Account')}><span><strong><T>Your account</T></strong><span className="settings-row-description"><T>Manage the accounts you use with Vellum.</T></span></span><Arrow/></button></div></section>
    </div>;
  }
  window.VellumUI=window.VellumUI || {};
  window.VellumUI.SettingsOverview={Configuration,General};
})();
