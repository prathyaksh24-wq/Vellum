/* Bots mode organisation, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
   departments and group chats in the sidebar (Sidebar.tsx, SidebarSectionHeader.tsx, SidebarBotDrag.tsx,
   SidebarNewRoomPanel.tsx, TeamDialog.tsx, BotPickerList.tsx), the + menu, the Team map (TeamMapPage.tsx,
   TeamCanvas.tsx) and Published apps. Wording and sizes follow it; faces are Vellum's.
   Departments, group chats and the map live in the backend (/api/bots/org, agent.bots.org), which also runs group chats.
   No object-rest destructuring here: in-page Babel declares its helper globally and files using it collide. */
(function () {
  const {useState, useEffect, useRef, useMemo, useCallback} = React;
  const UI = window.VellumUI = window.VellumUI || {};
  const R = UI.BotsRoutines;
  if (!R) return;
  const BaseIc = R.Ic;
  const P = {
    users:'M18 21a8 8 0 0 0-16 0M10 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3',
    folderPlus:'M12 10v6M9 13h6M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
    template:'M4 3h16a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 14h7a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM16 14h5M16 18h5',
    folderInput:'M2 9V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-1M2 13h10M9 16l3-3-3-3',
    chatPlus:'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zM12 8v6M9 11h6',
    bot:'M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM2 14h2M20 14h2M15 13v2M9 13v2',
    squarePen:'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z',
    apps:'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
    more:'M5 12h.01M12 12h.01M19 12h.01', minus:'M5 12h14', crown:'m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zM5 20h14',
    book:'M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z',
    brain:'M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18ZM12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z',
    message:'M7.9 20A9 9 0 1 0 4 16.1L2 22Z', arrowRight:'M5 12h14M12 5l7 7-7 7', rocket:'M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09zM12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2zM9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5',
    upload:'M12 3v12M17 8l-5-5-5 5M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4',
    star:'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z',
    arrowUp:'m5 12 7-7 7 7M12 19V5',
    link:'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  };
  const Ic = props => P[props.n] ? <svg className={'om-ic' + (props.className ? ' ' + props.className : '')} width={props.s || 16} height={props.s || 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[props.n]}/></svg> : <BaseIc n={props.n} s={props.s} className={props.className}/>;
  const cx = (...parts) => parts.filter(Boolean).join(' ');
  const Face = props => UI.BotFace ? <UI.BotFace bot={props.bot.id} face={props.bot.face} size={props.size || 28} state={props.state || 'idle'} label={props.bot.name}/> : <span className="om-face-fallback"/>;
  const useEscape = onClose => useEffect(() => { const key = e => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);

  /* ---------- departments, which bot is in which, group chats and the map: /api/bots/org ---------- */
  // Each change shows at once and is saved to the backend, which then sends back its copy. Which sections are
  // folded stays on this device. What this device kept before the backend existed is sent to it once.
  const KEY = 'vellum-bots-org', IMPORTED_KEY = 'vellum-bots-org-imported', FOLD_KEY = 'vellum-bots-org-folded';
  const oapi = () => window.VellumApi && window.VellumApi.botOrg;
  const blank = () => ({departments:[], deptInfo:{}, botDept:{}, groups:[], collapsed:{}, mapOrder:{}, mapPos:{}, loaded:false, error:''});
  const readLocal = () => { try { return Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { return blank(); } };
  const readFolded = () => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) || 'null') || readLocal().collapsed || {}; } catch { return {}; } };
  let cache = Object.assign(oapi() ? blank() : readLocal(), {collapsed:readFolded(), loaded:!oapi()});
  const changed = () => window.dispatchEvent(new CustomEvent('vellum-bots-org-changed'));
  const read = () => cache;
  const shape = view => {
    const deptInfo = {};
    (view.departments || []).forEach(d => { deptInfo[d.name] = {instructions:d.instructions || '', updatedAt:d.updatedAt}; });
    return Object.assign({}, cache, {departments:(view.departments || []).map(d => d.name), deptInfo, botDept:view.botDept || {}, groups:view.groups || [],
      mapOrder:view.mapOrder || {}, mapPos:view.mapPos || {}, loaded:true, error:''});
  };
  let inflight = null;
  const refresh = () => {
    if (!oapi()) return Promise.resolve(cache);
    if (inflight) return inflight;
    inflight = oapi().view().then(view => { cache = shape(view); changed(); importLocalOnce(); return cache; })
      .catch(err => { cache = Object.assign({}, cache, {loaded:true, error:String(err?.detail?.message || err?.message || 'Departments could not be loaded.')}); changed(); return cache; })
      .finally(() => { inflight = null; });
    return inflight;
  };
  const fail = err => { cache = Object.assign({}, cache, {error:String(err?.detail?.message || err?.message || 'That change didn’t save.')}); changed(); refresh(); };
  // Apply locally now, then save: call(api) returns the request; the backend's copy follows.
  const apply = (fn, call) => { cache = Object.assign({}, fn(cache), {error:''}); changed(); if (oapi() && call) call(oapi()).then(refresh, fail); else if (!oapi()) { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* full */ } } return cache; };
  function importLocalOnce() {
    if (localStorage.getItem(IMPORTED_KEY)) return;
    try { localStorage.setItem(IMPORTED_KEY, String(Date.now())); } catch { /* full */ }
    const local = readLocal(), api = oapi();
    if (!local.departments.length && !local.groups.length && !Object.keys(local.mapPos).length) return;
    const have = new Set(cache.departments.map(d => d.toLowerCase()));
    const steps = [];
    local.departments.filter(d => !have.has(String(d).toLowerCase())).forEach(d =>
      steps.push(() => api.addDepartment(d, Object.keys(local.botDept).filter(id => local.botDept[id] === d)).catch(() => null)));
    local.groups.filter(g => !cache.groups.some(x => x.id === g.id)).forEach(g =>
      steps.push(() => api.addGroup({id:g.id, name:g.name, memberIds:g.memberIds, section:g.section || ''}).catch(() => null)));
    if (Object.keys(local.mapPos).length || Object.keys(local.mapOrder).length) steps.push(() => api.setMap(local.mapPos, local.mapOrder).catch(() => null));
    steps.reduce((chain, step) => chain.then(step), Promise.resolve()).then(refresh);
  }
  const org = {
    read,
    refresh,
    instructions: name => (cache.deptInfo[name] || {}).instructions || '',
    addDepartment(name, botIds, instructions) { return apply(o => { const botDept = Object.assign({}, o.botDept); (botIds || []).forEach(id => { botDept[id] = name; }); return Object.assign({}, o, {departments:[...o.departments, name], botDept}); },
      api => api.addDepartment(name, botIds || [], instructions || '')); },
    renameDepartment(from, to) { return apply(o => { const botDept = {}; Object.keys(o.botDept).forEach(id => { botDept[id] = o.botDept[id] === from ? to : o.botDept[id]; });
      return Object.assign({}, o, {departments:o.departments.map(d => d === from ? to : d), botDept, groups:o.groups.map(g => g.section === from ? Object.assign({}, g, {section:to}) : g)}); },
      api => api.updateDepartment(from, {newName:to})); },
    setInstructions(name, text) { return apply(o => { const deptInfo = Object.assign({}, o.deptInfo); deptInfo[name] = Object.assign({}, deptInfo[name], {instructions:text}); return Object.assign({}, o, {deptInfo}); },
      api => api.updateDepartment(name, {instructions:text})); },
    deleteDepartment(name) { return apply(o => { const botDept = {}; Object.keys(o.botDept).forEach(id => { if (o.botDept[id] !== name) botDept[id] = o.botDept[id]; });
      return Object.assign({}, o, {departments:o.departments.filter(d => d !== name), botDept, groups:o.groups.map(g => g.section === name ? Object.assign({}, g, {section:''}) : g)}); },
      api => api.deleteDepartment(name)); },
    moveBot(botId, dept) { return apply(o => { const botDept = Object.assign({}, o.botDept); if (dept) botDept[botId] = dept; else delete botDept[botId]; return Object.assign({}, o, {botDept}); },
      api => api.moveBot(botId, dept || null)); },
    setDepartmentBots(name, botIds) { return apply(o => { const botDept = {}; Object.keys(o.botDept).forEach(id => { if (o.botDept[id] !== name) botDept[id] = o.botDept[id]; }); botIds.forEach(id => { botDept[id] = name; }); return Object.assign({}, o, {botDept}); },
      api => api.setDepartmentBots(name, botIds)); },
    setTilePos(dept, pos) { const key = dept || '__general'; return apply(o => { const mapPos = Object.assign({}, o.mapPos); mapPos[key] = pos; return Object.assign({}, o, {mapPos}); },
      api => api.setMap({[key]:pos}, null)); },
    setOrder(dept, ids) { const key = dept || '__general'; return apply(o => { const mapOrder = Object.assign({}, o.mapOrder); mapOrder[key] = ids; return Object.assign({}, o, {mapOrder}); },
      api => api.setMap(null, {[key]:ids})); },
    moveGroup(groupId, dept) { return apply(o => Object.assign({}, o, {groups:o.groups.map(g => g.id === groupId ? Object.assign({}, g, {section:dept || ''}) : g)}),
      api => api.updateGroup(groupId, {section:dept || ''})); },
    addGroup(group) { apply(o => Object.assign({}, o, {groups:[...o.groups, group]}), api => api.addGroup({id:group.id, name:group.name, memberIds:group.memberIds, section:group.section || ''})); return group; },
    renameGroup(id, name) { return apply(o => Object.assign({}, o, {groups:o.groups.map(g => g.id === id ? Object.assign({}, g, {name}) : g)}), api => api.updateGroup(id, {name})); },
    updateGroup(id, patch) { return apply(o => Object.assign({}, o, {groups:o.groups.map(g => g.id === id ? Object.assign({}, g, patch) : g)}), api => api.updateGroup(id, patch)); },
    deleteGroup(id) { return apply(o => Object.assign({}, o, {groups:o.groups.filter(g => g.id !== id)}), api => api.deleteGroup(id)); },
    toggleCollapsed(name) { const collapsed = Object.assign({}, cache.collapsed); collapsed[name] = !collapsed[name]; cache = Object.assign({}, cache, {collapsed});
      try { localStorage.setItem(FOLD_KEY, JSON.stringify(collapsed)); } catch { /* full */ } changed(); return cache; },
  };
  function useOrg() {
    const [state, setState] = useState(read);
    useEffect(() => {
      const sync = () => setState(read());
      window.addEventListener('vellum-bots-org-changed', sync);
      if (!cache.loaded || !inflight) refresh();
      window.addEventListener('focus', refresh);
      return () => { window.removeEventListener('vellum-bots-org-changed', sync); window.removeEventListener('focus', refresh); };
    }, []);
    return state;
  }
  // "Ivy, Skye" / "Ivy, Skye 2": OpenMausBot names a new group chat from its members.
  const groupName = (names, taken) => { const base = names.slice(0, 3).join(', ') + (names.length > 3 ? ' +' + (names.length - 3) : ''); let name = base, n = 2; while (taken.includes(name)) name = base + ' ' + n++; return name; };

  /* ---------- dialogs, opened from anywhere with a window event ---------- */
  const openDialog = (kind, detail) => window.dispatchEvent(new CustomEvent('vellum-org-dialog', {detail:Object.assign({kind}, detail || {})}));
  function BotPickerList({bots, picked, onToggle, emptyHint}) {
    return <div className="og-picker">
      {bots.length === 0 && <div className="og-picker-empty">{emptyHint}</div>}
      {bots.map(b => <button key={b.id} type="button" role="checkbox" aria-checked={picked.includes(b.id)} aria-label={b.name} onClick={() => onToggle(b.id)} className="og-pick">
        <Face bot={b} size={28} state="done"/><span className="om-trunc om-grow og-14">{b.name}</span>
        <span className={cx('og-check', picked.includes(b.id) && 'on')}>{picked.includes(b.id) && <Ic n="check" s={12}/>}</span>
      </button>)}
    </div>;
  }
  function NewGroupDialog({bots, onClose, onCreated}) {
    const [picked, setPicked] = useState([]);
    useEscape(onClose);
    const toggle = id => setPicked(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
    const create = () => {
      const members = bots.filter(b => picked.includes(b.id)); if (!members.length) return;
      const o = read(), depts = Array.from(new Set(members.map(b => o.botDept[b.id] || '')));
      const group = org.addGroup({id:'grp_' + Date.now().toString(36), name:groupName(members.map(b => b.name), o.groups.map(g => g.name)), memberIds:members.map(b => b.id), section:depts.length === 1 ? depts[0] : '', createdAt:Date.now(), description:''});
      onClose(); onCreated && onCreated(group);
    };
    return <div className="og-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={window.VellumI18n.t("New group chat")} className="og-room-dialog om-pop-in">
        <div className="og-15 om-semibold og-mb3"><T>New group chat</T></div>
        <BotPickerList bots={bots} picked={picked} onToggle={toggle} emptyHint="Create a bot first. Group chats are made of bots."/>
        <button type="button" onClick={create} disabled={!picked.length} className="og-create-btn">{picked.length === 0 ? 'Create group chat' : picked.length === 1 ? 'Create group chat · 1 bot' : 'Create group chat · ' + picked.length + ' bots'}</button>
      </div>
    </div>;
  }
  function DepartmentDialog({bots, section, rename, manage, onClose, onNewBot}) {
    const o = read();
    const [name, setName] = useState(rename ? section : ''), [error, setError] = useState('');
    const [picked, setPicked] = useState(() => manage ? bots.filter(b => o.botDept[b.id] === section).map(b => b.id) : []);
    useEscape(onClose);
    const title = rename ? 'Rename department' : manage ? (picked.length ? 'Add or remove bots' : 'Add bots') : 'Create department';
    const toggle = id => setPicked(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
    const save = () => {
      const trimmed = name.trim();
      if (manage) { org.setDepartmentBots(section, picked); onClose(); return; }
      if (!trimmed) return;
      if (trimmed !== section && read().departments.includes(trimmed)) { setError('A department with that name already exists. Use Move bots on its department card.'); return; }
      if (rename) org.renameDepartment(section, trimmed); else org.addDepartment(trimmed, picked);
      onClose();
    };
    return <div className="og-scrim dark" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="og-team-dialog om-pop-in">
        <h2 className="og-17 om-semibold">{title}</h2>
        {!manage && <label className="om-block mt4"><span className="og-label"><T>Department name</T></span>
          <input autoFocus value={name} onChange={e => { setName(e.target.value); setError(''); }} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) save(); }} placeholder={window.VellumI18n.t("e.g. Marketing")} className="og-input"/></label>}
        {!rename && <div className="mt4"><div className="og-label">{manage ? 'Bots in ' + section : 'Bots'}</div>
          <BotPickerList bots={bots} picked={picked} onToggle={toggle} emptyHint="No bots yet"/>
          <button type="button" className="og-link mt2" onClick={() => { onClose(); onNewBot && onNewBot(); }}><Ic n="plus" s={14}/><T>New bot</T></button></div>}
        {error && <p role="alert" className="og-error">{error}</p>}
        <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={onClose}><T>Cancel</T></button>
          <button type="button" className="om-btn-primary" disabled={!manage && !name.trim()} onClick={save}>{rename ? 'Rename' : manage ? 'Save' : 'Create department'}</button></div>
      </div>
    </div>;
  }
  function ImportDialog({onClose}) {
    const [url, setUrl] = useState(''), [note, setNote] = useState('');
    useEscape(onClose);
    return <div className="og-scrim dark" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={window.VellumI18n.t("Import")} className="og-team-dialog om-pop-in">
        <h2 className="og-17 om-semibold"><T>Import</T></h2>
        <p className="og-13 om-dim mt1"><T>Bring in a bot or a department someone shared with you: paste its link, or choose its file.</T></p>
        <input autoFocus value={url} onChange={e => setUrl(e.target.value)} placeholder={window.VellumI18n.t("Paste a template link")} className="og-input mt4"/>
        <label className="og-file mt2"><Ic n="folderInput" s={14}/><T>Choose a file…</T><input type="file" accept=".json,.zip" hidden onChange={() => setNote('Importing a team isn’t available yet. Nothing was added.')}/></label>
        {note && <p className="og-13 om-dim mt2">{note}</p>}
        <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={onClose}><T>Cancel</T></button><button type="button" className="om-btn-primary" disabled={!url.trim()} onClick={() => setNote('Importing a team isn’t available yet. Nothing was added.')}><T>Import</T></button></div>
      </div>
    </div>;
  }
  function NewChatDialog({bots, onClose, onOpenBot, onNewThread, onNewBot}) {
    // New chat starts a fresh conversation with the chosen bot (OpenMausBot), not its last one.
    const start = id => { (onNewThread || onOpenBot)(id); onClose(); };
    const [q, setQ] = useState('');
    useEscape(onClose);
    const list = bots.filter(b => b.name.toLowerCase().includes(q.trim().toLowerCase()));
    return <div className="og-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={window.VellumI18n.t("New chat")} className="og-room-dialog wide om-pop-in">
        <div className="og-15 om-semibold"><T>New chat</T></div>
        <label className="og-to mt3"><span className="om-dim"><T>To:</T></span><input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder={window.VellumI18n.t("Start a chat with…")} onKeyDown={e => { if (e.key === 'Enter' && list[0]) start(list[0].id); }}/></label>
        <div className="og-picker mt2">{list.map(b => <button key={b.id} type="button" className="og-pick" onClick={() => start(b.id)}><Face bot={b} size={28}/><span className="om-trunc om-grow og-14">{b.name}</span><span className="og-12 om-dim"><T>Open</T></span></button>)}
          {q.trim() && !list.length && <div className="og-picker-empty">{'No bot matches “' + q.trim() + '”'}</div>}</div>
        <div className="og-newchat-foot"><button type="button" className="og-link" onClick={() => { onClose(); onNewBot(); }}><Ic n="bot" s={14}/><T>Create new bot</T></button><button type="button" className="og-link" onClick={() => { onClose(); openDialog('group'); }}><Ic n="users" s={14}/><T>Create group chat</T></button></div>
      </div>
    </div>;
  }
  // A department's or a group chat's shared instructions: every bot in it reads them (OpenMausBot's section context
  // and room bulletin).
  function InstructionsDialog({section, groupId, onClose}) {
    const group = groupId ? read().groups.find(g => g.id === groupId) : null;
    const [text, setText] = useState(group ? group.bulletin || '' : org.instructions(section));
    useEscape(onClose);
    const limit = group ? 8000 : 24000, title = 'Shared instructions · ' + (group ? group.name : section);
    const save = () => { if (group) org.updateGroup(group.id, {bulletin:text}); else org.setInstructions(section, text); onClose(); };
    return <div className="og-scrim dark" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="og-team-dialog om-pop-in">
        <h2 className="og-17 om-semibold">{title}</h2>
        <p className="og-13 om-dim mt2 om-relaxed">{group ? 'Every bot reads these on each turn in this group chat.' : 'Every bot in ' + section + ' reads these in all its chats. A bot’s own instructions win where they differ.'}</p>
        <textarea autoFocus value={text} maxLength={limit} onChange={e => setText(e.target.value)} rows={8} className="og-input og-textarea mt3" placeholder={window.VellumI18n.t("e.g. Cite a source for every claim. Write in British English.")}/>
        <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={onClose}><T>Cancel</T></button><button type="button" className="om-btn-primary" onClick={save}><T>Save</T></button></div>
      </div>
    </div>;
  }
  // Who answers a plain message, turns each bot takes, and the group's shared instructions (OpenMausBot room settings).
  function GroupSettingsDialog({groupId, bots, onClose}) {
    const group = read().groups.find(g => g.id === groupId);
    const members = group ? group.memberIds.map(id => bots.find(b => b.id === id)).filter(Boolean) : [];
    const current = group ? group.defaultResponder || {} : {};
    const [answers, setAnswers] = useState(current.kind === 'member' ? current.botId : current.kind || 'auto');
    const [turns, setTurns] = useState(group ? group.turnsPerMember || 1 : 1);
    const [bulletin, setBulletin] = useState(group ? group.bulletin || '' : '');
    useEscape(onClose);
    if (!group) return null;
    const save = () => {
      const kind = ['auto', 'everyone', 'mentions'].includes(answers) ? answers : 'member';
      const defaultResponder = kind === 'member' ? {kind, botId:answers} : kind === 'auto' ? {kind, fallbackBotId:group.memberIds[0]} : {kind};
      org.updateGroup(group.id, {defaultResponder, turnsPerMember:Number(turns), bulletin});
      onClose();
    };
    return <div className="og-scrim dark" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={'Settings · ' + group.name} className="og-team-dialog om-pop-in">
        <h2 className="og-17 om-semibold">{group.name}</h2>
        <label className="om-block mt4"><span className="og-label"><T>Who answers a message that mentions nobody</T></span>
          <select value={answers} onChange={e => setAnswers(e.target.value)} className="og-input">
            {members.length > 1 && <option value="auto"><T>Auto: the group decides who it’s for</T></option>}
            {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            {members.length > 1 && <option value="everyone"><T>Everyone, in turn</T></option>}
            <option value="mentions"><T>Only bots mentioned with @</T></option>
          </select></label>
        <label className="om-block mt3"><span className="og-label"><T>Turns each bot takes per message</T></span>
          <select value={turns} onChange={e => setTurns(e.target.value)} className="og-input">{[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        <label className="om-block mt3"><span className="og-label"><T>Shared instructions</T></span>
          <textarea value={bulletin} maxLength={8000} onChange={e => setBulletin(e.target.value)} rows={4} className="og-input og-textarea" placeholder={window.VellumI18n.t("Every bot reads these on each turn here.")}/></label>
        <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={onClose}><T>Cancel</T></button><button type="button" className="om-btn-primary" onClick={save}><T>Save</T></button></div>
      </div>
    </div>;
  }
  function Dialogs({bots, onOpenBot, onNewThread, onNewBot, onOpenGroup}) {
    const [dialog, setDialog] = useState(null);
    useEffect(() => { const on = e => setDialog(e.detail); window.addEventListener('vellum-org-dialog', on); return () => window.removeEventListener('vellum-org-dialog', on); }, []);
    if (!dialog) return null;
    const close = () => setDialog(null);
    const root = <div className="om-root og-dialog-root">{
      dialog.kind === 'group' ? <NewGroupDialog bots={bots} onClose={close} onCreated={g => onOpenGroup && onOpenGroup(g.id)}/>
      : dialog.kind === 'department' ? <DepartmentDialog bots={bots} section={dialog.section} rename={dialog.rename} manage={dialog.manage} onClose={close} onNewBot={onNewBot}/>
      : dialog.kind === 'import' ? <ImportDialog onClose={close}/>
      : dialog.kind === 'instructions' ? <InstructionsDialog section={dialog.section} groupId={dialog.groupId} onClose={close}/>
      : dialog.kind === 'groupSettings' ? <GroupSettingsDialog groupId={dialog.groupId} bots={bots} onClose={close}/>
      : dialog.kind === 'newchat' ? <NewChatDialog bots={bots} onClose={close} onOpenBot={onOpenBot} onNewThread={onNewThread} onNewBot={onNewBot}/>
      : dialog.kind === 'confirm' ? <ConfirmBox title={dialog.title} body={dialog.body} confirm={dialog.confirm} tone={dialog.tone} onConfirm={() => { close(); dialog.onConfirm(); }} onCancel={close}/> : null}</div>;
    return ReactDOM.createPortal(root, document.body);
  }
  function ConfirmBox({title, body, confirm, tone, onConfirm, onCancel}) {
    useEscape(onCancel);
    return <div className="og-scrim dark" onMouseDown={e => e.target === e.currentTarget && onCancel()}>
      <div role="alertdialog" aria-label={title} className="og-team-dialog om-pop-in"><h2 className="og-17 om-semibold">{title}</h2>{body && <p className="og-13 om-dim mt2 om-relaxed">{body}</p>}
        <div className="og-actions"><button type="button" className="om-btn-ghost" onClick={onCancel}><T>Cancel</T></button><button type="button" autoFocus className={tone === 'neutral' ? 'om-btn-primary' : 'og-btn-danger'} onClick={onConfirm}>{confirm}</button></div></div>
    </div>;
  }
  const confirmDeleteDepartment = name => openDialog('confirm', {title:'Delete ' + name + ' department?', body:'Bots and group chats move to General with their conversations intact. The department and its shared instructions are deleted. This cannot be undone.', confirm:'Delete department', onConfirm:() => org.deleteDepartment(name)});
  const confirmDeleteGroup = (group, after) => openDialog('confirm', {title:'Delete ' + group.name + '?', body:'This permanently deletes the ' + group.name + ' group chat, its messages, and every thread in it, and turns off the routines that run there. The bots in it are not deleted. This cannot be undone.', confirm:'Delete group chat', onConfirm:() => { org.deleteGroup(group.id); after && after(); }});

  /* ---------- the + menu (OpenMausBot Sidebar plus menu) ---------- */
  function plusMenuItems({advanced, bot, onNewChat, onNewConversation, onNewBot, onTemplates}) {
    return [
      advanced ? {icon:'chat', label:'New chat', onClick:() => openDialog('newchat')} : bot && {icon:'edit', label:'New conversation with ' + bot.name, onClick:onNewConversation},
      !advanced && bot && '-',
      {icon:'bot', label:'New bot', kbd:advanced ? 'Ctrl N' : undefined, onClick:onNewBot},
      {icon:'users', label:'New group chat', onClick:() => openDialog('group')},
      {icon:'folderplus', label:'Add department', onClick:() => openDialog('department')},
      {icon:'grid', label:'Templates', onClick:onTemplates || onNewBot},
      {icon:'archive', label:'Import…', onClick:() => openDialog('import')},
    ].filter(Boolean);
  }

  /* ---------- sidebar body: departments, bots, group chats, drag and drop ---------- */
  const DRAG = 'application/x-vellum-sidebar-bot', GDRAG = 'application/x-vellum-sidebar-group';
  function StackedFaces({members, size = 40}) {
    const shown = members.slice(0, 2);
    if (!shown.length) return <span className="og-room-mark" style={{width:size, height:size}}><Ic n="users" s={18}/></span>;
    if (shown.length === 1) return <span className="og-stack" style={{width:size, height:size}}><Face bot={shown[0]} size={size}/></span>;
    return <span className="og-stack" style={{width:size, height:size}}><span className="a"><Face bot={shown[0]} size={size * .66}/></span><span className="b"><Face bot={shown[1]} size={size * .66}/></span></span>;
  }
  function SectionHeader({name, count, collapsed, onToggle, onMenu, dropProps, dropping}) {
    return <div className={cx('og-sec', dropping && 'drop')} {...dropProps} data-section={name} onContextMenu={onMenu ? e => { e.preventDefault(); onMenu(e); } : undefined}>
      <button type="button" className="og-sec-btn" aria-expanded={!collapsed} aria-label={(collapsed ? 'Expand ' : 'Collapse ') + name} onClick={onToggle}>
        <span className="om-trunc og-sec-name">{name}</span>{count != null && <span className="og-sec-count">{count}</span>}
        <Ic n={collapsed ? 'right' : 'down'} s={12} className="og-sec-chev"/>
      </button>
      {onMenu && <button type="button" className="og-sec-more" aria-label={'Actions for ' + name + ' department'} title={'Actions for ' + name + ' department'} onClick={onMenu}><Ic n="more" s={14}/></button>}
    </div>;
  }
  function SidebarBody({rows, chiefId, advanced, renderBot, page, onOpenGroup, openMenu, onNewBot}) {
    const o = useOrg();
    const [over, setOver] = useState(null);
    // OpenMausBot's SidebarBotDrag: the bot being dragged, and where it would land (above or below a bot, or onto
    // a bot outside any department to start a new department with it). The order is shared with the Team map.
    const [dragging, setDragging] = useState(null), [rowDrop, setRowDrop] = useState(null);
    const byId = id => rows.find(r => r.bot.id === id)?.bot;
    const deptOf = id => (o.departments.includes(o.botDept[id]) ? o.botDept[id] : '');
    const ordered = (list, dept) => { const order = o.mapOrder[dept || '__general'] || []; const rank = r => { const i = order.indexOf(r.bot.id); return i < 0 ? 1e6 + list.indexOf(r) : i; }; return list.slice().sort((a, b) => rank(a) - rank(b)); };
    const listIds = (dept, without) => ordered(rows.filter(r => r.bot.id !== chiefId && r.bot.id !== without && deptOf(r.bot.id) === dept), dept).map(r => r.bot.id);
    const endDrag = () => { setDragging(null); setRowDrop(null); setOver(null); };
    const placeBot = (botId, targetId, place) => {
      const dept = deptOf(targetId), ids = listIds(dept, botId), at = ids.indexOf(targetId);
      ids.splice(place === 'before' ? at : at + 1, 0, botId);
      if (deptOf(botId) !== dept) org.moveBot(botId, dept);
      org.setOrder(dept, ids);
    };
    const startDepartment = (botId, targetId) => {
      let name = 'New department', n = 2; while (o.departments.includes(name)) name = 'New department ' + n++;
      org.addDepartment(name, [targetId, botId]); org.setOrder(name, [targetId, botId]);
      openDialog('department', {section:name, rename:true});
    };
    const drop = dept => ({
      onDragOver: e => { if (!e.dataTransfer.types.includes(DRAG) && !e.dataTransfer.types.includes(GDRAG)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (over !== dept) setOver(dept); },
      onDragLeave: e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setOver(cur => cur === dept ? null : cur); },
      onDrop: e => { e.preventDefault(); endDrag(); const bot = e.dataTransfer.getData(DRAG), group = e.dataTransfer.getData(GDRAG);
        // Dropped on a department rather than on a bot: it joins the end of that list.
        if (bot && bot !== chiefId && deptOf(bot) !== dept) { org.moveBot(bot, dept); org.setOrder(dept, [...listIds(dept, bot), bot]); }
        if (group) org.moveGroup(group, dept); },
    });
    const placeAt = (e, targetId) => { const box = e.currentTarget.getBoundingClientRect(), f = box.height ? (e.clientY - box.top) / box.height : .5;
      const canGroup = targetId !== chiefId && dragging !== chiefId && !deptOf(targetId) && !deptOf(dragging);
      return canGroup && f > .25 && f < .75 ? 'group' : f < .5 ? 'before' : 'after'; };
    const dragBot = id => ({draggable:true,
      onDragStart:e => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(DRAG, id); e.dataTransfer.setData('text/plain', id); setDragging(id); },
      onDragEnd:endDrag,
      onDragOver:e => { if (!e.dataTransfer.types.includes(DRAG) || !dragging || id === chiefId || dragging === chiefId) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move';
        if (over) setOver(null);
        const next = id === dragging ? null : {id, place:placeAt(e, id)};
        if (next ? (!rowDrop || rowDrop.id !== next.id || rowDrop.place !== next.place) : rowDrop) setRowDrop(next); },
      onDrop:e => { if (!e.dataTransfer.types.includes(DRAG)) return; const moving = e.dataTransfer.getData(DRAG);
        if (moving === chiefId || id === chiefId) return; e.preventDefault(); e.stopPropagation(); const place = id === moving ? null : placeAt(e, id); endDrag();
        if (!moving || !place) return; if (place === 'group') startDepartment(moving, id); else placeBot(moving, id, place); }});
    // Alt + Up / Down moves the focused bot one place within its list, as in OpenMausBot.
    const stepBot = (e, id) => { if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || id === chiefId) return; e.preventDefault();
      const dept = deptOf(id), ids = listIds(dept), at = ids.indexOf(id), to = at + (e.key === 'ArrowUp' ? -1 : 1);
      if (at < 0 || to < 0 || to >= ids.length) return; ids.splice(at, 1); ids.splice(to, 0, id); org.setOrder(dept, ids);
      requestAnimationFrame(() => { const node = document.querySelector('[data-sidebar-bot="' + CSS.escape(id) + '"]'); if (node) node.focus(); }); };
    const botItem = r => { const place = rowDrop && rowDrop.id === r.bot.id ? rowDrop.place : null;
      return <div key={r.bot.id} data-sidebar-bot={r.bot.id} tabIndex={-1} className={cx('og-drag', dragging === r.bot.id && 'dragging', place === 'group' && 'group')} {...dragBot(r.bot.id)} onKeyDown={e => stepBot(e, r.bot.id)}>
        {(place === 'before' || place === 'after') && <span aria-hidden="true" className={'og-drop-line ' + place}/>}{renderBot(r)}</div>; };
    const groupRow = g => { const members = g.memberIds.map(byId).filter(Boolean), sel = page === 'group:' + g.id;
      return <div key={g.id} role="listitem" draggable onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(GDRAG, g.id); }} className={cx('bm-bot og-group-row', sel && 'sel')} onClick={() => onOpenGroup(g.id)}
        onContextMenu={e => { e.preventDefault(); openMenu(e, groupMenu(g)); }}>
        <span className="bm-face"><StackedFaces members={members} size={40}/></span>
        <span className="bm-meta"><span className="bm-name"><span className="nm">{g.name}</span>
          <span className="bm-acts" onClick={e => e.stopPropagation()}><button type="button" title={window.VellumI18n.t("More")} aria-label={g.name + ' options'} onClick={e => openMenu(e, groupMenu(g))}><Ic n="more" s={15}/></button></span></span>
          <span className="bm-sub">{g.description || members.map(m => m.name).join(', ') || 'No bots'}</span></span>
      </div>; };
    const groupMenu = g => [
      {icon:'pencil', label:'Rename group chat', onClick:() => { const name = window.prompt('Rename group chat', g.name); if (name && name.trim()) org.renameGroup(g.id, name.trim()); }},
      {heading:'Move to department'},
      ...o.departments.map(d => ({icon:g.section === d ? 'check' : 'folderplus', label:d, onClick:() => org.moveGroup(g.id, d)})),
      g.section && {icon:'right', label:'Move to General', onClick:() => org.moveGroup(g.id, '')},
      '-', {icon:'trash', label:'Delete group chat', danger:true, onClick:() => confirmDeleteGroup(g)},
    ].filter(Boolean);
    const deptMenu = name => [
      {icon:'users', label:'Add bots', onClick:() => openDialog('department', {section:name, manage:true})},
      {icon:'bot', label:'New bot', onClick:onNewBot},
      {icon:'book', label:'Shared instructions', onClick:() => openDialog('instructions', {section:name})},
      {icon:'pencil', label:'Rename department', onClick:() => openDialog('department', {section:name, rename:true})},
      '-', {icon:'trash', label:'Delete department', danger:true, onClick:() => confirmDeleteDepartment(name)},
    ];
    const chief = rows.find(r => r.bot.id === chiefId);
    const others = rows.filter(r => r.bot.id !== chiefId);
    const general = ordered(others.filter(r => !deptOf(r.bot.id)), '');
    const generalGroups = o.groups.filter(g => !o.departments.includes(g.section));
    return <>
      {chief && (advanced ? botItem(chief) : null)}
      {o.departments.map(name => { const bots = ordered(others.filter(r => deptOf(r.bot.id) === name), name), groups = o.groups.filter(g => g.section === name), collapsed = !!o.collapsed[name];
        return <div key={name} className={cx('og-dept', over === name && 'drop')} {...drop(name)}>
          <SectionHeader name={name} count={bots.length + groups.length} collapsed={collapsed} onToggle={() => org.toggleCollapsed(name)} onMenu={e => openMenu(e, deptMenu(name))}/>
          {!collapsed && <>{bots.map(botItem)}{groups.map(groupRow)}{!bots.length && !groups.length && <p className="og-dept-empty"><T>Drag bots here</T></p>}</>}
        </div>; })}
      <div className={cx('og-dept', over === '' && 'drop')} {...drop('')}>
        {(o.departments.length > 0 || advanced) && <SectionHeader name="Bots" count={o.departments.length ? general.length : null} collapsed={!!o.collapsed.__general} onToggle={() => org.toggleCollapsed('__general')}/>}
        {!o.collapsed.__general && general.map(botItem)}
        {!o.collapsed.__general && !general.length && !o.departments.length && advanced && <p className="sb-empty"><T>No other bots yet. Press + to make one.</T></p>}
      </div>
      {generalGroups.length > 0 && <div className="og-dept">
        <SectionHeader name="Group chats" collapsed={!!o.collapsed.__groups} onToggle={() => org.toggleCollapsed('__groups')}/>
        {!o.collapsed.__groups && generalGroups.map(groupRow)}
      </div>}
    </>;
  }

  /* ---------- a group chat (OpenMausBot GroupView): the backend runs each round ---------- */
  const RESPONDER_LINE = (group, members) => { const d = group.defaultResponder || {};
    if (d.kind === 'member') { const m = members.find(x => x.id === d.botId); return (m ? m.name : 'One bot') + ' answers unless you mention someone.'; }
    if (d.kind === 'everyone') return 'Everyone answers, in turn.';
    if (d.kind === 'mentions') return 'Only bots you mention with @ answer.';
    return 'Mention a bot with @ to ask it, or just write and the group decides who answers.'; };
  function useRoom(groupId) {
    const [room, setRoom] = useState({messages:[], working:null, busy:false, loaded:false, error:''});
    const load = useCallback(() => oapi() ? oapi().messages(groupId).then(data => { setRoom({messages:data.messages || [], working:data.working || null, busy:!!data.busy, loaded:true, error:''}); return data; })
      .catch(err => { setRoom(r => Object.assign({}, r, {loaded:true, error:String(err?.detail?.message || err?.message || 'Messages could not be loaded.')})); return null; }) : Promise.resolve(null), [groupId]);
    useEffect(() => {
      let stopped = false, timer = null;
      // Every second and a half while bots answer; every ten seconds otherwise.
      const tick = () => load().then(data => { if (!stopped) timer = setTimeout(tick, data && data.busy ? 1500 : 10000); });
      tick();
      return () => { stopped = true; clearTimeout(timer); };
    }, [load]);
    return [room, load, setRoom];
  }
  function GroupView({groupId, bots, onBack, onOpenBot}) {
    const o = useOrg(), group = o.groups.find(g => g.id === groupId);
    const [text, setText] = useState(''), [note, setNote] = useState('');
    const [room, load, setRoom] = useRoom(groupId);
    const endRef = useRef(null);
    useEffect(() => { endRef.current && endRef.current.scrollIntoView({block:'end'}); }, [room.messages.length, room.working && room.working.botId]);
    if (!group) return <main className="om-page og-group"><div className="og-center om-dim">{o.loaded ? 'This group chat no longer exists.' : 'Loading…'}</div></main>;
    const members = group.memberIds.map(id => bots.find(b => b.id === id)).filter(Boolean);
    const send = () => {
      const message = text.trim();
      if (!message || !oapi()) return;
      setText(''); setNote('');
      setRoom(r => Object.assign({}, r, {busy:true, messages:[...r.messages, {id:'pending', role:'user', text:message, at:Date.now()}]}));
      oapi().send(groupId, message).then(load, err => { setText(message); setNote(String(err?.detail?.message || err?.message || 'It wasn\u2019t sent.')); load(); });
    };
    const stop = () => oapi() && oapi().stop(groupId).then(load);
    const faceOf = id => bots.find(b => b.id === id);
    return <main className="om-page og-group om-workspace-in" aria-label={group.name}>
      <header className="og-group-head">
        <button type="button" className="og-group-pill" title={window.VellumI18n.t("Group chat settings")} onClick={() => openDialog('groupSettings', {groupId})}><StackedFaces members={members} size={26}/><span className="om-trunc">{group.name}</span></button>
        <div className="og-group-acts"><button type="button" className="og-round" title={window.VellumI18n.t("Delete group chat")} aria-label={window.VellumI18n.t("Delete group chat")} onClick={() => confirmDeleteGroup(group, onBack)}><Ic n="trash" s={15}/></button></div>
      </header>
      <div className="og-group-body">
        <div className="og-group-hero">
          <StackedFaces members={members} size={64}/>
          <h2 className="og-17 om-semibold mt3">{group.name}</h2>
          <p className="og-13 om-dim">{members.length === 1 ? '1 bot' : members.length + ' bots'} · {group.section || 'General'}</p>
          <div className="og-member-chips">{members.map(m => <button key={m.id} type="button" className="og-member" onClick={() => onOpenBot(m.id)}><Face bot={m} size={20}/>{m.name}</button>)}</div>
          <p className="og-13 om-dim mt3">{RESPONDER_LINE(group, members)}</p>
        </div>
        <div className="og-room-log" role="log" aria-live="polite">
          {room.messages.map(m => m.role === 'note'
            ? <p key={m.id} className="og-room-note og-12 om-dim">{m.text}</p>
            : m.role === 'user'
              ? <div key={m.id} className="og-room-line mine"><div className="og-room-bubble">{m.text}</div></div>
              : <div key={m.id} className="og-room-line">
                  {faceOf(m.botId) ? <Face bot={faceOf(m.botId)} size={28} state="done"/> : <span className="om-face-fallback"/>}
                  <div className="om-min"><div className="og-12 om-semibold">{m.name}{m.hop ? <span className="om-dim og-room-meta"> <T>· asked by a teammate</T></span> : null}</div>
                    <div className="og-room-text">{m.text}</div></div>
                </div>)}
          {room.working && <div className="og-room-line og-room-working">{faceOf(room.working.botId) && <Face bot={faceOf(room.working.botId)} size={28} state="working"/>}<span className="og-12 om-dim">{room.working.name} <T>is answering…</T></span></div>}
          {room.error && <p role="alert" className="og-room-note og-12">{room.error}</p>}
          <div ref={endRef}/>
        </div>
      </div>
      <div className="og-group-dock">
        {note && <p className="og-12 om-dim og-note">{note}</p>}
        <div className="og-composer"><textarea rows={1} value={text} onChange={e => setText(e.target.value)} placeholder={'Message ' + group.name}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}/>
          {room.busy
            ? <button type="button" className="og-send" aria-label={window.VellumI18n.t("Stop")} title={window.VellumI18n.t("Stop")} onClick={stop}><Ic n="pause" s={15}/></button>
            : <button type="button" className="og-send" disabled={!text.trim()} aria-label={window.VellumI18n.t("Send")} onClick={send}><Ic n="send" s={15}/></button>}</div>
      </div>
    </main>;
  }

  /* ---------- Team map (OpenMausBot TeamMapPage + TeamCanvas) ---------- */
  const CARD_W = 236, CARD_H = 126, TILE_GAP = 40;
  function BotCard({bot, chief, model, live, onOpen, onEdit, onDragStart, onDragEnd, onCardOver, onCardDrop, insertion, dragging, tagged, sent}) {
    return <div className="og-card-slot" onDragOver={onCardOver} onDrop={onCardDrop}>
      {insertion && <div className={cx('og-insert', insertion)}/>}
      <article className={cx('og-card', dragging && 'dragging', tagged && 'tagged')} draggable onDragStart={onDragStart} onDragEnd={onDragEnd}
        onKeyDown={e => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && onCardDrop) { e.preventDefault(); onCardDrop(null, e.key === 'ArrowUp' ? -1 : 1); } }}>
      {sent !== undefined && <span key={sent} aria-hidden="true" className="og-sent-flash"/>}
      <button type="button" className="og-card-top" title={window.VellumI18n.t("Drag to arrange · Alt + ↑ / ↓ to reorder")} aria-label={'Edit ' + bot.name} onClick={onEdit}>
        <Face bot={bot} size={38}/>
        <span className="om-min om-grow"><span className="og-card-name"><span className="om-trunc">{bot.name}</span>{chief && <Ic n="crown" s={12} className="og-crown"/>}</span>
          <span className="og-card-title om-trunc">{bot.title || (chief ? 'Chief of Staff' : 'Bot')}</span></span>
      </button>
      <div className="og-card-foot">
        <button type="button" className="og-icon-btn" aria-label={'Open chat with ' + bot.name} title={window.VellumI18n.t("Open chat")} onClick={onOpen}><Ic n="message" s={15}/></button>
        {live && <span className="og-status"><span/><T>Working</T></span>}
        <span className="og-card-model"><Ic n="sparkles" s={12}/><span className="om-trunc">{model || 'Default model'}</span></span>
      </div>
    </article></div>;
  }
  /* Message bots from the Team map (OpenMausBot MapComposer.tsx + lib/map-composer.ts): tag bots, a department or
     @everyone; each bot gets it as a normal message in its own chat, and the map stays open. @everyone goes to the
     Chief of Staff, who passes it on. */
  function mapTargets(text, bots, teams, deptOf) {
    const names = [
      ...bots.map(b => ({name:b.name, tag:{kind:'bot', ids:[b.id]}})),
      ...teams.map(t => ({name:t.name, tag:{kind:'team', ids:bots.filter(b => deptOf(b.id) === t.key).map(b => b.id)}})),
      {name:'everyone', tag:{kind:'everyone', ids:bots.map(b => b.id)}}, {name:'all', tag:{kind:'everyone', ids:bots.map(b => b.id)}},
    ].sort((a, b) => b.name.length - a.name.length);
    const tags = [], spans = [];
    let at = -1;
    while ((at = text.indexOf('@', at + 1)) !== -1) {
      if (at > 0 && /[\p{L}\p{N}_]/u.test(text[at - 1])) continue;
      const rest = text.slice(at + 1);
      const match = names.find(n => rest.slice(0, n.name.length).toLowerCase() === n.name.toLowerCase() && !/^[\p{L}\p{N}_]/u.test(rest.slice(n.name.length)));
      if (match) { tags.push(match.tag); spans.push([at, at + 1 + match.name.length]); at += match.name.length; }
    }
    const words = spans.reduceRight((rest, span) => rest.slice(0, span[0]) + rest.slice(span[1]), text).replace(/\s+/g, ' ').trim();
    return {ids:Array.from(new Set(tags.flatMap(t => t.ids))), tags, words};
  }
  function mapDelivery(targets, chief) {
    if (!targets.tags.some(t => t.kind === 'everyone') || !chief) return {ids:targets.ids};
    const named = targets.tags.filter(t => t.kind !== 'everyone').flatMap(t => t.ids);
    return {ids:Array.from(new Set([chief.id].concat(named))), chief};
  }
  function mentionAt(text, caret) {
    const before = text.slice(0, caret), at = before.lastIndexOf('@');
    if (at < 0 || (at > 0 && /[\p{L}\p{N}_]/u.test(before[at - 1]))) return null;
    const query = before.slice(at + 1);
    return /[\n@]/.test(query) || query.length > 40 ? null : {start:at, query};
  }
  function MapComposer({bots, chiefId, teams, deptOf, onTagged, onSent, onOpenBot, onSendToBots}) {
    const [text, setText] = useState(''), [caret, setCaret] = useState(0), [dismissedAt, setDismissedAt] = useState(null), [highlight, setHighlight] = useState(0), [sent, setSent] = useState(null);
    const inputRef = useRef(null), listRef = useRef(null);
    const chief = bots.find(b => b.id === chiefId);
    const targets = useMemo(() => mapTargets(text, bots, teams, deptOf), [text, bots, teams]);
    const preview = mapDelivery(targets, chief);
    const key = preview.ids.join(',');
    useEffect(() => { onTagged(key ? key.split(',') : []); }, [key]);
    useEffect(() => () => onTagged([]), []);
    const mention = mentionAt(text, caret);
    const choices = useMemo(() => {
      if (!mention || mention.start === dismissedAt) return [];
      const pool = [
        ...(bots.length > 1 ? [{id:'__everyone__', name:'everyone', desc:'All ' + bots.length + ' bots', all:true}] : []),
        ...teams.filter(t => t.count > 0).map(t => ({id:'team:' + t.key, name:t.name, desc:t.count === 1 ? '1 bot in this department' : t.count + ' bots in this department', team:true})),
        ...bots.map(b => ({id:b.id, name:b.name, desc:b.title || (b.id === chiefId ? 'Chief of Staff' : ''), bot:b})),
      ];
      const q = mention.query.toLowerCase();
      return pool.filter(c => c.name.toLowerCase().startsWith(q)).concat(pool.filter(c => !c.name.toLowerCase().startsWith(q) && c.name.toLowerCase().includes(q)));
    }, [mention && mention.start, mention && mention.query, dismissedAt, bots, teams]);
    const pickerOpen = choices.length > 0;
    useEffect(() => setHighlight(0), [mention && mention.start, mention && mention.query]);
    useEffect(() => { if (pickerOpen) listRef.current?.querySelector('[data-mention-index="' + highlight + '"]')?.scrollIntoView({block:'nearest'}); }, [highlight, pickerOpen]);
    const pick = choice => {
      if (!mention) return;
      const next = text.slice(0, mention.start) + '@' + choice.name + ' ' + text.slice(caret), nextCaret = mention.start + choice.name.length + 2;
      setText(next); setCaret(nextCaret); setDismissedAt(mention.start);
      requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(nextCaret, nextCaret); });
    };
    const canSend = text.trim().length > 0 && targets.ids.length > 0;
    const send = () => {
      if (!canSend) return;
      const message = text.trim(), delivery = mapDelivery(targets, chief);
      setText(''); setCaret(0); setDismissedAt(null);
      onSendToBots && onSendToBots(delivery.ids, message);
      onSent(delivery.ids);
      setSent({ids:delivery.ids, expanded:false, chiefId:delivery.chief ? delivery.chief.id : null});
    };
    const sentChief = sent && sent.chiefId ? bots.find(b => b.id === sent.chiefId) : null;
    const names = sent ? sent.ids.filter(id => !sentChief || id !== sentChief.id).map(id => bots.find(b => b.id === id)).filter(Boolean) : [];
    const summary = names.length <= 3 ? {shown:names.length, more:0} : {shown:2, more:names.length - 2};
    const shownNames = sent && sent.expanded ? names : names.slice(0, summary.shown);
    const hint = text.trim() && !targets.ids.length ? 'Tag a bot with @ to send' : preview.chief ? 'Goes to ' + preview.chief.name + ', who passes it on to the bots it concerns' : null;
    return <div className="og-mc-wrap" onPointerDown={e => e.stopPropagation()}>
      <div className="og-mc">
        {sent && (sentChief || names.length > 0) && <p role="status" className="og-mc-sent">
          {sentChief && <span>{'Sent to ' + sentChief.name + ', who passes it on'}{names.length > 0 ? ' ·' : ''}</span>}
          {names.length > 0 && <span><T>Sent to</T></span>}
          {shownNames.map((b, i) => <span key={b.id}><button type="button" className="og-mc-name" onClick={() => onOpenBot(b.id)}>{b.name}</button>{i < shownNames.length - 1 ? ',' : ''}</span>)}
          {!sent.expanded && summary.more > 0 && <button type="button" className="og-mc-name" onClick={() => setSent(Object.assign({}, sent, {expanded:true}))}>{'and ' + summary.more + ' more'}</button>}
          <button type="button" aria-label={window.VellumI18n.t("Close")} className="og-mc-close" onClick={() => setSent(null)}><Ic n="x" s={12}/></button>
        </p>}
        <div className="og-mc-box">
          {pickerOpen && <div ref={listRef} role="listbox" aria-label={window.VellumI18n.t("Tag a bot")} className="og-mc-menu om-pop-in">
            {choices.map((c, i) => <button key={c.id} type="button" role="option" aria-selected={i === highlight} data-mention-index={i} className={cx('og-mc-row', i === highlight && 'on')} onMouseEnter={() => setHighlight(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(c)}>
              {c.bot ? <Face bot={c.bot} size={24} state="done"/> : <span className="og-mc-ic"><Ic n={c.all ? 'users' : 'folderPlus'} s={14}/></span>}
              <span className="om-min om-grow"><span className="om-trunc og-mc-row-name">{c.all ? '@everyone' : c.name}</span>{c.desc && <span className="om-trunc og-mc-row-desc">{c.desc}</span>}</span>
            </button>)}
          </div>}
          <textarea ref={inputRef} rows={1} value={text} dir="auto" aria-label={window.VellumI18n.t("Message bots on the map")} placeholder={window.VellumI18n.t("Message your bots: tag one with @, a department, or @everyone")} className="og-mc-input"
            onChange={e => { setText(e.target.value); setCaret(e.target.selectionStart ?? e.target.value.length); setDismissedAt(null); }}
            onKeyUp={e => setCaret(e.target.selectionStart || 0)} onClick={e => setCaret(e.target.selectionStart || 0)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (pickerOpen) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHighlight(h => (h + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length); return; }
                if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(choices[highlight]); return; }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDismissedAt(mention ? mention.start : null); return; }
              }
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
            }}/>
          <button type="button" onClick={send} disabled={!canSend} aria-label={window.VellumI18n.t("Send to tagged bots")} title={!canSend ? 'Tag a bot with @ to send' : preview.ids.length === 1 ? 'Send to the tagged bot' : 'Send to ' + preview.ids.length + ' tagged bots'} className={cx('og-mc-send', canSend && 'on')}><Ic n="arrowUp" s={16}/></button>
        </div>
        {(hint || targets.ids.length > 0) && <p className="og-mc-hint">{hint || (preview.ids.length === 1 ? 'Goes to 1 tagged bot, in its own chat' : 'Goes to ' + preview.ids.length + ' tagged bots, each in its own chat')}</p>}
      </div>
    </div>;
  }
  function TeamMapPage({rows, chiefId, onOpenBot, onEditBot, renderPanel, onSendToBots, onBack}) {
    // A card opens that bot's settings beside the map, as OpenMausBot's openBotSettings(dispatch, "identity") does.
    const [editId, setEditId] = useState(null), [insert, setInsert] = useState(null), [tileDrag, setTileDrag] = useState(null);
    const edit = id => (renderPanel ? setEditId(cur => cur === id ? null : id) : onEditBot && onEditBot(id));
    const o = useOrg();
    const [view, setView] = useState({x:40, y:32, scale:1});
    const [dragBot, setDragBot] = useState(null), [dropOn, setDropOn] = useState(null), [addOpen, setAddOpen] = useState(false), [showScreens, setShowScreens] = useState(false);
    const [menu, setMenu] = useState(null), [announce, setAnnounce] = useState(''), [tagged, setTagged] = useState([]), [sent, setSent] = useState({});
    const pan = useRef(null), canvasRef = useRef(null);
    const bots = rows.map(r => r.bot), live = id => rows.find(r => r.bot.id === id)?.live;
    const deptOf = id => (o.departments.includes(o.botDept[id]) ? o.botDept[id] : '');
    const sections = [...o.departments.map(name => ({key:name, name})), {key:'', name:'General'}].map(s => {
      const members = bots.filter(b => deptOf(b.id) === s.key);
      const order = o.mapOrder[s.key || '__general'] || [], rank = b => { const i = order.indexOf(b.id); return i < 0 ? 1e6 + bots.indexOf(b) : i; };
      return Object.assign({}, s, {chiefs:members.filter(b => b.id === chiefId).sort((a, b) => rank(a) - rank(b)), members:members.filter(b => b.id !== chiefId).sort((a, b) => rank(a) - rank(b))});
    }).filter(s => s.key || s.chiefs.length + s.members.length > 0 || !o.departments.length);
    const tileWidth = s => 40 + (s.chiefs.length ? CARD_W : 0) + (s.chiefs.length && s.members.length ? 40 : 0) + (s.members.length ? CARD_W : 0) + (!s.chiefs.length && !s.members.length ? CARD_W : 0);
    // Departments sit side by side until you drag one by its header; then it stays where you put it (OpenMausBot TeamCanvas).
    let x = 0; const tiles = sections.map(s => { const saved = o.mapPos[s.key || '__general'], live = tileDrag && tileDrag.key === s.key ? tileDrag : null;
      const tile = {s, x:live ? live.x : saved ? saved.x : x, y:live ? live.y : saved ? saved.y : 0, w:tileWidth(s)}; x += tile.w + TILE_GAP; return tile; });
    const startTileDrag = (e, tile) => {
      if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
      const from = {px:e.clientX, py:e.clientY, x:tile.x, y:tile.y}, scale = view.scale; let last = {key:tile.s.key, x:tile.x, y:tile.y};
      const move = ev => { last = {key:tile.s.key, x:from.x + (ev.clientX - from.px) / scale, y:from.y + (ev.clientY - from.py) / scale}; setTileDrag(last); };
      const up = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); setTileDrag(null);
        if (Math.abs(last.x - from.x) + Math.abs(last.y - from.y) > 2) org.setTilePos(tile.s.key, {x:Math.round(last.x), y:Math.round(last.y)}); };
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', up);
    };
    const nudgeTile = (e, tile) => { const step = e.shiftKey ? 64 : 16, d = {ArrowLeft:[-step, 0], ArrowRight:[step, 0], ArrowUp:[0, -step], ArrowDown:[0, step]}[e.key];
      if (!d) return; e.preventDefault(); org.setTilePos(tile.s.key, {x:tile.x + d[0], y:tile.y + d[1]}); };
    const zoom = f => setView(v => Object.assign({}, v, {scale:Math.max(.3, Math.min(2, v.scale * f))}));
    const fit = () => { const el = canvasRef.current; if (!el) return; const total = Math.max(1, x - TILE_GAP), scale = Math.max(.3, Math.min(1, (el.clientWidth - 80) / total)); setView({x:40, y:32, scale}); };
    const requestMove = (bot, dest) => { if (deptOf(bot.id) === dest) return;
      openDialog('confirm', {tone:'neutral', title:'Move ' + bot.name + ' to ' + (dest || 'General') + '?', body:'This changes the bot’s home department and shared instructions, not just its position. Its conversations and model stay with it. To arrange visually, drag within the department instead.', confirm:'Move bot',
        onConfirm:() => { org.moveBot(bot.id, dest); setAnnounce('Moved ' + bot.name + ' to ' + (dest || 'General') + '.'); }}); };
    const deptMenuItems = key => [
      {icon:'users', label:'Move bots to ' + (key || 'General'), onClick:() => openDialog('department', {section:key, manage:true})},
      key && {icon:'book', label:'Shared instructions', onClick:() => openDialog('instructions', {section:key})},
      {icon:'brain', label:'Department memory', onClick:() => setAnnounce('Department memory isn’t available yet. Shared instructions reach every bot in the department.')},
      key && {icon:'pencil', label:'Rename department', onClick:() => openDialog('department', {section:key, rename:true})},
      key && {icon:'trash', label:'Delete department', danger:true, onClick:() => confirmDeleteDepartment(key)},
    ].filter(Boolean);
    const teams = o.departments.map(name => ({key:name, name, count:bots.filter(b => deptOf(b.id) === name).length}));
    // Dropping on a card in the same department arranges it there (membership unchanged); in another department it moves.
    const arrange = (section, list, bot, targetId, after) => {
      const ids = list.map(b => b.id).filter(id => id !== bot.id);
      let at = targetId ? ids.indexOf(targetId) + (after ? 1 : 0) : ids.length;
      if (at < 0) at = ids.length;
      ids.splice(at, 0, bot.id);
      org.setOrder(section.key, [...section.chiefs.map(b => b.id).filter(id => id !== bot.id && !ids.includes(id)), ...ids]);
      setAnnounce(bot.name + ' arranged in ' + section.name + '. Department membership is unchanged.');
    };
    const cardProps = (section, list, b) => ({
      insertion:insert && insert.id === b.id ? (insert.after ? 'after' : 'before') : null,
      onDragEnd:() => { setDragBot(null); setDropOn(null); setInsert(null); },
      onCardOver:e => { if (!dragBot || dragBot.id === b.id) return; e.preventDefault(); e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        if (!insert || insert.id !== b.id || insert.after !== after) setInsert({id:b.id, after}); if (dropOn !== section.key) setDropOn(section.key); },
      onCardDrop:(e, step) => {
        if (step) { const ids = list.map(x => x.id), i = ids.indexOf(b.id), j = Math.max(0, Math.min(ids.length - 1, i + step)); if (i === j) return; arrange(section, list, b, ids[j], step > 0); return; }
        e.preventDefault(); e.stopPropagation(); const moving = dragBot, after = insert && insert.after; setInsert(null); setDropOn(null); setDragBot(null);
        if (!moving || moving.id === b.id) return;
        if (deptOf(moving.id) === section.key) arrange(section, list, moving, b.id, after); else requestMove(moving, section.key);
      },
    });
    const acknowledge = ids => { const at = Date.now(); setSent(cur => { const next = Object.assign({}, cur); ids.forEach(id => { next[id] = at; }); return next; }); };
    return <main className="om-page og-map om-workspace-in" aria-label={window.VellumI18n.t("Team map")}><div className="og-map-col">
      <header className="og-map-head">
        <div><div className="om-flex om-center gap25"><Ic n="users" s={18} className="om-dim"/><h1 className="og-17 om-semibold"><T>Team map</T></h1><span className="og-11 om-dim ml1">{bots.length === 1 ? '1 bot' : bots.length + ' bots'}</span></div>
          <p className="og-12 om-dim mt1"><T>Your bots, their departments, and how they work together.</T></p></div>
        <div className="om-flex om-center gap2">
          <button type="button" aria-pressed={showScreens} title={window.VellumI18n.t("Show each bot's live screen")} onClick={() => setShowScreens(v => !v)} className={cx('og-screens', showScreens && 'on')}><span className="og-mini-sw"><span/></span><T>Show screens</T></button>
          <button type="button" aria-label={window.VellumI18n.t("Desktops")} className="og-icon-btn lg" onClick={() => setAnnounce('Shared desktops aren’t available yet. A bot’s own computer is in its Screen panel.')}><Ic n="monitor" s={17}/></button>
          <div className="og-add-wrap"><button type="button" aria-label={window.VellumI18n.t("Add to team map")} aria-expanded={addOpen} className="og-add" onClick={() => setAddOpen(v => !v)}><Ic n="plus" s={14}/><T>Add</T></button>
            {addOpen && <div className="og-add-menu om-pop-in" onMouseLeave={() => setAddOpen(false)}>
              <button type="button" onClick={() => { setAddOpen(false); openDialog('department'); }}><Ic n="users" s={14}/><T>Create department</T></button>
              <button type="button" disabled title={window.VellumI18n.t("Needs a Cloud")}><Ic n="box" s={14}/><T>Cloud desktop</T></button>
              <button type="button" onClick={() => { setAddOpen(false); setAnnounce('Private desktops are set up from a bot’s Screen panel.'); }}><Ic n="monitor" s={14}/><T>Private desktop…</T></button>
            </div>}</div>
        </div>
      </header>
      <div ref={canvasRef} className="og-canvas" tabIndex={0} aria-label={window.VellumI18n.t("Team canvas")}
        onWheel={e => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1); } else setView(v => Object.assign({}, v, {x:v.x - e.deltaX, y:v.y - e.deltaY})); }}
        onPointerDown={e => { if (e.target.closest('.og-tile') || e.button !== 0) return; pan.current = {x:e.clientX, y:e.clientY, vx:view.x, vy:view.y}; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={e => { if (pan.current) setView(v => Object.assign({}, v, {x:pan.current.vx + e.clientX - pan.current.x, y:pan.current.vy + e.clientY - pan.current.y})); }}
        onPointerUp={() => { pan.current = null; }}
        onKeyDown={e => { if (e.key === '0') fit(); if (e.key === '+' || e.key === '=') zoom(1.2); if (e.key === '-') zoom(1 / 1.2); }}>
        <div className="og-world" style={{transform:'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')'}}>
          {tiles.map(tile => { const s = tile.s; return <section key={s.key || '__general'} aria-label={s.name + ' department'} className={cx('og-tile', dropOn === s.key && dragBot && 'drop', tileDrag && tileDrag.key === s.key && 'moving')} style={{left:tile.x, top:tile.y}}
            onDragOver={e => { if (!dragBot) return; e.preventDefault(); if (dropOn !== s.key) setDropOn(s.key); }} onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDropOn(null); }}
            onDrop={e => { e.preventDefault(); setDropOn(null); setInsert(null); if (dragBot) { if (deptOf(dragBot.id) === s.key) arrange(s, s.members, dragBot, null, true); else requestMove(dragBot, s.key); } setDragBot(null); }}>
            {dropOn === s.key && dragBot && deptOf(dragBot.id) === s.key && <div className="og-drop-hint">{'Arrange ' + dragBot.name + ' in ' + s.name}</div>}
            {dropOn === s.key && dragBot && deptOf(dragBot.id) !== s.key && <div className="og-drop-hint">{'Move ' + dragBot.name + ' to ' + s.name + ' · changes department membership'}</div>}
            <header className="og-tile-head">
              <button type="button" className="og-tile-grip" aria-label={'Arrange ' + s.name + ' department'} title={window.VellumI18n.t("Drag to arrange. Arrow keys move this department; Shift moves farther.")}
                onPointerDown={e => startTileDrag(e, tile)} onKeyDown={e => nudgeTile(e, tile)}><h2 className="om-trunc og-13 om-semibold">{s.name}</h2></button>
              <span className="og-11 om-dim og-tabular">{s.chiefs.length + s.members.length}</span>
              <div className="og-tile-menu"><button type="button" className="og-icon-btn" aria-label={'Manage ' + s.name + ' department'} onClick={() => setMenu(menu === s.key ? null : s.key)}><Ic n="more" s={17}/></button>
                {menu === s.key && <div className="og-add-menu right om-pop-in" onMouseLeave={() => setMenu(null)}>{deptMenuItems(s.key).map((it, i) => <button key={i} type="button" className={it.danger ? 'danger' : ''} onClick={() => { setMenu(null); it.onClick(); }}><Ic n={it.icon} s={14}/>{it.label}</button>)}</div>}</div>
            </header>
            <div className="og-tile-body">
              {s.chiefs.length > 0 && <div className="og-col">{s.chiefs.map(b => <BotCard key={b.id} {...cardProps(s, s.chiefs, b)} bot={b} chief live={live(b.id)} model={b.model} tagged={tagged.includes(b.id)} sent={sent[b.id]} dragging={dragBot?.id === b.id} onOpen={() => onOpenBot(b.id)} onEdit={() => edit(b.id)} onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.id); setDragBot(b); }}/>)}</div>}
              {s.chiefs.length > 0 && s.members.length > 0 && <div className="og-arrow"><Ic n="arrowRight" s={22}/></div>}
              {s.members.length > 0 && <div className="og-col">{s.members.map(b => <BotCard key={b.id} {...cardProps(s, s.members, b)} bot={b} live={live(b.id)} model={b.model} tagged={tagged.includes(b.id)} sent={sent[b.id]} dragging={dragBot?.id === b.id} onOpen={() => onOpenBot(b.id)} onEdit={() => edit(b.id)} onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.id); setDragBot(b); }}/>)}</div>}
              {s.chiefs.length + s.members.length === 0 && <p className="og-drop-here"><T>Drag bots here, or add existing bots from the department menu.</T></p>}
            </div>
          </section>; })}
        </div>
        <div className="og-canvas-foot" style={{bottom:bots.length ? 96 : 20}}>
          <div className="og-hint">{!bots.length && <p><T>Drag within a department to arrange · Drop in another department to move · Scroll to pan</T></p>}<p role="status" aria-live="polite">{announce || (bots.length ? 'Drag within a department to arrange · Drop in another department to move · Scroll to pan' : '')}</p></div>
          <div className="og-zoom"><button type="button" className="og-icon-btn" aria-label={window.VellumI18n.t("Zoom out")} onClick={() => zoom(1 / 1.2)}><Ic n="minus" s={15}/></button>
            <button type="button" className="og-zoom-pct" aria-label={window.VellumI18n.t("Fit departments to view")} title={window.VellumI18n.t("Fit departments to view (0)")} onClick={fit}>{Math.round(view.scale * 100)}%</button>
            <button type="button" className="og-icon-btn" aria-label={window.VellumI18n.t("Zoom in")} onClick={() => zoom(1.2)}><Ic n="plus" s={15}/></button></div>
        </div>
        {bots.length > 0 && <MapComposer bots={bots} chiefId={chiefId} teams={teams} deptOf={deptOf} onTagged={setTagged} onSent={acknowledge} onOpenBot={onOpenBot} onSendToBots={onSendToBots}/>}
      </div>
      </div>
      {editId && renderPanel && renderPanel(editId, () => setEditId(null))}
    </main>;
  }

  /* ---------- Published apps ---------- */
  function PublishedAppsPage({onBack}) {
    return <main className="om-page om-workspace-in" aria-label={window.VellumI18n.t("Published apps")}>
      <header className="om-page-head"><button type="button" onClick={onBack} aria-label={window.VellumI18n.t("Back")} title={window.VellumI18n.t("Back")} className="om-page-back"><Ic n="back" s={18}/></button><h1 className="om-page-title"><T>Published apps</T></h1></header>
      <div className="om-page-scroll"><div className="om-page-inner"><section className="om-auto-empty">
        <div className="om-auto-empty-ic"><Ic n="rocket" s={22}/></div>
        <h2 className="om-17 om-semibold"><T>Nothing published yet</T></h2>
        <p className="og-14 om-dim mt2 og-narrow"><T>Sites and apps your bots put online show up here. Ask a bot to build a site or app and publish it.</T></p>
      </section></div></div>
    </main>;
  }
  const NoBots = () => <main className="om-page og-nobots"><div className="og-center om-dim og-15"><T>No bots yet</T></div></main>;

  UI.BotsOrg = {useOrg, org, openDialog, plusMenuItems, Dialogs, SidebarBody, GroupView, TeamMapPage, PublishedAppsPage, NoBots, StackedFaces, Icon:Ic};
})();
