/* YouTube view: Home, Subscriptions, search, channel and playlist pages, watch page and player controls,
   ad-free playback through the backend's HLS relay. Vellum drives the player through the
   youtube.player App Action; the page applies those commands and reports where playback is. */
(function () {
  const {useState, useEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle, useContext, createContext} = React;
  const api = () => window.VellumApi.youtubePlayer;
  const PAGE = 60;
  const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const store = {
    get: (key, fallback) => { try { const v = JSON.parse(localStorage.getItem('vellum-yt-' + key)); return v === null ? fallback : v; } catch { return fallback; } },
    set: (key, value) => { try { localStorage.setItem('vellum-yt-' + key, JSON.stringify(value)); } catch {} },
  };
  const videoIdFrom = value => {
    const text = String(value || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
    try {
      const url = new URL(/^https?:\/\//.test(text) ? text : 'https://' + text);
      const host = url.hostname.replace(/^(www|m|music)\./, '');
      if (host === 'youtu.be') return url.pathname.split('/')[1] || null;
      if (host.endsWith('youtube.com')) return url.searchParams.get('v') || (url.pathname.match(/^\/(shorts|live|embed)\/([A-Za-z0-9_-]{11})/) || [])[2] || null;
    } catch {}
    return null;
  };
  const clock = seconds => {
    if (!isFinite(seconds) || seconds < 0) seconds = 0;
    const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = String(s % 60).padStart(2, '0');
    return h ? h + ':' + String(m).padStart(2, '0') + ':' + r : m + ':' + r;
  };
  const chapterAt = (chapters, t) => { let found = null; for (const c of chapters || []) { if (c.start <= t) found = c; else break; } return found; };
  const editable = target => target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

  /* Whether the YouTube page is the one on screen. It stays mounted behind Vellum's other pages,
     so a video keeps playing there, as in a browser tab in the background. */
  const PageActive = createContext(true);
  /* Runs `refresh` every `ms` while the page is on screen, and on coming back to it after `ms`.
     A list scrolled down is left alone so nothing moves under the reader. */
  function useAutoRefresh(refresh, ms) {
    const active = useContext(PageActive);
    const last = useRef(Date.now());
    const latest = useRef(refresh);
    latest.current = refresh;
    useEffect(() => {
      if (!active) return undefined;
      const check = () => {
        const main = document.querySelector('.yt-main');
        if (document.hidden || Date.now() - last.current < ms || (main && main.scrollTop > 400)) return;
        last.current = Date.now();
        latest.current();
      };
      check();
      const timer = setInterval(check, 15000);
      window.addEventListener('focus', check);
      document.addEventListener('visibilitychange', check);
      return () => { clearInterval(timer); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); };
    }, [active, ms]);
  }

  const Icon = {
    bell: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3.5a1.4 1.4 0 0 1 1.4 1.4v.5A5.6 5.6 0 0 1 17.6 11v4l1.9 2.2v.8h-15v-.8L6.4 15v-4a5.6 5.6 0 0 1 4.2-5.6v-.5A1.4 1.4 0 0 1 12 3.5zM10 20.2a2.2 2.2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    bellFilled: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3.5a1.4 1.4 0 0 1 1.4 1.4v.5A5.6 5.6 0 0 1 17.6 11v4l1.9 2.2v.8h-15v-.8L6.4 15v-4a5.6 5.6 0 0 1 4.2-5.6v-.5A1.4 1.4 0 0 1 12 3.5zM9.8 19.8h4.4a2.2 2.2 0 0 1-4.4 0" fill="currentColor"/></svg>,
    history: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.6-5.9L4 8.5M4 4.5v4h4M12 7.5V12l3.2 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    play: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>,
    pause: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor"/></svg>,
    volume: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    muted: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    cc: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M10.5 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>,
    gear: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z" fill="none" stroke="currentColor" strokeWidth="1.8"/><path d="M10.3 3.5h3.4l.5 2.3 1.8 1 2.2-.8 1.7 2.9-1.7 1.6v2l1.7 1.6-1.7 2.9-2.2-.8-1.8 1-.5 2.3h-3.4l-.5-2.3-1.8-1-2.2.8-1.7-2.9L5.8 13v-2L4.1 9.4l1.7-2.9 2.2.8 1.8-1z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
    theater: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="6.5" width="18" height="11" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.8"/></svg>,
    full: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    exitFull: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    back: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M14.5 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    next: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M9.5 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    like: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M7.5 10.5v9h-3v-9zM7.5 10.5L11.5 3c1.6 0 2.6 1.2 2.2 2.8l-.8 3.2h5.4c1.4 0 2.3 1.3 1.9 2.6l-2 6.4c-.3.9-1.1 1.5-2 1.5H7.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
    likeFilled: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M7.5 10.5v9h-3v-9zM7.5 10.5L11.5 3c1.6 0 2.6 1.2 2.2 2.8l-.8 3.2h5.4c1.4 0 2.3 1.3 1.9 2.6l-2 6.4c-.3.9-1.1 1.5-2 1.5H7.5z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
    share: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M14 5l7 6.5-7 6.5v-4c-5 0-8.5 1.5-11 5 1-5 4-9.5 11-10.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
    skip: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M6 6l9 6-9 6z" fill="currentColor"/><path d="M17 6h2.2v12H17z" fill="currentColor"/></svg>,
    mini: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.8"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor"/></svg>,
    queue: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 6h12M3 11h12M3 16h7M15 15v6M12 18h6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    check: <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="var(--yt-bg)" strokeWidth="2" strokeLinecap="round"/></svg>,
    dislike: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M16.5 13.5v-9h3v9zM16.5 13.5L12.5 21c-1.6 0-2.6-1.2-2.2-2.8l.8-3.2H5.7c-1.4 0-2.3-1.3-1.9-2.6l2-6.4c.3-.9 1.1-1.5 2-1.5h8.7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
    download: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    shorts: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M15.6 3.5c1.7-.9 3.8-.3 4.7 1.4.9 1.7.3 3.8-1.4 4.7l-1.3.7c1.2.3 2.2 1.1 2.6 2.3.7 1.8-.1 3.8-1.8 4.6l-8 4.3c-1.7.9-3.8.3-4.7-1.4-.9-1.7-.3-3.8 1.4-4.7l1.3-.7c-1.2-.3-2.2-1.1-2.6-2.3-.7-1.8.1-3.8 1.8-4.6z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/><path d="M10 9.5v5l4.3-2.5z" fill="currentColor"/></svg>,
    downloads: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 15v4.5h15V15" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    settings: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z" fill="none" stroke="currentColor" strokeWidth="1.6"/><path d="M10.3 3.5h3.4l.5 2.3 1.8 1 2.2-.8 1.7 2.9-1.7 1.6v2l1.7 1.6-1.7 2.9-2.2-.8-1.8 1-.5 2.3h-3.4l-.5-2.3-1.8-1-2.2.8-1.7-2.9L5.8 13v-2L4.1 9.4l1.7-2.9 2.2.8 1.8-1z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/></svg>,
    reload: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9M19.5 4v5h-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>,
    close: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    folder: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3.5 6.5h6l2 2h9v10h-17z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
  };

  /* Preferences for the extras (Settings page), shared by every component that reads them. */
  const SB_CATEGORIES = [
    ['sponsor', 'Sponsor', '#00d400', 'Paid promotion, paid referrals and direct advertisements.'],
    ['selfpromo', 'Unpaid/Self Promotion', '#ffff00', 'Merch, donations, or shout-outs to the creator\'s own things.'],
    ['interaction', 'Interaction Reminder', '#cc00ff', 'Reminders to like, subscribe or follow.'],
    ['intro', 'Intermission/Intro', '#00ffff', 'An interval or intro animation with no real content.'],
    ['outro', 'Endcards/Credits', '#0202ed', 'Credits or end cards.'],
    ['preview', 'Preview/Recap', '#008fd6', 'Clips of what is coming up or a recap of earlier episodes.'],
    ['hook', 'Hook/Greetings', '#395699', 'Teasers and greetings at the start.'],
    ['music_offtopic', 'Music: Non-Music', '#ff9900', 'Non-music parts of music videos.'],
    ['filler', 'Filler Tangent', '#7300ff', 'Tangents and jokes not needed to follow the video.'],
    ['poi_highlight', 'Highlight', '#ff1684', 'The part most people look for.'],
    ['exclusive_access', 'Exclusive Access', '#008a5c', 'The whole video shows a product the creator was given.'],
  ];
  const SB_DEFAULTS = {sponsor: 'skip', selfpromo: 'skip', interaction: 'skip', intro: 'show', outro: 'show', preview: 'show', hook: 'show',
    music_offtopic: 'skip', filler: 'show', poi_highlight: 'show', exclusive_access: 'show'};
  const savedPrefs = store.get('prefs', {}) || {};
  let prefs = {dearrow: true, dislikes: true, downloadFormat: '1080', ...savedPrefs, sponsorblock: {...SB_DEFAULTS, ...(savedPrefs.sponsorblock || {})}};
  const prefListeners = new Set();
  const setPrefs = change => { prefs = {...prefs, ...change}; store.set('prefs', prefs); prefListeners.forEach(listener => listener(prefs)); };
  function usePrefs() {
    const [value, setValue] = useState(prefs);
    useEffect(() => { prefListeners.add(setValue); setValue(prefs); return () => { prefListeners.delete(setValue); }; }, []);
    return value;
  }
  const compact = n => n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0).replace(/\.0$/, '') + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M'
    : n >= 1e3 ? (n / 1e3).toFixed(n < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'K' : String(n);

  /* DeArrow: community titles and thumbnails. Cards ask for theirs; the asks are gathered
     for a moment and sent together, and each answer (or "none") is kept for the session. */
  const brandCache = new Map(), brandPending = new Set(), brandListeners = new Map();
  let brandTimer = 0;
  const flushBranding = () => {
    brandTimer = 0;
    const ids = [...brandPending].slice(0, 60);
    ids.forEach(id => brandPending.delete(id));
    if (brandPending.size) brandTimer = setTimeout(flushBranding, 0);
    if (!ids.length) return;
    api().branding(ids).then(r => r.branding || {}).catch(() => ({})).then(found => ids.forEach(id => {
      brandCache.set(id, found[id] || null);
      (brandListeners.get(id) || new Set()).forEach(listener => listener(found[id] || null));
    }));
  };
  function useBranding(id, enabled) {
    const [value, setValue] = useState(() => brandCache.get(id) || null);
    useEffect(() => {
      if (!enabled || !id) return undefined;
      if (brandCache.has(id)) { setValue(brandCache.get(id)); return undefined; }
      const listeners = brandListeners.get(id) || new Set();
      listeners.add(setValue); brandListeners.set(id, listeners);
      brandPending.add(id);
      if (!brandTimer) brandTimer = setTimeout(flushBranding, 60);
      return () => { listeners.delete(setValue); };
    }, [id, enabled]);
    return enabled ? value : null;
  }
  /* Liked videos, kept by Vellum (newest first). They are not sent to the YouTube account. */
  let likedList = store.get('liked', []);
  const likedListeners = new Set();
  function toggleLike(video) {
    likedList = likedList.some(v => v.id === video.id) ? likedList.filter(v => v.id !== video.id) : [{...video, liked_at: Date.now()}, ...likedList].slice(0, 1000);
    store.set('liked', likedList);
    likedListeners.forEach(listener => listener(likedList));
  }
  function useLikedList() {
    const [list, setList] = useState(likedList);
    useEffect(() => { likedListeners.add(setList); setList(likedList); return () => likedListeners.delete(setList); }, []);
    return list;
  }
  function useLiked() {
    const list = useLikedList();
    return useMemo(() => new Set(list.map(v => v.id)), [list]);
  }

  /* The channel (icon, name, id) of a video listed without one, as in the watch history. Asked together, like DeArrow's. */
  const iconCache = new Map(), iconPending = new Set(), iconListeners = new Map();
  let iconTimer = 0;
  const flushIcons = () => {
    const ids = [...iconPending].slice(0, 24);
    ids.forEach(id => iconPending.delete(id));
    iconTimer = iconPending.size ? setTimeout(flushIcons, 0) : 0;
    if (!ids.length) return;
    api().channelIcons(ids).then(r => r.channels || {}).catch(() => ({})).then(found => ids.forEach(id => {
      // Only answers are kept, so one that failed is asked again next time.
      if (found[id]) iconCache.set(id, found[id]);
      (iconListeners.get(id) || new Set()).forEach(listener => listener(found[id] || null));
    }));
  };
  function useChannelOf(id, needed) {
    const [value, setValue] = useState(() => iconCache.get(id) || null);
    useEffect(() => {
      if (!needed || !id) return undefined;
      if (iconCache.has(id)) { setValue(iconCache.get(id)); return undefined; }
      const listeners = iconListeners.get(id) || new Set();
      listeners.add(setValue); iconListeners.set(id, listeners);
      iconPending.add(id);
      if (!iconTimer) iconTimer = setTimeout(flushIcons, 60);
      return () => { listeners.delete(setValue); };
    }, [id, needed]);
    return needed ? value : null;
  }
  /* A thumbnail that falls back to YouTube's own when DeArrow's is not ready. */
  function Thumb({src, fallback}) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);
    return <img src={failed || !src ? fallback : src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => !failed && setFailed(true)}/>;
  }

  function Avatar({src, name, size = 36}) {
    const [failed, setFailed] = useState(false);
    useEffect(() => setFailed(false), [src]);
    if (!src || failed) return <span className="yt-avatar yt-avatar-letter" style={{width:size,height:size}} aria-hidden="true">{(name || '?').trim().charAt(0).toUpperCase()}</span>;
    return <img className="yt-avatar" src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
  }

  /* Seek-bar hover preview: one frame from the storyboard sprite sheets. */
  function Storyboard({board, time}) {
    if (!board) return null;
    const index = Math.min(board.count - 1, Math.floor(time * 1000 / board.interval_ms));
    const perSheet = board.cols * board.rows, sheet = Math.floor(index / perSheet), cell = index % perSheet;
    return <div className="yt-sb-frame" style={{width:board.width, height:board.height,
      backgroundImage:'url("' + board.url.replace('$M', sheet) + '")',
      backgroundPosition:(-(cell % board.cols) * board.width) + 'px ' + (-Math.floor(cell / board.cols) * board.height) + 'px'}}/>;
  }

  /* The seek bar: chapter segments, buffered and played fill, hover preview, drag to scrub. */
  function SeekBar({duration, time, buffered, chapters, storyboard, marks, onSeek, onScrub, live = false}) {
    // A live stream's bar spans what can be rewound; times read as how far behind live.
    const label = t => live ? (duration - t < 1 ? 'Live' : '-' + clock(duration - t)) : clock(t);
    const bar = useRef(null);
    const [hover, setHover] = useState(null);
    const [drag, setDrag] = useState(null);
    const at = event => {
      const rect = bar.current.getBoundingClientRect();
      const fraction = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      return {x: event.clientX - rect.left, width: rect.width, t: fraction * duration};
    };
    const segments = useMemo(() => {
      const list = chapters && chapters.length > 1 ? chapters : [{start:0, title:''}];
      return list.map((c, i) => ({...c, end: i + 1 < list.length ? list[i + 1].start : duration}));
    }, [chapters, duration]);
    const shown = drag ? drag.t : time;
    const preview = drag || hover;
    const previewChapter = preview && chapterAt(chapters, preview.t);
    const previewWidth = storyboard ? storyboard.width : 0;
    return (
      <div className={'yt-seek' + (drag ? ' dragging' : '')} ref={bar} role="slider" tabIndex={-1} aria-label={window.VellumI18n.t("Seek")}
        aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(shown)} aria-valuetext={live ? label(shown) : clock(shown) + ' of ' + clock(duration)}
        onPointerMove={event => { const p = at(event); setHover(p); if (drag) { setDrag(p); onScrub(p.t); } }}
        onPointerLeave={() => setHover(null)}
        onPointerDown={event => { if (event.button !== 0) return; event.currentTarget.setPointerCapture(event.pointerId); const p = at(event); setDrag(p); onScrub(p.t); }}
        onPointerUp={event => { if (!drag) return; const p = at(event); setDrag(null); onScrub(null); onSeek(p.t); }}
        onPointerCancel={() => { setDrag(null); onScrub(null); }}>
        <div className="yt-seek-track">
          {segments.map(s => {
            const span = Math.max(0.001, s.end - s.start), fill = v => Math.min(1, Math.max(0, (v - s.start) / span));
            const hovered = preview && preview.t >= s.start && preview.t < s.end;
            return (
              <div key={s.start} className={'yt-seek-seg' + (hovered ? ' hovered' : '')} style={{flexGrow: span}}>
                <i className="yt-seek-buffer" style={{transform:'scaleX(' + fill(buffered) + ')'}}/>
                {preview && <i className="yt-seek-hover" style={{transform:'scaleX(' + fill(preview.t) + ')'}}/>}
                <i className="yt-seek-play" style={{transform:'scaleX(' + fill(shown) + ')'}}/>
              </div>
            );
          })}
        </div>
        {marks && marks.length > 0 && duration > 0 && <div className="yt-sb-layer" aria-hidden="true">
          {marks.map(m => m.action === 'poi'
            ? <i key={m.uuid} className="yt-sb-poi" style={{left: (m.start / duration * 100) + '%', background: m.color}} title={m.label}/>
            : <i key={m.uuid} style={{left: (m.start / duration * 100) + '%', width: (Math.max(0.2, (Math.min(m.end, duration) - m.start) / duration * 100)) + '%', background: m.color}}/>)}
        </div>}
        <i className="yt-seek-knob" style={{left: (duration ? shown / duration * 100 : 0) + '%'}}/>
        {preview && (
          <div className="yt-seek-preview" style={{left: Math.min(Math.max(preview.x, previewWidth / 2 + 4), preview.width - previewWidth / 2 - 4)}}>
            <Storyboard board={storyboard} time={preview.t}/>
            {previewChapter && previewChapter.title && <div className="yt-seek-chapter">{previewChapter.title}</div>}
            {marks && (m => m && <div className="yt-seek-chapter yt-seek-sb"><i style={{background: m.color}}/>{m.label}</div>)(marks.find(m => m.action !== 'poi' && preview.t >= m.start && preview.t < m.end))}
            <div className="yt-seek-time">{label(preview.t)}</div>
          </div>
        )}
      </div>
    );
  }

  function SettingsMenu({panel, setPanel, rate, setRate, levels, level, autoHeight, setLevel, captions, caption, setCaption, audios, audio, setAudio}) {
    const qualityLabel = level < 0 ? 'Auto' + (autoHeight ? ' (' + autoHeight + 'p)' : '') : (levels.find(l => l.index === level) || {}).label;
    const audioLabel = (audios.find(a => a.id === audio) || {}).label || '';
    const captionLabel = caption < 0 ? 'Off' : (captions[caption] || {}).label;
    const head = title => <button type="button" className="yt-menu-head" onClick={() => setPanel('main')}>{Icon.back}<span>{title}</span></button>;
    const option = (key, label, selected, onPick) => <button type="button" key={key} role="menuitemradio" aria-checked={selected} className={'yt-menu-item' + (selected ? ' selected' : '')} onClick={() => { onPick(); setPanel(null); }}><span className="yt-menu-tick">{selected ? '✓' : ''}</span><span>{label}</span></button>;
    return (
      <div className="yt-menu" role="menu" onClick={event => event.stopPropagation()}>
        {panel === 'main' && (
          <React.Fragment>
            {audios.length > 1 && <button type="button" className="yt-menu-row" onClick={() => setPanel('audio')}><span><T>Audio track</T></span><span className="yt-menu-value">{audioLabel}{Icon.next}</span></button>}
            {captions.length > 0 && <button type="button" className="yt-menu-row" onClick={() => setPanel('captions')}><span><T>Subtitles/CC</T></span><span className="yt-menu-value">{captionLabel}{Icon.next}</span></button>}
            <button type="button" className="yt-menu-row" onClick={() => setPanel('speed')}><span><T>Playback speed</T></span><span className="yt-menu-value">{rate === 1 ? 'Normal' : rate}{Icon.next}</span></button>
            {levels.length > 0 && <button type="button" className="yt-menu-row" onClick={() => setPanel('quality')}><span><T>Quality</T></span><span className="yt-menu-value">{qualityLabel}{Icon.next}</span></button>}
          </React.Fragment>
        )}
        {panel === 'speed' && <React.Fragment>{head('Playback speed')}{SPEEDS.map(s => option(s, s === 1 ? 'Normal' : String(s), rate === s, () => setRate(s)))}</React.Fragment>}
        {panel === 'quality' && <React.Fragment>{head('Quality')}{levels.map(l => option(l.index, l.label, level === l.index, () => setLevel(l.index)))}{option(-1, 'Auto' + (autoHeight ? ' (' + autoHeight + 'p)' : ''), level < 0, () => setLevel(-1))}</React.Fragment>}
        {panel === 'audio' && <React.Fragment>{head('Audio track')}{audios.map(a => option(a.id, a.label, audio === a.id, () => setAudio(a.id)))}</React.Fragment>}
        {panel === 'captions' && <React.Fragment>{head('Subtitles/CC')}{option(-1, 'Off', caption < 0, () => setCaption(-1))}{captions.map((c, i) => option(i, c.label, caption === i, () => setCaption(i)))}</React.Fragment>}
      </div>
    );
  }

  /* The player: hls.js in a <video>, with YouTube's controls, menus and keyboard shortcuts. */
  const Player = forwardRef(function Player({playback, chapters, startAt, hold, theater, onTheater, onFail, onHealthy, onReport, onEnded, onNext, nextTitle,
    autoplay, onAutoplay, mini, onMini, segments = [], videoId = ''}, ref) {
    const active = useContext(PageActive);
    const shell = useRef(null);
    const videoRef = useRef(null);
    const hlsRef = useRef(null);
    const hideTimer = useRef(0);
    const [playing, setPlaying] = useState(false);
    const [waiting, setWaiting] = useState(true);
    const [time, setTime] = useState(startAt || 0);
    const [duration, setDuration] = useState(playback.length_seconds || 0);
    const [buffered, setBuffered] = useState(0);
    const [volume, setVolume] = useState(() => store.get('volume', 1));
    const [muted, setMuted] = useState(() => store.get('muted', false));
    const [rate, setRateState] = useState(1);
    const [levels, setLevels] = useState([]);
    const [level, setLevelState] = useState(-1);
    const [autoHeight, setAutoHeight] = useState(0);
    const [audios, setAudios] = useState([]);
    const [audio, setAudioState] = useState(-1);
    const [caption, setCaptionState] = useState(() => store.get('captions', false) && playback.captions.length ? 0 : -1);
    const [panel, setPanel] = useState(null);
    const [scrub, setScrub] = useState(null);
    const [idle, setIdle] = useState(false);
    const [fullscreen, setFullscreen] = useState(false);
    const [flash, setFlash] = useState(null);
    // Live: the part of the stream that can be rewound ({start, end} in video time).
    const [win, setWin] = useState(null);
    // Right-click menu, loop, "Stats for nerds" and a short note after copying.
    const [ctx, setCtx] = useState(null);
    const [loop, setLoop] = useState(false);
    const [stats, setStats] = useState(false);
    const [note, setNote] = useState(null);

    // A stream that cannot be played is handed back once, with where it was, for another to be tried.
    const failRef = useRef(null);
    failRef.current = onFail;
    const healthyRef = useRef(null);
    healthyRef.current = onHealthy;
    const failed = useRef(false);
    const fail = message => {
      if (failed.current) return;
      failed.current = true;
      const v = videoRef.current;
      failRef.current(message, v && v.currentTime > 0 ? v.currentTime : startAt || 0);
    };
    // Nothing played for STALL seconds although it should be: the stream is stuck.
    useEffect(() => {
      let last = -1, stuck = 0, good = 0;
      const timer = setInterval(() => {
        const v = videoRef.current;
        if (!v) return;
        const loading = v.readyState < 3;
        if ((v.paused && v.readyState >= 2) || v.ended || v.seeking && v.readyState >= 2) { stuck = 0; last = v.currentTime; return; }
        if (v.currentTime !== last && !v.paused) { last = v.currentTime; stuck = 0; if (++good === 8) healthyRef.current(); return; }
        if (!navigator.onLine) { stuck = 0; return; }
        if (loading && ++stuck >= 15) fail('The video stopped loading.');
      }, 1000);
      return () => clearInterval(timer);
    }, []);
    useEffect(() => {
      const video = videoRef.current;
      let hls = null, restarts = 0, recoveries = 0;
      if (window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls({enableWorker:true, startLevel:-1, capLevelToPlayerSize:true, maxBufferLength:30, maxMaxBufferLength:90,
          startPosition: startAt > 0 ? startAt : -1});
        hlsRef.current = hls;
        hls.on(window.Hls.Events.MANIFEST_PARSED, (_, data) => {
          const seen = new Set();
          setLevels(data.levels.map((l, index) => ({index, height:l.height, fps:l.frameRate, label: l.height + 'p' + ((l.frameRate || 0) > 49 ? '60' : '')}))
            .sort((a, b) => b.height - a.height || (b.fps || 0) - (a.fps || 0)).filter(l => !seen.has(l.label) && seen.add(l.label)));
        });
        // Dubbed videos carry one audio rendition per language; the backend marks the original as default.
        const readAudio = () => {
          setAudios(hls.audioTracks.map(t => ({id:t.id, label: String(t.name || t.lang || 'Track ' + (t.id + 1)).replace(/\s+-\s+original$/i, ' (original)').replace(/\s+-\s+dubbed$/i, '')})));
          setAudioState(hls.audioTrack);
        };
        hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, readAudio);
        hls.on(window.Hls.Events.AUDIO_TRACK_SWITCHED, readAudio);
        hls.on(window.Hls.Events.LEVEL_SWITCHED, (_, data) => { const l = hls.levels[data.level]; setAutoHeight(l ? l.height : 0); });
        hls.on(window.Hls.Events.ERROR, (_, data) => {
          // An audio track that is not there keeps hls.js waiting without ever calling it fatal.
          if (data.details === 'audioTrackLoadError' && data.response && data.response.code >= 400 && data.response.code < 500) { fail('YouTube would not send this video.'); return; }
          if (!data.fatal) return;
          // A lost segment is asked for again; a missing playlist never comes back, so another stream is needed.
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && data.frag && restarts < 2) { restarts += 1; hls.startLoad(); }
          else if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && !navigator.onLine) window.addEventListener('online', () => fail('The connection was lost.'), {once: true});
          else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && recoveries < 2) { recoveries += 1; hls.recoverMediaError(); }
          else fail('YouTube would not send this video.');
        });
        hls.on(window.Hls.Events.FRAG_BUFFERED, () => { restarts = 0; });
        hls.loadSource(playback.hls);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = playback.hls;
        if (startAt > 0) video.addEventListener('loadedmetadata', () => { video.currentTime = startAt; }, {once:true});
      } else { fail('This app cannot play HLS video.'); return undefined; }
      video.volume = volume; video.muted = muted;
      if (!hold) video.play().catch(() => {});
      return () => { hlsRef.current = null; if (hls) hls.destroy(); video.removeAttribute('src'); video.load(); };
    }, [playback.hls]);

    // Captions: one <track> per language; only the chosen one shows.
    useEffect(() => {
      const tracks = videoRef.current ? videoRef.current.textTracks : [];
      for (let i = 0; i < tracks.length; i++) tracks[i].mode = i === caption ? 'showing' : 'disabled';
      const track = caption >= 0 ? tracks[caption] : null;
      if (!track) return undefined;
      // Captions sit above the control bar, centred. YouTube's own files pin every line to the
      // left edge (align:start position:0%), so each cue is placed as soon as it is loaded.
      const placed = new WeakSet();
      const place = () => { for (const cue of Array.from(track.cues || [])) {
        if (placed.has(cue)) continue;
        placed.add(cue);
        cue.align = 'center'; cue.position = 'auto'; cue.size = 100;
        if (cue.line === 'auto') { cue.snapToLines = true; cue.line = -4; }
      } };
      const element = Array.from(videoRef.current.querySelectorAll('track')).find(node => node.track === track);
      track.addEventListener('cuechange', place);
      if (element) element.addEventListener('load', place);
      place();
      return () => { track.removeEventListener('cuechange', place); if (element) element.removeEventListener('load', place); };
    }, [caption, playback.hls]);

    // onReport is a new function on every render (several a second while playing); a ref keeps
    // `report` stable so the 5-second timer below is not restarted before it ever fires.
    const onReportRef = useRef(onReport);
    onReportRef.current = onReport;
    const report = useCallback((extra = {}) => {
      const video = videoRef.current;
      if (!video) return;
      onReportRef.current({seconds: video.currentTime || 0, duration: isFinite(video.duration) ? video.duration : 0, paused: video.paused,
        rate: video.playbackRate, ...extra});
    }, []);
    useEffect(() => {
      if (!playing) return undefined;
      const timer = setInterval(() => report(), 5000);
      return () => clearInterval(timer);
    }, [playing, report]);
    useEffect(() => () => report(), []);

    // SponsorBlock: segments set to skip are jumped over once (with Undo); the rest offer a Skip button.
    const segRef = useRef(segments);
    segRef.current = segments;
    const skipped = useRef(new Set());
    const sbMuted = useRef(false);
    const [skipNote, setSkipNote] = useState(null);
    const [offer, setOffer] = useState(null);
    useEffect(() => { skipped.current = new Set(); setSkipNote(null); setOffer(null); }, [playback.hls]);
    useEffect(() => {
      if (!skipNote) return undefined;
      const timer = setTimeout(() => setSkipNote(null), 5000);
      return () => clearTimeout(timer);
    }, [skipNote]);
    const sponsorCheck = t => {
      const v = videoRef.current;
      if (!v || !segRef.current.length) return;
      let offered = null, muting = false;
      for (const s of segRef.current) {
        if (s.action === 'poi') { if (!offered && t < s.start - 2 && t < 30) offered = {...s, poi: true}; continue; }
        if (s.action === 'full' || t < s.start || t >= s.end - 0.3) continue;
        if (s.action === 'mute') { if (s.mode === 'skip') muting = true; continue; }
        if (s.mode === 'skip' && !skipped.current.has(s.uuid)) {
          skipped.current.add(s.uuid);
          v.currentTime = s.end;
          setSkipNote({segment: s, from: t});
          setOffer(null);
          return;
        }
        if (!offered) offered = s;
      }
      if (muting !== sbMuted.current) { sbMuted.current = muting; v.muted = muting || muted; }
      setOffer(current => current && offered && current.uuid === offered.uuid ? current : offered);
    };

    const showFlash = kind => { setFlash({kind, at: Date.now()}); };
    const toggle = () => { const v = videoRef.current; if (!v) return; if (v.paused || v.ended) { v.play().catch(() => {}); showFlash('play'); } else { v.pause(); showFlash('pause'); } };
    const seek = t => {
      const v = videoRef.current; if (!v) return;
      const s = v.seekable, end = isFinite(v.duration) ? v.duration : s.length ? s.end(s.length - 1) : duration;
      const low = !isFinite(v.duration) && s.length ? s.start(0) : 0;
      v.currentTime = Math.max(low, Math.min(isFinite(end) && end ? end - 0.1 : t, t)); setTime(v.currentTime);
    };
    // Where live is: hls.js's sync point (a few segments back from the newest), else the end of what can be played.
    const liveEdge = () => {
      const v = videoRef.current, hls = hlsRef.current;
      if (hls && hls.liveSyncPosition) return hls.liveSyncPosition;
      return v && v.seekable.length ? Math.max(0, v.seekable.end(v.seekable.length - 1) - 3) : null;
    };
    const goLive = () => { const v = videoRef.current, t = liveEdge(); if (!v || t == null) return; v.currentTime = t; setTime(t); v.play().catch(() => {}); };
    const readWindow = v => {
      const s = v.seekable;
      if (!s.length) return;
      const next = {start: s.start(0), end: s.end(s.length - 1)};
      setWin(was => was && Math.abs(was.start - next.start) < 1 && Math.abs(was.end - next.end) < 1 ? was : next);
    };
    const copy = (text, message) => {
      (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => setNote({text: message, at: Date.now()}))
        .catch(() => setNote({text: 'Could not copy', at: Date.now()}));
    };
    const toggleLoop = () => { const v = videoRef.current, on = !loop; if (v) v.loop = on; setLoop(on); };
    const setRate = r => { const v = videoRef.current; if (v) v.playbackRate = r; setRateState(r); };
    const setLevel = index => { const hls = hlsRef.current; if (hls) hls.currentLevel = index; setLevelState(index); };
    const setAudio = id => { if (hlsRef.current) hlsRef.current.audioTrack = id; setAudioState(id); };
    const setCaption = index => { setCaptionState(index); store.set('captions', index >= 0); };
    const setVol = value => { const v = videoRef.current; const next = Math.max(0, Math.min(1, value)); if (v) { v.volume = next; v.muted = next === 0; } setVolume(next); setMuted(next === 0); store.set('volume', next); store.set('muted', next === 0); };
    const toggleMute = () => { const v = videoRef.current; const next = !muted; if (v) v.muted = next; setMuted(next); store.set('muted', next); if (!next && volume === 0) setVol(0.5); };
    const toggleFullscreen = () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else if (shell.current) shell.current.requestFullscreen().catch(() => {}); };

    useImperativeHandle(ref, () => ({
      play: () => { const v = videoRef.current; if (v) v.play().catch(() => {}); },
      pause: () => { const v = videoRef.current; if (v) v.pause(); },
      time: () => videoRef.current ? videoRef.current.currentTime : 0,
      paused: () => !videoRef.current || videoRef.current.paused,
      seek, setRate,
    }), [duration]);

    useEffect(() => {
      const onChange = () => setFullscreen(document.fullscreenElement === shell.current);
      document.addEventListener('fullscreenchange', onChange);
      return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    // YouTube's keyboard shortcuts, active while the watch page is open.
    useEffect(() => {
      if (!active) return undefined;
      const onKey = event => {
        if (event.ctrlKey || event.metaKey || event.altKey || editable(event.target)) return;
        const v = videoRef.current;
        if (!v) return;
        const key = event.key;
        // In the miniplayer the page underneath scrolls with the arrows and space; only these stay.
        if (mini && !['k', 'K', 'm', 'M', 'i', 'I', 'N'].includes(key)) return;
        if (key === 'N' && event.shiftKey) { if (onNext) { event.preventDefault(); onNext(); } return; }
        if ((key === 'i' || key === 'I') && onMini && !event.shiftKey) { event.preventDefault(); onMini(!mini); return; }
        const step = seconds => { seek(v.currentTime + seconds); showFlash(seconds > 0 ? 'fwd' : 'rew'); };
        let handled = true;
        if (key === ' ' || key === 'k' || key === 'K') { if (event.target && event.target.tagName === 'BUTTON' && key === ' ') return; toggle(); }
        else if (key === 'j' || key === 'J') step(-10);
        else if (key === 'l' || key === 'L') step(10);
        else if (key === 'ArrowLeft') step(-5);
        else if (key === 'ArrowRight') step(5);
        else if (key === 'ArrowUp') setVol(volume + 0.05);
        else if (key === 'ArrowDown') setVol(volume - 0.05);
        else if (key === 'm' || key === 'M') toggleMute();
        else if (key === 'f' || key === 'F') toggleFullscreen();
        else if (key === 't' || key === 'T') onTheater(!theater);
        else if ((key === 'c' || key === 'C') && playback.captions.length) setCaption(caption >= 0 ? -1 : 0);
        else if (key === 'Home') seek(0);
        else if (key === 'End') { if (live) goLive(); else seek(duration); }
        else if (key === '>' || (key === '.' && event.shiftKey)) setRate(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(rate) + 1)] || 1);
        else if (key === '<' || (key === ',' && event.shiftKey)) setRate(SPEEDS[Math.max(0, SPEEDS.indexOf(rate) - 1)] || 1);
        else if (key === '.' && v.paused) seek(v.currentTime + 1 / 30);
        else if (key === ',' && v.paused) seek(v.currentTime - 1 / 30);
        else if (/^[0-9]$/.test(key) && live && win) seek(win.start + (win.end - win.start) * Number(key) / 10);
        else if (/^[0-9]$/.test(key) && duration && isFinite(duration)) seek(duration * Number(key) / 10);
        else handled = false;
        if (handled) { event.preventDefault(); wake(); }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    });

    const wake = () => {
      setIdle(false);
      clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setIdle(true), 3000);
    };
    useEffect(() => () => clearTimeout(hideTimer.current), []);
    useEffect(() => {
      if (!panel) return undefined;
      const close = () => setPanel(null);
      const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); setPanel(null); } };
      window.addEventListener('click', close);
      // On keyup: the page's Escape (on keydown) still sees the menu open and leaves the video alone.
      window.addEventListener('keyup', onKey);
      return () => { window.removeEventListener('click', close); window.removeEventListener('keyup', onKey); };
    }, [panel]);
    useEffect(() => {
      if (!ctx) return undefined;
      const close = () => setCtx(null);
      const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); setCtx(null); } };
      window.addEventListener('click', close); window.addEventListener('blur', close); window.addEventListener('keyup', onKey);
      document.addEventListener('scroll', close, true);
      return () => { window.removeEventListener('click', close); window.removeEventListener('blur', close); window.removeEventListener('keyup', onKey); document.removeEventListener('scroll', close, true); };
    }, [ctx]);
    useEffect(() => {
      if (!note) return undefined;
      const timer = setTimeout(() => setNote(null), 2000);
      return () => clearTimeout(timer);
    }, [note]);
    // Stats for nerds, read once a second while shown.
    const [, setTick] = useState(0);
    useEffect(() => {
      if (!stats) return undefined;
      const timer = setInterval(() => setTick(n => n + 1), 1000);
      return () => clearInterval(timer);
    }, [stats]);

    const live = playback.is_live || !isFinite(duration);
    const current = scrub !== null ? scrub : time;
    const edge = live ? liveEdge() : null;
    // At the live edge (YouTube's red dot) unless clearly behind it.
    const atLive = !live || edge == null || edge - time < 6;
    const chapter = chapterAt(chapters, current);
    const hidden = idle && playing && !panel && scrub === null;
    const events = {
      onPlay: () => { setPlaying(true); report({paused: false}); }, onPause: () => { setPlaying(false); report({paused:true}); },
      onWaiting: () => setWaiting(true), onPlaying: () => setWaiting(false), onCanPlay: () => setWaiting(false),
      onTimeUpdate: event => { const t = event.currentTarget.currentTime; setTime(t); sponsorCheck(t); if (live) readWindow(event.currentTarget); },
      onDurationChange: event => { const d = event.currentTarget.duration; if (isFinite(d) && d > 0) setDuration(d); else if (d === Infinity) setDuration(Infinity); },
      onProgress: event => { const b = event.currentTarget.buffered, t = event.currentTarget.currentTime; for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) { setBuffered(b.end(i)); return; } },
      onRateChange: event => setRateState(event.currentTarget.playbackRate),
      onEnded: () => { setPlaying(false); report({paused:true}); if (onEnded) onEnded(); },
    };
    const openMenu = event => {
      if (event.target.closest('.yt-menu')) return;
      event.preventDefault(); event.stopPropagation();
      setPanel(null);
      const rect = shell.current.getBoundingClientRect(), rows = live ? 3 : 5;
      const x = event.clientX - rect.left, y = event.clientY - rect.top, h = rows * 40 + 16;
      setCtx({left: Math.max(4, Math.min(x, rect.width - 264)), top: Math.max(4, Math.min(y, rect.height - h - 4))});
    };
    const url = 'https://youtu.be/' + videoId;
    const nerd = () => {
      const v = videoRef.current, hls = hlsRef.current;
      if (!v) return [];
      const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
      const lv = hls && hls.levels && hls.levels[hls.currentLevel];
      const rows = [['Video ID', videoId], ['Viewport / Frames', Math.round(v.clientWidth) + 'x' + Math.round(v.clientHeight) + (q ? ' / ' + q.droppedVideoFrames + ' dropped of ' + q.totalVideoFrames : '')],
        ['Current / Optimal Res', v.videoWidth + 'x' + v.videoHeight + (lv ? ' / ' + lv.width + 'x' + lv.height : '')],
        ['Volume', Math.round((muted ? 0 : volume) * 100) + '%'], ['Speed', rate + 'x'],
        ['Connection Speed', hls && hls.bandwidthEstimate ? Math.round(hls.bandwidthEstimate / 1000).toLocaleString() + ' Kbps' : '—'],
        ['Buffer Health', Math.max(0, buffered - v.currentTime).toFixed(2) + ' s']];
      if (live && edge != null) rows.push(['Live Latency', Math.max(0, (win ? win.end : edge) - v.currentTime).toFixed(2) + ' s']);
      return rows;
    };
    return (
      <div ref={shell} className={'yt-player' + (hidden ? ' yt-idle' : '') + (fullscreen ? ' yt-fullscreen' : '')} onMouseMove={wake} onMouseLeave={() => playing && setIdle(true)} onContextMenu={openMenu}>
        <video ref={videoRef} className="yt-video" playsInline autoPlay={!hold} crossOrigin="anonymous" poster={playback.thumbnail} aria-label={playback.title}
          onClick={() => { if (panel) setPanel(null); else toggle(); }} onDoubleClick={toggleFullscreen} {...events}>
          {playback.captions.map(track => <track key={track.src} kind="subtitles" src={track.src} srcLang={track.lang} label={track.label}/>)}
        </video>
        {waiting && <div className="yt-spinner" aria-label={window.VellumI18n.t("Loading")}/>}
        {note && <div key={note.at} className="yt-player-note" role="status">{note.text}</div>}
        {stats && <div className="yt-nerds" onClick={event => event.stopPropagation()}>
          <button type="button" className="yt-nerds-close" aria-label={window.VellumI18n.t("Close stats")} onClick={() => setStats(false)}><T>[x]</T></button>
          {nerd().map(([k, v]) => <div key={k}><b>{k}</b><span>{v}</span></div>)}
        </div>}
        {ctx && <div className="yt-menu yt-ctxmenu" role="menu" style={ctx} onClick={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
          {!live && <button type="button" role="menuitemcheckbox" aria-checked={loop} className="yt-menu-row" onClick={() => { toggleLoop(); setCtx(null); }}><span><T>Loop</T></span><span className={'yt-ctx-check' + (loop ? ' on' : '')} aria-hidden="true"/></button>}
          <button type="button" role="menuitem" className="yt-menu-row" onClick={() => { copy(url, 'Link copied'); setCtx(null); }}><span><T>Copy video URL</T></span></button>
          {!live && <button type="button" role="menuitem" className="yt-menu-row" onClick={() => { const v = videoRef.current; copy(url + '?t=' + Math.floor(v ? v.currentTime : time), 'Link copied'); setCtx(null); }}><span><T>Copy video URL at current time</T></span></button>}
          <button type="button" role="menuitem" className="yt-menu-row" onClick={() => { copy('<iframe width="560" height="315" src="https://www.youtube.com/embed/' + videoId + '" title="' + String(playback.title || '').replace(/"/g, '&quot;') + '" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>', 'Embed code copied'); setCtx(null); }}><span><T>Copy embed code</T></span></button>
          <button type="button" role="menuitemcheckbox" aria-checked={stats} className="yt-menu-row" onClick={() => { setStats(!stats); setCtx(null); }}><span><T>Stats for nerds</T></span></button>
        </div>}
        {skipNote && <div className="yt-sb-note" role="status"><span><T>Skipped</T> {skipNote.segment.label.toLowerCase()}</span>
          <button type="button" onClick={event => { event.stopPropagation(); seek(skipNote.from); setSkipNote(null); }}><T>Undo</T></button></div>}
        {!skipNote && offer && !mini && <button type="button" className="yt-sb-skip" onClick={event => { event.stopPropagation(); seek(offer.poi ? offer.start : offer.end); setOffer(null); }}>
          <i style={{background: offer.color}}/><span>{offer.poi ? 'Skip to highlight' : 'Skip ' + offer.label.toLowerCase()}</span>{Icon.skip}</button>}
        {flash && <div key={flash.at} className={'yt-flash yt-flash-' + flash.kind} aria-hidden="true">{flash.kind === 'pause' ? Icon.pause : flash.kind === 'play' ? Icon.play : flash.kind === 'fwd' ? '+5' : '−5'}</div>}
        <div className="yt-controls" onClick={event => event.stopPropagation()}>
          {!live && duration > 0 && <SeekBar duration={duration} time={time} buffered={buffered} chapters={chapters} storyboard={playback.storyboard} marks={segments} onSeek={seek} onScrub={setScrub}/>}
          {live && win && win.end - win.start > 1 && <SeekBar live duration={win.end - win.start} time={atLive ? win.end - win.start : Math.max(0, Math.min(time, win.end) - win.start)} buffered={Math.max(0, buffered - win.start)}
            chapters={[]} storyboard={null} marks={[]} onSeek={t => seek(win.start + t)} onScrub={t => setScrub(t == null ? null : win.start + t)}/>}
          <div className="yt-control-row">
            <button type="button" className="yt-ctl" aria-label={playing ? 'Pause (k)' : 'Play (k)'} title={playing ? 'Pause (k)' : 'Play (k)'} onClick={toggle}>{playing ? Icon.pause : Icon.play}</button>
            {onNext && <button type="button" className="yt-ctl yt-ctl-next" aria-label={window.VellumI18n.t("Next (SHIFT+n)")} title={nextTitle ? 'Next: ' + nextTitle + ' (SHIFT+n)' : 'Next (SHIFT+n)'} onClick={onNext}>{Icon.skip}</button>}
            <div className="yt-volume">
              <button type="button" className="yt-ctl" aria-label={muted ? 'Unmute (m)' : 'Mute (m)'} title={muted ? 'Unmute (m)' : 'Mute (m)'} onClick={toggleMute}>{muted || volume === 0 ? Icon.muted : Icon.volume}</button>
              <input type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} aria-label={window.VellumI18n.t("Volume")} onChange={event => setVol(Number(event.target.value))}/>
            </div>
            <div className={'yt-time' + (live ? ' yt-time-live' : '')}>{live
              ? <button type="button" className={'yt-live-btn' + (atLive ? ' on' : '')} aria-label={atLive ? 'Watching live' : 'Skip ahead to live broadcast'} title={atLive ? 'Live' : 'Skip ahead to live broadcast (End)'} onClick={goLive}><T>LIVE</T></button>
              : <span>{clock(current)} / {clock(duration)}</span>}</div>
            {chapter && chapter.title && <div className="yt-chapter-label" title={chapter.title}>• {chapter.title}</div>}
            <div className="yt-control-spacer"/>
            {onAutoplay && <button type="button" role="switch" aria-checked={!!autoplay} className={'yt-ctl yt-autoplay' + (autoplay ? ' on' : '')} aria-label={autoplay ? 'Autoplay is on' : 'Autoplay is off'} title={autoplay ? 'Autoplay is on' : 'Autoplay is off'} onClick={() => onAutoplay(!autoplay)}><span className="yt-autoplay-track"><span className="yt-autoplay-knob">{autoplay ? Icon.play : Icon.pause}</span></span></button>}
            {playback.captions.length > 0 && <button type="button" className={'yt-ctl' + (caption >= 0 ? ' yt-ctl-on' : '')} aria-pressed={caption >= 0} aria-label={window.VellumI18n.t("Subtitles/closed captions (c)")} title={window.VellumI18n.t("Subtitles/closed captions (c)")} onClick={() => setCaption(caption >= 0 ? -1 : 0)}>{Icon.cc}</button>}
            <div className="yt-menu-anchor">
              <button type="button" className={'yt-ctl yt-gear' + (panel ? ' open' : '')} aria-label={window.VellumI18n.t("Settings")} title={window.VellumI18n.t("Settings")} aria-haspopup="menu" aria-expanded={!!panel} onClick={event => { event.stopPropagation(); setPanel(panel ? null : 'main'); }}>{Icon.gear}</button>
              {panel && <SettingsMenu panel={panel} setPanel={setPanel} rate={rate} setRate={setRate} levels={levels} level={level} autoHeight={autoHeight} setLevel={setLevel} captions={playback.captions} caption={caption} setCaption={setCaption} audios={audios} audio={audio} setAudio={setAudio}/>}
            </div>
            {!fullscreen && onMini && <button type="button" className="yt-ctl yt-ctl-mini" aria-label={mini ? 'Expand (i)' : 'Miniplayer (i)'} title={mini ? 'Expand (i)' : 'Miniplayer (i)'} onClick={() => onMini(!mini)}>{Icon.mini}</button>}
            {!fullscreen && <button type="button" className="yt-ctl yt-ctl-theater" aria-label={theater ? 'Default view (t)' : 'Theater mode (t)'} title={theater ? 'Default view (t)' : 'Theater mode (t)'} onClick={() => onTheater(!theater)}>{Icon.theater}</button>}
            <button type="button" className="yt-ctl" aria-label={fullscreen ? 'Exit full screen (f)' : 'Full screen (f)'} title={fullscreen ? 'Exit full screen (f)' : 'Full screen (f)'} onClick={toggleFullscreen}>{fullscreen ? Icon.exitFull : Icon.full}</button>
          </div>
        </div>
      </div>
    );
  });

  /* Description text with links and clickable timestamps, as on youtube.com. */
  function RichText({text, onSeek}) {
    const parts = [];
    const pattern = /(https?:\/\/[^\s]+)|(?:^|(?<=\s))((?:\d{1,2}:)?\d{1,2}:\d{2})(?=\s|$)/gm;
    let last = 0, match;
    while ((match = pattern.exec(text))) {
      if (match.index > last) parts.push(text.slice(last, match.index));
      if (match[1]) parts.push(<a key={match.index} href={match[1]} target="_blank" rel="noreferrer noopener">{match[1].replace(/^https?:\/\//, '').slice(0, 60)}</a>);
      else {
        const pieces = match[2].split(':').map(Number);
        const seconds = pieces.reduce((acc, n) => acc * 60 + n, 0);
        parts.push(<button type="button" key={match.index} className="yt-link" onClick={() => onSeek(seconds)}>{match[2]}</button>);
      }
      last = match.index + match[0].length;
    }
    if (last < text.length) parts.push(text.slice(last));
    return parts;
  }

  function Description({details, fallback, onSeek}) {
    const [open, setOpen] = useState(false);
    const views = open ? details.views_text : (details.short_views_text ? details.short_views_text + ' views' : details.views_text);
    const date = open ? details.date_text : details.relative_date_text;
    const meta = details.title ? [views, date].filter(Boolean).join('  ') : fallback;
    return (
      <div className={'yt-description' + (open ? ' open' : '')} onClick={() => !open && setOpen(true)} role={open ? undefined : 'button'} tabIndex={open ? undefined : 0}
        onKeyDown={event => { if (!open && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setOpen(true); } }}>
        {meta && <div className="yt-description-meta">{meta}</div>}
        {details.description && <div className="yt-description-text">{open ? <RichText text={details.description} onSeek={onSeek}/> : details.description}</div>}
        {open && details.chapters && details.chapters.length > 0 && (
          <div className="yt-chapters">
            <div className="yt-chapters-head"><T>Chapters</T></div>
            <div className="yt-chapters-row">
              {details.chapters.map(c => <button type="button" key={c.start} className="yt-chapter" onClick={event => { event.stopPropagation(); onSeek(c.start); }}>
                {c.thumbnail ? <img src={c.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/> : null}
                <span className="yt-chapter-title">{c.title}</span><span className="yt-chapter-time">{clock(c.start)}</span></button>)}
            </div>
          </div>
        )}
        {details.description && <button type="button" className="yt-more" onClick={event => { event.stopPropagation(); setOpen(!open); }}>{open ? 'Show less' : '...more'}</button>}
      </div>
    );
  }

  /* Loads pages from a continuation token while a sentinel scrolls into view. */
  function usePaged(load, initialToken, deps) {
    const [items, setItems] = useState([]);
    const [token, setToken] = useState(initialToken || '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const sentinel = useRef(null);
    const loading = useRef(false);
    const fetchPage = useCallback(() => {
      if (!token || loading.current) return;
      loading.current = true; setBusy(true); setError('');
      load(token).then(page => {
        setItems(current => [...current, ...(page.comments || []).filter(c => !current.some(x => x.id === c.id))]);
        setToken(page.continuation && page.continuation !== token ? page.continuation : '');
      }).catch(err => { setError(err && err.message ? err.message : 'Could not load comments.'); setToken(''); })
        .finally(() => { loading.current = false; setBusy(false); });
    }, [token]);
    useEffect(() => { setItems([]); setToken(initialToken || ''); setError(''); }, deps);
    return {items, token, busy, error, sentinel, fetchPage};
  }

  function Comment({comment, onSeek, onChannel, reply = false}) {
    const [expanded, setExpanded] = useState(false);
    const [repliesOpen, setRepliesOpen] = useState(false);
    const long = comment.text.length > 400 || comment.text.split('\n').length > 5;
    const author = {channel_id: comment.author_id, channel_name: comment.author, channel_avatar: comment.author_avatar};
    return (
      <div className={'yt-comment' + (reply ? ' yt-comment-reply' : '')}>
        <button type="button" className="yt-comment-avatar" onClick={() => onChannel(author)} aria-label={comment.author}><Avatar src={comment.author_avatar} name={comment.author.replace(/^@/, '')} size={reply ? 24 : 40}/></button>
        <div className="yt-comment-body">
          {comment.pinned && <div className="yt-comment-pinned">📌 {comment.pinned_text || 'Pinned'}</div>}
          <div className="yt-comment-head">
            <button type="button" className={'yt-comment-author' + (comment.is_creator ? ' yt-creator' : '')} onClick={() => onChannel(author)}>{comment.author}{comment.verified && <span className="yt-verified" title={window.VellumI18n.t("Verified")}>{Icon.check}</span>}</button>
            <span className="yt-comment-time">{comment.published_text}</span>
          </div>
          <div className={'yt-comment-text' + (long && !expanded ? ' yt-clamp-4' : '')}><RichText text={comment.text} onSeek={onSeek}/></div>
          {long && <button type="button" className="yt-more" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Read more'}</button>}
          <div className="yt-comment-toolbar">
            <span className="yt-comment-likes" title={window.VellumI18n.t("Likes")}>{Icon.like}{comment.likes_text && <span>{comment.likes_text}</span>}</span>
            {comment.hearted && <span className="yt-comment-heart" title={comment.hearted_by || 'Hearted by the creator'} aria-label={comment.hearted_by || 'Hearted by the creator'}>❤</span>}
          </div>
          {comment.replies_token && <button type="button" className="yt-replies-toggle" aria-expanded={repliesOpen} onClick={() => setRepliesOpen(!repliesOpen)}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={repliesOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>
            <span>{comment.reply_count ? comment.reply_count + (comment.reply_count === '1' ? ' reply' : ' replies') : 'Replies'}</span></button>}
          {repliesOpen && <Replies token={comment.replies_token} onSeek={onSeek} onChannel={onChannel}/>}
        </div>
      </div>
    );
  }

  function Replies({token, onSeek, onChannel}) {
    const page = usePaged(t => api().comments(t), token, [token]);
    useEffect(() => { page.fetchPage(); }, [token]);
    return (
      <div className="yt-replies">
        {page.items.map(c => <Comment key={c.id} comment={c} reply onSeek={onSeek} onChannel={onChannel}/>)}
        {page.busy && <div className="yt-spinner yt-spinner-small" aria-label={window.VellumI18n.t("Loading replies")}/>}
        {!page.busy && page.token && page.items.length > 0 && <button type="button" className="yt-replies-toggle" onClick={page.fetchPage}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><span><T>Show more replies</T></span></button>}
        {page.error && <div className="yt-card-meta">{page.error}</div>}
      </div>
    );
  }

  /* Comments under the watch page: count, Top / Newest, threads that load as you scroll. */
  function Comments({details, onSeek, onChannel}) {
    const [sort, setSort] = useState('top');
    const [menu, setMenu] = useState(false);
    const sorts = details.comments_sort || {};
    const token = sort === 'newest' && sorts.newest ? sorts.newest : details.comments_token;
    const page = usePaged(t => api().comments(t), token, [token]);
    // Load as the comments come near the viewport, the way youtube.com waits until you scroll.
    useEffect(() => {
      const node = page.sentinel.current;
      if (!node || !page.token) return undefined;
      const observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting) page.fetchPage(); }, {rootMargin: '600px'});
      observer.observe(node);
      return () => observer.disconnect();
    }, [page.token, page.fetchPage]);
    useEffect(() => {
      if (!menu) return undefined;
      const close = () => setMenu(false);
      window.addEventListener('click', close);
      return () => window.removeEventListener('click', close);
    }, [menu]);
    // A live stream has its chat instead of comments, as on youtube.com.
    if (details.title && !details.comments_token && !details.is_live) return <section className="yt-comments" aria-label={window.VellumI18n.t("Comments")}><div className="yt-comments-off"><T>Comments are turned off.</T></div></section>;
    if (!details.comments_token) return null;
    return (
      <section className="yt-comments" aria-label={window.VellumI18n.t("Comments")}>
        <div className="yt-comments-head">
          <h2>{details.comments_count_text ? details.comments_count_text + ' Comments' : 'Comments'}</h2>
          {sorts.newest && <div className="yt-menu-anchor">
            <button type="button" className="yt-sort-btn" aria-haspopup="menu" aria-expanded={menu} onClick={event => { event.stopPropagation(); setMenu(!menu); }}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><span><T>Sort by</T></span></button>
            {menu && <div className="yt-sort-menu" role="menu">
              {[['top', 'Top comments'], ['newest', 'Newest first']].map(([key, label]) => (
                <button type="button" key={key} role="menuitemradio" aria-checked={sort === key} className={'yt-menu-item' + (sort === key ? ' selected' : '')} onClick={() => { setSort(key); setMenu(false); }}>{label}</button>
              ))}
            </div>}
          </div>}
        </div>
        {page.items.map(c => <Comment key={c.id} comment={c} onSeek={onSeek} onChannel={onChannel}/>)}
        {page.error && <div className="yt-card-meta">{page.error}</div>}
        {page.token && <div ref={page.sentinel} className="yt-sentinel">{page.busy && <div className="yt-spinner" aria-label={window.VellumI18n.t("Loading comments")}/>}</div>}
      </section>
    );
  }

  /* Hover previews, as on youtube.com: resting on a thumbnail warms the video's stream (400 ms),
     then plays it muted inside the thumbnail. Only one preview plays at a time. */
  const prefetched = new Set();
  let stopPreview = null;
  function useHoverPreview(video, enabled) {
    const [previewing, setPreviewing] = useState(false);
    const timers = useRef([]);
    const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
    const stop = () => { clear(); setPreviewing(false); };
    useEffect(() => () => { clear(); if (stopPreview === stop) stopPreview = null; }, []);
    const enter = () => {
      if (!video.id || video.type === 'playlist' || video.type === 'channel') return;
      clear();
      timers.current.push(setTimeout(() => { if (!prefetched.has(video.id)) { prefetched.add(video.id); api().prefetch(video.id).catch(() => {}); } }, 400));
      if (enabled && !video.is_upcoming) timers.current.push(setTimeout(() => { if (stopPreview && stopPreview !== stop) stopPreview(); stopPreview = stop; setPreviewing(true); }, 1200));
    };
    return {previewing, handlers: {onMouseEnter: enter, onMouseLeave: stop, onFocus: enter, onBlur: stop}};
  }

  function HoverPreview({video}) {
    const ref = useRef(null);
    const [ready, setReady] = useState(false);
    const [progress, setProgress] = useState(0);
    useEffect(() => {
      const controller = new AbortController();
      let hls = null;
      api().resolve(video.id, controller.signal).then(info => {
        const node = ref.current;
        if (controller.signal.aborted || !node || !window.Hls || !window.Hls.isSupported()) return;
        hls = new window.Hls({startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 10, maxMaxBufferLength: 20});
        hls.loadSource(info.hls);
        hls.attachMedia(node);
        node.muted = true;
        node.play().catch(() => {});
      }).catch(() => {});
      return () => { controller.abort(); if (hls) hls.destroy(); };
    }, [video.id]);
    return (
      <React.Fragment>
        <video ref={ref} className={'yt-preview' + (ready ? ' ready' : '')} muted playsInline aria-hidden="true"
          onPlaying={() => setReady(true)} onTimeUpdate={event => { const v = event.currentTarget; if (isFinite(v.duration) && v.duration) setProgress(v.currentTime / v.duration); }}/>
        {ready && <span className="yt-preview-bar" aria-hidden="true"><i style={{width: (progress * 100) + '%'}}/></span>}
      </React.Fragment>
    );
  }

  function VideoCard({video: listed, onOpen, onChannel, onPlaylist, onQueue, compact = false, row = false}) {
    const channel = useChannelOf(listed.id, listed.type === 'video' && !listed.is_short && !compact && !listed.channel_avatar);
    const video = channel ? {...listed, channel_avatar: channel.channel_avatar, channel_name: listed.channel_name || channel.channel_name, channel_id: listed.channel_id || channel.channel_id} : listed;
    const hover = useHoverPreview(video, !compact);
    const {dearrow} = usePrefs();
    const brand = useBranding(video.type === 'video' && !video.is_short ? video.id : null, dearrow);
    if (video.type === 'channel') return <ChannelRow channel={video} onChannel={onChannel}/>;
    if (video.type === 'playlist') return <PlaylistCard playlist={video} onPlaylist={onPlaylist} onChannel={onChannel} row={row}/>;
    const meta = [video.views_text, video.published_text].filter(Boolean).join(' • ');
    const title = brand && brand.title || video.title;
    return (
      <div className={'yt-card' + (compact ? ' yt-card-compact' : '') + (row ? ' yt-card-row' : '')} {...hover.handlers}>
        <button type="button" className="yt-thumb" onClick={() => onOpen(video)} aria-label={title}>
          <Thumb src={brand && brand.thumbnail} fallback={video.thumbnail}/>
          {hover.previewing && <HoverPreview video={video}/>}
          {video.is_live ? <span className="yt-badge yt-badge-live"><T>LIVE</T></span> : video.is_upcoming ? <span className="yt-badge"><T>UPCOMING</T></span> : video.is_short ? <span className="yt-badge"><T>SHORTS</T></span> : video.duration_text ? <span className="yt-badge">{video.duration_text}</span> : null}
          {video.progress > 0 && <span className="yt-watched" aria-label={'Watched ' + Math.round(video.progress * 100) + '%'}><i style={{width: Math.max(4, video.progress * 100) + '%'}}/></span>}
        </button>
        <div className="yt-card-body">
          {!compact && !row && <button type="button" className="yt-card-avatar" onClick={() => onChannel(video)} aria-label={video.channel_name}><Avatar src={video.channel_avatar} name={video.channel_name}/></button>}
          <div className="yt-card-text">
            <button type="button" className="yt-card-title" title={title !== video.title ? title + ' (original: ' + video.title + ')' : title} onClick={() => onOpen(video)}>{title}</button>
            {row && meta && <div className="yt-card-meta">{meta}</div>}
            {video.channel_name && <button type="button" className="yt-card-channel" onClick={() => onChannel(video)}>{row && <Avatar src={video.channel_avatar} name={video.channel_name} size={24}/>}<span>{video.channel_name}</span></button>}
            {!row && meta && <div className="yt-card-meta">{meta}</div>}
          </div>
          {onQueue && !video.is_live && !video.is_short && <button type="button" className="yt-card-action" aria-label={'Add ' + title + ' to queue'} title={window.VellumI18n.t("Add to queue")} onClick={() => onQueue(video)}>{Icon.queue}</button>}
        </div>
      </div>
    );
  }

  function ChannelRow({channel, onChannel}) {
    const open = () => onChannel({channel_id: channel.id, channel_name: channel.name, channel_avatar: channel.avatar});
    return (
      <div className="yt-channel-row">
        <button type="button" className="yt-channel-row-avatar" onClick={open} aria-label={channel.name}><Avatar src={channel.avatar} name={channel.name} size={136}/></button>
        <div className="yt-channel-row-text">
          <button type="button" className="yt-channel-row-name" onClick={open}>{channel.name}</button>
          {channel.subscribers_text && <div className="yt-card-meta">{channel.subscribers_text}</div>}
          {channel.description && <div className="yt-card-meta yt-clamp-2">{channel.description}</div>}
        </div>
      </div>
    );
  }

  function PlaylistCard({playlist, onPlaylist, onChannel, row}) {
    const open = () => onPlaylist(playlist);
    return (
      <div className={'yt-card yt-playlist-card' + (row ? ' yt-card-row' : '')}>
        <button type="button" className="yt-thumb yt-thumb-stack" onClick={open} aria-label={playlist.title}>
          <img src={playlist.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>
          {playlist.count_text && <span className="yt-badge"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 6h12M4 11h12M4 16h7M15 14v6l5-3z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>{playlist.count_text}</span>}
        </button>
        <div className="yt-card-body">
          <div className="yt-card-text">
            <button type="button" className="yt-card-title" title={playlist.title} onClick={open}>{playlist.title}</button>
            {playlist.channel_name && <button type="button" className="yt-card-channel" onClick={() => playlist.channel_id && onChannel(playlist)}><span>{playlist.channel_name}</span></button>}
            <button type="button" className="yt-card-meta yt-link-muted" onClick={open}><T>View full playlist</T></button>
          </div>
        </div>
      </div>
    );
  }

  /* A page of items that loads the next page (through /more) as its end scrolls into view. */
  function useMore(initial, endpoint) {
    const [items, setItems] = useState([]);
    const [token, setToken] = useState('');
    const [busy, setBusy] = useState(false);
    const sentinel = useRef(null);
    const loading = useRef(false);
    useEffect(() => { setItems(initial ? initial.items || [] : []); setToken(initial ? initial.continuation || '' : ''); }, [initial]);
    useEffect(() => {
      const node = sentinel.current;
      if (!node || !token) return undefined;
      const observer = new IntersectionObserver(entries => {
        if (!entries[0].isIntersecting || loading.current) return;
        loading.current = true; setBusy(true);
        api().more(token, endpoint).then(page => {
          setItems(current => [...current, ...(page.items || []).filter(v => !current.some(c => c.type === v.type && c.id === v.id))]);
          setToken(page.continuation && page.continuation !== token ? page.continuation : '');
        }).catch(() => setToken('')).finally(() => { loading.current = false; setBusy(false); });
      }, {rootMargin: '800px'});
      observer.observe(node);
      return () => observer.disconnect();
    }, [token, endpoint]);
    return {items, token, busy, sentinel};
  }

  /* The queue beside the player: a played playlist, or videos added with "Add to queue". */
  function QueuePanel({queue, onPlay, onRemove, onClear}) {
    const [open, setOpen] = useState(true);
    const list = useRef(null);
    useEffect(() => {
      const row = list.current && list.current.querySelector('.yt-queue-row.current');
      if (row && open) row.scrollIntoView({block: 'nearest'});
    }, [queue.index, open]);
    return (
      <section className="yt-queue" aria-label={queue.title || 'Queue'}>
        <div className="yt-queue-head">
          <button type="button" className="yt-queue-title" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="yt-queue-name">{queue.title || 'Queue'}</span>
            <span className="yt-card-meta">{(queue.channel ? queue.channel + ' - ' : '') + (queue.index + 1) + ' / ' + queue.items.length}</span>
          </button>
          <button type="button" className="yt-icon-btn" aria-label={open ? 'Collapse queue' : 'Expand queue'} onClick={() => setOpen(!open)}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          <button type="button" className="yt-icon-btn" aria-label={window.VellumI18n.t("Clear queue")} title={window.VellumI18n.t("Clear queue")} onClick={onClear}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
        </div>
        {open && <div className="yt-queue-list" ref={list}>
          {queue.items.map((item, i) => (
            <div key={item.id + ':' + i} className={'yt-queue-row' + (i === queue.index ? ' current' : '')}>
              <span className="yt-queue-index">{i === queue.index ? '▶' : i + 1}</span>
              <button type="button" className="yt-queue-thumb" onClick={() => onPlay(i)} aria-label={item.title || item.id}>
                <img src={item.thumbnail || 'https://i.ytimg.com/vi/' + item.id + '/mqdefault.jpg'} alt="" loading="lazy" referrerPolicy="no-referrer"/>
                {item.duration_text && <span className="yt-badge">{item.duration_text}</span>}
              </button>
              <button type="button" className="yt-queue-text" onClick={() => onPlay(i)}>
                <span className="yt-queue-video">{item.title || item.id}</span>
                {item.channel_name && <span className="yt-card-meta">{item.channel_name}</span>}
              </button>
              {!queue.playlist && i !== queue.index && <button type="button" className="yt-queue-remove" aria-label={'Remove ' + (item.title || 'video') + ' from queue'} title={window.VellumI18n.t("Remove from queue")} onClick={() => onRemove(i)}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>}
            </div>
          ))}
        </div>}
      </section>
    );
  }

  /* After a video ends with autoplay on: the next one starts after a short countdown, as on youtube.com. */
  function UpNext({video, seconds, onPlay, onCancel}) {
    const [left, setLeft] = useState(seconds);
    useEffect(() => {
      if (left <= 0) { onPlay(); return undefined; }
      const timer = setTimeout(() => setLeft(left - 1), 1000);
      return () => clearTimeout(timer);
    }, [left]);
    return (
      <div className="yt-upnext" role="dialog" aria-label={window.VellumI18n.t("Up next")}>
        <div className="yt-upnext-label"><T>Up next in</T> {left}</div>
        <div className="yt-upnext-title">{video.title}</div>
        <div className="yt-upnext-channel">{[video.channel_name, video.views_text].filter(Boolean).join(' • ')}</div>
        <div className="yt-upnext-buttons">
          <button type="button" className="yt-upnext-cancel" onClick={onCancel}><T>Cancel</T></button>
          <button type="button" className="yt-upnext-play" onClick={onPlay}><T>Play now</T></button>
        </div>
      </div>
    );
  }

  const failedReceipt = r => r && (r.status === 'failed' || r.status === 'unavailable' || r.status === 'rejected' || r.error_code);
  const DOWNLOAD_FORMATS = [['1080', '1080p (recommended)'], ['mp4', 'MP4 (H.264 + AAC, 1080p)'], ['best', 'Best available (up to 4K)'],
    ['720', 'Up to 720p'], ['480', 'Up to 480p'], ['audio', 'Audio only']];

  /* Download with a format menu; the job then shows on the Downloads page. */
  function DownloadButton({video, onShowDownloads}) {
    const [menu, setMenu] = useState(false);
    const [note, setNote] = useState('');
    useEffect(() => {
      if (!menu) return undefined;
      const close = () => setMenu(false);
      window.addEventListener('click', close);
      return () => window.removeEventListener('click', close);
    }, [menu]);
    useEffect(() => { setNote(''); }, [video.id]);
    const start = format => {
      setMenu(false); setNote('Starting…');
      setPrefs({downloadFormat: format});
      api().download({video: video.id, format, title: video.title || undefined}).then(r => {
        if (failedReceipt(r)) setNote(r.message || 'Could not start the download.');
        else setNote('Downloading');
      }).catch(err => setNote(err && err.message ? err.message : 'Could not start the download.'));
    };
    return (
      <div className="yt-menu-anchor">
        <button type="button" className="yt-pill" aria-haspopup="menu" aria-expanded={menu} onClick={event => { event.stopPropagation(); setMenu(!menu); }}>{Icon.download}<span><T>Download</T></span></button>
        {menu && <div className="yt-sort-menu yt-download-menu" role="menu" onClick={event => event.stopPropagation()}>
          {DOWNLOAD_FORMATS.map(([id, label]) => <button type="button" key={id} role="menuitem" className={'yt-menu-item' + (prefs.downloadFormat === id ? ' selected' : '')} onClick={() => start(id)}>{label}</button>)}
        </div>}
        {note && <div className="yt-download-note" role="status">
          {note === 'Downloading' ? <button type="button" className="yt-link" onClick={onShowDownloads}><T>Downloading. See Downloads</T></button> : note}
          <button type="button" className="yt-download-note-close" aria-label={window.VellumI18n.t("Dismiss")} onClick={() => setNote('')}>{Icon.close}</button></div>}
      </div>
    );
  }

  /* A live video's chat beside the player, polled at the pace YouTube asks for. */
  function LiveChat({tokens}) {
    const [mode, setMode] = useState('top');
    const [open, setOpen] = useState(true);
    const [messages, setMessages] = useState([]);
    const [ended, setEnded] = useState(false);
    const list = useRef(null);
    const stick = useRef(true);
    useEffect(() => {
      if (!open) return undefined;
      let stopped = false, timer = 0, token = tokens[mode] || tokens.top;
      const controller = new AbortController();
      setMessages([]); setEnded(false); stick.current = true;
      const poll = () => api().liveChat(token, controller.signal).then(batch => {
        if (stopped) return;
        if (batch.messages.length) setMessages(current => {
          const seen = new Set(current.map(m => m.id));
          return [...current, ...batch.messages.filter(m => !seen.has(m.id))].slice(-250);
        });
        if (!batch.continuation) { setEnded(true); return; }
        token = batch.continuation;
        // YouTube asks for 10 s between polls when it would push updates; 5 s keeps the chat live.
        timer = setTimeout(poll, Math.min(Math.max(batch.timeout_ms || 5000, 1000), 5000));
      }).catch(() => { if (!stopped) timer = setTimeout(poll, 8000); });
      poll();
      return () => { stopped = true; clearTimeout(timer); controller.abort(); };
    }, [tokens.top, mode, open]);
    useEffect(() => { const node = list.current; if (node && stick.current) node.scrollTop = node.scrollHeight; }, [messages]);
    return (
      <section className={'yt-chat' + (open ? '' : ' closed')} aria-label={window.VellumI18n.t("Live chat")}>
        <div className="yt-chat-head">
          <div className="yt-menu-anchor">
            <select className="yt-chat-mode" value={mode} aria-label={window.VellumI18n.t("Chat mode")} onChange={event => setMode(event.target.value)}>
              <option value="top"><T>Top chat</T></option><option value="all"><T>Live chat</T></option>
            </select>
          </div>
          <button type="button" className="yt-icon-btn" aria-label={open ? 'Hide chat' : 'Show chat'} title={open ? 'Hide chat' : 'Show chat'} onClick={() => setOpen(!open)}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
        </div>
        {open && <div className="yt-chat-list" ref={list} onScroll={event => { const n = event.currentTarget; stick.current = n.scrollHeight - n.scrollTop - n.clientHeight < 40; }}>
          {!messages.length && !ended && <div className="yt-spinner yt-spinner-small" aria-label={window.VellumI18n.t("Loading chat")}/>}
          {messages.map(m => (
            <div key={m.id} className={'yt-chat-msg' + (m.paid ? ' paid' : '')}>
              <Avatar src={m.author_photo} name={m.author.replace(/^@/, '')} size={24}/>
              <div className="yt-chat-text">
                {m.paid && <span className="yt-chat-paid">{m.paid}</span>}
                <span className={'yt-chat-author ' + m.role}>{m.author}{m.verified && <span className="yt-verified" title={window.VellumI18n.t("Verified")}>{Icon.check}</span>}</span>
                {(m.parts && m.parts.length ? m.parts : [{text: m.text}]).map((part, i) => part.emoji
                  ? <img key={i} className="yt-chat-emoji" src={part.emoji} alt={part.alt} title={part.alt} referrerPolicy="no-referrer"/>
                  : <span key={i}>{part.text}</span>)}
              </div>
            </div>
          ))}
          {ended && <div className="yt-card-meta yt-chat-ended"><T>Chat has ended.</T></div>}
        </div>}
      </section>
    );
  }

  // Autoplay picks the first related video that is a regular upload not already played this session.
  const autoplayPick = (related, played) => related.find(v => v.type !== 'playlist' && !v.is_short && !v.is_live && !v.is_upcoming && !played.has(v.id)) || null;

  /* The playing video over Vellum's other pages: a small window to drag, resize or fold to its
     title, that remembers where it was left and steps aside for the message box. */
  function useFloat(on, frame) {
    const [prefs, setPrefs] = useState(() => ({x: 1, y: 1, width: 0, small: false, ...store.get('float', {})}));
    const [box, setBox] = useState(null);
    const [held, setHeld] = useState(null);
    const dragged = useRef(false);
    const save = change => setPrefs(was => { const next = {...was, ...change}; store.set('float', next); return next; });
    const area = () => {
      const host = frame.current && frame.current.closest('.yt-host');
      const r = host ? host.getBoundingClientRect() : {left: 0, top: 0, width: window.innerWidth, height: window.innerHeight};
      return {left: r.left + 16, top: r.top + 16, width: Math.max(0, r.width - 32), height: Math.max(0, r.height - 32)};
    };
    const heightFor = width => prefs.small ? 52 : Math.round(width * 9 / 16) + 52;
    const place = () => {
      const room = area();
      const inputs = [...document.querySelectorAll('.composer-wrap')].map(node => node.getBoundingClientRect())
        .filter(r => r.width && r.height && r.bottom > room.top && r.top < room.top + room.height);
      // Beside the conversation when there is room for it there.
      const beside = inputs.length ? room.left + room.width - Math.max(...inputs.map(r => r.right)) - 16 : 320;
      const width = Math.min(room.width, prefs.small ? 280 : prefs.width || (beside >= 180 ? Math.min(340, beside) : 240));
      const height = heightFor(width);
      let left = room.left + prefs.x * (room.width - width), top = room.top + prefs.y * Math.max(0, room.height - height);
      for (const r of inputs) {
        if (left >= r.right + 8 || left + width <= r.left - 8 || top >= r.bottom + 8 || top + height <= r.top - 8) continue;
        const above = r.top - 12 - height;
        top = above >= room.top ? above : r.bottom + 12;
      }
      const next = {left: Math.round(left), top: Math.round(top), width: Math.round(width)};
      setBox(was => was && was.left === next.left && was.top === next.top && was.width === next.width ? was : next);
    };
    const placeRef = useRef(place);
    placeRef.current = place;
    useEffect(() => {
      if (!on || held) return undefined;
      placeRef.current();
      // Pages, panels and the message box change size without telling: look again a few times a second.
      const again = () => placeRef.current();
      const timer = setInterval(again, 250);
      window.addEventListener('resize', again);
      return () => { clearInterval(timer); window.removeEventListener('resize', again); };
    }, [on, held, prefs]);
    const hold = (event, resize) => {
      if (!on || event.button !== 0 || (!resize && event.target.closest('.yt-controls,.yt-icon-btn,.yt-float-grip,.yt-upnext button,.yt-stage-retry,.yt-menu,.yt-nerds'))) return;
      if (resize) event.preventDefault();
      const from = {x: event.clientX, y: event.clientY}, start = box, room = area();
      let now = null;
      dragged.current = false;
      const limit = (value, low, high) => Math.max(low, Math.min(Math.max(low, high), value));
      const move = e => {
        const dx = e.clientX - from.x, dy = e.clientY - from.y;
        if (!now && Math.hypot(dx, dy) < 5) return;
        dragged.current = true;
        if (resize) {
          const width = limit(start.width - dx, 200, Math.min(720, room.width));
          now = {width, left: limit(start.left + start.width - width, room.left, room.left + room.width - width),
            top: limit(start.top + heightFor(start.width) - heightFor(width), room.top, room.top + room.height - heightFor(width))};
        } else now = {width: start.width, left: limit(start.left + dx, room.left, room.left + room.width - start.width),
          top: limit(start.top + dy, room.top, room.top + room.height - heightFor(start.width))};
        setHeld(now);
      };
      const drop = () => {
        window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', drop); window.removeEventListener('pointercancel', drop);
        if (!now) return;
        const share = (at, space) => space > 0 ? Math.max(0, Math.min(1, at / space)) : 1;
        save({x: share(now.left - room.left, room.width - now.width), y: share(now.top - room.top, room.height - heightFor(now.width)),
          ...(resize ? {width: Math.round(now.width)} : {})});
        setBox(now); setHeld(null);
        setTimeout(() => { dragged.current = false; }, 0);
      };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', drop); window.addEventListener('pointercancel', drop);
    };
    const at = held || box;
    if (!on) return {props: {}, small: false};
    return {
      small: prefs.small, held: !!held, fold: small => save({small}), grip: event => hold(event, true),
      props: {
        style: at ? {left: at.left, top: at.top, width: at.width} : {visibility: 'hidden'},
        onPointerDown: event => hold(event, false),
        // A drag that ends on the video or the title is not a click on it.
        onClickCapture: event => { if (dragged.current) { event.preventDefault(); event.stopPropagation(); } },
      },
    };
  }

  function Watch({video, float, paused, onToggle, subscribed, theater, onTheater, onOpen, onChannel, onQueueAdd, playerRef, onReport, queue, onQueuePlay, onQueueRemove, onQueueClear,
    autoplay, onAutoplay, mini, onMini, onClose, onNext, queueNext, played, onUpNext, onShowDownloads}) {
    const prefs = usePrefs();
    const [loaded, setPlayback] = useState(null);
    const playback = loaded && loaded.nonce === video.nonce ? loaded : null;
    const [segments, setSegments] = useState([]);
    const [votes, setVotes] = useState(null);
    const [details, setDetails] = useState(null);
    const [related, setRelated] = useState([]);
    const [more, setMore] = useState('');
    const [error, setError] = useState('');
    const [slow, setSlow] = useState(false);
    const [load, setLoad] = useState({attempt: 0});
    const tries = useRef(0);
    const [copied, setCopied] = useState(false);
    const [ended, setEnded] = useState(false);
    const liked = useLiked();
    const sentinel = useRef(null);
    const frame = useRef(null);
    const floating = useFloat(float, frame);
    const loadingMore = useRef(false);
    const pageRef = useRef(null);
    useEffect(() => {
      const controller = new AbortController();
      setDetails(null); setRelated([]); setMore(''); setEnded(false);
      tries.current = video.reload ? 1 : 0;
      pageRef.current = api().watch(video.id, controller.signal).catch(() => null).then(page => {
        if (controller.signal.aborted) return null;
        setDetails(page || {});
        setRelated(page && page.related && page.related.length ? page.related : []);
        setMore(page ? page.related_continuation || '' : '');
        return page;
      });
      setLoad({attempt: tries.current, start: video.start, nonce: video.nonce, id: video.id});
      return () => controller.abort();
    }, [video.id, video.nonce]);
    // The stream. A failed one is asked for again up to three times, each time another way; then it says so.
    useEffect(() => {
      if (load.id !== video.id || load.nonce !== video.nonce) return undefined;
      const controller = new AbortController();
      let gone = false;
      const stop = setTimeout(() => controller.abort(), 30000);
      const late = setTimeout(() => setSlow(true), 6000);
      setPlayback(null); setError(''); setSlow(!!load.again);
      // The page brings the resume position; a slow page does not hold up the video.
      const page = load.start != null ? null : Promise.race([pageRef.current, new Promise(done => setTimeout(done, 3000))]);
      Promise.all([api().resolve(video.id, controller.signal, load.attempt), page]).then(([info, details]) => {
        if (gone) return;
        setSlow(false);
        // A live stream always joins at the live edge, as on youtube.com, wherever it was left.
        const live = info.is_live || (details && details.is_live);
        setPlayback({...info, nonce: video.nonce, start: live ? 0 : load.start != null ? load.start : details ? details.resume_at || 0 : 0});
      }).catch(err => {
        if (gone) return;
        const reason = String(err && err.message || '').replace(/\b(visionOS|iOS): /g, '').split('; ')[0];
        if (err && err.status === 404) { setSlow(false); setError(reason || 'This video is not available.'); }
        else failed(reason && !controller.signal.aborted ? reason : 'YouTube took too long to answer.', load.start);
      }).finally(() => { clearTimeout(stop); clearTimeout(late); });
      return () => { gone = true; clearTimeout(stop); clearTimeout(late); controller.abort(); };
    }, [load]);
    const failed = (message, at) => {
      if (tries.current >= 3) { setPlayback(null); setSlow(false); setError(message); return; }
      tries.current += 1;
      setLoad({again: true, attempt: tries.current, start: at > 0 ? at : video.start, nonce: video.nonce, id: video.id});
    };
    const retry = () => { tries.current = 1; setLoad({attempt: 1, start: load.start, nonce: video.nonce, id: video.id}); };
    // SponsorBlock segments for the categories not turned off, each with what to do with it.
    const sbKey = SB_CATEGORIES.map(([id]) => id + ':' + prefs.sponsorblock[id]).join(',');
    useEffect(() => {
      const wanted = SB_CATEGORIES.map(([id]) => id).filter(id => prefs.sponsorblock[id] !== 'off');
      setSegments([]);
      if (!wanted.length) return undefined;
      const controller = new AbortController();
      api().sponsorblock(video.id, wanted, controller.signal)
        .then(r => setSegments((r.segments || []).map(s => ({...s, mode: prefs.sponsorblock[s.category] || 'show'}))))
        .catch(() => {});
      return () => controller.abort();
    }, [video.id, sbKey]);
    useEffect(() => {
      setVotes(null);
      if (!prefs.dislikes) return undefined;
      const controller = new AbortController();
      api().votes(video.id, controller.signal).then(r => setVotes(r.votes || null)).catch(() => {});
      return () => controller.abort();
    }, [video.id, prefs.dislikes]);
    const brand = useBranding(video.id, prefs.dearrow);
    useEffect(() => {
      const node = sentinel.current;
      if (!node || !more) return undefined;
      const observer = new IntersectionObserver(entries => {
        if (!entries[0].isIntersecting || loadingMore.current) return;
        loadingMore.current = true;
        api().related(more).then(page => { setRelated(current => [...current, ...page.items.filter(v => !current.some(c => c.id === v.id))]); setMore(page.continuation || ''); })
          .catch(() => setMore('')).finally(() => { loadingMore.current = false; });
      }, {rootMargin:'600px'});
      observer.observe(node);
      return () => observer.disconnect();
    }, [more]);
    // What plays next: the queue's next video, otherwise autoplay's pick from the related list.
    const pick = useMemo(() => autoplayPick(related, played), [related, played, video.id]);
    const upNext = queueNext || pick;
    useEffect(() => { onUpNext(pick); }, [pick]);
    // Warm the next video's stream a little after this one starts, so it begins at once.
    useEffect(() => {
      if (!playback || !upNext) return undefined;
      const timer = setTimeout(() => api().prefetch(upNext.id).catch(() => {}), 8000);
      return () => clearTimeout(timer);
    }, [playback, upNext && upNext.id]);
    const info = details || {};
    const channel = info.channel || {};
    const originalTitle = info.title || video.title || (playback && playback.title) || '';
    const title = brand && brand.title || originalTitle;
    const whole = segments.find(s => s.action === 'full');
    const channelName = channel.name || video.channel_name || (playback && playback.author) || '';
    const channelId = channel.id || video.channel_id || (playback && playback.channel_id) || '';
    const avatar = channel.avatar || video.channel_avatar;
    const openChannel = () => onChannel({channel_id:channelId, channel_name:channelName, channel_avatar:avatar});
    const seekTo = seconds => { if (playerRef.current) { playerRef.current.seek(seconds); playerRef.current.play(); } const main = document.querySelector('.yt-main'); if (main) main.scrollTo({top:0, behavior:'smooth'}); };
    const share = () => {
      const url = 'https://youtu.be/' + video.id;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {});
    };
    // A queue moves on at once; autoplay shows "Up next" with a countdown first.
    const finished = () => { if (queueNext) onNext(); else if (autoplay && pick) setEnded(true); };
    const stage = (
      <div className="yt-stage">
        {playback ? <Player ref={playerRef} key={playback.hls + (video.nonce || '')} playback={playback} startAt={playback.start} hold={video.hold} chapters={info.chapters || []}
          theater={theater} onTheater={onTheater} onFail={failed} onHealthy={() => { tries.current = 0; }} onEnded={finished} onNext={upNext ? onNext : null} nextTitle={upNext ? upNext.title : ''}
          autoplay={autoplay} onAutoplay={onAutoplay} mini={mini} onMini={onMini} segments={segments} videoId={video.id}
          onReport={state => onReport({...state, video_id:video.id, title, channel_name:channelName, up_next: upNext ? upNext.title || '' : ''})}/>
          : error ? <div className="yt-stage-msg" role="alert"><p>{error}</p><button type="button" className="yt-stage-retry" onClick={retry}>{Icon.reload}<span><T>Try again</T></span></button></div>
          : <div className="yt-stage-msg"><div className="yt-spinner" aria-label={window.VellumI18n.t("Loading")}/>
            {slow && <React.Fragment><p role="status">{load.again ? 'That stream did not work. Trying another…' : 'This is taking longer than usual…'}</p>
              <button type="button" className="yt-stage-retry" onClick={retry}>{Icon.reload}<span><T>Reload</T></span></button></React.Fragment>}</div>}
        {ended && upNext && <UpNext key={upNext.id} video={upNext} seconds={mini ? 5 : 8} onPlay={() => { setEnded(false); onNext(); }} onCancel={() => setEnded(false)}/>}
      </div>
    );
    // One grid in every layout (default, theater, miniplayer), so switching never remounts (and restarts) the player.
    return (
      <div ref={frame} className={'yt-watch' + (theater && !float ? ' yt-theater' : '') + (mini ? ' yt-mini' : '') + (float ? ' yt-float' : '') + (floating.small ? ' yt-float-small' : '') + (floating.held ? ' yt-float-held' : '')}
        {...(float ? {role: 'region', 'aria-label': 'YouTube video'} : {})} {...floating.props}>
        <div className="yt-watch-stage">
          {stage}
          {float && !floating.small && <span className="yt-float-grip" onPointerDown={floating.grip} title={window.VellumI18n.t("Drag to resize")} aria-hidden="true"/>}
          {mini && <div className="yt-mini-bar">
            {floating.small && <button type="button" className="yt-icon-btn" aria-label={paused ? 'Play' : 'Pause'} title={paused ? 'Play' : 'Pause'} onClick={onToggle}>{paused ? Icon.play : Icon.pause}</button>}
            <button type="button" className="yt-mini-text" onClick={() => onMini(false)} title={float ? 'Back to YouTube' : 'Expand (i)'}>
              <span className="yt-mini-title">{title}</span>
              <span className="yt-card-meta">{queue && queue.items.length ? (queue.title || 'Queue') + ' • ' + (queue.index + 1) + ' / ' + queue.items.length : channelName}</span>
            </button>
            {float && <button type="button" className="yt-icon-btn" aria-label={floating.small ? 'Show the video' : 'Hide the video'} title={floating.small ? 'Show the video' : 'Hide the video'} onClick={() => floating.fold(!floating.small)}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={floating.small ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>}
            <button type="button" className="yt-icon-btn" aria-label={float ? 'Back to YouTube' : 'Expand (i)'} title={float ? 'Back to YouTube' : 'Expand (i)'} onClick={() => onMini(false)}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
            <button type="button" className="yt-icon-btn" aria-label={window.VellumI18n.t("Close player")} title={window.VellumI18n.t("Close")} onClick={onClose}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          </div>}
        </div>
        <div className="yt-watch-main">
          <h1 className="yt-watch-title" title={title !== originalTitle ? 'Original: ' + originalTitle : undefined}>
            {whole && <span className="yt-sb-full" style={{'--sb': whole.color}} title={'The whole video is ' + whole.label.toLowerCase()}>{whole.label}</span>}{title}</h1>
          <div className="yt-owner">
            <button type="button" className="yt-owner-avatar" onClick={openChannel} aria-label={channelName}><Avatar src={avatar} name={channelName} size={40}/></button>
            <div className="yt-owner-text">
              <button type="button" className="yt-owner-name" onClick={openChannel}>{channelName}{channel.verified && <span className="yt-verified" title={window.VellumI18n.t("Verified")}>{Icon.check}</span>}</button>
              {channel.subscribers_text && <div className="yt-owner-subs">{channel.subscribers_text}</div>}
            </div>
            {subscribed && <span className="yt-subscribed"><T>Subscribed</T></span>}
            <div className="yt-actions">
              {(() => { const on = liked.has(video.id); return <span className={'yt-pill yt-votes' + (on ? ' yt-liked' : '')}>
                <button type="button" className="yt-votes-like" aria-pressed={on} aria-label={on ? 'Unlike this video' : 'I like this'} title={on ? 'Unlike' : 'I like this'}
                  onClick={() => toggleLike({id: video.id, title: originalTitle, channel_name: channelName, channel_id: channelId, channel_avatar: avatar, is_live: !!info.is_live})}>
                  {on ? Icon.likeFilled : Icon.like}<span>{info.likes_text || (votes ? compact(votes.likes + (on ? 1 : 0)) : on ? '1' : 'Like')}</span></button>
                {votes && <span className="yt-votes-dislike" title={votes.dislikes.toLocaleString() + ' dislikes (Return YouTube Dislike estimate)'}>{Icon.dislike}<span>{compact(votes.dislikes)}</span></span>}
                {votes && <i className="yt-votes-ratio" aria-hidden="true"><b style={{width: (votes.likes + votes.dislikes ? votes.likes / (votes.likes + votes.dislikes) * 100 : 100) + '%'}}/></i>}
              </span>; })()}
              <button type="button" className="yt-pill" onClick={share}>{Icon.share}<span>{copied ? 'Link copied' : 'Share'}</span></button>
              {!info.is_live && <DownloadButton video={{id: video.id, title: originalTitle}} onShowDownloads={onShowDownloads}/>}
            </div>
          </div>
          <Description details={info} fallback={[video.views_text, video.published_text].filter(Boolean).join('  ')} onSeek={seekTo}/>
          <Comments key={video.id} details={info} onSeek={seekTo} onChannel={onChannel}/>
        </div>
        <aside className="yt-watch-side" aria-label={window.VellumI18n.t("Related videos")}>
          {info.live_chat && !mini && <LiveChat key={video.id} tokens={info.live_chat}/>}
          {queue && queue.items.length > 0 && <QueuePanel queue={queue} onPlay={onQueuePlay} onRemove={onQueueRemove} onClear={onQueueClear}/>}
          {related.map(item => <VideoCard key={item.id} video={item} compact onOpen={onOpen} onChannel={onChannel} onQueue={onQueueAdd}/>)}
          {more && <div ref={sentinel} className="yt-sentinel" aria-hidden="true"/>}
        </aside>
      </div>
    );
  }

  const SEARCH_FILTERS = [
    ['date', 'Upload date', [['any', 'Any time'], ['hour', 'Last hour'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year']]],
    ['type', 'Type', [['any', 'All'], ['video', 'Video'], ['channel', 'Channel'], ['playlist', 'Playlist'], ['movie', 'Movie']]],
    ['duration', 'Duration', [['any', 'Any'], ['short', 'Under 4 minutes'], ['medium', '4 - 20 minutes'], ['long', 'Over 20 minutes']]],
    ['sort', 'Sort by', [['relevance', 'Relevance'], ['date', 'Upload date'], ['views', 'View count'], ['rating', 'Rating']]],
  ];

  function SearchBox({value, onChange, onSubmit}) {
    const [suggestions, setSuggestions] = useState([]);
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    const typed = useRef(false);
    useEffect(() => {
      if (!typed.current || !value.trim() || videoIdFrom(value)) { setSuggestions([]); return undefined; }
      const controller = new AbortController();
      const timer = setTimeout(() => api().suggest(value, controller.signal).then(r => { setSuggestions(r.suggestions || []); setActive(-1); }).catch(() => {}), 150);
      return () => { clearTimeout(timer); controller.abort(); };
    }, [value]);
    const pick = text => { typed.current = false; onChange(text); setOpen(false); onSubmit(text); };
    const onKey = event => {
      if (!open || !suggestions.length) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? (active + 1) % suggestions.length : (active <= 0 ? suggestions.length : active) - 1;
        setActive(next); typed.current = false; onChange(suggestions[next]);
      } else if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
    };
    return (
      <form className="yt-search" role="search" onSubmit={event => { event.preventDefault(); setOpen(false); onSubmit(value); }}>
        <div className="yt-search-field">
          <input value={value} onChange={e => { typed.current = true; onChange(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onKey} placeholder={window.VellumI18n.t("Search or paste a link")} aria-label={window.VellumI18n.t("Search YouTube or paste a link")} spellCheck={false} autoComplete="off"
            role="combobox" aria-expanded={open && suggestions.length > 0} aria-controls="yt-suggest" aria-activedescendant={active >= 0 ? 'yt-suggest-' + active : undefined}/>
          {open && suggestions.length > 0 && (
            <ul className="yt-suggest" id="yt-suggest" role="listbox">
              {suggestions.map((s, i) => <li key={s} id={'yt-suggest-' + i} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseDown={event => { event.preventDefault(); pick(s); }}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><span>{s}</span></li>)}
            </ul>
          )}
        </div>
        <button type="submit" aria-label={window.VellumI18n.t("Search")}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
      </form>
    );
  }

  const Loading = () => <div className="yt-loading"><div className="yt-spinner" aria-label={window.VellumI18n.t("Loading")}/></div>;
  const MoreSentinel = ({more}) => more.token ? <div ref={more.sentinel} className="yt-sentinel">{more.busy && <div className="yt-spinner" aria-label={window.VellumI18n.t("Loading")}/>}</div> : null;

  function SearchPage({route, go, cards}) {
    const [page, setPage] = useState(null);
    const [error, setError] = useState('');
    const [filtersOpen, setFiltersOpen] = useState(false);
    const more = useMore(page, 'search');
    useEffect(() => {
      const controller = new AbortController();
      setPage(null); setError('');
      api().search({q: route.query, sort: route.sort, date: route.date, type: route.type, duration: route.duration}, controller.signal)
        .then(setPage).catch(err => { if (!controller.signal.aborted) setError(err && err.message ? err.message : 'Search failed.'); });
      return () => controller.abort();
    }, [route.query, route.sort, route.date, route.type, route.duration]);
    const value = key => route[key] || (key === 'sort' ? 'relevance' : 'any');
    const active = SEARCH_FILTERS.filter(([key]) => value(key) !== (key === 'sort' ? 'relevance' : 'any')).length;
    return (
      <div className="yt-results">
        <div className="yt-results-bar">
          <button type="button" className={'yt-chip' + (filtersOpen ? ' on' : '')} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><T>Filters</T>{active ? ' · ' + active : ''}</button>
        </div>
        {filtersOpen && (
          <div className="yt-filters">
            {SEARCH_FILTERS.map(([key, label, options]) => (
              <div key={key} className="yt-filter-group">
                <div className="yt-filter-head">{label}</div>
                {options.map(([id, text]) => <button type="button" key={id} className={'yt-filter' + (value(key) === id ? ' on' : '')} aria-pressed={value(key) === id}
                  onClick={() => go({...route, [key]: id === 'any' || id === 'relevance' ? undefined : id}, {replace: true})}>{text}</button>)}
              </div>
            ))}
          </div>
        )}
        {error && <div className="yt-empty">{error}</div>}
        {!page && !error && <Loading/>}
        {page && !more.items.length && <div className="yt-empty"><T>No results for “</T>{route.query}”.</div>}
        <div className="yt-result-list">{more.items.map(item => <VideoCard key={item.type + item.id} video={item} row {...cards}/>)}</div>
        <MoreSentinel more={more}/>
      </div>
    );
  }

  function ChannelPage({route, go, cards, subscribed}) {
    const [page, setPage] = useState(null);
    const [error, setError] = useState('');
    const [chipPage, setChipPage] = useState(null);
    const [chip, setChip] = useState('');
    const [aboutOpen, setAboutOpen] = useState(false);
    const more = useMore(chipPage || page, 'browse');
    useEffect(() => {
      const controller = new AbortController();
      setError(''); setChipPage(null); setChip('');
      api().channel({id: route.channel, tab: route.tab || ''}, controller.signal).then(result => {
        // A channel opened without a tab shows its uploads, newest first, like the Videos tab.
        const videos = result.tabs.find(t => t.kind === 'videos');
        if (!route.tab && videos && !videos.selected) { go({...route, tab: videos.params}, {replace: true}); return; }
        setPage(result);
      }).catch(err => { if (!controller.signal.aborted) setError(err && err.message ? err.message : 'Could not load the channel.'); });
      return () => controller.abort();
    }, [route.channel, route.tab]);
    const pickChip = c => { setChip(c.title); api().more(c.token, 'browse').then(setChipPage).catch(() => {}); };
    if (error) return <div className="yt-empty">{error}</div>;
    if (!page) return <Loading/>;
    const info = page.info;
    const selected = page.tabs.find(t => t.selected) || {};
    return (
      <div className="yt-channel">
        {info.banner && <div className="yt-banner"><img src={info.banner} alt="" referrerPolicy="no-referrer"/></div>}
        <div className="yt-channel-header">
          <Avatar src={info.avatar} name={info.name} size={160}/>
          <div className="yt-channel-meta">
            <h1>{info.name}</h1>
            <div className="yt-card-meta">{[info.handle, info.subscribers_text, info.videos_text].filter(Boolean).join(' • ')}</div>
            {info.description && <button type="button" className={'yt-channel-desc' + (aboutOpen ? ' open' : '')} aria-expanded={aboutOpen} onClick={() => setAboutOpen(!aboutOpen)}>{info.description}</button>}
            {subscribed && <span className="yt-subscribed"><T>Subscribed</T></span>}
          </div>
        </div>
        <div className="yt-tabs" role="tablist">
          {page.tabs.map(t => <button type="button" role="tab" key={t.kind} aria-selected={!!t.selected} className={'yt-tab' + (t.selected ? ' on' : '')} onClick={() => !t.selected && go({...route, tab: t.params}, {replace: true})}>{t.title}</button>)}
        </div>
        {page.chips.length > 0 && <div className="yt-chips">{page.chips.map(c => <button type="button" key={c.title} className={'yt-chip' + ((chip ? chip === c.title : c.selected) ? ' on' : '')} onClick={() => pickChip(c)}>{c.title}</button>)}</div>}
        {!more.items.length && <div className="yt-empty"><T>Nothing here yet.</T></div>}
        <div className={selected.kind === 'shorts' ? 'yt-grid yt-grid-shorts' : 'yt-grid'}>{more.items.filter(i => i.type !== 'channel').map(item => <VideoCard key={item.type + item.id} video={item} {...cards}/>)}</div>
        <MoreSentinel more={more}/>
      </div>
    );
  }

  function PlaylistPage({route, cards}) {
    const [page, setPage] = useState(null);
    const [error, setError] = useState('');
    const more = useMore(page, 'browse');
    useEffect(() => {
      const controller = new AbortController();
      setPage(null); setError('');
      api().playlist(route.playlist, controller.signal).then(setPage).catch(err => { if (!controller.signal.aborted) setError(err && err.message ? err.message : 'Could not load the playlist.'); });
      return () => controller.abort();
    }, [route.playlist]);
    if (error) return <div className="yt-empty">{error}</div>;
    if (!page) return <Loading/>;
    const info = page.info;
    const first = more.items[0];
    // Playing from a playlist makes it the queue, starting at that video, as on youtube.com.
    const playFrom = index => cards.onPlayList(more.items, info, index);
    return (
      <div className="yt-playlist">
        <aside className="yt-playlist-hero" style={info.thumbnail ? {'--yt-hero': 'url("' + info.thumbnail + '")'} : undefined}>
          {info.thumbnail && <button type="button" className="yt-thumb" onClick={() => first && playFrom(0)} aria-label={'Play ' + info.title}><img src={info.thumbnail} alt="" referrerPolicy="no-referrer"/></button>}
          <h1>{info.title}</h1>
          {info.channel_name && <button type="button" className="yt-owner-name" onClick={() => info.channel_id && cards.onChannel(info)}>{info.channel_name}</button>}
          <div className="yt-card-meta">{[info.videos_text, info.views_text, info.updated_text].filter(Boolean).join(' • ')}</div>
          {first && <button type="button" className="yt-play-all" onClick={() => playFrom(0)}>{Icon.play}<span><T>Play all</T></span></button>}
          {info.description && <p className="yt-playlist-desc">{info.description}</p>}
        </aside>
        <div className="yt-playlist-list">
          {!more.items.length && <div className="yt-empty"><T>This playlist is empty.</T></div>}
          {more.items.map((item, i) => <div className="yt-playlist-entry" key={item.id}><span className="yt-playlist-index">{i + 1}</span><VideoCard video={item} row {...cards} onOpen={() => playFrom(i)}/></div>)}
          <MoreSentinel more={more}/>
        </div>
      </div>
    );
  }

  /* Home: videos related to what was watched. It refreshes by itself (when a different video is
     opened, every few minutes, on coming back to it) and when the YouTube logo is clicked. */
  function HomePage({cards, go, watchingId, reload, reloaded}) {
    const [page, setPage] = useState(null);
    const controller = useRef(null);
    const load = fresh => {
      if (controller.current) controller.current.abort();
      const {signal} = controller.current = new AbortController();
      // A failed refresh keeps what is already shown.
      api().home(signal, {fresh}).then(r => { if (!signal.aborted) setPage(r); }).catch(() => { if (!signal.aborted) setPage(current => current || {items: [], seeded: false}); });
    };
    // `reloaded` outlives this page, so a logo click fetches afresh once, not on every later visit.
    useEffect(() => { const fresh = reload !== reloaded.current; reloaded.current = reload; if (fresh) setPage(null); load(fresh); }, [reload]);
    useEffect(() => () => { if (controller.current) controller.current.abort(); }, []);
    useAutoRefresh(() => load(false), 2 * 60000);
    // A video counts as watched once it has reported a position (every 5 seconds).
    const first = useRef(true);
    useEffect(() => {
      if (first.current) { first.current = false; if (!watchingId) return undefined; }
      const timer = setTimeout(() => load(false), watchingId ? 8000 : 800);
      return () => clearTimeout(timer);
    }, [watchingId]);
    if (!page) return <Loading/>;
    if (!page.items.length) return (
      <div className="yt-empty"><T>Home fills with videos related to what you watch and search here.</T>
        <div><button type="button" className="yt-chip on" onClick={() => go({page: 'subscriptions'})}><T>Go to Subscriptions</T></button></div></div>
    );
    return <div className="yt-grid">{page.items.map(item => <VideoCard key={item.id} video={item} {...cards}/>)}</div>;
  }

  /* Watch history, newest first, under a heading per day. */
  const dayLabel = iso => {
    const day = new Date(iso + 'T00:00:00'), today = new Date(); today.setHours(0, 0, 0, 0);
    const ago = Math.round((today - day) / 86400000);
    if (ago <= 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    if (ago < 7) return day.toLocaleDateString(undefined, {weekday: 'long'});
    return day.toLocaleDateString(undefined, {day: 'numeric', month: 'long', ...(day.getFullYear() === today.getFullYear() ? {} : {year: 'numeric'})});
  };
  /* The bell: new uploads, as on youtube.com. The badge counts what arrived since the bell was last opened. */
  const agoText = at => {
    const seconds = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
    const [unit, size] = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]].find(([, s]) => seconds >= s) || ['', 0];
    if (!unit) return 'Just now';
    const n = Math.floor(seconds / size);
    return n + ' ' + unit + (n === 1 ? '' : 's') + ' ago';
  };
  const notificationGroup = at => {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const time = Date.parse(at);
    return time >= midnight.getTime() ? 'Today' : time >= midnight.getTime() - 6 * 86400000 ? 'This week' : 'Older';
  };
  const asVideo = item => ({type: 'video', id: item.video_id, title: item.title, channel_name: item.channel_name, channel_id: item.channel_id, channel_avatar: item.channel_avatar, thumbnail: item.thumbnail});
  function NotificationRow({item, onOpen}) {
    const channel = useChannelOf(item.video_id, !item.channel_avatar);
    const name = item.channel_name || (channel && channel.channel_name) || '';
    return (
      <button type="button" className="yt-bell-row" onClick={() => onOpen(item)}>
        <span className={'yt-bell-dot' + (item.read ? '' : ' on')} aria-label={item.read ? undefined : 'Unread'}/>
        <Avatar src={item.channel_avatar || (channel && channel.channel_avatar)} name={name} size={48}/>
        <span className="yt-bell-text"><span className="yt-bell-title">{name ? name + ' uploaded: ' : ''}{item.title}</span><span className="yt-bell-time">{agoText(item.created_at)}</span></span>
        <img className="yt-bell-thumb" src={item.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>
      </button>
    );
  }
  function NotificationBell({onOpen}) {
    const [items, setItems] = useState(null);
    const [error, setError] = useState('');
    const [shown, setShown] = useState(false);
    const [seen, setSeen] = useState(() => store.get('bell-seen', 0));
    const root = useRef(null);
    const load = () => api().notifications().then(page => { setItems(page.items); setError(''); }).catch(() => setError('Could not load notifications.'));
    useEffect(() => { load(); }, []);
    useAutoRefresh(load, 60000);
    useEffect(() => {
      if (!shown) return undefined;
      const outside = event => { if (root.current && !root.current.contains(event.target)) setShown(false); };
      const key = event => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); setShown(false); root.current && root.current.querySelector('button').focus(); } };
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', key, true);
      return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', key, true); };
    }, [shown]);
    const list = items || [];
    const unread = list.filter(item => !item.read);
    const fresh = unread.filter(item => Date.parse(item.created_at) > seen).length;
    const toggle = () => {
      if (!shown) { load(); const at = Date.now(); store.set('bell-seen', at); setSeen(at); window.dispatchEvent(new CustomEvent('vellum:youtube-bell-seen', {detail: at})); }
      setShown(!shown);
    };
    const markRead = ids => {
      setItems(current => (current || []).map(item => ids.includes(item.id) ? {...item, read: true} : item));
      api().readNotifications(ids).catch(load);
    };
    const openItem = item => { setShown(false); if (!item.read) markRead([item.id]); onOpen(asVideo(item)); };
    const groups = ['Today', 'This week', 'Older'].map(label => [label, list.filter(item => notificationGroup(item.created_at) === label)]).filter(([, rows]) => rows.length);
    return (
      <div className="yt-bell" ref={root}>
        <button type="button" className="yt-icon-btn" aria-label={'Notifications' + (fresh ? ', ' + fresh + ' new' : '')} title={window.VellumI18n.t("Notifications")} aria-expanded={shown} onClick={toggle}>
          {shown ? Icon.bellFilled : Icon.bell}{fresh > 0 && <span className="yt-bell-count" aria-hidden="true">{fresh > 9 ? '9+' : fresh}</span>}
        </button>
        {shown && (
          <section className="yt-bell-panel" aria-label={window.VellumI18n.t("YouTube notifications")}>
            <header><h2><T>Notifications</T></h2>{unread.length > 0 && <button type="button" onClick={() => markRead(unread.map(item => item.id))}><T>Mark all as read</T></button>}</header>
            <div className="yt-bell-list">
              {!items && (error ? <div className="yt-bell-empty">{error}</div> : <Loading/>)}
              {items && !list.length && <div className="yt-bell-empty">{Icon.bell}<strong><T>Your notifications live here</T></strong><span><T>New uploads from the channels you follow show up here.</T></span></div>}
              {groups.map(([label, rows]) => <div key={label}><h3>{label}</h3>{rows.map(item => <NotificationRow key={item.id} item={item} onOpen={openItem}/>)}</div>)}
            </div>
          </section>
        )}
      </div>
    );
  }

  function HistoryPage({cards, watchingId}) {
    const [items, setItems] = useState(null);
    const [total, setTotal] = useState(0);
    const [error, setError] = useState('');
    const sentinel = useRef(null);
    const loading = useRef(false);
    const load = offset => {
      if (loading.current) return;
      loading.current = true;
      api().history({offset, limit: PAGE}).then(page => {
        setItems(current => offset ? [...(current || []), ...page.items.filter(v => !(current || []).some(c => c.id === v.id))] : page.items);
        setTotal(page.total); setError('');
      }).catch(err => setError(err && err.message ? err.message : 'Could not load your history.')).finally(() => { loading.current = false; });
    };
    useEffect(() => { const timer = setTimeout(() => load(0), items && watchingId ? 8000 : 0); return () => clearTimeout(timer); }, [watchingId]);
    useAutoRefresh(() => load(0), 60000);
    // Bring in what was watched elsewhere on the account, when that was last read over 15 minutes ago.
    const [account, setAccount] = useState({busy: false, problem: ''});
    const reading = useRef(false);
    const readAccount = async force => {
      if (reading.current) return;
      reading.current = true;
      try {
        if (!force) {
          const status = await api().historyStatus();
          const last = Math.max(Date.parse(status.last_success_at) || 0, Date.parse(status.last_attempt_at) || 0);
          if (Date.now() - last < 15 * 60000) return;
        }
        setAccount({busy: true, problem: ''});
        const receipt = await api().refreshHistory();
        if (receipt.status !== 'applied') throw new Error(receipt.message || (receipt.error && receipt.error.message) || 'Could not read your YouTube history.');
        setAccount({busy: false, problem: ''});
        load(0);
      } catch (err) { setAccount({busy: false, problem: err && err.message ? err.message : 'Could not read your YouTube history.'}); }
      finally { reading.current = false; }
    };
    useEffect(() => { readAccount(false); }, []);
    useAutoRefresh(() => readAccount(false), 15 * 60000);
    const count = items ? items.length : 0;
    useEffect(() => {
      const node = sentinel.current;
      if (!node || count >= total) return undefined;
      const observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting) load(count); }, {rootMargin: '800px'});
      observer.observe(node);
      return () => observer.disconnect();
    }, [count, total]);
    if (!items) return error ? <div className="yt-empty">{error}</div> : <Loading/>;
    const days = [];
    items.forEach(item => { const label = dayLabel(item.watched_day); const at = days[days.length - 1]; if (at && at.label === label) at.items.push(item); else days.push({label, items: [item]}); });
    return (
      <div className="yt-history">
        <h1 className="yt-history-title"><T>Watch history</T></h1>
        {account.busy && <div className="yt-history-note" role="status"><T>Updating from YouTube…</T></div>}
        {account.problem && <div className="yt-history-note" role="status">{account.problem} <button type="button" onClick={() => readAccount(true)}><T>Try again</T></button></div>}
        {!items.length && <div className="yt-empty"><T>Videos you watch here show up in your history.</T></div>}
        {days.map(day => (
          <section key={day.items[0].watched_day} aria-label={day.label}>
            <h2 className="yt-section-title">{day.label}</h2>
            <div className="yt-result-list">{day.items.map(item => <VideoCard key={item.id} video={item} row {...cards}/>)}</div>
          </section>
        ))}
        <div ref={sentinel} className="yt-sentinel" aria-hidden="true"/>
      </div>
    );
  }

  /* Liked videos: the ones liked in Vellum, newest first. */
  function LikedPage({cards}) {
    const items = useLikedList();
    return (
      <div className="yt-history">
        <h1 className="yt-history-title"><T>Liked videos</T></h1>
        {!items.length && <div className="yt-empty"><T>Videos you like show up here. Use the thumbs up under a video.</T></div>}
        <div className="yt-result-list">{items.map(item => <VideoCard key={item.id} video={item} row {...cards}/>)}</div>
      </div>
    );
  }

  function SubscriptionsPage({cards, refresh, setRefresh, subCount, setSubCount}) {
    const [items, setItems] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const sentinel = useRef(null);
    const loadingMore = useRef(false);
    const load = useCallback(async ({reset = false} = {}) => {
      if (loadingMore.current) return;
      loadingMore.current = true;
      try {
        const page = await api().feed({offset: reset ? 0 : items.length, limit: PAGE});
        setItems(current => reset ? page.items : [...current, ...page.items.filter(v => !current.some(c => c.id === v.id))]);
        setTotal(page.total); setSubCount(page.subscriptions); setRefresh(page.refresh);
      } catch (err) { setError(err && err.message ? err.message : 'Could not load the feed.'); }
      finally { loadingMore.current = false; setLoading(false); }
    }, [items.length]);
    useEffect(() => { load({reset: true}); }, []);
    // Asking for the feed also has the backend check the channels when its copy is half an hour old.
    useAutoRefresh(() => load({reset: true}), 2 * 60000);
    // While a refresh runs, poll its progress and show new uploads when it finishes; a long
    // scrolled feed stays in place and is only replaced once the refresh is done.
    useEffect(() => {
      if (!refresh || !refresh.running) return undefined;
      const timer = setTimeout(() => {
        if (items.length <= PAGE) { load({reset: true}); return; }
        api().feed({offset: 0, limit: 1}).then(page => { if (page.refresh && !page.refresh.running) load({reset: true}); else setRefresh(page.refresh); }).catch(() => {});
      }, 1500);
      return () => clearTimeout(timer);
    }, [refresh]);
    useEffect(() => {
      const node = sentinel.current;
      if (!node) return undefined;
      const observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting && items.length < total) load(); }, {rootMargin: '800px'});
      observer.observe(node);
      return () => observer.disconnect();
    }, [items.length, total, load]);
    return (
      <React.Fragment>
        <h2 className="yt-section-title"><T>Latest</T></h2>
        {error && <div className="yt-empty">{error}</div>}
        {refresh && refresh.running && <div className="yt-refreshing"><T>Checking</T> {refresh.done} <T>of</T> {refresh.total} <T>channels for new uploads…</T></div>}
        {!loading && subCount === 0 && <div className="yt-empty"><T>No subscriptions found. Connect your account or import your YouTube Takeout in Plugins → YouTube to fill this feed.</T></div>}
        {!loading && subCount > 0 && !items.length && !(refresh && refresh.running) && <div className="yt-empty"><T>No uploads yet. Your channels are checked every half hour.</T></div>}
        <div className="yt-grid">{items.map(video => <VideoCard key={video.id} video={video} {...cards}/>)}</div>
        <div ref={sentinel} className="yt-sentinel" aria-hidden="true"/>
      </React.Fragment>
    );
  }

  /* One Short: plays (looping) only while it is the one in view; its neighbours warm up. */
  function ShortSlide({item, active, near, muted, setMuted, onChannel}) {
    const videoRef = useRef(null);
    const [details, setDetails] = useState(null);
    const [votes, setVotes] = useState(null);
    const [paused, setPaused] = useState(false);
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState('');
    const {dislikes} = usePrefs();
    // A Short loops, so it waits while another Vellum page is open.
    const onScreen = useContext(PageActive);
    const resume = useRef(false);
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      if (!onScreen) { resume.current = !v.paused; v.pause(); }
      else if (resume.current) { resume.current = false; v.play().catch(() => {}); }
    }, [onScreen]);
    useEffect(() => {
      if (!near || details) return undefined;
      const controller = new AbortController();
      api().watch(item.id, controller.signal).then(setDetails).catch(() => {});
      if (!active) api().prefetch(item.id).catch(() => {});
      return () => controller.abort();
    }, [near, item.id]);
    useEffect(() => {
      if (!active || !dislikes || votes) return undefined;
      const controller = new AbortController();
      api().votes(item.id, controller.signal).then(r => setVotes(r.votes || null)).catch(() => {});
      return () => controller.abort();
    }, [active, item.id]);
    useEffect(() => {
      if (!active) return undefined;
      const controller = new AbortController();
      let hls = null;
      setError(''); setPaused(false);
      const start = attempt => api().resolve(item.id, controller.signal, attempt).then(info => {
        const node = videoRef.current;
        if (controller.signal.aborted || !node) return;
        if (window.Hls && window.Hls.isSupported()) {
          hls = new window.Hls({capLevelToPlayerSize: true, maxBufferLength: 20});
          hls.on(window.Hls.Events.ERROR, (_, data) => {
            if (!data.fatal || controller.signal.aborted) return;
            hls.destroy(); hls = null;
            if (attempt < 2) start(attempt + 1); else setError('YouTube would not send this Short.');
          });
          hls.loadSource(info.hls); hls.attachMedia(node);
        } else node.src = info.hls;
        node.play().catch(() => {});
      }).catch(err => { if (!controller.signal.aborted) setError(err && err.message ? err.message : 'Could not play this Short.'); });
      start(0);
      return () => { controller.abort(); if (hls) hls.destroy(); const node = videoRef.current; if (node) { node.removeAttribute('src'); node.load(); } setProgress(0); };
    }, [active, item.id]);
    useEffect(() => { if (videoRef.current) videoRef.current.muted = muted; }, [muted, active]);
    const toggle = () => { const v = videoRef.current; if (!v) return; if (v.paused) { v.play().catch(() => {}); setPaused(false); } else { v.pause(); setPaused(true); } };
    const channel = (details && details.channel) || {};
    const title = (details && details.title) || item.title || '';
    return (
      <div className="yt-short" data-index={item.id}>
        <div className="yt-short-frame">
          <img className="yt-short-poster" src={item.thumbnail} alt="" referrerPolicy="no-referrer" aria-hidden="true"/>
          {active && <video ref={videoRef} className="yt-short-video" loop playsInline autoPlay muted={muted} aria-label={title} onClick={toggle}
            onTimeUpdate={event => { const v = event.currentTarget; if (isFinite(v.duration) && v.duration) setProgress(v.currentTime / v.duration); }}/>}
          {active && error && <div className="yt-stage-msg">{error}</div>}
          <div className="yt-short-top">
            <button type="button" className="yt-short-btn" aria-label={paused ? 'Play' : 'Pause'} onClick={toggle}>{paused ? Icon.play : Icon.pause}</button>
            <button type="button" className="yt-short-btn" aria-label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(!muted)}>{muted ? Icon.muted : Icon.volume}</button>
          </div>
          <div className="yt-short-info">
            {channel.name && <button type="button" className="yt-short-channel" onClick={() => onChannel({channel_id: channel.id, channel_name: channel.name, channel_avatar: channel.avatar})}>
              <Avatar src={channel.avatar} name={channel.name} size={32}/><span>{channel.name}</span></button>}
            <div className="yt-short-title">{title}</div>
          </div>
          {active && <span className="yt-short-progress" aria-hidden="true"><i style={{width: (progress * 100) + '%'}}/></span>}
        </div>
        <div className="yt-short-actions">
          <span className="yt-short-action">{Icon.like}<span>{(details && details.likes_text) || (votes ? compact(votes.likes) : 'Like')}</span></span>
          <span className="yt-short-action" title={votes ? votes.dislikes.toLocaleString() + ' dislikes (Return YouTube Dislike estimate)' : 'Dislike'}>{Icon.dislike}<span>{votes ? compact(votes.dislikes) : 'Dislike'}</span></span>
          <span className="yt-short-action"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg><span>{(details && details.comments_count_text) || 'Comments'}</span></span>
          <button type="button" className="yt-short-action" onClick={() => navigator.clipboard && navigator.clipboard.writeText('https://youtube.com/shorts/' + item.id).catch(() => {})}>{Icon.share}<span><T>Share</T></span></button>
        </div>
      </div>
    );
  }

  /* Shorts: a vertical feed, one Short at a time, scrolled or stepped with the arrow keys. */
  function ShortsPage({route, cards}) {
    const [items, setItems] = useState([]);
    const [token, setToken] = useState('');
    const [active, setActive] = useState(0);
    const [error, setError] = useState('');
    const [muted, setMutedState] = useState(() => store.get('shorts-muted', false));
    const onScreen = useContext(PageActive);
    const feed = useRef(null);
    const loading = useRef(false);
    const setMuted = on => { setMutedState(on); store.set('shorts-muted', on); };
    const load = (args, reset) => {
      if (loading.current) return;
      loading.current = true;
      api().shorts(args).then(page => {
        setItems(current => { const base = reset ? [] : current; const seen = new Set(base.map(v => v.id)); return [...base, ...page.items.filter(v => !seen.has(v.id))]; });
        setToken(page.continuation || '');
      }).catch(err => setError(err && err.message ? err.message : 'Could not load Shorts.')).finally(() => { loading.current = false; });
    };
    useEffect(() => { setItems([]); setActive(0); setError(''); loading.current = false; load({seed: route.seed || ''}, true); if (feed.current) feed.current.scrollTop = 0; }, [route.seed]);
    useEffect(() => { if (token && active >= items.length - 3) load({token}); }, [active, items.length, token]);
    useEffect(() => {
      const root = feed.current;
      if (!root) return undefined;
      const observer = new IntersectionObserver(entries => entries.forEach(entry => {
        if (entry.isIntersecting) setActive(Number(entry.target.dataset.slide));
      }), {root, threshold: 0.6});
      root.querySelectorAll('[data-slide]').forEach(node => observer.observe(node));
      return () => observer.disconnect();
    }, [items.length]);
    const step = delta => {
      const root = feed.current;
      const target = root && root.querySelector('[data-slide="' + Math.max(0, Math.min(items.length - 1, active + delta)) + '"]');
      if (target) target.scrollIntoView({behavior: 'smooth', block: 'start'});
    };
    useEffect(() => {
      if (!onScreen) return undefined;
      const onKey = event => {
        if (editable(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === 'ArrowDown' || event.key === 'PageDown') { event.preventDefault(); step(1); }
        else if (event.key === 'ArrowUp' || event.key === 'PageUp') { event.preventDefault(); step(-1); }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    });
    if (error && !items.length) return <div className="yt-empty">{error}</div>;
    if (!items.length) return <Loading/>;
    return (
      <div className="yt-shorts" ref={feed}>
        {items.map((item, i) => <div key={item.id} data-slide={i} className="yt-short-slot">
          <ShortSlide item={item} active={i === active} near={Math.abs(i - active) <= 1} muted={muted} setMuted={setMuted} onChannel={cards.onChannel}/></div>)}
        <div className="yt-short-nav">
          <button type="button" className="yt-short-btn" aria-label={window.VellumI18n.t("Previous Short")} disabled={active === 0} onClick={() => step(-1)}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          <button type="button" className="yt-short-btn" aria-label={window.VellumI18n.t("Next Short")} disabled={active >= items.length - 1} onClick={() => step(1)}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
        </div>
      </div>
    );
  }

  /* Downloads: progress while they run, then the file, with cancel, retry and remove. */
  function DownloadsPage({cards}) {
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const refresh = () => api().downloads().then(d => { setData(d); setError(''); }).catch(err => setError(err && err.message ? err.message : 'Could not load downloads.'));
    const running = data && data.jobs.some(j => j.status === 'running' || j.status === 'queued');
    useEffect(() => { refresh(); }, []);
    useEffect(() => { const timer = setTimeout(refresh, running ? 1000 : 4000); return () => clearTimeout(timer); }, [data]);
    const retry = job => api().download({video: job.video_id, format: job.format, title: job.title || undefined}).then(refresh).catch(() => {});
    if (!data) return error ? <div className="yt-empty">{error}</div> : <Loading/>;
    const finished = data.jobs.some(j => j.status !== 'running' && j.status !== 'queued');
    return (
      <div className="yt-downloads">
        <div className="yt-downloads-head">
          <h2 className="yt-section-title"><T>Downloads</T></h2>
          <button type="button" className="yt-chip" onClick={() => api().revealDownload('').catch(() => {})}>{Icon.folder}<span><T>Open folder</T></span></button>
          {finished && <button type="button" className="yt-chip" onClick={() => api().clearDownloads().then(refresh).catch(() => {})}><T>Clear finished</T></button>}
        </div>
        <div className="yt-card-meta"><T>Saved to</T> {data.folder}</div>
        {!data.tools.yt_dlp && <div className="yt-notice"><T>Downloads need the optional yt-dlp tool, which this install does not have.</T></div>}
        {data.tools.yt_dlp && !data.tools.ffmpeg && <div className="yt-notice"><T>FFmpeg is missing, so each video downloads as one file of up to 1080p instead of merging the best video and audio.</T></div>}
        {!data.jobs.length && <div className="yt-empty"><T>Nothing downloaded yet. Use Download under a video.</T></div>}
        <div className="yt-download-list">
          {data.jobs.map(job => (
            <div key={job.id} className={'yt-download ' + job.status}>
              <button type="button" className="yt-download-thumb" onClick={() => cards.onOpen({id: job.video_id, title: job.title})} aria-label={job.title || job.video_id}>
                <img src={job.thumbnail || 'https://i.ytimg.com/vi/' + job.video_id + '/mqdefault.jpg'} alt="" loading="lazy" referrerPolicy="no-referrer"/></button>
              <div className="yt-download-text">
                <button type="button" className="yt-card-title" onClick={() => cards.onOpen({id: job.video_id, title: job.title})}>{job.title || job.video_id}</button>
                <div className="yt-card-meta">{[job.format_label, job.channel].filter(Boolean).join(' • ')}</div>
                {job.status === 'running' && <React.Fragment>
                  <div className="yt-download-bar" role="progressbar" aria-valuenow={Math.round(job.progress * 100)} aria-label={'Downloading ' + (job.title || '')}><i style={{width: Math.max(2, job.progress * 100) + '%'}}/></div>
                  <div className="yt-card-meta">{job.detail}</div></React.Fragment>}
                {job.status === 'failed' && <div className="yt-download-error">{job.error || 'The download failed.'}</div>}
                {job.status === 'cancelled' && <div className="yt-card-meta"><T>Cancelled</T></div>}
              </div>
              <div className="yt-download-actions">
                {job.status === 'running' && <button type="button" className="yt-chip" onClick={() => api().cancelDownload(job.id).then(refresh).catch(() => {})}><T>Cancel</T></button>}
                {job.status === 'done' && <button type="button" className="yt-chip" onClick={() => api().revealDownload(job.id).catch(() => {})}>{Icon.folder}<span><T>Show in folder</T></span></button>}
                {(job.status === 'failed' || job.status === 'cancelled') && <button type="button" className="yt-chip" onClick={() => retry(job)}><T>Retry</T></button>}
                {job.status !== 'running' && <button type="button" className="yt-icon-btn" aria-label={'Remove ' + (job.title || 'download') + ' from the list'} title={window.VellumI18n.t("Remove from list")} onClick={() => api().removeDownload(job.id).then(refresh).catch(() => {})}>{Icon.close}</button>}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  /* Settings for the extras: SponsorBlock per category, DeArrow, dislikes, downloads. */
  function SettingsPage() {
    const p = usePrefs();
    const [folder, setFolder] = useState('');
    useEffect(() => { api().downloads().then(d => setFolder(d.folder)).catch(() => {}); }, []);
    const toggle = (key, label, help) => (
      <div className="yt-setting">
        <div className="yt-setting-text"><div className="yt-setting-name">{label}</div><div className="yt-card-meta">{help}</div></div>
        <button type="button" role="switch" aria-checked={!!p[key]} aria-label={label} className={'yt-switch' + (p[key] ? ' on' : '')} onClick={() => setPrefs({[key]: !p[key]})}><i/></button>
      </div>
    );
    return (
      <div className="yt-settings">
        <h2 className="yt-section-title"><T>Settings</T></h2>
        <section className="yt-settings-group" aria-labelledby="yt-sb-head">
          <h3 id="yt-sb-head"><T>SponsorBlock</T></h3>
          <div className="yt-card-meta yt-settings-note"><T>Community-marked parts of videos, coloured on the seek bar. SponsorBlock is asked with a short hash of the video id, so it does not learn which video you watch.</T></div>
          {SB_CATEGORIES.map(([id, label, color, help]) => {
            const choices = id === 'poi_highlight' || id === 'exclusive_access' ? [['show', 'Show'], ['off', 'Off']] : [['skip', 'Skip automatically'], ['show', 'Show a skip button'], ['off', 'Off']];
            return (
              <div className="yt-setting" key={id}>
                <i className="yt-sb-dot" style={{background: color}} aria-hidden="true"/>
                <div className="yt-setting-text"><div className="yt-setting-name">{label}</div><div className="yt-card-meta">{help}</div></div>
                <select className="yt-select" aria-label={label} value={p.sponsorblock[id]} onChange={event => setPrefs({sponsorblock: {...p.sponsorblock, [id]: event.target.value}})}>
                  {choices.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                </select>
              </div>
            );
          })}
        </section>
        <section className="yt-settings-group" aria-labelledby="yt-other-head">
          <h3 id="yt-other-head"><T>Titles and ratings</T></h3>
          {toggle('dearrow', 'DeArrow', 'Show community-written titles and thumbnails instead of clickbait. Hover a title to see the original.')}
          {toggle('dislikes', 'Return YouTube Dislike', 'Show an estimated dislike count next to likes. It is asked by video id.')}
        </section>
        <section className="yt-settings-group" aria-labelledby="yt-dl-head">
          <h3 id="yt-dl-head"><T>Downloads</T></h3>
          <div className="yt-setting">
            <div className="yt-setting-text"><div className="yt-setting-name"><T>Default format</T></div><div className="yt-card-meta"><T>Picked first in the Download menu.</T></div></div>
            <select className="yt-select" aria-label={window.VellumI18n.t("Default download format")} value={p.downloadFormat} onChange={event => setPrefs({downloadFormat: event.target.value})}>
              {DOWNLOAD_FORMATS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
          </div>
          <div className="yt-setting">
            <div className="yt-setting-text"><div className="yt-setting-name"><T>Folder</T></div><div className="yt-card-meta">{folder || '…'}</div></div>
            <button type="button" className="yt-chip" onClick={() => api().revealDownload('').catch(() => {})}>{Icon.folder}<span><T>Open</T></span></button>
          </div>
        </section>
      </div>
    );
  }

  const sameRoute = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const routeFromCommand = c => {
    const route = {page: c.page};
    if (c.page === 'search') Object.assign(route, {query: c.query, sort: c.sort, type: c.type});
    if (c.page === 'channel') route.channel = c.channel;
    if (c.page === 'playlist') route.playlist = c.playlist;
    Object.keys(route).forEach(k => route[k] === undefined && delete route[k]);
    return route;
  };

  /* Tabs, as in a browser. Each has its own page, history and video; one player plays at a time, and
     the tab it belongs to is the "owner". A tab without a video shows the owner's in the miniplayer. */
  const blankTab = (over = {}) => ({id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), route: {page: 'home'}, history: [], query: '',
    scroll: 0, pageScroll: 0, video: null, mini: false, queue: null, ...over});
  const keepVideo = v => v && v.id ? {id: v.id, title: v.title, channel_name: v.channel_name, channel_id: v.channel_id, channel_avatar: v.channel_avatar} : null;
  const saveTabs = (tabs, activeId) => store.set('tabs', {active: activeId, tabs: tabs.slice(0, 40).map(t => ({id: t.id, route: t.route, hint: t.hint, query: t.query,
    history: t.history.slice(-10), mini: t.mini, video: keepVideo(t.video),
    queue: t.queue && t.video ? {...t.queue, items: t.queue.items.slice(0, 100).map(keepVideo)} : null}))});
  const restoreTabs = () => {
    const saved = store.get('tabs', null);
    const list = (saved && Array.isArray(saved.tabs) ? saved.tabs : []).filter(t => t && t.id && t.route && t.route.page).map(t => blankTab(t));
    if (!list.length) list.push(blankTab());
    return {tabs: list, active: list.find(t => t.id === saved?.active) || list[0]};
  };
  const PAGE_NAMES = {home: 'Home', subscriptions: 'Subscriptions', history: 'History', liked: 'Liked videos', shorts: 'Shorts', downloads: 'Downloads', settings: 'Settings', channel: 'Channel', playlist: 'Playlist'};

  function TabStrip({tabs, activeId, playingId, label, onSelect, onClose, onNew, onWeb}) {
    const strip = useRef(null);
    useEffect(() => { const node = strip.current && strip.current.querySelector('[aria-selected="true"]'); if (node && node.scrollIntoView) node.scrollIntoView({block: 'nearest', inline: 'nearest'}); }, [activeId, tabs.length]);
    return (
      <div className="yt-tabstrip">
        <div className="yt-wtabs" role="tablist" aria-label={window.VellumI18n.t("YouTube tabs")} ref={strip}>
          {tabs.map(t => { const name = label(t); return (
            <div key={t.id} className={'yt-wtab' + (t.id === activeId ? ' on' : '')}
              onMouseDown={event => { if (event.button === 1) event.preventDefault(); }} onAuxClick={event => { if (event.button === 1) { event.stopPropagation(); onClose(t.id); } }}>
              <button type="button" role="tab" aria-selected={t.id === activeId} className="yt-wtab-name" title={name} onClick={() => onSelect(t.id)}>
                {t.id === playingId ? <span className="yt-wtab-icon" title={window.VellumI18n.t("Playing")}>{Icon.volume}</span> : t.video ? <img src={'https://i.ytimg.com/vi/' + t.video.id + '/default.jpg'} alt="" referrerPolicy="no-referrer"/>
                  : <svg viewBox="0 0 28 20" width="17" height="12" aria-hidden="true"><rect width="28" height="20" rx="5.5" fill="#ff0033"/><path d="M11.2 5.8l7.3 4.2-7.3 4.2z" fill="#fff"/></svg>}
                <span>{name}</span></button>
              <button type="button" className="yt-wtab-close" aria-label={'Close ' + name} title={window.VellumI18n.t("Close tab (Ctrl+W)")} onClick={() => onClose(t.id)}>{Icon.close}</button>
            </div>); })}
        </div>
        <button type="button" className="yt-wtab-new" aria-label={window.VellumI18n.t("New YouTube tab")} title={window.VellumI18n.t("New tab (Ctrl+T)")} onClick={onNew}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
        {onWeb && <button type="button" className="yt-wtab-web" title={window.VellumI18n.t("Open a web page beside YouTube")} aria-label={window.VellumI18n.t("Open a web page beside YouTube")} onClick={onWeb}><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg><span><T>Web</T></span></button>}
      </div>
    );
  }

  function YouTubePage({active = true, onShow, onWeb, sidebarPinned = true}) {
    const first = useRef(null);
    if (!first.current) first.current = restoreTabs();
    const start = first.current.active;
    const [tabs, setTabsState] = useState(first.current.tabs);
    const [tabId, setTabIdState] = useState(start.id);
    const [owner, setOwnerState] = useState(start.video ? start.id : null);
    const visited = useRef(new Set());
    visited.current.add(tabId);
    const closedTabs = useRef([]);
    const inTab = useRef(null);
    const pageRoot = useRef(null);
    const [narrow, setNarrow] = useState(false);
    const [route, setRoute] = useState(start.route);
    const [nowPlaying, setNowPlaying] = useState({title: '', paused: true});
    const [reload, setReload] = useState(0);
    const [pageKeys, setPageKeys] = useState({});
    const reloadPage = () => setPageKeys(keys => ({...keys, [now.current.tabId]: (keys[now.current.tabId] || 0) + 1}));
    const reloaded = useRef(0);
    const [history, setHistory] = useState(start.history);
    const [subs, setSubs] = useState([]);
    const [subCount, setSubCount] = useState(null);
    const [refresh, setRefresh] = useState(null);
    const [watching, setWatching] = useState(() => start.video ? {...start.video, hold: true, nonce: Date.now()} : null);
    const [mini, setMiniState] = useState(!!start.video && start.mini);
    const [queue, setQueueState] = useState(start.video ? start.queue : null);
    const [played, setPlayed] = useState(() => new Set());
    const [autoplay, setAutoplayState] = useState(() => store.get('autoplay', true));
    const [theater, setTheaterState] = useState(() => store.get('theater', false));
    const [query, setQuery] = useState(start.query || '');
    const [guideOpen, setGuideOpen] = useState(() => sidebarPinned !== false && window.innerWidth >= 1312);
    const scroller = useRef(null);
    const pageScroll = useRef(0);
    const playerRef = useRef(null);
    const applied = useRef(0);
    const lastReport = useRef(null);
    const upNextRef = useRef(null);
    // Current values for handlers registered once (window listeners, the App Action poller).
    const now = useRef({});
    now.current = {watching, mini, queue, autoplay, theater, route, history, active, onShow, tabs, tabId, owner, query, nowPlaying};

    useEffect(() => { api().subscriptions().then(r => setSubs(r.channels || [])).catch(() => {}); }, [refresh && refresh.finished_at]);

    const report = useCallback(state => {
      lastReport.current = state;
      // A video restored with its tab waits until it is played.
      if (state.paused === false) setWatching(was => was && was.hold && was.id === state.video_id ? {...was, hold: false} : was);
      if (state.video_id) setNowPlaying(was => was.id === state.video_id && was.title === state.title && was.paused === !!state.paused ? was : {id: state.video_id, title: state.title, paused: !!state.paused});
      const {mini: inMini, autoplay: auto, queue: q, theater: wide} = now.current;
      api().report({...state, theater: wide, miniplayer: inMini, autoplay: auto, queue: q ? q.items.map(v => v.id) : [],
        applied_seq: applied.current}).catch(() => {});
    }, []);
    const acknowledge = receipt => { const seq = receipt && receipt.result && receipt.result.seq; if (seq) applied.current = Math.max(applied.current, seq); };
    const restorePage = () => requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = pageScroll.current));

    const setQueue = next => { now.current.queue = next; setQueueState(next); };
    const closeVideo = () => {
      if (!now.current.watching) return false;
      api().report({closed: true, applied_seq: applied.current}).catch(() => {});
      setTabs(now.current.tabs.map(t => t.id === now.current.owner ? {...t, video: null, queue: null, mini: false} : t));
      setWatching(null); setMiniState(false); setOwner(null);
      now.current.watching = null;
      if (!now.current.mini) restorePage();
      return true;
    };
    // The miniplayer: the video keeps playing in a corner while the page underneath is browsed.
    const setMini = (on, {dispatch = true} = {}) => {
      const {watching: current, mini: inMini} = now.current;
      if (!current || on === inMini) return;
      // Expanding a video that belongs to another tab goes to that tab.
      if (!on && now.current.owner && now.current.owner !== now.current.tabId) { selectTab(now.current.owner, {expand: true}); if (dispatch) api().control({action: 'miniplayer', on}).then(acknowledge).catch(() => {}); return; }
      if (on) { setMiniState(true); restorePage(); }
      else {
        if (scroller.current) pageScroll.current = scroller.current.scrollTop;
        setMiniState(false);
        requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0));
      }
      now.current.mini = on;
      if (dispatch) api().control({action: 'miniplayer', on}).then(acknowledge).catch(() => {});
    };
    const go = (next, {replace = false} = {}) => {
      if (now.current.watching && !now.current.mini) setMini(true, {dispatch: false});
      // Shorts play on their own; the miniplayer pauses, as on youtube.com.
      if (next.page === 'shorts' && playerRef.current) playerRef.current.pause();
      if (sameRoute(next, now.current.route)) return;
      if (!replace) setHistory(h => [...h.slice(-30), now.current.route]);
      setRoute(next);
      setQuery(next.page === 'search' ? next.query || '' : '');
      requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0));
    };
    // Navigation from the page goes through youtube.navigate, the action Vellum uses too.
    const navigate = (next, hint) => {
      const where = takeTab();
      if (where) { newTab({route: next, hint}, where === 'background'); return; }
      if (hint) setTabs(now.current.tabs.map(t => t.id === now.current.tabId ? {...t, hint} : t));
      go(next);
      const args = {...next};
      delete args.date; delete args.duration; delete args.tab; delete args.seed;
      api().navigate(args).then(acknowledge).catch(() => {});
    };
    const back = () => {
      // Leaving the watch page keeps the video playing in the miniplayer, as on youtube.com.
      if (now.current.watching && !now.current.mini) { setMini(true, {dispatch: false}); return; }
      const h = now.current.history;
      if (!h.length) return;
      const previous = h[h.length - 1];
      setHistory(h.slice(0, -1));
      setRoute(previous);
      setQuery(previous.page === 'search' ? previous.query || '' : '');
    };
    // keepMini: the next video (queue or autoplay) stays in the miniplayer, as on youtube.com.
    const show = (video, {keepMini = false} = {}) => {
      const {watching: current, mini: inMini} = now.current;
      if (!(keepMini && inMini)) claim();
      const q = now.current.queue;
      if (q) { const at = q.items.findIndex(v => v.id === video.id); if (at >= 0 && at !== q.index) setQueue({...q, index: at}); }
      setWatching({...video, reload: false, hold: false, nonce: Date.now()});
      setPlayed(set => set.has(video.id) ? set : new Set([...set, video.id]));
      if (keepMini && inMini) return;
      if ((!current || inMini) && scroller.current) pageScroll.current = scroller.current.scrollTop;
      setMiniState(false); now.current.mini = false;
      requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0));
    };
    const open = video => {
      const where = takeTab();
      if (where) { newTab(video.is_short ? {route: {page: 'shorts', seed: video.id}} : {video}, where === 'background'); return; }
      // A Short opens in the Shorts player, followed by more Shorts.
      if (video.is_short) { navigate({page: 'shorts', seed: video.id}); return; }
      show(video); api().control({action: 'open', video: video.id}).then(acknowledge).catch(() => {}); };
    // Loads the open video again, from a fresh stream, where it was.
    const reloadVideo = ({dispatch = true} = {}) => {
      const {watching: current} = now.current;
      if (!current) return;
      const at = playerRef.current ? playerRef.current.time() : 0;
      setWatching({...current, nonce: Date.now(), reload: true, start: at > 0 ? at : current.start});
      if (dispatch) api().control({action: 'reload'}).then(acknowledge).catch(() => {});
    };
    const setTabs = list => { now.current.tabs = list; setTabsState(list); };
    const setOwner = id => { now.current.owner = id; setOwnerState(id); };
    // The tabs with what is on screen written into them.
    const captured = () => {
      const n = now.current, at = playerRef.current ? playerRef.current.time() : 0;
      return n.tabs.map(t => ({...t,
        ...(t.id === n.tabId ? {route: n.route, history: n.history, query: n.query, scroll: scroller.current ? scroller.current.scrollTop : 0, pageScroll: pageScroll.current} : {}),
        ...(t.id === n.owner ? {video: n.watching ? {...n.watching, title: n.watching.title || (n.nowPlaying.id === n.watching.id ? n.nowPlaying.title : ''), start: at > 0 ? at : n.watching.start} : null, queue: n.queue,
          ...(t.id === n.tabId ? {mini: n.mini} : {})} : {})}));
    };
    // The open tab starts a video: the one another tab was playing stays there, where it got to.
    const claim = () => {
      const n = now.current;
      if (n.owner === n.tabId) return;
      setTabs(captured());
      if (n.owner) setQueue(null);
      setOwner(n.tabId);
    };
    const takeTab = () => { const where = inTab.current; inTab.current = null; return where; };
    const selectTab = (id, {expand = false} = {}) => {
      const n = now.current;
      if (id === n.tabId && !expand) return;
      const list = captured(), t = list.find(item => item.id === id);
      if (!t) return;
      setTabs(list);
      n.tabId = id; setTabIdState(id);
      n.route = t.route; setRoute(t.route);
      n.history = t.history; setHistory(t.history);
      n.query = t.query; setQuery(t.query || '');
      pageScroll.current = t.pageScroll;
      let small = t.mini && !expand;
      if (t.video && t.id !== n.owner) {
        n.watching = {...t.video, nonce: Date.now(), reload: false, hold: false};
        setWatching(n.watching); setQueue(t.queue); setOwner(t.id);
        setPlayed(set => new Set([...set, t.video.id]));
      } else if (t.id !== n.owner) small = !!n.watching;
      n.mini = small; setMiniState(small);
      requestAnimationFrame(() => requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = t.scroll)));
    };
    const newTab = (over = {}, background = false) => {
      const tab = blankTab(over), list = now.current.tabs;
      const at = list.findIndex(t => t.id === now.current.tabId);
      // Tabs opened from one page line up after it, in the order they were opened.
      let to = at + 1;
      if (background) while (list[to] && list[to].from === now.current.tabId) to += 1;
      setTabs([...list.slice(0, to), {...tab, from: background ? now.current.tabId : undefined}, ...list.slice(to)]);
      if (background) return;
      selectTab(tab.id);
      if (!over.video && !over.route) requestAnimationFrame(() => { const input = document.querySelector('.yt-search input'); if (input) input.focus(); });
    };
    const closeTab = (id = now.current.tabId) => {
      const list = captured(), at = list.findIndex(t => t.id === id);
      if (at < 0) return;
      closedTabs.current = [...closedTabs.current.slice(-9), {tab: list[at], at}];
      visited.current.delete(id);
      if (now.current.owner === id) closeVideo();
      let rest = captured().filter(t => t.id !== id);
      if (!rest.length) rest = [blankTab()];
      const here = now.current.tabId === id;
      setTabs(rest);
      if (here) selectTab((rest[at] || rest[rest.length - 1]).id);
    };
    const reopenTab = () => {
      const last = closedTabs.current.pop();
      if (!last) return false;
      const list = now.current.tabs;
      setTabs([...list.slice(0, last.at), last.tab, ...list.slice(last.at)]);
      selectTab(last.tab.id);
      return true;
    };
    const tabLabel = t => {
      const here = t.id === tabId, at = here ? route : t.route;
      const own = t.id === owner ? watching : t.video;
      if (own && !(here ? mini : t.mini)) return (own.id === nowPlaying.id && nowPlaying.title) || own.title || 'Video';
      if (at.page === 'search') return at.query || 'Search';
      if (at.page === 'channel') { const sub = subs.find(s => s.channel_id === at.channel); return sub ? sub.name : t.hint || 'Channel'; }
      return at.page === 'playlist' ? t.hint || 'Playlist' : PAGE_NAMES[at.page] || 'YouTube';
    };
    useEffect(() => {
      const timer = setTimeout(() => saveTabs(captured(), now.current.tabId), 400);
      return () => clearTimeout(timer);
    }, [tabs, tabId, owner, route, mini, queue, watching && watching.id, nowPlaying.title]);
    // Vellum's tab shortcuts (Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+1-9, Ctrl+R) act on these tabs while this page is open.
    useEffect(() => {
      if (!active) return undefined;
      const handle = {
        open: () => { live.current.newTab(); return true; },
        close: () => { live.current.closeTab(); return true; },
        reopen: () => live.current.reopenTab(),
        step: offset => { const {tabs: list, tabId: id} = now.current; live.current.selectTab(list[(list.findIndex(t => t.id === id) + offset + list.length) % list.length].id); return true; },
        number: index => { const list = now.current.tabs, t = index === 9 ? list[list.length - 1] : list[index - 1]; if (t) live.current.selectTab(t.id); return true; },
        reload: () => { if (now.current.watching && !now.current.mini) live.current.reloadVideo(); else live.current.reloadPage(); return true; },
      };
      window.VellumUI.youtubeTabs = handle;
      return () => { if (window.VellumUI.youtubeTabs === handle) delete window.VellumUI.youtubeTabs; };
    }, [active]);
    // Ctrl+click and middle click open in a new tab behind this one (with Shift, in front).
    const opensTab = event => !event.target.closest('.yt-player,.yt-tabstrip,.yt-actions,.yt-mini-bar,.yt-search');
    const tabClick = event => {
      if (!(event.ctrlKey || event.metaKey) || !opensTab(event)) return;
      inTab.current = event.shiftKey ? 'front' : 'background';
      setTimeout(() => { inTab.current = null; }, 0);
    };
    const tabAuxClick = event => {
      const button = event.button === 1 && opensTab(event) && event.target.closest('.yt-card button,.yt-guide-row,.yt-bell-row,.yt-owner button,.yt-channel-row button,.yt-playlist-card button');
      if (!button || button.classList.contains('yt-card-action')) return;
      event.preventDefault();
      inTab.current = event.shiftKey ? 'front' : 'background';
      button.click();
      inTab.current = null;
    };
    // Beside a web page there is little width: one column, and the guide steps aside.
    const guideBefore = useRef(null);
    useEffect(() => {
      const node = pageRoot.current;
      if (!node || !window.ResizeObserver) return undefined;
      const observer = new ResizeObserver(([entry]) => { const w = entry.contentRect.width; if (w) setNarrow(w < 1000); });
      observer.observe(node);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      if (narrow) { guideBefore.current = guideOpen; setGuideOpen(false); }
      else if (guideBefore.current !== null) { setGuideOpen(guideBefore.current); guideBefore.current = null; }
    }, [narrow]);
    const setTheater = on => { setTheaterState(on); store.set('theater', on); };
    const setAutoplay = (on, {dispatch = true} = {}) => {
      setAutoplayState(on); store.set('autoplay', on); now.current.autoplay = on;
      if (dispatch) api().control({action: 'autoplay', on}).then(acknowledge).catch(() => {});
    };

    // The queue: a playlist being played, or videos added with "Add to queue".
    const queueNext = queue && queue.index + 1 < queue.items.length ? queue.items[queue.index + 1] : null;
    const playList = (items, info, index) => {
      if (!items[index]) return;
      const where = takeTab();
      if (where) { newTab({video: items[index], queue: {items: items.slice(), index, title: info.title, channel: info.channel_name, playlist: info.id}}, where === 'background'); return; }
      claim();
      setQueue({items: items.slice(), index, title: info.title, channel: info.channel_name, playlist: info.id});
      open(items[index]);
    };
    const playQueue = index => {
      const q = now.current.queue;
      if (!q || !q.items[index]) return;
      setQueue({...q, index});
      show(q.items[index], {keepMini: true});
      api().control({action: 'open', video: q.items[index].id}).then(acknowledge).catch(() => {});
    };
    const addToQueue = (video, {dispatch = true} = {}) => {
      const {queue: q, watching: current} = now.current;
      if (q && q.items.some(v => v.id === video.id)) return;
      if (q && q.items.length) setQueue({...q, items: [...q.items, video]});
      else if (current) setQueue({items: [current, video], index: 0, title: 'Queue'});
      else {
        // Nothing playing: the queued video starts in the miniplayer and the page stays.
        setQueue({items: [video], index: 0, title: 'Queue'});
        setOwner(now.current.tabId);
        if (scroller.current) pageScroll.current = scroller.current.scrollTop;
        setWatching({...video, nonce: Date.now()}); setMiniState(true); now.current.mini = true;
        setPlayed(set => new Set([...set, video.id]));
      }
      // Added by id alone (from Vellum): fill in the title and channel for the queue panel.
      if (!video.title) api().watch(video.id).then(d => {
        const q2 = now.current.queue;
        if (q2) setQueue({...q2, items: q2.items.map(v => v.id === video.id && !v.title ? {...v, title: d.title, channel_name: (d.channel || {}).name} : v)});
      }).catch(() => {});
      if (dispatch) api().control({action: 'queue', video: video.id}).then(acknowledge).catch(() => {});
    };
    const removeFromQueue = index => {
      const q = now.current.queue;
      if (!q) return;
      const items = q.items.filter((_, i) => i !== index);
      setQueue(items.length ? {...q, items, index: index < q.index ? q.index - 1 : q.index} : null);
    };
    const next = ({dispatch = true} = {}) => {
      const q = now.current.queue;
      const fromQueue = q && q.index + 1 < q.items.length ? q.items[q.index + 1] : null;
      const target = fromQueue || upNextRef.current;
      if (!target) return;
      if (fromQueue) setQueue({...q, index: q.index + 1});
      show(target, {keepMini: true});
      if (dispatch) api().control({action: 'next'}).then(acknowledge).catch(() => {});
    };
    const showChannel = item => item.channel_id && navigate({page: 'channel', channel: item.channel_id}, item.channel_name);
    const showPlaylist = item => navigate({page: 'playlist', playlist: item.id}, item.title);
    const cards = {onOpen: open, onChannel: showChannel, onPlaylist: showPlaylist, onQueue: addToQueue, onPlayList: playList};
    const live = useRef({});
    live.current = {go, show, closeVideo, setTheater, setMini, setAutoplay, addToQueue, next, back, reloadVideo, newTab, closeTab, selectTab, reopenTab, reloadPage};

    // Commands from App Actions (Vellum asking to open, pause, seek, search, queue...).
    const apply = useCallback(command => {
      const player = playerRef.current;
      const act = live.current;
      const {watching: current, route: here} = now.current;
      // Asked to show something while another Vellum page is open: come to the front.
      const front = () => { if (!now.current.active && now.current.onShow) now.current.onShow(); };
      if (command.action === 'navigate') { const target = routeFromCommand(command); if (!sameRoute(target, here) || (current && !now.current.mini)) { act.go(target); front(); } }
      else if (command.action === 'open' && command.new_tab && current) { act.newTab({video: {id: command.video, start: command.seconds}}); front(); }
      else if (command.action === 'open') {
        if (current && current.id === command.video && command.seconds == null && !now.current.mini) return;
        if (current && current.id === command.video && command.seconds == null) { act.setMini(false, {dispatch: false}); return; }
        act.show({id: command.video, start: command.seconds != null ? command.seconds : undefined});
        front();
      } else if (command.action === 'close') act.closeVideo();
      else if (command.action === 'theater') act.setTheater(command.on !== false);
      else if (command.action === 'miniplayer') act.setMini(command.on !== false, {dispatch: false});
      else if (command.action === 'autoplay') act.setAutoplay(command.on !== false, {dispatch: false});
      else if (command.action === 'queue') act.addToQueue({id: command.video}, {dispatch: false});
      else if (command.action === 'reload') act.reloadVideo({dispatch: false});
      else if (command.action === 'next') act.next({dispatch: false});
      else if (player) {
        if (command.action === 'play') player.play();
        else if (command.action === 'pause') player.pause();
        else if (command.action === 'seek') player.seek(command.seconds || 0);
        else if (command.action === 'speed') player.setRate(command.rate || 1);
      }
    }, []);
    useEffect(() => {
      let stopped = false, timer = 0;
      const poll = async () => {
        try {
          const state = await api().session();
          const fresh = (state.pending || []).filter(c => c.seq > applied.current);
          for (const command of fresh) { apply(command); applied.current = command.seq; }
          if (fresh.length) report({...(lastReport.current || {})});
        } catch {}
        if (!stopped) timer = setTimeout(poll, 1500);
      };
      poll();
      return () => { stopped = true; clearTimeout(timer); };
    }, [apply]);

    const submit = text => {
      const value = String(text || '').trim();
      if (!value) return;
      const id = videoIdFrom(value);
      if (id) { setQuery(''); open({id}); return; }
      const list = value.match(/[?&]list=([A-Za-z0-9_-]+)/);
      if (list) { navigate({page: 'playlist', playlist: list[1]}); return; }
      const channel = value.match(/^(?:https?:\/\/)?(?:www\.)?youtube\.com\/(@[\w.-]+|channel\/UC[\w-]{22})/);
      if (channel) { navigate({page: 'channel', channel: channel[1].replace('channel/', '')}); return; }
      navigate({page: 'search', query: value});
    };
    useEffect(() => {
      if (!active) return undefined;
      const onKey = event => {
        if (event.key === 'Escape' && !document.fullscreenElement && !editable(event.target) && !document.querySelector('.yt-menu')) live.current.back();
        // "/" focuses search, as on youtube.com.
        if (event.key === '/' && !editable(event.target) && !event.ctrlKey && !event.metaKey) { const input = document.querySelector('.yt-search input'); if (input) { event.preventDefault(); input.focus(); } }
      };
      // The mouse's back button goes back, as in a browser.
      const onMouse = event => { if (event.button === 3) { event.preventDefault(); live.current.back(); } };
      window.addEventListener('keydown', onKey);
      window.addEventListener('mouseup', onMouse);
      return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mouseup', onMouse); };
    }, [active]);
    // Leaving for another Vellum page ends full screen but not the video.
    useEffect(() => { if (!active && document.fullscreenElement && document.fullscreenElement.closest('.yt-page')) document.exitFullscreen().catch(() => {}); }, [active]);
    // Vellum's sidebar button shows and hides the guide while this page is open.
    useEffect(() => {
      const toggle = () => setGuideOpen(v => !v);
      window.addEventListener('vellum:youtube-guide-toggle', toggle);
      return () => window.removeEventListener('vellum:youtube-guide-toggle', toggle);
    }, []);
    useEffect(() => { if (!narrow) setGuideOpen(sidebarPinned !== false); }, [sidebarPinned, narrow]);
    useEffect(() => { window.dispatchEvent(new CustomEvent('vellum:youtube-guide-state', {detail: {visible: guideOpen}})); }, [guideOpen]);

    const togglePlay = () => { const p = playerRef.current; if (p) { if (p.paused()) p.play(); else p.pause(); } };
    const subscribedIds = useMemo(() => new Set(subs.map(s => s.channel_id)), [subs]);
    const progress = refresh && refresh.running && refresh.total ? refresh.done / refresh.total : null;
    const full = watching && !mini;
    const away = !active && !!watching && !watching.hold;
    // Another YouTube tab is open: the video plays on unseen in its own tab, as in a browser, and the
    // miniplayer only shows over that tab's own pages or over Vellum's other pages.
    const elsewhere = active && !!watching && !!owner && owner !== tabId;
    const guideRow = (page, label, icon) => (
      <button type="button" className={'yt-guide-row' + (route.page === page && !full ? ' active' : '')} onClick={() => navigate({page})}>{icon}<span>{label}</span></button>
    );
    // The logo goes to Home with new videos, as on youtube.com.
    const refreshHome = () => { navigate({page: 'home'}); setReload(n => n + 1); requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0)); };
    return (
      <PageActive.Provider value={active}>
      <div ref={pageRoot} className={'yt-page' + (guideOpen ? '' : ' yt-guide-closed') + (narrow ? ' yt-narrow' : '')} onClickCapture={tabClick} onAuxClick={tabAuxClick}
        onMouseDown={event => { if (event.button === 1 && event.target.closest('.yt-card,.yt-guide,.yt-bell-row,.yt-owner,.yt-channel-row')) event.preventDefault(); }}>
        <TabStrip tabs={tabs} activeId={tabId} playingId={watching && !nowPlaying.paused ? owner : null} label={tabLabel} onSelect={id => selectTab(id)} onClose={closeTab} onNew={() => newTab()} onWeb={onWeb}/>
        <header className="yt-masthead">
          {(history.length > 0 || full) && <button type="button" className="yt-icon-btn" aria-label={window.VellumI18n.t("Back")} title={window.VellumI18n.t("Back")} onClick={back}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M20 12H5M11 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>}
          {(full || route.page !== 'home') && <button type="button" className="yt-icon-btn" aria-label={full ? 'Reload video' : 'Reload page'} title={full ? 'Reload video' : 'Reload page'} onClick={full ? () => reloadVideo() : reloadPage}>{Icon.reload}</button>}
          <button type="button" className="yt-icon-btn" aria-label={guideOpen ? 'Hide guide' : 'Show guide'} onClick={() => { const next = !guideOpen; setGuideOpen(next); window.dispatchEvent(new CustomEvent('vellum:sidebar-pin', {detail:{visible:next}})); }}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          <button type="button" className="yt-logo" onClick={refreshHome} aria-label={window.VellumI18n.t("YouTube Home")} title={window.VellumI18n.t("Refresh Home")}>
            <svg viewBox="0 0 28 20" width="29" height="20" aria-hidden="true"><rect width="28" height="20" rx="5.5" fill="#ff0033"/><path d="M11.2 5.8l7.3 4.2-7.3 4.2z" fill="#fff"/></svg><span><T>YouTube</T></span>
          </button>
          <SearchBox value={query} onChange={setQuery} onSubmit={submit}/>
          <NotificationBell onOpen={open}/>
          {progress !== null && <div className="yt-progress" style={{transform: 'scaleX(' + progress + ')'}} role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-label={'Refreshing ' + refresh.done + ' of ' + refresh.total + ' channels'}/>}
        </header>
        <div className="yt-body">
          {guideOpen && (
            <nav className="yt-guide" aria-label={window.VellumI18n.t("Guide")}>
              {guideRow('home', 'Home', <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 10.5L12 4l8 6.5V20h-5.5v-6h-5v6H4z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>)}
              {guideRow('shorts', 'Shorts', Icon.shorts)}
              {guideRow('subscriptions', 'Subscriptions', <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 6h16v12H4zM10 9.5l4.5 2.5-4.5 2.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>)}
              <div className="yt-guide-head"><T>You</T></div>
              {guideRow('history', 'History', Icon.history)}
              {guideRow('liked', 'Liked videos', Icon.like)}
              {guideRow('downloads', 'Downloads', Icon.downloads)}
              {guideRow('settings', 'Settings', Icon.settings)}
              <div className="yt-guide-head"><T>Subscriptions</T>{subCount ? ' · ' + subCount : ''}</div>
              {subs.map(sub => (
                <button type="button" key={sub.channel_id} className={'yt-guide-row' + (route.page === 'channel' && route.channel === sub.channel_id && !full ? ' active' : '')} onClick={() => navigate({page: 'channel', channel: sub.channel_id})} title={sub.name}>
                  <Avatar src={sub.avatar} name={sub.name} size={24}/><span>{sub.name}</span>
                </button>
              ))}
            </nav>
          )}
          <main className={'yt-main' + (route.page === 'shorts' && !full ? ' yt-main-shorts' : '')} ref={scroller}>
            {watching && <PageActive.Provider value={active && !elsewhere}><div className={elsewhere ? 'yt-elsewhere' : 'yt-watch-host'} aria-hidden={elsewhere || undefined}><Watch video={watching} subscribed={subscribedIds.has(watching.channel_id)} theater={theater} onTheater={setTheater}
              onOpen={open} onChannel={showChannel} onQueueAdd={addToQueue} playerRef={playerRef} onReport={report}
              queue={queue} queueNext={queueNext} onQueuePlay={playQueue} onQueueRemove={removeFromQueue} onQueueClear={() => setQueue(null)}
              autoplay={autoplay} onAutoplay={setAutoplay} mini={mini || away} float={away} paused={nowPlaying.paused} onToggle={togglePlay} onMini={on => { if (active) setMini(on); else { setMini(false); if (onShow) onShow(); } }} onClose={closeVideo} onNext={() => next()}
              played={played} onUpNext={video => { upNextRef.current = video; }} onShowDownloads={() => navigate({page: 'downloads'})}/></div></PageActive.Provider>}
            {tabs.filter(t => visited.current.has(t.id)).map(t => {
              const here = t.id === tabId, at = here ? route : t.route;
              return <PageActive.Provider key={t.id} value={active && here}><div hidden={!!full || !here} key={pageKeys[t.id] || 0}>
                {at.page === 'home' && <HomePage cards={cards} go={navigate} watchingId={watching ? watching.id : ''} reload={reload} reloaded={reloaded}/>}
                {at.page === 'history' && <HistoryPage cards={cards} watchingId={watching ? watching.id : ''}/>}
                {at.page === 'liked' && <LikedPage cards={cards}/>}
                {at.page === 'subscriptions' && <SubscriptionsPage cards={cards} refresh={refresh} setRefresh={setRefresh} subCount={subCount} setSubCount={setSubCount}/>}
                {at.page === 'search' && <SearchPage key={at.query} route={at} go={go} cards={cards}/>}
                {at.page === 'channel' && <ChannelPage key={at.channel} route={at} go={go} cards={cards} subscribed={subscribedIds.has(at.channel)}/>}
                {at.page === 'playlist' && <PlaylistPage key={at.playlist} route={at} cards={cards}/>}
                {at.page === 'shorts' && here && !full && <ShortsPage route={at} cards={cards}/>}
                {at.page === 'downloads' && <DownloadsPage cards={cards}/>}
                {at.page === 'settings' && <SettingsPage/>}
              </div></PageActive.Provider>;
            })}
          </main>
        </div>
      </div>
      </PageActive.Provider>
    );
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.YouTubePage = YouTubePage;
})();
