/* Presentation over App's route, conversation, project and collection owners. */
(function () {
  const {useState,useEffect,useLayoutEffect,useRef,useMemo}=React;
  const Icon=props=><window.VellumUI.AppIcon {...props}/>;
  function useShellOverlay(active){useLayoutEffect(()=>{if(!active)return;window.dispatchEvent(new Event('vellum:shell-overlay'));return()=>requestAnimationFrame(()=>window.dispatchEvent(new Event('vellum:shell-overlay')));},[active]);}
  function ModeSwitcher({mode='vellum',onMode}){
    const [open,setOpen]=useState(false),[position,setPosition]=useState({}),ref=useRef(null),trigger=useRef(null),option=useRef(null),popup=useRef(null);
    useShellOverlay(open);
    useLayoutEffect(()=>{if(!open)return;const rect=trigger.current?.getBoundingClientRect();if(rect)setPosition({left:Math.max(12,Math.min(rect.left,window.innerWidth-276)),top:rect.bottom+6});const close=()=>setOpen(false);window.addEventListener('resize',close);window.addEventListener('scroll',close,true);return()=>{window.removeEventListener('resize',close);window.removeEventListener('scroll',close,true);};},[open]);
    useEffect(()=>{
      if(!open)return;
      option.current?.focus();
      const close=event=>{if(!ref.current?.contains(event.target)&&!popup.current?.contains(event.target)){setOpen(false);}};
      document.addEventListener('pointerdown',close);
      return()=>document.removeEventListener('pointerdown',close);
    },[open]);
    return <div className="shell-mode" ref={ref} onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();}
      if(open&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();option.current?.focus();}
    }}>
      <button ref={trigger} type="button" className="shell-mode-trigger" data-mode={mode} aria-label={(mode==='bots'?'Bots':'Vellum')+' mode'} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}>{mode==='bots'?<span className="shell-mode-bots-ic"><Icon name="Agent" size={18}/></span>:<window.VellumUI.VellumFace animated={false} interactive={false}/>}<span>{mode==='bots'?'Bots':'Vellum'}</span><Icon name="ChevronDown" size={14}/></button>
      {open&&ReactDOM.createPortal(<div ref={popup} className="shell-mode-menu" data-shell-overlay="true" style={position} role="menu" aria-label={window.VellumI18n.t("Vellum modes")}>
        <button ref={mode==='vellum'?option:undefined} type="button" role="menuitemradio" aria-checked={mode==='vellum'} onClick={()=>{setOpen(false);trigger.current?.focus();if(mode!=='vellum')onMode?.('vellum');}}><Icon name="Chat"/><span><strong><T>Vellum</T></strong><small><T>Create, learn, and explore</T></small></span>{mode==='vellum'&&<Icon name="Check" size={15}/>}</button>
        <button ref={mode==='bots'?option:undefined} type="button" role="menuitemradio" aria-checked={mode==='bots'} onClick={()=>{setOpen(false);trigger.current?.focus();if(mode!=='bots')onMode?.('bots');}}><Icon name="Agent"/><span><strong><T>Bots</T></strong><small><T>Your bots, each with its own computer</T></small></span>{mode==='bots'&&<Icon name="Check" size={15}/>}</button>
      </div>,document.body)}
    </div>;
  }
  // Installed-app updates (desktop only). Mirrors the ChatGPT desktop flow: a red
  // download button above the profile when a newer build is ready; clicking it
  // shows "Installing update" with progress, then Vellum restarts into the new build.
  function useAppUpdate(){
    const updates=window.VellumDesktop?.updates;
    const [state,setState]=useState(null);
    useEffect(()=>{
      if(!updates)return;
      let live=true;
      updates.get().then(next=>{if(live)setState(next);}).catch(()=>{});
      const stop=updates.subscribe(next=>setState(next));
      return()=>{live=false;stop?.();};
    },[updates]);
    return [state,()=>updates?.install().then(setState).catch(()=>{})];
  }
  function UpdateInstallDialog({progress}){
    const percent=Number.isFinite(progress)?Math.min(100,Math.max(0,Math.round(progress))):0;
    return ReactDOM.createPortal(<div className="app-update-scrim" data-shell-overlay="true">
      <div className="app-update-dialog" role="dialog" aria-modal="true" aria-labelledby="app-update-title" onKeyDown={event=>{if(event.key==='Escape')event.preventDefault();}}>
        <h2 id="app-update-title"><T>Installing update</T></h2>
        <p><T>Vellum will restart when installation finishes.</T></p>
        <div className="app-update-progress">
          <div className="app-update-track" role="progressbar" aria-label={window.VellumI18n.t("Update progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{width:Math.max(percent,4)+'%'}}/></div>
          <span className="app-update-label">{percent===0?'Preparing…':percent>=100?'Restarting…':percent+'%'}</span>
        </div>
      </div>
    </div>,document.body);
  }
  function UpdateRailButton(){
    const [update,install]=useAppUpdate();
    const status=update?.status;
    if(!['ready','installing','failed'].includes(status))return null;
    const label=status==='installing'?'Installing update':status==='failed'?'Update failed. Click to try again':'Update available';
    return <>
      <button type="button" className="app-rail-button app-rail-update" title={label} data-tip={label} aria-label={label} disabled={status==='installing'} onClick={install}><span className="app-rail-update-badge"><Icon name="Download" size={15}/></span></button>
      {status==='installing'&&<UpdateInstallDialog progress={update.progress}/>}
    </>;
  }
  // Drag to reorder, as in Claude's activity panel: the item lifts and follows the pointer, the others slide
  // out of its way, and on release it settles into its slot. The order is kept.
  const REORDER_EASE='cubic-bezier(.22,1,.36,1)';
  function readDragOrder(key){try{const v=JSON.parse(localStorage.getItem('vellum-cc-'+key));return Array.isArray(v)?v:[];}catch{return [];}}
  function useDragOrder(prefKey,keys,axis='y'){
    const [saved,setSaved]=useState(()=>readDragOrder(prefKey)),[dragging,setDragging]=useState(null);
    const order=useMemo(()=>{const known=saved.filter(k=>keys.includes(k));return [...known,...keys.filter(k=>!known.includes(k))];},[saved,keys.join('|')]);
    const live=useRef(order);live.current=order;
    const flip=useRef(null),drag=useRef(null);
    const nodes=list=>[...list.querySelectorAll(':scope > [data-reorder]')];
    const place=()=>{const d=drag.current;if(!d)return;
      d.el.style.transform='';const r=d.el.getBoundingClientRect();
      const dx=axis==='x'?d.px-d.gx-r.left:0,dy=axis==='y'?d.py-d.gy-r.top:0;
      d.el.style.transform=`translate(${dx}px,${dy}px) scale(1.03)`;};
    // The others slide from where they were to where they are now.
    useLayoutEffect(()=>{const f=flip.current;flip.current=null;if(!f)return;
      nodes(f.list).forEach(el=>{const key=el.dataset.reorder;if(key===drag.current?.key)return;const was=f.rects[key];if(!was)return;
        const now=el.getBoundingClientRect(),dx=was.left-now.left,dy=was.top-now.top;
        if(dx||dy)el.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:240,easing:REORDER_EASE});});
      place();},[order]);
    const handle=key=>({onPointerDown:event=>{
      if(event.button!==0||event.target.closest('input,textarea,[data-no-reorder]'))return;
      const el=event.currentTarget.closest('[data-reorder]'),list=el?.parentElement;if(!list)return;
      const start={x:event.clientX,y:event.clientY};let moved=false;
      const move=ev=>{
        if(!moved){if(Math.hypot(ev.clientX-start.x,ev.clientY-start.y)<5)return;moved=true;
          const r=el.getBoundingClientRect();drag.current={key,el,list,gx:start.x-r.left,gy:start.y-r.top,px:ev.clientX,py:ev.clientY};
          setDragging(key);document.body.classList.add('drag-reordering');}
        const d=drag.current;d.px=ev.clientX;d.py=ev.clientY;
        const pos=axis==='y'?ev.clientY:ev.clientX;
        const others=nodes(list).filter(n=>n.dataset.reorder!==key);
        const before=others.find(n=>{const r=n.getBoundingClientRect();return pos<(axis==='y'?r.top+r.height/2:r.left+r.width/2);});
        const rest=live.current.filter(k=>k!==key);
        let at=before?rest.indexOf(before.dataset.reorder):others.length?rest.indexOf(others[others.length-1].dataset.reorder)+1:rest.length;
        if(at<0)at=rest.length;
        rest.splice(at,0,key);
        if(rest.join('|')!==live.current.join('|')){
          const rects={};others.forEach(n=>{rects[n.dataset.reorder]=n.getBoundingClientRect();});
          flip.current={list,rects};live.current=rest;setSaved(rest);
        } else place();
      };
      const up=()=>{
        window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);
        if(!moved)return;
        const d=drag.current;drag.current=null;
        // Settle: from where the pointer left it into its slot.
        const from=d.el.style.transform;d.el.style.transform='';
        if(from)d.el.animate([{transform:from},{transform:'none'}],{duration:220,easing:REORDER_EASE});
        setDragging(null);document.body.classList.remove('drag-reordering');
        try{localStorage.setItem('vellum-cc-'+prefKey,JSON.stringify(live.current));}catch{}
        // The release is not also a click on the item.
        const stop=e=>{e.stopPropagation();e.preventDefault();};
        window.addEventListener('click',stop,true);setTimeout(()=>window.removeEventListener('click',stop,true),0);
      };
      window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);
    }});
    const item=key=>({'data-reorder':key,'data-reordering':dragging===key?'true':undefined});
    const reset=()=>{setSaved([]);try{localStorage.removeItem('vellum-cc-'+prefKey);}catch{}};
    return {order,handle,item,dragging,reset};
  }
  function NavigationRail({hiddenItems=[],view,contextualView=view,profile,onHome,onNav,onProfile,onSettings,onSearch,onNotifications,youtubeUnread,unread=0,notificationsOpen=false,onToggleSidebar,sidebarVisible,onPreviewSidebar,onLeaveSidebar,onDismissPreview,closedItems=[]}){
    const [more,setMore]=useState(false),[position,setPosition]=useState({}),ref=useRef(null),trigger=useRef(null),popup=useRef(null);
    useShellOverlay(more);
    useEffect(()=>{
      if(!more)return;
      const close=event=>{if(!ref.current?.contains(event.target)&&!popup.current?.contains(event.target))setMore(false);};
      document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);
    },[more]);
    const hidden=new Set(Array.isArray(hiddenItems)?hiddenItems:[]);
    const items=[['chat','Home','Home'],['library','Library','BookOpen'],['music','Music','Music'],['youtube','YouTube','Play'],['scheduled','Scheduled','Calendar'],['apps','Plugins','ConnectApps']].filter(([id])=>!hidden.has(id));
    const rail=useDragOrder('rail-order',[...items.map(([id])=>'nav:'+id),...(closedItems||[]).map(item=>'tray:'+item.id)]);
    return <nav className="app-destination-rail" aria-label={window.VellumI18n.t("App destinations")} onPointerLeave={onLeaveSidebar}>
      <div className="app-rail-destinations">
        <button type="button" className="app-rail-button web-sidebar-toggle" data-command="sidebar.toggle" title={window.VellumI18n.t(sidebarVisible?'Hide sidebar':'Show sidebar')} aria-label={window.VellumI18n.t(sidebarVisible?'Hide sidebar':'Show sidebar')} aria-expanded={sidebarVisible} onClick={onToggleSidebar}><Icon name="SidebarLeft"/></button>
        {rail.order.map(key=>{const [kind,id]=[key.slice(0,key.indexOf(':')),key.slice(key.indexOf(':')+1)];
          if(kind==='nav'){const entry=items.find(row=>row[0]===id);if(!entry)return null;const [,label,icon]=entry;const shown=window.VellumI18n.t(label);return <button key={key} type="button" className="app-rail-button" {...rail.item('nav:'+id)} {...rail.handle('nav:'+id)} data-rail-preview-trigger={id} title={shown} data-command={{chat:'app.home',library:'library.open'}[id]} data-tip={shown} aria-label={shown} aria-current={contextualView===id||id==='chat'&&['project','projects','agent'].includes(view)?'page':undefined} onPointerEnter={()=>onPreviewSidebar?.(id)} onFocus={()=>onPreviewSidebar?.(id)} onPointerLeave={id==='scheduled'?onLeaveSidebar:undefined} onBlur={id==='scheduled'?onLeaveSidebar:undefined} onClick={()=>{onDismissPreview?.();id==='chat'?onHome():onNav(id);}}>{id==='chat'?<window.VellumUI.VellumFace animated={false} interactive={false}/>:<Icon name={icon} size={20}/>}{id==='youtube'&&youtubeUnread&&<span className="app-rail-unread" title={window.VellumI18n.t("New videos")}/>}</button>;}
          const item=sidebarVisible?null:(closedItems||[]).find(row=>row.id===id);if(!item)return null;const shown=window.VellumI18n.t(item.label);return <button key={key} type="button" className="app-rail-button app-rail-closed-item" {...rail.item('tray:'+item.id)} {...rail.handle('tray:'+item.id)} onPointerEnter={()=>onDismissPreview?.()} title={shown} data-tip={shown} aria-label={shown} aria-current={item.current?'page':undefined} onClick={()=>{onDismissPreview?.();item.onClick();}}>{item.icon}</button>;})}
        {/* With the sidebar closed, its tray destinations (projects, library, pull requests, issues) move onto the rail. */}
        
        {/* Plugin entries (sidebar.panellist), for example Analytics when placed in the sidebar. */}
        {window.VellumHarness&&<window.VellumHarness.VellumSlot name="sidebar.panellist" props={{app:{view:contextualView,nav:id=>{onDismissPreview?.();onNav(id);}},compact:true,buttonClass:'app-rail-button',iconSize:20}}/>}
        {!hidden.has('more')&&<div className="app-rail-more" ref={ref} onKeyDown={event=>{
          if(event.key==='Escape'){setMore(false);trigger.current?.focus();}
          if(more&&['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const rows=[...(popup.current?.querySelectorAll('[role=menuitem]')||[])],index=rows.indexOf(document.activeElement);rows[event.key==='Home'?0:event.key==='End'?rows.length-1:index<0?(event.key==='ArrowDown'?0:rows.length-1):(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.focus();}
        }}>
          <button ref={trigger} type="button" className="app-rail-button" title={window.VellumI18n.t("More destinations")} data-tip="More destinations" aria-label={window.VellumI18n.t("More destinations")} aria-expanded={more} aria-haspopup="menu" onClick={()=>{onDismissPreview?.();const box=trigger.current.getBoundingClientRect();setPosition({left:box.right+8,top:Math.max(8,Math.min(box.top,window.innerHeight-218))});setMore(!more);}}><Icon name="DotsHorizontal"/></button>
          {more&&ReactDOM.createPortal(<div ref={popup} style={{...position,position:'fixed'}} role="menu" aria-label={window.VellumI18n.t("More destinations")} className="app-rail-menu" data-shell-overlay="true" onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setMore(false);trigger.current?.focus();}if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const rows=[...popup.current.querySelectorAll('[role=menuitem]')],index=rows.indexOf(document.activeElement);rows[event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.focus();}}}><window.VellumUI.SharedRowBackground className="app-rail-menu-list" activeSelector='[role="menuitem"]:focus'>{[['memory','Memory','MemoryOnRemember']].map(([id,label,icon])=><button key={id} type="button" role="menuitem" data-shared-row="" onClick={()=>{setMore(false);onNav(id);}}><Icon name={icon}/>{window.VellumI18n.t(label)}</button>)}</window.VellumUI.SharedRowBackground></div>,document.body)}
        </div>}
      </div>
      <div className="app-rail-account">
        {!hidden.has('search')&&<button type="button" className="app-rail-button" title={window.VellumI18n.t("Search chats")} data-command="commands.open" aria-label={window.VellumI18n.t("Search chats")} onClick={onSearch}><Icon name="Search"/></button>}
        {!hidden.has('notifications')&&<button type="button" className="app-rail-button" title={window.VellumI18n.t("Notifications")} data-tip="Notifications" data-notification-trigger="" aria-controls="notification-panel" aria-expanded={notificationsOpen} aria-label={unread?`Notifications, ${unread} unread`:'Notifications'} onClick={onNotifications}><Icon name="Bell"/>{unread>0&&<span className="app-rail-unread"/>}</button>}
        <button type="button" className="app-rail-button" title={window.VellumI18n.t("Settings")} data-command="settings.open" aria-label={window.VellumI18n.t("Settings")} onClick={onSettings}><Icon name="SettingsCog"/></button>
        <UpdateRailButton/>
        <button type="button" className="app-rail-avatar" title={profile.displayName||'Account'} data-tip={profile.displayName||'Account'} aria-label={window.VellumI18n.t("Open account menu")} onClick={onProfile}><window.VellumUI.Profile.Avatar profile={profile}/></button>
      </div>
    </nav>;
  }
  const SidebarHoverContext=React.createContext(null);
  function SidebarHoverProvider({children,enabled=true}) {
    const [active,setActive]=useState(null);
    const shown=useRef(null),pending=useRef(null),openTimer=useRef(null),closeTimer=useRef(null),blocked=useRef(null),dragging=useRef(false);
    const allowed=useRef(enabled);allowed.current=enabled;
    const api=useMemo(()=>{
      const cancelClose=()=>{clearTimeout(closeTimer.current);closeTimer.current=null;};
      const cancelOpen=()=>{clearTimeout(openTimer.current);openTimer.current=null;pending.current=null;};
      const hide=()=>{cancelOpen();cancelClose();shown.current=null;setActive(null);};
      const scheduleClose=()=>{if(!closeTimer.current)closeTimer.current=setTimeout(hide,450);};
      return {
        enter(record,event){
          if(!allowed.current||dragging.current||event?.pointerType==='touch'||blocked.current===record.id)return;
          cancelClose();
          if(shown.current?.id===record.id)return;
          if(pending.current?.id===record.id)return;
          cancelOpen();shown.current=null;setActive(null);pending.current=record;
          openTimer.current=setTimeout(()=>{shown.current=record;pending.current=null;setActive(record.id);},240);
        },
        keep(){cancelClose();window.dispatchEvent(new Event('vellum:sidebar-preview-enter'));},
        leave(record,event){
          if(blocked.current===record.id)blocked.current=null;
          if(pending.current?.id===record.id)cancelOpen();
          if(event?.relatedTarget?.closest?.('[data-sidebar-hover]')?.getAttribute('data-sidebar-hover')===record.id){cancelClose();return;}
          if(shown.current?.id===record.id)scheduleClose();
        },
        dismiss(id){if(shown.current?.id===id||pending.current?.id===id){blocked.current=id;hide();}},
        unregister(id){if(shown.current?.id===id||pending.current?.id===id)hide();},
        reset:hide,
        dragStart(){dragging.current=true;hide();},
        dragEnd(){dragging.current=false;},
        press(event){
          const record=shown.current||pending.current;
          if(record&&!record.anchor.current?.contains(event.target)&&!record.popup.current?.contains(event.target))hide();
        },
        pointer(event){
          const record=shown.current;if(!record)return;
          const row=record.anchor.current,card=record.popup.current;
          if(row?.contains(event.target)||card?.contains(event.target)){cancelClose();return;}
          const a=row?.getBoundingClientRect(),b=card?.getBoundingClientRect();
          // Keep the narrow path between the trigger and portal interactive.
          const inGap=a&&b&&event.clientX>=Math.min(a.right,b.right)&&event.clientX<=Math.max(a.left,b.left)&&event.clientY>=Math.min(a.top,b.top)-6&&event.clientY<=Math.max(a.bottom,b.bottom)+6;
          if(inGap){cancelClose();window.dispatchEvent(new Event('vellum:sidebar-preview-enter'));}
          else scheduleClose();
        },
        escape(event){
          const record=shown.current;if(!record||event.key!=='Escape')return;
          event.preventDefault();event.stopPropagation();blocked.current=record.id;
          const restore=record.popup.current?.contains(document.activeElement);hide();
          if(restore)(record.anchor.current?.querySelector('.project-open')||record.anchor.current)?.focus({preventScroll:true});
        },
        destroy(){cancelOpen();cancelClose();}
      };
    },[]);
    useEffect(()=>{if(!enabled)api.reset();},[enabled,api]);
    useEffect(()=>{document.addEventListener('pointermove',api.pointer);document.addEventListener('pointerdown',api.press,true);document.addEventListener('focusin',api.press,true);document.addEventListener('keydown',api.escape,true);document.addEventListener('dragstart',api.dragStart,true);document.addEventListener('dragend',api.dragEnd,true);document.addEventListener('drop',api.dragEnd,true);return()=>{document.removeEventListener('pointermove',api.pointer);document.removeEventListener('pointerdown',api.press,true);document.removeEventListener('focusin',api.press,true);document.removeEventListener('keydown',api.escape,true);document.removeEventListener('dragstart',api.dragStart,true);document.removeEventListener('dragend',api.dragEnd,true);document.removeEventListener('drop',api.dragEnd,true);api.destroy();};},[api]);
    return <SidebarHoverContext.Provider value={{active:enabled?active:null,api}}>{children}</SidebarHoverContext.Provider>;
  }
  function useSidebarHover(id,anchor,disabled=false){
    const context=React.useContext(SidebarHoverContext),popup=useRef(null),instance=React.useId();
    const key=id+':'+instance,record=useMemo(()=>({id:key,anchor,popup}),[key,anchor]);
    useEffect(()=>{if(disabled)context?.api.dismiss(key);},[disabled,key]);
    useEffect(()=>()=>context?.api.unregister(key),[key]);
    return {id:key,open:!disabled&&context?.active===key,popup,
      enter:event=>{if(!disabled)context?.api.enter(record,event);},
      leave:event=>context?.api.leave(record,event),keep:()=>context?.api.keep(),dismiss:()=>context?.api.dismiss(key)};
  }
  function useSidebarCardPosition(anchor,card,onDismiss){
    const [position,setPosition]=useState(null);
    useLayoutEffect(()=>{
      const place=()=>{
        const box=anchor.current?.getBoundingClientRect();if(!box)return;
        const width=Math.min(360,window.innerWidth-24),height=card.current?.offsetHeight||180;
        const left=box.right+8+width<=window.innerWidth-12?box.right+8:Math.max(12,box.left-width-8);
        const topInset=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--desktop-chrome-height'))||0;
        setPosition({left,width,top:Math.max(topInset+8,Math.min(box.top-3,window.innerHeight-height-12))});
      };
      const scroll=event=>{if(!card.current?.contains(event.target))onDismiss?.();};
      place();const observer=new ResizeObserver(place);if(card.current)observer.observe(card.current);if(anchor.current)observer.observe(anchor.current);
      window.addEventListener('resize',place);window.addEventListener('scroll',scroll,true);
      return()=>{observer.disconnect();window.removeEventListener('resize',place);window.removeEventListener('scroll',scroll,true);};
    },[anchor,card]);
    return position||{visibility:'hidden'};
  }

  function SidebarSectionMenu({label,groups}){
    const [open,setOpen]=useState(false),[pos,setPos]=useState({}),anchor=useRef(null),popup=useRef(null);
    useShellOverlay(open);
    useEffect(()=>{if(!open)return;const close=event=>{if(!anchor.current?.contains(event.target)&&!popup.current?.contains(event.target))setOpen(false);};document.addEventListener('pointerdown',close);popup.current?.querySelector('button')?.focus();return()=>document.removeEventListener('pointerdown',close);},[open]);
    const keys=event=>{if(event.key==='Escape'){event.stopPropagation();event.preventDefault();setOpen(false);anchor.current?.focus();}if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const rows=[...popup.current.querySelectorAll('button')],index=rows.indexOf(document.activeElement);rows[event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.focus();}};
    return <><button ref={anchor} type="button" className="tbtn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={()=>{const rect=anchor.current.getBoundingClientRect();setPos({left:Math.max(8,Math.min(rect.left,window.innerWidth-244)),top:Math.max(8,Math.min(rect.bottom+5,window.innerHeight-340))});setOpen(!open);}}><Icon name="DotsHorizontal" size={15}/></button>{open&&ReactDOM.createPortal(<div ref={popup} className="shell-section-menu" role="menu" aria-label={label} data-shell-overlay="true" data-sidebar-overlay="true" style={pos} onKeyDown={keys}>{groups.map(group=><section key={group.label}><h3>{group.label}</h3>{group.options.map(([value,name])=><button key={value} type="button" role="menuitemradio" aria-checked={group.value===value} onClick={()=>{group.onChange(value);setOpen(false);anchor.current?.focus();}}><span>{name}</span>{group.value===value&&<Icon name="Check" size={14}/>}</button>)}</section>)}</div>,document.body)}</>;
  }
  function ProjectHoverCard({project,chats,anchor,hoverId,hoverCardRef,onDismiss,onEnter,onClose,onOpen,onPin,onEdit}){
    const fallback=useRef(null),card=hoverCardRef||fallback,[pendingPin,setPendingPin]=useState(false);
    const position=useSidebarCardPosition(anchor,card,onDismiss);useShellOverlay(true);
    const working=chats.filter(chat=>chatStatus(chat)?.id==='working').length,attention=chats.filter(chat=>['attention','error','unread'].includes(chatStatus(chat)?.id)).length;
    return ReactDOM.createPortal(<aside ref={card} className="shell-chat-card shell-project-card" data-sidebar-hover={hoverId} data-shell-overlay="true" data-sidebar-overlay="true" aria-label={'Project details: '+project.name} style={position} onPointerEnter={onEnter} onPointerLeave={onClose} onFocus={onEnter} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))onClose(event);}}>
      <header className="project-card-header"><button type="button" className="project-card-title" aria-label={'Open project '+project.name} onClick={onOpen}><Icon name="Folder" size={17}/><strong>{project.name}</strong></button><button type="button" className="project-card-pin" aria-label={(project.pinned?'Unpin ':'Pin ')+project.name} aria-pressed={!!project.pinned} disabled={pendingPin||!onPin} onClick={async()=>{if(pendingPin)return;setPendingPin(true);try{await onPin();}finally{setPendingPin(false);onDismiss?.();}}}><Icon name="Pin" size={16}/></button></header>
      <div className="project-card-stat"><Icon name="Chat" size={16}/><span>{chats.length} {chats.length===1?'chat':'chats'}</span></div>
      {(working>0||attention>0)&&<div className="project-card-stat"><Icon name="Bell" size={16}/><span>{[working?working+' working':'',attention?attention+' need attention':''].filter(Boolean).join(' · ')}</span></div>}
      {project.sources?.length>0&&<div className="project-card-source"><Icon name="Folder" size={16}/><span>{project.sources.map(source=>source.name).filter(Boolean).join(', ')||project.sources.length+' sources'}</span></div>}
      <footer className="project-card-footer"><button type="button" onClick={onEdit}><Icon name="SettingsCog" size={16}/><T>Edit project</T></button></footer>
    </aside>,document.body);
  }
  function RailContextPreview({kind,apps,onChoose,Logo,onEnter,onLeave}){
    useShellOverlay(true);
    const plugin=kind==='apps';
    return <aside className="rail-context-preview sidebar" data-shell-overlay="true" data-sidebar-overlay="true" aria-label={plugin?'Plugins preview':'Music preview'} onPointerEnter={onEnter} onPointerLeave={onLeave}><div className="sb-head"><h2>{plugin?'Plugins':'Music'}</h2></div><div className="sb-scroll"><window.VellumUI.SharedRowBackground className="shell-nav-group">{(plugin?[['directory','Plugins','ConnectApps'],['skills','Skills','Grid']]:[['home','Home','Home'],['search','Search','Search'],['playlists','Playlists','Music'],['sources','Sources','ConnectApps']]).map(([id,label,icon])=><button type="button" key={id} className="sb-row" data-shared-row="" onClick={()=>onChoose(kind,id)}><Icon name={icon} size={18}/>{label}</button>)}</window.VellumUI.SharedRowBackground>{plugin&&<section className="shell-library-source"><h3><T>Installed</T></h3>{apps.filter(app=>app.installed!==false).map(app=><button type="button" className="sb-row" key={app.id} onClick={()=>onChoose(kind,'detail',app.id)}><Logo c={app} size={20}/><span className="shell-folder-name">{app.name}</span></button>)}</section>}</div></aside>;
  }

  function chatStatus(chat){
    const messages=chat.messages||[],last=[...messages].reverse().find(item=>item.role==='assistant');
    if(chat.organization?.status==='Follow-up'||last?.requires_approval)return {id:'attention',label:'Needs your attention',icon:'Bell'};
    if(last?.error||last?.responseStatus==='failed')return {id:'error',label:'Error',icon:'InfoCircle'};
    if(messages.some(item=>item.streaming||item.queued))return {id:'working',label:'Working'};
    if(chat.unread)return {id:'unread',label:'Unread'};
    return null;
  }
  // Spinners share one clock: a negative delay places each new spinner at the
  // same point of the 1s rotation, so several running chats turn together.
  function ChatStatus({chat}){const status=chatStatus(chat);const working=status?.id==='working';const phase=useMemo(()=>working?{animationDelay:-(performance.now()%1000)+'ms'}:undefined,[working]);return status?<span className={'shell-chat-status is-'+status.id} style={phase} title={status.label} aria-label={status.label}>{status.icon&&<Icon name={status.icon} size={13}/>}</span>:null;}
  function ChatHoverCard({chat,project,anchor,hoverId,hoverCardRef,onOpen,onClose,onEnter,onDismiss}){
    const fallback=useRef(null),card=hoverCardRef||fallback,position=useSidebarCardPosition(anchor,card,onDismiss);useShellOverlay(true);
    const date=new Date(chat.updated_at||chat.created_at||''),pull=window.VellumUI.useChatPull?.(chat);
    if(pull)return ReactDOM.createPortal(<aside ref={card} className="gh-pull-card" data-sidebar-hover={hoverId} data-sidebar-overlay="true" data-shell-overlay="true" aria-label={window.VellumI18n.t("Pull request")} style={{...position,width:undefined}} onPointerEnter={onEnter} onPointerLeave={onClose} onFocus={onEnter} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))onClose(event);}} onClick={event=>event.stopPropagation()}><window.VellumUI.ChatPullCard pull={pull} onOpen={onDismiss}/></aside>,document.body);
    return ReactDOM.createPortal(<aside ref={card} className="shell-chat-card" data-sidebar-hover={hoverId} data-sidebar-overlay="true" data-shell-overlay="true" aria-label={window.VellumI18n.t("Conversation details")} style={position} onPointerEnter={onEnter} onPointerLeave={onClose} onFocus={onEnter} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))onClose(event);}} onClick={event=>event.stopPropagation()}>
      <strong>{chat.title||'Untitled chat'}</strong><div className="shell-chat-card-meta"><ChatStatus chat={chat}/>{chatStatus(chat)?.label||'Conversation'}{!Number.isNaN(date.getTime())&&<time dateTime={date.toISOString()}>{date.toLocaleDateString(undefined,{month:'short',day:'numeric'})}</time>}</div>
      {(project||chat.organization?.space_label)&&<p><Icon name="Folder" size={15}/>{project?.name||chat.organization.space_label}</p>}{chat.organization?.topic_label&&<p>{chat.organization.topic_label}</p>}
      <button type="button" onClick={onOpen}><T>Open chat</T><Icon name="ArrowRight" size={14}/></button>
    </aside>,document.body);
  }
  function LibrarySidebar({section,onSection,items,projects=[]}){
    return <aside className="sidebar library-navigation" aria-label={window.VellumI18n.t("Library navigation")}>
      <div className="sb-head"><h2><T>Library</T></h2></div>
      <div className="sb-scroll"><div className="shell-nav-group">{[['all','All files','FileDocument'],['favorites','Favorites','Heart'],['images','Images','ImageSquare'],['files','Documents','Folder'],['books','Books','BookOpen'],['trash','Trash','Trash']].map(([id,label,icon])=><button type="button" className={'sb-row'+(section===id?' active':'')} aria-current={section===id?'page':undefined} key={id} onClick={()=>onSection(id)}><span className="sb-ic"><Icon name={icon}/></span><span>{label}</span>{id==='all'&&<small className="space-count">{items.filter(item=>!item.trashed).length}</small>}</button>)}</div>
        <section className="shell-library-source"><h3><T>Project folders</T></h3>{projects.map(project=><button type="button" className={'sb-row'+(section==='project:'+project.id?' active':'')} aria-current={section==='project:'+project.id?'page':undefined} key={project.id} onClick={()=>onSection('project:'+project.id)}><Icon name="Folder" size={16}/><span className="shell-folder-name">{project.name}</span></button>)}{!projects.length&&<p><T>No projects yet.</T></p>}</section>
        <section className="shell-library-source"><h3><T>Sources</T></h3><p><Icon name="Chat" size={15}/><T>Chat attachments</T></p><p><Icon name="FileDocument" size={15}/><T>This session</T></p></section>
      </div>
      <p className="shell-sidebar-note"><T>Files remain on this device. Session uploads and organization reset when Vellum reloads.</T></p>
    </aside>;
  }
  // Read-only projection: chat attachments remain owned by conversations. Session
  // overrides stay in the incumbent collection, never mutate a conversation.
  function libraryItems(collection,chats){
    const rows=new Map();
    for(const chat of chats||[])for(const message of chat.messages||[])for(const [index,file] of (message.attachments||[]).entries()){
      if(file.reference)continue;
      const id='chat-file:'+(file.digest||`${chat.id}:${message.id}:${index}`);
      if(rows.has(id)){const prior=rows.get(id);prior.projectIds=[...new Set([...(prior.projectIds||[]),chat.projectId].filter(Boolean))];}
      if(!rows.has(id))rows.set(id,{id,projectIds:chat.projectId?[chat.projectId]:[],name:file.name||'Attachment',kind:file.kind||'file',size:file.size||'',modified:chat.updated_at||chat.created_at||chat.created||'',source:'chat',chatId:chat.id,chatTitle:chat.title,projectId:chat.projectId,attachment:file});
    }
    for(const item of collection||[]){
      const key=item.attachment?.digest?'chat-file:'+item.attachment.digest:item.id;
      const canonical=rows.get(key);
      if(item.source==='chat'&&!canonical)continue;
      rows.set(key,{...canonical,...item,...(canonical?{attachment:canonical.attachment,chatId:canonical.chatId,chatTitle:canonical.chatTitle,projectIds:canonical.projectIds}:{}),id:key,source:canonical?.source||'session'});
    }
    return [...rows.values()];
  }
  function safeFileUrl(value){
    if(!value)return '';
    try{const url=new URL(value,window.location.href);return ['http:','https:','blob:'].includes(url.protocol)||/^data:(?:image\/|text\/|application\/(?:pdf|json|octet-stream))/.test(value)?url.href:'';}catch{return '';}
  }
  function fileUrl(item){return safeFileUrl(item.attachment?.data_url||item.attachment?.url||item.url);}
  function LibraryWorkspace({items,section,onSection,onUpdate,onUpload,onOpenChat,projects=[],Icon:KindIcon}){
    const [query,setQuery]=useState(''),[mode,setMode]=useState('grid'),[source,setSource]=useState('all'),[sort,setSort]=useState('recent'),[selected,setSelected]=useState([]),[preview,setPreview]=useState(null),[renaming,setRenaming]=useState(null),[draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const input=useRef(null),previewClose=useRef(null),previewTrigger=useRef(null),search=useRef(null);
    useShellOverlay(!!preview);
    const visible=useMemo(()=>items.filter(item=>(section==='trash'?item.trashed:!item.trashed)&&(section!=='favorites'||item.favorite)&&(section!=='images'||item.kind==='image')&&(section!=='files'||item.kind!=='image')&&(!section.startsWith('project:')||(item.folderId?item.folderId===section.slice(8):(item.projectIds||[item.projectId]).includes(section.slice(8))))&&(source==='all'||item.source===source)&&item.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a,b)=>sort==='name'?a.name.localeCompare(b.name):(Date.parse(b.modified)||0)-(Date.parse(a.modified)||0)),[items,section,query,source,sort]);
    useEffect(()=>{setSelected([]);setRenaming(null);},[section,query,source]);
    useEffect(()=>{setSelected(current=>current.filter(id=>items.some(item=>item.id===id)));},[items]);
    useEffect(()=>{if(preview)previewClose.current?.focus();else if(previewTrigger.current?.isConnected)previewTrigger.current.focus({preventScroll:true});},[preview]);
    const chosen=items.filter(item=>selected.includes(item.id));
    const label={all:'All files',favorites:'Favorites',images:'Images',files:'Documents',trash:'Trash'}[section]||(section.startsWith('project:')?projects.find(project=>project.id===section.slice(8))?.name:'')||'All files';
    const update=(rows,patch)=>onUpdate(rows.map(row=>row.id),patch);
    const toggle=id=>setSelected(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id]);
    const download=item=>{const url=fileUrl(item);if(!url)return;const link=document.createElement('a');link.href=url;link.download=item.name;link.rel='noopener';if(/^https?:/.test(url))link.target='_blank';link.click();};
    const rename=()=>{if(draft.trim()&&renaming)onUpdate([renaming],{name:draft.trim()});setRenaming(null);};
    const showPreview=(item,event)=>{previewTrigger.current=event.currentTarget;setPreview(item);};
    const options=item=><div className="library-row-actions">
      <button type="button" title={item.favorite?'Remove favorite':'Add to favorites'} aria-label={(item.favorite?'Unfavorite ':'Favorite ')+item.name} aria-pressed={!!item.favorite} onClick={()=>update([item],{favorite:!item.favorite})}><Icon name="Heart" size={16}/></button>
      <button type="button" title={'Rename '+item.name} aria-label={'Rename '+item.name} onClick={()=>{setRenaming(item.id);setDraft(item.name);}}><Icon name="Edit" size={16}/></button>
      <button type="button" title={item.trashed?'Restore':'Move to trash'} aria-label={(item.trashed?'Restore ':'Move to trash ')+item.name} onClick={()=>update([item],{trashed:!item.trashed})}><Icon name={item.trashed?'ArrowRotateCw':'Trash'} size={16}/></button>
    </div>;
    return <section className="library-workspace" aria-label={window.VellumI18n.t("Library workspace")} onKeyDown={event=>{if(event.key==='Escape'){setPreview(null);setSelected([]);setRenaming(null);}}}>
      <header className="library-browsing-header"><div className="library-heading"><div><span className="library-eyebrow"><T>Library</T></span><h1>{label}</h1></div><button type="button" className="btn" disabled={busy} onClick={()=>input.current?.click()}><Icon name="UploadDocuments" size={16}/>{busy?'Adding files…':'Add files'}</button></div>
        <div className="library-controls"><label className="library-query"><Icon name="Search" size={17}/><input ref={search} aria-label={window.VellumI18n.t("Search library")} placeholder={window.VellumI18n.t("Search your files")} value={query} onChange={event=>setQuery(event.target.value)}/>{query&&<button type="button" aria-label={window.VellumI18n.t("Clear search")} onClick={()=>{setQuery('');search.current?.focus();}}><Icon name="X" size={14}/></button>}</label>
          <window.VellumUI.VSelect sharedLayout className="library-filter-select" ariaLabel={window.VellumI18n.t("Filter by source")} value={source} onValueChange={setSource} options={[{value:'all',label:'All sources'},{value:'chat',label:'Chat attachments'},{value:'session',label:'This session'}]}/>
          <window.VellumUI.VSelect sharedLayout className="library-sort-select" ariaLabel={window.VellumI18n.t("Sort library")} value={sort} onValueChange={setSort} options={[{value:'recent',label:'Recently added'},{value:'name',label:'Name'}]}/>
          <div className="library-view-toggle" role="group" aria-label={window.VellumI18n.t("Library layout")}><button type="button" title={window.VellumI18n.t("Grid view")} aria-label={window.VellumI18n.t("Grid view")} aria-pressed={mode==='grid'} onClick={()=>setMode('grid')}><Icon name="Grid" size={17}/></button><button type="button" title={window.VellumI18n.t("List view")} aria-label={window.VellumI18n.t("List view")} aria-pressed={mode==='list'} onClick={()=>setMode('list')}><Icon name="Menu" size={17}/></button></div>
        </div>
        <div className="library-mobile-sections" role="group" aria-label={window.VellumI18n.t("Library sections")}>{['all','favorites','images','files','trash'].map(id=><button key={id} type="button" aria-pressed={section===id} onClick={()=>onSection(id)}>{{all:'All files',favorites:'Favorites',images:'Images',files:'Documents',trash:'Trash'}[id]}</button>)}</div>
      </header>
      <input hidden ref={input} type="file" multiple onChange={async event=>{const files=[...(event.target.files||[])];event.target.value='';if(!files.length)return;setBusy(true);setError('');try{await onUpload(files);}catch(failure){setError(failure.message||'These files could not be added.');}finally{setBusy(false);}}}/>
      {error&&<p className="library-error" role="alert">{error}</p>}
      <div className="library-results-meta"><span>{visible.length} {visible.length===1?'file':'files'}{query&&` matching “${query}”`}</span>{visible.length>0&&<label><input type="checkbox" aria-label={window.VellumI18n.t("Select all visible files")} checked={visible.every(item=>selected.includes(item.id))} onChange={event=>setSelected(event.target.checked?visible.map(item=>item.id):[])}/><T>Select all</T></label>}</div>
      {chosen.length>0&&<div className="library-selection-bar" role="region" aria-label={window.VellumI18n.t("Selected files")}><strong>{chosen.length} <T>selected</T></strong>{projects.length>0&&<window.VellumUI.VSelect sharedLayout className="library-organize-select" ariaLabel={window.VellumI18n.t("Organize selected files in a project folder for this session")} value="" placeholder={window.VellumI18n.t("Organize…")} options={projects.map(project=>({value:project.id,label:project.name}))} onValueChange={folderId=>update(chosen,{folderId})}/>}<button type="button" onClick={()=>update(chosen,{favorite:true})}><T>Favorite</T></button><button type="button" onClick={()=>{update(chosen,{trashed:section!=='trash'});setSelected([]);}}>{section==='trash'?'Restore':'Move to trash'}</button><button type="button" title={chosen.length!==1?'Select one file to download':!fileUrl(chosen[0])?'This attachment has no downloadable content':undefined} disabled={chosen.length!==1||!fileUrl(chosen[0])} onClick={()=>download(chosen[0])}><T>Download</T></button><button type="button" aria-label={window.VellumI18n.t("Clear selection")} onClick={()=>setSelected([])}><Icon name="X" size={15}/></button></div>}
      <div className={'library-results library-'+mode}>
        {mode==='list'&&visible.length>0&&<div className="library-list-heading"><span/><span><T>Name</T></span><span><T>Source</T></span><span><T>Updated</T></span><span/></div>}
        {visible.map(item=><article key={item.id} className={'library-file'+(selected.includes(item.id)?' selected':'')}>
          <label className="library-select"><input type="checkbox" aria-label={'Select '+item.name} checked={selected.includes(item.id)} onChange={()=>toggle(item.id)}/></label>
          <button type="button" className={'library-file-preview kind-'+item.kind} onClick={event=>showPreview(item,event)} aria-label={'Preview '+item.name}>{item.kind==='image'&&fileUrl(item)?<img loading="lazy" src={fileUrl(item)} alt=""/>:<KindIcon kind={item.kind}/>}</button>
          <div className="library-file-copy">{renaming===item.id?<input className="rename-input" autoFocus aria-label={window.VellumI18n.t("File name")} value={draft} onChange={event=>setDraft(event.target.value)} onBlur={rename} onKeyDown={event=>{if(event.key==='Enter')rename();if(event.key==='Escape'){event.stopPropagation();setRenaming(null);}}}/>:<button type="button" className="library-file-name" title={item.name} onClick={event=>showPreview(item,event)}>{item.name}</button>}<span>{item.size||item.kind}</span></div>
          <span className="library-file-source" title={item.chatTitle||'This session'}>{item.source==='chat'?'Chat attachment':'This session'}</span>
          <time className="library-file-date">{Number.isNaN(Date.parse(item.modified))?item.modified:new Date(item.modified).toLocaleDateString(undefined,{month:'short',day:'numeric'})}</time>{options(item)}
        </article>)}
        {!visible.length&&<div className="library-empty"><Icon name={section==='trash'?'Trash':'FileDocument'} size={32}/><h2>{query?'No matching files':section==='favorites'?'Keep useful files close':section==='trash'?'Trash is empty':'Your files, together'}</h2><p>{query?'Try a different name or source.':section==='favorites'?'Favorite a file to find it here.':section==='trash'?'Files moved here stay out of the main list.':'Attachments from your chats appear here. Add files to use during this session.'}</p>{(query||source!=='all')&&<button type="button" className="btn" onClick={()=>{setQuery('');setSource('all');}}><T>Clear filters</T></button>}</div>}
      </div>
      {preview&&ReactDOM.createPortal(<div className="library-preview-backdrop" data-shell-overlay="true" onClick={()=>setPreview(null)} onKeyDown={event=>{
        if(event.key==='Escape'){event.preventDefault();setPreview(null);}
        if(event.key==='Tab'){const buttons=[...event.currentTarget.querySelectorAll('button:not(:disabled),iframe')],first=buttons[0],last=buttons[buttons.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}
      }}><section className="library-preview-panel" role="dialog" aria-modal="true" aria-label={'Preview '+preview.name} onClick={event=>event.stopPropagation()}><header><h2>{preview.name}</h2><button ref={previewClose} type="button" aria-label={window.VellumI18n.t("Close preview")} onClick={()=>setPreview(null)}><Icon name="X"/></button></header><div className="library-preview-content">{preview.kind==='image'&&fileUrl(preview)?<img src={fileUrl(preview)} alt={preview.name}/>:preview.attachment?.text_content?<pre>{preview.attachment.text_content}</pre>:<div className="library-empty"><KindIcon kind={preview.kind}/><p><T>No inline preview is available for this file.</T></p></div>}</div><footer><span>{preview.size} · {preview.source==='chat'?'Chat attachment':'This session'}</span>{preview.chatId&&<button type="button" className="btn" onClick={()=>{onOpenChat(preview.chatId);setPreview(null);}}><T>Open chat</T></button>}<button type="button" className="btn" disabled={!fileUrl(preview)} onClick={()=>download(preview)}><T>Download</T></button></footer></section></div>,document.body)}
    </section>;
  }
  // Manual sidebar order: saved ids keep their place, anything new goes on top.
  function applySidebarOrder(items,order){
    if(!order||!order.length)return items;
    const place=new Map(order.map((id,index)=>[id,index]));
    return [...items.filter(item=>!place.has(item.id)),...items.filter(item=>place.has(item.id)).sort((a,b)=>place.get(a.id)-place.get(b.id))];
  }
  function moveInSidebarOrder(ids,id,beforeId,afterId){
    const rest=ids.filter(item=>item!==id);
    const before=rest.indexOf(beforeId),after=rest.indexOf(afterId);
    rest.splice(before>=0?before:after>=0?after+1:0,0,id);
    return rest;
  }
  // Pointer dragging for sidebar rows: the row follows the cursor, the other rows
  // part to show where it will land, the list scrolls near its edges and Escape
  // cancels. Lists carry data-drop-zone, chat rows data-drag-chat, project groups
  // data-drag-project, and a project's own row data-drop-project.
  function useSidebarDrag({onDrop,onHoverProject}){
    const [dragging,setDragging]=useState(null),callbacks=useRef({}),stop=useRef(null);
    callbacks.current={onDrop,onHoverProject};
    useEffect(()=>()=>stop.current?.(),[]);
    const start=(event,item)=>{
      if(event.button!==0||event.pointerType==='touch'||event.ctrlKey||event.metaKey||event.target.closest('input,textarea,.chat-dots,.project-disclosure'))return;
      const source=item.kind==='project'?event.currentTarget.closest('[data-drag-project]'):event.currentTarget;
      const scroller=source?.closest('.sb-scroll');if(!scroller)return;
      const origin={x:event.clientX,y:event.clientY},point={...origin};
      const row=event.currentTarget,box=row.getBoundingClientRect(),itemSelector=item.kind==='project'?'[data-drag-project]':'[data-drag-chat]';
      let ghost=null,target=null,frame=0,last=0,hoverTimer=0,height=0;
      const padOf=zone=>zone.querySelector(':scope>.sb-section-collapse>.sb-section-inner')||zone;
      const idOf=node=>node?(item.kind==='project'?node.dataset.dragProject:node.dataset.dragChat):null;
      const clearTarget=()=>{
        clearTimeout(hoverTimer);
        if(target?.gap){target.gap.style.marginTop='';}
        if(target?.pad)target.pad.style.paddingBottom='';
        target?.header?.classList.remove('is-drop-target');
        target=null;
      };
      const inside=(rect,y)=>rect.height>0&&y>=rect.top&&y<rect.bottom;
      const locate=()=>{
        const bounds=scroller.getBoundingClientRect();
        if(point.x<bounds.left-24||point.x>bounds.right+24||point.y<bounds.top-40||point.y>bounds.bottom+24)return null;
        const y=Math.max(bounds.top+1,Math.min(bounds.bottom-1,point.y));
        if(item.kind==='chat'){
          const header=[...scroller.querySelectorAll('[data-drop-project]')].find(node=>inside(node.getBoundingClientRect(),y));
          if(header)return {zone:'project:'+header.dataset.dropProject,header};
        }
        const zones=[...scroller.querySelectorAll('[data-drop-zone]')].filter(node=>(node.dataset.dropZone==='projects')===(item.kind==='project'));
        let zone=zones.find(node=>node.classList.contains('sb-drop-hint')&&inside(node.getBoundingClientRect(),y))||zones.find(node=>node.dataset.dropZone.startsWith('project:')&&inside(node.getBoundingClientRect(),y))
          ||zones.find(node=>!node.dataset.dropZone.startsWith('project:')&&inside(node.getBoundingClientRect(),y));
        // Empty space under the last list belongs to Recents.
        if(!zone&&item.kind==='chat'){const recents=zones.find(node=>node.dataset.dropZone==='recents');if(recents&&y>=recents.getBoundingClientRect().top)zone=recents;}
        if(!zone)return null;
        if(zone.classList.contains('sb-drop-hint'))return {zone:zone.dataset.dropZone,header:zone};
        const rows=[...zone.querySelectorAll(itemSelector)].filter(node=>node!==source&&node.getBoundingClientRect().height>0);
        const slot=rows.findIndex(node=>{const rect=node.getBoundingClientRect();return y<rect.top+Math.min(rect.height,64)/2;});
        const index=slot<0?rows.length:slot;
        return {zone:zone.dataset.dropZone,gap:rows[index]||null,pad:rows[index]?null:padOf(zone),beforeId:idOf(rows[index]),afterId:idOf(rows[index-1])};
      };
      const retarget=()=>{
        const next=locate();
        if(next?.zone===target?.zone&&next?.gap===target?.gap&&next?.header===target?.header&&!!next===!!target)return;
        clearTarget();target=next;
        if(!target)return;
        if(target.header){
          target.header.classList.add('is-drop-target');
          const id=target.header.dataset.dropProject;
          if(id)hoverTimer=setTimeout(()=>callbacks.current.onHoverProject?.(id),650);
        }else if(target.gap)target.gap.style.marginTop=height+'px';
        else target.pad.style.paddingBottom=height+'px';
      };
      const step=time=>{
        const bounds=scroller.getBoundingClientRect(),dt=Math.min(50,time-(last||time));last=time;
        const up=point.y-bounds.top,down=bounds.bottom-point.y;
        if(point.x>=bounds.left&&point.x<=bounds.right){
          const speed=up<36?-840*(1-Math.max(up,0)/36):down<36?840*(1-Math.max(down,0)/36):0;
          if(speed)scroller.scrollTop+=speed*dt/1000;
        }
        retarget();frame=requestAnimationFrame(step);
      };
      const begin=()=>{
        height=source.getBoundingClientRect().height;
        ghost=row.cloneNode(true);ghost.removeAttribute('id');ghost.setAttribute('aria-hidden','true');
        ghost.classList.add('sb-drag-ghost');ghost.style.width=box.width+'px';
        document.body.appendChild(ghost);
        scroller.setAttribute('data-dragging',item.kind);source.setAttribute('data-drag-source','');
        document.documentElement.classList.add('sb-dragging');
        window.getSelection?.()?.removeAllRanges();
        setDragging(item);place();frame=requestAnimationFrame(step);
      };
      const place=()=>{ghost.style.transform='translate('+(box.left+point.x-origin.x)+'px,'+(box.top+point.y-origin.y)+'px)';};
      const move=next=>{
        point.x=next.clientX;point.y=next.clientY;
        if(!ghost){if(Math.hypot(point.x-origin.x,point.y-origin.y)<5)return;begin();}
        next.preventDefault();place();
      };
      const finish=drop=>{
        document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);document.removeEventListener('pointercancel',cancel);
        document.removeEventListener('keydown',key,true);window.removeEventListener('blur',cancel);
        stop.current=null;
        if(!ghost)return;
        if(drop)retarget();
        const result=drop&&target?{...item,zone:target.zone,beforeId:target.beforeId||null,afterId:target.afterId||null,onHeader:!!target.header}:null;
        cancelAnimationFrame(frame);clearTarget();ghost.remove();
        scroller.removeAttribute('data-dragging');source.removeAttribute('data-drag-source');document.documentElement.classList.remove('sb-dragging');
        // The click that ends a drag must not open the row under the cursor.
        const swallow=click=>{click.preventDefault();click.stopPropagation();};
        document.addEventListener('click',swallow,true);setTimeout(()=>document.removeEventListener('click',swallow,true),0);
        setDragging(null);
        if(result)callbacks.current.onDrop(result);
      };
      const up=()=>finish(true),cancel=()=>finish(false);
      const key=pressed=>{if(pressed.key==='Escape'&&ghost){pressed.preventDefault();pressed.stopPropagation();cancel();}};
      document.addEventListener('pointermove',move);document.addEventListener('pointerup',up);document.addEventListener('pointercancel',cancel);
      document.addEventListener('keydown',key,true);window.addEventListener('blur',cancel);
      stop.current=cancel;
    };
    return {dragging,start};
  }
  window.VellumUI=Object.assign(window.VellumUI||{}, {useDragOrder,applySidebarOrder,moveInSidebarOrder,useSidebarDrag,ModeSwitcher,NavigationRail,UpdateRailButton,SidebarHoverProvider,useSidebarHover,SidebarSectionMenu,ProjectHoverCard,RailContextPreview,chatStatus,ChatStatus,ChatHoverCard,LibrarySidebar,LibraryWorkspace,libraryItems});
})();
