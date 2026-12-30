/* The bot panel (Advanced mode), opened from the bot's name at the top of a Bots chat.
   Sections, layout and wording follow OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and OpenMausBot
   contributors): src/components/BotSettingsDialog.tsx and src/components/bot-settings/*. Colours, type and
   bot faces are Vellum's own. Fields the bots store already keeps (name, job, face, instructions, model,
   reasoning, approval, paused) save through onUpdate; the rest are the bot's settings kept by the backend
   (api/bot-settings.js); connected apps are the bots' own Composio apps (bots-apps.jsx). Replaces window.VellumUI.Bots.Panel with the same props. */
(function () {
  const {useState, useEffect, useRef, useMemo, useCallback} = React;
  const Bots = window.VellumUI && window.VellumUI.Bots;
  if (!Bots) return;
  const BotsApps = window.VellumUI.BotsApps, BotsMcp = window.VellumUI.BotsMcp;

  /* ---------- icons (lucide paths, ISC) ---------- */
  const P = {
    overview:'M4 3h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM15 3h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM15 12h5a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM4 16h5a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1z',
    user:'M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    sparkles:'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0zM20 3v4M22 5h-4M4 17v2M5 18H3',
    book:'M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z',
    brain:'M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18ZM12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18ZM15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4M17.599 6.5a3 3 0 0 0 .399-1.375M6.003 5.125A3 3 0 0 0 6.401 6.5M3.477 10.896a4 4 0 0 1 .585-.396M19.938 10.5a4 4 0 0 1 .585.396M6 18a4 4 0 0 1-1.967-.516M19.967 17.484A4 4 0 0 1 18 18',
    library:'m16 6 4 14M12 6v14M8 8v12M4 4v16',
    calendar:'M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5M16 2v4M8 2v4M3 10h5M17.5 17.5 16 16.3V14M22 16a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
    network:'M17 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM3 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM10 2h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8',
    cpu:'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 9h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2',
    shield:'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1zM9 12l2 2 4-4',
    mic:'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
    history:'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2',
    coins:'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM18.09 10.37A6 6 0 1 1 10.34 18M7 6h1v4M16.71 13.88l.7.71-2.82 2.82',
    search:'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.34-4.34', x:'M18 6 6 18M6 6l12 12', down:'m6 9 6 6 6-6', right:'m9 18 6-6-6-6',
    folder:'m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2',
    image:'M16 5h6M19 2v6M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5M21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21M9 7a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
    circle:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z', file:'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7zM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8',
    trash:'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2M10 11v6M14 11v6', undo:'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5',
    plus:'M5 12h14M12 5v14', crown:'M11.562 3.266a.5.5 0 0 1 .876 0L15.39 8.87a1 1 0 0 0 1.516.294L21.183 5.5a.5.5 0 0 1 .798.519l-2.834 10.246a1 1 0 0 1-.956.734H5.81a1 1 0 0 1-.957-.734L2.02 6.02a.5.5 0 0 1 .798-.519l4.276 3.664a1 1 0 0 0 1.516-.294zM5 21h14',
    slash:'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM9 15l6-6', users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
    logs:'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7zM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8', play:'M6 3l14 9-14 9z', pause:'M6 4h4v16H6zM14 4h4v16h-4z',
  };
  const Ic = ({n, s = 16, className}) => <svg className={'bp-ic ' + (className || '')} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]}/></svg>;
  const cx = (...parts) => parts.filter(Boolean).join(' ');
  const errText = err => String(err?.detail?.message || err?.message || err || 'Something went wrong.');

  const SECTIONS = [
    {id:'overview', label:'Overview', icon:'overview', keywords:['summary', 'status', 'what it does', "won't", 'prompt', 'what the model sees']},
    {id:'identity', label:'Identity', icon:'user', keywords:['name', 'title', 'avatar', 'blurb', 'instructions']},
    {id:'soul', label:'Soul', icon:'sparkles', keywords:['standing instructions', 'instructions', 'persona', 'rules', 'soul.md']},
    {id:'skills', label:'Skills', icon:'book', keywords:['skills', 'learned', 'procedures', 'teach']},
    {id:'memory', label:'Memory', icon:'brain', keywords:['memory', 'notes', 'remember', 'topics']},
    {id:'library', label:'Library', icon:'library', keywords:['library', 'made', 'pages', 'apps', 'files', 'published']},
    {id:'routines', label:'Routines', icon:'calendar', keywords:['schedule', 'routines', 'cron', 'tasks']},
    {id:'access', label:'Access', icon:'network', keywords:['works on', 'computer', 'vm', 'cloud', 'folder', 'workspace', 'browser', 'connected apps', 'webhooks', 'always allow', 'tools', 'mcp', 'working folder', 'mcp servers']},
    {id:'model', label:'Model', icon:'cpu', keywords:['engine', 'model', 'provider', 'cli', 'effort', 'check before done', 'checker', 'second opinion', 'backup']},
    {id:'permissions', label:'Permissions', icon:'shield', keywords:['auto mode', 'approve', 'auto approve', 'review', 'approval', 'chief of staff', 'sending']},
    {id:'voice', label:'Voice & alerts', icon:'mic', keywords:['voice', 'alerts', 'notifications', 'speak']},
    {id:'history', label:'History', icon:'history', keywords:['history', 'changes', 'undo', 'rollback', 'log']},
    {id:'usage', label:'Usage', icon:'coins', keywords:['tokens', 'cost', 'billing']},
  ];
  // Built-in bots have no editable profile yet: they show what can be read.
  const BUILT_IN = ['overview', 'memory', 'library', 'history', 'usage'];
  const sectionId = name => { const key = String(name || '').toLowerCase(); const hit = SECTIONS.find(s => s.id === key || s.label.toLowerCase() === key); return hit ? hit.id : null; };
  const matches = (entry, q) => !q || [entry.label, ...entry.keywords].some(part => part.toLowerCase().includes(q));

  /* ---------- the bot's settings, kept by the backend (api/bot-settings.js) ---------- */
  const readLocal = id => window.VellumBotSettings.read(id);
  function useLocal(botId, worksOn) {
    const [state, setState] = useState(() => readLocal(botId));
    useEffect(() => { setState(readLocal(botId)); window.VellumBotSettings.load(botId, worksOn).then(setState); }, [botId, worksOn]);
    // The computer panel writes Works on and Browser into the same record (bot-computer.jsx).
    useEffect(() => { const sync = e => { if (!e.detail || e.detail.id === botId) setState(readLocal(botId)); }; window.addEventListener('vellum-bot-panel-local', sync); return () => window.removeEventListener('vellum-bot-panel-local', sync); }, [botId]);
    const patch = useCallback(next => setState(cur => window.VellumBotSettings.patch(botId, typeof next === 'function' ? next(cur) : next)), [botId]);
    return [state, patch];
  }
  const ago = at => {
    const s = Math.max(0, Math.round((Date.now() - at) / 1000));
    if (s < 60) return 'just now'; const m = Math.round(s / 60); if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); if (h < 24) return h + ' h ago'; const d = Math.round(h / 24); return d === 1 ? 'yesterday' : d + ' days ago';
  };
  const whenLabel = at => new Date(at).toLocaleString(undefined, {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'});
  const bytesOf = text => new TextEncoder().encode(text || '').length;
  const fmtBytes = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB';

  /* ---------- primitives (OpenMausBot's SettingsPrimitives, Select, Segmented, field) ---------- */
  const Switch = ({checked, onClick, label, disabled, title}) => <button type="button" role="switch" aria-checked={!!checked} aria-label={label} title={title} disabled={disabled} onClick={onClick} className={cx('bp-switch', checked && 'on')}><span/></button>;
  // Props are copied by hand: object rest makes Babel emit a top-level helper that clashes with the page's own.
  const omit = (props, keys) => { const out = {}; Object.keys(props).forEach(k => { if (!keys.includes(k)) out[k] = props[k]; }); return out; };
  const Select = props => <span className={cx('bp-select', 'bp-select-' + (props.size || 'md'), props.className)}><select {...omit(props, ['size', 'className', 'children'])}>{props.children}</select><Ic n="down" s={14}/></span>;
  const Segmented = ({label, value, options, onChange}) => <div role="group" aria-label={label} className="bp-seg">{options.map(o => <button key={o.value} type="button" aria-pressed={value === o.value} disabled={o.disabled} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>{o.label}</button>)}</div>;
  const Card = props => <div {...omit(props, ['className', 'children'])} className={cx('bp-card', props.className)}>{props.children}</div>;
  const CardHead = ({title, hint, children}) => <div className="bp-card-head"><div className="bp-min"><div className="bp-title">{title}</div>{hint && <div className="bp-hint">{hint}</div>}</div>{children}</div>;
  const Caps = ({children}) => <div className="bp-caps">{children}</div>;
  const Btn = props => <button type="button" {...omit(props, ['kind', 'className', 'children'])} className={cx('bp-btn', props.kind && 'bp-btn-' + props.kind, props.className)}>{props.children}</button>;
  const Empty = ({children}) => <div className="bp-empty">{children}</div>;

  /* ---------- Overview ---------- */
  function Overview({bot, user, local, threads, onOpen}) {
    const [promptOpen, setPromptOpen] = useState(false);
    const soul = bot.instructions || '';
    const setup = [
      {id:'identity', label:'Give it a name and a role', done:!!(bot.job || '').trim(), section:'identity'},
      {id:'soul', label:'Write its standing instructions', done:!!soul.trim(), section:'soul'},
      {id:'folder', label:'Choose a working folder', done:!!local.folder, section:'access'},
      {id:'apps', label:'Connect the apps it needs', done:!!local.apps, section:'access'},
      {id:'schedule', label:'Add a schedule or a trigger', done:(local.routines || []).length > 0, section:'routines'},
    ].filter(step => !step.done);
    const approval = bot.approval || 'ask';
    const reaches = [local.folder ? 'Works in ' + local.folder + '.' : 'Works in its own private folder.', ...(local.browser !== false ? ['Has the built-in browser.'] : []), local.apps ? 'Can use your connected apps.' : 'Has no connected apps.'];
    const wont = [...((local.routines || []).length ? [] : ["Won't act on a schedule."]), ...(approval === 'ask' ? ['Command approvals use Ask mode; saved permissions and provider rules still apply.'] : []), ...((local.outbound || 'ask') === 'ask' ? ['Won’t send emails, messages or posts without asking you first.'] : [])];
    const sections = [
      {id:'identity', label:'Identity', text:'You are ' + bot.name + (bot.job ? ', ' + bot.job : '') + '.'},
      ...(soul.trim() ? [{id:'soul', label:'Standing instructions (SOUL.md)', text:soul}] : []),
      ...(local.memory && local.memory.trim() ? [{id:'memory', label:'MEMORY.md', text:local.memory}] : []),
      ...(local.replyStyle === 'conversational' ? [{id:'style', label:'Reply style', text:'Short, plain replies sent as a few small messages.'}] : []),
    ].map(s => ({...s, bytes:bytesOf(s.text)}));
    const total = sections.reduce((n, s) => n + s.bytes, 0);
    const recent = (local.history || []).slice(0, 4);
    return <div className="bp-stack">
      {user && setup.length > 0 && <div className="bp-card bp-setup">
        <div className="bp-title"><T>Setup ideas</T></div>
        <p className="bp-hint"><T>Optional ways to customize this bot. You can start chatting now.</T></p>
        <ul>{setup.map(step => <li key={step.id}><button type="button" onClick={() => onOpen(step.section)}><Ic n="circle" s={14} className="dim"/><span>{step.label}</span><Ic n="right" s={14} className="dim"/></button></li>)}</ul>
      </div>}
      <Card>
        <div className="bp-title">{bot.name}</div>
        {bot.job && <div className="bp-hint">{bot.job}</div>}
        {soul.trim() && <div className="bp-inset bp-lead"><p>{soul.trim().split(/\n+/)[0].slice(0, 240)}</p><button type="button" className="bp-link" onClick={() => onOpen('soul')}><T>Read all</T></button></div>}
      </Card>
      <Card><div className="bp-title"><T>Does</T></div>{(local.routines || []).length ? <ul className="bp-lines">{local.routines.map(r => <li key={r.id}>{r.what} · {r.when}</li>)}</ul> : <p className="bp-hint mt2"><T>Nothing scheduled or learned yet.</T></p>}</Card>
      <Card><div className="bp-title"><T>Can reach</T></div><ul className="bp-lines">{reaches.map(line => <li key={line}>{line}</li>)}</ul></Card>
      <Card><div className="bp-title"><T>Won’t</T></div>{wont.length ? <ul className="bp-lines">{wont.map(line => <li key={line}>{line}</li>)}</ul> : <p className="bp-hint mt2"><T>Nothing held back beyond your Full access setting.</T></p>}</Card>
      <Card>
        <button type="button" className="bp-disclose" aria-expanded={promptOpen} onClick={() => setPromptOpen(!promptOpen)}>
          <span className="bp-title">{'Prompt preview · ' + total.toLocaleString() + ' bytes ≈ ' + Math.ceil(total / 4).toLocaleString() + ' tokens'}</span><Ic n="down" className={cx('dim', 'bp-chev', promptOpen && 'up')}/></button>
        {promptOpen && <div className="bp-stack-sm mt3">{sections.map(s => <details key={s.id} className="bp-details"><summary><span>{s.label}</span><span className="dim">{s.bytes.toLocaleString()} <T>bytes</T></span></summary><pre>{s.text}</pre></details>)}
          <div className="bp-tiny"><T>The parts of the system prompt this bot's profile adds. Vellum's own instructions and tools come on top.</T></div></div>}
      </Card>
      <Card>
        <div className="bp-row-base"><div className="bp-title"><T>Recent changes</T></div><button type="button" className="bp-quiet-link" onClick={() => onOpen('history')}><T>View all</T> <Ic n="right" s={14}/></button></div>
        {recent.length === 0 ? <p className="bp-hint mt2"><T>Nothing changed recently.</T></p> : <ul className="bp-recent">{recent.map(r => <li key={r.id}><span className="bp-trunc">{r.summary}</span><span className="dim">· {ago(r.at)}</span></li>)}</ul>}
      </Card>
      {(threads || []).length > 0 && <div className="bp-tiny">{threads.length === 1 ? '1 thread' : threads.length + ' threads'}</div>}
    </div>;
  }

  /* ---------- Identity ---------- */
  const COLORS = ['#4fae6a', '#5b8fd6', '#e5534b', '#f0a24a', '#a084dc', '#1fb5a8', '#e2647c'];
  const EXPRESSIONS = [['idle', 'Idle'], ['thinking', 'Thinking'], ['working', 'Working'], ['waiting', 'Waiting'], ['done', 'Happy'], ['blocked', 'Stuck']];
  function useLook(botId) {
    const F = window.VellumUI.BotFaces;
    const [look, setLookState] = useState(() => F.lookFor(botId));
    useEffect(() => {
      setLookState(F.lookFor(botId));
      const on = () => setLookState(F.lookFor(botId));
      window.addEventListener(F.LOOKS_KEY, on); return () => window.removeEventListener(F.LOOKS_KEY, on);
    }, [botId]);
    return [look, patch => F.setLook(botId, patch)];
  }
  function AvatarCard({bot, save, record}) {
    const F = window.VellumUI.BotFaces, Face = window.VellumUI.BotFace;
    const [look, setLook] = useLook(bot.id);
    const fileRef = useRef(null), [error, setError] = useState('');
    const crop = look.crop || 'mascot';
    const face = bot.face || {shape:0, color:COLORS[0]};
    const upload = file => {
      if (!file) return; setError('');
      if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) { setError('Choose a PNG, JPEG, GIF, or WebP picture.'); return; }
      if (file.size > 10 * 1024 * 1024) { setError('That picture is over 10 MB.'); return; }
      const reader = new FileReader();
      reader.onload = () => { setLook({image:String(reader.result), crop:crop === 'mascot' ? 'circle' : crop}); record('Changed the avatar picture'); };
      reader.readAsDataURL(file);
    };
    const pickFace = patch => save({face:{shape:face.shape || 0, color:face.color || COLORS[0], ...patch}}, 'Changed the avatar');
    return <div className="bp-avatar">
      <div className="bp-avatar-h"><span className="bp-chip"><T>Avatar</T></span><button type="button" className="bp-quiet" onClick={() => { setLook({eyes:null, finish:null, expression:null, crop:null, image:null}); record('Reset the mascot'); }}><T>Reset mascot</T></button></div>
      <div className="bp-avatar-b">
        <div className="bp-preview"><Face bot={bot.id} face={face} size={112} look={look} label={bot.name}/></div>
        <div className="bp-flex gap2 mt2">
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="bp-sr" onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }}/>
          <Btn className="bp-grow" onClick={() => fileRef.current?.click()}><Ic n="image" s={14}/><T>Upload image</T></Btn>
          {look.image && <button type="button" className="bp-icon-btn danger" aria-label={window.VellumI18n.t("Remove custom avatar image")} title={window.VellumI18n.t("Remove custom image")} onClick={() => { setLook({image:null, crop:'mascot'}); record('Removed the avatar picture'); }}><Ic n="trash" s={14}/></button>}
        </div>
        <div className="bp-tiny mt15"><T>PNG, JPEG, GIF, or WebP · up to 10 MB</T></div>
        <Caps><T>Shape</T></Caps>
        <div className="bp-grid4">{[['mascot', 'Mascot'], ['circle', 'Circle'], ['rounded', 'Rounded'], ['square', 'Square']].map(([v, l]) =>
          <button key={v} type="button" aria-pressed={crop === v} disabled={v !== 'mascot' && !look.image} className={crop === v ? 'on' : ''} onClick={() => setLook({crop:v})}>{l}</button>)}</div>
        {crop === 'mascot' && <>
          <div className="bp-sub-h mt3"><span><T>Facial features</T></span>{!look.eyes && <span className="ter"><T>Body default</T></span>}</div>
          <Segmented label={window.VellumI18n.t("Facial features")} value={look.eyes || null} onChange={v => setLook({eyes:v})} options={[{value:'white', label:'White'}, {value:'black', label:'Black'}]}/>
          <div className="bp-sub-h mt3"><span><T>Finish</T></span></div>
          <Segmented label={window.VellumI18n.t("Finish")} value={look.finish || 'off'} onChange={v => setLook({finish:v === 'off' ? null : v})} options={[['off', 'Flat'], ['matte', 'Matte'], ['metallic', 'Metallic'], ['fluffy', 'Fluffy']].map(([value, label]) => ({value, label}))}/>
          <Caps><T>Expression</T></Caps>
          <div className="bp-grid5">{EXPRESSIONS.map(([v, l]) => <button key={v} type="button" title={l} aria-label={'Use ' + l + ' expression'} aria-pressed={(look.expression || 'idle') === v} className={cx('bp-expr', (look.expression || 'idle') === v && 'on')} onClick={() => setLook({expression:v === 'idle' ? null : v})}><Face bot={bot.id} face={face} size={42} state={v} look={{...look, expression:v}}/></button>)}</div>
        </>}
        <Caps><T>Color</T></Caps>
        <div className="bp-colors">{COLORS.map(c => <button key={c} type="button" aria-pressed={face.color === c} aria-label={'Use ' + c + ' mascot color'} className={face.color === c ? 'on' : ''} style={{background:c}} onClick={() => pickFace({color:c})}/>)}
          <label className={cx('bp-custom-color', !COLORS.includes(face.color) && 'on')} title={window.VellumI18n.t("Any colour")} style={{'--c':face.color}}><input type="color" value={/^#[0-9a-f]{6}$/i.test(face.color || '') ? face.color : '#888888'} onChange={e => pickFace({color:e.target.value})}/></label></div>
        {crop === 'mascot' && <>
          <Caps><T>Body</T></Caps>
          <div className="bp-grid5 bodies">{F.userShapes.map((_, i) => <button key={i} type="button" aria-pressed={(face.shape || 0) === i} aria-label={'Use body ' + (i + 1)} className={(face.shape || 0) === i ? 'on' : ''} onClick={() => pickFace({shape:i})}><Face bot={bot.id} face={{...face, shape:i}} size={34} look={look}/></button>)}</div>
        </>}
        {error && <div role="alert" className="bp-error mt3">{error}</div>}
      </div>
    </div>;
  }
  function Identity({bot, save, record, user}) {
    const [name, setName] = useState(bot.name), [job, setJob] = useState(bot.job || ''), [full, setFull] = useState(false);
    useEffect(() => { setName(bot.name); setJob(bot.job || ''); }, [bot.id, bot.name, bot.job]);
    const blurbLen = job.length;
    return <div className="bp-stack">
      {user && <AvatarCard bot={bot} save={save} record={record}/>}
      <div>
        <label htmlFor={'bp-name-' + bot.id} className="bp-label"><T>Name</T></label>
        <input id={'bp-name-' + bot.id} className="bp-input" maxLength={40} value={name} onChange={e => setName(e.target.value)}
          onBlur={() => { const v = name.trim(); if (v && v !== bot.name) save({name:v}, 'Renamed to ' + v); else setName(bot.name); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}/>
      </div>
      <div>
        <div className="bp-row-base"><label htmlFor={'bp-job-' + bot.id} className="bp-label"><T>Blurb</T></label><button type="button" className="bp-accent-btn" onClick={() => setFull(true)}><Ic n="book" s={12}/><T>View full</T></button></div>
        <textarea id={'bp-job-' + bot.id} className="bp-input bp-area-sm" maxLength={4000} placeholder={window.VellumI18n.t("One line on what this bot is for")} value={job} onChange={e => setJob(e.target.value)}
          onBlur={() => { if (job.trim() !== (bot.job || '')) save({job:job.trim()}, 'Changed the blurb'); }}/>
        <div className="bp-foot-note"><span><T>Shown in rosters, on the phone, and to other bots. Standing instructions belong in Soul, which has room for a full document.</T></span>{blurbLen > 3000 && <span className="tab">{blurbLen.toLocaleString()} / 4,000</span>}</div>
      </div>
      {full && <BigText title={bot.name + ' · Blurb'} text={job} readOnly onClose={() => setFull(false)}/>}
    </div>;
  }
  function BigText({title, text, readOnly, onChange, count, onClose}) {
    const ref = useRef(null);
    useEffect(() => { ref.current?.focus(); const key = e => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true); }, []);
    return ReactDOM.createPortal(<div className="bm-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bp-large" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        <textarea ref={ref} className="bp-input bp-mono" value={text} readOnly={readOnly} onChange={e => onChange && onChange(e.target.value)}/>
        <footer><span className="dim">{count}</span><Btn onClick={onClose}><T>Done</T></Btn></footer>
      </div></div>, document.body);
  }

  /* ---------- Soul ---------- */
  const SOUL_LIMIT = 24000;
  function Soul({bot, save, local, patchLocal, record}) {
    const [draft, setDraft] = useState(bot.instructions || ''), [large, setLarge] = useState(false);
    const timer = useRef(null), last = useRef(bot.instructions || '');
    useEffect(() => { setDraft(bot.instructions || ''); last.current = bot.instructions || ''; }, [bot.id]);
    const bytes = bytesOf(draft), over = bytes > SOUL_LIMIT;
    const change = value => {
      setDraft(value); clearTimeout(timer.current);
      if (bytesOf(value) > SOUL_LIMIT) return;
      timer.current = setTimeout(() => { if (value !== last.current) { last.current = value; save({instructions:value}, 'Changed the standing instructions'); } }, 700);
    };
    useEffect(() => () => clearTimeout(timer.current), []);
    const count = <span className={cx('tab', over && 'bp-over')}>{bytes.toLocaleString() + ' / ' + SOUL_LIMIT.toLocaleString() + ' bytes' + (over ? ' — not saved' : '')}</span>;
    const style = local.replyStyle || 'default';
    return <div className="bp-stack">
      <p className="bp-hint"><T>Who this bot is and the rules it never breaks. Always in its context.</T></p>
      <div>
        <div className="bp-row-base"><label htmlFor={'bp-soul-' + bot.id} className="bp-label"><T>Standing instructions (SOUL.md)</T></label><button type="button" className="bp-accent-btn" onClick={() => setLarge(true)}><T>Open large</T></button></div>
        <textarea id={'bp-soul-' + bot.id} dir="auto" className={cx('bp-input', 'bp-mono', 'bp-area-lg', over && 'bp-invalid')} aria-invalid={over || undefined}
          placeholder={window.VellumI18n.t("Who this bot is and the rules it never breaks. Keep it short; put step-by-step procedure into a skill.")} value={draft} onChange={e => change(e.target.value)}/>
        <div className="bp-foot-note"><span><T>In this bot’s context on every turn.</T></span>{count}</div>
      </div>
      <Card>
        <div className="bp-title"><T>Reply style</T></div><div className="bp-hint"><T>How this bot writes back to you.</T></div>
        <div role="radiogroup" aria-label={window.VellumI18n.t("Reply style")} className="bp-radios">{[['default', 'Default', 'Full answers, formatted however the bot sees fit'], ['conversational', 'Conversational', 'Short, plain replies sent as a few small messages, often with a quick follow-up question. Simple messages are answered by the same AI\'s fastest model']].map(([v, l, h]) =>
          <label key={v}><input type="radio" name={'bp-style-' + bot.id} checked={style === v} onChange={() => { patchLocal({replyStyle:v}); record('Reply style set to ' + l); }}/><span>{l}<small>{h}</small></span></label>)}</div>
      </Card>
      {large && <BigText title={window.VellumI18n.t("Standing instructions (SOUL.md)")} text={draft} onChange={change} count={count} onClose={() => setLarge(false)}/>}
    </div>;
  }

  /* ---------- Skills ---------- */
  function Skills({local, patchLocal, record}) {
    const skills = local.skills || [];
    const [source, setSource] = useState(''), [note, setNote] = useState(''), [viewing, setViewing] = useState(null);
    const [name, setName] = useState(''), [desc, setDesc] = useState(''), [instr, setInstr] = useState(''), [touched, setTouched] = useState(false);
    const problem = !name ? 'Give the command a name.' : !/^[a-z0-9][a-z0-9-]*$/.test(name) ? 'Use lowercase letters, numbers and dashes.' : skills.some(s => s.name === name) ? 'A skill with that name already exists.' : !desc.trim() ? 'Say in one line what it does.' : !instr.trim() ? 'Write what the bot should do.' : '';
    const setSkills = (next, summary) => { patchLocal({skills:next}); record(summary); };
    const importSkill = e => {
      e.preventDefault(); const raw = source.trim(); if (!raw) return;
      const nm = raw.replace(/\/SKILL\.md$/i, '').split(/[/#?]/).filter(Boolean).pop().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      setSkills([...skills, {name:nm, description:'Imported from ' + raw, source:raw, origin:'imported', enabled:false}], 'Imported the ' + nm + ' skill');
      setSource(''); setNote('Imported ' + nm + '. Review each one and turn it on below.');
    };
    return <div className="bp-stack">
      <Card>
        <div className="bp-flex gap2"><Ic n="book" className="dim"/><div className="bp-title"><T>Learned skills</T></div></div>
        <div className="bp-tiny lh mt1"><T>Save a bot's verification run as a skill from the Verify card, or import one below. Each new or changed skill shows in the chat with Undo.</T></div>
        <form className="bp-flex gap2 mt3" onSubmit={importSkill}>
          <input className="bp-input" placeholder={window.VellumI18n.t("owner/repo, https://github.com/…/SKILL.md, or https://skills.sh/…")} aria-label={window.VellumI18n.t("Import a skill")} value={source} onChange={e => setSource(e.target.value)}/>
          <Btn type="submit" disabled={!source.trim()} className="bp-none"><T>Import</T></Btn>
        </form>
        {note && <div role="status" className="bp-tiny mt1">{note}</div>}
        {skills.length === 0 ? <div className="bp-inset-note mt3"><T>No installed skills yet.</T></div> :
          <div className="bp-rows mt3">{skills.map(skill => <div key={skill.name} className="bp-skill">
            <div className="bp-flex gap2">
              <button type="button" className="bp-skill-main" onClick={() => setViewing(viewing === skill.name ? null : skill.name)}>
                <div className="bp-mono-sm">{skill.name}<span className="bp-tag">{skill.origin === 'imported' ? 'this computer' : 'private'}</span></div>
                <div className="bp-tiny clamp">{skill.description}</div>
                <div className="bp-micro">{skill.enabled ? 'Used when relevant' : 'Off for this bot'}</div>
              </button>
              <Switch checked={skill.enabled} label={(skill.enabled ? 'Turn off ' : 'Turn on ') + skill.name} onClick={() => setSkills(skills.map(s => s.name === skill.name ? {...s, enabled:!s.enabled} : s), (skill.enabled ? 'Turned off ' : 'Turned on ') + skill.name)}/>
              <button type="button" className="bp-icon-btn danger" aria-label={'Remove ' + skill.name} title={window.VellumI18n.t("Remove skill")} onClick={() => { if (window.confirm('Remove “' + skill.name + '” from this bot?')) setSkills(skills.filter(s => s.name !== skill.name), 'Removed the ' + skill.name + ' skill'); }}><Ic n="trash" s={15}/></button>
            </div>
            <div className="bp-micro bp-trunc"><T>Source:</T> {skill.source || 'written here'}</div>
            {viewing === skill.name && <pre className="bp-pre mt2">{skill.instructions || skill.description}</pre>}
          </div>)}</div>}
      </Card>
      <Card>
        <div className="bp-flex gap2"><Ic n="slash" className="dim"/><div className="bp-title"><T>Write a command</T></div></div>
        <div className="bp-tiny lh mt1"><T>Give the bot a short command for something you ask often. Type /name in a chat to run it. Anything after the name fills in</T> {window.VellumI18n.t("{input}")}.</div>
        <form className="bp-stack-sm mt3" onSubmit={e => { e.preventDefault(); setTouched(true); if (problem) return;
          setSkills([...skills, {name, description:desc.trim(), instructions:instr.trim(), source:'written here', origin:'private', enabled:true}], 'Wrote the /' + name + ' command');
          setName(''); setDesc(''); setInstr(''); setTouched(false); }}>
          <div className="bp-flex gap2">
            <div className="bp-slash"><span>/</span><input className="bp-input bp-mono" placeholder={window.VellumI18n.t("name")} aria-label={window.VellumI18n.t("Command name")} maxLength={64} value={name} onChange={e => setName(e.target.value.toLowerCase().replace(/\s+/g, '-'))}/></div>
            <input className="bp-input" placeholder={window.VellumI18n.t("What it does, in one line")} aria-label={window.VellumI18n.t("What it does")} maxLength={1024} value={desc} onChange={e => setDesc(e.target.value)}/>
          </div>
          <textarea className="bp-input bp-area-md" placeholder={window.VellumI18n.t("What the bot should do. Use {input} for the text typed after the command.")} aria-label={window.VellumI18n.t("Instructions")} value={instr} onChange={e => setInstr(e.target.value)}/>
          <div className="bp-row-c"><div className="bp-tiny">{touched && problem ? problem : ''}</div><Btn type="submit" disabled={touched && !!problem}><T>Save command</T></Btn></div>
        </form>
      </Card>
    </div>;
  }

  /* ---------- Memory ---------- */
  const MAX_LINES = 200, MAX_BYTES = 24000;
  function Memory({bot, local, patchLocal, record}) {
    // The bot's notes are files in its folder, kept by the backend (agent/bots/memory.py), with a journal of every change.
    const api = window.VellumApi.botSettings.memory;
    const enabled = local.memoryEnabled !== false, upkeep = local.memoryUpkeep !== false;
    const [mem, setMem] = useState(null);
    const [open, setOpen] = useState('MEMORY.md'), [text, setText] = useState(''), [dirty, setDirty] = useState(false);
    const [notice, setNotice] = useState(''), [error, setError] = useState(''), [topic, setTopic] = useState('');
    const fail = err => setError(String(err?.detail?.message || err?.message || 'That didn’t work.'));
    // A first visit moves this device's old notes into the bot's files.
    const migrate = view => {
      const old = readLocal(bot.id);
      if (!old.memory && !old.topics) return Promise.resolve(view);
      const writes = [];
      if (old.memory && !view.index) writes.push(api.write(bot.id, 'MEMORY.md', old.memory));
      Object.entries(old.topics || {}).forEach(([name, t]) => { if (!view.topics.some(x => x.name === name) && t?.text) writes.push(api.write(bot.id, name, t.text)); });
      return Promise.all(writes).then(() => { patchLocal({memory:undefined, topics:undefined, memoryJournal:undefined}); return writes.length ? api.view(bot.id) : view; });
    };
    const show = view => { setMem(view); return view; };
    useEffect(() => { setMem(null); setOpen('MEMORY.md'); setDirty(false); setError(''); setNotice('');
      api.view(bot.id).then(migrate).then(view => { show(view); setText(view.index || ''); }).catch(fail); }, [bot.id]);
    const saved = mem?.index || '', topicList = mem?.topics || [], journal = mem?.journal || [];
    const index = open === 'MEMORY.md' ? (dirty ? text : saved) : saved;
    const lines = index ? index.split('\n').length : 0, size = bytesOf(index);
    const share = Math.max(lines / MAX_LINES, size / MAX_BYTES), level = share > 1 ? 'over' : share > .85 ? 'near' : 'ok';
    const doc = name => name === 'MEMORY.md' ? saved : (topicList.find(t => t.name === name)?.text || '');
    const openDoc = name => { setOpen(name); setText(doc(name)); setDirty(false); setError(''); };
    const saveDoc = () => api.write(bot.id, open, text).then(view => { show(view); setDirty(false); record('Edited ' + open); }).catch(fail);
    const createTopic = () => {
      const nm = topic.trim().toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9 .-]+/g, '').trim().replace(/\s+/g, '-');
      if (!nm) { setError('Give the topic a name using letters, numbers, spaces, dots or dashes.'); return; }
      const file = nm + '.md'; setTopic('');
      setOpen(file); setText(doc(file) || '---\ntitle: ' + nm + '\ndescription: \naliases: []\n---\n\n'); setDirty(true);
    };
    const remove = file => { if (!window.confirm('Delete ' + file + '? You can undo this below.')) return; api.remove(bot.id, file).then(view => { show(view); if (open === file) { setOpen('MEMORY.md'); setText(view.index || ''); setDirty(false); } }).catch(fail); };
    const undo = row => api.revert(bot.id, row.id).then(view => {
      show(view); const file = row.path === 'MEMORY.md' ? 'MEMORY.md' : row.path.replace(/^memory\//, '');
      if (open === file && !dirty) setText(file === 'MEMORY.md' ? view.index : (view.topics.find(t => t.name === file)?.text || ''));
      setNotice('Put ' + row.path + ' back the way it was.');
    }).catch(fail);
    const openFolder = where => api.open(bot.id, where).then(() => setNotice(where === 'obsidian' ? 'Opened in Obsidian.' : 'Opened the folder.')).catch(fail);
    const later = what => { setError(''); setNotice(what + ' isn’t built yet.'); };
    const topicFiles = topicList.map(t => t.name);
    const topics = Object.fromEntries(topicList.map(t => [t.name, t]));
    return <div className="bp-stack">
      <Card>
        <div className="bp-title"><T>Memory</T></div>
        <label className="bp-check mt3"><input type="checkbox" checked={enabled} onChange={e => { patchLocal({memoryEnabled:e.target.checked}); record(e.target.checked ? 'Turned memory on' : 'Turned memory off'); }}/><T>Let this bot use memory</T></label>
        <p className="bp-hint mt1"><T>Off stops memory prompts, recall, native memory tools, upkeep, and automatic turn logs. Existing files remain available for review.</T></p>
        <p className="bp-hint mt1 lh"><T>Notes this bot keeps between tasks. They are plain markdown files in a folder on this computer. Open them in any editor, or in Obsidian.</T></p>
        <div className="bp-flex wrap gap2 mt3">
          <span className="bp-path" title={mem?.folder || ''}>{mem?.folder || '…'}</span>
          <Btn onClick={() => openFolder('obsidian')}><T>Open in Obsidian</T></Btn>
          <Btn onClick={() => openFolder('folder')}><Ic n="folder" s={14}/><T>Show in file manager</T></Btn>
        </div>
      </Card>
      <div className={cx('bp-card', level === 'over' && 'bp-card-danger')}>
        <div className="bp-row-c"><span className="bp-strong"><T>How much of MEMORY.md loads</T></span><span className={cx('bp-tiny', level === 'over' && 'bp-danger')}>{lines + ' / ' + MAX_LINES + ' lines · ' + fmtBytes(size) + ' / ' + fmtBytes(MAX_BYTES)}</span></div>
        {[['Lines', lines / MAX_LINES], ['Size', size / MAX_BYTES]].map(([label, s]) => <div key={label} className="bp-gauge"><span>{label}</span><div role="meter" aria-label={label + ' used'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(s * 100))}><i className={level} style={{width:Math.max(level === 'ok' && s > 0 ? 2 : 0, Math.min(100, Math.round(s * 100))) + '%'}}/></div></div>)}
        <p className={cx('bp-hint', 'mt2', 'lh', level === 'over' && 'bp-danger')}>{level === 'over' ? 'MEMORY.md is over the limit; lines past ' + MAX_LINES + ' don’t load. Move detail into topic files.' : lines + ' of ' + MAX_LINES + ' lines · ' + fmtBytes(size) + ' of ' + fmtBytes(MAX_BYTES) + '. Only the first ' + MAX_LINES + ' lines load each turn.'}</p>
      </div>
      {enabled && <Card>
        <div className="bp-card-head top"><div className="bp-min"><div className="bp-title"><T>Memory upkeep</T></div><p className="bp-hint mt1 lh"><T>Keeps these notes in shape without the bot having to remember: notices facts you mention in chats and files them (core facts here, detail in topic files it creates) and tidies up every night: expired notes are archived, duplicates merged, contradicted notes crossed out. Facts about you are added to About me (Settings → You and your bots), where every bot reads them and you can remove any. Every change shows below and can be undone.</T></p></div>
          <Switch checked={upkeep} label={window.VellumI18n.t("Memory upkeep")} onClick={() => { patchLocal({memoryUpkeep:!upkeep}); record(upkeep ? 'Turned memory upkeep off' : 'Turned memory upkeep on'); }}/></div>
        {upkeep && <div className="bp-split"><div className="bp-row-c"><div className="bp-min"><div className="bp-strong-sm"><T>Memory upkeep model</T></div><div className="bp-tiny"><T>The quick background model that notices and tidies.</T></div></div>
          <Select size="sm" aria-label={window.VellumI18n.t("Memory upkeep model")} value={local.upkeepModel || ''} onChange={e => patchLocal({upkeepModel:e.target.value})}><option value=""><T>Automatic</T></option>{(window.__vellumBotModels || []).map(m => <option key={m.id} value={m.id}>{m.label || m.name || m.id}</option>)}</Select></div></div>}
        {upkeep && <div className="bp-split"><div className="bp-card-head top"><div className="bp-min"><div className="bp-strong-sm"><T>Learn from group chats</T></div><p className="bp-hint mt05 lh"><T>For every bot: also notice facts from the group chats a bot is in. Your own words count as yours; other bots' only when they're checked results or decisions you agreed to. A group chat fewer people can see than the bot never feeds its memory. Off by default.</T></p></div>
          <Switch checked={!!local.learnRooms} label={window.VellumI18n.t("Learn from group chats")} onClick={() => patchLocal({learnRooms:!local.learnRooms})}/></div></div>}
        {upkeep && <div className="bp-split"><div className="bp-card-head top"><div className="bp-min"><div className="bp-strong-sm"><T>Learn facts into About me</T></div><p className="bp-hint mt05 lh"><T>Add lasting facts this bot notices about you to About me, where every bot reads them. Off, this bot still keeps its own notes and tidies them.</T></p></div>
          <Switch checked={local.aboutMe !== false} label={window.VellumI18n.t("Learn facts into About me")} onClick={() => patchLocal({aboutMe:local.aboutMe === false})}/></div></div>}
        {upkeep && <div className="bp-flex wrap gap3 mt3"><Btn onClick={() => later('Tidying up')}><T>Tidy up now</T></Btn></div>}
      </Card>}
      <Card>
        <div className="bp-row-c"><span className="bp-mono-sm bp-trunc">{open === 'MEMORY.md' ? 'MEMORY.md' : 'memory/' + open}</span>{open !== 'MEMORY.md' && <button type="button" className="bp-quiet" onClick={() => openDoc('MEMORY.md')}><T>Back to MEMORY.md</T></button>}</div>
        <textarea className="bp-input bp-mono bp-area-mem mt2" value={text} aria-label={open === 'MEMORY.md' ? 'Bot memory' : 'Memory file ' + open}
          placeholder={open === 'MEMORY.md' ? 'Nothing remembered yet. The bot writes durable notes here, or add your own.' : 'Write the note here.'} onChange={e => { setText(e.target.value); setDirty(true); }}/>
        <div className="bp-flex gap3 mt2"><Btn disabled={!dirty} onClick={saveDoc}><T>Save</T></Btn>{dirty && <button type="button" className="bp-quiet" onClick={() => openDoc(open)}><T>Discard changes</T></button>}</div>
      </Card>
      <Card>
        <Caps><T>Topic files</T></Caps><div className="bp-tiny mt05"><T>Longer notes the bot reads on demand. Click one to edit it.</T></div>
        {topicFiles.length === 0 ? <div className="bp-hint mt2"><T>None yet.</T></div> : <div className="bp-rows mt2">{topicFiles.map(file => <div key={file} className={cx('bp-file', open === file && 'on')}>
          <button type="button" onClick={() => openDoc(file)}><Ic n="file" s={14} className="dim"/><span className="bp-mono-sm bp-trunc">{file}</span><span className="bp-tiny nowrap">{fmtBytes(bytesOf(topics[file].text))} · {topics[file].at ? ago(topics[file].at) : ''}</span></button>
          <button type="button" className="bp-icon-btn sm danger" aria-label={'Delete ' + file} title={window.VellumI18n.t("Delete")} onClick={() => remove(file)}><Ic n="trash" s={14}/></button></div>)}</div>}
        <div className="bp-flex gap2 mt3"><input className="bp-input bp-input-sm" value={topic} placeholder={window.VellumI18n.t("New topic name, e.g. clients")} aria-label={window.VellumI18n.t("New topic name")} onChange={e => setTopic(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') createTopic(); }}/><Btn disabled={!topic.trim()} className="bp-none" onClick={createTopic}><T>New topic</T></Btn></div>
      </Card>
      <Card>
        <div className="bp-title"><T>Changes</T></div>
        <p className="bp-hint mt1 lh"><T>Every change to these files, whoever made it. Undo puts a file back the way it was before that change.</T></p>
        <div className="mt3">{journal.length === 0 ? <div className="bp-hint"><T>No changes recorded yet.</T></div> : <div className="bp-stack-sm">{journal.map(row => <div key={row.id} className="bp-journal">
          <div className="bp-row-s"><div className="bp-min lh">{row.summary} · <span className="dim">{ago(row.at)}</span></div><button type="button" className="bp-accent-btn" onClick={() => undo(row)}><Ic n="undo" s={12}/><T>Undo</T></button></div>
          <details><summary>{(row.author === 'bot' ? bot.name : row.author === 'outside' ? 'Outside Vellum' : 'You') + ' · +' + row.added + ' −' + row.removed} <T>· show what changed</T></summary><pre className="bp-pre">{row.after || '(deleted)'}</pre></details>
        </div>)}</div>}</div>
      </Card>
      {notice && <div className="bp-hint">{notice}</div>}
      {error && <div className="bp-error">{error}</div>}
    </div>;
  }

  /* ---------- Library ---------- */
  function Library({threads}) {
    const pages = [], files = [];
    (threads || []).forEach(t => (t.messages || []).forEach(m => {
      (m.attachments || m.files || []).forEach(f => files.push({name:f.name || f.filename || String(f.path || '').split(/[\\/]/).pop(), thread:t.title || 'New thread'}));
      (m.artifacts || []).forEach(a => pages.push({title:a.title || a.name || 'Page', thread:t.title || 'New thread'}));
    }));
    if (!pages.length && !files.length) return <p className="bp-lib-empty"><T>Pages, files, and apps this bot makes show up here</T></p>;
    return <div className="bp-stack">
      {pages.length > 0 && <section><div className="bp-card-label"><T>Pages</T></div><div className="bp-navcard">{pages.slice(0, 5).map((p, i) => <div key={i} className="bp-nav"><Ic n="file" s={16} className="dim"/><div className="bp-min"><div className="bp-trunc">{p.title}</div><div className="bp-tiny bp-trunc">{p.thread}</div></div></div>)}</div></section>}
      {files.length > 0 && <section><div className="bp-card-label"><T>Files</T></div><ul className="bp-stack-sm">{files.slice(0, 8).map((f, i) => <li key={i} className="bp-filechip"><Ic n="file" s={14} className="dim"/><span className="bp-trunc">{f.name}</span><span className="bp-micro">{f.thread}</span></li>)}</ul></section>}
    </div>;
  }

  /* ---------- Routines ---------- */
  function Routines({bot, threads, onRunHistory}) {
    // The same routines, list and New event dialog as the computer panel's Routines tab (bots-routines.jsx).
    const R = window.VellumUI.BotsRoutines;
    const routines = R.useRoutines(bot.id);
    const [editing, setEditing] = useState(null);
    return <div className="bp-stack om-root">
      <Card>
        <div className="bp-flex gap2"><Ic n="calendar" className="bp-accent"/><h2 className="bp-title bp-grow"><T>Routines</T></h2><span className="bp-tiny">{routines.length}</span></div>
        <div className="bp-flex wrap gap2 mt3"><Btn kind="primary" className="bp-grow center" onClick={() => setEditing('new')}><Ic n="plus" s={14}/><T>Create schedule</T></Btn><Btn onClick={() => onRunHistory()}><Ic n="logs" s={13}/><T>Run logs</T></Btn></div>
      </Card>
      <R.RoutineList routines={routines} bots={[bot]} onOpen={setEditing} onLogs={onRunHistory} onToggle={r => R.store.patch(r.id, {enabled:!r.enabled})}/>
      <button type="button" className="bp-link self-start" onClick={() => onRunHistory()}><T>Open schedules</T> <Ic n="right" s={14}/></button>
      {editing && <R.RoutineEditor routine={editing === 'new' ? undefined : editing} bots={[bot]} lockedBotId={bot.id} threadsFor={() => (threads || []).map(t => ({id:t.id, title:t.title}))} onClose={() => setEditing(null)}/>}
    </div>;
  }

  /* ---------- Access ---------- */
  const TOOL_GROUPS = [['meetings', 'Meetings', 'Join online meetings and take notes'], ['data', 'Data', 'Load files and sheets into tables and query them'], ['pages', 'Pages and apps', 'Show pages in chat and publish them to a link'], ['images', 'Images', 'Make pictures'], ['email', 'Email', 'Read and send mail from the connected mailbox']];
  function Access({bot, computer, local, patchLocal, record, onComputer}) {
    const [folder, setFolder] = useState(local.folder || '');
    useEffect(() => { setFolder(readLocal(bot.id).folder || ''); }, [bot.id]);
    const off = local.toolsOff || [], always = local.alwaysAllow || [];
    const browser = local.browser !== false, apps = !!local.apps;
    const appsState = BotsApps.useApps(), appsReady = (appsState.apps || []).some(a => a.connected);
    // Works on is chosen in the computer panel (bot-computer.jsx) and kept in this record.
    const where = ({cloud:'Cloud desktop', vm:'Private desktop', local:'This computer', browser:'Browser', off:'Off'})[local.worksOn] || 'Auto';
    const set = (patch, summary) => { patchLocal(patch); if (summary) record(summary); };
    return <div className="bp-stack">
      <Card><div className="bp-title">{'Where ' + bot.name + ' works: ' + where}</div><Btn className="mt3" onClick={onComputer}><T>Open the Screen panel</T></Btn></Card>
      <Card>
        <div className="bp-title"><T>Working folder</T></div><div className="bp-hint"><T>Where this bot runs its shell and file tools.</T></div>
        <div className="bp-flex gap2 mt3"><input className="bp-input bp-input-sm" aria-label={window.VellumI18n.t("Working folder")} placeholder={window.VellumI18n.t("Private bot folder, or an absolute path")} value={folder} onChange={e => setFolder(e.target.value)}/>
          <Btn className="bp-none" disabled={folder.trim() === (local.folder || '')} onClick={() => set({folder:folder.trim()}, folder.trim() ? 'Working folder set to ' + folder.trim() : 'Working folder cleared')}><T>Save</T></Btn>
          {local.folder && <button type="button" className="bp-quiet" onClick={() => { setFolder(''); set({folder:''}, 'Working folder cleared'); }}><T>Clear</T></button>}</div>
        <div className="bp-tiny mt2">{local.folder ? 'New tasks start in ' + local.folder + '.' : 'New tasks start in this bot’s private folder.'}</div>
      </Card>
      <Card>
        <CardHead title={window.VellumI18n.t("Connected apps")} hint={!appsReady ? 'Connect apps in Apps before giving this bot access.' : apps ? (Array.isArray(local.appsOnly) ? 'Only the apps switched on below.' : 'Let this bot use your connected Gmail, Calendar, Slack, and other apps.') : 'Keep your connected apps unavailable to this bot.'}>
          <Switch checked={apps} label={window.VellumI18n.t("Allow this bot to use connected apps")} disabled={!apps && !appsReady} title={!apps && !appsReady ? 'Connect apps in Apps first' : undefined} onClick={() => set({apps:!apps, appsOnly:null}, apps ? 'Connected apps turned off' : 'Connected apps turned on')}/></CardHead>
        {apps && <div className="mt3"><BotsApps.BotAppsList bot={bot} settings={local} onPatch={p => set(p, 'Apps updated')}/></div>}
        {!apps && <Btn className="mt3" onClick={() => window.VellumBotApps && window.VellumBotApps.open()}><Ic n="plus" s={14}/><T>Connect an app…</T></Btn>}
      </Card>
      <Card>
        <div className="bp-title"><T>MCP servers</T></div><div className="bp-hint"><T>Controls which servers are offered to this bot. Individual tool approvals depend on the model provider and approval mode.</T></div>
        <div className="mt3"><BotsMcp.BotMcpList bot={bot} settings={local} onPatch={p => set(p, 'MCP servers updated')}/></div>
      </Card>
      <Card data-testid="access-tool-groups">
        <div className="bp-title"><T>Tools</T></div><p className="bp-hint"><T>Turn off what this bot doesn't need, so every message to its AI is smaller.</T></p>
        <div className="bp-stack-md mt3">{TOOL_GROUPS.map(([id, label, hint]) => <div key={id} className="bp-row-c"><div className="bp-min"><div className="bp-strong-sm">{label}</div><div className="bp-micro2">{hint}</div></div>
          <Switch checked={!off.includes(id)} label={label} onClick={() => set({toolsOff:off.includes(id) ? off.filter(x => x !== id) : [...off, id]}, (off.includes(id) ? 'Turned on ' : 'Turned off ') + label)}/></div>)}</div>
        <p className="bp-micro2 mt3"><T>Memory, Browser, Connected apps and Research have their own switches.</T></p>
      </Card>
      <Card>
        <CardHead title={window.VellumI18n.t("Browser")} hint={browser ? 'This bot has its own browser with its own logins.' : 'Keep the built-in browser unavailable to this bot.'}>
          <Switch checked={browser} label={window.VellumI18n.t("Give this bot a built-in browser")} onClick={() => set({browser:!browser}, browser ? 'Browser turned off' : 'Browser turned on')}/></CardHead>
        <div className="bp-inset-row mt3"><div className="bp-min"><div className="bp-strong-sm"><T>Record browser steps</T></div><div className="bp-tiny mt05">{!browser ? 'Turn on the browser first.' : local.recordSteps ? 'Saves a screenshot and a short note of each click, typing and page change, with any errors the page reported. Kept with this conversation for 30 days.' : 'Browser steps are not saved.'}</div></div>
          <Switch checked={!!local.recordSteps && browser} disabled={!browser} label={window.VellumI18n.t("Record browser steps")} onClick={() => set({recordSteps:!local.recordSteps})}/></div>
      </Card>
      <Card><div className="bp-title"><T>Webhooks</T></div><div className="bp-hint"><T>Inbound triggers wired to this bot.</T></div><div className="bp-inset-note mt3"><T>No webhooks for this bot.</T></div></Card>
      <Card>
        <div className="bp-title"><T>Always allowed</T></div><div className="bp-hint"><T>Tools this bot no longer asks about.</T></div>
        {always.length === 0 ? <div className="bp-inset-note mt3"><T>Nothing standing yet.</T></div> : <div className="bp-rows mt3">{always.map(entry => <div key={entry} className="bp-row-c bp-pad"><span className="bp-mono-sm bp-trunc">{entry}</span><button type="button" className="bp-remove" aria-label={'Remove ' + entry + ' from always allowed'} onClick={() => set({alwaysAllow:always.filter(k => k !== entry)}, 'Removed ' + entry + ' from always allowed')}><T>Remove</T></button></div>)}</div>}
      </Card>
    </div>;
  }

  /* ---------- Model ---------- */
  function Model({bot, models, save, local, patchLocal, record, others}) {
    const E = window.VellumUI.EnginesSettings, engine = bot.engine || 'vellum';
    const backups = local.backups || [], check = local.checkWork;
    const pool = (models || []).filter(m => m.id !== bot.model && !backups.includes(m.id));
    return <div className="bp-stack">
      <Card>
        <div className="bp-title"><T>Default model</T></div>
        <div className="bp-hint"><T>For groups and every thread that uses the bot's model. A thread keeps its own model only when you pick one in it.</T></div>
        <div className="mt3 bp-engine">{E ? <E.BotEngine bot={bot} vellumModels={models} onSave={save}/> :
          <Select size="lg" className="bp-full" aria-label={window.VellumI18n.t("Default model")} value={bot.model || ''} onChange={e => save({model:e.target.value || null}, 'Model set to ' + (e.target.value || 'the composer’s'))}>
            <option value=""><T>Same as the composer</T></option>{(models || []).map(m => <option key={m.id} value={m.id}>{m.label || m.name || m.id}</option>)}</Select>}</div>
        <div className="bp-hint mt3"><T>A new bot starts on this installation's default model unless you pick another here. To switch automatically when this model is at its usage limit, add backup models below.</T></div>
      </Card>
      {engine === 'vellum' && <Card>
        <div className="bp-title"><T>Reasoning</T></div>
        <div className="bp-hint">{bot.reasoning && bot.reasoning !== 'default' ? 'How hard this bot thinks in groups and every thread that uses its model.' : 'How hard this bot thinks in groups and every thread that uses its model. By default, no level is sent.'}</div>
        <div className="mt3"><Segmented label={window.VellumI18n.t("Reasoning")} value={bot.reasoning || 'default'} onChange={v => save({reasoning:v}, 'Reasoning set to ' + v)} options={[['default', 'Default'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']].map(([value, label]) => ({value, label}))}/></div>
      </Card>}
      <Card data-check-work>
        <CardHead title={window.VellumI18n.t("Check before done")} hint="Another bot or AI checks each finished answer against your request before it counts as done: up to 3 checks and 2 fixes per answer, each a full AI turn.">
          <Switch checked={!!check} label={window.VellumI18n.t("Check before done")} onClick={() => { patchLocal({checkWork:check ? null : {checker:''}}); record(check ? 'Check before done turned off' : 'Check before done turned on'); }}/></CardHead>
        {check && <label className="bp-row-c start mt3 bp-hint"><span className="nowrap"><T>Checked by</T></span><Select size="sm" value={check.checker || ''} onChange={e => patchLocal({checkWork:{checker:e.target.value}})}><option value=""><T>Its own thread on another AI</T></option>{(others || []).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></label>}
      </Card>
      <Card>
        <div className="bp-title"><T>Backup models for this bot</T></div>
        <div className="bp-hint"><T>Used in order, with no other setting, when this bot's AI is at its usage limit or the provider proves a request never started. Work that may have run is not replayed. Only that thread switches; bot defaults and other threads stay unchanged. Backup provider charges may apply.</T></div>
        {backups.length > 0 && <ol className="bp-backups mt3">{backups.map((id, i) => { const m = (models || []).find(x => x.id === id); return <li key={id}><span className="tab dim">{i + 1}.</span><span className="bp-trunc bp-grow">{m ? (m.label || m.name || m.id) : id}</span>
          <button type="button" aria-label={'Remove ' + id + ' from the fallback list'} onClick={() => patchLocal({backups:backups.filter(x => x !== id)})}><Ic n="x" s={13}/></button></li>; })}</ol>}
        {backups.length < 5 && <div className={backups.length ? 'mt2' : 'mt3'}><Select size="sm" value="" aria-label={window.VellumI18n.t("Add a backup AI")} disabled={!pool.length} onChange={e => { if (e.target.value) { patchLocal({backups:[...backups, e.target.value]}); record('Added a backup model'); } }}>
          <option value="">{pool.length ? 'Add an AI…' : 'No other AI is available'}</option>{pool.map(m => <option key={m.id} value={m.id}>{m.label || m.name || m.id}</option>)}</Select></div>}
      </Card>
    </div>;
  }

  /* ---------- Permissions ---------- */
  const APPROVAL = [['ask', 'Ask for approval', 'Requests approval for commands and file changes'], ['edits', 'Auto-accept edits', 'Approves file edits automatically; other actions can still require approval'], ['auto', 'Approve for me', "Uses the provider's automatic review to approve routine actions and ask about others. Web search is allowed without asking."], ['full', 'Full access', 'Full computer access (elevated risk)']];
  function ApprovalPicker({value, onSelect, provider}) {
    const [open, setOpen] = useState(false), ref = useRef(null);
    useEffect(() => { if (!open) return; const close = e => { if (!ref.current?.contains(e.target)) setOpen(false); }; const key = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
      document.addEventListener('mousedown', close); window.addEventListener('keydown', key, true); return () => { document.removeEventListener('mousedown', close); window.removeEventListener('keydown', key, true); }; }, [open]);
    const cur = APPROVAL.find(a => a[0] === value) || APPROVAL[0];
    return <div className="bp-approval" ref={ref}>
      <button type="button" className="bp-approval-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={'Approval mode for ' + provider} onClick={() => setOpen(!open)}><span className="bp-min"><span className="bp-strong-sm">{cur[1]}</span><span className="bp-tiny">{cur[2]}</span></span><Ic n="down" s={14} className={cx('dim', 'bp-chev', open && 'up')}/></button>
      {open && <div className="bp-approval-menu" role="listbox" aria-label={'How should ' + provider + ' actions be approved?'}>
        <div className="bp-menu-h">{'How should ' + provider + ' actions be approved?'}</div>
        {APPROVAL.map(([v, l, h]) => <button key={v} type="button" role="option" aria-selected={value === v} className={value === v ? 'on' : ''} onClick={() => { onSelect(v); setOpen(false); }}><span className="bp-min"><span className="bp-strong-sm">{l}</span><span className="bp-tiny">{h}</span></span>{value === v && <Ic n="shield" s={14} className="bp-accent"/>}</button>)}
      </div>}
    </div>;
  }
  function Permissions({bot, isChief, onChief, save, local, patchLocal, record}) {
    const approval = bot.approval || 'ask', outbound = local.outbound || (approval === 'full' ? 'allow' : 'ask');
    const pick = v => { if (v === 'ask' || v === 'full') save({approval:v}, 'Approval level set to ' + APPROVAL.find(a => a[0] === v)[1]); else { patchLocal({approvalExtra:v}); record('Approval level set to ' + APPROVAL.find(a => a[0] === v)[1]); } };
    const shown = local.approvalExtra && approval !== 'full' ? local.approvalExtra : approval;
    return <div className="bp-stack">
      <div className={cx('bp-card', 'bp-chief', isChief && 'on')}>
        <div className="bp-flex gap3"><span className="bp-crown"><Ic n="crown" s={17}/></span><div className="bp-min bp-grow"><div className="bp-title"><T>Chief of Staff</T></div><div className="bp-tiny"><T>One for General</T></div></div><Switch checked={!!isChief} label={window.VellumI18n.t("Chief of Staff")} onClick={onChief}/></div>
        <div className="bp-hint mt3 lh">{isChief ? 'This is the primary contact for General. It can create and coordinate specialists in this department, then combine their work into one answer.' : 'Make this bot the primary contact for the General department.'}</div>
      </div>
      <Card>
        <div className="bp-title"><T>Approval level</T></div>
        <div className="bp-hint"><T>Default for new threads, routines and work handed to it. Ask for approval and Full access also apply at once to every existing thread.</T></div>
        <div className="mt3"><ApprovalPicker value={shown} provider={bot.name} onSelect={v => { if (v === 'ask' || v === 'full') patchLocal({approvalExtra:null}); pick(v); }}/></div>
        {approval === 'full' && <button type="button" className="bp-link mt3" onClick={() => save({approval:'full'}, 'Applied Full access to all threads')}><T>Apply Full access to all threads</T></button>}
      </Card>
      <Card>
        <div className="bp-title"><T>Sending on your behalf</T></div>
        <div className="bp-hint"><T>Emails, messages, posts, invites, and payments through connected apps. Reading and drafting don't count as sending. Full access sends without asking unless you set a rule here.</T></div>
        <div className="bp-tabs mt3">{[['ask', 'Ask every time', 'Every send waits for your tap.'], ['allow', 'Send without asking', 'Sends go out without waiting for your tap.']].map(([v, l, h]) =>
          <button key={v} type="button" title={h} aria-pressed={outbound === v} className={outbound === v ? 'on' : ''} onClick={() => { patchLocal({outbound:v}); record('Sending set to ' + l); }}>{l}</button>)}</div>
      </Card>
    </div>;
  }

  /* ---------- Voice & alerts ---------- */
  function Voice({bot, local, patchLocal}) {
    const [voices, setVoices] = useState([]);
    useEffect(() => { const load = () => setVoices((window.speechSynthesis?.getVoices() || []).filter(v => /^en/i.test(v.lang))); load(); window.speechSynthesis?.addEventListener?.('voiceschanged', load); return () => window.speechSynthesis?.removeEventListener?.('voiceschanged', load); }, []);
    const provider = local.voiceProvider || 'system', voice = local.voice || '';
    const tryVoice = () => { const s = window.speechSynthesis; if (!s) return; s.cancel(); const u = new SpeechSynthesisUtterance('Hi, I’m ' + bot.name + '. This is how I sound.'); const v = voices.find(x => x.name === voice); if (v) u.voice = v; u.rate = Number(local.voiceSpeed || 1); s.speak(u); };
    return <div className="bp-stack">
      <Card>
        <div className="bp-title"><T>Voice</T></div>
        <div className="bp-hint lh"><T>Give this agent a voice for calls and spoken replies. The voice choice belongs to this agent; the voices are the ones already installed on this computer.</T></div>
        <label className="bp-field-row mt3"><span><T>Voice provider</T></span><Select size="sm" value={provider} onChange={e => patchLocal({voiceProvider:e.target.value})}><option value="system"><T>Built-in voices</T></option><option value="openai"><T>OpenAI</T></option><option value="elevenlabs"><T>ElevenLabs</T></option><option value="cartesia"><T>Cartesia</T></option><option value="chatterbox"><T>Chatterbox server</T></option></Select></label>
        {provider !== 'system' && <div className="bp-tiny mt2"><T>Add a key for this provider in Settings → AI to use it. Until then, built-in voices read aloud.</T></div>}
        <label className="bp-field-row mt3"><span><T>Voice</T></span><span className="bp-flex gap2"><Select size="sm" aria-label={window.VellumI18n.t("Current agent voice")} value={voice} onChange={e => patchLocal({voice:e.target.value})}><option value=""><T>Default</T></option>{voices.map(v => <option key={v.name} value={v.name}>{v.name.replace(/^Microsoft /, '').replace(/ Online \(Natural\)/, '')}</option>)}</Select>
          <Btn className="bp-btn-sm" aria-label={window.VellumI18n.t("Hear this voice")} onClick={tryVoice}><T>Try</T></Btn></span></label>
        <div className="bp-split"><div className="bp-row-c"><div className="bp-min"><div className="bp-strong-sm"><T>Read replies aloud</T></div><div className="bp-tiny"><T>Speak this agent’s answers as they arrive, even from another chat.</T></div></div><Switch checked={!!local.readAloud} label={window.VellumI18n.t("Read replies aloud")} onClick={() => patchLocal({readAloud:!local.readAloud})}/></div></div>
        <div className="bp-split"><div className="bp-row-c"><div className="bp-min"><div className="bp-strong-sm"><T>Voice notes</T></div><div className="bp-tiny"><T>Let this agent send spoken notes; on unless switched off here.</T></div></div><Switch checked={local.voiceNotes !== false} label={window.VellumI18n.t("Voice notes")} onClick={() => patchLocal({voiceNotes:local.voiceNotes === false})}/></div></div>
        <label className="bp-field-row bp-split"><span><T>Playback speed</T></span><Select size="sm" value={String(local.voiceSpeed || 1)} onChange={e => patchLocal({voiceSpeed:Number(e.target.value)})}>{[0.75, 1, 1.25, 1.5, 2].map(v => <option key={v} value={v}>{v + '×'}</option>)}</Select></label>
      </Card>
      <Card className="bp-row-c">
        <div><div className="bp-title"><T>Notifications</T></div><div className="bp-hint"><T>Get notified when this agent finishes or needs input</T></div></div>
        <Switch checked={!!local.notifications} label={window.VellumI18n.t("Agent notifications")} onClick={() => { const on = !local.notifications; if (on && window.Notification && Notification.permission === 'default') Notification.requestPermission(); patchLocal({notifications:on}); }}/>
      </Card>
    </div>;
  }

  /* ---------- History ---------- */
  function History({bot, local, save, patchLocal}) {
    const rows = local.history || [];
    if (!rows.length) return <div className="bp-hint"><T>No changes recorded yet.</T></div>;
    return <div className="bp-stack-sm">{rows.map(row => <div key={row.id} className="bp-card">
      <div className="bp-row-s"><div className="bp-min lh"><span className="dim">{whenLabel(row.at)}</span>{' · '}<span><T>You via the bot panel</T></span>{' · '}<span>{row.summary}</span></div>
        {row.field === 'instructions' && typeof row.before === 'string' && <button type="button" className="bp-accent-btn" onClick={() => { save({instructions:row.before}, 'Undid a change to the standing instructions'); }}><T>Undo this change</T></button>}</div>
    </div>)}<button type="button" className="bp-quiet self-start" onClick={() => patchLocal({history:[]})}><T>Clear history</T></button></div>;
  }

  /* ---------- Usage ---------- */
  function Usage({threads, onAllBots}) {
    let turns = 0, tokens = 0, cost = 0, priced = false;
    (threads || []).forEach(t => (t.messages || []).forEach(m => { if (m.role !== 'assistant') return; turns++; const u = m.usage || {};
      tokens += Number(u.total_tokens || (u.prompt_tokens || 0) + (u.completion_tokens || 0) || 0); if (u.cost_usd != null) { cost += Number(u.cost_usd) || 0; priced = true; } }));
    if (!turns) return <div className="bp-card bp-hint"><T>No usage recorded yet for this bot.</T></div>;
    return <Card>
      <div className="bp-row-base"><div className="bp-title"><T>Usage</T></div><button type="button" className="bp-quiet-link" onClick={onAllBots}><T>All bots</T> <Ic n="right" s={14}/></button></div>
      <div className="bp-usage mt3"><div><div className="bp-caps0"><T>Turns</T></div><div className="tab">{turns}</div></div><div><div className="bp-caps0"><T>Tokens</T></div><div className="tab">{tokens ? tokens.toLocaleString() : '—'}</div></div><div><div className="bp-caps0"><T>Cost</T></div><div className="tab">{priced ? '$' + cost.toFixed(2) : '—'}</div></div></div>
      <div className="bp-tiny mt2">{priced ? 'Cost is what the provider reported.' : "This provider doesn't report a price; tokens are counted."}</div>
    </Card>;
  }

  /* ---------- the panel ---------- */
  function Panel({bot, isChief, user, models, threads, activeThreadId, computer, initialSection, onUpdate, onChief, onOpenThread, onComputer, onDelete, onClose, onRunHistory, others}) {
    const [open, setOpen] = useState(sectionId(initialSection)), [query, setQuery] = useState('');
    const [local, patchLocal] = useLocal(bot.id, bot.works_on);
    const [error, setError] = useState('');
    const ref = useRef(null);
    useEffect(() => { if (initialSection) setOpen(sectionId(initialSection)); }, [initialSection]);
    useEffect(() => { setError(''); }, [bot.id]);
    useEffect(() => { window.__vellumBotModels = models || []; }, [models]);
    useEffect(() => { if (open) ref.current?.querySelector('[data-bot-settings-section="' + open + '"]')?.scrollIntoView({block:'nearest'}); }, [open]);
    useEffect(() => {
      const key = e => { if (e.key !== 'Escape' || e.defaultPrevented) return; if (document.querySelector('.bm-scrim')) return; onClose(); };
      window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
    }, [onClose]);
    const record = useCallback((summary, extra) => patchLocal(cur => ({history:[{id:Date.now().toString(36) + Math.random().toString(36).slice(2, 5), at:Date.now(), summary, ...(extra || {})}, ...(cur.history || [])].slice(0, 100)})), [patchLocal]);
    const save = (patch, summary) => {
      const before = 'instructions' in patch ? (bot.instructions || '') : undefined;
      return Promise.resolve(onUpdate(patch)).then(() => { setError(''); if (summary) record(summary, before !== undefined ? {field:'instructions', before} : undefined); }).catch(err => setError(errText(err)));
    };
    const q = query.trim().toLowerCase();
    // Built-in bots list the same sections as yours; the ones they can't change yet say so instead of offering controls that do nothing.
    const allowed = SECTIONS;
    const visible = allowed.filter(s => matches(s, q));
    const ctx = {bot, user, local, patchLocal, record, save};
    const body = id => {
      if (!user && !BUILT_IN.includes(id)) return <p className="bp-muted bp-pad-x">{bot.name + ' is built into Vellum: these settings come with it and can’t be changed here yet. To change them, duplicate ' + bot.name + ' from its ⋯ menu in the sidebar and edit your copy.'}</p>;
      switch (id) {
        case 'overview': return <Overview {...ctx} threads={threads} onOpen={setOpen}/>;
        case 'identity': return <Identity {...ctx}/>;
        case 'soul': return <Soul {...ctx}/>;
        case 'skills': return <Skills {...ctx}/>;
        case 'memory': return <Memory {...ctx}/>;
        case 'library': return <Library threads={threads}/>;
        case 'routines': return <Routines {...ctx} threads={threads} onRunHistory={onRunHistory || (routine => window.dispatchEvent(new CustomEvent('vellum-bots-run-logs', {detail:{routineId:routine && routine.id}})))}/>;
        case 'access': return <Access {...ctx} computer={computer} onComputer={onComputer}/>;
        case 'model': return <Model {...ctx} models={models} others={others}/>;
        case 'permissions': return <Permissions {...ctx} isChief={isChief} onChief={onChief}/>;
        case 'voice': return <Voice {...ctx}/>;
        case 'history': return <History {...ctx}/>;
        case 'usage': return <Usage threads={threads} onAllBots={() => window.dispatchEvent(new CustomEvent('vellum-open-settings', {detail:{tab:'usage'}}))}/>;
        default: return null;
      }
    };
    return <aside ref={ref} className="bm-panel bp-panel" role="dialog" aria-labelledby="bot-settings-title" aria-label={bot.name + "'s settings"}>
      <div className="bp-top"><span id="bot-settings-title" className="bp-name">{bot.name}</span><button type="button" className="bp-x" aria-label={window.VellumI18n.t("Close")} onClick={onClose}><Ic n="x" s={18}/></button></div>
      <label className="bp-search"><Ic n="search" s={14}/><input value={query} placeholder={window.VellumI18n.t("Search")} aria-label={window.VellumI18n.t("Search this bot's settings")} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); if (query) setQuery(''); else onClose(); } }}/></label>
      <div className="bp-scroll">
        {visible.length === 0 && <div className="bp-none-found">{'Nothing in ' + bot.name + "'s settings matches “" + query.trim() + '”.'}</div>}
        {visible.map(entry => { const isOpen = open === entry.id || (!!q && visible.length === 1);
          return <div key={entry.id} data-bot-settings-section={entry.id} className="bp-acc">
            <button type="button" aria-expanded={isOpen} className={isOpen ? 'open' : ''} onClick={() => setOpen(isOpen ? null : entry.id)}><Ic n={entry.icon} s={15}/><span>{entry.label}</span><Ic n="down" s={16} className={cx('bp-chev', isOpen && 'up')}/></button>
            {isOpen && <div className="bp-acc-body">{body(entry.id)}</div>}
          </div>; })}
        {error && <p className="bp-error bp-pad-x" role="alert">{error}</p>}
      </div>
    </aside>;
  }

  window.VellumUI.Bots.Panel = Panel;
  window.VellumUI.Bots.PanelSections = SECTIONS;
})();
