(function () {
  const {useState, useEffect, useLayoutEffect, useRef} = React;
  function timestamp(value) {
    if (!value) return '—';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 'Unavailable' : date.toLocaleString(undefined, {
      year:'numeric', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZoneName:'short'
    });
  }
  function duration(run) {
    if (!run.finished_at) return run.status === 'running' ? 'In progress' : '—';
    const milliseconds = new Date(run.finished_at) - new Date(run.started_at);
    return Number.isFinite(milliseconds) && milliseconds >= 0 ? (milliseconds / 1000).toFixed(1) + ' seconds' : '—';
  }
  function AutomationRunHistory({runs = [], busy, onOpenChat, onRunState}) {
    const [archived,setArchived] = useState(false);
    const ordered = runs.filter(run=>Boolean(run.archived_at)===archived)
      .sort((a,b)=>String(b.started_at).localeCompare(String(a.started_at)));
    return <section className="au-run-history" aria-label={window.VellumI18n.t("Run history")}>
      <div className="au-run-history-head"><h3><T>Run history</T> <span>{runs.length} <T>recorded</T></span></h3>
        {onRunState && <button type="button" className="btn" aria-pressed={archived} onClick={()=>setArchived(!archived)}>{archived?'Show recent':'Show archived'}</button>}
      </div>
      <p><T>Newest first · times in</T> {Intl.DateTimeFormat().resolvedOptions().timeZone} <T>· latest 100 runs retained</T></p>
      {!ordered.length && <p>{archived?'No archived runs.':'No recorded runs yet.'}</p>}
      {ordered.map(run => <article className="au-run-entry" key={run.id}>
        <div className="au-run-heading"><strong>{run.status === 'failed' ? 'Failed' : run.status === 'running' ? 'Running' : 'Completed'}
          {run.status!=='running' && run.read_at===null && !archived && <span className="au-run-unread"><T>Unread</T></span>}</strong><time dateTime={run.started_at}>{timestamp(run.started_at)}</time></div>
        <dl><div><dt><T>Started</T></dt><dd>{timestamp(run.started_at)}</dd></div><div><dt><T>Finished</T></dt><dd>{timestamp(run.finished_at)}</dd></div><div><dt><T>Duration</T></dt><dd>{duration(run)}</dd></div></dl>
        {(run.output || run.error) && <details className="au-run-result"><summary>{run.error?'View error':'View result'}</summary>
          <div className={run.error?'au-run-error':'au-run-output'}>{run.error || run.output}</div></details>}
        <div className="au-run-actions">
          {run.conversation_id && onOpenChat && <button type="button" className="btn" onClick={()=>onOpenChat(run.conversation_id,run.message_id)}><T>Open chat</T></button>}
          {onRunState && run.status!=='running' && <>
            {!archived && <button type="button" className="btn" disabled={!!busy} onClick={()=>onRunState(run,run.read_at===null?'read':'unread')}>{run.read_at===null?'Mark read':'Mark unread'}</button>}
            <button type="button" className="btn" disabled={!!busy} onClick={()=>onRunState(run,archived?'restore':'archive')}>{archived?'Restore run':'Archive run'}</button>
          </>}
          <details><summary><T>Run ID</T></summary><code>{run.id}</code></details>
        </div>
      </article>)}
    </section>;
  }
  function isRecentUnread(item) {
    const age = Date.now() - new Date(item.created_at).getTime();
    return !item.read_at && Number.isFinite(age) && age >= 0 && age <= 24*60*60*1000;
  }
  function dayLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';
    const today = new Date(), yesterday = new Date(); yesterday.setDate(today.getDate()-1);
    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return date.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});
  }
  function NotificationTrigger({unread=0, expanded=false, compact=false, onClick}) {
    const hover = (event,inside) => {
      if (event.pointerType === 'touch') return;
      window.dispatchEvent(new CustomEvent('vellum:notifications-hover',{detail:{inside,trigger:event.currentTarget}}));
    };
    return <button type="button" className={(compact ? 'rail-btn' : 'sb-row')+' notification-trigger'} data-notification-trigger="" title={window.VellumI18n.t("Notifications")} aria-label={'Notifications'+(unread ? ', '+unread+' recent unread' : '')} aria-expanded={expanded} aria-controls="notification-panel" onClick={onClick} onPointerEnter={event=>hover(event,true)} onPointerLeave={event=>hover(event,false)}>
      <span className="sb-ic"><window.VellumUI.AppIcon name="Bell" size={18}/></span>
      {!compact && <span><T>Notifications</T></span>}
      {unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>;
  }
  function AutomationNotificationCenter({onAction, onOpenChat, onPing, onStateChange, browserVisible=false, sidebarPinned=false, suspended=false}) {
    const [snapshot,setSnapshot] = useState({items:[],recent_unread_count:0,total_count:0});
    const [history,setHistory] = useState({items:[],matched_count:0,has_more:false});
    const [mode,setMode] = useState('closed');
    const open = mode !== 'closed';
    const modeRef = useRef('closed');
    const focusOnPin = useRef(false);
    const hoverOpenTimer = useRef(null), hoverCloseTimer = useRef(null);
    function setVisibility(value) {modeRef.current=value;setMode(value);}
    function clearHoverTimers() {clearTimeout(hoverOpenTimer.current);clearTimeout(hoverCloseTimer.current);}
    function enterPreview() {clearTimeout(hoverCloseTimer.current);}
    function leavePreview() {
      clearTimeout(hoverOpenTimer.current);
      clearTimeout(hoverCloseTimer.current);
      if (modeRef.current === 'preview') hoverCloseTimer.current=setTimeout(()=>{
        if (modeRef.current === 'preview') setVisibility('closed');
      },200);
    }
    function pinPreview() {clearHoverTimers();if(modeRef.current==='preview') {focusOnPin.current=false;setVisibility('pinned');}}
    const [anchor,setAnchor] = useState({left:64,top:12});
    const [view,setView] = useState('recent');
    const [query,setQuery] = useState('');
    const [offset,setOffset] = useState(0);
    const [revision,setRevision] = useState(0);
    const [loading,setLoading] = useState(false);
    const [available,setAvailable] = useState(false);
    const [error,setError] = useState('');
    const [busy,setBusy] = useState(false);
    const callbacks = useRef({onAction,onPing,browserVisible}); callbacks.current = {onAction,onPing,browserVisible};
    const refreshRef = useRef(null);
    const historyRefreshRef = useRef(null);
    const container = useRef(null), trigger = useRef(null), closeButton = useRef(null);
    useEffect(() => {
      let alive = true, reading = false, supported = false, refreshQueued = false, unsubscribe = null;
      const seen = new Set(); let initialized = false, lastPollAt=Date.now();
      async function refresh() {
        if (!alive) return;
        if (reading) {refreshQueued=true;return;}
        reading = true;
        const startedAt=Date.now();
        try {
          if (!supported) {
            const contract = await window.VellumApi.plugins.capabilities();
            supported = !!contract.features?.automation_notifications?.enabled;
            if (!supported) {setError('Notifications are not available on this backend.'); return;}
            if (alive && contract.features.automation_notifications.endpoints?.events && window.VellumApi.automations.notificationEvents) {
              unsubscribe = window.VellumApi.automations.notificationEvents(() => refresh());
            }
          }
          const next = await window.VellumApi.automations.notifications({view:'recent',limit:200});
          if (!alive) return;
          setAvailable(true); setError(''); setSnapshot(next);
          historyRefreshRef.current?.();
          const fresh = next.items.filter(item => isRecentUnread(item) && !seen.has(item.id) && new Date(item.created_at).getTime() >= lastPollAt);
          next.items.forEach(item => seen.add(item.id));
          // Reopening Vellum exposes retained unread items without replaying old pings.
          if (initialized && fresh.length) {
            if (window.VellumNotify) {
              const shown = fresh.slice(0, 3);
              shown.forEach(item => {
                const [first, ...rest] = String(item.message || '').split('\n');
                const video = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(item.url || '');
                const failed = !!item.failed;
                window.VellumNotify.push({
                  kind: failed ? 'failed' : video ? 'video' : 'done',
                  source: video ? 'YouTube' : (item.title || 'Automation'),
                  title: first || 'New notification', body: rest.join(' ').trim(),
                  target: item.conversation_id ? 'chat:' + item.conversation_id + '#' + item.id : video ? item.url : item.automation_id ? 'automation:' + item.automation_id : '',
                  actionLabel: item.conversation_id ? 'Open chat' : video ? 'Watch video' : item.automation_id ? 'View task' : undefined,
                });
              });
              if (fresh.length > shown.length) window.VellumNotify.push({title: (fresh.length - shown.length) + ' more notifications', body:'Open Notifications to see them all.'});
            } else callbacks.current.onPing({message:fresh.length === 1 ? fresh[0].message.split('\n')[0] : fresh.length + ' new upload notifications', duration:4500, notificationPing:true});
          }
          initialized = true;
          lastPollAt=startedAt;
          // Keep this projection bounded; durable deduplication belongs to the backend.
          if (seen.size > 600) {seen.clear(); next.items.forEach(item => seen.add(item.id));}
        } catch (_) {if (alive) setError('Notifications are temporarily unavailable.');}
        finally {reading = false;if (alive && refreshQueued) {refreshQueued=false;queueMicrotask(refresh);}}
      }
      refreshRef.current = refresh;
      refresh();
      // Keep checking while Vellum is minimized so you are still notified when away.
      const timer = setInterval(() => refresh(), document.visibilityState === 'hidden' ? 30000 : 15000);
      const focus = () => refresh();
      const visibility = () => {if (document.visibilityState === 'visible') refresh();};
      window.addEventListener('focus',focus);
      document.addEventListener('visibilitychange',visibility);
      return () => {alive=false;unsubscribe?.();clearInterval(timer); window.removeEventListener('focus',focus); document.removeEventListener('visibilitychange',visibility);};
    },[]);
    useLayoutEffect(() => {
      if (!open) return;
      const place = () => {
        const rect=trigger.current?.getBoundingClientRect(),panel=container.current?.querySelector('.notification-panel');
        const margin=12,chrome=document.querySelector('.desktop-titlebar')?.getBoundingClientRect().bottom||0;
        if(panel)panel.style.maxHeight=Math.max(100,window.innerHeight-chrome-2*margin)+'px';
        const width=Math.min(390,window.innerWidth-2*margin),height=Math.min(panel?.offsetHeight||400,window.innerHeight-chrome-2*margin);
        const left=Math.max(margin,Math.min((rect?.right||52)+10,window.innerWidth-width-margin));
        const top=Math.max(chrome+margin,Math.min((rect?.bottom||chrome+margin)-height,window.innerHeight-height-margin));
        setAnchor(current=>Math.abs(current.left-left)<.5&&Math.abs(current.top-top)<.5?current:{left,top});
      };
      const observer=new ResizeObserver(place);const panel=container.current?.querySelector('.notification-panel');if(panel)observer.observe(panel);if(trigger.current?.isConnected)observer.observe(trigger.current);
      place();window.addEventListener('resize',place);
      return()=>{observer.disconnect();window.removeEventListener('resize',place);};
    },[open,sidebarPinned]);
    useEffect(() => {clearHoverTimers();setVisibility('closed');},[browserVisible,suspended]);
    useEffect(() => {
      const show = event => {
        clearHoverTimers();
        trigger.current=event.detail?.trigger || document.activeElement;
        if (modeRef.current === 'closed') setView('recent');
        const nextMode=event.detail?.toggle && modeRef.current === 'pinned' ? 'closed' : 'pinned';
        focusOnPin.current=nextMode==='pinned';
        setVisibility(nextMode);
        refreshRef.current?.();
      };
      const hover = event => {
        if (!event.detail?.inside) {leavePreview();return;}
        clearHoverTimers();
        trigger.current=event.detail.trigger;
        if (modeRef.current !== 'closed') return;
        hoverOpenTimer.current=setTimeout(()=>{
          setView('recent');setVisibility('preview');refreshRef.current?.();
        },120);
      };
      window.addEventListener('vellum:notifications-open',show);
      window.addEventListener('vellum:notifications-hover',hover);
      return () => {clearHoverTimers();window.removeEventListener('vellum:notifications-open',show);window.removeEventListener('vellum:notifications-hover',hover);};
    },[]);
    useEffect(() => {
      if (!open || view !== 'history') return;
      let alive=true, reading=false;
      setLoading(true);
      setHistory({items:[],matched_count:0,has_more:false});
      async function refreshHistory() {
        if (!alive || reading) return;
        reading=true;
        try {
          const next=await window.VellumApi.automations.notifications({view:'history',limit:50,offset,query,uploads:false});
          if (alive) {setHistory(next);setError('');}
        } catch (_) {if (alive) setError('History is temporarily unavailable. Try reopening notifications.');}
        finally {reading=false;if (alive) setLoading(false);}
      }
      historyRefreshRef.current=refreshHistory;
      const timer=setTimeout(refreshHistory,query ? 250 : 0);
      return () => {alive=false;clearTimeout(timer);historyRefreshRef.current=null;};
    },[open,view,offset,query,revision]);
    function close() {clearHoverTimers();setVisibility('closed'); trigger.current?.focus();}
    useEffect(() => {if(mode==='pinned' && focusOnPin.current) {focusOnPin.current=false;closeButton.current?.focus();}},[mode]);
    useEffect(() => {
      if (!open) return;
      const key = event => {if (event.key === 'Escape') close();};
      const outside = event => {if (!container.current?.contains(event.target) && !event.target.closest?.('[data-notification-trigger]')) {clearHoverTimers();setVisibility('closed');}};
      window.addEventListener('keydown',key); document.addEventListener('pointerdown',outside);
      return () => {window.removeEventListener('keydown',key);document.removeEventListener('pointerdown',outside);};
    },[open]);
    async function markRead(ids, recent=false) {
      if (busy) return;
      setBusy(true);
      try {
        const receipt = await callbacks.current.onAction('automation.notifications.read', recent ? {recent:true} : {ids}, {notify:false});
        if (receipt?.status !== 'applied') throw new Error('Unavailable');
        await refreshRef.current();
        setRevision(value=>value+1);
      } catch (_) {setError('Could not mark notifications read.');}
      finally {setBusy(false);}
    }
    // New videos ping here but are listed in the YouTube page's bell; the rail's YouTube icon shows a dot for them.
    const uploads = snapshot.items.filter(item => item.upload && isRecentUnread(item));
    const recentItems = snapshot.items.filter(item => !item.upload && isRecentUnread(item));
    const unread = snapshot.recent_unread_count == null ? recentItems.length : Math.max(recentItems.length, snapshot.recent_unread_count - uploads.length);
    const [bellSeen,setBellSeen] = useState(() => Number(localStorage.getItem('vellum-yt-bell-seen')) || 0);
    useEffect(() => {
      const seen = event => setBellSeen(event.detail);
      window.addEventListener('vellum:youtube-bell-seen',seen);
      return () => window.removeEventListener('vellum:youtube-bell-seen',seen);
    },[]);
    const youtube = uploads.some(item => Date.parse(item.created_at) > bellSeen);
    useEffect(() => {onStateChange?.({unread,open,youtube});},[unread,open,youtube,onStateChange]);
    const items = view === 'history' ? history.items : recentItems;
    const groups = new Map(); items.forEach(item=>{const day=dayLabel(item.created_at);if (!groups.has(day)) groups.set(day,[]);groups.get(day).push(item);});
    if (!available && !open) return null;
    if(suspended)return null;
    return ReactDOM.createPortal(<div ref={container} className="automation-notifications" style={anchor}>
      {open && <section id="notification-panel" className="notification-panel" aria-label={window.VellumI18n.t("Notifications")} onPointerEnter={enterPreview} onPointerLeave={leavePreview} onPointerDownCapture={pinPreview} onFocusCapture={pinPreview}>
        <header><h2><T>Notifications</T></h2><button ref={closeButton} type="button" aria-label={window.VellumI18n.t("Close notifications")} onClick={close}>×</button></header>
        <div className="notification-views" role="group" aria-label={window.VellumI18n.t("Notification views")}>
          <button type="button" aria-pressed={view==='recent'} onClick={()=>setView('recent')}><T>Recent</T> {unread > 0 && <span>{unread}</span>}</button>
          <button type="button" aria-pressed={view==='history'} onClick={()=>{setView('history');setOffset(0);}}><T>History</T></button>
        </div>
        {view==='recent' ? <div className="notification-toolbar"><span><T>Unread · last 24 hours</T></span><button type="button" disabled={busy || !unread} onClick={() => uploads.length ? markRead(recentItems.map(item=>item.id)) : markRead([],true)}><T>Mark recent read</T></button></div> :
          <label className="notification-search"><T>Search history</T><input type="search" maxLength={200} placeholder={window.VellumI18n.t("Creator or title")} value={query} onChange={event=>{setQuery(event.target.value);setOffset(0);}}/></label>}
        {error && <p role="alert">{error}</p>}
        <div className="notification-items" key={view} aria-busy={loading}>{loading || !available && !error ? <p>{view==='history' ? 'Reading history…' : 'Checking notifications…'}</p> : !items.length && !error && <div className="notification-empty"><strong>{view==='recent' ? 'You’re caught up.' : query ? 'No matching notifications.' : 'No saved notifications yet.'}</strong><p>{view==='recent' ? 'Older and read notifications stay in History.' : 'Try another creator or video title.'}</p></div>}
          {!loading && [...groups].map(([day,entries])=><section className="notification-day" key={day} aria-label={day}><h3>{day}</h3>{entries.map(item => <article key={item.id} className={'notification-item' + (!item.read_at ? ' unread' : '')}>
            <p title={item.message.split('\n')[0]}>{item.message.split('\n')[0]}</p><time dateTime={item.created_at} title={timestamp(item.created_at)}><T>Received</T> {window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(item.created_at, {hour:'2-digit',minute:'2-digit'}) : new Date(item.created_at).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'})}</time>
            <div>{item.conversation_id && onOpenChat && <button type="button" onClick={() => {markRead([item.id]); close(); onOpenChat(item.conversation_id, item.id);}}><T>Open chat</T></button>}{/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/.test(item.url) && <a href={item.url} target="_blank" rel="noopener noreferrer" onClick={() => markRead([item.id])}><T>Watch video ↗</T></a>}{!item.read_at && <button type="button" disabled={busy} onClick={() => markRead([item.id])}><T>Mark read</T></button>}</div>
          </article>)}</section>)}
        </div>
        <footer className="notification-footer">{view==='history' && <div className="notification-pagination"><button type="button" disabled={loading || offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}><T>Newer</T></button><span>{history.matched_count ? `${offset+1}–${Math.min(offset+50,history.matched_count)} of ${history.matched_count}` : '0 results'}</span><button type="button" disabled={loading || !history.has_more} onClick={()=>setOffset(offset+50)}><T>Older</T></button></div>}
          {view==='recent' ? 'Older items stay saved in History. ' : 'History includes recent and read items. '}<T>Latest</T> {snapshot.retention_per_automation || 200} <T>notifications per task retained.</T>
          {view==='recent' && unread > recentItems.length && <button type="button" onClick={()=>{setView('history');setOffset(0);}}><T>View all</T> {unread} <T>recent items in History</T></button>}
        </footer>
      </section>}
    </div>,document.body);
  }
  window.VellumAutomationNotifications = {AutomationRunHistory, AutomationNotificationCenter, NotificationTrigger};
})();
