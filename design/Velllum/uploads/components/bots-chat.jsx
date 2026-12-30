/* Bots mode chat transcript, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot contributors):
   ChatView's Simple-mode Bubble, MessageActions, message-menu, VersionSwitch, DaySeparator, NewMessagesDivider,
   TurnPresence and the Simple model menu. Layout, timings and wording follow its src/components; colours, type and
   faces are Vellum's own.
   Exposes window.VellumUI.BotsChat = {Transcript, ModelPicker, ModelChip, branches, stamp}. */
(function () {
  const {useState, useEffect, useLayoutEffect, useRef, useMemo} = React;

  const PATHS = {
    dots:null,
    copy:'M9 9h10v10H9zM5 15V5h10',
    edit:'M4 20h4L19 9l-4-4L4 16z',
    refresh:'M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4',
    code:'m8 8-4 4 4 4M16 8l4 4-4 4',
    eye:'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
    hash:'M5 9h14M5 15h14M10 4 8 20M16 4l-2 16',
    left:'m15 6-6 6 6 6', right:'m9 6 6 6-6 6', down:'m6 9 6 6 6-6', check:'M5 12.5 10 17 19 7',
    info:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 16v-4M12 8h.01',
    retry:'M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5',
    search:'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-3.5-3.5',
    bulb:'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z',
    gear:'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3.1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    tools:'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z',
    reply:'M9 17 4 12l5-5M20 18v-2a4 4 0 0 0-4-4H4', x:'M18 6 6 18M6 6l12 12', circle:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  };
  /* Advanced vs Simple (OpenMausBot ChatView, MessageActions, ToolActivity, lib/formatted-reply.ts). */
  const TABLE_DIVIDER = /^ {0,3}\|? *:?-{3,}:? *\|/m;
  const BLOCK_MARKDOWN = [/^ {0,3}(?:[-*+]|\d{1,3}[.)]) \S/m, /^ {0,3}#{1,6} \S/m, /^ {0,3}(?:```|~~~)/m, /^ {0,3}> ?\S/m, TABLE_DIVIDER];
  // A reply with block markdown reads as a document in Advanced mode: no bubble, prose width.
  const isFormattedReply = text => BLOCK_MARKDOWN.some(re => re.test(text));
  // Simple mode draws each table of a reply as its own card, apart from the prose around it (splitReplyBlocks).
  function splitReplyBlocks(text) {
    const lines = text.split(/\r?\n/), blocks = [];
    const push = (kind, chunk) => { const body = chunk.join('\n').replace(/^\n+|\n+$/g, ''); if (!body.trim()) return; const last = blocks[blocks.length - 1];
      if (kind === 'prose' && last && last.kind === 'prose') last.text += '\n\n' + body; else blocks.push({kind, text:body}); };
    let prose = [], fence = null;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line), marker = match && match[1];
      if (marker) { if (!fence) fence = marker; else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null; }
      if (fence || marker || !/^ {0,3}\|/.test(line) || !/^ {0,3}\|?(?: *:?-+:? *\|)+(?: *:?-+:? *)?$/.test(lines[i + 1] || '')) { prose.push(line); continue; }
      let end = i + 2; while (end < lines.length && /^ {0,3}\|/.test(lines[end])) end++;
      push('prose', prose); prose = []; push('table', lines.slice(i, end)); i = end - 1;
    }
    push('prose', prose);
    return blocks;
  }
  const quote = text => text.split('\n').slice(0, 6).map(line => '> ' + line).join('\n') + '\n\n';
  function Ic({n, s = 16, w = 1.6}) {
    if (n === 'dots') return <svg width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>;
    return <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]}/></svg>;
  }

  /* ---------- time ---------- */
  // A reply is timed when it finished; your own message when you sent it.
  const at = m => Date.parse(m && (m.role === 'assistant' ? m.finished_at || m.sent_at || m.created_at : m.sent_at || m.created_at || m.finished_at) || m && m.timestamp || '') || 0;
  const localDay = t => { const d = new Date(t); return Math.floor((t - d.getTimezoneOffset() * 60000) / 86400000); };
  const fmtTime = t => window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(t) : new Date(t).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
  const dayFmt = new Intl.DateTimeFormat(undefined, {weekday:'short', month:'short', day:'numeric'});
  function dayLabel(t) {
    const ago = localDay(Date.now()) - localDay(t);
    return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : dayFmt.format(t);
  }
  // OpenMausBot stamps the day and time before the first message, when the day changes, and again after a quiet
  // spell of 15 minutes (chat-bubble.ts STAMP_GAP_MS).
  const STAMP_GAP_MS = 15 * 60000;
  function stamp(prev, m) {
    const t = at(m);
    if (!t) return false;
    if (!prev) return true;
    const p = at(prev);
    return !p || localDay(p) !== localDay(t) || t - p >= STAMP_GAP_MS;
  }

  /* ---------- branches: an edited or retried message keeps its earlier versions (OpenMausBot switchBranch) ----------
     The user message holds every version as {text, attachments, sent_at, tail}; tail is the rest of the conversation
     that followed that version. The version on screen keeps its tail as the live messages after it. */
  const versionOf = m => ({text:m.text, attachments:m.attachments || [], sent_at:m.sent_at, tail:null});
  function fork(messages, userIndex, text, reply) {
    const cur = messages[userIndex];
    const forks = (cur.forks || [versionOf(cur)]).slice();
    const index = cur.fork || 0;
    forks[index] = {...versionOf(cur), tail:messages.slice(userIndex + 1)};
    const sent_at = new Date().toISOString();
    forks.push({text, attachments:cur.attachments || [], sent_at, tail:null});
    return [...messages.slice(0, userIndex), {...cur, text, sent_at, forks, fork:forks.length - 1}, reply];
  }
  const branches = {
    edit(messages, userId, text, reply) {
      const i = messages.findIndex(m => m.id === userId);
      return i < 0 ? messages : fork(messages, i, text, reply);
    },
    retry(messages, assistantId, reply) {
      const a = messages.findIndex(m => m.id === assistantId);
      let u = a - 1;
      while (u >= 0 && messages[u].role !== 'user') u--;
      return u < 0 ? messages : fork(messages, u, messages[u].text, reply);
    },
    switchTo(messages, userId, to) {
      const i = messages.findIndex(m => m.id === userId);
      const cur = messages[i];
      if (!cur || !cur.forks || !cur.forks[to] || to === (cur.fork || 0)) return messages;
      const forks = cur.forks.slice();
      forks[cur.fork || 0] = {...versionOf(cur), tail:messages.slice(i + 1)};
      const next = forks[to];
      return [...messages.slice(0, i), {...cur, text:next.text, attachments:next.attachments, sent_at:next.sent_at, forks, fork:to}, ...(next.tail || [])];
    },
    userBefore(messages, assistantId) {
      const a = messages.findIndex(m => m.id === assistantId);
      for (let u = a - 1; u >= 0; u--) if (messages[u].role === 'user') return messages[u];
      return null;
    },
  };

  /* ---------- the message tray: time and ··· beside the bubble, its menu below ---------- */
  function copy(text) { try { navigator.clipboard?.writeText(text || ''); } catch (_) {} }
  function Tray({side, items, quick, time, busy}) {
    const [open, setOpen] = useState(false), [above, setAbove] = useState(false), [flip, setFlip] = useState(false);
    const root = useRef(null), menu = useRef(null), more = useRef(null);
    const shown = items.filter(item => !(busy && item.idleOnly));
    useEffect(() => {
      if (!open) return;
      const away = e => { if (!root.current?.contains(e.target)) setOpen(false); };
      const key = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); more.current?.focus(); } };
      document.addEventListener('pointerdown', away, true);
      document.addEventListener('keydown', key, true);
      return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
    }, [open]);
    // Below the ··· unless that would run into the composer and there is room above (MessageActions menuOpensAbove).
    useLayoutEffect(() => {
      if (!open || !menu.current || !more.current) return;
      const box = menu.current.getBoundingClientRect(), btn = more.current.getBoundingClientRect();
      const dock = root.current.closest('.bot-chat-main')?.querySelector('.composer-dock')?.getBoundingClientRect();
      const floor = (dock && dock.height ? Math.min(dock.top, innerHeight) : innerHeight) - 8;
      setAbove(btn.bottom + 4 + box.height > floor && btn.top - 4 - box.height > 8);
      // Opens toward the bubble's far side, and flips when that would leave the window.
      const row = root.current.getBoundingClientRect();
      setFlip(side === 'bot' ? row.left + box.width > innerWidth - 8 && row.right - box.width >= 8 : row.right - box.width < 8 && row.left + box.width <= innerWidth - 8);
      menu.current.querySelector('[role=menuitem]:not(:disabled)')?.focus();
    }, [open]);
    const moveFocus = e => {
      const list = [...menu.current.querySelectorAll('[role=menuitem]:not(:disabled)')];
      const i = list.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : null;
      if (next === null || !list.length) { if (e.key === 'Tab') setOpen(false); return; }
      e.preventDefault();
      list[(next + list.length) % list.length].focus();
    };
    return <div ref={root} className={'bc-tray ' + side + (open ? ' open' : '')}>
      {(quick || []).map(q => <button key={q.key} type="button" className="bc-more bc-quick" aria-label={q.label} title={q.label} onClick={q.onSelect}><Ic n={q.icon} s={15}/></button>)}
      {shown.length > 0 && <button ref={more} type="button" className={'bc-more' + (open ? ' on' : '')} aria-label={window.VellumI18n.t("Message actions")} title={window.VellumI18n.t("Message actions")} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(v => !v)}><Ic n="dots" s={17}/></button>}
      {time ? <span className="bc-time">{fmtTime(time)}</span> : null}
      {open && <div ref={menu} role="menu" aria-label={window.VellumI18n.t("Message actions")} className={'bc-menu' + (above ? ' above' : '') + (flip ? ' flip' : '')} onKeyDown={moveFocus}>
        {shown.map(item => <button key={item.key} type="button" role="menuitem" disabled={item.disabled} onClick={() => { setOpen(false); item.onSelect(); more.current?.focus(); }}>
          <span className="bc-mi-ic"><Ic n={item.icon}/></span><span className="bc-mi-t">{item.label}</span>
        </button>)}
      </div>}
    </div>;
  }

  /* ---------- the version switch under a message with more than one version ---------- */
  function VersionSwitch({count, index, busy, onSwitch}) {
    return <div className="bc-ver" role="group" aria-label={window.VellumI18n.t("Message versions")}>
      <button type="button" disabled={index <= 0 || busy} title={window.VellumI18n.t("Previous version")} aria-label={window.VellumI18n.t("Previous version")} onClick={() => onSwitch(index - 1)}><Ic n="left" s={14} w={2}/></button>
      <span>{index + 1}/{count}</span>
      <button type="button" disabled={index >= count - 1 || busy} title={window.VellumI18n.t("Next version")} aria-label={window.VellumI18n.t("Next version")} onClick={() => onSwitch(index + 1)}><Ic n="right" s={14} w={2}/></button>
    </div>;
  }

  /* ---------- editing your own message in place (BubbleEditor) ---------- */
  function BubbleEditor({initial, onCancel, onSubmit}) {
    const [text, setText] = useState(initial);
    const ta = useRef(null);
    useLayoutEffect(() => { const el = ta.current; if (!el) return; el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, []);
    useLayoutEffect(() => { const el = ta.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 260) + 'px'; }, [text]);
    const send = () => { const value = text.trim(); if (value && value !== initial.trim()) onSubmit(value); else onCancel(); };
    return <div className="bc-editor">
      <textarea ref={ta} value={text} aria-label={window.VellumI18n.t("Edit message")} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}/>
      <div className="bc-editor-row"><button type="button" className="bc-btn" onClick={onCancel}><T>Cancel</T></button><button type="button" className="bc-btn primary" disabled={!text.trim()} onClick={send}><T>Send</T></button></div>
    </div>;
  }

  /* ---------- the bot at work: its face and one rotating phrase that shimmers (TurnPresence, Simple mode) ---------- */
  const PHRASES = {
    thinking:['Thinking it through', 'Mulling it over', 'Piecing it together', 'Working it out', 'Weighing options'],
    working:['Working on it', 'Chipping away', 'Digging in', 'Lining things up', 'Making progress', 'Checking the output'],
  };
  const hash = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };
  function Presence({bot, face, state, seed, label}) {
    const Face = window.VellumUI.BotFace;
    const list = PHRASES[state === 'working' ? 'working' : 'thinking'];
    const [step, setStep] = useState(0);
    useEffect(() => { setStep(0); }, [seed, state]);
    // Each phrase holds 4 to 6 seconds (live-activity phraseHoldMs), then the next fades in.
    useEffect(() => {
      if (label) return;
      const t = setTimeout(() => setStep(s => s + 1), 4000 + hash(seed + '#' + step) % 2001);
      return () => clearTimeout(t);
    }, [seed, step, label]);
    const text = label || list[(hash(seed) + step) % list.length];
    return <div className="bc-presence" role="status" aria-live="polite">
      <Face bot={bot} face={face} size={28} state={state === 'working' ? 'working' : 'thinking'}/>
      <span className="bc-phrase" key={text}><span className="bc-shimmer" data-text={text}>{text}</span></span>
    </div>;
  }

  /* ---------- the transcript ---------- */
  const SEEN_KEY = 'vellum-bots-seen:';
  const readSeen = id => { try { return Number(localStorage.getItem(SEEN_KEY + id)) || 0; } catch (_) { return 0; } };
  const writeSeen = (id, t) => { try { localStorage.setItem(SEEN_KEY + id, String(t)); } catch (_) {} };
  const looking = () => document.visibilityState === 'visible' && document.hasFocus();

  // The NEW line sits above the first reply that came in while you were away: from an earlier visit when the chat
  // opens, or while the window was in the background. It lingers 1.2 s after you come back, then fades (unread-divider).
  function useUnreadDivider(convoId, msgs) {
    const [divider, setDivider] = useState(null), [fading, setFading] = useState(false);
    const opened = useRef(null);
    useEffect(() => {
      opened.current = convoId;
      setFading(false);
      if (!convoId) { setDivider(null); return; }
      const seen = readSeen(convoId);
      const first = seen ? msgs.find(m => m.role === 'assistant' && !m.streaming && at(m) > seen) : null;
      setDivider(first ? first.id : null);
      if (!seen && msgs.length) writeSeen(convoId, Math.max(...msgs.map(at), Date.now()));
    }, [convoId]);
    const lastDone = [...msgs].reverse().find(m => m.role === 'assistant' && !m.streaming && (m.text || m.error));
    useEffect(() => {
      if (!convoId || !lastDone) return;
      if (!looking()) { setDivider(d => d || lastDone.id); setFading(false); }
    }, [lastDone && lastDone.id, lastDone && lastDone.streaming]);
    useEffect(() => {
      if (!convoId) return;
      let linger = null, fade = null;
      const seenNow = () => {
        if (!looking()) return;
        writeSeen(convoId, Date.now());
        if (!divider) return;
        clearTimeout(linger); clearTimeout(fade);
        linger = setTimeout(() => { setFading(true); fade = setTimeout(() => { setDivider(null); setFading(false); }, 480); }, 1200 + 2800);
      };
      seenNow();
      window.addEventListener('focus', seenNow);
      document.addEventListener('visibilitychange', seenNow);
      return () => { clearTimeout(linger); clearTimeout(fade); window.removeEventListener('focus', seenNow); document.removeEventListener('visibilitychange', seenNow); };
    }, [convoId, divider, msgs.length]);
    return {divider, fading};
  }

  function botMarkdown(text) {
    const Md = window.VellumUI.AnswerMarkdown;
    return Md ? <Md text={text}/> : <div className="bc-plain">{text}</div>;
  }

  function UserRow({m, join, busy, editing, advanced, onReply, onStartEdit, onCancelEdit, onSubmitEdit, onSwitch, onViewImage}) {
    const text = m.text || '';
    const replyCopy = [...(onReply && text.trim() ? [{key:'reply', icon:'reply', label:'Reply', onSelect:() => onReply(text)}] : []), ...(text.trim() ? [{key:'copy', icon:'copy', label:'Copy message', onSelect:() => copy(text)}] : [])];
    const items = [
      ...(advanced ? [] : replyCopy),
      ...(m.steered || !text ? [] : [{key:'edit', icon:'edit', label:'Edit message', idleOnly:true, onSelect:onStartEdit}]),
      {key:'id', icon:'hash', label:'Copy message ID', onSelect:() => copy(String(m.id))},
    ];
    const versions = m.forks && m.forks.length > 1 ? m.forks.length : 0;
    if (editing) return <div className="bc-row user" data-message-row="" id={'m-' + m.id}><BubbleEditor initial={text} onCancel={onCancelEdit} onSubmit={onSubmitEdit}/></div>;
    return <div className={'bc-row user' + (join.above ? ' stacked' : '')} data-message-row="" id={'m-' + m.id} data-preview-message-id={String(m.id)}>
      <div className="bc-line">
        <Tray side="user" items={items} quick={advanced ? replyCopy : null} time={at(m)} busy={busy}/>
        <div className={'bc-bubble user' + (join.above || join.below ? ' joined' : '')} data-chat-bubble={advanced ? '' : 'simple'} title={at(m) ? new Date(at(m)).toLocaleString() : undefined}>
          {m.attachments && m.attachments.length > 0 && <div className="bc-atts">{m.attachments.map((a, i) => a.url
            ? <button type="button" key={i} className="bc-att-img" onClick={() => onViewImage && onViewImage(a.url)}><img src={a.url} alt={a.name}/></button>
            : <span key={i} className="bc-att-file">{a.name}</span>)}</div>}
          {text && <div className="bc-text">{text}</div>}
          {m.steered && <div className="bc-note"><T>Sent while it was working</T></div>}
        </div>
      </div>
      {versions > 0 && <VersionSwitch count={versions} index={m.fork || 0} busy={busy} onSwitch={onSwitch}/>}
    </div>;
  }

  function BotRow({m, join, busy, showTools, advanced, onReply, onRetry, onRegen, onOpenActivity, onAnswerNow}) {
    const [raw, setRaw] = useState(false);
    const text = String(m.text || '');
    const cancelled = m.responseStatus === 'cancelled';
    const failed = !cancelled && (m.error || m.responseStatus === 'error');
    if (m.phase === 'queued') return <div className="bc-row bot" data-message-row=""><div className="bc-pill"><T>Queued. It runs after the current reply.</T></div></div>;
    if (m.streaming && !text) return null;
    const replyCopy = [...(onReply && text.trim() ? [{key:'reply', icon:'reply', label:'Reply', onSelect:() => onReply(text)}] : []), ...(text.trim() ? [{key:'copy', icon:'copy', label:'Copy message', onSelect:() => copy(text)}] : [])];
    const items = [
      ...(advanced ? [] : replyCopy),
      ...(text ? [{key:'raw', icon:raw ? 'eye' : 'code', label:raw ? 'Show rendered Markdown' : 'Show raw Markdown', onSelect:() => setRaw(v => !v)}] : []),
      ...(onRegen ? [{key:'regen', icon:'refresh', label:'Regenerate', idleOnly:true, onSelect:onRegen}] : []),
      ...(showTools && (m.activity || []).length && onOpenActivity ? [{key:'activity', icon:'tools', label:'Show activity', onSelect:() => onOpenActivity(m)}] : []),
      {key:'id', icon:'hash', label:'Copy message ID', onSelect:() => copy(String(m.id))},
    ];
    const steps = showTools && !m.streaming ? toolSteps(m) : [];
    const formatted = advanced && !raw && isFormattedReply(text);
    const blocks = !advanced && !raw && text && !m.streaming ? splitReplyBlocks(text) : null;
    const tabled = blocks && blocks.some(b => b.kind === 'table');
    return <div className={'bc-row bot' + (join.above ? ' stacked' : '')} data-message-row="" id={'m-' + m.id} data-preview-message-id={String(m.id)}>
      {steps.length > 0 && <div className="bc-steps">{steps.map(step => <ToolStep key={step.id} step={step} advanced={advanced}/>)}</div>}
      {text ? <div className="bc-line">
        {tabled ? <div className="bc-blocks">{blocks.map((b, i) => b.kind === 'table'
            ? <div key={i} className="bc-table-card">{botMarkdown(b.text)}</div>
            : <div key={i} className={'bc-bubble bot' + (join.above || join.below || blocks.length > 1 ? ' joined' : '')} data-chat-bubble="simple">{botMarkdown(b.text)}</div>)}</div>
          : <div className={'bc-bubble bot' + (formatted ? ' doc' : '') + (join.above || join.below ? ' joined' : '') + (m.streaming ? ' live' : '')} data-chat-bubble={advanced ? '' : 'simple'} title={at(m) ? new Date(at(m)).toLocaleString() : undefined}>
          {raw ? <pre className="bc-raw">{text}</pre> : botMarkdown(text)}
        </div>}
        {!m.streaming && <Tray side="bot" items={items} quick={advanced ? replyCopy : null} time={at(m)} busy={busy}/>}
      </div> : null}
      {(failed || (cancelled && typeof m.error === 'string' && m.error)) && <div className="bc-error" role="alert"><Ic n="info" s={15}/><span>{typeof m.error === 'string' && m.error ? m.error : 'Something went wrong.'}</span></div>}
      {(failed || cancelled) && !m.streaming && <div className="bc-stopped">{cancelled ? <span><T>You stopped this.</T></span> : null}{onRetry && <button type="button" className="bc-chip" disabled={busy} onClick={onRetry}><Ic n="retry" s={14}/><T>Retry</T></button>}</div>}
    </div>;
  }

  const ACT = () => window.VellumUI.activityItems;
  function toolSteps(m) {
    const all = ACT() ? ACT()(m) : (m.activity || []);
    return all.filter(item => item && (item.name || item.label) && !/^(reasoning|thinking)$/i.test(item.type || ''));
  }
  const stepState = step => /error|fail/i.test(step.status || step.state || '') || step.ok === false ? 'failed' : /run|progress|pending|start/i.test(step.status || step.state || '') ? 'running' : 'done';
  const plain = v => v == null || v === '' ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  function ToolStep({step, advanced}) {
    const [open, setOpen] = useState(false);
    const state = stepState(step), name = step.name || step.tool || step.label;
    const label = advanced ? name : (step.label || name);
    const summary = plain(step.summary || step.detail || step.query || '');
    const input = plain(step.input ?? step.arguments ?? step.args), output = plain(step.output ?? step.result ?? step.preview);
    const status = state === 'failed' ? 'Failed' : state === 'running' ? 'Running' : 'Completed';
    return <details className={'bc-step' + (state === 'failed' ? ' failed' : '')} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary aria-expanded={open} aria-label={label + ', ' + status}>
        <span className="bc-step-ic">{state === 'failed' ? <Ic n="x" s={13} w={2}/> : state === 'running' ? <Ic n="circle" s={13}/> : <span className="ok"><Ic n="check" s={13} w={2}/></span>}</span>
        <span className={'bc-step-label' + (advanced ? ' mono' : '')}>{label}</span>
        {advanced && summary && summary !== name && <span className="bc-step-sum" title={summary}>{summary}</span>}
        <span className="bc-step-chev"><Ic n="right" s={13}/></span>
      </summary>
      <div className="bc-step-body">
        <div className={'bc-step-status' + (state === 'failed' ? ' failed' : '')}>{status}</div>
        {label !== name && <div><div className="bc-step-k"><T>Tool</T></div><p className="bc-step-mono">{name}</p></div>}
        <div><div className="bc-step-k"><T>Input</T></div><pre>{input || summary || name}</pre></div>
        <div><div className="bc-step-k"><T>Output</T></div>{output ? <pre>{output}</pre> : <p className="bc-step-none">{state === 'running' ? 'Waiting for the result…' : 'Nothing was returned.'}</p>}</div>
      </div>
    </details>;
  }

  /* ---------- a bot asking before it sends (OpenMausBot PendingApproval + ApprovalCard's send card) ----------
     The backend's send check (agent/bots/outbound.py) raises a bot_send approval naming its chat; that chat shows it
     here, and the window-wide approval box leaves it to the chat (window.VellumBotSends.shown). */
  const shownSends = new Set();
  const tellShown = () => window.dispatchEvent(new CustomEvent('vellum-bot-sends-shown'));
  window.VellumBotSends = {
    shown: id => shownSends.has(id),
    // Always allow: these tools join the bot's alwaysAllow list (saved first), then this send goes out.
    alwaysAllow: (item) => {
      const d = item.details || {}, keys = d.allow_keys || (d.calls || []).map(c => c.tool);
      const S = window.VellumBotSettings;
      return S.load(d.bot_id).catch(() => null).then(() => {
        const list = Array.from(new Set((S.read(d.bot_id).alwaysAllow || []).concat(keys)));
        return window.VellumApi.botSettings.patch(d.bot_id, {alwaysAllow:list}).then(() => { S.patch(d.bot_id, {alwaysAllow:list}); });
      }).then(() => window.VellumHarness.decide(item.id, true));
    },
  };
  function SendCard({item}) {
    const d = item.details || {}, [busy, setBusy] = useState(false), [error, setError] = useState('');
    useEffect(() => { shownSends.add(item.id); tellShown(); return () => { shownSends.delete(item.id); tellShown(); }; }, [item.id]);
    const answer = run => { setBusy(true); setError(''); run().catch(() => { setBusy(false); setError('Couldn\u2019t send your answer. Try again.'); }); };
    const keys = d.allow_keys || [];
    return <div className="bc-send" role="group" aria-label={item.title} data-bot-send={item.id}>
      <div className="bc-send-head">{item.title}</div>
      {d.description && <div className="bc-send-sub">{d.description}</div>}
      {(d.calls || []).map((c, i) => <div key={i} className="bc-send-call"><span>{c.tool}</span><pre tabIndex={0} aria-label={window.VellumI18n.t("What it will send")}>{c.arguments}</pre></div>)}
      {d.more > 0 && <div className="bc-send-sub">{'+' + d.more + ' more'}</div>}
      {error && <div className="bc-send-err" role="alert">{error}</div>}
      <div className="bc-send-actions">
        <button type="button" className="bc-send-quiet" disabled={busy} onClick={() => answer(() => window.VellumHarness.decide(item.id, false))}><T>Don't send</T></button>
        {keys.length > 0 && <button type="button" className="bc-send-quiet" disabled={busy} title={'Stop asking ' + (d.bot_name || 'this bot') + ' about ' + keys.join(', ') + '. Remove it in its settings \u203a Access \u203a Always allowed.'}
          onClick={() => answer(() => window.VellumBotSends.alwaysAllow(item))}><T>Always allow</T></button>}
        <button type="button" className="bc-send-primary" disabled={busy} onClick={() => answer(() => window.VellumHarness.decide(item.id, true))}><T>Send</T></button>
      </div>
    </div>;
  }
  function SendCards({convoId, botId}) {
    const H = window.VellumHarness;
    const approvals = H && H.useApprovals ? H.useApprovals() : [];
    const mine = (approvals || []).filter(a => a.status === 'pending' && a.details && a.details.kind === 'bot_send' && a.details.bot_id === botId
      && (a.details.thread_id ? a.details.thread_id === convoId : false));
    return mine.map(item => <SendCard key={item.id} item={item}/>);
  }

  function Transcript({msgs, convoId, bot, face, botName, busy, showTools = true, advanced = false, onReply, onRegen, onRetry, onEditUser, onSwitchBranch, onOpenActivity, onAnswerNow, onViewImage, endRef}) {
    const [editing, setEditing] = useState(null);
    const {divider, fading} = useUnreadDivider(convoId, msgs);
    useEffect(() => { setEditing(null); }, [convoId]);
    const rows = useMemo(() => {
      const out = [];
      let prevShown = null;
      msgs.forEach((m, i) => {
        const hidden = m.role === 'assistant' && m.streaming && !m.text;
        const stamped = stamp(msgs[i - 1], m);
        const unread = m.id === divider;
        const group = m.role === 'user' ? 'user' : (m.text && !m.error && m.responseStatus !== 'cancelled' && m.phase !== 'queued') ? 'bot' : null;
        out.push({m, hidden, stamped, unread, group, join:{above:false, below:false}});
        if (hidden) return;
        const cur = out[out.length - 1];
        // Two bubbles from the same side join (4px apart, a tighter corner) unless a stamp or the NEW line splits them.
        if (!advanced && prevShown && group && prevShown.group === group && !stamped && !unread) { prevShown.join.below = true; cur.join.above = true; }
        prevShown = cur;
      });
      return out;
    }, [msgs, divider, advanced]);
    const last = msgs[msgs.length - 1];
    const working = last && last.role === 'assistant' && last.streaming && !last.text && last.phase !== 'queued';
    const presenceState = working && ((last.activity || []).length || (last.tools || []).length || last.phase === 'working') ? 'working' : 'thinking';
    return <div className={'bc-transcript ' + (advanced ? 'adv' : 'simple')} data-busy={busy ? 'true' : undefined}>
      {rows.map(({m, hidden, stamped, unread, join}) => <React.Fragment key={m.id}>
        {stamped && !hidden && <div className="bc-day">{dayLabel(at(m))} {fmtTime(at(m))}</div>}
        {unread && !hidden && <div role="separator" aria-label={window.VellumI18n.t("New messages")} className={'bc-new' + (fading ? ' fading' : '')}><div><span className="l"/><b><T>New</T></b><span className="r"/></div></div>}
        {m.role === 'user'
          ? <UserRow m={m} join={join} busy={busy} advanced={advanced} onReply={onReply ? text => onReply(quote(text)) : null} editing={editing === m.id} onViewImage={onViewImage}
              onStartEdit={() => setEditing(m.id)} onCancelEdit={() => setEditing(null)}
              onSubmitEdit={text => { setEditing(null); onEditUser && onEditUser(m.id, text); }}
              onSwitch={to => onSwitchBranch && onSwitchBranch(m.id, to)}/>
          : <BotRow m={m} join={join} busy={busy} showTools={showTools} advanced={advanced} onReply={onReply ? text => onReply(quote(text)) : null} onOpenActivity={onOpenActivity} onAnswerNow={onAnswerNow}
              onRegen={onRegen ? () => onRegen(m.id) : null} onRetry={onRetry ? () => onRetry(m.id) : null}/>}
      </React.Fragment>)}
      {working && <Presence bot={bot} face={face} state={presenceState} seed={String(last.id)}/>}
      <SendCards convoId={convoId} botId={bot}/>
      <div ref={endRef}/>
    </div>;
  }

  /* ---------- the model picker in the chat header (ModelPickerTrigger + ModelPicker, Simple mode) ---------- */
  const THINKING = [['', 'Auto'], ['light', 'Low'], ['medium', 'Medium'], ['high', 'High']];
  // Models group under their maker (OpenRouter's "qwen/…", "anthropic/…"), each with the maker's mark.
  const MAKERS = {anthropic:'Anthropic', openai:'OpenAI', google:'Google', qwen:'Qwen', minimax:'MiniMax', deepseek:'DeepSeek', 'x-ai':'xAI', xai:'xAI',
    'meta-llama':'Meta', meta:'Meta', mistralai:'Mistral', mistral:'Mistral', moonshotai:'Moonshot', moonshot:'Moonshot', 'z-ai':'Z.ai', zai:'Z.ai',
    nvidia:'NVIDIA', cohere:'Cohere', amazon:'Amazon', 'bytedance-seed':'ByteDance', bytedance:'ByteDance', baidu:'Baidu', tencent:'Tencent', xiaomi:'Xiaomi',
    'ibm-granite':'IBM', ibm:'IBM', stepfun:'StepFun', liquid:'Liquid', openrouter:'OpenRouter', inclusionai:'inclusionAI'};
  function groupOf(model) {
    const id = String(model.id || '').toLowerCase();
    if (id.startsWith('ollama/') || model.route_provider === 'ollama' || model.local) return {key:'local', label:'Local models', local:true};
    const maker = id.includes('/') ? id.split('/')[0] : String(model.provider || '').toLowerCase();
    if (maker) return {key:'maker:' + maker, label:MAKERS[maker] || maker.replace(/(^|[-_])(\w)/g, (_, s, c) => (s ? ' ' : '') + c.toUpperCase())};
    const label = model.source_label || model.group || 'Models';
    return {key:label, label};
  }
  // apps: Claude Code and Codex on this computer, [{engine, label, provider, models, default}]. appModel {engine, id}
  // when the bot runs on one of them. onPickApp(engine, id) moves the bot there; without it the rows explain why not.
  function ModelChip({model, models, botName, reasoningMode = '', onReasoningChange, providerSources = [], modelProvider, onProviderChange, onPick, onManage, Logo, apps = [], appModel = null, onPickApp, appNote = ''}) {
    const [open, setOpen] = useState(false), [q, setQ] = useState(''), [thinkOpen, setThinkOpen] = useState(false), [err, setErr] = useState('');
    const [switching, setSwitching] = useState('');
    const root = useRef(null), search = useRef(null);
    const onApp = appModel && apps.find(a => a.engine === appModel.engine);
    const appCurrent = onApp ? (onApp.models.find(m => m.id === appModel.id) || onApp.default || {id:appModel.id, label:appModel.id}) : null;
    const current = appCurrent ? {id:onApp.provider + '/' + appCurrent.id, provider:onApp.provider, label:appCurrent.label || appCurrent.id}
      : models.find(m => m.id === model) || (model ? {id:model, label:model} : null);
    useEffect(() => {
      if (!open) { setQ(''); setThinkOpen(false); setErr(''); return; }
      setTimeout(() => search.current?.focus(), 0);
      const away = e => { if (!root.current?.contains(e.target)) setOpen(false); };
      const key = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
      document.addEventListener('pointerdown', away, true);
      document.addEventListener('keydown', key, true);
      return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); };
    }, [open]);
    const query = q.trim().toLowerCase();
    const match = m => !query || (m.label || m.id).toLowerCase().includes(query) || String(m.id).toLowerCase().includes(query);
    const hits = models.filter(m => (appCurrent || m.id !== model) && match(m));
    const groups = [];
    hits.forEach(m => { const g = groupOf(m); let row = groups.find(x => x.key === g.key); if (!row) groups.push(row = {...g, items:[], icon:m}); row.items.push(m); });
    groups.sort((a, b) => Number(!!a.local) - Number(!!b.local));
    // The apps come first, each under its maker's mark, as in OpenMausBot's menu.
    const appGroups = apps.map(a => ({key:'app:' + a.engine, label:a.label, icon:{id:a.provider + '/x', provider:a.provider},
      items:a.models.filter(m => !(appCurrent && a.engine === appModel.engine && m.id === appCurrent.id) && match(m)).map(m => ({...m, app:a.engine}))})).filter(g => g.items.length);
    const pickApp = (engine, id) => {
      if (!onPickApp) { setErr(appNote || 'Only bots you make can run on Claude Code or Codex for now.'); return; }
      onPickApp(engine, id); setOpen(false);
    };
    const pickVellum = id => { onPick(id); setOpen(false); };
    const changeProvider = async source => {
      if (switching || source.value === modelProvider) return;
      if (!source.available) { setErr(source.value === 'ollama' ? 'Start Ollama and install a local model to use it.' : 'Connect ' + source.label + ' in Settings to use its models.'); return; }
      setSwitching(source.value); setErr('');
      try { await onProviderChange(source.value); } catch (e) { setErr(e?.message || 'That account could not be used. Try again.'); } finally { setSwitching(''); }
    };
    const L = Logo || (() => null);
    const label = current ? current.label || current.id : 'Choose a model';
    return <div className="bc-model" ref={root}>
      <button type="button" className={'bc-model-chip' + (open ? ' on' : '')} aria-haspopup="dialog" aria-expanded={open} title={window.VellumI18n.t("Model")} onClick={() => setOpen(v => !v)}>
        {current && <L model={current}/>}<span className="t">{label}</span><Ic n="down" s={12} w={2}/>
      </button>
      {open && <div className="bc-model-menu" role="dialog" aria-label={window.VellumI18n.t("Choose a model")}>
        {providerSources.length > 0 && onProviderChange && <div className="bc-model-accounts" role="group" aria-label={window.VellumI18n.t("AI accounts")}>
          {providerSources.map(source => <button type="button" key={source.value} className={'bc-acct' + (source.value === modelProvider ? ' on' : '') + (source.available ? ' ok' : '')} aria-pressed={source.value === modelProvider} title={source.label + (source.available ? '' : ' · Not connected')} onClick={() => changeProvider(source)}>
            <span className={'bc-ring' + (switching === source.value ? ' spin' : '')}/>{source.label}
          </button>)}
        </div>}
        <label className="bc-model-search"><Ic n="search" s={15}/><input ref={search} value={q} placeholder={window.VellumI18n.t("Search models")} aria-label={window.VellumI18n.t("Search models")} onChange={e => setQ(e.target.value)}
          onKeyDown={e => { if (e.key !== 'Enter') return; const first = appGroups[0]?.items[0]; if (first) pickApp(first.app, first.id); else if (hits[0]) pickVellum(hits[0].id); }}/></label>
        <div className="bc-model-list">
          {current && !query && <button type="button" className="bc-model-cur" onClick={() => setOpen(false)}>
            <L model={current}/><span className="bc-mc-t"><b>{label}</b><small>{botName}<T>'s model, used in all its chats</T></small></span><Ic n="check" s={16} w={2}/>
          </button>}
          {appGroups.map(g => <div key={g.key} className="bc-model-group">
            <div className="bc-model-h"><L model={g.icon}/>{g.label}</div>
            {g.items.map(m => <button type="button" key={m.id} className={'bc-model-row with-mark' + (onPickApp ? '' : ' muted')} onClick={() => pickApp(m.app, m.id)}><span className="bc-mark"><L model={g.icon}/></span>{m.label || m.id}</button>)}
          </div>)}
          {groups.map(g => <div key={g.key} className="bc-model-group">
            {g.local ? <div className="bc-model-sub">{g.label}</div> : <div className="bc-model-h"><L model={g.icon}/>{g.label}</div>}
            {g.items.map(m => <button type="button" key={m.id} className="bc-model-row with-mark" onClick={() => pickVellum(m.id)}><span className="bc-mark"><L model={m}/></span>{m.label || m.id}{(m.free || /:free$/i.test(m.id)) && <span className="bc-tag"><T>Free</T></span>}</button>)}
          </div>)}
          {switching && <div className="bc-model-note" role="status"><T>Loading models…</T></div>}
          {!switching && !groups.length && !appGroups.length && query && <div className="bc-model-note"><T>No models match.</T></div>}
          {err && <div className="bc-model-note err" role="alert">{err}</div>}
        </div>
        {onReasoningChange && <div className="bc-model-foot">
          <div className="bc-think">
            <button type="button" className="bc-model-line" aria-expanded={thinkOpen} onClick={() => setThinkOpen(v => !v)}><Ic n="bulb" s={16}/><span><T>Thinking</T></span><span className="v">{(THINKING.find(x => x[0] === (reasoningMode || '')) || THINKING[0])[1]}</span><Ic n="down" s={14} w={2}/></button>
            {thinkOpen && <div className="bc-think-opts" role="group" aria-label={window.VellumI18n.t("Thinking")}>{THINKING.map(([value, name]) => <button type="button" key={name} aria-pressed={(reasoningMode || '') === value} onClick={() => { onReasoningChange(value); setThinkOpen(false); }}>{name}</button>)}</div>}
          </div>
        </div>}
        {onManage && <div className="bc-model-foot"><button type="button" className="bc-model-line" onClick={() => { setOpen(false); onManage(); }}><Ic n="gear" s={16}/><span><T>Manage AI accounts</T></span><Ic n="right" s={14} w={2}/></button></div>}
      </div>}
    </div>;
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.BotsChat = {Transcript, ModelChip, branches, stamp, dayLabel, fmtTime, PHRASES};
})();
