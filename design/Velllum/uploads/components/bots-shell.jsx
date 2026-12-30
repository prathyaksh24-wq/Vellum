/* Bots mode shell: your own bots, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot
   contributors). Layout, menus and wording follow its src/components (Sidebar, SidebarBotMenu, ChatMoreMenu,
   ChatActivity, NewBotDialog, bot-panel); colours, type and faces are Vellum's own.
   Exposes window.VellumUI.Bots = {useBotRoster, Sidebar, ChatHeader, Panel, Greeting, NewBotDialog, Menu, Confirm}. */
(function () {
  const {useState, useEffect, useRef, useCallback, useMemo} = React;
  const P = {
    plus:'M12 5v14M5 12h14', x:'M6 6l12 12M18 6 6 18', down:'m6 9 6 6 6-6', right:'m9 6 6 6-6 6',
    dots:null, search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-3.5-3.5', inbox:'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13l3.5 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z',
    gear:'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    crown:'m3 7 4.5 4L12 4l4.5 7L21 7l-2 12H5z', pencil:'M4 20h4L19 9l-4-4L4 16z', folderplus:'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6',
    edit:'M12 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z', trash:'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
    pin:'M9 4h6l-1 6 3 3H7l3-3zM12 13v8', copy:'M8 8h12v12H8zM16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3', pause:'M6 5h4v14H6zM14 5h4v14h-4z', play:'M7 4l13 8-13 8z',
    download:'M12 4v11M7 10l5 5 5-5M4 19h16', clip:'M5 4h14v17H5zM9 4V2h6v2M9 11h6M9 15h4', list:'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
    refresh:'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5', activity:'M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11 6h9M11 12h9M11 18h9',
    monitor:'M3 4h18v12H3zM8 20h8M12 16v4', bot:'M4 8h16v12H4zM12 8V4M9 13h.01M15 13h.01', chat:'M4 5h16v11H9l-5 4z', users:'M9 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 0 1 0 8M22 21c0-3-2-5-4-5.5',
    bolt:'M13 2 4 14h7l-1 8 9-12h-7z', user:'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 21c0-4 4-6 8-6s8 2 8 6', grid:'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', maximize:'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7', minimize:'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
    sparkle:'M12 3l1.8 4.7L18 9l-4.2 1.3L12 15l-1.8-4.7L6 9l4.2-1.3z', chip:'M6 6h12v12H6zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4',
    shield:'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9 12l2 2 4-4', history:'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2', check:'M5 12l4 4 10-10',
    laptop:'M4 5h16v10H4zM2 19h20', alert:'M12 3l10 18H2zM12 10v5M12 18v.01', network:'M12 3v6M5 15v-3h14v3M3 15h4v6H3zM10 15h4v6h-4zM17 15h4v6h-4zM9 3h6v6H9z', lock:'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
    coins:'M9 4a6 3 0 1 0 0 .01M3 7v4c0 1.7 2.7 3 6 3s6-1.3 6-3V7M9 14v3c0 1.7 2.7 3 6 3s6-1.3 6-3v-4c0-1.6-2.4-2.9-5.5-3', swap:'M4 8h14l-3-3M20 16H6l3 3', archive:'M3 5h18v4H3zM5 9v10h14V9M10 13h4',
    card:'M3 6h18v12H3zM3 10h18M7 15h3', sliders:'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4', palette:'M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-7.8-9-7.8ZM7.5 12h.01M9.5 8h.01M14.5 8h.01',
    toggle:'M8 7h8a5 5 0 0 1 0 10H8A5 5 0 0 1 8 7ZM16 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', plug:'M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4',
    apps:'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
    rocket:'M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09zM12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2zM9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5', star:'M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z', upload:'M12 3v12M17 8l-5-5-5 5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', bug:'M8 6V4M16 6V4M6 10H3M21 10h-3M6 15H3M21 15h-3M8 6h8a3 3 0 0 1 3 3v6a6 6 0 0 1-12 0V9a3 3 0 0 1 3-3zM12 10v10', gauge:'M12 14l4-4M3.34 19a10 10 0 1 1 17.32 0',
  };
  const Ic = ({n, s=17, className}) => n === 'dots'
    ? <svg className={'bm-ic ' + (className || '')} width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/></svg>
    : <svg className={'bm-ic ' + (className || '')} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]}/></svg>;
  const COLORS = ['#1fb5a8', '#5b8fd6', '#f0a24a', '#e2647c', '#a084dc', '#4fae6a', '#d98b5f', '#8fc7ea'];
  const ADV_KEY = 'vellum-bots-advanced', ACT_KEY = 'vellum-bots-chat-activity';
  const api = () => window.VellumApi && window.VellumApi.bots;
  const errText = err => String(err?.detail?.message || err?.message || err || 'Something went wrong.');

  /* ---------- the roster: your own bots from /api/bots ---------- */
  function useBotRoster() {
    const [state, setState] = useState({bots:[], chief:null, roles:[], loaded:false, error:''});
    const refresh = useCallback(() => api() ? api().list().then(data => { setState({bots:data.bots || [], chief:data.chief || null, roles:data.roles || [], loaded:true, error:''}); return data; })
      .catch(err => { setState(s => ({...s, loaded:true, error:errText(err)})); return null; }) : Promise.resolve(null), []);
    useEffect(() => { refresh(); }, [refresh]);
    const run = (call) => call.then(result => { refresh(); return result; });
    return {
      ...state, refresh,
      create: body => run(api().create(body)),
      update: (id, patch) => { setState(s => ({...s, bots:s.bots.map(b => b.id === id ? {...b, ...patch} : b)})); return run(api().update(id, patch)); },
      remove: id => run(api().remove(id)),
      setChief: id => { setState(s => ({...s, chief:id, bots:s.bots.map(b => ({...b, chief:b.id === id}))})); return run(api().setChief(id)); },
      pauseAll: paused => run(api().pauseAll(paused)),
    };
  }
  function useStored(key, fallback) {
    const [value, setValue] = useState(() => { try { const raw = localStorage.getItem(key); return raw == null ? fallback : JSON.parse(raw); } catch (_) { return fallback; } });
    // Every copy of the same setting (the sidebar's and Settings' Advanced mode) stays in step.
    useEffect(() => {
      const sync = e => { if (e.detail?.key === key) setValue(e.detail.value); };
      window.addEventListener('vellum:stored', sync); return () => window.removeEventListener('vellum:stored', sync);
    }, [key]);
    const set = useCallback(next => setValue(current => { const v = typeof next === 'function' ? next(current) : next; try { localStorage.setItem(key, JSON.stringify(v)); } catch (_) {}
      setTimeout(() => window.dispatchEvent(new CustomEvent('vellum:stored', {detail:{key, value:v}})), 0); return v; }), [key]);
    return [value, set];
  }

  /* ---------- menus ---------- */
  // items: {icon, label, hint, kbd, danger, disabled, sub, onClick} | '-' | {heading}
  function Menu({anchor, items, align='left', up=false, onClose, wide, onHoverEnter, onHoverLeave}) {
    const ref = useRef(null), [pos, setPos] = useState(null);
    useEffect(() => {
      const r = anchor.getBoundingClientRect(), m = ref.current.getBoundingClientRect();
      let x = align === 'right' ? r.right - m.width : r.left, y = up ? r.top - m.height - 6 : r.bottom + 6;
      y = Math.max(8, Math.min(y, innerHeight - m.height - 8)); x = Math.max(8, Math.min(x, innerWidth - m.width - 8));
      setPos({left:x, top:y});
      const away = e => { if (ref.current && !ref.current.contains(e.target) && !anchor.contains(e.target)) onClose(); };
      const key = e => { if (e.key === 'Escape') onClose(); };
      setTimeout(() => document.addEventListener('mousedown', away), 0); document.addEventListener('keydown', key);
      return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
    }, []);
    return ReactDOM.createPortal(<div ref={ref} role="menu" className={'bm-menu' + (wide ? ' wide' : '')} style={pos || {left:-9999, top:-9999}} onMouseEnter={onHoverEnter} onMouseLeave={onHoverLeave}>
      {items.filter(Boolean).map((it, i) => it === '-' ? <hr key={i}/> : it.heading ? <div key={i} className="bm-menu-h">{it.heading}</div> : it.node ? <React.Fragment key={i}>{it.node}</React.Fragment> :
        <button key={i} type="button" role="menuitem" className={'bm-mi' + (it.danger ? ' danger' : '')} disabled={it.disabled} onClick={() => { onClose(); it.onClick && it.onClick(); }}>
          {it.icon && <Ic n={it.icon}/>}{it.hint ? <span className="two">{it.label}<small>{it.hint}</small></span> : <span>{it.label}</span>}
          {it.kbd && <kbd>{it.kbd}</kbd>}{it.sub && <Ic n="right" s={14} className="ar"/>}{it.on != null && <span className={'bm-sw' + (it.on ? ' on' : '')}/>}
        </button>)}
    </div>, document.body);
  }
  function useMenu() {
    const [menu, setMenu] = useState(null);
    const open = (event, items, opts={}) => { event.stopPropagation(); setMenu({anchor:event.currentTarget, items, ...opts}); };
    const node = menu && <Menu {...menu} onClose={() => setMenu(null)}/>;
    return [open, node, () => setMenu(null)];
  }
  function Confirm({title, body, confirm='Delete', danger=true, onConfirm, onCancel}) {
    useEffect(() => { const key = e => { if (e.key === 'Escape') onCancel(); }; document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key); }, []);
    return ReactDOM.createPortal(<div className="bm-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="bm-dialog small" role="alertdialog" aria-label={title}><h3>{title}</h3>{body && <p>{body}</p>}
        <div className="bm-actions"><button type="button" className="bm-btn ghost" onClick={onCancel}><T>Cancel</T></button><button type="button" className={'bm-btn ' + (danger ? 'danger' : 'primary')} autoFocus onClick={onConfirm}>{confirm}</button></div></div>
    </div>, document.body);
  }

  const Face = ({bot, size=40, state}) => <window.VellumUI.BotFace bot={bot.id} face={bot.face} size={size} state={state || 'idle'} label={bot.name}/>;

  /* ---------- sidebar ---------- */
  // The Inbox row, after OpenMausBot: a number for what is For you, bold with no number for unread Activity.
  function InboxNav({open, onClick}) {
    const Inbox = window.VellumUI.Inbox;
    const view = Inbox ? Inbox.useInbox().view : null;
    const count = Inbox ? Inbox.forYouCount(view) : 0, bold = !count && Inbox && Inbox.activityUnread(view);
    const label = count ? 'Inbox, ' + count + ' waiting' : bold ? 'Inbox, new activity' : 'Inbox';
    return <button type="button" className={'bm-nav' + (open ? ' sel' : '') + (bold ? ' bold' : '')} aria-pressed={!!open} aria-label={label} onClick={onClick}>
      <span className="bm-navic"><Ic n="inbox" s={15}/></span><T>Inbox</T>{count > 0 && <span className="ib-nav-count">{count}</span>}</button>;
  }
  // rows: [{bot, sub, time, unread}] for every bot; chief first in Advanced mode, as a tile in Simple mode.
  function Sidebar({rows, chiefId, activeBotId, page, inboxOpen, advanced, mode, onMode, onOpenBot, onNewThread, menuFor, onNewBot, onNewChat, onSearch, onInbox, onAutomations, onPage, onOpenGroup, onSettings, onConnectApps, onTemplates, onToggleAdvanced, profileName='You'}) {
    const [openMenu, menuNode] = useMenu();
    const [toolsOpen, setToolsOpen] = useStored('vellum-bots-tools-open', true);
    const chief = rows.find(r => r.bot.id === chiefId), others = rows.filter(r => r.bot.id !== chiefId);
    // OpenMausBot's + menu: departments, group chats, templates and import (bots-org.jsx).
    const Org = window.VellumUI.BotsOrg, activeRow = rows.find(r => r.bot.id === activeBotId);
    const plusItems = Org ? Org.plusMenuItems({advanced, bot:activeRow && activeRow.bot, onNewChat, onNewConversation:() => onNewThread(activeBotId), onNewBot, onTemplates})
      : [{icon:'chat', label:'New chat', onClick:onNewChat}, {icon:'bot', label:'New bot', kbd:'Ctrl N', onClick:onNewBot}];
    const body = Org ? <Org.SidebarBody rows={rows} chiefId={chiefId} advanced={advanced} page={page} onNewBot={onNewBot} openMenu={openMenu} onOpenGroup={id => onOpenGroup && onOpenGroup(id)} renderBot={r => row(r)}/> : null;
    const dialogs = Org ? <Org.Dialogs bots={rows.map(r => r.bot)} onOpenBot={onOpenBot} onNewThread={onNewThread} onNewBot={onNewBot} onOpenGroup={id => onOpenGroup && onOpenGroup(id)}/> : null;
    const row = r => <div key={r.bot.id} role="listitem" className={'bm-bot' + (page === 'bot' && r.bot.id === activeBotId ? ' sel' : '') + (r.bot.paused ? ' paused' : '')} onClick={() => onOpenBot(r.bot.id)} onContextMenu={e => { e.preventDefault(); openMenu(e, menuFor(r.bot)); }}>
      <span className="bm-face"><Face bot={r.bot} size={40} state={r.state}/>{r.bot.paused && <span className="bm-pz"><Ic n="pause" s={10}/></span>}</span>
      <span className="bm-meta"><span className="bm-name"><span className="nm">{r.bot.name}</span>{advanced && r.bot.id === chiefId && <Ic n="crown" s={14} className="crown"/>}
        {advanced && r.bot.job && <span className="bm-role" title={r.bot.job}>{r.bot.job}</span>}
        {r.computerOn && <span className="bm-pc-on" title={r.bot.name + "'s computer is on"} aria-label={r.bot.name + "'s computer is on"}><Ic n="monitor" s={12}/></span>}
        {/* OpenMausBot: Advanced shows the time on the selected row only; Simple shows none. */}
        {advanced && r.time && page === 'bot' && r.bot.id === activeBotId && <span className="bm-time">{r.time}</span>}
        <span className="bm-acts" onClick={e => e.stopPropagation()}>
          <button type="button" title={window.VellumI18n.t("New thread")} aria-label={'New thread with ' + r.bot.name} onClick={() => onNewThread(r.bot.id)}><Ic n="plus" s={15}/></button>
          <button type="button" title={window.VellumI18n.t("More")} aria-label={r.bot.name + ' options'} onClick={e => openMenu(e, menuFor(r.bot))}><Ic n="dots" s={15}/></button>
        </span></span>
        <span className={'bm-sub' + (r.live ? ' live' : '')}>{r.bot.paused ? 'Paused' : r.sub}</span></span>
      {r.unread && <span className="bm-udot"/>}
    </div>;
    // Account and Settings live once, in the rail at the left (as in Vellum mode); the sidebar's own footer only
    // holds what is Bots mode's: Advanced mode, its pages and Connect apps.
    const profileItems = [
      {icon:'toggle', label:'Advanced mode', hint:'More tools in the sidebar', on:advanced, onClick:onToggleAdvanced}, '-',
      ...(!advanced ? [{icon:'inbox', label:'Inbox', onClick:onInbox}, {icon:'bolt', label:'Automations', onClick:onAutomations}, onPage && {icon:'users', label:'Team map', onClick:() => onPage('teammap')}, onPage && {icon:'rocket', label:'Published apps', onClick:() => onPage('published')}, '-'] : []),
      {icon:'plug', label:'Connect apps', onClick:onConnectApps},
    ];
    if (!advanced) return <aside className="sidebar shell-conversations bm-side simple" aria-label={window.VellumI18n.t("Bots")}>
      <div className="bm-top"><window.VellumUI.ModeSwitcher mode={mode} onMode={onMode}/><span className="sp"/><button type="button" className="bm-ib" title={window.VellumI18n.t("Search  Ctrl K")} onClick={onSearch}><Ic n="search"/></button><button type="button" className="bm-ib" title={window.VellumI18n.t("New")} onClick={e => openMenu(e, plusItems)}><Ic n="plus"/></button></div>
      <InboxNav open={inboxOpen} onClick={onInbox}/>
      <div className="sb-scroll" role="list">
        {chief && <button type="button" className={'bm-tile' + (page === 'bot' && chief.bot.id === activeBotId ? ' sel' : '')} onClick={() => onOpenBot(chief.bot.id)} onContextMenu={e => { e.preventDefault(); openMenu(e, menuFor(chief.bot)); }}>
          <Face bot={chief.bot} size={58} state={chief.state}/><span className="bm-tile-crown"><Ic n="crown" s={12}/></span>{chief.bot.name}</button>}
        {body || others.map(row)}
      </div>
      {dialogs}
      <div className="bm-foot"><button type="button" className="bm-ib" title={window.VellumI18n.t("Bots options")} aria-label={window.VellumI18n.t("Bots options")} onClick={e => openMenu(e, profileItems, {up:true})}><Ic n="dots" s={16}/></button><button type="button" className="bm-connect" onClick={onConnectApps}><T>Connect apps</T></button></div>
      {menuNode}
    </aside>;
    return <aside className="sidebar shell-conversations bm-side" aria-label={window.VellumI18n.t("Bots")}>
      <div className="bm-top"><window.VellumUI.ModeSwitcher mode={mode} onMode={onMode}/><span className="sp"/><button type="button" className="bm-ib" title={window.VellumI18n.t("New")} aria-label={window.VellumI18n.t("New")} onClick={e => openMenu(e, plusItems)}><Ic n="plus"/></button></div>
      <button type="button" className="bm-search" onClick={onSearch}><Ic n="search" s={15}/><T>Search</T><kbd><T>Ctrl K</T></kbd></button>
      <InboxNav open={inboxOpen} onClick={onInbox}/>
      <div className="sb-scroll" role="list">
        {body || <>{chief && row(chief)}<div className="bm-sec"><T>Bots</T></div>{others.map(row)}{!others.length && <p className="sb-empty"><T>No other bots yet. Press + to make one.</T></p>}</>}
      </div>
      {dialogs}
      {/* OpenMausBot's SidebarFooter + SidebarFooterNav: a section header like a department's, then flat 36px rows. */}
      <div className="bm-tools">
        <div className="og-sec"><button type="button" className="og-sec-btn" aria-expanded={toolsOpen} aria-label={(toolsOpen ? 'Collapse' : 'Expand') + ' Tools'} onClick={() => setToolsOpen(!toolsOpen)}>
          <span className="og-sec-name"><T>Tools</T></span><Ic n={toolsOpen ? 'down' : 'right'} s={12} className="og-sec-chev"/></button></div>
        {toolsOpen && <nav aria-label={window.VellumI18n.t("Tools")} className="bm-tools-nav">
          <button type="button" className={'bm-tool' + (page === 'triggers' ? ' sel' : '')} aria-current={page === 'triggers' ? 'page' : undefined} onClick={onAutomations}><Ic n="bolt" s={16}/><span><T>Automations</T></span></button>
          {onPage && <button type="button" className={'bm-tool' + (page === 'teammap' ? ' sel' : '')} aria-current={page === 'teammap' ? 'page' : undefined} onClick={() => onPage('teammap')}><Ic n="users" s={16}/><span><T>Team map</T></span></button>}
          {window.VellumBotApps && <button type="button" className="bm-tool" onClick={() => window.VellumBotApps.open()}><Ic n="apps" s={16}/><span><T>Apps</T></span></button>}
          {onPage && <button type="button" className={'bm-tool' + (page === 'published' ? ' sel' : '')} aria-current={page === 'published' ? 'page' : undefined} onClick={() => onPage('published')}><Ic n="rocket" s={16}/><span><T>Published apps</T></span></button>}
        </nav>}
      </div>
      <div className="bm-foot"><button type="button" className="bm-foot-opts" aria-label={window.VellumI18n.t("Bots options")} onClick={e => openMenu(e, profileItems, {up:true})}><Ic n="dots" s={16}/><span><T>Bots options</T></span></button></div>
      {menuNode}
    </aside>;
  }

  // The bot ··· menu, after OpenMausBot's SidebarBotMenu. Actions that need later phases are left out, not faked.
  function botMenuItems(bot, {isChief, user, onNewThread, onDeleteThreads, onPin, onChief, onEdit, onDuplicate, onPause, onPauseAll, onCopyId, onDelete, deleteLabel='Delete'}) {
    return [
      {icon:'edit', label:'New thread', kbd:'Ctrl Shift N', onClick:onNewThread},
      {icon:'trash', label:'Delete all threads…', danger:true, onClick:onDeleteThreads},
      '-',
      {icon:'pin', label:bot.pinned ? 'Unpin' : 'Pin', onClick:onPin, disabled:!user},
      user && {icon:'crown', label:isChief ? 'Remove Chief of Staff' : 'Make Chief of Staff', onClick:onChief},
      '-',
      user && {icon:'pencil', label:'Edit Profile', onClick:onEdit},
      user && {icon:'copy', label:'Duplicate', onClick:onDuplicate},
      user && {icon:bot.paused ? 'play' : 'pause', label:bot.paused ? 'Resume bot' : 'Pause bot', onClick:onPause},
      user && {icon:'pause', label:'Pause every bot', onClick:onPauseAll},
      '-',
      {icon:'clip', label:'Copy conversation ID', onClick:onCopyId},
      user && '-',
      user && {icon:'trash', label:deleteLabel, danger:true, onClick:onDelete},
    ].filter((it, i, all) => it && !(it === '-' && (all[i - 1] === '-' || i === 0)));
  }

  /* ---------- chat header ---------- */
  function ChatHeader({modelSlot, onRunHistory, bot, isChief, user, advanced, panelOpen, computerOpen, computerOn, hasMessages, activity, onActivity, onOpenPanel, onRename, onComputer, onNewThread, onFind, onStartFresh, onCopyMarkdown, onDownload, onOpenActivity, threads, activeThreadId, onOpenThread}) {
    const [openMenu, menuNode, closeMenu] = useMenu();
    const [actOpen, setActOpen] = useState(false);
    // OpenMausBot's ChatHeaderMenu: in Advanced mode the ⋯ opens on hover, below the header.
    const hoverTimer = useRef(null), hovering = useRef(false);
    const moreItems = [
      {icon:'search', label:'Find in conversation', kbd:'Ctrl F', onClick:onFind},
      {icon:'refresh', label:'Start fresh', kbd:'Ctrl Shift K', disabled:!hasMessages, onClick:onStartFresh},
      {icon:'star', label:'Set as main thread', disabled:true},
      '-', {icon:'upload', label:'Publish', sub:true, disabled:!hasMessages},
      '-', {heading:'Share'},
      {icon:'copy', label:'Copy as Markdown', disabled:!hasMessages, onClick:onCopyMarkdown},
      {icon:'download', label:'Download as .md', disabled:!hasMessages, onClick:onDownload},
      '-', {icon:'gauge', label:'Usage', onClick:onOpenPanel},
      {icon:'activity', label:'Activity', disabled:!hasMessages, onClick:onOpenActivity},
      '-', {icon:'bug', label:'Inspector', disabled:!hasMessages, onClick:onOpenActivity},
    ];
    const leave = () => { hovering.current = false; clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => { if (!hovering.current) closeMenu(); }, 180); };
    const enter = () => { hovering.current = true; clearTimeout(hoverTimer.current); };
    const more = e => openMenu(e, moreItems, {align:'right', onHoverEnter:enter, onHoverLeave:leave});
    const hoverOpen = e => { enter(); if (!menuNode) { const target = e.currentTarget; openMenu({stopPropagation() {}, currentTarget:target}, moreItems, {align:'right', onHoverEnter:enter, onHoverLeave:leave}); } };
    const threadMenu = e => openMenu(e, [{heading:'Threads'}, ...(threads || []).map(t => ({icon:t.id === activeThreadId ? 'check' : 'chat', label:t.title || 'New thread', onClick:() => onOpenThread(t.id)})), '-', {icon:'plus', label:'New thread', kbd:'Ctrl T', onClick:onNewThread}]);
    const sw = (key, label) => <span className="bm-tg">{label}<button type="button" role="switch" aria-checked={!!activity[key]} className={'bm-sw' + (activity[key] ? ' on' : '')} onClick={() => onActivity({...activity, [key]:!activity[key]})}/></span>;
    return <header className="bm-head">
      <div className="bm-hl">{advanced && <button type="button" className={'bm-ghost' + (actOpen ? ' on' : '')} aria-expanded={actOpen} onClick={() => setActOpen(!actOpen)}><Ic n="list" s={15}/><T>Chat activity</T></button>}
        {advanced && actOpen && <div className="bm-actrow">{sw('routine', 'Routine updates')}{sw('tools', 'Tool activity')}<button type="button" className="bm-tg link" onClick={onRunHistory || onOpenActivity}><T>Open run history</T></button></div>}</div>
      <div className="bm-pill" style={actOpen && advanced ? {marginTop:14} : null}>
        <button type="button" className="bm-pill-name" title={window.VellumI18n.t("Open profile")} aria-expanded={panelOpen} onClick={onOpenPanel}><Face bot={bot} size={24}/>{bot.name}</button>
        {!advanced && !hasMessages && <span className="bm-thr"><T>· New thread</T></span>}
        {user && advanced && <button type="button" className="bm-pen" title={window.VellumI18n.t("Rename")} aria-label={window.VellumI18n.t("Rename")} onClick={onRename}><Ic n="pencil" s={14}/></button>}
        {!advanced && (threads || []).length > 1 && <button type="button" className="bm-pen" title={window.VellumI18n.t("Threads")} aria-label={window.VellumI18n.t("Threads")} onClick={threadMenu}><Ic n="down" s={14}/></button>}
        {isChief && <span className="bm-cos"><Ic n="crown" s={13}/>{panelOpen ? '' : 'Chief of Staff'}</span>}
      </div>
      <div className="bm-hr" style={actOpen && advanced ? {marginTop:14} : null}>
        {modelSlot}
        <button type="button" className={'bm-ib' + (computerOpen ? ' on' : '') + (computerOn ? ' live' : '')} title={bot.name + "'s screen"} aria-pressed={computerOpen} onClick={onComputer}><Ic n="monitor"/></button>
        <button type="button" className="bm-ib" title={window.VellumI18n.t("New thread  Ctrl T")} aria-label={window.VellumI18n.t("New thread")} onClick={onNewThread}><Ic n="plus"/></button>
        {/* The same ⋯ menu in Simple and Advanced mode; only Advanced opens it on hover (OpenMausBot). */}
        <button type="button" className={'bm-ib' + (menuNode ? ' on' : '')} title={window.VellumI18n.t("More")} aria-label={window.VellumI18n.t("More")} aria-expanded={!!menuNode} onClick={more} onMouseEnter={advanced ? hoverOpen : undefined} onMouseLeave={advanced ? leave : undefined}><Ic n="dots"/></button>
      </div>
      {menuNode}
    </header>;
  }

  /* ---------- the first message: a new bot speaks first ---------- */
  // It arrives like a message: the bot types while it works out starting points that fit the user,
  // says hello, then the card rises with its options one after another. Suggestions come from
  // /api/bots/{id}/starting-points; the standard ones stand in if that is slow or fails.
  const OTHER = {label:'Something else', other:true};
  const startCache = {};
  function Greeting({bot, roles, onPick, onDismiss}) {
    const standard = roles.filter(r => r.starting_point).map(r => ({label:r.starting_point, role:r.id}));
    const [options, setOptions] = useState(startCache[bot.id] || null), [stage, setStage] = useState(startCache[bot.id] ? 'card' : 'typing');
    useEffect(() => {
      if (startCache[bot.id]) return;
      let live = true;
      const began = Date.now(), minTyping = 1100, give = list => { if (!live) return; startCache[bot.id] = list;
        setTimeout(() => { if (!live) return; setOptions(list); setStage('hello'); setTimeout(() => live && setStage('card'), 650); }, Math.max(0, minTyping - (Date.now() - began))); };
      const fallback = setTimeout(() => give(standard), 9000);
      (api()?.startingPoints ? api().startingPoints(bot.id) : Promise.reject())
        .then(data => { clearTimeout(fallback); give((data?.options || []).length ? data.options : standard); })
        .catch(() => { clearTimeout(fallback); give(standard); });
      return () => { live = false; clearTimeout(fallback); };
    }, [bot.id]);
    const list = options ? [...options, OTHER] : [];
    useEffect(() => {
      if (stage !== 'card') return;
      const key = e => { const tag = document.activeElement?.tagName; if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.activeElement?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey) return;
        const i = 'abcdefghij'.indexOf(e.key.toLowerCase()); if (i >= 0 && i < list.length) { e.preventDefault(); onPick(list[i]); } };
      document.addEventListener('keydown', key); return () => document.removeEventListener('keydown', key);
    }, [stage, options]);
    if (stage === 'typing') return <div className="bm-greet"><div className="bm-typing" role="status" aria-label={bot.name + ' is typing'}><i/><i/><i/></div></div>;
    return <div className="bm-greet">
      <div className="bm-greet-msg"><T>Hi, I'm</T> {bot.name}. What would you like me to do?</div>
      {stage === 'card' && <div className="bm-card" role="group" aria-label={window.VellumI18n.t("Pick a starting point")}>
        <div className="bm-card-h"><div><h4><T>Pick a starting point</T></h4><p>{bot.name} <T>sets itself up for whichever you choose, or type your own below.</T></p></div>
          <button type="button" className="bm-ib small" aria-label={window.VellumI18n.t("Close")} onClick={onDismiss}><Ic n="x" s={14}/></button></div>
        {list.map((o, i) => <button key={o.label} type="button" className="bm-opt" style={{animationDelay:(120 + i * 70) + 'ms'}} onClick={() => onPick(o)}>{o.label}<kbd>{'ABCDEFGHIJ'[i]}</kbd></button>)}
      </div>}
    </div>;
  }

  /* ---------- New bot (Advanced mode) ---------- */
  function NewBotDialog({roles, hasChief, onCreate, onClose}) {
    const [name, setName] = useState(''), [role, setRole] = useState(null), [chief, setChief] = useState(!hasChief), [busy, setBusy] = useState(false), [error, setError] = useState('');
    const starts = roles.filter(r => r.group === 'start'), builtins = roles.filter(r => r.group === 'built-in');
    const create = () => { setBusy(true); setError(''); onCreate({name:name.trim() || undefined, role:role || undefined, chief}).then(onClose).catch(err => { setError(errText(err)); setBusy(false); }); };
    const pick = r => <button key={r.id} type="button" className={'bm-role' + (role === r.id ? ' on' : '')} aria-pressed={role === r.id} onClick={() => setRole(role === r.id ? null : r.id)}>{r.name}<span>{r.job}</span></button>;
    return ReactDOM.createPortal(<div className="bm-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bm-dialog" role="dialog" aria-label={window.VellumI18n.t("New bot")}>
        <div className="bm-dialog-h"><h3><T>New bot</T></h3><button type="button" className="bm-ib" aria-label={window.VellumI18n.t("Close")} onClick={onClose}><Ic n="x"/></button></div>
        <label className="bm-label"><T>Name</T><input className="bm-field" value={name} placeholder={window.VellumI18n.t("Leave empty and it names itself")} maxLength={40} onChange={e => setName(e.target.value)} autoFocus/></label>
        <div className="bm-label"><T>Starting role</T></div>
        <div className="bm-roles">{starts.map(pick)}</div>
        {builtins.length > 0 && <><div className="bm-label small"><T>Built-in roles</T></div><div className="bm-roles">{builtins.map(pick)}</div></>}
        <label className="bm-row"><span><T>Make it my Chief of Staff</T><small><T>Your main point of contact. It checks in on its own and coordinates work with your other bots.</T></small></span>
          <button type="button" role="switch" aria-checked={chief} className={'bm-sw' + (chief ? ' on' : '')} onClick={() => setChief(!chief)}/></label>
        {error && <p className="bm-error" role="alert">{error}</p>}
        <div className="bm-actions"><button type="button" className="bm-btn ghost" onClick={onClose}><T>Cancel</T></button><button type="button" className="bm-btn primary" disabled={busy} onClick={create}>{busy ? 'Creating…' : 'Create bot'}</button></div>
      </div>
    </div>, document.body);
  }

  /* ---------- the bot panel (Advanced mode sections) ---------- */
  const SECTIONS = [['Overview', 'grid'], ['Identity', 'user'], ['Soul', 'sparkle'], ['Model', 'chip'], ['Permissions', 'shield'], ['History', 'history']];
  function Panel({bot, isChief, user, models, threads, activeThreadId, computer, initialSection, onUpdate, onChief, onOpenThread, onComputer, onDelete, onClose}) {
    const [open, setOpen] = useState(initialSection || null), [q, setQ] = useState('');
    const [soul, setSoul] = useState(bot.instructions || ''), [saved, setSaved] = useState(''), [error, setError] = useState('');
    useEffect(() => { setSoul(bot.instructions || ''); setSaved(''); setError(''); }, [bot.id]);
    useEffect(() => { if (initialSection) setOpen(initialSection); }, [initialSection]);
    const save = (patch, note) => onUpdate(patch).then(() => { setError(''); if (note) { setSaved(note); setTimeout(() => setSaved(''), 1600); } }).catch(err => setError(errText(err)));
    const kv = (k, v) => <div className="bm-kv"><span>{k}</span><span>{v}</span></div>;
    const body = section => {
      if (section === 'Overview') return <>{kv('Status', bot.paused ? 'Paused' : 'Ready')}{bot.engine && bot.engine !== 'vellum' && kv('Runs on', bot.engine === 'claude' ? 'Claude Code' : 'Codex')}{kv('Model', bot.model || (bot.engine && bot.engine !== 'vellum' ? 'App default' : 'Same as the composer'))}{kv('Threads', String((threads || []).length))}{kv('Chief of Staff', isChief ? 'Yes' : 'No')}
        {kv('Computer', computer?.state === 'on' ? 'On' : computer ? 'Off' : '…')}<button type="button" className="bm-btn ghost small" onClick={onComputer}><Ic n="monitor" s={14}/><T>Open its computer</T></button></>;
      if (section === 'Identity') return <>
        <label className="bm-label"><T>Name</T><input className="bm-field" defaultValue={bot.name} key={'n' + bot.id + bot.name} maxLength={40} onBlur={e => { const v = e.target.value.trim(); if (v && v !== bot.name) save({name:v}, 'Renamed'); }} onKeyDown={e => { if (e.key === 'Enter') e.target.blur(); }}/></label>
        <label className="bm-label"><T>Job</T><input className="bm-field" defaultValue={bot.job || ''} key={'j' + bot.id} placeholder={window.VellumI18n.t("What it does")} maxLength={120} onBlur={e => { if (e.target.value.trim() !== (bot.job || '')) save({job:e.target.value}, 'Saved'); }}/></label>
        <div className="bm-label"><T>Avatar</T></div>
        <div className="bm-faces">{window.VellumUI.BotFaces.userShapes.map((_, i) => <button key={i} type="button" className={bot.face?.shape === i ? 'on' : ''} aria-label={'Shape ' + (i + 1)} onClick={() => save({face:{shape:i, color:bot.face?.color || COLORS[0]}})}><Face bot={{...bot, face:{shape:i, color:bot.face?.color}}} size={30}/></button>)}</div>
        <div className="bm-faces">{COLORS.map(c => <button key={c} type="button" className={bot.face?.color === c ? 'on' : ''} aria-label={'Color ' + c} onClick={() => save({face:{shape:bot.face?.shape || 0, color:c}})}><span className="bm-swatch" style={{background:c}}/></button>)}</div>
        <div className="bm-row"><span><T>Chief of Staff</T><small><T>Your main point of contact.</T></small></span><button type="button" role="switch" aria-checked={isChief} className={'bm-sw' + (isChief ? ' on' : '')} onClick={onChief}/></div></>;
      if (section === 'Soul') return <><p className="bm-hint"><T>Tell</T> {bot.name} <T>how to work for you.</T></p>
        <textarea className="bm-field area" value={soul} maxLength={8000} placeholder={'How should ' + bot.name + ' work? What should it always or never do?'} onChange={e => setSoul(e.target.value)}/>
        <button type="button" className="bm-btn primary small" disabled={soul === (bot.instructions || '')} onClick={() => save({instructions:soul}, 'Saved')}><T>Save</T></button></>;
      if (section === 'Model') { const E = window.VellumUI.EnginesSettings;
        return <>{E ? <E.BotEngine bot={bot} vellumModels={models} onSave={save}/> : <label className="bm-label"><T>Model</T><select className="bm-field" value={bot.model || ''} onChange={e => save({model:e.target.value || null}, 'Saved')}>
          <option value=""><T>Same as the composer</T></option>{(models || []).map(m => <option key={m.id} value={m.id}>{m.label || m.name || m.id}</option>)}</select></label>}
        {(bot.engine || 'vellum') === 'vellum' && <label className="bm-label"><T>Reasoning</T><select className="bm-field" value={bot.reasoning || 'default'} onChange={e => save({reasoning:e.target.value}, 'Saved')}>{['default', 'low', 'medium', 'high'].map(v => <option key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</option>)}</select></label>}</>; }
      if (section === 'Permissions') return <><p className="bm-hint"><T>Before</T> {bot.name} <T>acts</T></p>
        {[['ask', 'Ask', 'Checks before changes'], ['full', 'Full', 'Acts without checking']].map(([v, l, h]) => <button key={v} type="button" className="bm-radio-row" aria-pressed={(bot.approval || 'ask') === v} onClick={() => save({approval:v}, 'Saved')}><span className={'bm-radio' + ((bot.approval || 'ask') === v ? ' on' : '')}/><span>{l}<small>{h}</small></span></button>)}</>;
      if (section === 'History') return <>{(threads || []).map(t => <button key={t.id} type="button" className="bm-kv link" onClick={() => onOpenThread(t.id)}><span>{t.title || 'New thread'}</span><span>{t.id === activeThreadId ? 'Open' : (t.messages || []).length + ' messages'}</span></button>)}{!(threads || []).length && <p className="bm-hint"><T>No threads yet.</T></p>}</>;
      return null;
    };
    const sections = SECTIONS.filter(([name]) => user || ['Overview', 'History'].includes(name)).filter(([name]) => !q || name.toLowerCase().includes(q.toLowerCase()));
    return <aside className="bm-panel" aria-label={bot.name + "'s profile"}>
      <div className="bm-panel-h"><h3>{bot.name}</h3><button type="button" className="bm-ib" aria-label={window.VellumI18n.t("Close")} onClick={onClose}><Ic n="x"/></button></div>
      <label className="bm-psearch"><Ic n="search" s={15}/><input placeholder={window.VellumI18n.t("Search")} value={q} onChange={e => setQ(e.target.value)}/></label>
      {sections.map(([name, icon]) => <div key={name} className={'bm-acc' + (open === name ? ' open' : '')}>
        <button type="button" aria-expanded={open === name} onClick={() => setOpen(open === name ? null : name)}><Ic n={icon}/>{name}<Ic n="down" s={14} className="chev"/></button>
        {open === name && <div className="bm-accb">{body(name)}</div>}
      </div>)}
      {(saved || error) && <p className={error ? 'bm-error' : 'bm-saved'} role="status">{error || saved}</p>}
      {user && <div className="bm-panel-foot">
        <button type="button" className="bm-btn ghost small" onClick={() => save({paused:!bot.paused}, bot.paused ? 'Resumed' : 'Paused')}><Ic n={bot.paused ? 'play' : 'pause'} s={14}/>{bot.paused ? 'Resume bot' : 'Pause bot'}</button>
        <button type="button" className="bm-btn danger-ghost small" onClick={onDelete}><Ic n="trash" s={14}/><T>Delete bot</T></button>
      </div>}
    </aside>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.Bots = {useBotRoster, useStored, Sidebar, ChatHeader, Greeting, NewBotDialog, Panel, Menu, useMenu, Confirm, botMenuItems, Icon:Ic, ADV_KEY, ACT_KEY};
})();
