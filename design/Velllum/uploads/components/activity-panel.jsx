/* The Activity panel, as in the Claude desktop app's Code tab: what is happening in this chat right now.
   Chat details (T3 Code's card) stays the place for setup and GitHub; this panel links to it instead of repeating it.
   Sections can be dragged into any order (Alt+Up/Down from a section's title does the same); the order is kept. */
(function () {
  const {useCallback, useEffect, useMemo, useRef, useState} = React;
  const ORDER_KEY = 'vellum-activity-order', CONTEXT_KEY = 'vellum-activity-context-open';
  const SECTIONS = ['background', 'changes', 'context', 'instructions', 'memory', 'connectors', 'environment'];
  const TITLES = {background:'Background', changes:'Changes', context:'Context', instructions:'Instructions', memory:'Memory', connectors:'Connectors', environment:'Environment'};

  // Icons drawn the way Claude's panel draws them: 1.5px outline at 18px.
  const PATHS = {
    panel: 'M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zM8 9h8M8 12h8M8 15h5',
    laptop: 'M5 6.5A1.5 1.5 0 0 1 6.5 5h11A1.5 1.5 0 0 1 19 6.5V15H5zM3 18h18',
    folder: 'M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2h8A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
    branch: 'M7 5v14M7 9a4 4 0 0 0 4 4h2a4 4 0 0 1 4 4M7 5.01M17 7.5a2 2 0 1 1 0-.01M7 21a2 2 0 1 1 0-.01M7 5a2 2 0 1 1 0-.01',
    note: 'M5 5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5V14l-5 6H6.5A1.5 1.5 0 0 1 5 18.5zM14 20v-4.5a1.5 1.5 0 0 1 1.5-1.5H19',
    brain: 'M12 5.5a3 3 0 0 0-5.5-1.5A3 3 0 0 0 4 8a3 3 0 0 0 0 5 3 3 0 0 0 2.5 4.5A3 3 0 0 0 12 19zM12 5.5a3 3 0 0 1 5.5-1.5A3 3 0 0 1 20 8a3 3 0 0 1 0 5 3 3 0 0 1-2.5 4.5A3 3 0 0 1 12 19M12 5.5V19',
    spark: 'M12 4v3M12 17v3M4 12h3M17 12h3M6.3 6.3l2.1 2.1M15.6 15.6l2.1 2.1M6.3 17.7l2.1-2.1M15.6 8.4l2.1-2.1',
    terminal: 'M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5zM8 10l2.5 2L8 14M13 14h3',
    globe: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM4 12h16M12 4c2.2 2.2 3.2 5 3.2 8s-1 5.8-3.2 8c-2.2-2.2-3.2-5-3.2-8s1-5.8 3.2-8z',
    pull: 'M7 7a2 2 0 1 0 0-.01M7 9v10M7 21a2 2 0 1 0 0-.01M17 21a2 2 0 1 0 0-.01M17 19v-8a3 3 0 0 0-3-3h-3M12.5 5.5 10.5 8l2 2.5',
    diff: 'M8 4v8M4 8h8M4 18h8M15 5h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3',
    chevron: 'M9 6l6 6-6 6', down: 'M6 9l6 6 6-6', back: 'M15 6l-6 6 6 6',
    x: 'M6 6l12 12M18 6 6 18', grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
    external: 'M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10',
  };
  function Glyph({name, size = 18}) {
    return <svg className="activity-glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'grip' ? 2.6 : 1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]}/></svg>;
  }
  window.VellumUI = Object.assign(window.VellumUI || {}, {ActivityGlyph: Glyph});

  const tokens = n => !n ? '0' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1000 ? (n / 1000).toFixed(n >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'K' : String(n);
  const percent = (part, whole) => whole > 0 ? (part / whole * 100).toFixed(1) + '%' : '—';
  function ago(when) {
    const at = Date.parse(when || ''); if (!at) return '';
    const s = Math.max(0, (Date.now() - at) / 1000);
    if (s < 60) return 'just now';
    const [n, unit] = s < 3600 ? [Math.round(s / 60), 'minute'] : s < 86400 ? [Math.round(s / 3600), 'hour'] : s < 86400 * 30 ? [Math.round(s / 86400), 'day'] : s < 86400 * 365 ? [Math.round(s / 86400 / 30), 'month'] : [Math.round(s / 86400 / 365), 'year'];
    return n + ' ' + unit + (n === 1 ? '' : 's') + ' ago';
  }
  const shortPath = path => { const text = String(path || ''); return text.length > 34 ? text.slice(0, 16) + '…' + text.slice(-15) : text; };
  const firstLine = text => String(text || '').split(/\n/).find(line => line.trim()) || 'Memory';

  function useOrder() {
    const [order, setOrder] = useState(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(ORDER_KEY) || '[]').filter(id => SECTIONS.includes(id));
        return [...saved, ...SECTIONS.filter(id => !saved.includes(id))];
      } catch { return SECTIONS; }
    });
    const save = next => { setOrder(next); try { localStorage.setItem(ORDER_KEY, JSON.stringify(next)); } catch {} };
    return [order, save];
  }
  function usePoll(load, ms, deps) {
    const [value, setValue] = useState(null);
    useEffect(() => {
      let live = true;
      const run = () => { if (!document.hidden) Promise.resolve().then(load).then(next => { if (live) setValue(next); }).catch(() => {}); };
      run(); const timer = ms ? setInterval(run, ms) : 0;
      return () => { live = false; if (timer) clearInterval(timer); };
    }, deps);
    return [value, setValue];
  }

  function Row({icon, tile, label, hint, meta, tag, onClick, title, tone, children}) {
    const body = <>{tile ? <span className="activity-tile" aria-hidden="true">{tile}</span> : icon ? <span className="activity-row-icon" data-tone={tone}><Glyph name={icon}/></span> : null}
      <span className="activity-row-label"><span>{label}</span>{hint && <small>{hint}</small>}</span>
      {tag && <span className="activity-row-tag">{tag}</span>}{meta != null && <span className="activity-row-meta">{meta}</span>}{children}</>;
    return onClick ? <button type="button" className="activity-row" title={title} onClick={onClick}>{body}</button> : <div className="activity-row" title={title}>{body}</div>;
  }

  // ---------------------------------------------------------------- sections
  function Background({chat, threadId, workspace}) {
    const busy = !!chat?.messages?.some(m => m.streaming);
    const [state] = usePoll(() => threadId && window.VellumApi?.chat?.runs ? window.VellumApi.chat.runs.status(threadId) : null, busy ? 3000 : 6000, [threadId, busy]);
    const tabs = (workspace?.tabs || []).filter(tab => tab.kind === 'terminal' || (tab.kind === 'browser' && tab.url && tab.url !== 'about:blank'));
    const waiting = state?.waiting || [], active = state?.active;
    if (!active && !waiting.length && !tabs.length) return <p className="activity-empty">Nothing running in the background.</p>;
    const since = at => { const s = Math.max(0, Math.round(Date.now() / 1000 - (at > 1e12 ? at / 1000 : at))); return s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : Math.round(s / 3600) + 'h'; };
    return <>
      {active && <Row icon="spark" tone="busy" label={active.kind === 'wake' ? (active.detail || 'Finishing background work') : 'Replying'} meta={active.started_at ? since(active.started_at) : null}/>}
      {waiting.map((task, index) => <Row key={'w' + index} icon="spark" tone="busy" label={task} hint="Running in the background"/>)}
      {tabs.map(tab => <Row key={tab.id} icon={tab.kind === 'terminal' ? 'terminal' : 'globe'} label={tab.title || (tab.kind === 'terminal' ? 'Terminal' : tab.url)}
        hint={tab.kind === 'browser' ? String(tab.url).replace(/^https?:\/\//, '') : 'Terminal'} title="Open tab" onClick={() => workspace.select?.(tab.id)}/>)}
    </>;
  }

  function Changes({card, chatId, onOpenPull, onOpenDiff, onOpenDetails}) {
    const parts = window.VellumUI.githubParts;
    const {run, working, dialog} = parts ? parts.useActions() : {run: null, working: '', dialog: null};
    const [error, setError] = useState('');
    if (!card?.folder) return null;
    const pull = card.pull, step = window.VellumUI.gitSteps ? window.VellumUI.gitSteps(card).primary : null;
    const go = async () => {
      if (!step || step.disabled) return;
      if (step.id === 'view') return onOpenPull(pull);
      if (step.id !== 'pr' || !run) return onOpenDetails(); // steps that need a commit message happen in Chat details
      setError('');
      try {
        const value = await run('github.changes.publish', {path: card.folder, push: true, pull_request: true, conversation_id: chatId}, 'pr');
        await window.VellumUI.loadChatCard?.(chatId);
        if (value?.pull) onOpenPull(value.pull);
      } catch (failure) { setError(parts?.problem ? parts.problem(failure) : String(failure?.message || failure)); }
    };
    const total = (card.additions || 0) + (card.deletions || 0);
    return <>
      <Row icon="diff" label={card.name || 'Project'} title={card.changes ? card.changes + ' uncommitted ' + (card.changes === 1 ? 'file' : 'files') + ' \u2014 open the Diff tab' : 'Open the Diff tab'} onClick={onOpenDiff}
        hint={total ? null : card.ahead ? card.ahead + ' commit' + (card.ahead === 1 ? '' : 's') + ' not pushed' : 'No changes'}>
        {total > 0 && <span className="activity-diffstat"><b>+{card.additions || 0}</b><i>{'\u2212'}{card.deletions || 0}</i></span>}
        {step && step.id !== 'none' && step.id !== 'view' && <span role="button" tabIndex={0} className="activity-chip" aria-disabled={step.disabled || !!working}
          onClick={event => { event.stopPropagation(); go(); }} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); go(); } }}>
          {working ? 'Working\u2026' : step.label}</span>}
      </Row>
      {pull && <Row icon="pull" tone={pull.state} label={pull.title || pull.repo} hint={'#' + pull.number} title="Open pull request" onClick={() => onOpenPull(pull)}>
        {pull.url && <a className="activity-row-action" href={pull.url} target="_blank" rel="noreferrer" aria-label="Open on GitHub" onClick={event => event.stopPropagation()}><Glyph name="external" size={15}/></a>}
      </Row>}
      {error && <p className="activity-save-state is-error" role="alert">{error}</p>}
      {dialog}
    </>;
  }

  const LAYERS = [['recent_conversation', 'Messages', '#4b8ef0'], ['tool_schemas', 'Tools', '#e8743b'], ['instructions', 'System prompt', '#20a884'],
    ['personal_memory', 'Memory', '#e0a42a'], ['retrieved_history', 'Retrieved history', '#9a7ce8'], ['compacted_history', 'Compacted history', '#8d8d8d']];
  function Context({threadId, open, setOpen, refreshKey}) {
    const [data] = usePoll(() => threadId && window.VellumApi?.observability ? window.VellumApi.observability.threadContext(threadId) : null, 0, [threadId, refreshKey]);
    const [live, setLive] = useState(null);
    useEffect(() => {
      const hear = event => { const d = event.detail || {}; if (d.thread_id === threadId && d.context?.window) setLive({context_window: d.context.window, input_used: d.context.used || 0}); };
      window.addEventListener('vellum:context-live', hear); return () => window.removeEventListener('vellum:context-live', hear);
    }, [threadId]);
    useEffect(() => setLive(null), [data]);
    const latest = data?.latest ? {...data.latest, ...(live || {})} : live;
    const total = latest?.context_window || 0, used = latest?.input_used || 0, fill = total ? Math.min(1, used / total) : 0;
    const layers = LAYERS.map(([id, name, color]) => ({id, name, color, tokens: Number(latest?.layers?.[id]) || 0})).filter(row => row.tokens > 0);
    const known = layers.reduce((sum, row) => sum + row.tokens, 0), other = Math.max(0, used - known);
    const rows = [...layers, ...(other > 0 && layers.length ? [{id: 'other', name: 'Other', color: '#b8b8b8', tokens: other}] : [])];
    const pct = Math.round(fill * 100);
    return {head: <button type="button" className="activity-section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Context</span><Glyph name={open ? 'down' : 'chevron'} size={14}/><span className="activity-spacer"/>
        {!open && (total ? <><span className="activity-row-meta">{pct + '%'}</span><span className="activity-mini-bar"><i style={{width: pct + '%'}}/></span></> : <span className="activity-row-meta">After the next reply</span>)}
      </button>,
      body: open && <div className="activity-context">
        {!total ? <p className="activity-empty">Vellum records the context after the next reply in this chat.</p> : <>
          <div className="activity-context-head"><span>{pct}% used</span><span className="activity-row-meta">{tokens(used)} / {tokens(total)}</span></div>
          <div className="activity-bar" role="img" aria-label={pct + '% of the context window used'}>{rows.length ? rows.map(row => <i key={row.id} style={{width: (row.tokens / total * 100) + '%', background: row.color}}/>) : <i style={{width: pct + '%', background: '#4b8ef0'}}/>}</div>
          <ul className="activity-legend">
            {rows.map(row => <li key={row.id}><span className="activity-swatch" style={{background: row.color}}/><span>{row.name}</span><span>{tokens(row.tokens)}</span><span>{percent(row.tokens, total)}</span></li>)}
            {latest?.output_reserved > 0 && <li className="is-gap"><span className="activity-swatch is-muted"/><span>Reserved for the reply</span><span>{tokens(latest.output_reserved)}</span><span>{percent(latest.output_reserved, total)}</span></li>}
            <li><span className="activity-swatch is-empty"/><span>Free space</span><span>{tokens(Math.max(0, total - used - (latest?.output_reserved || 0)))}</span><span>{percent(Math.max(0, total - used - (latest?.output_reserved || 0)), total)}</span></li>
          </ul>
          {data?.compactions > 0 && <p className="activity-note">Compacted {data.compactions} {data.compactions === 1 ? 'time' : 'times'} in the last {data.history?.length || 0} turns. Type /compact to do it now.</p>}
        </>}
      </div>};
  }

  const FOLDED = 6;
  function Connectors({onOpenPlugins, Logo}) {
    const [data] = usePoll(() => window.VellumApi?.plugins?.list ? window.VellumApi.plugins.list() : null, 60000, []);
    const [all, setAll] = useState(false);
    const plugins = (data?.plugins || []).filter(p => p.enabled !== false && (p.configured || p.connected || p.status === 'connected'));
    if (!plugins.length) return <Row icon="spark" label="No connectors on" hint="Add one in Plugins" onClick={onOpenPlugins}/>;
    const shown = all ? plugins : plugins.slice(0, FOLDED);
    return <>
      {shown.map(p => <Row key={p.id} tile={Logo ? <Logo c={p} size={20}/> : String(p.name || p.id || '?').slice(0, 1).toUpperCase()} label={p.name || p.id} onClick={onOpenPlugins}/>)}
      {plugins.length > FOLDED && <button type="button" className="activity-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : plugins.length - FOLDED + ' more'}</button>}
    </>;
  }

  // ---------------------------------------------------------------- dialogs (as Claude's Instructions and Memory dialogs)
  function Dialog({label, wide, onClose, children}) {
    const box = useRef(null);
    useEffect(() => {
      const key = event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } };
      document.addEventListener('keydown', key, true); box.current?.querySelector('textarea,button')?.focus({preventScroll: true});
      return () => document.removeEventListener('keydown', key, true);
    }, []);
    return ReactDOM.createPortal(<div className="activity-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} className={'activity-dialog' + (wide ? ' is-wide' : '')} role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>, document.body);
  }

  const COPY = {
    project: {sub: 'Shared with teammates and worktrees once committed.', ask: 'How should the app work with everyone on this project?'},
    local: {sub: 'Stays on this computer, for this project.', ask: 'How should the app work with you here?'},
    personal: {sub: 'Applies to all your projects.', ask: 'How should the app work with you in every project?'},
  };
  function InstructionsDialog({info, chatId, model, onClose, onSaved}) {
    const files = info?.files || [];
    const [scope, setScope] = useState(() => (files.find(f => f.scope !== 'personal' && f.exists) || files.find(f => f.scope !== 'personal') || files[0] || {}).scope || 'project');
    const file = files.find(f => f.scope === scope) || {};
    const parts = window.VellumUI.githubParts;
    const {run, dialog: asking} = parts ? parts.useActions() : {run: null, dialog: null};
    const [text, setText] = useState(file.text || ''), [state, setState] = useState(''), [drafting, setDrafting] = useState(false);
    useEffect(() => { setState(''); }, [scope]);
    useEffect(() => { setText(file.text || ''); }, [scope, info]);
    const dirty = text !== (file.text || ''), personal = scope === 'personal', hasLocal = files.some(f => f.scope === 'local');
    const who = info?.app === 'claude' ? 'Claude' : info?.app === 'codex' ? 'Codex' : 'Vellum';
    const ask = COPY[scope].ask.replace('the app', who);
    const usable = personal || !!info?.folder;
    const save = async () => {
      setState('saving');
      try {
        const saved = await run('github.instructions.save', {conversation_id: chatId || '', model: model || '', scope, text}, 'instructions');
        if (saved) { onSaved(saved); setState('saved'); } else setState('');
      }
      catch (error) { setState(String(error?.message || "Couldn't save.")); }
    };
    const draft = async () => {
      setDrafting(true); setState('');
      try { const body = await window.VellumApi.github.draftInstructions(chatId, model, scope); if (body?.text) setText(body.text); }
      catch (error) { setState(String(error?.message || "Couldn't draft.")); }
      finally { setDrafting(false); }
    };
    return <Dialog label="Instructions" onClose={onClose}>
      <div className="activity-dialog-head">
        <button type="button" className="activity-icon-button" aria-label={personal && files.some(f => f.scope !== 'personal') ? 'Back to project instructions' : 'Close'} onClick={() => personal && files.some(f => f.scope !== 'personal') ? setScope('project') : onClose()}><Glyph name="back"/></button>
        <h2>{personal ? 'Personal instructions' : 'Instructions for ' + (info?.name || 'this project')}</h2>
        <button type="button" className="activity-icon-button" aria-label="Close" onClick={onClose}><Glyph name="x"/></button>
      </div>
      {!personal && hasLocal && <div className="activity-segmented" role="tablist">
        {[['project', 'Everyone on this project'], ['local', 'Only me']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={scope === id} onClick={() => setScope(id)}>{label}</button>)}
      </div>}
      <p className="activity-dialog-sub">{COPY[scope].sub}</p>
      {!usable ? <p className="activity-empty">This chat has no project folder. Choose one in Chat details first.</p>
        : <div className="activity-editor-wrap">
          <textarea className="activity-editor" value={text} spellCheck={false} placeholder={ask} aria-label={personal ? 'Personal instructions' : 'Project instructions'} onChange={event => setText(event.target.value)}/>
          {!text.trim() && !personal && <button type="button" className="activity-draft" disabled={drafting} onClick={draft}>{drafting ? 'Drafting\u2026' : 'Draft for me'}</button>}
        </div>}
      <div className="activity-dialog-foot">
        <code>{file.file || ''}</code>{file.file && !file.exists && <span className="activity-foot-note">Created when you save</span>}<span className="activity-spacer"/>
        {!personal && files.some(f => f.scope === 'personal') && <button type="button" className="activity-chip is-link" onClick={() => setScope('personal')}>Personal instructions <Glyph name="chevron" size={14}/></button>}
      </div>
      <div className="activity-dialog-actions">
        {state && state !== 'saving' && <span className={'activity-save-state' + (state === 'saved' ? '' : ' is-error')} role="status">{state === 'saved' ? 'Saved' : state}</span>}
        <button type="button" className="activity-primary" disabled={!dirty || state === 'saving' || !usable} onClick={save}>{state === 'saving' ? 'Saving\u2026' : 'Save'}</button>
      </div>
      {asking}
    </Dialog>;
  }

  // Who may read a memory. Unlabeled ones count as private until Vellum sorts them.
  const SHARING = {
    private: 'Only Vellum. Coding agents (Claude Code, Codex) never see it.',
    shareable: 'Vellum and coding agents working in your projects can see it.',
    '': 'Not sorted yet. Private until Vellum sorts it.',
  };
  function MemoryDialog({memories, groups, project, onClose, onChanged, onOpenSettings, onMemoryAction}) {
    const [selected, setSelected] = useState(memories[0]?.id ?? null), [editing, setEditing] = useState(null), [error, setError] = useState('');
    const item = memories.find(m => m.id === selected) || memories[0];
    const act = async (actionId, args) => {
      setError('');
      try {
        const receipt = await onMemoryAction(actionId, args);
        if (receipt && receipt.status === 'applied') { if (actionId === 'memory.entry.update') setEditing(null); await onChanged(); }
        else if (receipt && receipt.status !== 'confirmation_required') setError(receipt.message || "Couldn't change it.");
      } catch (failure) { setError(String(failure?.message || "Couldn't change it.")); }
    };
    return <Dialog label="Memory" wide onClose={onClose}>
      <div className="activity-dialog-head"><div><h2>Memory</h2><p className="activity-dialog-sub">{project ? 'What Vellum remembers about you and ' + project + ', used in this chat.' : 'What Vellum remembers about you, used in every chat.'}</p></div>
        <button type="button" className="activity-icon-button" aria-label="Close" onClick={onClose}><Glyph name="x"/></button></div>
      <div className="activity-memory">
        <div className="activity-memory-list">
          {!memories.length && <><small>Saved by Vellum</small><p className="activity-empty">Nothing saved yet.</p></>}
          {(groups || [{id: 'all', label: 'Saved by Vellum', memory_ids: memories.map(m => m.id)}]).filter(g => g.memory_ids.length || g.id === 'project').map(g => <React.Fragment key={g.id}>
            <small>{g.label}{g.id === 'project' && project ? ' · ' + project : ''}</small>
            {!g.memory_ids.length && <p className="activity-empty">Nothing saved for this project yet.</p>}
            {memories.filter(m => g.memory_ids.includes(m.id)).map(m => <button key={m.id} type="button" aria-current={item?.id === m.id} onClick={() => { setSelected(m.id); setEditing(null); }}>{firstLine(m.text)}</button>)}
          </React.Fragment>)}
          <p className="activity-memory-foot">Memory settings: <button type="button" className="activity-link" onClick={onOpenSettings}>Change in Settings</button></p>
        </div>
        {item && <div className="activity-memory-detail">
          <h3>{firstLine(item.text)}</h3>
          <small>{[item.kind && item.kind.replace(/_/g, ' '), item.updated_at || item.created_at ? 'Saved ' + ago(item.updated_at || item.created_at) : ''].filter(Boolean).join(' · ')}</small>
          <div className="activity-memory-actions">
            {editing == null ? <button type="button" onClick={() => setEditing(item.text || '')}>Edit</button>
              : <button type="button" disabled={!editing.trim()} onClick={() => act('memory.entry.update', {memory_id: item.id, text: editing.trim()})}>Save</button>}
            {editing != null ? <button type="button" onClick={() => setEditing(null)}>Cancel</button>
              : <button type="button" onClick={() => act('memory.entry.delete', {memory_id: item.id})}>Delete</button>}
          </div>
          <div className="activity-segmented activity-sharing" role="group" aria-label="Who can see this memory">
            {[['private', 'Private'], ['shareable', 'Shareable']].map(([id, label]) => <button key={id} type="button" aria-pressed={(item.sensitivity || '') === id}
              onClick={() => (item.sensitivity || '') !== id && act('memory.entry.update', {memory_id: item.id, sensitivity: id})}>{label}</button>)}
          </div>
          <small className="activity-sharing-note">{SHARING[item.sensitivity || '']}</small>
          {error && <p className="activity-save-state is-error" role="alert">{error}</p>}
          {editing != null ? <textarea className="activity-editor" value={editing} onChange={event => setEditing(event.target.value)}/> : <div className="activity-memory-text">{item.text}</div>}
        </div>}
      </div>
    </Dialog>;
  }

  // ---------------------------------------------------------------- the panel
  // variant "docked": a panel at the right that slides in. "dropdown": what Claude shows while a browser,
  // diff or other surface is open, a card under the Activity button that closes on a click outside or Esc.
  function ActivityPanel({chat, model, modelLabel, workspace, Logo, onClose, onOpenDetails, onOpenPull, onOpenDiff, onOpenPlugins, onOpenMemorySettings, onMemoryAction, variant = 'docked', leaving = false}) {
    const chatId = chat?.id || '', threadId = chat?.thread_id || chat?.id || '';
    const card = window.VellumUI.useChatCard ? window.VellumUI.useChatCard(chatId) : null;
    useEffect(() => { window.VellumUI.loadChatCard?.(chatId)?.catch?.(() => {}); }, [chatId]);
    const busy = !!chat?.messages?.some(m => m.streaming);
    const [order, setOrder] = useOrder();
    const [contextOpen, setContextOpen] = useState(() => { try { return localStorage.getItem(CONTEXT_KEY) === 'open'; } catch { return false; } });
    const toggleContext = next => { setContextOpen(next); try { localStorage.setItem(CONTEXT_KEY, next ? 'open' : 'closed'); } catch {} };
    const [instructions, setInstructions] = usePoll(() => window.VellumApi?.github?.instructions ? window.VellumApi.github.instructions(chatId, model || '') : null, 0, [chatId, model]);
    const loadMemories = useCallback(() => window.VellumApi?.settings?.memorySaved ? window.VellumApi.settings.memorySaved(threadId) : null, [threadId]);
    const [memoryView, setMemoryView] = usePoll(loadMemories, 0, [chatId]);
    const memories = memoryView?.memories || null;
    const [dialog, setDialog] = useState(null), [dragging, setDragging] = useState(null), [over, setOver] = useState(null);

    const move = (id, to) => { const next = order.filter(x => x !== id); next.splice(Math.max(0, Math.min(next.length, to)), 0, id); setOrder(next); };
    const instructionHint = (() => {
      const present = (instructions?.files || []).filter(f => f.exists);
      return present.length ? present.map(f => f.scope === 'personal' ? 'Personal' : f.file).join(', ') : '';
    })();
    const context = Context({threadId, open: contextOpen, setOpen: toggleContext, refreshKey: busy ? 'busy' : 'idle'});
    const app = instructions?.app;

    const bodies = {
      background: <Background chat={chat} threadId={threadId} workspace={workspace}/>,
      changes: <Changes card={card} chatId={chatId} onOpenPull={onOpenPull} onOpenDiff={onOpenDiff} onOpenDetails={onOpenDetails}/>,
      context: context.body,
      instructions: <Row icon="note" label="Instructions" hint={instructionHint} meta={instructionHint ? null : <span className="activity-add">Add</span>} title="Edit instructions" onClick={() => setDialog('instructions')}/>,
      memory: <Row icon="brain" label="Memory" meta={memories ? memories.length : null} title="See what Vellum remembers" onClick={() => setDialog('memory')}/>,
      connectors: <Connectors onOpenPlugins={onOpenPlugins} Logo={Logo}/>,
      environment: <>
        <Row icon="laptop" label={card?.machine || 'This computer'}/>
        {card?.folder ? <Row icon="folder" label={card.name || 'Project'} hint={shortPath(card.folder)} title={card.folder} onClick={onOpenDetails}/> : <Row icon="folder" label="No project folder" hint="Choose one in Chat details" onClick={onOpenDetails}/>}
        {card?.branch && <Row icon="branch" label={card.branch} tag={card.worktree ? 'Worktree' : null} title="Branch and worktree in Chat details" onClick={onOpenDetails}/>}
        {(modelLabel || app) && <Row icon="spark" label={modelLabel || model} hint={app === 'claude' ? 'Claude Code' : app === 'codex' ? 'Codex' : 'Vellum agent'}/>}
      </>,
    };
    const visible = order.filter(id => !(id === 'changes' && !card?.folder));
    const drop = variant === 'dropdown', root = useRef(null);
    const [place, setPlace] = useState(null);
    useEffect(() => {
      if (!drop) return;
      const anchor = () => document.querySelector('.workspace-activity-toggle');
      const measure = () => { const r = anchor()?.getBoundingClientRect(); if (!r) return; const width = Math.min(380, window.innerWidth - 24);
        setPlace({top: r.bottom + 6, left: Math.max(12, Math.min(window.innerWidth - width - 12, r.right - width)), width, maxHeight: Math.max(200, window.innerHeight - r.bottom - 18)}); };
      measure();
      const away = event => { if (root.current?.contains(event.target) || anchor()?.contains(event.target) || event.target.closest?.('.activity-dialog-backdrop,.morphic-tooltip')) return; onClose?.(); };
      const key = event => { if (event.key === 'Escape' && !document.querySelector('.activity-dialog-backdrop')) { event.stopPropagation(); onClose?.(); anchor()?.focus(); } };
      window.addEventListener('resize', measure); document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key, true);
      return () => { window.removeEventListener('resize', measure); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
    }, [drop]);
    if (drop && !place) return null;

    const panel = <aside ref={root} id="activity-panel" className="activity-panel" aria-label="Activity" data-ui-reference="activity-panel" data-variant={variant} data-leaving={leaving ? 'true' : undefined}
      role={drop ? 'dialog' : undefined} style={drop ? {top: place.top, left: place.left, width: place.width, maxHeight: place.maxHeight} : undefined}>
      <div className="activity-scroll">
        {visible.map((id, index) => <section key={id} className={'activity-section' + (dragging === id ? ' is-dragging' : '') + (over && over.id === id ? ' is-over-' + over.side : '')}
          onDragOver={event => { if (!dragging || dragging === id) return; event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); setOver({id, side: event.clientY < box.top + box.height / 2 ? 'before' : 'after'}); }}
          onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOver(o => o && o.id === id ? null : o); }}
          onDrop={event => { event.preventDefault(); if (!dragging || dragging === id) return; const rest = order.filter(x => x !== dragging), at = rest.indexOf(id) + (over?.side === 'after' ? 1 : 0); move(dragging, at); setDragging(null); setOver(null); }}>
          <header className="activity-section-head" draggable onDragStart={event => { setDragging(id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id); }} onDragEnd={() => { setDragging(null); setOver(null); }}
            onKeyDown={event => { if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return; event.preventDefault(); const at = order.indexOf(id) + (event.key === 'ArrowUp' ? -1 : 1); move(id, at); requestAnimationFrame(() => document.querySelector('[data-activity-head="' + id + '"]')?.focus()); }}>
            <span className="activity-grip" title="Drag to reorder (Alt+Up/Down)"><Glyph name="grip" size={14}/></span>
            {id === 'context' ? context.head : <h3 tabIndex={0} data-activity-head={id} aria-label={TITLES[id] + ', section ' + (index + 1) + ' of ' + visible.length + '. Alt+Up or Alt+Down moves it.'}>{TITLES[id]}</h3>}
          </header>
          {bodies[id] && <div className="activity-section-body">{bodies[id]}</div>}
        </section>)}
      </div>
      {dialog === 'instructions' && <InstructionsDialog info={instructions} chatId={chatId} model={model} onClose={() => setDialog(null)} onSaved={setInstructions}/>}
      {dialog === 'memory' && <MemoryDialog memories={memories || []} groups={memoryView?.groups} project={memoryView?.project} onMemoryAction={onMemoryAction} onClose={() => setDialog(null)} onOpenSettings={() => { setDialog(null); onOpenMemorySettings?.(); }}
        onChanged={async () => setMemoryView(await loadMemories())}/>}
    </aside>;
    return drop ? ReactDOM.createPortal(panel, document.body) : panel;
  }
  window.VellumUI = Object.assign(window.VellumUI || {}, {ActivityPanel});
})();
