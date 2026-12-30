/* Settings pages laid out after T3 Code's (its section and row order and much of its wording were read from the
   shipped T3 Code app). Each page is headed sections over a card of rows: a title, a short note, and one control.
   General choices persist through settings.device.update. Other pages still keep unfinished choices in
   localStorage 'vellum-settings-prefs' until those sections are wired.
   Exposes window.VellumUI.T3Set = {Switch, Select, Segmented, Section, Row, Input, Stepper, Button, usePrefs, Crumb}
   and window.VellumUI.T3Pages = {Keybindings, SnapShots, General, Appearance, Chat, Diffs, Projects, SourceControl, Worktrees,
   Maintenance, Labs, About, Archived}. */
(function(){
  const {useEffect,useRef,useState,useSyncExternalStore}=React;

  // ---- choices kept on this device ----
  const KEY='vellum-settings-prefs';
  const DEFAULTS={
    projectGrouping:'repository',projectOrder:'recent',workingSection:true,navEntries:['search','library','music','memory','scheduled','plugins'],
    threadNotifications:'system',inAppNotifications:true,language:'system',timeFormat:'system',
    confirmUnpin:false,confirmArchive:true,confirmDelete:true,confirmTerminalClose:true,quitShortcut:'hold',
    colorScheme:'',contrast:100,glassOpacity:70,chatWidth:'default',sidebarRows:'comfortable',threadDetails:'branch',effortDisplay:'label',renderMath:true,
    panelAnimations:'full',interfaceFont:'geist',interfaceSize:'14',codeFont:'geist-mono',codeSize:'13',fontSmoothing:true,wordWrap:false,composerContext:'show',
    toolCalls:'all',richComposer:true,sendShortcut:'enter',slashSkills:true,sideChats:'panel',screenReader:'status',screenReaderTitle:false,
    diffColors:'red-green',diffLayout:'stacked',diffWhitespace:false,diffFiles:'expanded',diffProactive:true,openPullsInApp:true,
    autoPull:false,removeCredits:false,separateWriter:false,writerModel:'',prTemplates:true,writerInstructions:'',
    reviewGuides:false,reviewInstructions:'',
    worktreeLocation:'',branchNaming:'model',branchPrefix:'vellum/',branchInstructions:'',startFromRemote:true,submodules:false,worktreeCleanup:'archive',cleanupDeleted:false,cleanupMerged:false,cleanupInactiveDays:0,artifactDays:0,logDays:0,mergeMethod:'last',scGit:true,scHosts:{github:true},
    providerUpdates:true,continueAfterRestart:true,keepAwake:true,backgroundActivity:'balanced',logRetention:'30',
    labGroupSidebar:false,labTwoLineRows:false,labWorkflows:false,labFastCheckout:false,labAgentFeedback:'off',
    updateTrack:'stable',snapshots:true,snapAppText:true,snapShortcut:'Ctrl+Shift+S',snapSound:'whoosh',snapFlash:true,snapAnimations:true,environmentScope:'',favoriteModels:[],projectPins:[],projectActions:[{name:'Dev server',command:'npm run dev'},{name:'Test',command:'npm test'}],
  };
  const watchers=new Set();
  const read=()=>{try{return {...DEFAULTS,...JSON.parse(localStorage.getItem(KEY)||'{}')};}catch{return {...DEFAULTS};}};
  let snapshot=JSON.stringify(read());
  const write=next=>{try{localStorage.setItem(KEY,JSON.stringify(next));}catch{}snapshot=JSON.stringify(next);watchers.forEach(tell=>tell());};
  const setPrefs=patch=>write({...read(),...patch});
  const resetPrefs=keys=>{const next=read();keys.forEach(key=>{next[key]=DEFAULTS[key];});write(next);};
  function usePrefs(){
    const prefs=JSON.parse(useSyncExternalStore(tell=>{watchers.add(tell);return()=>watchers.delete(tell);},()=>snapshot));
    return [prefs,setPrefs];
  }
  const changed=(prefs,keys)=>keys.some(key=>JSON.stringify(prefs[key])!==JSON.stringify(DEFAULTS[key]));
  const resetFor=(prefs,keys)=>changed(prefs,keys)?()=>resetPrefs(keys):null;

  // ---- icons ----
  const PATHS={
    reset:'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',chev:'M9 6l6 6-6 6',plus:'M12 5v14M5 12h14',x:'M6 6l12 12M18 6L6 18',
    folder:'M3 19V5h6l2 2h10v12z',pin:'M12 17v5M8 3h8l-1 6 3 3H6l3-3z',server:'M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.01M7 16.5h.01',
    trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',restore:'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2',archive:'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
    out:'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',play:'M7 4v16l13-8z',flask:'M9 3h6M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3',
    undo:'M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',check:'M5 12l5 5L20 7',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
    star:'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',gauge:'M12 14l4-4M3.3 19a10 10 0 1 1 17.4 0',grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    git:'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9',
  };
  const Ic=({n,s=14})=><svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]}/></svg>;

  // ---- T3 Code's settings pieces ----
  function Switch({on,label,onChange,disabled}){return <button type="button" role="switch" aria-checked={!!on} aria-label={window.VellumI18n?.t ? window.VellumI18n.t(label) : label} disabled={disabled} className={'t3s-switch'+(on?' on':'')} onClick={()=>onChange(!on)}><span/></button>;}
  function Select({label,value,options,onChange,width=220,disabled,placeholder}){
    const list=options.map(option=>Array.isArray(option)?{value:option[0],label:option[1]}:option);
    return <window.VellumUI.VSelect ariaLabel={label} value={value} className="t3s-select" menuWidth={width} options={list} onValueChange={onChange} disabled={disabled} placeholder={placeholder}/>;
  }
  // T3 Code shows two-way choices as a dropdown too, so this keeps the old name and renders one.
  function Segmented({label,value,options,onChange}){return <Select label={label} value={value} options={options} width={180} onChange={onChange}/>;}
  function Section({title,children,onReset,action,note,bare}){
    return <section className="t3s-section" aria-label={window.VellumI18n?.t ? window.VellumI18n.t(title) : title}>
      <div className="t3s-section-head"><h3>{window.VellumI18n?.t ? window.VellumI18n.t(title) : title}</h3>{onReset&&<button type="button" className="t3s-reset-all" onClick={onReset}><Ic n="reset" s={11}/><T>Reset all</T></button>}{action}</div>
      {note&&<p className="t3s-section-note">{window.VellumI18n?.t ? window.VellumI18n.t(note) : note}</p>}
      {bare?children:<div className="t3s-card">{children}</div>}
    </section>;
  }
  // Title with T3 Code's reset arrow right after it (shown once the value differs from the default), the note, then the control.
  function Row({title,note,children,reset,onReset,stack,badge,className}){
    return <div className={'t3s-row'+(stack?' stack':'')+(className?' '+className:'')}><div className="t3s-row-t"><div className="t3s-row-h"><b>{window.VellumI18n?.t ? window.VellumI18n.t(title) : title}</b>{badge&&<span className="t3s-badge">{window.VellumI18n?.t ? window.VellumI18n.t(badge) : badge}</span>}
      {onReset&&<button type="button" className="t3s-reset" aria-label={window.VellumI18n?.t ? window.VellumI18n.t(reset||'Reset to default') : (reset||'Reset to default')} title={window.VellumI18n?.t ? window.VellumI18n.t(reset||'Reset to default') : (reset||'Reset to default')} onClick={onReset}><Ic n="undo" s={12}/></button>}</div>{note&&<p>{window.VellumI18n?.t ? window.VellumI18n.t(note) : note}</p>}</div>
      {children!=null&&children!==false&&<div className="t3s-row-c">{children}</div>}</div>;
  }
  // A text field that saves when it loses focus or Enter is pressed.
  function Input({label,value,onSave,placeholder,width,area,rows=2,maxLength}){
    const [draft,setDraft]=useState(value||'');
    useEffect(()=>setDraft(value||''),[value]);
    const props={className:'t3s-input'+(area?' t3s-textarea':''),value:draft,placeholder,'aria-label':label,spellCheck:false,maxLength,style:width?{width}:undefined,
      onChange:event=>setDraft(event.target.value),onBlur:()=>{if(draft.trim()!==(value||''))onSave(draft.trim());}};
    return area?<textarea rows={rows} {...props}/>:<input {...props} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>;
  }
  function Stepper({label,value,min=0,max=999,step=1,unit,onChange}){
    const set=next=>onChange(Math.max(min,Math.min(max,next)));
    return <span className="t3s-stepper" role="group" aria-label={label}><button type="button" aria-label={'Decrease '+label.toLowerCase()} disabled={value<=min} onClick={()=>set(value-step)}>−</button><b>{value}{unit}</b><button type="button" aria-label={'Increase '+label.toLowerCase()} disabled={value>=max} onClick={()=>set(value+step)}>+</button></span>;
  }
  function Button({children,onClick,kind,disabled,icon,title}){return <button type="button" className={'t3s-btn'+(kind?' '+kind:'')} disabled={disabled} title={title} onClick={onClick}>{icon&&<Ic n={icon} s={13}/>}{children}</button>;}
  // A value pill and slider, like T3 Code's Contrast and Glass opacity.
  function Range({label,value,min,max,step=1,onChange}){
    return <><span className="t3s-range-v">{value}%</span><input className="t3s-range" type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={event=>onChange(Number(event.target.value))}/></>;
  }
  // A chip that opens a menu below it; Escape or a click outside closes it.
  function Pop({label,chip,children,menuClass='',disabled}){
    const [open,setOpen]=useState(false),root=useRef(null);
    useEffect(()=>{
      if(!open)return;
      const node=root.current;
      const away=event=>{if(!node?.contains(event.target))setOpen(false);};
      const key=event=>{if(event.key==='Escape'){event.stopPropagation();setOpen(false);node?.querySelector('.t3s-chip')?.focus();}};
      document.addEventListener('pointerdown',away);node?.addEventListener('keydown',key);
      return()=>{document.removeEventListener('pointerdown',away);node?.removeEventListener('keydown',key);};
    },[open]);
    return <span className="t3s-pop" ref={root}><button type="button" className="t3s-chip" aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)}>{chip}</button>
      {open&&<div className={'t3s-pop-menu '+menuClass} role="menu" aria-label={label}>{children(()=>setOpen(false))}</div>}</span>;
  }
  // Same rule as VSelect: monochrome vendor marks are drawn as a mask in the text colour.
  const iconOf=icon=>!icon?null:typeof icon!=='string'?icon:/google-deepmind|ollama-color/.test(icon)?<span className="model-vendor-icon model-monochrome-mark" style={{maskImage:'url('+icon+')',WebkitMaskImage:'url('+icon+')'}} aria-hidden="true"/>:<img src={icon} alt=""/>;
  // T3 Code's model chip: provider icon and name. Its picker has a rail (favorites, then each provider), search,
  // and rows with a check on the chosen model and a star to keep it in favorites.
  function ModelChip({label,value,options=[],onChange,none,disabled}){
    const [prefs,set]=usePrefs(),favorites=prefs.favoriteModels||[];
    const chosen=options.find(option=>option.value===value);
    const [query,setQuery]=useState(''),[provider,setProvider]=useState(chosen?.provider||'');
    const providers=[...new Map(options.filter(option=>option.provider).map(option=>[option.provider,option])).values()];
    const inRail=option=>provider==='*'?favorites.includes(option.value):!provider||option.provider===provider;
    const shown=options.filter(option=>(query?true:inRail(option))&&(!query||(option.label+' '+(option.provider||'')).toLowerCase().includes(query.toLowerCase())));
    const star=id=>set({favoriteModels:favorites.includes(id)?favorites.filter(item=>item!==id):[...favorites,id]});
    return <Pop label={label} disabled={disabled} menuClass="t3s-models" chip={chosen?<>{iconOf(chosen.icon)}<span>{chosen.label}</span></>:<span>{none||'None'}</span>}>{close=><>
      <div className="t3s-models-rail">
        <button type="button" aria-pressed={provider==='*'} title={window.VellumI18n.t("Favorites")} aria-label={window.VellumI18n.t("Favorites")} onClick={()=>setProvider('*')}><Ic n="star" s={15}/></button>
        {providers.length>1&&<button type="button" aria-pressed={!provider} title={window.VellumI18n.t("All providers")} aria-label={window.VellumI18n.t("All providers")} onClick={()=>setProvider('')}><Ic n="grid" s={14}/></button>}
        {providers.map(option=><button type="button" key={option.provider} aria-pressed={provider===option.provider} title={option.provider} aria-label={option.provider} onClick={()=>setProvider(option.provider)}>{iconOf(option.icon)||option.provider.slice(0,1)}</button>)}
      </div>
      <div className="t3s-models-main">
        <label className="t3s-models-search"><Ic n="search" s={14}/><input autoFocus placeholder={window.VellumI18n.t("Search models...")} aria-label={window.VellumI18n.t("Search models")} value={query} onChange={event=>setQuery(event.target.value)}/></label>
        <div className="t3s-models-list">
          {none&&!query&&provider!=='*'&&<div className="t3s-model-row"><button type="button" role="menuitemradio" aria-checked={!value} className="t3s-pop-item" onClick={()=>{onChange('');close();}}><span>{none}</span>{!value&&<span className="t3s-pop-check"><Ic n="check" s={13}/></span>}</button></div>}
          {shown.map(option=><div className="t3s-model-row" key={option.value}><button type="button" role="menuitemradio" aria-checked={option.value===value} className="t3s-pop-item" onClick={()=>{onChange(option.value);close();}}>{iconOf(option.icon)}<span>{option.label}</span>{option.value===value&&<span className="t3s-pop-check"><Ic n="check" s={13}/></span>}</button>
            <button type="button" className={'t3s-star'+(favorites.includes(option.value)?' on':'')} aria-pressed={favorites.includes(option.value)} aria-label={(favorites.includes(option.value)?'Remove ':'Add ')+option.label+(favorites.includes(option.value)?' from':' to')+' favorites'} onClick={()=>star(option.value)}><Ic n="star" s={13}/></button></div>)}
          {!shown.length&&<p className="t3s-models-empty">{window.VellumI18n.t(provider==='*'&&!query?'Star a model to keep it here.':'No models match.')}</p>}
        </div>
      </div></>}</Pop>;
  }
  // T3 Code's effort chip: a gauge, the effort, and a menu grouped under Reasoning with Default marked.
  function EffortChip({label,value,options,onChange}){
    const chosen=options.find(option=>option.value===value)||options[0];
    return <Pop label={label} chip={<><Ic n="gauge" s={14}/><span>{chosen.label}</span></>}>{close=><>
      <h4><T>Reasoning</T></h4>
      {options.map(option=><button type="button" role="menuitemradio" key={option.value} aria-checked={option.value===value} className="t3s-pop-item" onClick={()=>{onChange(option.value);close();}}><span>{option.label}</span>{option.value===''&&<span className="t3s-badge"><T>Default</T></span>}{option.value===value&&<span className="t3s-pop-check"><Ic n="check" s={14}/></span>}</button>)}
    </>}</Pop>;
  }
  // The bar over every page: "Settings / Page", and Restore defaults once anything on the page differs from its default.
  const PAGE_KEYS={
    SnapShots:['snapshots','snapAppText','snapShortcut','snapSound','snapFlash','snapAnimations'],
    General:[],
    Appearance:['colorScheme','contrast','glassOpacity','chatWidth','sidebarRows','threadDetails','effortDisplay','renderMath','panelAnimations','interfaceFont','interfaceSize','codeFont','codeSize','fontSmoothing','wordWrap','composerContext'],
    Chat:['toolCalls','richComposer','sendShortcut','slashSkills','sideChats','screenReader','screenReaderTitle'],
    'Diffs & pull requests':['diffColors','diffLayout','diffWhitespace','diffFiles','diffProactive','openPullsInApp'],
    'Source control & issues':['autoPull','mergeMethod','scGit','scHosts','removeCredits','separateWriter','writerModel','prTemplates','writerInstructions','reviewGuides','reviewInstructions'],
    Worktrees:['worktreeLocation','branchNaming','branchPrefix','branchInstructions','startFromRemote','submodules','cleanupDeleted','cleanupMerged','cleanupInactiveDays'],
    Maintenance:['providerUpdates','continueAfterRestart','keepAwake','backgroundActivity','artifactDays','logDays'],
    Labs:['labGroupSidebar','labTwoLineRows','labWorkflows','labFastCheckout','labAgentFeedback'],
  };
  function TopBar({page,onRestoreGeneral,generalChanged,onRestoreDevice}){
    const [prefs]=usePrefs(),keys=PAGE_KEYS[page]||[],own=page==='General'?(generalChanged?onRestoreGeneral:null):(keys.length?resetFor(prefs,keys):null);
    const restore=onRestoreDevice?()=>{own?.();onRestoreDevice();}:own;
    return <div className="t3s-topbar"><span><T>Settings</T></span><i>/</i><b>{window.VellumI18n?.t ? window.VellumI18n.t(page) : page}</b>
      {restore&&<button type="button" className="t3s-restore" onClick={restore}><Ic n="undo" s={13}/>{window.VellumI18n.t(page==='General'?'Restore device defaults':'Restore defaults')}</button>}</div>;
  }
  const Crumb=TopBar;
  const later=()=>window.VellumUI.toast?.('This needs the backend, which comes next.');

  // Shorthand rows bound to a preference.
  function useBind(){
    const [prefs,set]=usePrefs();
    const reset=key=>JSON.stringify(prefs[key])!==JSON.stringify(DEFAULTS[key])?()=>set({[key]:DEFAULTS[key]}):null;
    const toggle=(key,title,note,extra={})=><Row title={title} note={note} reset={'Reset '+title.toLowerCase()+' to default'} onReset={reset(key)} {...extra}><Switch on={prefs[key]} label={title} onChange={on=>set({[key]:on})}/></Row>;
    const choose=(key,title,note,options,width,extra={})=><Row title={title} note={note} reset={'Reset '+title.toLowerCase()+' to default'} onReset={reset(key)} {...extra}><Select label={title} value={prefs[key]} options={options} width={width} onChange={value=>set({[key]:value})}/></Row>;
    const segment=(key,title,note,options,extra={})=><Row title={title} note={note} reset={'Reset '+title.toLowerCase()+' to default'} onReset={reset(key)} {...extra}><Segmented label={title} value={prefs[key]} options={options} onChange={value=>set({[key]:value})}/></Row>;
    return {prefs,set,reset,toggle,choose,segment,sectionReset:keys=>resetFor(prefs,keys)};
  }

  // ---- General ----
  const NAV_ENTRIES=[['pulls','Pull requests'],['issues','Issues'],['usage','Usage'],['projects','Projects'],['yourlibrary','Your library']];
  const GENERAL_DEFAULTS=window.VellumGeneral?.DEFAULTS||{notification_mode:'off',notifications_only_when_needed:false,in_app_notifications:false,connect_join_notifications:true,nav_entries:NAV_ENTRIES.map(([key])=>key),project_grouping:true,project_order:'updated_at',working_section:true,confirm_unpin:false,confirm_archive:false,confirm_delete:true,confirm_terminal_close:true,quit_shortcut:'hold',usage_limits_show_used:false,language:'en',time_format:'locale',telemetry_level:'off'};
  function TelemetryEvents({level}){
    const [status,setStatus]=useState(null);
    const [failed,setFailed]=useState(false);
    useEffect(()=>{
      let cancelled=false;
      const load=()=>window.VellumApi?.telemetry?.status?.().then(next=>{if(!cancelled){setStatus(next);setFailed(false);}}).catch(()=>{if(!cancelled)setFailed(true);});
      load();
      const timer=setInterval(load,3000);
      return()=>{cancelled=true;clearInterval(timer);};
    },[level]);
    if(!status)return failed?<p className="t3s-telemetry-empty"><T>Telemetry status is unavailable.</T></p>:null;
    if(status.level==='off')return <p className="t3s-telemetry-empty"><T>No telemetry events are recorded while telemetry is Off.</T></p>;
    const events=status.events||[];
    return <div className="t3s-telemetry" aria-live="polite">
      <p>{status.event_count===1?window.VellumI18n.t('1 telemetry event kept on this device. Nothing is sent off this device.'):status.event_count+' '+window.VellumI18n.t('telemetry events kept on this device. Nothing is sent off this device.')}</p>
      {events.length?<ul>{events.slice(0,6).map(item=><li key={item.timestamp+item.event}><b>{item.event}</b><span>{item.fields?.model||item.fields?.telemetry_level||item.fields?.outcome||''}</span></li>)}</ul>:<p><T>Events appear here after a turn finishes.</T></p>}
    </div>;
  }
  const generalChanged=general=>Object.keys(GENERAL_DEFAULTS).some(key=>JSON.stringify(general?.[key])!==JSON.stringify(GENERAL_DEFAULTS[key]));
  // T3 Code's multi-choice dropdown: "3 of 7 on", with a check per entry.
  function CheckMenu({label,items,value=[],onChange}){
    return <Pop label={label} chip={<><span>{items.filter(([key])=>value.includes(key)).length + '/' + items.length}</span><window.VellumUI.AppIcon name="ChevronDown" size={13}/></>}>{()=>items.map(([key,text])=>{const on=value.includes(key);
      return <button type="button" role="menuitemcheckbox" key={key} aria-checked={on} className="t3s-pop-item" onClick={()=>onChange(on?value.filter(item=>item!==key):[...value,key])}><span>{window.VellumI18n.t(text)}</span>{on&&<span className="t3s-pop-check"><Ic n="check" s={14}/></span>}</button>;})}</Pop>;
  }
  function General({general,onDeviceSettings}){
    const values={...GENERAL_DEFAULTS,...(general||window.VellumGeneral?.current?.()||{})};
    const desktop=!!window.VellumDesktop;
    const save=patch=>onDeviceSettings?.({general:patch});
    const reset=key=>JSON.stringify(values[key])!==JSON.stringify(GENERAL_DEFAULTS[key])?()=>save({[key]:GENERAL_DEFAULTS[key]}):null;
    const sectionReset=keys=>keys.some(key=>JSON.stringify(values[key])!==JSON.stringify(GENERAL_DEFAULTS[key]))?()=>save(Object.fromEntries(keys.map(key=>[key,GENERAL_DEFAULTS[key]]))):null;
    const languageValue=values.language==='system'||['en','es','fr','de','hi','ja'].includes(values.language)?values.language:'system';
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("Notifications")} onReset={sectionReset(['notification_mode','notifications_only_when_needed','in_app_notifications','connect_join_notifications'])}>
        <Row title={window.VellumI18n.t("Thread notifications")} note={window.VellumI18n.t("System alerts when a thread finishes, fails, or needs input or approval. Applies to this device while Vellum is open.")} reset={window.VellumI18n.t("Reset thread notifications to default")} onReset={reset('notification_mode')}>
          <Select label={window.VellumI18n.t("Thread notifications")} value={values.notification_mode} width={220} options={[['off','Off'],['notifications','Notifications only'],['sound','Sound only'],['notifications-and-sound','Notifications with sound']]} onChange={notification_mode=>save({notification_mode})}/>
        </Row>
        <Row title={window.VellumI18n.t("Only when a thread needs you")} note={window.VellumI18n.t("Approvals, questions and failures. Finished turns stay quiet.")} reset={window.VellumI18n.t("Reset only when a thread needs you to default")} onReset={reset('notifications_only_when_needed')}>
          <Switch on={values.notifications_only_when_needed} label={window.VellumI18n.t("Only when a thread needs you")} disabled={values.notification_mode==='off'} onChange={notifications_only_when_needed=>save({notifications_only_when_needed})}/>
        </Row>
        <Row title={window.VellumI18n.t("In-app notifications")} note={window.VellumI18n.t("Show a toast when another thread finishes, fails, or needs input or approval while this app has focus.")} reset={window.VellumI18n.t("Reset in-app notifications to default")} onReset={reset('in_app_notifications')}>
          <Switch on={values.in_app_notifications} label={window.VellumI18n.t("In-app notifications")} onChange={in_app_notifications=>save({in_app_notifications})}/>
        </Row>
        {desktop&&<Row title={window.VellumI18n.t("Connect join requests")} note={window.VellumI18n.t("Show a notification when a machine asks to join. Dismissing or rejecting a request silences new notifications for 24 hours.")} reset={window.VellumI18n.t("Reset connect join requests to default")} onReset={reset('connect_join_notifications')}>
          <Switch on={values.connect_join_notifications} label={window.VellumI18n.t("Connect join requests")} onChange={connect_join_notifications=>save({connect_join_notifications})}/>
        </Row>}
      </Section>
      <Section title={window.VellumI18n.t("Sidebar")} onReset={sectionReset(['nav_entries','project_grouping','project_order','working_section'])}>
        <Row title={window.VellumI18n.t("Navigation entries")} note={window.VellumI18n.t("Choose which links appear in the sidebar. Settings always stays visible. Saved on this device.")} reset={window.VellumI18n.t("Reset navigation entries to default")} onReset={reset('nav_entries')}>
          <CheckMenu label={window.VellumI18n.t("Navigation entries")} items={NAV_ENTRIES} value={values.nav_entries||[]} onChange={nav_entries=>save({nav_entries})}/>
        </Row>
        <Row title={window.VellumI18n.t("Project grouping")} note={window.VellumI18n.t("Combine matching repositories across environments.")} reset={window.VellumI18n.t("Reset project grouping to default")} onReset={reset('project_grouping')}>
          <Switch on={values.project_grouping} label={window.VellumI18n.t("Project grouping")} onChange={project_grouping=>save({project_grouping})}/>
        </Row>
        <Row title={window.VellumI18n.t("Project order")} note={window.VellumI18n.t("Order of projects in the sidebar project picker and command palette.")} reset={window.VellumI18n.t("Reset project order to default")} onReset={reset('project_order')}>
          <Select label={window.VellumI18n.t("Project order")} value={values.project_order} width={200} options={[['updated_at','Last user message'],['created_at','Created at'],['manual','Manual']]} onChange={project_order=>save({project_order})}/>
        </Row>
        <Row title={window.VellumI18n.t("Working section")} note={window.VellumI18n.t("Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you.")} reset={window.VellumI18n.t("Reset working section to default")} onReset={reset('working_section')}>
          <Switch on={values.working_section} label={window.VellumI18n.t("Working section")} onChange={working_section=>save({working_section})}/>
        </Row>
      </Section>
      <Section title={window.VellumI18n.t("Confirmations")} onReset={sectionReset(['confirm_unpin','confirm_archive','confirm_delete','confirm_terminal_close','quit_shortcut'])}>
        <Row title={window.VellumI18n.t("Unpin confirmation")} note={window.VellumI18n.t("Ask before unpinning a thread from the pinned section.")} reset={window.VellumI18n.t("Reset unpin confirmation to default")} onReset={reset('confirm_unpin')}>
          <Switch on={values.confirm_unpin} label={window.VellumI18n.t("Confirm thread unpinning")} onChange={confirm_unpin=>save({confirm_unpin})}/>
        </Row>
        <Row title={window.VellumI18n.t("Archive confirmation")} note={window.VellumI18n.t("Require a second click on the inline archive action before a thread is archived.")} reset={window.VellumI18n.t("Reset archive confirmation to default")} onReset={reset('confirm_archive')}>
          <Switch on={values.confirm_archive} label={window.VellumI18n.t("Confirm thread archiving")} onChange={confirm_archive=>save({confirm_archive})}/>
        </Row>
        <Row title={window.VellumI18n.t("Delete confirmation")} note={window.VellumI18n.t("Ask before deleting a thread and its chat history.")} reset={window.VellumI18n.t("Reset delete confirmation to default")} onReset={reset('confirm_delete')}>
          <Switch on={values.confirm_delete} label={window.VellumI18n.t("Confirm thread deletion")} onChange={confirm_delete=>save({confirm_delete})}/>
        </Row>
        <Row title={window.VellumI18n.t("Terminal close confirmation")} note={window.VellumI18n.t("Ask before closing terminals and stopping their running processes.")} reset={window.VellumI18n.t("Reset terminal close confirmation to default")} onReset={reset('confirm_terminal_close')}>
          <Switch on={values.confirm_terminal_close} label={window.VellumI18n.t("Confirm terminal closing")} onChange={confirm_terminal_close=>save({confirm_terminal_close})}/>
        </Row>
        {desktop&&<Row title={window.VellumI18n.t("Quit shortcut")} note={window.VellumI18n.t("Hold mode also quits on two quick presses.")} reset={window.VellumI18n.t("Reset quit shortcut behavior to default")} onReset={reset('quit_shortcut')}>
          <Select label={window.VellumI18n.t("Quit shortcut behavior")} value={values.quit_shortcut} width={180} options={[['direct','Direct'],['hold','Hold'],['double-click','Double press']]} onChange={quit_shortcut=>save({quit_shortcut})}/>
        </Row>}
      </Section>
      <Section title={window.VellumI18n.t("Display")} onReset={sectionReset(['usage_limits_show_used','language','time_format'])}>
        <Row title={window.VellumI18n.t("Show usage consumed")} note={window.VellumI18n.t("Fill usage limit bars from 0% to 100% used instead of draining the remaining allowance.")} reset={window.VellumI18n.t("Reset usage limit bar direction to default")} onReset={reset('usage_limits_show_used')}>
          <Switch on={values.usage_limits_show_used} label={window.VellumI18n.t("Show usage consumed")} onChange={usage_limits_show_used=>save({usage_limits_show_used})}/>
        </Row>
        <Row title={window.VellumI18n.t("Language")} note={window.VellumI18n.t("System default follows your browser or OS language.")} reset={window.VellumI18n.t("Reset language to default")} onReset={reset('language')}>
          <Select label={window.VellumI18n.t("Language")} value={languageValue} width={200} options={[['system','System default'],['en','English'],['es','Español'],['fr','Français'],['de','Deutsch'],['hi','हिन्दी'],['ja','日本語']]} onChange={language=>save({language})}/>
        </Row>
        <Row title={window.VellumI18n.t("Time format")} note={window.VellumI18n.t("System default follows your browser or OS clock preference.")} reset={window.VellumI18n.t("Reset time format to default")} onReset={reset('time_format')}>
          <Select label={window.VellumI18n.t("Timestamp format")} value={values.time_format} width={200} options={[['locale','System default'],['12-hour','12-hour'],['24-hour','24-hour']]} onChange={time_format=>save({time_format})}/>
        </Row>
      </Section>
      <Section title={window.VellumI18n.t("Privacy & telemetry")} onReset={sectionReset(['telemetry_level'])}>
        <Row title={window.VellumI18n.t("Telemetry")} note={window.VellumI18n.t("Off records nothing. Minimal keeps provider, model, outcome, duration and token counts on this device. Full also keeps timing and tool counts. Vellum does not send these events off this device.")} reset={window.VellumI18n.t("Reset telemetry to default")} onReset={reset('telemetry_level')}>
          <Select label={window.VellumI18n.t("Telemetry")} value={values.telemetry_level||'off'} width={160} options={[['off','Off'],['minimal','Minimal'],['full','Full']]} onChange={telemetry_level=>save({telemetry_level})}/>
        </Row>
        <TelemetryEvents level={values.telemetry_level||'off'}/>
      </Section>
    </div>;
  }

  // ---- Appearance ----
  const SCHEME_LOOK={light:{bg:'#f6f5f4',side:'#ebe9e7',bar:'#d9d6d3',accent:'#3b7cf6'},dark:{bg:'#161515',side:'#1f1d1d',bar:'#343131',accent:'#3b7cf6'}};
  function MiniWindow({look,half}){
    return <span className={half?'half':''} style={{background:look.bg}}><span style={{background:look.side}}><i style={{background:look.bar,width:'80%'}}/><i style={{background:look.bar}}/><i style={{background:look.bar,width:'60%'}}/></span>
      <span><i style={{background:look.bar,width:'38%',marginLeft:'auto'}}/><i style={{background:look.bar,width:'70%'}}/><i style={{background:look.bar,width:'48%'}}/><i style={{background:look.accent,width:'22%',marginTop:'auto',marginLeft:'auto'}}/></span></span>;
  }
  const orb=tokens=>({background:'radial-gradient(circle at 34% 28%, '+(tokens.foreground||'#fff')+' 0, '+(tokens.primary||tokens.accent||'#888')+' 42%, '+(tokens.background||'#111')+' 100%)'});
  function ThemeCards({appearance,onDeviceSettings}){
    const themes=window.VellumUI.AppThemes,[all,setAll]=useState(false),[saving,setSaving]=useState(false);
    if(!themes)return null;
    const current=themes.normalize(appearance).dark_theme;
    const pick=async id=>{if(saving||!onDeviceSettings)return;setSaving(true);try{await onDeviceSettings({appearance:{light_theme:id,dark_theme:id}});}finally{setSaving(false);}};
    const vellum={id:'default',name:'Vellum',tagline:'Your background, glass panels',light:{background:'#f6f5f4',primary:'#c9b8a8',foreground:'#ffffff'},dark:{background:'#121111',primary:'#5a4a40',foreground:'#d8cfc8'}};
    const list=[vellum,...[...themes.presets].sort((x,y)=>x.name.localeCompare(y.name))];
    const shown=all||list.slice(0,6).some(item=>item.id===current)?(all?list:list.slice(0,6)):[...list.slice(0,5),list.find(item=>item.id===current)].filter(Boolean);
    return <><div className="t3s-themes" role="radiogroup" aria-label={window.VellumI18n.t("Themes")}>{shown.map(item=><button type="button" role="radio" key={item.id} aria-checked={current===item.id} className="t3s-theme" title={item.tagline||item.name} disabled={saving||!onDeviceSettings} onClick={()=>pick(item.id)}>
        <span className="t3s-orbs"><span className="t3s-orb" style={orb(item.light||item.dark)}/><span className="t3s-orb" style={orb(item.dark||item.light)}/></span>
        <b>{item.name}</b></button>)}</div>
      {list.length>6&&<button type="button" className="t3s-add" aria-expanded={all} onClick={()=>setAll(!all)}><window.VellumUI.AppIcon name={all?'ChevronDown':'ChevronRight'} size={13}/>{all?window.VellumI18n.t('Show fewer themes'):window.VellumI18n.t('Show all')+' '+list.length+' '+window.VellumI18n.t('themes')}</button>}</>;
  }
  // T3 Code's monospace sample: a file header with change counts, then numbered lines with one change.
  function CodePreview({colors,size}){
    const lines=[['1','','export function formatUser(user: User) {'],['2','del','  return user.name.toUpperCase();'],['2','add','  return `${user.name} <${user.email}>`;'],['3','','}']];
    return <div className={'t3s-code '+colors} style={{fontSize:size+'px'}} aria-hidden="true">
      <div className="t3s-code-head"><span><Ic n="server" s={12}/><T>src/formatUser.ts</T></span><b className="d">−1</b><b className="a">+1</b></div>
      {lines.map(([number,kind,text],index)=><div key={index} className={'t3s-code-line '+kind}><i>{number}</i><span>{text}</span></div>)}
    </div>;
  }
  function Folded({label='Advanced',children}){
    const [open,setOpen]=useState(false);
    return <><button type="button" className="t3s-advanced" aria-expanded={open} onClick={()=>setOpen(!open)}><window.VellumUI.AppIcon name={open?'ChevronDown':'ChevronRight'} size={13}/>{window.VellumI18n?.t ? window.VellumI18n.t(label) : label}</button>{open&&children}</>;
  }
  const SIZES=[11,12,13,14,15,16,17,18].map(size=>[String(size),size+' px']);
  function Appearance({theme,onTheme,appearance,dockPosition,onDockPosition,dockLocked,onDockLocked,previewRail,onDeviceSettings,children}){
    const {prefs,set,toggle,choose,sectionReset,reset}=useBind();
    const scheme=prefs.colorScheme==='system'?'system':theme;
    const chooseScheme=value=>{
      set({colorScheme:value==='system'?'system':''});
      const next=value==='system'?(window.matchMedia?.('(prefers-color-scheme: light)').matches?'light':'dark'):value;
      if(next!==theme)onTheme?.(next);
    };
    const contrast=typeof prefs.contrast==='number'?prefs.contrast:100;
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("Color scheme")} bare>
        <div className="t3s-schemes" role="radiogroup" aria-label={window.VellumI18n.t("Color scheme")}>{[['system','System'],['light','Light'],['dark','Dark']].map(([key,label])=><button type="button" role="radio" key={key} aria-checked={scheme===key} className="t3s-card-pick" onClick={()=>{if(scheme!==key)chooseScheme(key);}}>
          <span className="t3s-mini"><MiniWindow look={SCHEME_LOOK[key==='dark'?'dark':'light']}/>{key==='system'&&<MiniWindow look={SCHEME_LOOK.dark} half/>}</span>{window.VellumI18n.t(label)}</button>)}</div>
      </Section>
      <Section title={window.VellumI18n.t("Themes")} note={window.VellumI18n.t("A theme replaces the background with its own colors. Light and Dark above switch its appearance.")} bare>
        <ThemeCards appearance={appearance} onDeviceSettings={onDeviceSettings}/>
      </Section>
      <Section title={window.VellumI18n.t("Interface")} onReset={sectionReset(['contrast','glassOpacity','chatWidth','threadDetails','sidebarRows','effortDisplay','renderMath','panelAnimations','composerContext'])}>
        <Row title={window.VellumI18n.t("Contrast")} note={window.VellumI18n.t("Adjust the contrast of colors and borders across the interface.")} reset={window.VellumI18n.t("Reset contrast to default")} onReset={contrast!==100?()=>set({contrast:100}):null}>
          <Range label={window.VellumI18n.t("Contrast")} value={contrast} min={50} max={150} step={5} onChange={value=>set({contrast:value})}/>
        </Row>
        <Row title={window.VellumI18n.t("Glass opacity")} note={window.VellumI18n.t("Higher values make menus, dialogs, and the composer more solid.")} reset={window.VellumI18n.t("Reset glass opacity to default")} onReset={reset('glassOpacity')}>
          <Range label={window.VellumI18n.t("Glass opacity")} value={prefs.glassOpacity} min={20} max={100} step={5} onChange={value=>set({glassOpacity:value})}/>
        </Row>
        {choose('chatWidth','Chat width','Set how wide messages and the composer can grow on large screens.',[['narrow','Narrow'],['default','Comfortable'],['wide','Wide'],['full','Full width']],180)}
        {choose('threadDetails','Thread details','Choose what shows under a thread’s title in the sidebar.',[['branch','Branch'],['project','Project'],['model','Model'],['none','Nothing']],180)}
        {choose('sidebarRows','Sidebar thread rows','Choose how much each sidebar thread row shows.',[['compact','Compact'],['comfortable','Comfortable'],['two-line','Two lines']],180)}
        {choose('effortDisplay','Effort display','Show reasoning effort in the composer as its name, such as High, or as bars.',[['label','Name'],['bars','Bars'],['hidden','Hidden']],180)}
        {toggle('renderMath','Render math','Typeset LaTeX math in messages and Markdown previews. The composer keeps TeX source editable.')}
        <Folded>
          {choose('panelAnimations','Panel animations','Motion when panels open, close, and resize.',[['full','Full'],['reduced','Reduced'],['off','Off']],180)}
          {choose('composerContext','Composer context','Show the project, branch, and context use under the message box.',[['show','Show'],['hover','On hover'],['hide','Hide']],180)}
        </Folded>
      </Section>
      <Section title={window.VellumI18n.t("Typography")} onReset={sectionReset(['interfaceFont','interfaceSize','codeFont','codeSize','wordWrap','fontSmoothing'])}>
        <Row title={window.VellumI18n.t("Interface font")} note={window.VellumI18n.t("Everything outside code blocks and the terminal.")} reset={window.VellumI18n.t("Reset interface font to default")} onReset={resetFor(prefs,['interfaceFont','interfaceSize'])}>
          <Select label={window.VellumI18n.t("Interface font")} value={prefs.interfaceFont} width={190} options={[['geist','Geist'],['inter','Inter Variable'],['system','System font']]} onChange={value=>set({interfaceFont:value})}/>
          <Select label={window.VellumI18n.t("Interface font size")} value={String(prefs.interfaceSize)} width={110} options={SIZES} onChange={value=>set({interfaceSize:value})}/>
        </Row>
        <div className="t3s-row t3s-preview-row"><p className="t3s-font-preview" style={{fontSize:Number(prefs.interfaceSize)+'px'}}><T>Ask Vellum to fix the flaky test in</T> <code>surface.test.ts</code> <T>and align the header with</T> <code>SettingsPanels.tsx</code> <T>before shipping.</T></p></div>
        <Row title={window.VellumI18n.t("Monospace font")} note={window.VellumI18n.t("Code blocks, diffs, file previews, and the terminal.")} reset={window.VellumI18n.t("Reset monospace font to default")} onReset={resetFor(prefs,['codeFont','codeSize'])}>
          <Select label={window.VellumI18n.t("Monospace font")} value={prefs.codeFont} width={190} options={[['geist-mono','Geist Mono'],['jetbrains','JetBrains Mono'],['cascadia','Cascadia Code'],['consolas','Consolas'],['system','System monospace']]} onChange={value=>set({codeFont:value})}/>
          <Select label={window.VellumI18n.t("Monospace font size")} value={String(prefs.codeSize)} width={110} options={SIZES} onChange={value=>set({codeSize:value})}/>
        </Row>
        <div className="t3s-row t3s-preview-row"><CodePreview colors={prefs.diffColors} size={Number(prefs.codeSize)}/></div>
        {toggle('wordWrap','Word wrap','Wrap long lines in code blocks, diffs, and file previews by default.')}
        <Folded>{toggle('fontSmoothing','Font smoothing','Smooth text edges. Turn it off for crisper text on some screens.')}</Folded>
      </Section>
      <Section title={window.VellumI18n.t("Dock and preview rail")}>
        <Row title={window.VellumI18n.t("Dock position")} note={window.VellumI18n.t("Auto uses the top in conversations and the right edge in tools.")}>
          <Select label={window.VellumI18n.t("Dock position")} value={dockPosition} width={180} options={[['auto','Auto'],['top','Top'],['right','Right'],['bottom','Bottom'],['left','Left']]} onChange={onDockPosition}/>
        </Row>
        <Row title={window.VellumI18n.t("Keep dock visible")} note={window.VellumI18n.t("Turn this off to reveal the dock only when you approach its edge.")}><Switch on={dockLocked} label={window.VellumI18n.t("Keep dock visible")} onChange={onDockLocked}/></Row>
        {previewRail&&<Row title={window.VellumI18n.t("Preview rail position")} note={window.VellumI18n.t("Which side of a thread shows prompt markers.")}>
          <Select label={window.VellumI18n.t("Preview rail position")} value={previewRail.position} width={180} options={[['left','Left'],['right','Right']]} onChange={position=>onDeviceSettings({preview_rail_position:position})}/>
        </Row>}
        {previewRail&&<Row title={window.VellumI18n.t("Preview rail visibility")} note={window.VellumI18n.t("When prompt markers appear in threads.")}>
          <Select label={window.VellumI18n.t("Preview rail visibility")} value={previewRail.visibility} width={180} options={[['visible','Always visible'],['hover','On hover'],['hidden','Hidden']]} onChange={visibility=>onDeviceSettings({preview_rail_visibility:visibility})}/>
        </Row>}
      </Section>
      {children&&<Section title={window.VellumI18n.t("Backgrounds")} note={window.VellumI18n.t("Vellum’s own look: a face color, droplets, and live or static backgrounds. Choosing one replaces the theme.")} bare><div className="t3s-legacy">{children}</div></Section>}
    </div>;
  }

  // ---- Chat ----
  function Chat({followUpMode='steer',onDeviceSettings}){
    const {toggle,choose,sectionReset}=useBind();
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("Composer")} onReset={sectionReset(['richComposer','sendShortcut','slashSkills'])}>
        {toggle('richComposer','Rich text composer','Show formatted Markdown as you type.')}
        {choose('sendShortcut','Send shortcut','Choose when Enter sends a prompt or inserts a new line.',[['enter','Enter'],['ctrl-enter','Ctrl + Enter']],180)}
        <Folded>{toggle('slashSkills','Show skills in slash menu','Also include skills in the / command menu. Skills always appear when you type $.')}</Folded>
      </Section>
      <Section title={window.VellumI18n.t("Follow-ups")}>
        <Row title={window.VellumI18n.t("Follow-up behavior")} note={window.VellumI18n.t("Queue follow-ups while the agent runs or steer the current run. Press Ctrl + Enter to do the opposite for one message.")}>
          <Select label={window.VellumI18n.t("Follow-up behavior")} value={followUpMode} width={180} options={[['queue','Queue'],['steer','Steer']]} onChange={value=>onDeviceSettings?.({follow_up_mode:value})}/>
        </Row>
      </Section>
      <Section title={window.VellumI18n.t("Subagents and side chats")} onReset={sectionReset(['sideChats'])}>
        {choose('sideChats','Open subagents and side chats in','Where a click opens a subagent or a side chat. Ctrl-click or middle-click opens it in the main view instead.',[['panel','Side panel'],['main','Main view']],180)}
      </Section>
      <Section title={window.VellumI18n.t("Activity")} onReset={sectionReset(['toolCalls'])}>
        {choose('toolCalls','Tool calls in chat','Hide the commands, edits, and searches agents run. Hide successful keeps failures. Zen shows only final answers. Approvals, questions, and errors always show.',[['all','Show all'],['failures','Hide successful'],['hide','Hide'],['zen','Zen']],180)}
      </Section>
      <Section title={window.VellumI18n.t("Screen reader")} onReset={sectionReset(['screenReader','screenReaderTitle'])}>
        {choose('screenReader','Screen reader announcements','What a screen reader hears from the open thread: a turn starting, needing you, and ending. Status and messages adds what the agent writes before its last message. Everything adds each step.',[['off','Off'],['status','Status only'],['messages','Status and messages'],['all','Everything']],200)}
        {toggle('screenReaderTitle','Screen reader window title','Start the window title with the thread’s status, like Needs approval, and its name, so screen readers read them first when you switch apps. Taskbars and shared screens see it too.')}
      </Section>
    </div>;
  }

  // ---- Diffs ----
  function DiffPreview({colors,size}){
    return <div className={'t3s-diff-preview '+colors} style={size?{fontSize:size+'px'}:undefined} aria-hidden="true">
      <div className="del"><span>−</span><T>const answer = await fetch(url);</T></div>
      <div className="add"><span>+</span><T>const answer = await fetch(url,</T> {'{'} <T>signal</T> {'}'});</div>
      <div className="counts"><b className="a">+12</b><b className="d">−4</b></div>
    </div>;
  }
  function Diffs(){
    const {toggle,choose,sectionReset}=useBind();
    const dots=(a,b)=>'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="8" viewBox="0 0 16 8"><circle cx="4" cy="4" r="3" fill="'+a+'"/><circle cx="12" cy="4" r="3" fill="'+b+'"/></svg>');
    const colors=[{value:'red-green',label:'Red & green',icon:dots('#e5484d','#3dbb7c')},{value:'blue-orange',label:'Blue & orange',icon:dots('#f7861f','#5b93f8')}];
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("Diffs")} onReset={sectionReset(['diffColors','diffLayout','diffWhitespace','diffFiles'])}>
        {choose('diffLayout','Diff layout','Show diffs stacked or side by side. The toggle in the diff toolbar changes this too.',[['stacked','Stacked'],['split','Side by side']],180)}
        {toggle('diffWhitespace','Hide whitespace changes','Set whether the diff panel ignores whitespace-only edits by default.')}
        {choose('diffFiles','Default diff file state','Start with files expanded or collapsed when opening diffs or a pull request’s Code tab.',[['expanded','Expanded'],['collapsed','Collapsed']],180)}
        {choose('diffColors','Diff colors','Choose colors for additions and deletions, including change counts.',colors,180)}
      </Section>
      <Section title={window.VellumI18n.t("Pull requests")} onReset={sectionReset(['diffProactive','openPullsInApp'])}>
        {toggle('diffProactive','Open pull requests and changes panels proactively','Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines.')}
        {toggle('openPullsInApp','Open pull requests in Vellum','Clicking a pull request link opens it in Vellum. Turn off to open pull request links like any other link, on your git host.')}
      </Section>
    </div>;
  }

  // ---- Keybindings: Vellum's shortcuts, listed the way T3 Code lists its keybindings ----
  const Keys=({text})=><span className="t3s-kbd">{String(text).split('+').map((part,index)=><kbd key={index}>{part}</kbd>)}</span>;
  function Keybindings({dictation={},numberPrimary='tabs',onNumberPrimary}){
    const [query,setQuery]=useState(''),[ready,setReady]=useState(!!window.VellumCommands);
    useEffect(()=>{const update=()=>setReady(true);window.addEventListener('vellum:commands-ready',update);return()=>window.removeEventListener('vellum:commands-ready',update);},[]);
    const registry=ready?window.VellumCommands:null,needle=query.trim().toLowerCase();
    const entries=registry?registry.commands.filter(command=>!command.hidden&&command.keys.length&&(!needle||(command.group+' '+command.label+' '+command.keys.join(' ')).toLowerCase().includes(needle))):[];
    const groups=[...new Set(entries.map(entry=>entry.group))];
    const editing=[['Toggle dictation',dictation.toggle_shortcut],['Hold to dictate',dictation.hold_shortcut],['Send message','Enter'],['New line','Shift+Enter']].filter(([label])=>!needle||label.toLowerCase().includes(needle));
    return <div className="t3s-page">
      <Scope/>
      <Section title={window.VellumI18n.t("Keybindings")}>
        <div className="t3s-row t3s-key-search"><label className="t3s-search wide"><Ic n="search" s={13}/><input type="search" aria-label={window.VellumI18n.t("Search keybindings")} placeholder={window.VellumI18n.t("Search keybindings")} value={query} onChange={event=>setQuery(event.target.value)}/></label>
          <Button icon="plus" onClick={later}><T>Add keybinding</T></Button></div>
        <Row title={window.VellumI18n.t("Number keys")} note={'Ctrl+1–9 switches '+(numberPrimary==='tabs'?'browser tabs':'sidebar chats')+'; Alt+1–9 switches '+(numberPrimary==='tabs'?'sidebar chats':'browser tabs')+'. 1–8 pick a position and 9 the last item.'}>
          <Select label={window.VellumI18n.t("Number shortcut preference")} value={numberPrimary} width={180} disabled={!onNumberPrimary} options={[['tabs','Tabs primary'],['chats','Chats primary']]} onChange={value=>onNumberPrimary?.(value)}/>
        </Row>
      </Section>
      {!registry&&<p className="t3s-section-note"><T>Loading shortcuts…</T></p>}
      {groups.map(group=><Section key={group} title={group}><div className="t3s-keys">{entries.filter(entry=>entry.group===group).map(entry=><Row key={entry.id} title={entry.label} note={<><T>When</T> <code className="t3s-when">{entry.scope==='browser'?'browserFocus':'always'}</code></>}>
        {entry.keys.map(key=><Keys key={key} text={registry.displayKey(key)}/>)}</Row>)}</div></Section>)}
      {editing.length>0&&<Section title={window.VellumI18n.t("Dictation and editing")}><div className="t3s-keys">{editing.map(([label,key])=><Row key={label} title={label}>{key?<Keys text={key}/>:<span className="t3s-at"><T>Not assigned</T></span>}</Row>)}</div></Section>}
      {registry&&!needle&&registry.unavailable?.length>0&&<Section title={window.VellumI18n.t("Not available yet")}><div className="t3s-keys">{registry.unavailable.map(item=><Row key={item.label} title={item.label} note={item.reason}/>)}</div></Section>}
      {registry&&needle&&!entries.length&&!editing.length&&<p className="t3s-section-note" role="status"><T>No keybindings match.</T></p>}
      <p className="t3s-section-note"><T>Press Ctrl + / anytime to bring this up.</T></p>
    </div>;
  }

  // ---- SnapShots: capture a window into the current draft, after T3 Code's SnapShots page ----
  const SOUNDS=[['whoosh','Whoosh (Default)'],['shutter','Shutter'],['click','Click'],['none','None']];
  function SnapShots(){
    const {prefs,set,toggle,choose}=useBind();
    const [recording,setRecording]=useState(false);
    useEffect(()=>{
      if(!recording)return;
      const key=event=>{
        if(['Control','Shift','Alt','Meta'].includes(event.key))return;
        event.preventDefault();event.stopPropagation();
        if(event.key==='Escape'){setRecording(false);return;}
        const parts=[event.ctrlKey&&'Ctrl',event.altKey&&'Alt',event.shiftKey&&'Shift',event.metaKey&&'Win',event.key.length===1?event.key.toUpperCase():event.key].filter(Boolean);
        set({snapShortcut:parts.join('+')});setRecording(false);
      };
      window.addEventListener('keydown',key,true);
      return()=>window.removeEventListener('keydown',key,true);
    },[recording]);
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("SnapShots")}>
        {toggle('snapshots','SnapShots',<><T>Capture a window and attach it to your current draft.</T><br/>{window.VellumI18n.t(prefs.snapShortcut?'Shortcut saved':'No shortcut set')}</>)}
        {toggle('snapAppText','Include app text','Include text and controls when the app makes them available.')}
        <Row title={window.VellumI18n.t("Capture shortcut")} note={<><T>Capture the window you’re using without switching apps.</T><br/>{window.VellumI18n.t(recording?'Press the new shortcut. Esc cancels.':prefs.snapShortcut?'Shortcut saved.':'No shortcut set.')}</>}>
          <button type="button" className={'t3s-shortcut'+(recording?' recording':'')} aria-label={'Capture shortcut'+(prefs.snapShortcut?': '+prefs.snapShortcut:'')} onClick={()=>setRecording(!recording)}>
            {recording?<span><T>Recording…</T></span>:prefs.snapShortcut?<Keys text={prefs.snapShortcut}/>:<span><T>Set shortcut</T></span>}</button>
        </Row>
        {choose('snapSound','Capture sound','Choose the sound played when capture starts.',SOUNDS,190)}
        {toggle('snapFlash','Capture flash','Show a gentle cue on the captured window.')}
        {toggle('snapAnimations','Capture animations','Animate captured windows into your draft.')}
      </Section>
    </div>;
  }

  // "Applying settings for [All projects] across [All environments]" above a page, like T3 Code.
  // Choices are kept per device for now; the environment list is this computer until remote environments arrive.
  const ENVIRONMENTS=[{value:'',label:'All environments'},{value:'local',label:'This computer'}];
  function ScopeBar({project,projects=[],onProject,children}){
    const [prefs,set]=usePrefs();
    return <div className="t3s-scope"><span><T>Applying settings for</T></span>
      <Select label={window.VellumI18n.t("Applying settings for")} value={projects.some(item=>item.path===project)?project:''} width={300} options={[{value:'',label:'All folders'},...projects.map(item=>({value:item.path,label:item.name,sub:item.path}))]} onChange={onProject}/>
      <span><T>across</T></span>
      <Select label={window.VellumI18n.t("Across environments")} value={prefs.environmentScope||''} width={200} options={ENVIRONMENTS} onChange={environmentScope=>set({environmentScope})}/>
      {children}</div>;
  }
  function Scope(){
    const [prefs,set]=usePrefs(),parts=window.VellumUI.githubParts,{data}=parts?.useProjects?parts.useProjects():{data:null};
    return <ScopeBar project={prefs.scope} projects={data?.projects||[]} onProject={scope=>set({scope})}/>;
  }
  // A brand tile for services Vellum has no logo for yet.
  const Tile=({text,color})=><span className="t3s-tile" style={{background:color}} aria-hidden="true">{text}</span>;
  const Off=({on})=>on?null:<span className="t3s-off"><T>Off</T></span>;

  // ---- Projects ----
  function Projects(){
    const {prefs,set}=useBind();
    const parts=window.VellumUI.githubParts,{data,error}=parts?.useProjects?parts.useProjects():{data:null,error:''};
    const pins=prefs.projectPins||[],projects=[...(data?.projects||[])].sort((a,b)=>pins.includes(b.path)-pins.includes(a.path));
    const actions=prefs.projectActions||[];
    const setAction=(index,patch)=>set({projectActions:actions.map((item,i)=>i===index?{...item,...patch}:item)});
    return <div className="t3s-page">
      <Scope/>
      <Section title={window.VellumI18n.t("Actions")}>
        <Row title={window.VellumI18n.t("Actions")} note={window.VellumI18n.t("Commands that run in this folder’s checkout or its worktree, with optional shortcuts.")}><Button icon="plus" kind="small" disabled={actions.length>=8} onClick={()=>set({projectActions:[...actions,{name:'',command:''}]})}><T>Add action</T></Button></Row>
        {!actions.length&&<div className="t3s-row t3s-plain"><T>No actions configured.</T></div>}
        {actions.map((action,index)=><div className="t3s-row t3s-action" key={index}>
          <span className="t3s-item-icon"><Ic n="play" s={12}/></span>
          <Input label={window.VellumI18n.t("Action name")} value={action.name} placeholder={window.VellumI18n.t("Name")} width={170} onSave={name=>setAction(index,{name})}/>
          <Input label={window.VellumI18n.t("Command")} value={action.command} placeholder={window.VellumI18n.t("npm run dev")} onSave={command=>setAction(index,{command})}/>
          <button type="button" className="t3s-reset" aria-label={window.VellumI18n.t("Remove this action")} onClick={()=>set({projectActions:actions.filter((_,i)=>i!==index)})}><Ic n="x" s={13}/></button>
        </div>)}
      </Section>
      <section className="t3s-section" aria-label={window.VellumI18n.t("Folders")}>
        <p className="t3s-section-note t3s-lead"><T>Choose a folder to manage its name, icon, checkouts and actions.</T></p>
        <div className="t3s-card">
          {!data&&!error&&<div className="t3s-row t3s-plain"><T>Loading folders…</T></div>}
          {error&&<div className="t3s-row t3s-plain"><T>Folders could not be loaded.</T> {error}</div>}
          {data&&!projects.length&&<div className="t3s-row t3s-plain"><T>No folders yet. Add one from the sidebar.</T></div>}
          {projects.map(project=>{const pinned=pins.includes(project.path);return <div className="t3s-row t3s-item t3s-project" key={project.path}>
            <span className="t3s-glyph"><Ic n={project.repo?'git':'folder'} s={15}/></span>
            <div className="t3s-row-t"><b>{project.name}</b><p className="t3s-clip">{project.path}</p></div>
            <div className="t3s-row-c"><button type="button" className={'t3s-pin'+(pinned?' on':'')} aria-pressed={pinned} aria-label={(pinned?'Unpin ':'Pin ')+project.name} title={pinned?'Unpin':'Pin'} onClick={()=>set({projectPins:pinned?pins.filter(path=>path!==project.path):[...pins,project.path]})}><Ic n="pin" s={13}/></button><span className="t3s-chev"><Ic n="chev" s={14}/></span></div>
          </div>;})}
        </div>
      </section>
    </div>;
  }

  // ---- Source control & issues ----
  const HOSTS=[
    {id:'github',name:'GitHub',tile:['GH','#24292f'],note:'Pull requests, issues, and branches for your repositories.',ready:true},
    {id:'gitlab',name:'GitLab',tile:['GL','#e24329'],note:'Not available on this computer: install the GitLab command-line tool (glab), then run glab auth login.'},
    {id:'bitbucket',name:'Bitbucket',tile:['B','#2684ff'],note:'Available. Add a Bitbucket token to list pull requests.',badge:'Not authenticated'},
    {id:'azure',name:'Azure DevOps',tile:['A','#0078d4'],note:'Not available on this computer: install the Azure command-line tools (az), then add the azure-devops extension.'},
    {id:'forgejo',name:'Forgejo / Gitea',tile:['F','#d1531d'],note:'Not available on this computer: install fj or tea, then sign in to your server.'},
  ];
  const TRACKERS=[{id:'linear',name:'Linear',tile:['L','#5e6ad2'],note:'Not connected. Add your personal API key to list its issues.'},{id:'jira',name:'Jira',tile:['J','#2684ff'],note:'Not connected. Add your API token to list its issues.'}];
  function SourceControl({models=[]}){
    const {prefs,set,toggle,choose,reset}=useBind();
    const hosts=prefs.scHosts||{github:true},vcs=prefs.scGit!==false;
    const modelOptions=[{value:'',label:'Text generation model'},...models.map(model=>({value:model.id,label:model.label||model.id}))];
    return <div className="t3s-page">
      <Scope/>
      <Section title={window.VellumI18n.t("Repositories")}>
        {toggle('autoPull','Automatically pull','Keeps the default branch current when the checkout has no local changes or commits. Folders can override it.')}
        {toggle('removeCredits','Remove agent credits when merging','Remove recognized agent credit lines from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge.')}
        {choose('mergeMethod','Default merge method','Pull requests start with this method. Last selected reuses whatever you chose most recently on this device.',[['last','Last selected'],['squash','Squash and merge'],['merge','Create a merge commit'],['rebase','Rebase and merge']],200)}
      </Section>
      <Section title={window.VellumI18n.t("Version Control")}>
        <Row title={<><Tile text="G" color="#f05133"/><T>Git</T><code className="t3s-ver">git</code></>} note={window.VellumI18n.t("Available")}><Switch on={vcs} label={window.VellumI18n.t("Git")} onChange={on=>set({scGit:on})}/></Row>
        <Row title={<><Tile text="jj" color="#3a7bd5"/><T>Jujutsu</T></>} badge="Coming soon" note={window.VellumI18n.t("Support for Jujutsu is coming soon.")}/>
      </Section>
      <Section title={window.VellumI18n.t("Source control providers")}>
        {HOSTS.map(host=><div className="t3s-row t3s-item" key={host.id}>
          <div className="t3s-row-t"><div className="t3s-row-h"><Tile text={host.tile[0]} color={host.tile[1]}/><b>{host.name}</b>{host.badge&&<span className="t3s-badge muted">{window.VellumI18n.t(host.badge)}</span>}</div><p>{window.VellumI18n.t(host.id==='github'?(hosts.github?'Signed in with the GitHub connection under Plugins.':'Off. Turn on to use GitHub pull requests and issues.'):host.note)}</p></div>
          <div className="t3s-row-c">{host.ready&&<span className="t3s-chev down"><window.VellumUI.AppIcon name="ChevronDown" size={13}/></span>}<Switch on={!!hosts[host.id]} label={host.name} onChange={on=>set({scHosts:{...hosts,[host.id]:on}})}/></div></div>)}
      </Section>
      <Section title={window.VellumI18n.t("Issue trackers")}>
        {TRACKERS.map(tracker=><div className="t3s-row t3s-item" key={tracker.id}>
          <div className="t3s-row-t"><div className="t3s-row-h"><Tile text={tracker.tile[0]} color={tracker.tile[1]}/><b>{tracker.name}</b></div><p>{window.VellumI18n.t(tracker.note)}</p></div>
          <div className="t3s-row-c"><span className="t3s-chev down"><window.VellumUI.AppIcon name="ChevronDown" size={13}/></span></div></div>)}
      </Section>
      <Section title={window.VellumI18n.t("Commits & pull requests")}>
        {choose('prTemplates','Commit and pull request writing','Commit messages and pull request titles and descriptions match each repository’s history.',[[true,'Repository conventions'],[false,'Plain defaults']],220)}
        {toggle('reviewGuides','Review guides (beta)','Add a Guide tab to pull requests. An agent explains the changes and points out decisions that need review.')}
        {prefs.reviewGuides&&<Row stack title={window.VellumI18n.t("Review guide instructions")} note={window.VellumI18n.t("What to show first, dwell on, or skip. The guide’s format stays the same.")} reset={window.VellumI18n.t("Reset review guide instructions to default")} onReset={reset('reviewInstructions')}>
          <Input area label={window.VellumI18n.t("Review guide instructions")} value={prefs.reviewInstructions} maxLength={600} placeholder={window.VellumI18n.t("Show service interfaces before implementations. Skip test files unless they change behavior.")} onSave={reviewInstructions=>set({reviewInstructions})}/>
        </Row>}
        <Folded>
          <Row title={window.VellumI18n.t("Source control writer model")} note={window.VellumI18n.t("Model for commit messages, pull request text, and branch names. When off, Vellum uses the text generation model from Threads.")} reset={window.VellumI18n.t("Reset writer model to default")} onReset={reset('separateWriter')}>
            {prefs.separateWriter&&<Select label={window.VellumI18n.t("Source control writer model")} value={prefs.writerModel} width={260} options={modelOptions} onChange={writerModel=>set({writerModel})}/>}
            <Switch on={prefs.separateWriter} label={window.VellumI18n.t("Use a separate source control writer model")} onChange={separateWriter=>set({separateWriter})}/>
          </Row>
          <Row stack title={window.VellumI18n.t("Commit and pull request instructions")} note={window.VellumI18n.t("Added to what the model is asked when it writes commit messages and pull requests.")} reset={window.VellumI18n.t("Reset commit and pull request instructions to default")} onReset={reset('writerInstructions')}>
            <Input area label={window.VellumI18n.t("Commit and pull request instructions")} value={prefs.writerInstructions} maxLength={600} placeholder={window.VellumI18n.t("Keep commit subjects under 60 characters. Keep pull request descriptions short and plain.")} onSave={writerInstructions=>set({writerInstructions})}/>
          </Row>
        </Folded>
      </Section>
    </div>;
  }

  // ---- Worktrees ----
  function Worktrees(){
    const {prefs,set,toggle,choose,reset}=useBind();
    const days=(key,title,note)=><Row title={title} note={note} reset={'Reset '+title.toLowerCase()+' to default'} onReset={reset(key)}>
      {prefs[key]>0&&<Stepper label={title} value={prefs[key]} min={1} max={365} unit=" d" onChange={value=>set({[key]:value})}/>}<Off on={prefs[key]>0}/><Switch on={prefs[key]>0} label={title} onChange={on=>set({[key]:on?30:0})}/></Row>;
    return <div className="t3s-page">
      <Scope/>
      <Section title={window.VellumI18n.t("Creation")}>
        <Row title={window.VellumI18n.t("Worktree location")} note={window.VellumI18n.t("Folder where new worktrees are created, on any drive, such as D:\\worktrees. Existing worktrees stay where they are. Leave empty to use Vellum’s folder.")} reset={window.VellumI18n.t("Reset worktree location to default")} onReset={reset('worktreeLocation')}>
          <Input label={window.VellumI18n.t("Worktree location")} value={prefs.worktreeLocation} placeholder={window.VellumI18n.t("Default")} width={200} onSave={worktreeLocation=>set({worktreeLocation})}/>
        </Row>
        {toggle('startFromRemote','Start from remote','Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.')}
        <Folded>{toggle('submodules','Submodules','Check out submodules in new worktrees.')}</Folded>
      </Section>
      <Section title={window.VellumI18n.t("Branches")}>
        {choose('branchNaming','Worktree branch naming','Choose how new worktree branches are named from your first message.',[['model','Model chooses a prefix'],['prefix','Static prefix'],['custom','Custom instructions']],200)}
        {prefs.branchNaming==='prefix'&&<Row title={window.VellumI18n.t("Branch prefix")} note={window.VellumI18n.t("For example, vellum or vellum/ produces vellum/add-search. Leave empty for no prefix.")} reset={window.VellumI18n.t("Reset branch prefix to default")} onReset={reset('branchPrefix')}>
          <Input label={window.VellumI18n.t("Branch prefix")} value={prefs.branchPrefix} placeholder={window.VellumI18n.t("No prefix")} width={200} onSave={branchPrefix=>set({branchPrefix})}/>
        </Row>}
        {prefs.branchNaming==='custom'&&<Row stack title={window.VellumI18n.t("Branch naming instructions")} note={window.VellumI18n.t("Appended to the naming prompt. The model returns the complete branch name; no prefix or suffix is added.")} reset={window.VellumI18n.t("Reset branch naming instructions to default")} onReset={reset('branchInstructions')}>
          <Input area label={window.VellumI18n.t("Branch naming instructions")} value={prefs.branchInstructions} maxLength={300} placeholder={window.VellumI18n.t("Use your initials followed by the issue ID and a short description.")} onSave={branchInstructions=>set({branchInstructions})}/>
        </Row>}
      </Section>
      <Section title={window.VellumI18n.t("Cleanup")}>
        {toggle('cleanupDeleted','Delete worktrees with deleted threads','Remove unused worktrees when active or archived threads are deleted. Worktrees with local changes are kept.')}
        {toggle('cleanupMerged','Delete merged worktrees','Remove worktrees whose pull request is merged and whose commits are included in the default branch.')}
        {days('cleanupInactiveDays','Delete inactive worktrees','Remove worktrees after their threads have been inactive for this many days. Branches and thread history are kept.')}
      </Section>
    </div>;
  }

  // ---- Maintenance ----
  function Maintenance(){
    const {prefs,set,toggle,choose,reset}=useBind();
    const [cleared,setCleared]=useState(false);
    const days=(key,title,note)=><Row title={title} note={note} reset={'Reset '+title.toLowerCase()+' to default'} onReset={reset(key)}>
      {prefs[key]>0&&<Stepper label={title} value={prefs[key]} min={1} max={365} unit=" d" onChange={value=>set({[key]:value})}/>}<Off on={prefs[key]>0}/><Switch on={prefs[key]>0} label={title} onChange={on=>set({[key]:on?30:0})}/></Row>;
    return <div className="t3s-page">
      <Scope/>
      <Section title={window.VellumI18n.t("Updates")}>
        {toggle('providerUpdates','Provider update checks','Check installed provider apps for newer available versions and fetch model catalog updates. When off, new models may not appear.')}
        {toggle('continueAfterRestart','Continue threads after restarts','Automatically resume interrupted threads after an update, crash, or restart of this computer.')}
      </Section>
      <Section title={window.VellumI18n.t("Background activity")}>
        {choose('backgroundActivity','Background activity','Pauses probes for idle clients, locked screens, or low power mode.',[['performance','Performance'],['balanced','Balanced'],['battery','Battery saver']],180)}
        {toggle('keepAwake','Keep awake while agents work','Stop the computer from going to sleep while agents are working, and let it sleep once they finish. Closing a laptop lid still puts it to sleep.')}
      </Section>
      <Section title={window.VellumI18n.t("Artifacts and logs")}>
        {days('artifactDays','Delete old browser artifacts','Delete saved browser captures after this many days. Older capture links will no longer open.')}
        {days('logDays','Delete old rotated logs','Delete inactive rotated log files after this many days. Current logs are kept.')}
      </Section>
      <Section title={window.VellumI18n.t("Cleanup")}>
        <Row title={window.VellumI18n.t("Delete now")} note={window.VellumI18n.t(cleared?'Old artifacts and logs were cleared.':prefs.artifactDays>0||prefs.logDays>0?'Run the cleanup rules above now.':'Turn on a cleanup rule to use this.')}><Button kind="small" disabled={cleared||!(prefs.artifactDays>0||prefs.logDays>0)} onClick={()=>{setCleared(true);later();}}><T>Delete now</T></Button></Row>
      </Section>
    </div>;
  }

  // ---- Labs ----
  function Labs({suggestNextPrompt=false,onDeviceSettings}){
    const {toggle,choose}=useBind();
    const writer=(window.VellumUI.useThreadPrefs?.()||{}).titleWriter||'model';
    const accept=window.VellumComposer?.nextPrompt?.touchFirst()?'Space':'Tab';
    const save=on=>onDeviceSettings?.({suggest_next_prompt:on});
    const cost=writer==='words'?'Suggestions stay off while the text generation model in Threads is set to Key words, no model.'
      :writer==='local'?'Each one is an extra request to your local text generation model.'
      :'Each one is an extra request to the text generation model chosen in Threads. A cloud model gets the recent exchange with personal details masked, and only under Protect for me.';
    return <div className="t3s-page">
      <Scope/>
      <Section title={window.VellumI18n.t("Beta")}>
        {toggle('labGroupSidebar','Boring sidebar (group by project)','Group sidebar threads into project folders. Pinned threads stay on top, and Snoozed and Settled stay below the folders.')}
        {toggle('labTwoLineRows','Two-line folder rows','Show folder threads on two lines: the title, then the details you choose under Appearance.')}
        {toggle('labWorkflows','Workflows','Run multi-step workflows from files in Vellum’s workflows folder. Open them from the command palette. While off, nothing in that folder runs.')}
        <Row title={window.VellumI18n.t("Suggest next prompt")} note={'Show a predicted next message in the empty composer after a turn. '+accept+' uses it. '+cost} reset={window.VellumI18n.t("Reset suggest next prompt to default")} onReset={suggestNextPrompt?()=>save(false):null}>
          <Switch on={suggestNextPrompt} label={window.VellumI18n.t("Suggest next prompt")} disabled={!onDeviceSettings} onChange={save}/>
        </Row>
        {toggle('labFastCheckout','Fast worktree checkout','Make new worktrees from a cached checkout instead of writing every file. Turning it off deletes the cache.')}
        {choose('labAgentFeedback','Agent feedback','Agents send no feedback to the Vellum team.',[['off','Off'],['ask','Ask first'],['on','On']],180)}
      </Section>
    </div>;
  }

  // ---- About ----
  function About(){
    const {choose,sectionReset}=useBind();
    const updates=window.VellumDesktop?.updates;
    const [state,setState]=useState(null),[checking,setChecking]=useState(false);
    useEffect(()=>{if(!updates)return;let live=true;updates.get?.().then(next=>{if(live)setState(next);}).catch(()=>{});const stop=updates.subscribe?.(next=>setState(next));return()=>{live=false;stop?.();};},[updates]);
    const version=state?.current||state?.current_version||window.VellumDesktop?.version||'Web preview';
    const install=()=>updates?.install?.().then(next=>next&&setState(next)).catch(()=>{});
    const status=state?.status;
    const pending=['ready','installing','failed'].includes(status)||!!state?.available&&state.available!==state.current;
    const check=()=>{if(!updates?.check){later();return;}setChecking(true);updates.check().then(setState).catch(()=>{}).finally(()=>setChecking(false));};
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("Vellum")}>
        {pending&&<Row title={window.VellumI18n.t(status==='installing'?'Installing update…':status==='failed'?'Update failed':'Update available')}
          note={status==='installing'?(Number.isFinite(state?.progress)?Math.round(state.progress)+'% · ':'')+window.VellumI18n.t('Vellum restarts on its own when it finishes.'):status==='failed'?(state?.error||window.VellumI18n.t('The update could not be installed.')):window.VellumI18n.t('Version')+' '+(state?.available||'')+' '+window.VellumI18n.t('is ready. Vellum restarts on its own after installing.')}>
          <Button kind="primary" disabled={status==='installing'} onClick={install}>{window.VellumI18n.t(status==='installing'?'Installing…':status==='failed'?'Try again':'Install and restart')}</Button>
        </Row>}
        <Row title={window.VellumI18n.t("Version")} note={window.VellumI18n.t(pending?'The version running now.':'Current version of the application.')}>
          <code className="t3s-version">{version}</code>
          {!pending&&<Button disabled={checking} onClick={check}>{window.VellumI18n.t(checking?'Checking…':'Check for updates')}</Button>}
        </Row>
        {choose('updateTrack','Update track','Stable gets tested releases. Beta gets new features first.',[['stable','Stable'],['beta','Beta']],160)}
      </Section>
      <Section title={window.VellumI18n.t("Legal")}>
        <Row title={window.VellumI18n.t("Privacy")} note={window.VellumI18n.t("Your memory, notes, and keys stay on this computer. Only scrubbed queries reach a model provider.")}><Button icon="out" onClick={later}><T>Privacy policy</T></Button></Row>
        <Row title={window.VellumI18n.t("Open source licenses")} note={window.VellumI18n.t("Notices for dependencies, fonts, and assets used by Vellum.")}><Button icon="out" onClick={later}><T>View licenses</T></Button></Row>
      </Section>
    </div>;
  }

  // ---- Archived threads ----
  function when(chat){
    const at=Date.parse(chat.archived_at||chat.updated_at||chat.created_at||'');
    if(!at)return '';
    const days=Math.floor((Date.now()-at)/86400000);
    return days<1?'today':days===1?'yesterday':days<30?days+' days ago':new Date(at).toLocaleDateString([], {month:'short',day:'numeric',year:'numeric'});
  }
  function Archived({chats=[],onRestore,onDelete,onDeleteAll}){
    const archived=chats.filter(chat=>chat.archived);
    const [confirmAll,setConfirmAll]=useState(false),[deleting,setDeleting]=useState(false),[query,setQuery]=useState('');
    useEffect(()=>{if(!archived.length)setConfirmAll(false);},[archived.length]);
    const shown=archived.filter(chat=>(chat.title||'').toLowerCase().includes(query.trim().toLowerCase()));
    const deleteAll=async()=>{
      if(!confirmAll){setConfirmAll(true);return;}
      setDeleting(true);
      try{await onDeleteAll?.(archived.map(chat=>chat.id));}finally{setDeleting(false);setConfirmAll(false);}
    };
    const action=archived.length>0&&<span className="t3s-head-actions">
      <label className="t3s-search"><input type="search" value={query} placeholder={window.VellumI18n.t("Search archived threads")} aria-label={window.VellumI18n.t("Search archived threads")} onChange={event=>setQuery(event.target.value)}/></label>
      {onDeleteAll&&confirmAll&&!deleting&&<Button onClick={()=>setConfirmAll(false)}><T>Cancel</T></Button>}
      {onDeleteAll&&<Button kind="danger" disabled={deleting} onClick={deleteAll}>{deleting?'Deleting…':confirmAll?'Delete '+archived.length+' threads permanently':'Delete all'}</Button>}
    </span>;
    return <div className="t3s-page">
      <Section title={window.VellumI18n.t("Archived threads")} action={action}>
        {!archived.length&&<div className="t3s-empty"><Ic n="archive" s={18}/><b><T>No archived threads</T></b><span><T>Archived threads will appear here.</T></span></div>}
        {archived.length>0&&!shown.length&&<div className="t3s-empty"><b><T>No archived threads match “</T>{query}”.</b></div>}
        {shown.map(chat=><div className="t3s-row t3s-item" key={chat.id}>
          <span className="t3s-item-icon"><Ic n="archive" s={14}/></span>
          <div className="t3s-row-t"><b>{chat.title||'Untitled thread'}</b>{when(chat)&&<p><T>Archived</T> {when(chat)}</p>}</div>
          <div className="t3s-row-c"><Button icon="restore" onClick={()=>onRestore?.(chat.id)}><T>Restore</T></Button><Button kind="danger" icon="trash" onClick={()=>onDelete?.(chat.id)}><T>Delete</T></Button></div>
        </div>)}
      </Section>
    </div>;
  }

  window.VellumUI=window.VellumUI||{};
  window.VellumUI.T3Set={ScopeBar,Switch,Select,Segmented,Section,Row,Input,Stepper,Button,Range,Pop,ModelChip,EffortChip,TopBar,Crumb,usePrefs,setPrefs,resetFor,generalChanged,GENERAL_DEFAULTS};
  window.VellumUI.T3Pages={Keybindings,SnapShots,General,Appearance,Chat,Diffs,Projects,SourceControl,Worktrees,Maintenance,Labs,About,Archived};
})();
