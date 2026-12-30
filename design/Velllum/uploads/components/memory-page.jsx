/* Memory: what Vellum has learned about you, and how that changes over time.
   Reads come from /api/memory/*; every write goes through onMemoryAction (App
   Actions), except the conversational "Ask or update" and selection-based
   "Don't mention this again", whose routes plan the edits and dispatch the same
   App Actions on the backend. */
(function () {
  const {useState, useEffect, useLayoutEffect, useRef, useCallback} = React;
  const api = () => window.VellumApi.settings;

  const paths = {
    book: 'M12 6.5C9.5 4.8 6.5 4.3 3 5v13c3.5-.7 6.5-.2 9 1.5 2.5-1.7 5.5-2.2 9-1.5V5c-3.5-.7-6.5-.2-9 1.5Z M12 6.5V19.5',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z',
    send: 'M12 19V5 M5 12l7-7 7 7',
    back: 'M15 6l-6 6 6 6',
    close: 'M6 6l12 12 M18 6 6 18',
    copy: 'M9 9h11v11H9Z M5 15H4V4h11v1',
    info: 'M12 8h.01 M11 12h1v5h1 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
    refresh: 'M20 7v5h-5 M4 17v-5h5 M6 7a7 7 0 0 1 12 1 M18 17A7 7 0 0 1 6 16',
    download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
    trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  };
  const Icon = ({name, size=16}) => <svg className="mp-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'more' ? [5, 12, 19].map(x => <circle key={x} cx={x} cy="12" r="1.6" fill="currentColor" stroke="none"/>) : <path d={paths[name]}/>}
  </svg>;

  const ORIGINS = {stated:'Stated', inferred:'Inferred', imported:'Imported'};
  const DROP_REASONS = {
    duplicate:'already in memory', sensitive:'sensitive details', instruction_like:'read like instructions to an AI',
    unparsed:'could not be read', links_removed:'had links removed (the rest was kept)',
  };

  function parseTime(value) {
    if (!value) return null;
    const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(value) || !/T/.test(value) ? value : value + 'Z');
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function relativeTime(value, now = Date.now()) {
    const date = parseTime(value);
    if (!date) return '';
    const minutes = Math.round((now - date.getTime()) / 60000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + 'm ago';
    const hours = Math.round(minutes / 60);
    if (hours < 24) return hours + 'h ago';
    const days = Math.round(hours / 24);
    if (days < 30) return days + 'd ago';
    return date.toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'});
  }
  function shortDate(value) {
    const date = parseTime(value);
    return date ? date.toLocaleDateString(undefined, {month:'short', day:'numeric'}) : '';
  }

  // The model streams Markdown: "### Title" sections, then "Dive Deeper" bullets.
  function parseSummaryMarkdown(text) {
    const sections = [], dive = [];
    let current = null;
    for (const raw of String(text || '').split(/\r?\n/)) {
      const line = raw.trim();
      const heading = line.match(/^#{1,4}\s+(.+)$/);
      if (heading) {
        current = {title: heading[1].replace(/\*+/g, '').trim(), body: ''};
        sections.push(current);
        continue;
      }
      if (!line) continue;
      if (current && /^dive deeper$/i.test(current.title)) {
        const item = line.replace(/^([-*•]|↳|\d+\.)\s*/, '').trim();
        if (item) dive.push(item);
        continue;
      }
      if (!current) { current = {title: '', body: ''}; sections.push(current); }
      current.body += (current.body ? ' ' : '') + line;
    }
    return {sections: sections.filter(section => !/^dive deeper$/i.test(section.title)), dive_deeper: dive};
  }

  async function downloadExport() {
    const {blob, filename} = await api().memoryExport();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function useDismiss(open, onClose, ref) {
    useEffect(() => {
      if (!open) return;
      const down = event => { if (ref.current && !ref.current.contains(event.target)) onClose(); };
      const key = event => { if (event.key === 'Escape') onClose(); };
      document.addEventListener('mousedown', down);
      document.addEventListener('keydown', key);
      return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
    }, [open, onClose, ref]);
  }

  function Menu({label, icon, items}) {
    const [open, setOpen] = useState(false);
    const ref = useRef(null);
    const close = useCallback(() => setOpen(false), []);
    useDismiss(open, close, ref);
    return <div className="mp-menu" ref={ref}>
      <button type="button" className="mp-icon-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={icon}/></button>
      {open && <div className="mp-menu-list" role="menu">
        {items.filter(Boolean).map(item => <button key={item.label} type="button" role="menuitem" className={'mp-menu-item' + (item.danger ? ' is-danger' : '')}
          onClick={() => { setOpen(false); item.onSelect(); }}>{item.icon && <Icon name={item.icon}/>}{item.label}</button>)}
      </div>}
    </div>;
  }

  function Dialog({title, onClose, children, footer, wide}) {
    const ref = useRef(null);
    useDismiss(true, onClose, ref);
    return <div className="mp-dialog-scrim">
      <div className={'mp-dialog' + (wide ? ' is-wide' : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="mp-dialog-head"><h2>{title}</h2><button type="button" className="mp-icon-button" aria-label={window.VellumI18n.t("Close")} onClick={onClose}><Icon name="close"/></button></div>
        <div className="mp-dialog-body">{children}</div>
        {footer && <div className="mp-dialog-foot">{footer}</div>}
      </div>
    </div>;
  }

  // "Ask or update" / "Tell Vellum what to change": questions and edits, answered right here on the page.
  function AskBar({placeholder, onMemoryAction, onChanged, question}) {
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const [turns, setTurns] = useState([]);
    const nextId = useRef(0), end = useRef(null), asked = useRef(null);
    const patch = (id, change) => setTurns(current => current.map(turn => turn.id === id ? {...turn, ...change} : turn));
    const ask = async (value, answerOnly) => {
      if (!value || busy) return;
      const id = ++nextId.current;
      setBusy(true); setTurns(current => [...current, {id, question:value}]);
      try {
        const result = answerOnly ? await api().memoryAsk(value, {answerOnly:true}) : await api().memoryAsk(value);
        patch(id, {result});
        if (result.applied && result.applied.length) onChanged();
      } catch (err) {
        patch(id, {error:err.message || 'Vellum could not answer. Try again.'});
        if (!answerOnly) setText(value);
      } finally { setBusy(false); }
    };
    // A "Dive deeper" question from the summary only asks; it never edits memory.
    useEffect(() => {
      if (!question || asked.current === question || busy) return;
      asked.current = question;
      ask(question.text, true);
    }, [question, busy]);
    useEffect(() => {
      if (turns.length && end.current && end.current.scrollIntoView) end.current.scrollIntoView({block:'end', behavior:'smooth'});
    }, [turns]);
    const submit = event => {
      event.preventDefault();
      const value = text.trim();
      if (!value || busy) return;
      setText(''); ask(value, false);
    };
    const confirmDelete = async (turn, item) => {
      const receipt = await onMemoryAction('memory.entry.delete', {memory_id:item.memory_id});
      if (receipt && ['applied', 'confirmation_required'].includes(receipt.status)) {
        patch(turn.id, {result:{...turn.result, needs_confirmation:turn.result.needs_confirmation.filter(entry => entry.memory_id !== item.memory_id)}});
      }
    };
    const verb = {add:'Added', update:'Updated', suppress:'Stopped using'};
    return <React.Fragment>
      {turns.length > 0 && <section className="mp-thread" aria-label={window.VellumI18n.t("Memory conversation")} aria-live="polite">
        {turns.map(({id, question:asking, result, error}) => <div key={id} className="mp-turn">
          <p className="mp-turn-question">{asking}</p>
          <div className="mp-turn-answer">
            {!result && !error && <span className="mp-shimmer"><T>Thinking</T></span>}
            {error && <p className="mp-error">{error}</p>}
            {result && result.reply && <p>{result.reply}</p>}
            {result && (result.applied || []).map((entry, index) => <p key={index} className="mp-ask-applied"><b>{verb[entry.op] || 'Changed'}</b> {entry.memory && (entry.memory.title || entry.memory.text)}</p>)}
            {result && (result.needs_confirmation || []).map(item => <div key={item.memory_id} className="mp-ask-confirm">
              <span><T>Delete “</T>{item.text}”?</span>
              <button type="button" className="btn" onClick={() => confirmDelete({id, result}, item)}><T>Delete</T></button>
            </div>)}
          </div>
        </div>)}
        {!busy && <button type="button" className="mp-text-button" onClick={() => setTurns([])}><T>Clear</T></button>}
        <div className="mp-thread-end" ref={end}/>
      </section>}
      <div className="mp-ask">
        <form className="mp-ask-form" onSubmit={submit}>
          <input aria-label={placeholder} placeholder={placeholder} value={text} onChange={event => setText(event.target.value)}/>
          <button type="submit" className="mp-send" aria-label={window.VellumI18n.t("Send")} disabled={busy || !text.trim()}><Icon name="send"/></button>
        </form>
      </div>
    </React.Fragment>;
  }

  function Generating() {
    return <div className="mp-generating" role="status"><Icon name="book" size={28}/><span className="mp-shimmer"><T>Generating</T></span></div>;
  }

  function SummaryBody({summary, onAsk}) {
    const label = {new:'New', updated:'Updated', done:'Done', outdated:'No longer true'};
    return <React.Fragment>
      {Array.isArray(summary.changes) && <section className="mp-summary-section mp-changes">
        <h3><T>New this week</T></h3>
        {summary.changes.length ? <ul>{summary.changes.map((change, index) => <li key={index}><b>{label[change.kind] || 'Changed'}</b> {change.text}</li>)}</ul>
          : <p className="mp-muted"><T>Nothing new in the last 7 days.</T></p>}
      </section>}
      {(summary.sections || []).map((section, index) => <section key={index} className="mp-summary-section">
        {section.title && <h3>{section.title}</h3>}
        {section.body && <p>{section.body}</p>}
      </section>)}
      {(summary.dive_deeper || []).length > 0 && <section className="mp-dive">
        <h3><T>Dive deeper</T></h3>
        {summary.dive_deeper.map(prompt => <button key={prompt} type="button" className="mp-dive-link" onClick={() => onAsk(prompt)}><span aria-hidden="true">↳</span><span>{prompt}</span></button>)}
      </section>}
    </React.Fragment>;
  }

  function AboutYou({onMemoryAction, onDeleteAll}) {
    const [phase, setPhase] = useState('loading');
    const [summary, setSummary] = useState(null);
    const [draft, setDraft] = useState('');
    const [error, setError] = useState('');
    const [chip, setChip] = useState(null);
    const [notice, setNotice] = useState('');
    const [aboutOpen, setAboutOpen] = useState(false);
    const [question, setQuestion] = useState(null);
    const [, tick] = useState(0);
    const controller = useRef(null), article = useRef(null), chipRef = useRef(null);

    const load = useCallback(async force => {
      if (controller.current) controller.current.abort();
      const abort = new AbortController();
      controller.current = abort;
      setError(''); setDraft(''); setPhase(force ? 'generating' : 'loading');
      try {
        const final = await api().memoryAboutYouStream({force, signal:abort.signal, onEvent:(name, data) => {
          if (abort.signal.aborted) return;
          if (name === 'status') setPhase('generating');
          else if (name === 'delta') setDraft(current => current + (data.text || ''));
          else if (name === 'error') setError(data.message || 'The summary could not be generated.');
        }});
        if (abort.signal.aborted) return;
        if (final) { setSummary(final); setPhase('ready'); }
        else setPhase('error');
      } catch (err) {
        if (abort.signal.aborted) return;
        setError(err.message || 'The summary could not be loaded.');
        setPhase('error');
      }
    }, []);
    useEffect(() => { load(false); return () => controller.current && controller.current.abort(); }, [load]);
    useEffect(() => { const timer = setInterval(() => tick(n => n + 1), 60000); return () => clearInterval(timer); }, []);

    const closeChip = useCallback(() => setChip(null), []);
    useDismiss(!!chip, closeChip, chipRef);
    // Keep the chip inside the summary column, whatever its current width.
    useLayoutEffect(() => {
      if (!chip || !chipRef.current || !article.current) return;
      const room = article.current.clientWidth - chipRef.current.offsetWidth;
      chipRef.current.style.left = Math.max(0, Math.min(chip.left, room)) + 'px';
    });
    const select = () => {
      const selection = window.getSelection && window.getSelection();
      const text = selection ? selection.toString().trim() : '';
      if (!text || !article.current || !selection.rangeCount || !article.current.contains(selection.anchorNode)) return;
      const range = selection.getRangeAt(0).getBoundingClientRect(), box = article.current.getBoundingClientRect();
      setChip({text: text.slice(0, 500), mode:'menu', draft:'', busy:false,
        top: Math.max(0, range.top - box.top - 44), left: Math.max(0, range.left - box.left)});
    };
    const afterChange = message => { setChip(null); setNotice(message); window.getSelection && window.getSelection().removeAllRanges(); load(false); };
    const correct = async event => {
      event.preventDefault();
      if (!chip.draft.trim()) return;
      setChip({...chip, busy:true});
      const receipt = await onMemoryAction('memory.correction.create', {correction:chip.draft.trim(), selection:chip.text});
      // The App Action receipt already shows its own confirmation toast.
      if (receipt && receipt.status === 'applied') afterChange('');
      else setChip(current => current && {...current, busy:false});
    };
    const suppress = async () => {
      setChip({...chip, busy:true});
      try {
        await api().memorySuppress({selection:chip.text});
        afterChange('Vellum won’t bring that up again.');
      } catch (err) { setChip(null); setNotice(err.message || 'That could not be changed.'); }
    };

    const showing = phase === 'ready' && summary ? summary : draft ? parseSummaryMarkdown(draft) : phase === 'loading' ? summary : null;
    return <div className="mp-about">
      <header className="mp-about-head">
        <div><h2><T>About you</T></h2>{summary && summary.updated_at && phase === 'ready' && <span className="mp-updated"><T>Updated</T> {relativeTime(summary.updated_at)}</span>}</div>
        <Menu label={window.VellumI18n.t("Summary options")} icon="more" items={[
          {label:'About memory', icon:'info', onSelect:() => setAboutOpen(true)},
          {label:'Refresh', icon:'refresh', onSelect:() => load(true)},
          {label:'Export', icon:'download', onSelect:() => downloadExport().catch(err => setNotice(err.message))},
          {label:'Delete and turn off memory', icon:'trash', danger:true, onSelect:onDeleteAll},
        ]}/>
      </header>
      {notice && <p className="mp-notice" role="status">{notice}</p>}
      <article className="mp-summary" ref={article} onMouseUp={select}>
        {showing ? <SummaryBody summary={showing} onAsk={text => setQuestion({text})}/> : phase === 'error' ? null : <Generating/>}
        {phase === 'error' && <div className="mp-error-block"><p className="mp-error">{error || 'The summary could not be loaded.'}</p><button type="button" className="btn" onClick={() => load(false)}><T>Try again</T></button></div>}
        {phase === 'ready' && summary && summary.generated_by === 'fallback' && <p className="mp-footnote"><T>Written without the local model, which was unavailable. Refresh to try again.</T></p>}
        {chip && <div className="mp-chip" ref={chipRef} style={{top:chip.top, left:chip.left}}>
          {chip.mode === 'menu' && <React.Fragment>
            <span className="mp-chip-label"><T>Make a correction</T></span>
            <button type="button" disabled={chip.busy} onClick={() => setChip({...chip, mode:'correct'})}><T>Correct</T></button>
            <button type="button" disabled={chip.busy} onClick={suppress}><T>Don’t mention this again</T></button>
          </React.Fragment>}
          {chip.mode === 'correct' && <form className="mp-chip-form" onSubmit={correct}>
            <input autoFocus aria-label={window.VellumI18n.t("Correction")} placeholder={window.VellumI18n.t("What should it say instead?")} value={chip.draft} disabled={chip.busy} onChange={event => setChip({...chip, draft:event.target.value})}/>
            <button type="submit" disabled={chip.busy || !chip.draft.trim()}><T>Save</T></button>
          </form>}
        </div>}
      </article>
      <AskBar placeholder={window.VellumI18n.t("Ask or update")} question={question} onMemoryAction={onMemoryAction} onChanged={() => load(false)}/>
      {aboutOpen && <Dialog title={window.VellumI18n.t("About memory")} onClose={() => setAboutOpen(false)}>
        <p><T>Vellum writes this summary from what you’ve told it, what it has inferred from your chats, and what you’ve imported. It stays on this device and is written by your local model.</T></p>
        <p><T>Select any text to correct it or tell Vellum not to bring it up again. Things you tell Vellum directly are kept; guesses are archived after 30 days and removed after 90 if automatic management is on.</T></p>
      </Dialog>}
    </div>;
  }

  function TopicItem({item, onMemoryAction}) {
    const [editing, setEditing] = useState(null);
    const archived = item.status === 'archived';
    const run = (actionId, args) => onMemoryAction(actionId, args);
    const save = async event => {
      event.preventDefault();
      if (!editing.trim() || editing.trim() === item.text) { setEditing(null); return; }
      const receipt = await onMemoryAction('memory.entry.update', {memory_id:item.id, text:editing.trim()});
      if (receipt && receipt.status === 'applied') setEditing(null);
    };
    return <li className={'mp-item' + (item.suppressed || archived ? ' is-dim' : '') + (item.kind === 'correction' ? ' is-correction' : '')}>
      {editing === null ? <p className="mp-item-text">{item.text}</p>
        : <form className="mp-item-edit" onSubmit={save}><textarea aria-label={window.VellumI18n.t("Edit memory")} value={editing} onChange={event => setEditing(event.target.value)}/><div><button type="submit" className="btn"><T>Save</T></button><button type="button" className="mp-text-button" onClick={() => setEditing(null)}><T>Cancel</T></button></div></form>}
      <div className="mp-item-meta">
        <span>{ORIGINS[item.origin] || 'Inferred'}</span>
        {item.kind === 'correction' && <span><T>Correction</T></span>}
        {item.created_at && <span>{shortDate(item.created_at)}</span>}
        {!!item.pinned && <span><T>Pinned</T></span>}
        {!!item.suppressed && <span className="mp-flag"><T>Not used</T></span>}
        {archived && <span className="mp-flag"><T>Archived</T></span>}
      </div>
      {editing === null && <div className="mp-item-actions">
        <button type="button" className="mp-text-button" onClick={() => setEditing(item.text)}><T>Edit</T></button>
        <button type="button" className="mp-text-button" onClick={() => run('memory.entry.pin', {memory_id:item.id, pinned:!item.pinned})}>{item.pinned ? 'Unpin' : 'Pin'}</button>
        <button type="button" className="mp-text-button" onClick={() => run('memory.entry.suppress', {memory_id:item.id, suppressed:!item.suppressed})}>{item.suppressed ? 'Use again' : 'Stop using'}</button>
        {!archived && <button type="button" className="mp-text-button" onClick={() => run('memory.entry.archive', {memory_id:item.id})}><T>Archive</T></button>}
        <button type="button" className="mp-text-button is-danger" onClick={() => run('memory.entry.delete', {memory_id:item.id})}><T>Delete</T></button>
      </div>}
    </li>;
  }

  function Topics({onMemoryAction, revision, onChanged}) {
    const [topics, setTopics] = useState(null);
    const [error, setError] = useState('');
    const [open, setOpen] = useState('');
    const [adding, setAdding] = useState('');
    useEffect(() => {
      let live = true;
      api().memoryTopics().then(body => { if (live) { setTopics(body.topics || []); setError(''); } })
        .catch(err => { if (live) setError(err.message || 'Topics could not be loaded.'); });
      return () => { live = false; };
    }, [revision]);
    const add = async event => {
      event.preventDefault();
      if (!adding.trim()) return;
      const receipt = await onMemoryAction('memory.entry.create', {text:adding.trim(), kind:'manual', scope:'global'});
      if (receipt && receipt.status === 'applied') setAdding('');
    };
    const topic = open && topics && topics.find(card => card.topic === open);
    return <div className="mp-topics">
      {error && <p className="mp-error">{error}</p>}
      {!topics && !error && <p className="mp-muted" role="status"><T>Loading topics…</T></p>}
      {topic ? <section className="mp-topic-detail">
        <button type="button" className="mp-text-button mp-back" onClick={() => setOpen('')}><Icon name="back"/><T>All topics</T></button>
        <h2>{topic.topic}</h2>
        <ul className="mp-items">{topic.items.map(item => <TopicItem key={item.id} item={item} onMemoryAction={onMemoryAction}/>)}</ul>
        <form className="mp-add" onSubmit={add}>
          <input aria-label={window.VellumI18n.t("Add a memory")} placeholder={window.VellumI18n.t("Add something Vellum should remember")} value={adding} onChange={event => setAdding(event.target.value)}/>
          <button type="submit" className="btn" disabled={!adding.trim()}><T>Add</T></button>
        </form>
      </section>
      : topics && (topics.length ? <div className="mp-topic-grid">{topics.map(card => <button key={card.topic} type="button" className="mp-topic-card" onClick={() => setOpen(card.topic)}>
          <b>{card.topic}</b>
          <span className="mp-topic-count">{card.count} {card.count === 1 ? 'memory' : 'memories'}{card.last_learned ? ' · learned ' + shortDate(card.last_learned) : ''}</span>
          <span className="mp-origins">{Object.keys(card.origins || {}).map(origin => <span key={origin} className="mp-origin">{ORIGINS[origin] || origin} {card.origins[origin]}</span>)}</span>
        </button>)}</div>
        : <p className="mp-empty"><T>No topics yet. As you chat, what Vellum learns is grouped here.</T></p>)}
      <AskBar placeholder={window.VellumI18n.t("Tell Vellum what to change")} onMemoryAction={onMemoryAction} onChanged={onChanged}/>
    </div>;
  }

  const TOPIC_TONES = ['var(--av-c-instr)', 'var(--av-c-convo)', 'var(--av-c-memory)', 'var(--av-c-summary)', 'var(--av-c-retrieved)', 'var(--av-c-tools)'];

  // Counts up with the analytics count-up (#007) when that module is loaded; plain text otherwise.
  function Num({value, slot = 0}) {
    const Analytics = window.VellumUI.Analytics;
    return Analytics ? <Analytics.CountUp value={value} delay={150 + slot * 120}/> : String(value);
  }

  function TopicBars({topics}) {
    const max = Math.max(1, ...topics.map(topic => topic.count));
    return <div className="av-layers">{topics.slice(0, 8).map((topic, index) => <div className="av-layer-row" key={topic.topic}>
      <span>{topic.topic}</span>
      <span className="av-layer-bar"><i className="av-fill" style={{width: (topic.count / max * 100) + '%', background: TOPIC_TONES[index % TOPIC_TONES.length], '--slot': index}}/></span>
      <span className="av-layer-v">{topic.count}</span>
    </div>)}</div>;
  }

  // What Vellum learned about your channels from watch history and from which
  // upload notifications you went on to watch. Read-only; hidden if YouTube isn't set up.
  function YouTubeLearning({revision}) {
    const [data, setData] = useState(null);
    useEffect(() => {
      const plugins = window.VellumApi && window.VellumApi.plugins;
      if (!plugins || !plugins.youtubeCreatorTracking) return undefined;
      let live = true;
      Promise.all([plugins.youtubeCreatorTracking(100),
        plugins.youtubeHistoryStatus ? plugins.youtubeHistoryStatus().catch(() => null) : null])
        .then(([creators, history]) => { if (live) setData({creators, history}); })
        .catch(() => { if (live) setData(null); });
      return () => { live = false; };
    }, [revision]);
    if (!data || !data.creators || !data.creators.configured) return null;
    const {creators, history} = data;
    const ranked = (creators.creators || []).filter(item => item.state === 'monitoring' || item.recent_days > 0)
      .sort((a, b) => b.score - a.score).slice(0, 8);
    const max = Math.max(1, ...ranked.map(item => item.score));
    const sent = (creators.creators || []).reduce((sum, item) => sum + (item.notifications_sent || 0), 0);
    const watched = (creators.creators || []).reduce((sum, item) => sum + (item.notifications_watched || 0), 0);
    return <section className="mp-growth-card mp-youtube">
      <h3><T>Learned from YouTube</T> <span className="mp-muted">{history && history.last_success_at
        ? `watch history saved ${relativeTime(history.last_success_at)}` : 'watch history not saved yet'}</span></h3>
      {history && history.status && !['ready', 'empty'].includes(history.status) && <p className="mp-notice" role="status">{history.message}</p>}
      {ranked.length ? <div className="av-layers">{ranked.map((item, index) => <div className="av-layer-row mp-yt-row" key={item.channel_id} title={item.reason}>
        <span>{item.name}</span>
        <span className="av-layer-bar"><i className="av-fill" style={{width: (item.score / max * 100) + '%', background: TOPIC_TONES[index % TOPIC_TONES.length], '--slot': index}}/></span>
        <span className="av-layer-v">{item.recent_days}<T>d</T>{item.notifications_sent ? ` · ${item.notifications_watched}/${item.notifications_sent} pings watched` : ''}</span>
      </div>)}</div>
        : <p className="mp-muted"><T>No channel watched on several recent days yet.</T></p>}
      <p className="mp-footnote"><T>Ranked by days you watched each channel in the last 3 weeks.</T> {sent
        ? `You watched ${watched} of ${sent} upload notifications; channels whose notifications you watch rank higher.`
        : 'Notification feedback starts once watch history covers the days after notifications.'}</p>
    </section>;
  }

  function MostRecalled({recall}) {
    const top = (recall && recall.top) || [];
    if (!top.length) return <p className="mp-muted"><T>Nothing has been recalled in a reply yet.</T></p>;
    return <ol className="mp-recalled">{top.map((item, index) => <li key={item.id} className="av-enter" style={{'--slot': index}}>
      <span className="mp-recalled-text">{item.title}</span>
      <span className="mp-recalled-meta">{item.topic ? item.topic + ' · ' : ''}<T>used</T> {item.use_count}× · {relativeTime(item.last_used_at)}</span>
    </li>)}</ol>;
  }

  const DREAM_COUNTS = [['new', 'new'], ['lessons', 'lesson', 'lessons'], ['not_kept', 'tried, not kept'], ['retired', 'lesson retired', 'lessons retired'], ['skills', 'skill update', 'skill updates'], ['merged', 'merged'], ['outdated', 'out of date'], ['labeled', 'sorted'], ['set_aside', 'set aside']];
  function dreamCounts(counts) {
    return DREAM_COUNTS.filter(([key]) => counts && counts[key]).map(([key, one, many]) => `${counts[key]} ${counts[key] === 1 ? one : (many || one)}`).join(' · ');
  }

  function DreamJournal({dreams, onMemoryAction}) {
    const [busy, setBusy] = useState(false);
    const undo = async () => {
      setBusy(true);
      try { await onMemoryAction('memory.dreaming.run', {undo:true}); } finally { setBusy(false); }
    };
    return <section className="mp-growth-card mp-dreams">
      <h3><T>Dream journal</T> <span className="mp-muted"><T>What Vellum tidied overnight and learned from your feedback</T></span></h3>
      {dreams.length ? <ol>{dreams.map((dream, index) => <li key={dream.id} className={'av-enter' + (dream.undone ? ' mp-dream-undone' : '')} style={{'--slot': Math.min(index, 14)}}>
        <span className="mp-day">{shortDate(dream.created_at)}</span>
        <div>
          {dream.entry ? <p>{dream.entry}</p> : null}
          <p className="mp-muted">{dream.undone ? 'Undone' : (dream.counts?.from_feedback ? 'From your feedback · ' : '') + dreamCounts(dream.counts)}</p>
          {dream.can_undo && onMemoryAction && <button type="button" className="btn btn-ghost" disabled={busy} onClick={undo}>{busy ? 'Undoing…' : dream.counts?.from_feedback ? (dream.counts?.retired && !dream.counts?.lessons ? 'Bring it back' : 'Undo') : 'Undo this night'}</button>}
        </div>
      </li>)}</ol>
        : <p className="mp-muted"><T>After each night’s dream, Vellum writes here what it merged, set aside and learned from its mistakes.</T></p>}
    </section>;
  }

  // Hand-offs (backend agent/handoffs.py): per week, tasks the local model did alone with a learned skill
  // versus tasks it handed to a cloud model, and the skills it now handles on its own.
  function HandoffGrowth({handoffs}) {
    const weeks = handoffs?.weeks || [], skills = handoffs?.skills || [];
    const local = handoffs?.local || 'Your local model';
    if (!skills.length && !weeks.some(week => week.handed_off || week.solo)) return null;
    const most = Math.max(1, ...weeks.map(week => week.handed_off + week.solo));
    const solo = skills.filter(skill => skill.status === 'solo');
    const learning = skills.filter(skill => skill.status === 'learning');
    return <section className="mp-growth-card mp-handoffs">
      <h3><T>What</T> {local} <T>can do on its own</T> <span className="mp-muted"><T>fewer hand-offs as it learns</T></span></h3>
      <div className="mp-handoff-bars" role="img" aria-label={weeks.map(week => `Week of ${shortDate(week.week)}: ${week.solo} on its own, ${week.handed_off} handed off`).join('; ')}>
        {weeks.map(week => <div key={week.week} className="mp-handoff-week">
          <span className="mp-handoff-stack">
            {week.solo > 0 && <i className="solo" style={{height: `${week.solo / most * 100}%`}}/>}
            {week.handed_off > 0 && <i className="cloud" style={{height: `${week.handed_off / most * 100}%`}}/>}
          </span>
          <span className="mp-muted">{shortDate(week.week)}</span>
        </div>)}
      </div>
      <p className="mp-muted mp-handoff-key"><span className="solo"/>{local} <T>on its own</T> <span className="cloud"/><T>handed to a cloud model</T></p>
      {solo.length > 0 && <ul className="mp-handoff-skills">{solo.map(skill => <li key={skill.name}><span>{skill.title}</span><span className="mp-muted"><T>on its own since</T> {shortDate(skill.graduated_at || skill.created_at)}</span></li>)}</ul>}
      {learning.length > 0 && <ul className="mp-handoff-skills">{learning.map(skill => <li key={skill.name}><span>{skill.title}</span><span className="mp-muted"><T>learning ·</T> {skill.worked} <T>of</T> {skill.needed} <T>wins</T></span></li>)}</ul>}
    </section>;
  }

  function Growth({revision, onMemoryAction}) {
    const [growth, setGrowth] = useState(null);
    const [error, setError] = useState('');
    useEffect(() => {
      let live = true;
      api().memoryGrowth().then(body => { if (live) { setGrowth(body); setError(''); } })
        .catch(err => { if (live) setError(err.message || 'Growth could not be loaded.'); });
      return () => { live = false; };
    }, [revision]);
    if (error) return <p className="mp-error">{error}</p>;
    if (!growth) return <p className="mp-muted" role="status"><T>Loading…</T></p>;
    if (!growth.day_number) return <div className="mp-empty-state"><h2><T>Vellum is just getting to know you.</T></h2><p><T>As you chat, what it learns shows up here day by day: what you’ve told it, what it has picked up, and what you’ve corrected.</T></p></div>;
    const counts = growth.counts || {};
    const recall = growth.recall || {total: counts.recalls || 0, used: 0, top: []};
    const topics = growth.topics || (counts.topics || []).map(topic => ({topic, count: 0}));
    const series = growth.series || [];
    const added = series.reduce((sum, point) => sum + (point.added || 0), 0);
    const Analytics = window.VellumUI.Analytics;
    return <div className="mp-growth">
      <header><h2><T>Day</T> {growth.day_number}</h2><span className="mp-updated"><T>Since</T> {shortDate(growth.first_day)}</span></header>
      <dl className="mp-stats">
        <div><dt><T>Known</T></dt><dd><Num value={counts.known || 0} slot={0}/></dd>{growth.week_delta > 0 && <span className="mp-stat-note">+{growth.week_delta} <T>this week</T></span>}</div>
        <div><dt><T>Topics</T></dt><dd><Num value={topics.length} slot={1}/></dd></div>
        <div><dt><T>Recalled</T></dt><dd><Num value={recall.total || 0} slot={2}/></dd>{recall.used > 0 && <span className="mp-stat-note">{recall.used} {recall.used === 1 ? 'memory' : 'memories'} <T>used</T></span>}</div>
        <div><dt><T>Archived</T></dt><dd><Num value={counts.archived || 0} slot={3}/></dd><span className="mp-stat-note"><T>still recallable</T></span></div>
      </dl>
      <section className="mp-growth-card">
        <h3><T>How it built up</T> <span className="mp-muted">{added ? `${added} learned in the last ${series.length} days` : ''}</span></h3>
        {Analytics ? <Analytics.GrowthChart series={series}/> : null}
      </section>
      <div className="mp-growth-cols">
        <section className="mp-growth-card"><h3><T>What it knows</T></h3>{topics.length ? <TopicBars topics={topics}/> : <p className="mp-muted"><T>No topics yet.</T></p>}</section>
        <section className="mp-growth-card"><h3><T>Most recalled</T></h3><MostRecalled recall={recall}/></section>
      </div>
      <HandoffGrowth handoffs={growth.handoffs}/>
      <DreamJournal dreams={growth.dreams || []} onMemoryAction={onMemoryAction}/>
      <YouTubeLearning revision={revision}/>
      {Analytics && growth.ledger && <Analytics.ChangeLedger rows={growth.ledger} title={window.VellumI18n.t("Ledger")} subtitle="What changed in memory"/>}
      <section>
        <h3><T>Milestones</T></h3>
        {(growth.milestones || []).length ? <ol className="mp-milestones">{growth.milestones.map((milestone, index) => <li key={index} className="av-enter" style={{'--slot': Math.min(index, 14)}}><span className="mp-day"><T>Day</T> {milestone.day_number}</span><span>{milestone.text}</span></li>)}</ol>
          : <p className="mp-muted"><T>Milestones appear as Vellum learns more.</T></p>}
      </section>
    </div>;
  }

  function MemoryPage({onMemoryAction, onOpenSettings}) {
    const [tab, setTab] = useState('about');
    const [revision, setRevision] = useState(0);
    const [deleting, setDeleting] = useState(null);
    const refresh = useCallback(() => setRevision(n => n + 1), []);
    useEffect(() => {
      window.addEventListener('vellum:memory-changed', refresh);
      return () => window.removeEventListener('vellum:memory-changed', refresh);
    }, [refresh]);
    const act = useCallback(async (actionId, args, options) => {
      if (!onMemoryAction) return null;
      const receipt = await onMemoryAction(actionId, args, options);
      if (receipt && receipt.status === 'applied') refresh();
      return receipt;
    }, [onMemoryAction, refresh]);
    const startDeleteAll = async () => {
      try {
        const body = await api().memoryTopics();
        const ids = (body.topics || []).flatMap(card => card.items.map(item => item.id));
        setDeleting({ids, busy:false, error:''});
      } catch (err) { setDeleting({ids:[], busy:false, error:err.message}); }
    };
    const deleteAll = async () => {
      setDeleting(current => ({...current, busy:true, error:''}));
      const off = await act('memory.settings.update', {patch:{memory_enabled:false}}, {confirmedFromUi:true});
      if (!off || off.status !== 'applied') { setDeleting(current => ({...current, busy:false, error:'Memory could not be turned off.'})); return; }
      for (const id of deleting.ids) await act('memory.entry.delete', {memory_id:id}, {confirmedFromUi:true});
      setDeleting(null); refresh();
    };
    const tabs = [['about', 'About you'], ['topics', 'Topics'], ['growth', 'Growth']];
    return <section className="mp-page" aria-label={window.VellumI18n.t("Memory")}>
      <header className="mp-head">
        <h1><T>Memory</T></h1>
        <nav className="mp-tabs" role="tablist" aria-label={window.VellumI18n.t("Memory views")}>{tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</nav>
        <Menu label={window.VellumI18n.t("Memory settings")} icon="gear" items={[
          onOpenSettings && {label:'Memory settings', onSelect:onOpenSettings},
          {label:'Consolidate memories now', onSelect:() => act('memory.dreaming.run', {})},
          {label:'Index past chats for search', onSelect:() => act('memory.conversations.import', {})},
        ]}/>
      </header>
      <div className="mp-body">
        {tab === 'about' && <AboutYou onMemoryAction={act} onDeleteAll={startDeleteAll}/>}
        {tab === 'topics' && <Topics onMemoryAction={act} revision={revision} onChanged={refresh}/>}
        {tab === 'growth' && <Growth revision={revision} onMemoryAction={act}/>}
      </div>
      {deleting && <Dialog title={window.VellumI18n.t("Delete and turn off memory")} onClose={() => !deleting.busy && setDeleting(null)} footer={<React.Fragment>
        <button type="button" className="btn" disabled={deleting.busy} onClick={() => setDeleting(null)}><T>Cancel</T></button>
        <button type="button" className="btn mp-danger" disabled={deleting.busy} onClick={deleteAll}>{deleting.busy ? 'Deleting…' : 'Delete and turn off'}</button>
      </React.Fragment>}>
        <p><T>This turns memory off and permanently deletes</T> {deleting.ids.length} <T>saved</T> {deleting.ids.length === 1 ? 'memory' : 'memories'}. It can’t be undone.</p>
        {deleting.error && <p className="mp-error">{deleting.error}</p>}
      </Dialog>}
    </section>;
  }

  // -- Settings → Personalization → Memory -----------------------------------
  const SETTING_ROWS = [
    ['memory_enabled', 'Enable memory', 'Let Vellum personalize answers from your chats, files and connected apps.', 'When this is off, Vellum neither recalls nor saves memories. What it already knows stays until you delete it.', true],
    ['reference_history_enabled', 'Reference chat history', 'Let Vellum search your past chats when they help with a question.', 'Past chats are searched on this device only, and a turn that uses them shows “Searched past chats”.', true],
    ['save_new_memories', 'Generate memory from chats', 'Let Vellum save what it learns about you as you chat.', 'Things you state directly are saved right away and show “Saved to memory” with an Undo link. Guesses are marked Inferred.', true],
    ['handoff_enabled', 'Hand off hard tasks', 'When your local model can’t do something, a stronger model finishes it.', 'Automatically that is Claude Haiku through Claude Code, a Luna model through Codex, or else a free OpenRouter model; if one fails, the next takes over. The chat shows who took over and what it was given. Coding agents never get your memories; cloud models get private ones only when “Private memories for cloud models” is on. This only affects hand-offs, not the model you chat with.', true],
    ['learn_from_handoffs', 'Learn skills from hand-offs', 'Save how the cloud model did it, so your local model can do it next time.', 'Learned skills are listed under Skills › Learned by Vellum. After three wins your local model handles the task on its own; skills that keep failing are retired.', true],
    ['cloud_brain_private', 'Private memories for cloud models', 'When a cloud model is Vellum’s brain, let it use your private memories too.', 'Your local model always can. Coding agents (Claude Code, Codex and other apps) never get private memories, only shareable ones and the project they work in. Mark any memory Private or Shareable from a chat’s Activity panel.', true],
    ['include_sensitive', 'Include sensitive topics', 'Like health conditions or religious beliefs.', 'When off, sensitive details are skipped when Vellum saves or imports memories.', false],
    ['auto_archive_enabled', 'Automatically manage memory', 'Archives guesses after 30 days, removes them after 90; keeps what you told Vellum.', 'Before removing, Vellum distils what still matters into a short digest. Pinned memories and corrections are never removed.', true],
  ];

  // Which model takes over a hand-off. Only hand-offs use it; the chat keeps its own model.
  function HandoffModelRow({value, onChange}) {
    const [choices, setChoices] = useState(null);
    useEffect(() => {
      let live = true;
      const request = window.VellumApi?.client?.request;
      if (request) request('/api/handoffs/models').then(body => { if (live) setChoices(body); }).catch(() => { if (live) setChoices({options: []}); });
      return () => { live = false; };
    }, [value]);
    const options = (choices?.options || [{value: '', label: 'Automatic'}]).map(row => ({value: row.value, label: row.label, sub: row.sub}));
    const chain = (choices?.chain || []).map(row => row.label);
    const description = chain.length ? 'Tried in this order: ' + chain.join(', then ') + '.' : 'Which model finishes what your local model can’t.';
    const VSelect = window.VellumUI.VSelect;
    return <SettingRow title={window.VellumI18n.t("Hand-off model")} description={description}
      more="If the model you pick fails (an error, a rate limit, or tool calls that keep failing), the next one in the list takes over. If every one fails, Vellum says what it tried instead of guessing.">
      {VSelect
        ? <VSelect ariaLabel={window.VellumI18n.t("Hand-off model")} className="pdrop-select" value={value} options={options} onValueChange={onChange}/>
        : <select aria-label={window.VellumI18n.t("Hand-off model")} value={value} onChange={event => onChange(event.target.value)}>{options.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}</select>}
    </SettingRow>;
  }

  function SettingRow({title, description, more, children}) {
    const [open, setOpen] = useState(false);
    return <div className="set-row mp-set-row">
      <div className="mp-set-copy">{title}
        <span className="sr-sub">{description} {more && <button type="button" className="mp-learn" aria-expanded={open} onClick={() => setOpen(!open)}><T>Learn more</T></button>}</span>
        {open && <span className="sr-sub mp-set-more">{more}</span>}
      </div>
      <span className="sr-end">{children}</span>
    </div>;
  }

  function MemorySettings({settings, onMemorySettings, onMemoryAction, onOpenMemory}) {
    const values = settings || {};
    const [importing, setImporting] = useState(false);
    const [exportError, setExportError] = useState('');
    const toggle = (key, next) => onMemorySettings && onMemorySettings({[key]: next});
    return <div className="mp-settings">
      {SETTING_ROWS.map(([key, title, description, more, fallback]) => {
        const on = values[key] !== undefined ? !!values[key] : fallback;
        return <React.Fragment key={key}>
          <SettingRow title={title} description={description} more={more}>
            <div className={'sw' + (on ? ' on' : '')} role="switch" tabIndex="0" aria-label={title} aria-checked={on}
              onClick={() => toggle(key, !on)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(key, !on); } }}/>
          </SettingRow>
          {key === 'handoff_enabled' && on && <HandoffModelRow value={values.handoff_model || ''} onChange={value => toggle('handoff_model', value)}/>}
        </React.Fragment>;
      })}
      <SettingRow title={window.VellumI18n.t("Your memory")} description="See, correct, or delete what Vellum knows about you.">
        <button type="button" className="btn" onClick={onOpenMemory}><T>Open</T></button>
      </SettingRow>
      <SettingRow title={window.VellumI18n.t("Import memory from other AI providers")} description="Bring what another assistant knows about you into Vellum.">
        <button type="button" className="btn" onClick={() => setImporting(true)}><T>Start import</T></button>
      </SettingRow>
      <SettingRow title={window.VellumI18n.t("Export memory")} description={exportError || 'Download your memory as a .zip of Markdown files.'}>
        <button type="button" className="btn" onClick={() => { setExportError(''); downloadExport().catch(err => setExportError(err.message)); }}><T>Export</T></button>
      </SettingRow>
      {importing && <ImportDialog onMemoryAction={onMemoryAction} onClose={() => setImporting(false)}/>}
    </div>;
  }

  function ImportDialog({onMemoryAction, onClose}) {
    const [prompt, setPrompt] = useState('');
    const [text, setText] = useState('');
    const [copied, setCopied] = useState(false);
    const [plan, setPlan] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(null);
    useEffect(() => {
      api().memoryImportPrompt().then(body => setPrompt(body.prompt || '')).catch(err => setError(err.message || 'The prompt could not be loaded.'));
    }, []);
    const copy = async () => {
      try { await navigator.clipboard.writeText(prompt); setCopied(true); setTimeout(() => setCopied(false), 1600); }
      catch (_) { setError('Copy failed. Select the prompt and copy it manually.'); }
    };
    const review = async () => {
      setBusy(true); setError('');
      try { setPlan(await api().memoryImportPlan(text)); }
      catch (err) { setError(err.message || 'That text could not be read.'); }
      finally { setBusy(false); }
    };
    const apply = async () => {
      setBusy(true); setError('');
      const receipt = onMemoryAction ? await onMemoryAction('memory.import.apply', {items:plan.items}, {confirmedFromUi:true}) : null;
      setBusy(false);
      if (receipt && receipt.status === 'applied') setSaved((receipt.result && receipt.result.saved) ?? plan.count);
      else setError((receipt && receipt.message) || 'The import could not be applied.');
    };
    const skipped = plan ? Object.entries(plan.dropped || {}).filter(([, count]) => count > 0) : [];
    const footer = saved !== null ? <button type="button" className="btn" onClick={onClose}><T>Done</T></button>
      : plan ? <React.Fragment>
        <button type="button" className="btn" disabled={busy} onClick={() => setPlan(null)}><T>Back</T></button>
        <button type="button" className="btn mp-strong" disabled={busy || !plan.count} onClick={apply}>{busy ? 'Adding…' : `Add ${plan.count} to memory`}</button>
      </React.Fragment>
      : <React.Fragment>
        <button type="button" className="btn" onClick={onClose}><T>Cancel</T></button>
        <button type="button" className="btn mp-strong" disabled={busy || !text.trim()} onClick={review}>{busy ? 'Reading…' : 'Add to memory'}</button>
      </React.Fragment>;
    return <Dialog title={window.VellumI18n.t("Import memory to Vellum")} onClose={onClose} footer={footer} wide>
      {saved !== null ? <p role="status"><T>Added</T> {saved} {saved === 1 ? 'memory' : 'memories'}. They’re marked Imported in Topics.</p>
      : plan ? <div className="mp-import-review">
        <p><b>{plan.count}</b> {plan.count === 1 ? 'memory' : 'memories'} <T>will be added.</T></p>
        {plan.items.length > 0 && <ul className="mp-import-items">{plan.items.slice(0, 12).map((item, index) => <li key={index}><span className="mp-origin">{item.category}</span>{item.text}</li>)}{plan.items.length > 12 && <li className="mp-muted"><T>and</T> {plan.items.length - 12} <T>more</T></li>}</ul>}
        {skipped.length > 0 && <div className="mp-import-skipped"><p><T>Skipped</T></p><ul>{skipped.map(([reason, count]) => <li key={reason}>{count} {DROP_REASONS[reason] || reason}</li>)}</ul></div>}
        {plan.truncated && <p className="mp-muted"><T>Only the first 64 KB were read.</T></p>}
      </div>
      : <ol className="mp-import-steps">
        <li><p><T>Copy this prompt into a chat with your other AI provider</T></p>
          <div className="mp-prompt"><pre>{prompt || 'Loading…'}</pre><button type="button" className="btn" disabled={!prompt} onClick={copy}><Icon name="copy"/>{copied ? 'Copied' : 'Copy'}</button></div></li>
        <li><p><T>Paste the results below to add them to Vellum’s memory</T></p>
          <textarea aria-label={window.VellumI18n.t("Paste your memory details")} placeholder={window.VellumI18n.t("Paste your memory details here")} value={text} onChange={event => setText(event.target.value)}/></li>
      </ol>}
      {error && <p className="mp-error">{error}</p>}
    </Dialog>;
  }

  window.VellumUI = window.VellumUI || {};
  Object.assign(window.VellumUI, {MemoryPage, MemorySettings, HandoffGrowth, parseSummaryMarkdown, relativeTime});
})();
