/* The Inbox, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors): its
   src/components/inbox (InboxPanel, InboxGroups, InboxRow, InboxReading, InboxActive, FinishedThreads,
   ThreadFilterBar) and the wording in src/locales/en.json. One list of what waits on the person (For you) and news
   (Activity), newest first; an approval is the live card itself, so Allow here answers it everywhere. Below it, the
   conversations bots are working on and the ones they finished. Colours, type and faces are Vellum's own.
   Exposes window.VellumUI.Inbox = {useInbox, Panel, forYouCount, activityUnread}. */
(function () {
  const {useState, useEffect, useRef, useCallback, useMemo} = React;
  const api = () => window.VellumApi && window.VellumApi.inbox;
  const errText = err => String(err?.detail?.message || err?.message || err || 'Something went wrong.');
  const Ic = props => window.VellumUI.Bots ? <window.VellumUI.Bots.Icon {...props}/> : null;

  /* ---------- what a line is ---------- */
  const REASON = {ask:'Needs your OK', notice:'Needs a look', result:'Finished', message:'Messaged you'};
  const SUBJECT = {ask:'Approval', notice:'Needs a look', result:'Routine report', message:'Message'};
  const groupOf = row => row.kind === 'result' ? 'activity' : 'for-you';
  const countsForYou = row => groupOf(row) === 'for-you' && (row.tab === 'needs-you' || (row.tab === 'info' && row.unread));
  const forYouCount = view => (view?.rows || []).filter(countsForYou).length;
  const activityUnread = view => (view?.rows || []).some(row => row.tab === 'info' && row.unread && groupOf(row) === 'activity');
  const quickActions = row => row.kind === 'ask' ? ['allow', 'deny'] : row.tab === 'info' ? ['done', 'open'] : ['open'];
  const ACTION = {allow:['check', 'Allow once'], deny:['x', 'Deny'], done:['check', 'Done'], open:['right', 'Open']};
  const matches = (row, q) => { const term = q.trim().toLowerCase(); return !term || [row.from?.name, row.title, row.text, row.origin?.title].some(v => String(v || '').toLowerCase().includes(term)); };
  const when = (at, now) => {
    if (!at) return '';
    const ms = at > 1e12 ? at : at * 1000, mins = Math.round((now - ms) / 60000);
    if (mins < 1) return 'now';
    if (mins < 60) return mins + 'm';
    if (mins < 24 * 60) return Math.round(mins / 60) + 'h';
    return new Date(ms).toLocaleDateString([], {month:'short', day:'numeric'});
  };

  /* ---------- one shared Inbox for the sidebar row and the panel ---------- */
  // It reads again whenever an approval appears or settles, every few seconds while shown, and on focus.
  let shared = {view:null, error:''}, listeners = new Set(), inflight = null;
  const publish = next => { shared = {...shared, ...next}; listeners.forEach(fn => { try { fn(); } catch (_) {} }); };
  const load = () => {
    if (!api()) return Promise.resolve(null);
    if (!inflight) inflight = api().view().then(view => { publish({view, error:''}); return view; })
      .catch(err => { publish({error:errText(err)}); return null; }).finally(() => { inflight = null; });
    return inflight;
  };
  const apply = call => call.then(view => { publish({view, error:''}); return view; });
  function useInbox({open = false} = {}) {
    const state = React.useSyncExternalStore(fn => { listeners.add(fn); return () => listeners.delete(fn); }, () => shared);
    const approvals = window.VellumHarness?.useApprovals ? window.VellumHarness.useApprovals() : null;
    useEffect(() => { load(); }, [approvals]);
    useEffect(() => {
      const id = setInterval(load, open ? 5000 : 20000);
      const focus = () => load();
      window.addEventListener('focus', focus);
      return () => { clearInterval(id); window.removeEventListener('focus', focus); };
    }, [open]);
    return {
      ...state, refresh:load,
      read:id => apply(api().read(id)), unread:id => apply(api().unread(id)), done:id => apply(api().done(id)),
      readAll:() => apply(api().readAll()),
      // Through the harness client when it is there, so the chat's own approval card settles in the same step.
      answer:(id, approved) => (window.VellumHarness?.decide ? window.VellumHarness.decide(id, approved).then(load) : apply(api().answer(id, approved))),
    };
  }

  /* ---------- a line ---------- */
  function Sender({row, size = 20}) {
    const Face = window.VellumUI.BotFace;
    if (row.from?.botId && Face) return <Face bot={row.from.botId} size={size} state="idle" label={row.from.name}/>;
    return <span className="ib-av" style={{width:size, height:size}}><Ic n={row.kind === 'ask' ? 'shield' : 'bolt'} s={Math.round(size * .62)}/></span>;
  }
  function Row({row, now, current, onOpen, onAction}) {
    const unreadish = row.unread || row.tab === 'needs-you';
    const place = row.origin?.title && row.origin.title !== row.from?.name ? 'in ' + row.origin.title : '';
    return <div className={'ib-row' + (row.unread ? ' unread' : '') + (current ? ' cur' : '')} data-inbox-row={row.id} data-tab={row.tab} role="listitem">
      <button type="button" className="ib-row-main" onClick={() => onOpen(row)} title={[REASON[row.kind], row.from?.name, row.text].filter(Boolean).join(' · ')}>
        {row.tab === 'needs-you' ? <span className="ib-dot waits" role="img" aria-label={window.VellumI18n.t("Waits on you")}/> : <span className={'ib-dot' + (row.unread ? ' on' : '')} aria-hidden="true"/>}
        <span className="ib-face" aria-hidden="true"><Sender row={row} size={18}/></span>
        <span className="ib-lines">
          <span className="ib-l1"><span className={'ib-reason' + (unreadish ? ' strong' : '')}>{REASON[row.kind] || 'Message'}</span><span className="ib-time">{when(row.at, now)}</span></span>
          <span className="ib-l2"><span className="ib-from">{row.from?.name}</span>{place && <span className="ib-place">{place}</span>}</span>
          <span className={'ib-l3' + (unreadish ? ' strong' : '')}>{row.kind === 'ask' ? row.title : row.text}</span>
        </span>
      </button>
      <span className="ib-acts">{quickActions(row).map(action => <button key={action} type="button" className="ib-act" data-inbox-action={action} aria-label={ACTION[action][1]} title={ACTION[action][1]} onClick={() => onAction(row, action)}><Ic n={ACTION[action][0]} s={14}/></button>)}</span>
    </div>;
  }

  /* ---------- reading one line ---------- */
  function Reading({row, now, position, onStep, onBack, onAnswer, onDone, onUnread, onOpenOrigin, busy, error}) {
    const settled = row.tab === 'done';
    return <div className="ib-reading" aria-label={SUBJECT[row.kind]}>
      <div className="ib-reading-bar">
        <button type="button" className="bm-ib small" aria-label={window.VellumI18n.t("Back to the list")} title={window.VellumI18n.t("Back to the list")} onClick={onBack}><Ic n="right" s={15} className="flip"/></button>
        <span className="ib-crumb">{SUBJECT[row.kind]}</span><span className="sp"/>
        {position && <span className="ib-pos">{position.index + 1} <T>of</T> {position.count}</span>}
        <button type="button" className="bm-ib small" aria-label={window.VellumI18n.t("Previous")} title={window.VellumI18n.t("Previous")} disabled={!position || position.index === 0} onClick={() => onStep(-1)}><Ic n="down" s={15} className="up"/></button>
        <button type="button" className="bm-ib small" aria-label={window.VellumI18n.t("Next")} title={window.VellumI18n.t("Next")} disabled={!position || position.index >= position.count - 1} onClick={() => onStep(1)}><Ic n="down" s={15}/></button>
      </div>
      <div className="ib-reading-body">
        <div className="ib-who"><Sender row={row} size={30}/><span><b>{row.from?.name}</b><small>{REASON[row.kind]} · {when(row.at, now)}{row.origin?.title && row.origin.title !== row.from?.name ? ' · in ' + row.origin.title : ''}</small></span></div>
        {row.kind === 'ask' && <h4 className="ib-title">{row.title}</h4>}
        <p className="ib-text">{row.text}</p>
        {error && <p className="bm-error" role="alert">{error}</p>}
        {row.kind === 'ask' ? <div className="ib-answer">
            <button type="button" className="bm-btn primary small" disabled={busy} onClick={() => onAnswer(true)}><Ic n="check" s={14}/><T>Allow once</T></button>
            <button type="button" className="bm-btn ghost small" disabled={busy} onClick={() => onAnswer(false)}><Ic n="x" s={14}/><T>Deny</T></button>
          </div>
          : <div className="ib-answer">
            {!settled && <button type="button" className="bm-btn small" disabled={busy} onClick={onDone}><Ic n="check" s={14}/><T>Done</T></button>}
            <button type="button" className="bm-btn ghost small" disabled={busy} onClick={onUnread}><T>Mark as unread</T></button>
            {row.origin?.threadId && <button type="button" className="bm-btn ghost small" onClick={onOpenOrigin}><T>Open in chat</T></button>}
          </div>}
        {row.kind === 'ask' && <p className="ib-hint"><T>Answering here answers it in the chat too.</T></p>}
      </div>
    </div>;
  }

  /* ---------- the conversations: working now, and finished ---------- */
  const STATUS = {run:'Working', wait:'Waiting', ok:'Read', bad:'Stopped'};
  // OpenMausBot's "5 h ago", or the date and time once it is older than a day.
  const ago = (at, now) => {
    if (!at) return '';
    const ms = at > 1e12 ? at : at * 1000, mins = Math.round((now - ms) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + ' min ago';
    if (mins < 24 * 60) return Math.round(mins / 60) + ' h ago';
    return new Date(ms).toLocaleString([], {month:'numeric', day:'numeric', year:'2-digit', hour:'numeric', minute:'2-digit'});
  };
  function ThreadRow({thread, now, onOpen}) {
    const Face = window.VellumUI.BotFace;
    const status = STATUS[thread.status] || thread.line || 'Read';
    return <button type="button" className="ib-thread" data-status={thread.status || 'ok'} onClick={() => onOpen(thread)}>
      <span className="ib-thread-face">{Face && <Face bot={thread.botId} size={22} state={thread.state || 'idle'} label={thread.botName}/>}<i className={'ib-badge ' + (thread.status || 'ok')} aria-hidden="true"/></span>
      <span className="ib-lines"><span className="ib-thread-title">{thread.title || 'Main'}</span>
        <span className="ib-thread-meta">{[thread.botName, status, ago(thread.at, now)].filter(Boolean).join(' · ')}</span></span>
    </button>;
  }

  /* ---------- the panel ---------- */
  const FINISHED_LIMIT = 10;
  function Panel({threads = [], onOpenThread, onOpenChat, onClose}) {
    const inbox = useInbox({open:true});
    const view = inbox.view;
    const [now, setNow] = useState(Date.now());
    const [query, setQuery] = useState(''), [reading, setReading] = useState(null), [held, setHeld] = useState(null);
    const [showDone, setShowDone] = useState(false), [wide, setWide] = window.VellumUI.Bots.useStored('vellum-inbox-wide', false);
    const [filter, setFilter] = useState({owner:'', status:''}), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const [marked, setMarked] = useState(null);
    useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);
    useEffect(() => { if (!marked) return; const id = setTimeout(() => setMarked(null), 6000); return () => clearTimeout(id); }, [marked]);
    const rows = view?.rows || [];
    // A settled line leaves the list, except the one the person has open, which keeps its place.
    const listed = rows.filter(row => row.tab !== 'done' || row.id === held).filter(row => matches(row, query));
    const groups = {'for-you':listed.filter(row => groupOf(row) === 'for-you'), activity:listed.filter(row => groupOf(row) === 'activity')};
    const ordered = [...groups['for-you'], ...groups.activity];
    const done = rows.filter(row => row.tab === 'done' && row.id !== held && matches(row, query));
    const current = reading ? rows.find(row => row.id === reading) : null;
    const at = current ? ordered.findIndex(row => row.id === current.id) : -1;
    const count = forYouCount(view);
    const fail = err => setError(errText(err));
    const run = (call, after) => { setBusy(true); setError(''); return call.then(after).catch(fail).finally(() => setBusy(false)); };

    const openRow = row => {
      setHeld(row.id); setError('');
      if (row.unread) inbox.read(row.id).catch(() => {});
      // OpenMausBot: what waits on the person opens here; finished work opens the chat it came from.
      if (row.kind === 'result' && row.origin?.threadId && onOpenChat) { onOpenChat(row.origin.threadId, row.origin.botId); return; }
      setReading(row.id);
    };
    const step = by => { const row = ordered[at + by]; if (row) openRow(row); };
    const afterSettled = () => { const next = ordered[at + 1] || ordered[at - 1]; if (next && next.id !== reading) openRow(next); else setReading(null); };
    const act = (row, action) => {
      if (action === 'allow' || action === 'deny') return run(inbox.answer(row.id, action === 'allow'));
      if (action === 'done') { setHeld(row.id); return run(inbox.done(row.id), () => setMarked(row.id)); }
      openRow(row);
    };
    const onKeyDown = event => { if (event.key !== 'Escape' || event.defaultPrevented) return; event.preventDefault(); if (reading) setReading(null); else onClose(); };

    // Threads: those still working or waiting first, then the finished ones, newest ten, both filterable.
    const owners = useMemo(() => [...new Map(threads.map(t => [t.botId, t.botName])).entries()], [threads]);
    const pass = t => (!filter.owner || t.botId === filter.owner) && (!filter.status || (filter.status === 'working' ? t.status === 'run' : filter.status === 'waiting' ? t.status === 'wait' : !['run', 'wait'].includes(t.status)));
    const active = threads.filter(t => ['run', 'wait'].includes(t.status) && pass(t));
    const finished = threads.filter(t => !['run', 'wait'].includes(t.status) && pass(t)).slice(0, FINISHED_LIMIT);
    const filtered = filter.owner || filter.status;

    return <aside className={'bot-inbox' + (wide ? ' wide' : '')} aria-label={window.VellumI18n.t("Inbox")} data-inbox-panel="side" onKeyDown={onKeyDown}>
      <div className="ib-head">
        <span className="ib-chip"><Ic n="inbox" s={16}/><b><T>Inbox</T></b>{count > 0 && <span className="ib-count">{count}</span>}</span>
        {rows.some(row => row.unread) && <button type="button" className="ib-link" onClick={() => run(inbox.readAll())} disabled={busy}><T>Mark all as read</T></button>}
        <button type="button" className="bm-ib small" aria-pressed={!!wide} aria-label={wide ? 'Narrower' : 'Wider'} title={wide ? 'Narrower' : 'Wider'} onClick={() => setWide(!wide)}><Ic n={wide ? 'minimize' : 'maximize'} s={15}/></button>
        <button type="button" className="bm-ib small" aria-label={window.VellumI18n.t("Close inbox")} title={window.VellumI18n.t("Close inbox")} onClick={onClose}><Ic n="x" s={15}/></button>
      </div>
      {current ? <Reading row={current} now={now} busy={busy} error={error} position={at >= 0 ? {index:at, count:ordered.length} : null} onStep={step} onBack={() => setReading(null)}
          onAnswer={approved => run(inbox.answer(current.id, approved), afterSettled)}
          onDone={() => run(inbox.done(current.id), afterSettled)}
          onUnread={() => run(inbox.unread(current.id), () => { setReading(null); setHeld(null); })}
          onOpenOrigin={() => current.origin?.threadId && onOpenChat?.(current.origin.threadId, current.origin.botId)}/>
        : <div className="ib-scroll">
          {rows.some(row => row.tab !== 'done') && <label className="ib-search"><Ic n="search" s={14}/><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder={window.VellumI18n.t("Search inbox")} aria-label={window.VellumI18n.t("Search inbox")}/></label>}
          {inbox.error && !view && <p className="bm-error" role="alert">{inbox.error}</p>}
          {error && <p className="bm-error" role="alert">{error}</p>}
          <div className="ib-list" data-inbox-list>
            {!ordered.length ? (query.trim() && rows.length ? <p className="ib-empty-line"><T>Nothing in the inbox matches.</T></p>
              : <div className="ib-empty" data-inbox-empty><Ic n="inbox" s={22}/><b><T>Nothing for you yet.</T></b><p><T>When a bot needs your OK, has a question or finishes something, it shows up here.</T></p></div>)
              : ['for-you', 'activity'].map(group => {
                const list = groups[group];
                if (!list.length && group === 'activity') return null;
                return <section key={group} data-inbox-group={group} className="ib-group">
                  <h3>{group === 'for-you' ? 'For you' : 'Activity'}</h3>
                  {list.length ? <div role="list">{list.map(row => <Row key={row.id} row={row} now={now} current={row.id === held} onOpen={openRow} onAction={act}/>)}</div>
                    : <p className="ib-empty-line"><T>You're all caught up.</T></p>}
                </section>;
              })}
          </div>
          {!query.trim() && owners.length > 0 && <div className="ib-filter">
            <select className="ib-select" aria-label={window.VellumI18n.t("Bot or room")} value={filter.owner} onChange={e => setFilter({...filter, owner:e.target.value})}><option value=""><T>All bots and rooms</T></option>{owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
            <select className="ib-select" aria-label={window.VellumI18n.t("Status")} value={filter.status} onChange={e => setFilter({...filter, status:e.target.value})}><option value=""><T>Any status</T></option><option value="working"><T>Working</T></option><option value="waiting"><T>Waiting</T></option><option value="finished"><T>Read</T></option></select>
            {filtered && <button type="button" className="ib-link" onClick={() => setFilter({owner:'', status:''})}><T>Clear filters</T></button>}
          </div>}
          {!query.trim() && active.length > 0 && <section className="ib-group"><h3><T>Working now</T></h3>{active.map(t => <ThreadRow key={t.botId + t.convoId} thread={t} now={now} onOpen={onOpenThread}/>)}</section>}
          {!query.trim() && finished.length > 0 && <section className="ib-group"><h3><T>Read</T></h3>{finished.map(t => <ThreadRow key={t.botId + t.convoId} thread={t} now={now} onOpen={onOpenThread}/>)}</section>}
          {!query.trim() && filtered && !active.length && !finished.length && <p className="ib-empty-line"><T>No conversations match these filters.</T></p>}
          {done.length > 0 && <section className="ib-group ib-done">
            <button type="button" className="ib-done-toggle" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}><Ic n="check" s={13}/><T>Done</T><span>{done.length}</span></button>
            {showDone && <div role="list">{done.map(row => <Row key={row.id} row={row} now={now} onOpen={openRow} onAction={act}/>)}</div>}
          </section>}
        </div>}
      {marked && !current && <p role="status" className="ib-marked"><T>Marked as done</T><span aria-hidden="true">·</span>
        <button type="button" className="ib-link" onClick={() => { const id = marked; setMarked(null); run(inbox.unread(id)); }}><T>Undo</T></button></p>}
    </aside>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.Inbox = {useInbox, Panel, forYouCount, activityUnread, countsForYou};
})();
