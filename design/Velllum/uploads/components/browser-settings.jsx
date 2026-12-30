(function () {
  const {useState, useEffect, useRef} = React;
  const CONFIRMED = new Set(['delete_profile','clear_data','save_download','remove_download']);
  const POLICY = [['allow','Always allow'],['ask','Ask for approval'],['block','Block']];
  const SITE_FIELDS = [['location','Location'],['camera','Camera'],['microphone','Microphone'],['notifications','Notifications'],['javascript','JavaScript'],['images','Images'],['popups','Pop-ups'],['third_party_cookies','Third-party cookies']];
  const IMPORT_FIELDS = ['search_engine','searxng_url','suggestions_enabled','agent_enabled','agent_browsing','agent_downloads','agent_history','agent_screenshots','show_full_url','web_link_destination','local_link_destination','keep_cookies','ask_download_location','expire_site_permissions'];
  IMPORT_FIELDS.push('agent_interactions','cursor_size');
  const PAGES = {history:'Browsing history',downloads:'Download history',profiles:'Profiles',sites:'Site access',permissions:'Site settings',pointer:'Pointer'};
  const DATA = [['history','Browsing history','Pages visited and recent activity'],['cookies','Cookies and site data','Signs you out of sites'],['cache','Cached images and files','Some pages may load more slowly next time'],['downloads','Download history','Downloaded files stay on your computer']];
  const DEVICE = ['location','camera','microphone','notifications'];
  const permissionOptions = key => DEVICE.includes(key) ? [['ask','Ask'],['allow','Allow'],['block','Block']] : [['allow','Allow'],['block','Block']];
  const hostOf = url => {try {return new URL(url).hostname.replace(/^www\./,'') || url;} catch (_) {return url;}};
  const dayOf = at => {
    if (!at) return 'Earlier';
    const date = new Date(at), today = new Date();
    const days = Math.round((new Date(today.getFullYear(),today.getMonth(),today.getDate()) - new Date(date.getFullYear(),date.getMonth(),date.getDate())) / 864e5);
    return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : date.toLocaleDateString(undefined,{weekday:'long',year:'numeric',month:'long',day:'numeric'});
  };
  // Visits carry a time; the browser's own list can hold older pages without one.
  const visits = view => {
    const seen = new Set(), items = [];
    const add = (url,title,at) => {if (url && !seen.has(url)) {seen.add(url);items.push({url,title,at});}};
    view.activity.filter(item => item.event==='page_visited').sort((a,b) => Date.parse(b.at) - Date.parse(a.at)).forEach(item => add(item.url,item.title,item.at));
    view.history.forEach(item => add(item.url,item.title,''));
    return items;
  };
  function Section({title, actions, children}) {
    return <section className="bs-section" aria-label={title}><div className="bs-section-head"><h3>{title}</h3>{actions && <div className="bs-actions">{actions}</div>}</div>{children}</section>;
  }
  function Choice({label, value, options, onChange, disabled}) {
    return <window.VellumUI.VSelect ariaLabel={label} value={String(value)} disabled={disabled} sharedLayout className="bs-choice" onValueChange={onChange} options={options.map(([id,name])=>({value:String(id),label:name}))}/>;
  }
  function Toggle({label, value, onChange, disabled}) {
    return <button type="button" className={'sw' + (value ? ' on' : '')} role="switch" aria-label={label} aria-checked={value} disabled={disabled} onClick={() => onChange(!value)}/>;
  }
  function Row({title, description, children}) {
    return <div className="bs-row"><div className="bs-copy"><strong>{title}</strong>{description && <p>{description}</p>}</div><div className="bs-control">{children}</div></div>;
  }
  function BrowserSettings({onAction, onConfirm, onCancel, onRefresh, onOpenPage}) {
    const api = window.VellumApi.browser;
    const [view,setView] = useState(null), [page,setPage] = useState(() => {
      // Another surface (the browser's menu) can open one of these pages directly.
      const requested = window.VellumUI.browserSettingsSection; window.VellumUI.browserSettingsSection = null;
      return PAGES[requested] ? requested : 'main';
    });
    const rootRef = useRef(null), dialogRef = useRef(null);
    const go = next => {setPage(next);setQuery('');setLimit(50);setPermissions(null);setSiteDraft(null);setRename(null);};
    useEffect(() => {const body=rootRef.current?.closest('.set-body');if(body)body.scrollTop=0;}, [page]);
    useEffect(() => {
      const open = event => {
        if (window.VellumUI.browserSettingsClear) {window.VellumUI.browserSettingsClear = false;setClear(['history']);}
        if (event.detail) {go(PAGES[event.detail] ? event.detail : 'main');window.VellumUI.browserSettingsSection = null;}
      };
      window.addEventListener('vellum:browser-settings-section', open);
      return () => window.removeEventListener('vellum:browser-settings-section', open);
    }, []);
    const [busy,setBusy] = useState(false), [error,setError] = useState(''), [note,setNote] = useState('');
    const [pending,setPending] = useState(null), [name,setName] = useState(''), [rename,setRename] = useState(null);
    const [folder,setFolder] = useState(null), [instance,setInstance] = useState(null), [query,setQuery] = useState(''), [limit,setLimit] = useState(50);
    const [clear,setClear] = useState(() => { const asked = window.VellumUI.browserSettingsClear; window.VellumUI.browserSettingsClear = false; return asked ? ['history'] : null; }), [site,setSite] = useState(''), [siteDraft,setSiteDraft] = useState(null);
    const [permissions,setPermissions] = useState(null), [importDraft,setImportDraft] = useState(null), [saveFolders,setSaveFolders] = useState({});
    const fileRef = useRef(null), alive = useRef(true), refreshRevision = useRef(0);
    const cursorFileRef=useRef(null);
    const uploadCursor=async event=>{
      const file=event.target.files?.[0];event.target.value='';
      if (!file) return;
      try {
        if(file.type!=='image/png' || file.size>65536) throw new Error('Choose a PNG up to 128 × 128 pixels and 64 KB.');
        const image=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
        await patch({cursor_image:image,cursor_style:'custom'});
      } catch(err){setError(err.message || 'This cursor image could not be loaded.');}
    };
    const shownProfile = useRef(null);
    useEffect(() => {
      const id = view?.preferences.active_profile_id;
      if (!id) return;
      if (shownProfile.current && shownProfile.current !== id) {setPermissions(null);setSiteDraft(null);setClear(null);setSaveFolders({});}
      shownProfile.current = id;
    }, [view?.preferences.active_profile_id]);
    const refresh = async () => {
      const revision = ++refreshRevision.current;
      const result = await api.settings();
      if (alive.current && refreshRevision.current===revision) setView(result);
      return result;
    };
    useEffect(() => {
      alive.current = true;
      refresh().catch(() => {if (alive.current) setError('Browser settings could not load. Try again.');});
      return () => {alive.current = false;};
    }, []);
    useEffect(() => {
      if (!view || busy || pending) return;
      const timer=setInterval(() => refresh().catch(() => {}),4000);
      return () => clearInterval(timer);
    }, [!!view,busy,!!pending]);
    const run = async command => {
      if (busy || pending) return;
      setBusy(true); setError(''); setNote('');
      const before = view;
      // Show the choice at once; a failed save puts the old value back.
      if (command.operation==='preferences') {refreshRevision.current += 1;setView({...view,preferences:{...view.preferences,...command.patch}});}
      try {
        const receipt = await onAction(CONFIRMED.has(command.operation) ? 'browser.settings.data' : 'browser.settings.manage',
          {...command, profile_id:command.profile_id || view.preferences.active_profile_id});
        if (receipt?.status === 'confirmation_required') {setClear(null);setPending(receipt);}
        else if (receipt?.status !== 'applied') throw new Error(receipt?.message || 'The change could not be saved.');
        else {await refresh(); await onRefresh?.(); setNote('Saved.');}
        return receipt;
      } catch (err) {if (command.operation==='preferences') setView(before);setError(err.message || 'The change could not be saved. Try again.');}
      finally {if (alive.current) setBusy(false);}
    };
    const confirm = async () => {
      setBusy(true); setError('');
      try {
        const receipt = await onConfirm(pending);
        if (receipt?.status !== 'applied') throw new Error(receipt?.message || 'The operation could not be completed.');
        setPending(null); setClear(null); await refresh(); await onRefresh?.(); setNote('Done.');
      } catch (err) {setPending(null); setError(err.message || 'The operation could not be completed.');}
      finally {setBusy(false);}
    };
    const cancel = async () => {await onCancel?.(pending);setPending(null);};
    const patch = values => run({operation:'preferences',patch:values});
    const disabled = busy || !!pending;
    if (!view) return <div className="browser-settings"><h2 className="set-h"><T>Browser</T></h2>{error ? <div role="alert"><p>{error}</p><button className="btn" onClick={() => refresh().catch(() => setError('Browser settings could not load. Try again.'))}><T>Try again</T></button></div> : <div className="bs-loading" aria-label={window.VellumI18n.t("Loading browser settings")}><div/><div/><div/></div>}</div>;
    const prefs = view.preferences, profile = prefs.profiles.find(item => item.id === prefs.active_profile_id);
    const rules = profile.site_rules || [];
    const saveRule = rule => run({operation:'site_rule',rule});
    const matches = text => text.toLowerCase().includes(query.trim().toLowerCase());
    const pagesVisited = page==='history' ? visits(view).filter(item => matches(item.title + ' ' + item.url)) : [];
    const downloads = page==='downloads' ? view.downloads.slice().reverse().filter(item => matches(item.name)) : [];
    const manage = name => <button type="button" className="btn" aria-label={'Manage ' + PAGES[name].toLowerCase()} onClick={() => go(name)}><T>Manage</T></button>;
    const closeDialog = () => pending ? cancel() : setClear(null);
    const importFile = async event => {
      try {
        const file = event.target.files?.[0];
        if (!file) return;
        if (file.size > 32000) throw new Error('Choose a Vellum browser preferences file smaller than 32 KB.');
        const data = JSON.parse(await file.text());
        if (data.format !== 'vellum-browser-preferences-v1' || !data.preferences || typeof data.preferences !== 'object') throw new Error('Choose an exported Vellum browser preferences file.');
        const selected = Object.fromEntries(IMPORT_FIELDS.filter(key => Object.hasOwn(data.preferences,key)).map(key => [key,data.preferences[key]]));
        if (!Object.keys(selected).length) throw new Error('This file has no browser preferences to import.');
        setImportDraft(selected); setError('');
      } catch (err) {setError(err.message || 'This preferences file could not be read.');}
      event.target.value = '';
    };
    const exportFile = () => {
      const preferences = Object.fromEntries(IMPORT_FIELDS.map(key => [key,prefs[key]]));
      const url = URL.createObjectURL(new Blob([JSON.stringify({format:'vellum-browser-preferences-v1',preferences},null,2)],{type:'application/json'}));
      const link = document.createElement('a'); link.href=url; link.download='vellum-browser-preferences.json';link.click();setTimeout(() => URL.revokeObjectURL(url),1000);
    };
    const dialog = (pending || clear) && <div className="bs-backdrop" onMouseDown={event => {if (event.target===event.currentTarget && !busy) closeDialog();}}>
      <div className="bs-dialog" ref={dialogRef} role={pending ? 'alertdialog' : 'dialog'} aria-modal="true" aria-label={pending ? 'Confirm browser change' : 'Clear browsing data'} onKeyDown={event => {
        if (event.key==='Escape' && !busy) {event.stopPropagation();closeDialog();}
        if (event.key==='Tab') {
          const stops=[...dialogRef.current.querySelectorAll('button:not(:disabled),input:not(:disabled)')], edge=event.shiftKey ? stops[0] : stops[stops.length-1];
          if (document.activeElement===edge) {event.preventDefault();(event.shiftKey ? stops[stops.length-1] : stops[0])?.focus();}
        }
      }}>
        {pending ? <React.Fragment><h3>{pending.message}</h3><div className="bs-actions"><button className="btn" autoFocus disabled={busy} onClick={cancel}><T>Cancel</T></button><button className="btn primary" disabled={busy} onClick={confirm}>{busy ? 'Working…' : 'Confirm'}</button></div></React.Fragment>
          : <React.Fragment><h3><T>Clear browsing data</T></h3><p className="bs-help"><T>From</T> {profile.name}. The browser closes first.</p>
            <div className="bs-group">{DATA.map(([id,label,detail],index) => <label className="bs-row bs-check" key={id}><input type="checkbox" autoFocus={index===0} checked={clear.includes(id)} onChange={event => setClear(event.target.checked ? [...clear,id] : clear.filter(value => value!==id))}/><span className="bs-copy"><strong>{label}</strong><p>{detail}</p></span></label>)}</div>
            <div className="bs-actions"><button className="btn" onClick={() => setClear(null)}><T>Cancel</T></button><button className="btn primary" disabled={disabled || !clear.length} onClick={() => run({operation:'clear_data',data_types:clear})}><T>Delete data</T></button></div></React.Fragment>}
      </div>
    </div>;
    const heading = page==='main'
      ? <React.Fragment><h2 className="set-h"><T>Browser</T></h2><p className="bs-intro"><T>Manage your browser preferences and site access.</T></p></React.Fragment>
      : <React.Fragment><nav className="bs-crumbs" aria-label={window.VellumI18n.t("Breadcrumb")}><button type="button" onClick={() => go('main')}><T>Browser</T></button><span aria-hidden="true">›</span><span aria-current="page">{PAGES[page]}</span></nav><h2 className="set-h">{PAGES[page]}</h2></React.Fragment>;
    return <div className="browser-settings" ref={rootRef} data-ui-reference="browser-settings" data-page={page}>
      {heading}
      {error && <p className="bs-error" role="alert">{error}</p>}<p className="bs-status" role="status">{note}</p>
      {page==='main' && <React.Fragment>
        <div className="bs-group">
          <Row title={window.VellumI18n.t("Browser control")} description="Let Vellum use the built-in browser when you ask. You can still browse with this off."><Toggle label={window.VellumI18n.t("Enable browser control")} value={prefs.agent_enabled} disabled={disabled} onChange={value => patch({agent_enabled:value})}/></Row>
        </div>
        <Section title={window.VellumI18n.t("General")} actions={<React.Fragment><button className="btn" disabled={disabled} onClick={() => fileRef.current.click()}><T>Import…</T></button><button className="btn" onClick={exportFile}><T>Export</T></button><input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={importFile}/></React.Fragment>}>
          {importDraft && <div className="bs-inline"><p><T>Import</T> {Object.keys(importDraft).length} <T>browser preferences? Sign-ins, history and profiles are not part of the file.</T></p><div className="bs-actions"><button className="btn" onClick={() => setImportDraft(null)}><T>Cancel</T></button><button className="btn" disabled={disabled} onClick={async () => {const result=await patch(importDraft);if(result?.status==='applied')setImportDraft(null);}}><T>Apply preferences</T></button></div></div>}
          <div className="bs-group">
            <Row title={window.VellumI18n.t("Default search engine")} description="Used in the address bar and on a new tab."><Choice label={window.VellumI18n.t("Default search engine")} value={prefs.search_engine} options={api.engines.map(engine => [engine.id,engine.name])} disabled={disabled} onChange={value => patch({search_engine:value})}/></Row>
            {prefs.search_engine==='searxng' && <Row title={window.VellumI18n.t("SearXNG instance")} description="Use an instance you run or trust.">
              <form className="bs-add" onSubmit={async event => {
                event.preventDefault();
                const result = await patch({searxng_url:instance ?? prefs.searxng_url ?? ''});
                if (result?.status==='applied') setInstance(null);
              }}><input aria-label={window.VellumI18n.t("Settings SearXNG instance")} type="url" placeholder="https://search.example.org" value={instance ?? prefs.searxng_url ?? ''} onChange={event => setInstance(event.target.value)}/><button className="btn" disabled={disabled}><T>Save</T></button></form>
            </Row>}
            <Row title={window.VellumI18n.t("Search suggestions")} description="Send what you type to the search engine to get suggestions."><Toggle label={window.VellumI18n.t("Search suggestions")} value={prefs.suggestions_enabled} disabled={disabled} onChange={value => patch({suggestions_enabled:value})}/></Row>
            <Row title={window.VellumI18n.t("Web links")} description="Where links in chats open."><Choice label={window.VellumI18n.t("Web link destination")} value={prefs.web_link_destination} options={[['vellum','Vellum'],['default','Default browser']]} disabled={disabled} onChange={value => patch({web_link_destination:value})}/></Row>
            <Row title={window.VellumI18n.t("Local links")} description="Where local development sites open."><Choice label={window.VellumI18n.t("Local link destination")} value={prefs.local_link_destination} options={[['vellum','Vellum'],['default','Default browser']]} disabled={disabled} onChange={value => patch({local_link_destination:value})}/></Row>
            <Row title={window.VellumI18n.t("Show full URL")} description="Include the path and query in the address bar."><Toggle label={window.VellumI18n.t("Show full URL")} value={prefs.show_full_url} disabled={disabled} onChange={value => patch({show_full_url:value})}/></Row>
            <Row title={window.VellumI18n.t("Keep cookies")} description="Until quit signs you out of every site when Vellum closes."><Choice label={window.VellumI18n.t("Keep cookies")} value={prefs.keep_cookies || 'always'} options={[['always','Always'],['until_quit','Until quit']]} disabled={disabled} onChange={value => patch({keep_cookies:value})}/></Row>
            <Row title={window.VellumI18n.t("Profiles")} description={'Using ' + profile.name + '. Each profile has its own sign-ins and history.'}>{manage('profiles')}</Row>
            <Row title={window.VellumI18n.t("Pointer")} description="The pointer shown while Vellum uses a page.">{manage('pointer')}</Row>
            <Row title={window.VellumI18n.t("Browsing history")} description="View pages visited in the built-in browser.">{manage('history')}</Row>
            <Row title={window.VellumI18n.t("Browsing data")} description="Clear history, cookies, cache and download history."><button className="btn" disabled={disabled} onClick={() => setClear(['history'])}><T>Clear browsing data</T></button></Row>
          </div>
        </Section>
        <Section title={window.VellumI18n.t("Downloads")}><div className="bs-group">
          <Row title={window.VellumI18n.t("Location")} description={view.download_directory}>{prefs.download_directory && <button className="btn" disabled={disabled} onClick={() => {setFolder(null);patch({download_directory:''});}}><T>Reset</T></button>}<button className="btn" disabled={disabled} onClick={() => setFolder(prefs.download_directory || '')}><T>Change</T></button></Row>
          {folder!==null && <form className="bs-row bs-add" onSubmit={async event => {event.preventDefault();const result=await patch({download_directory:folder});if(result?.status==='applied')setFolder(null);}}><input aria-label={window.VellumI18n.t("Download folder")} autoFocus placeholder={window.VellumI18n.t("Full folder path")} value={folder} onChange={event => setFolder(event.target.value)}/><button className="btn" disabled={disabled}><T>Save</T></button><button type="button" className="btn" onClick={() => setFolder(null)}><T>Cancel</T></button></form>}
          <Row title={window.VellumI18n.t("Ask where to save downloads")} description="Hold each download until you choose a folder and approve it."><Toggle label={window.VellumI18n.t("Ask where to save downloads")} value={prefs.ask_download_location} disabled={disabled} onChange={value => patch({ask_download_location:value})}/></Row>
          <Row title={window.VellumI18n.t("Download history")} description="View and manage files downloaded from the built-in browser.">{manage('downloads')}</Row>
        </div></Section>
        <Section title={window.VellumI18n.t("Permissions")}><div className="bs-group">
          <Row title={window.VellumI18n.t("Browsing")} description="Whether Vellum asks before opening a site."><Choice label={window.VellumI18n.t("Default agent browsing")} value={prefs.agent_browsing} options={POLICY} disabled={disabled} onChange={value => patch({agent_browsing:value})}/></Row>
          <Row title={window.VellumI18n.t("Clicking and typing")} description="Sensitive controls always keep their own checks."><Choice label={window.VellumI18n.t("Routine browser interactions")} value={prefs.agent_interactions || 'allow'} options={[['allow','Follow my request'],['ask','Ask for each action']]} disabled={disabled} onChange={value=>patch({agent_interactions:value})}/></Row>
          <Row title={window.VellumI18n.t("Downloading")} description="Whether Vellum asks before downloading a file."><Choice label={window.VellumI18n.t("Default agent downloads")} value={prefs.agent_downloads} options={POLICY} disabled={disabled} onChange={value => patch({agent_downloads:value})}/></Row>
          <Row title={window.VellumI18n.t("Reading history")} description="Let Vellum read account history, such as YouTube, when you ask."><Choice label={window.VellumI18n.t("Agent history access")} value={prefs.agent_history} options={[['allow','Allow'],['block','Block']]} disabled={disabled} onChange={value => patch({agent_history:value})}/></Row>
          <Row title={window.VellumI18n.t("Page screenshots")} description="Let Vellum look at pages. You always see the page yourself."><Toggle label={window.VellumI18n.t("Agent page screenshots")} value={prefs.agent_screenshots==='allow'} disabled={disabled} onChange={value => patch({agent_screenshots:value ? 'allow' : 'block'})}/></Row>
          <Row title={window.VellumI18n.t("Site access")} description={rules.length ? rules.length + (rules.length===1 ? ' site has its own rules.' : ' sites have their own rules.') : 'Allow or block particular sites.'}>{manage('sites')}</Row>
          <Row title={window.VellumI18n.t("Site settings")} description="Camera, microphone, location, pop-ups and more.">{manage('permissions')}</Row>
          <Row title={window.VellumI18n.t("Site tools")} description="Website-provided agent tools are not connected to Vellum yet."><span className="bs-unavailable"><T>Unavailable</T></span></Row>
        </div></Section>
      </React.Fragment>}
      {page==='history' && <section aria-label={window.VellumI18n.t("Browsing history")}>
        <div className="bs-add"><input type="search" aria-label={window.VellumI18n.t("Filter browsing history")} placeholder={window.VellumI18n.t("Search browsing history")} value={query} onChange={event => {setQuery(event.target.value);setLimit(50);}}/><button className="btn" disabled={disabled} onClick={() => setClear(['history'])}><T>Clear browsing data</T></button></div>
        {pagesVisited.slice(0,limit).reduce((days,item) => {const day=dayOf(item.at);if(days[days.length-1]?.day!==day)days.push({day,items:[]});days[days.length-1].items.push(item);return days;},[]).map(({day,items}) => <Section key={day} title={day}><div className="bs-group">{items.map(item => {
          const copy = <React.Fragment><span className="bs-site" aria-hidden="true">{hostOf(item.url).charAt(0).toUpperCase()}</span><span className="bs-copy"><strong>{item.title || hostOf(item.url)}</strong><span>{hostOf(item.url)}</span></span>{item.at && <time dateTime={item.at}>{window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(item.at) : new Date(item.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}</time>}</React.Fragment>;
          return onOpenPage ? <button type="button" className="bs-row bs-visit" title={item.url} key={item.url} onClick={() => onOpenPage(item.url)}>{copy}</button> : <div className="bs-row bs-visit" title={item.url} key={item.url}>{copy}</div>;
        })}</div></Section>)}
        {!pagesVisited.length && <p className="bs-empty">{query ? 'No matching pages. Try a different page or address.' : 'No browsing history yet. Pages you visit in ' + profile.name + ' will appear here.'}</p>}
        {pagesVisited.length>limit && <button className="btn bs-more" onClick={() => setLimit(limit+50)}><T>Show more</T></button>}
      </section>}
      {page==='downloads' && <section aria-label={window.VellumI18n.t("Download history")}>
        <div className="bs-add"><input type="search" aria-label={window.VellumI18n.t("Filter download history")} placeholder={window.VellumI18n.t("Search download history")} value={query} onChange={event => {setQuery(event.target.value);setLimit(50);}}/><button className="btn" disabled={disabled || !view.downloads.length} onClick={() => setClear(['downloads'])}><T>Clear all</T></button></div>
        {downloads.length>0 && <div className="bs-group">{downloads.slice(0,limit).map(item => <div className="bs-row" key={item.id}><div className="bs-copy"><strong>{item.name}</strong><p>{item.state.replaceAll('_',' ')}{item.size>0 ? ' · ' + (item.size>=1048576 ? (item.size/1048576).toFixed(1) + ' MB' : (item.size/1024).toFixed(1) + ' KB') : ''}</p></div><div className="bs-actions">{item.state==='saved' && <button className="btn" disabled={disabled} onClick={async () => {try {await api.control({operation:'show_download',download_id:item.id});}catch(err){setError(err.message);}}}><T>Show in folder</T></button>}{item.state==='awaiting_approval' && <React.Fragment><input aria-label={'Save folder for ' + item.name} placeholder={view.download_directory} value={saveFolders[item.id] || ''} onChange={event => setSaveFolders({...saveFolders,[item.id]:event.target.value})}/><button className="btn" disabled={disabled} onClick={() => run({operation:'save_download',download_id:item.id,directory:saveFolders[item.id] || ''})}><T>Save…</T></button></React.Fragment>}<button className="btn" disabled={disabled} onClick={() => run({operation:'remove_download',download_id:item.id})}>{item.state==='awaiting_approval' ? 'Cancel' : 'Remove'}</button></div></div>)}</div>}
        {!downloads.length && <p className="bs-empty">{query ? 'No matching downloads.' : 'No downloads yet. Files downloaded in ' + profile.name + ' will appear here.'}</p>}
        {downloads.length>limit && <button className="btn bs-more" onClick={() => setLimit(limit+50)}><T>Show more</T></button>}
      </section>}
      {page==='profiles' && <section aria-label={window.VellumI18n.t("Browser profiles")}><p className="bs-help"><T>Each profile keeps its own sign-ins, cookies and history. One profile runs at a time.</T></p>
        <div className="bs-group">{prefs.profiles.map(item => {
          const selected = item.id===prefs.active_profile_id;
          return <div className="bs-row" key={item.id}><div className="bs-copy">{rename?.id===item.id ? <form className="bs-actions" onSubmit={async event => {event.preventDefault();const result=await run({operation:'rename_profile',profile_id:item.id,name:rename.name});if(result?.status==='applied')setRename(null);}}><input aria-label={window.VellumI18n.t("Profile name")} autoFocus maxLength="40" value={rename.name} onChange={event => setRename({...rename,name:event.target.value})}/><button className="btn" disabled={disabled || !rename.name.trim()}><T>Save</T></button><button type="button" className="btn" onClick={() => setRename(null)}><T>Cancel</T></button></form> : <React.Fragment><strong>{item.name}</strong><p>{selected ? (view.running ? 'In use' : 'Selected') : 'Not in use'}</p></React.Fragment>}</div>
            <div className="bs-actions"><button className="btn" disabled={disabled} onClick={() => run({operation:selected && view.running ? 'close_profile' : 'open_profile',profile_id:item.id})}>{selected && view.running ? 'Close' : 'Open'}</button>{!selected && <button className="btn" disabled={disabled} onClick={() => run({operation:'select_profile',profile_id:item.id})}><T>Select</T></button>}<button className="btn" disabled={disabled} onClick={() => setRename({id:item.id,name:item.name})}><T>Rename</T></button>{item.id!=='default' && <button className="btn bs-danger" disabled={disabled} onClick={() => run({operation:'delete_profile',profile_id:item.id})}><T>Delete</T></button>}</div></div>;
        })}</div>
        <form className="bs-add" onSubmit={async event => {event.preventDefault();const result=await run({operation:'create_profile',name});if(result?.status==='applied')setName('');}}><input aria-label={window.VellumI18n.t("New profile name")} placeholder={window.VellumI18n.t("New profile, e.g. Work")} maxLength="40" value={name} onChange={event => setName(event.target.value)}/><button className="btn" disabled={disabled || !name.trim() || prefs.profiles.length>=12}><T>Create profile</T></button></form>
      </section>}
      {page==='pointer' && <section aria-label={window.VellumI18n.t("Browser pointer")}><p className="bs-help"><T>Shown while Vellum works on a page and when you move over one. Your Windows pointer stays the same.</T></p>
        <div className="bs-cursor-options">{[['classic','Classic'],['light','Light'],['ember','Ember'],['mint','Mint'],['pixel','Pixel'],...(prefs.cursor_image?[['custom','Uploaded']]:[])].map(([style,label])=><button type="button" key={style} aria-label={label+' cursor'} aria-pressed={(prefs.cursor_style || 'classic')===style} disabled={disabled} onClick={()=>patch({cursor_style:style})}><window.VellumUI.BrowserCursorGraphic preferences={{...prefs,cursor_style:style}} size={32}/><span>{label}</span></button>)}</div>
        <div className="bs-group"><Row title={window.VellumI18n.t("Size")}><Choice label={window.VellumI18n.t("Cursor size")} value={prefs.cursor_size || 28} options={[[20,'Small'],[28,'Medium'],[40,'Large'],[48,'Extra large']]} disabled={disabled} onChange={value=>patch({cursor_size:Number(value)})}/></Row>
          <Row title={window.VellumI18n.t("Your own pointer")} description="A transparent PNG up to 128 × 128 pixels and 64 KB, saved on this computer."><input ref={cursorFileRef} hidden type="file" accept="image/png" aria-label={window.VellumI18n.t("Upload cursor image")} onChange={uploadCursor}/>{prefs.cursor_image && <button className="btn" disabled={disabled} onClick={()=>patch({cursor_image:'',cursor_style:'classic',cursor_hotspot_x:0,cursor_hotspot_y:0})}><T>Remove</T></button>}<button className="btn" disabled={disabled} onClick={()=>cursorFileRef.current.click()}><T>Upload PNG</T></button></Row>
          {prefs.cursor_style==='custom' && <Row title={window.VellumI18n.t("Click point")} description="The pixel that lines up with the click."><label><T>X</T> <input className="bs-hotspot" type="number" min="0" max={(prefs.cursor_size || 28)-1} aria-label={window.VellumI18n.t("Cursor click point X")} value={prefs.cursor_hotspot_x || 0} disabled={disabled} onChange={event=>patch({cursor_hotspot_x:Number(event.target.value)})}/></label><label><T>Y</T> <input className="bs-hotspot" type="number" min="0" max={(prefs.cursor_size || 28)-1} aria-label={window.VellumI18n.t("Cursor click point Y")} value={prefs.cursor_hotspot_y || 0} disabled={disabled} onChange={event=>patch({cursor_hotspot_y:Number(event.target.value)})}/></label></Row>}
        </div>
      </section>}
      {page==='sites' && <section aria-label={window.VellumI18n.t("Site access")}><p className="bs-help"><T>Give a site its own rules. A rule covers that exact address. Sites without a rule follow the defaults under Permissions.</T></p>
        <form className="bs-add" onSubmit={async event => {event.preventDefault();const origin=site.trim();const result=await saveRule({origin:/^[a-z]+:\/\//i.test(origin) ? origin : 'https://' + origin,browsing:prefs.agent_browsing,downloads:prefs.agent_downloads});if(result?.status==='applied')setSite('');}}><input aria-label={window.VellumI18n.t("Site origin")} placeholder={window.VellumI18n.t("example.com")} value={site} onChange={event => setSite(event.target.value)}/><button className="btn" disabled={disabled || !site.trim()}><T>Add site</T></button></form>
        {rules.length>0 ? <div className="bs-group">{rules.map(rule => <div className="bs-rule" key={rule.origin}><strong title={rule.origin}>{rule.origin}</strong><label className="bs-rule-control"><span><T>Browsing</T></span><Choice label={'Browsing for ' + rule.origin} value={rule.browsing} options={POLICY} disabled={disabled} onChange={value => saveRule({...rule,browsing:value})}/></label><label className="bs-rule-control"><span><T>Downloads</T></span><Choice label={'Downloads for ' + rule.origin} value={rule.downloads} options={POLICY} disabled={disabled} onChange={value => saveRule({...rule,downloads:value})}/></label><div className="bs-actions"><button className="btn" disabled={disabled} onClick={() => setSiteDraft({...rule,permissions:rule.permissions || profile.site_defaults})}><T>Site settings</T></button><button className="btn" disabled={disabled} onClick={() => run({operation:'remove_site_rule',origin:rule.origin})}><T>Remove</T></button></div></div>)}</div> : <p className="bs-empty"><T>No sites have their own rules.</T></p>}
        {siteDraft && <Section title={siteDraft.origin}><div className="bs-group">{SITE_FIELDS.filter(([key]) => key!=='third_party_cookies').map(([key,label]) => <Row key={key} title={label}><Choice label={label + ' for ' + siteDraft.origin} value={siteDraft.permissions[key]} options={permissionOptions(key)} onChange={value => setSiteDraft({...siteDraft,permissions:{...siteDraft.permissions,[key]:value}})}/></Row>)}</div><div className="bs-actions bs-save"><button className="btn" onClick={() => setSiteDraft(null)}><T>Cancel</T></button><button className="btn primary" disabled={disabled} onClick={async () => {const result=await saveRule(siteDraft);if(result?.status==='applied')setSiteDraft(null);}}><T>Save</T></button></div></Section>}
      </section>}
      {page==='permissions' && <section aria-label={window.VellumI18n.t("Site settings")}><p className="bs-help"><T>What websites may use. Saving closes the browser; the changes apply when you open it again. Windows privacy settings also apply.</T></p>
        <div className="bs-group">{SITE_FIELDS.map(([key,label]) => <Row key={key} title={label}><Choice label={label + ' permission'} value={(permissions || profile.site_defaults)[key]} options={permissionOptions(key)} disabled={disabled} onChange={value => setPermissions({...profile.site_defaults,...permissions,[key]:value})}/></Row>)}
          <Row title={window.VellumI18n.t("Remove unused permissions")} description="Reset camera, microphone, location and notification exceptions for sites you have not visited in 90 days."><Toggle label={window.VellumI18n.t("Remove unused device permissions")} value={prefs.expire_site_permissions} disabled={disabled} onChange={value => patch({expire_site_permissions:value})}/></Row></div>
        {permissions && <div className="bs-actions bs-save"><button className="btn" onClick={() => setPermissions(null)}><T>Discard</T></button><button className="btn primary" disabled={disabled} onClick={async () => {const result=await run({operation:'site_defaults',defaults:permissions});if(result?.status==='applied')setPermissions(null);}}><T>Save site settings</T></button></div>}
      </section>}
      {dialog}
    </div>;
  }
  window.VellumUI = window.VellumUI || {};
  window.VellumUI.BrowserSettings = BrowserSettings;
})();
