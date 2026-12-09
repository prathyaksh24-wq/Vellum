/* Presentation over Workspace Layout and the existing browser session owner.
   Tabs and saved layout never live in this hook. Only pending UI/focus work does. */
(function () {
  const {useEffect,useLayoutEffect,useRef,useState}=React;
  const Icon=props=>React.createElement(window.VellumUI.WorkspaceIcon||window.VellumUI.AppIcon,props);
  function useWorkspaceController({routeKey,visible,mode,state,available,openBrowser,hideBrowser,setMode,browserRef,selectTab}) {
    const [pending,setPending]=useState(false),[error,setError]=useState('');
    const trigger=useRef(null),lock=useRef(false),epoch=useRef(0),focusRequest=useRef(null);
    const current=useRef(null);
    current.current={routeKey,visible,mode,state,openBrowser,hideBrowser,setMode,browserRef,selectTab};
    useEffect(()=>{epoch.current++;focusRequest.current=null;setError('');},[routeKey]);
    useLayoutEffect(()=>{
      const request=focusRequest.current;
      if(!request || !visible || request.mode!==mode || request.tabId!==state.active_tab_id)return;
      const frame=requestAnimationFrame(()=>{
        const latest=current.current,focused=document.activeElement;
        focusRequest.current=null;
        if(request.routeKey!==latest.routeKey || !latest.visible || request.mode!==latest.mode || request.tabId!==latest.state.active_tab_id || !document.hasFocus())return;
        // A click in content or another input wins over delayed chrome focus.
        if(focused!==document.body && focused!==request.from && !focused?.closest?.('.workspace-header'))return;
        latest.browserRef.current?.focusAddress();
      });
      return()=>cancelAnimationFrame(frame);
    },[visible,mode,state.active_tab_id,pending]);
    const run=async operation=>{
      if(lock.current)return;
      lock.current=true;setPending(true);setError('');
      const token=++epoch.current,key=current.current.routeKey,from=document.activeElement;
      try{
        const result=await operation();
        if(token!==epoch.current || key!==current.current.routeKey)return;
        if(result?.focus)focusRequest.current={routeKey:key,mode:result.mode,tabId:result.tabId,from};
      }catch(failure){if(token===epoch.current)setError(failure.message || 'Unable to open workspace tabs.');}
      finally{lock.current=false;setPending(false);}
    };
    const show=(nextMode=mode,create=false)=>run(async()=>{
      const result=await current.current.openBrowser({mode:nextMode,newTab:create,throwOnError:true});
      if(!result)return;
      if(!result.running)throw new Error('The embedded browser is unavailable. Check Browser settings.');
      return {focus:true,mode:nextMode,tabId:result.active_tab_id};
    });
    const layout=nextMode=>run(async()=>{
      const receipt=await current.current.setMode(nextMode);
      if(!receipt || receipt.status!=='applied')throw new Error(receipt?.message || 'Workspace layout could not be changed.');
      return {focus:true,mode:nextMode,tabId:current.current.state.active_tab_id};
    });
    const select=tabId=>run(async()=>{
      if(!current.current.state.tabs.some(tab=>tab.id===tabId))return;
      const result=await current.current.openBrowser({mode:current.current.mode,throwOnError:true});
      if(!result)return;
      if(!result.running)throw new Error('The browser session is no longer running.');
      const applied=await current.current.selectTab(tabId);
      if(!applied)throw new Error('The tab could not be selected.');
      return {focus:true,mode:current.current.mode,tabId};
    });
    const hide=async()=>{
      const token=++epoch.current,key=current.current.routeKey;
      focusRequest.current=null;setError('');
      await current.current.hideBrowser();
      requestAnimationFrame(()=>{
        const focused=document.activeElement;
        if(token===epoch.current && key===current.current.routeKey && !current.current.visible && document.hasFocus() &&
          (focused===document.body || focused?.closest?.('.workspace-header,.browser-panel[hidden]')))trigger.current?.focus({preventScroll:true});
      });
    };
    return {available,visible,mode,tabs:state.tabs||[],trigger,pending,error,show,layout,select,hide};
  }
  function WorkspaceTab({tab,active,icon,onSelect,onClose}) {
    const trigger=useRef(null),timer=useRef(null),previewBody=useRef(null);
    const [preview,setPreview]=useState(null),[image,setImage]=useState(''),[phase,setPhase]=useState('closed');
    const showing=useRef(false);
    const dismiss=()=>{
      showing.current=false;clearTimeout(timer.current);setPhase('leaving');
      timer.current=setTimeout(()=>{setPreview(null);setPhase('closed');},200);
    };
    const reveal=()=>{
      clearTimeout(timer.current);showing.current=true;
      timer.current=setTimeout(()=>{
        if(!showing.current||!trigger.current?.isConnected)return;
        const bounds=trigger.current.getBoundingClientRect(),width=Math.min(320,innerWidth-24);
        setImage('');setPreview({left:Math.max(12,Math.min(bounds.left,innerWidth-width-12)),top:Math.min(bounds.bottom+8,Math.max(12,innerHeight-250)),width});setPhase('entering');
      },450);
    };
    useEffect(()=>()=>{clearTimeout(timer.current);},[]);
    useEffect(()=>{if(active)trigger.current?.scrollIntoView?.({block:'nearest',inline:'nearest'});},[active]);
    useEffect(()=>{
      window.dispatchEvent(new Event('vellum:shell-overlay'));
      return()=>{requestAnimationFrame(()=>window.dispatchEvent(new Event('vellum:shell-overlay')));};
    },[!!preview]);
    useEffect(()=>{
      if(!preview)return;
      const close=event=>{if(event.type==='keydown'){if(event.key!=='Escape')return;event.preventDefault();event.stopPropagation();}dismiss();};
      window.addEventListener('resize',close);window.addEventListener('blur',close);document.addEventListener('keydown',close);
      return()=>{window.removeEventListener('resize',close);window.removeEventListener('blur',close);document.removeEventListener('keydown',close);};
    },[!!preview]);
    useLayoutEffect(()=>{
      if(!preview)return;
      let live=true;const cleanups=[];
      const frame=requestAnimationFrame(()=>{if(showing.current)setPhase('open');});
      if(tab.kind==='browser'){
        const target=tab.preview_target_id;
        // Live preview: keep asking for fresh frames (~5 fps) while the card is open, so a
        // playing video (YouTube) plays in the preview instead of freezing on one frame.
        let timer=null;
        const nextFrame=()=>{
          if(!target||!live)return;
          window.VellumDesktop?.browser?.mount({preview_only:true,target_id:target,max_age_ms:150})
            .then(result=>{if(live&&result?.preview)setImage(result.preview);}).catch(()=>{})
            .finally(()=>{if(live)timer=setTimeout(nextFrame,200);});
        };
        nextFrame();
        cleanups.push(()=>clearTimeout(timer));
      }else{
        const source=tab.kind==='main'?document.querySelector('.workspace-split > .main'):[...document.querySelectorAll('[data-workspace-item]')].find(node=>node.dataset.workspaceItem===tab.id);
        if(source&&previewBody.current){
          const copy=source.cloneNode(true),width=source.clientWidth||800,height=source.clientHeight||500;
          copy.removeAttribute('hidden');copy.removeAttribute('inert');copy.removeAttribute('data-workspace-item');
          copy.querySelectorAll('script,iframe,video,audio,object,embed').forEach(node=>node.remove());
          copy.querySelectorAll('[id]').forEach(node=>node.removeAttribute('id'));
          copy.querySelectorAll('input[type=password]').forEach(node=>{node.value='';node.removeAttribute('value');});
          const originals=source.querySelectorAll('canvas');
          copy.querySelectorAll('canvas').forEach((node,index)=>{try{node.getContext('2d').drawImage(originals[index],0,0);}catch{}});
          Object.assign(copy.style,{display:'flex',position:'absolute',inset:'0 auto auto 0',width:width+'px',height:height+'px',transform:'scale('+preview.width/width+')',transformOrigin:'top left',animation:'none',pointerEvents:'none'});
          copy.inert=true;previewBody.current.replaceChildren(copy);
        }
      }
      // Only clear the manual page copy. For browser tabs React owns the <img>; removing
      // it here made React's own removal throw (NotFoundError) and blanked the whole app.
      const manual=tab.kind!=='browser'?previewBody.current:null;
      return()=>{live=false;cleanups.forEach(stop=>stop());cancelAnimationFrame(frame);manual?.replaceChildren();};
    },[preview,tab.id,tab.preview_target_id,tab.url]);
    return <div className={'workspace-view-tab'+(active?' active':'')} data-pending={tab.pending||undefined} onMouseEnter={reveal} onMouseLeave={dismiss}>
      <button ref={trigger} type="button" role="tab" data-workspace-tab={tab.id} aria-selected={active} onFocus={reveal} onBlur={dismiss} onClick={()=>{dismiss();if(!tab.pending)onSelect(tab);}}>{tab.favicon?<img className="workspace-tab-icon" src={tab.favicon} alt=""/>:<Icon name={tab.incognito?'Incognito':icon} size={15}/>}<span>{tab.title}</span></button>
      {onClose&&!tab.pending&&<button type="button" aria-label={'Close '+tab.title} onClick={()=>{dismiss();onClose(tab);}}><Icon name="X" size={13}/></button>}
      {preview&&ReactDOM.createPortal(<aside className="workspace-tab-preview" data-phase={phase} role="tooltip" aria-label={tab.title+' preview'} data-shell-overlay="true" style={preview}><strong>{tab.title}</strong><div className="workspace-tab-preview-body" aria-hidden="true" ref={previewBody}>
        {tab.kind==='browser'&&(image?<img src={image} alt=""/>:<div className="workspace-tab-preview-empty"><Icon name="Globe" size={24}/><span>{tab.title}</span></div>)}
      </div></aside>,document.body)}
    </div>;
  }
  // Click the chat's name to rename it: Enter or clicking away saves, Escape cancels.
  function WorkspaceTitle({title,onRename}) {
    const [draft,setDraft]=React.useState(null),done=React.useRef(false);
    if(!onRename||!title)return <span className="workspace-title">{title}</span>;
    const finish=save=>{if(done.current)return;done.current=true;const value=String(draft||'').trim();setDraft(null);if(save&&value&&value!==title)onRename(value);};
    if(draft===null)return <button type="button" className="workspace-title workspace-title-button" aria-label={'Rename chat '+title} title="Rename chat" onClick={()=>{done.current=false;setDraft(title);}}>{title}</button>;
    return <input className="workspace-title workspace-title-input" aria-label="Chat name" autoFocus value={draft} onFocus={event=>event.target.setSelectionRange(event.target.value.length,event.target.value.length)} onChange={event=>setDraft(event.target.value)}
      onKeyDown={event=>{if(event.nativeEvent.isComposing)return;if(event.key==='Enter'){event.preventDefault();finish(true);}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();finish(false);}}} onBlur={()=>finish(true)}/>;
  }
  function WorkspaceToolbar({controller:c,workspace:w,sidebar,title,titlePrefix=null,conversation,project,sidebarVisible=true,onNewChat,onOpenProject,onDetails,detailsOpen,onOptions,onRename,contextMeter=null,activityOpen=false,onActivity=null}) {
    const full=w.mode==='full'&&w.tabs.length>0;
    const tabIcon=tab=>tab.kind==='chat'?'Chat':['files','directory'].includes(tab.kind)?'Files':tab.kind==='terminal'?'Terminal':tab.kind==='github'?(tab.reference_id==='pull'?'PullRequest':tab.reference_id==='diff'?'Diff':'GitHub'):tab.kind==='integration'?'ConnectApps':tab.kind==='launcher'?'Tabs':'Globe';
    const count=w.tabs.filter(tab=>!(tab.kind==='browser'&&(!tab.url||tab.url==='about:blank'))).length,showRetained=!w.visible&&w.seen!==false&&count>0;
    const fullSideChat=full&&w.visible&&w.tabs.some(tab=>tab.id===w.activeId&&tab.kind==='chat');
    const newTab=<button ref={c.trigger} type="button" className="tbtn workspace-new-tab" aria-label={showRetained?'Show tabs':'New workspace tab'} data-tip={showRetained?'Show tabs':'New tab'} {...pressAction(()=>showRetained?w.reveal():w.open('launcher','split'))}>
      <Icon name={full&&!showRetained?'Plus':showRetained?'Tabs':'PlusSquareAdd'} size={18}/>{showRetained&&<span className="workspace-tab-count" aria-hidden="true">{count>9?'9+':count}</span>}
    </button>;
    const actions=<div className="workspace-header-actions">
      {full&&!fullSideChat&&<><button type="button" className="tbtn" aria-label="Restore split view" data-tip="Restore split view" onClick={()=>w.layout('split')}><Icon name="Restore" size={17}/></button><button type="button" className="tbtn" aria-label="Hide workspace views" onClick={w.hide}><Icon name="X" size={17}/></button></>}
      {conversation&&!fullSideChat&&<>{contextMeter}<button type="button" className="tbtn" aria-label="Chat options" data-tip="Chat options" onClick={onOptions}><Icon name="DotsHorizontal" size={18}/></button>{onActivity&&<button type="button" className="tbtn workspace-activity-toggle" data-tip="Activity" aria-label="Activity" aria-pressed={activityOpen} aria-expanded={activityOpen} aria-controls="activity-panel" onClick={onActivity}>{window.VellumUI.ActivityGlyph?<window.VellumUI.ActivityGlyph name="panel" size={18}/>:<Icon name="Summary" size={18}/>}</button>}<button type="button" className="tbtn workspace-summary-toggle" data-tip="Toggle chat details" data-command="workspace.summary" aria-label="Toggle chat details" aria-pressed={detailsOpen} aria-expanded={detailsOpen} aria-controls="workspace-summary" aria-keyshortcuts="Control+Shift+S Meta+Shift+S" onClick={onDetails}><Icon name="Summary" size={18}/></button></>}
      {!full&&!w.visible&&<>{conversation&&<span className="workspace-control-divider"/>}{newTab}</>}
    </div>;
    return <header className={'workspace-header'+(full?' workspace-unified-tabs':'')} aria-label="Workspace controls">
      {full?<div className="workspace-tabs-group"><div className="workspace-view-tabs" role="tablist" aria-label="Workspace views" onKeyDown={event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        const tabs=[...event.currentTarget.querySelectorAll('[role=tab]')],index=tabs.indexOf(document.activeElement);
        if(index<0)return;event.preventDefault();tabs[event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:tabs.length-1))%tabs.length].focus();
      }}><WorkspaceTab tab={{id:'main',kind:'main',title:title||'Current chat'}} active={!w.visible} icon="Chat" onSelect={w.showMain}/>{w.tabs.map(tab=><WorkspaceTab key={tab.id} tab={tab} active={w.visible&&w.activeId===tab.id} icon={tabIcon(tab)} onSelect={w.select} onClose={w.close}/>)}</div>{showRetained?newTab:<NewTabMenu workspace={w} controller={c} mode="full"/>}</div>:<div className="workspace-header-start">{sidebar}{conversation&&!sidebarVisible&&<button type="button" className="tbtn" aria-label="New chat" data-command="chat.new" onClick={onNewChat}><Icon name="PencilSquare" size={18}/></button>}{conversation&&project&&!sidebarVisible&&!titlePrefix&&<button type="button" className="tbtn workspace-project-context" aria-label={'Project: '+project.name} onClick={()=>onOpenProject(project.id)}><Icon name="Folder" size={17}/></button>}{titlePrefix}<WorkspaceTitle key={conversation?.id||'none'} title={title} onRename={conversation?onRename:undefined}/></div>}
      {full&&<button type="button" className="tbtn" aria-label={w.visible?'Enter split view':'Enter full view'} data-tip={w.visible?'Enter split view':'Enter full view'} onClick={()=>w.layout(w.visible?'split':'full')}><Icon name={w.visible?'Split':'Full'} size={18}/></button>}
      {actions}{(c.error||w.error)&&<div className="workspace-control-error" role="alert">{w.error||c.error}</div>}
    </header>;
  }
  // Act on the primary-button press, not on a full click: a click is dropped
  // when anything re-renders between press and release (tab previews, focus
  // changes), which made "+" need a second click. Keyboard activation (a click
  // with detail 0) still works.
  function pressAction(run){
    return {
      onPointerDown:event=>{if(event.button===0&&event.pointerType!=='touch'){event.preventDefault();run();}},
      onClick:event=>{if(event.detail===0||event.nativeEvent?.pointerType==='touch')run();},
    };
  }
  // "+": choose what to open. It opens on the press, over whatever page is showing.
  function NewTabMenu({workspace:w,controller:c,mode='split'}){
    const [place,setPlace]=useState(null),[modes,setModes]=useState(false);
    const button=useRef(null),menu=useRef(null);
    const close=focus=>{setPlace(null);setModes(false);if(focus)button.current?.focus({preventScroll:true});};
    const show=()=>{
      const bounds=button.current.getBoundingClientRect();
      setModes(false);setPlace({left:Math.max(8,Math.min(bounds.left,innerWidth-208)),top:bounds.bottom+6});
    };
    const tools=place?window.VellumUI.workspaceTools({browserAvailable:w.browserAvailable,terminalAvailable:w.terminalAvailable,directoryAvailable:w.directoryAvailable,open:(kind,reference)=>{close();w.open(kind,mode,reference);}}):[];
    useEffect(()=>{
      const open=()=>show();
      window.addEventListener('vellum:new-tab-menu',open);
      return()=>window.removeEventListener('vellum:new-tab-menu',open);
    },[]);
    useLayoutEffect(()=>{
      window.dispatchEvent(new Event('vellum:shell-overlay'));
      if(!place)return;
      window.VellumDesktop?.browser?.mount?.({focus_chrome:true})?.catch?.(()=>{});
      menu.current?.querySelector('[role=menuitem]')?.focus({preventScroll:true});
      const outside=event=>{if(!menu.current?.contains(event.target)&&!button.current?.contains(event.target))close();};
      const gone=()=>close();
      document.addEventListener('pointerdown',outside,true);window.addEventListener('resize',gone);window.addEventListener('blur',gone);
      return()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('resize',gone);window.removeEventListener('blur',gone);requestAnimationFrame(()=>window.dispatchEvent(new Event('vellum:shell-overlay')));};
    },[place]);
    const keys=event=>{
      const rows=[...menu.current.querySelectorAll('[role=menuitem]')],index=rows.indexOf(document.activeElement);
      if(event.key==='Escape'||event.key==='Tab')close(true);
      else if(event.key==='ArrowDown'||event.key==='ArrowUp')rows[(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.focus();
      else if(event.key==='ArrowRight'&&document.activeElement?.hasAttribute('aria-haspopup')){setModes(true);requestAnimationFrame(()=>menu.current?.querySelector('[data-mode]')?.focus());}
      else if(event.key==='ArrowLeft'&&modes){setModes(false);rows[0]?.focus();}
      else if(event.ctrlKey||event.metaKey||event.altKey)return;
      else {const tool=tools.find(entry=>entry.key===event.key.toUpperCase()&&!entry.disabled);if(!tool)return;tool.open();}
      event.preventDefault();event.stopPropagation();
    };
    return <>
      <button type="button" ref={node=>{button.current=node;if(c?.trigger)c.trigger.current=node;}} className="tbtn workspace-new-tab" aria-label="New workspace tab" aria-haspopup="menu" aria-expanded={!!place} {...pressAction(()=>place?close():show())}><Icon name="Plus" size={18}/></button>
      {place&&ReactDOM.createPortal(<div ref={menu} className="workspace-new-menu" role="menu" aria-label="Open" data-shell-overlay="true" style={place} onKeyDown={keys}>
        {tools.map(tool=><div key={tool.id} className="workspace-new-menu-entry" onPointerEnter={()=>setModes(!!tool.modes?.length)}>
          <button type="button" role="menuitem" tabIndex={-1} disabled={tool.disabled} title={tool.hint||undefined} aria-haspopup={tool.modes?.length?'menu':undefined} aria-expanded={tool.modes?.length?modes:undefined} onClick={tool.open}><Icon name={tool.icon} size={16}/><span>{tool.title}</span><kbd>{tool.key}</kbd>{tool.modes?.length>0&&<Icon name="ChevronRight" size={12}/>}</button>
          {modes&&tool.modes?.length>0&&<div className="workspace-new-menu workspace-new-submenu" data-shell-overlay="true" role="menu" aria-label={'Open '+tool.title} style={{[place.left+376>innerWidth?'right':'left']:'calc(100% - 2px)'}}>{tool.modes.map(entry=><button type="button" role="menuitem" data-mode={entry.id} tabIndex={-1} key={entry.id} onClick={entry.open}><Icon name={entry.icon} size={16}/><span>{entry.title}</span></button>)}</div>}
        </div>)}
      </div>,document.body)}
    </>;
  }
  function WorkspacePaneTabs({workspace:w,controller:c}){
    const tabIcon=tab=>tab.kind==='chat'?'Chat':['files','directory'].includes(tab.kind)?'Files':tab.kind==='terminal'?'Terminal':tab.kind==='github'?(tab.reference_id==='pull'?'PullRequest':tab.reference_id==='diff'?'Diff':'GitHub'):tab.kind==='integration'?'ConnectApps':tab.kind==='launcher'?'Tabs':'Globe';
    const sideChatActive=w.tabs.some(tab=>tab.id===w.activeId&&tab.kind==='chat');
    return <header className="workspace-pane-tabs">
      <div className="workspace-view-tabs" role="tablist" aria-label="Open workspace views">
        {w.tabs.map(tab=><WorkspaceTab key={tab.id} tab={tab} active={w.activeId===tab.id} icon={tabIcon(tab)} onSelect={w.select} onClose={w.close}/>)}
      </div>
      <NewTabMenu workspace={w} controller={c}/>
      {!sideChatActive&&<div className="workspace-pane-actions">
        <button type="button" className="tbtn" aria-label="Enter full view" onClick={()=>w.layout('full')}><Icon name="Full" size={16}/></button>
        <button type="button" className="tbtn" aria-label="Hide workspace views" onClick={w.hide}><Icon name="X" size={16}/></button>
      </div>}
    </header>;
  }
  function SummarySection({id,title,rows,chatId,onOpen}){
    const storage='vellum-summary:'+chatId+':'+id;
    const [expanded,setExpanded]=useState(()=>{try{return sessionStorage.getItem(storage)!=='closed';}catch{return true;}}),[all,setAll]=useState(false);
    if(!rows.length)return null;
    const visible=all?rows:rows.slice(0,6);
    return <section className="workspace-summary-section"><button type="button" className="workspace-summary-section-title" aria-expanded={expanded} onClick={()=>{const next=!expanded;setExpanded(next);try{sessionStorage.setItem(storage,next?'open':'closed');}catch{}}}><Icon name={expanded?'ChevronDown':'ChevronRight'} size={12}/><span>{title}</span><small>{rows.length}</small></button>
      {expanded&&<div className="workspace-summary-section-rows">{visible.map(row=><button type="button" className="workspace-resource-row" key={row.id} onClick={()=>onOpen(row)} title={row.label} data-status={row.status}>
        <span className="workspace-resource-icon"><Icon name={row.icon||'FileDocument'} size={17}/></span><span className="workspace-resource-copy"><span>{row.label}</span>{row.meta&&<small>{String(row.meta).replace(/_/g,' ')}</small>}</span><Icon name={row.kind==='url'?'ExternalLink':'ChevronRight'} size={12}/>
      </button>)}{rows.length>6&&<button type="button" className="workspace-summary-view-all" onClick={()=>setAll(!all)}>{all?'Show less':'View all '+rows.length}</button>}</div>}
    </section>;
  }
  function WorkspaceDetails({chat,activity,pinned,onPin,onClose,resources,onOpen,tabsVisible=false,card=null}) {
    const panel=useRef(null),[mode,setMode]=useState('overlay');
    useLayoutEffect(()=>{
      const root=panel.current?.closest('.workspace-content');if(!root)return;
      const measure=()=>{const width=root.clientWidth;setMode(!pinned||tabsVisible||width<1096?'overlay':width<1536?'shift':'gutter');};
      const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(measure);observer?.observe(root);measure();return()=>observer?.disconnect();
    },[pinned,tabsVisible]);
    useEffect(()=>{
      const key=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}};
      const outside=event=>{if(!pinned&&!panel.current?.contains(event.target)&&!event.target.closest?.('.workspace-summary-toggle,[data-card-popup]'))onClose();};
      document.addEventListener('keydown',key);document.addEventListener('pointerdown',outside);
      return()=>{document.removeEventListener('keydown',key);document.removeEventListener('pointerdown',outside);};
    },[pinned,onClose]);
    const sections=resources||window.VellumUI.taskResources(chat),titles={progress:'Progress',outputs:'Outputs',inputs:'Inputs',sources:'Sources',chats:'Side chats',agents:'Subagents',browser:'Browser activity',automations:'Scheduled tasks',environment:'Environment'};
    const hasContent=Object.values(sections).some(rows=>rows.length);
    return <aside ref={panel} id="workspace-summary" className="workspace-details workspace-task-summary" data-mode={mode} data-pinned={pinned} data-ui-reference="chat-details" aria-label="Chat details">
      {card}{!card&&<div className="workspace-details-heading"><h2>Activity</h2><button type="button" className="tbtn" aria-label={pinned?'Unpin details':'Pin details'} aria-pressed={pinned} onClick={onPin}><Icon name="Pin" size={16}/></button><button type="button" className="tbtn" aria-label="Close details" onClick={onClose}><Icon name="X" size={16}/></button></div>}
      {(hasContent||activity)&&<div className="workspace-details-body">{activity&&<div className="workspace-summary-activity"><window.VellumUI.ActivityInspector msg={activity}/></div>}
        {Object.entries(titles).map(([id,title])=><SummarySection key={chat?.id+':'+id} id={id} title={title} rows={sections[id]||[]} chatId={chat?.id||'task'} onOpen={onOpen}/>)}
      </div>}
    </aside>;
  }
  window.VellumUI=Object.assign(window.VellumUI||{}, {useWorkspaceController,WorkspaceToolbar,WorkspacePaneTabs,WorkspaceDetails});
})();
