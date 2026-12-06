/* YouTube view: Home, Subscriptions (from Takeout), search, channel and playlist pages, watch page and player controls,
   ad-free playback through the backend's HLS relay. Vellum drives the player through the
   youtube.player App Action; the page applies those commands and reports where playback is. */
(function () {
  const {useState, useEffect, useRef, useCallback, useMemo, forwardRef, useImperativeHandle} = React;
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

  const Icon = {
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
    share: <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M14 5l7 6.5-7 6.5v-4c-5 0-8.5 1.5-11 5 1-5 4-9.5 11-10.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>,
    skip: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M6 6l9 6-9 6z" fill="currentColor"/><path d="M17 6h2.2v12H17z" fill="currentColor"/></svg>,
    mini: <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.8"/><rect x="12" y="12" width="7" height="5" rx="1" fill="currentColor"/></svg>,
    queue: <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M3 6h12M3 11h12M3 16h7M15 15v6M12 18h6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>,
    check: <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="var(--yt-bg)" strokeWidth="2" strokeLinecap="round"/></svg>,
  };

  function Avatar({src, name, size = 36}) {
    const [failed, setFailed] = useState(false);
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
  function SeekBar({duration, time, buffered, chapters, storyboard, onSeek, onScrub}) {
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
      <div className={'yt-seek' + (drag ? ' dragging' : '')} ref={bar} role="slider" tabIndex={-1} aria-label="Seek"
        aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(shown)} aria-valuetext={clock(shown) + ' of ' + clock(duration)}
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
        <i className="yt-seek-knob" style={{left: (duration ? shown / duration * 100 : 0) + '%'}}/>
        {preview && (
          <div className="yt-seek-preview" style={{left: Math.min(Math.max(preview.x, previewWidth / 2 + 4), preview.width - previewWidth / 2 - 4)}}>
            <Storyboard board={storyboard} time={preview.t}/>
            {previewChapter && previewChapter.title && <div className="yt-seek-chapter">{previewChapter.title}</div>}
            <div className="yt-seek-time">{clock(preview.t)}</div>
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
            {audios.length > 1 && <button type="button" className="yt-menu-row" onClick={() => setPanel('audio')}><span>Audio track</span><span className="yt-menu-value">{audioLabel}{Icon.next}</span></button>}
            {captions.length > 0 && <button type="button" className="yt-menu-row" onClick={() => setPanel('captions')}><span>Subtitles/CC</span><span className="yt-menu-value">{captionLabel}{Icon.next}</span></button>}
            <button type="button" className="yt-menu-row" onClick={() => setPanel('speed')}><span>Playback speed</span><span className="yt-menu-value">{rate === 1 ? 'Normal' : rate}{Icon.next}</span></button>
            {levels.length > 0 && <button type="button" className="yt-menu-row" onClick={() => setPanel('quality')}><span>Quality</span><span className="yt-menu-value">{qualityLabel}{Icon.next}</span></button>}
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
  const Player = forwardRef(function Player({playback, chapters, startAt, theater, onTheater, onError, onReport, onEnded, onNext, nextTitle,
    autoplay, onAutoplay, mini, onMini}, ref) {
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

    useEffect(() => {
      const video = videoRef.current;
      let hls = null;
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
          if (!data.fatal) return;
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else onError('Playback stopped: ' + (data.details || 'unknown error'));
        });
        hls.loadSource(playback.hls);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = playback.hls;
        if (startAt > 0) video.addEventListener('loadedmetadata', () => { video.currentTime = startAt; }, {once:true});
      } else { onError('This app cannot play HLS video.'); return undefined; }
      video.volume = volume; video.muted = muted;
      video.play().catch(() => {});
      return () => { hlsRef.current = null; if (hls) hls.destroy(); video.removeAttribute('src'); video.load(); };
    }, [playback.hls]);

    // Captions: one <track> per language; only the chosen one shows.
    useEffect(() => {
      const tracks = videoRef.current ? videoRef.current.textTracks : [];
      for (let i = 0; i < tracks.length; i++) tracks[i].mode = i === caption ? 'showing' : 'disabled';
      const track = caption >= 0 ? tracks[caption] : null;
      if (!track) return undefined;
      // Captions sit above the control bar, as on youtube.com, instead of under it.
      const lift = () => { for (const cue of Array.from(track.activeCues || [])) if (cue.line === 'auto') { cue.snapToLines = true; cue.line = -4; } };
      track.addEventListener('cuechange', lift);
      lift();
      return () => track.removeEventListener('cuechange', lift);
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

    const showFlash = kind => { setFlash({kind, at: Date.now()}); };
    const toggle = () => { const v = videoRef.current; if (!v) return; if (v.paused || v.ended) { v.play().catch(() => {}); showFlash('play'); } else { v.pause(); showFlash('pause'); } };
    const seek = t => { const v = videoRef.current; if (!v) return; const end = isFinite(v.duration) ? v.duration : duration; v.currentTime = Math.max(0, Math.min(end ? end - 0.1 : t, t)); setTime(v.currentTime); };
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
      seek, setRate,
    }), [duration]);

    useEffect(() => {
      const onChange = () => setFullscreen(document.fullscreenElement === shell.current);
      document.addEventListener('fullscreenchange', onChange);
      return () => document.removeEventListener('fullscreenchange', onChange);
    }, []);

    // YouTube's keyboard shortcuts, active while the watch page is open.
    useEffect(() => {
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
        else if (key === 'End') seek(duration);
        else if (key === '>' || (key === '.' && event.shiftKey)) setRate(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(rate) + 1)] || 1);
        else if (key === '<' || (key === ',' && event.shiftKey)) setRate(SPEEDS[Math.max(0, SPEEDS.indexOf(rate) - 1)] || 1);
        else if (key === '.' && v.paused) seek(v.currentTime + 1 / 30);
        else if (key === ',' && v.paused) seek(v.currentTime - 1 / 30);
        else if (/^[0-9]$/.test(key) && duration) seek(duration * Number(key) / 10);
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

    const live = playback.is_live || !isFinite(duration);
    const current = scrub !== null ? scrub : time;
    const chapter = chapterAt(chapters, current);
    const hidden = idle && playing && !panel && scrub === null;
    const events = {
      onPlay: () => { setPlaying(true); report({paused: false}); }, onPause: () => { setPlaying(false); report({paused:true}); },
      onWaiting: () => setWaiting(true), onPlaying: () => setWaiting(false), onCanPlay: () => setWaiting(false),
      onTimeUpdate: event => setTime(event.currentTarget.currentTime),
      onDurationChange: event => { const d = event.currentTarget.duration; if (isFinite(d) && d > 0) setDuration(d); else if (d === Infinity) setDuration(Infinity); },
      onProgress: event => { const b = event.currentTarget.buffered, t = event.currentTarget.currentTime; for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.5 && b.end(i) >= t) { setBuffered(b.end(i)); return; } },
      onRateChange: event => setRateState(event.currentTarget.playbackRate),
      onEnded: () => { setPlaying(false); report({paused:true}); if (onEnded) onEnded(); },
    };
    return (
      <div ref={shell} className={'yt-player' + (hidden ? ' yt-idle' : '') + (fullscreen ? ' yt-fullscreen' : '')} onMouseMove={wake} onMouseLeave={() => playing && setIdle(true)}>
        <video ref={videoRef} className="yt-video" playsInline autoPlay crossOrigin="anonymous" poster={playback.thumbnail} aria-label={playback.title}
          onClick={() => { if (panel) setPanel(null); else toggle(); }} onDoubleClick={toggleFullscreen} {...events}>
          {playback.captions.map(track => <track key={track.src} kind="subtitles" src={track.src} srcLang={track.lang} label={track.label}/>)}
        </video>
        {waiting && <div className="yt-spinner" aria-label="Loading"/>}
        {flash && <div key={flash.at} className={'yt-flash yt-flash-' + flash.kind} aria-hidden="true">{flash.kind === 'pause' ? Icon.pause : flash.kind === 'play' ? Icon.play : flash.kind === 'fwd' ? '+5' : '−5'}</div>}
        <div className="yt-controls" onClick={event => event.stopPropagation()}>
          {!live && duration > 0 && <SeekBar duration={duration} time={time} buffered={buffered} chapters={chapters} storyboard={playback.storyboard} onSeek={seek} onScrub={setScrub}/>}
          <div className="yt-control-row">
            <button type="button" className="yt-ctl" aria-label={playing ? 'Pause (k)' : 'Play (k)'} title={playing ? 'Pause (k)' : 'Play (k)'} onClick={toggle}>{playing ? Icon.pause : Icon.play}</button>
            {onNext && <button type="button" className="yt-ctl yt-ctl-next" aria-label="Next (SHIFT+n)" title={nextTitle ? 'Next: ' + nextTitle + ' (SHIFT+n)' : 'Next (SHIFT+n)'} onClick={onNext}>{Icon.skip}</button>}
            <div className="yt-volume">
              <button type="button" className="yt-ctl" aria-label={muted ? 'Unmute (m)' : 'Mute (m)'} title={muted ? 'Unmute (m)' : 'Mute (m)'} onClick={toggleMute}>{muted || volume === 0 ? Icon.muted : Icon.volume}</button>
              <input type="range" min="0" max="1" step="0.01" value={muted ? 0 : volume} aria-label="Volume" onChange={event => setVol(Number(event.target.value))}/>
            </div>
            <div className="yt-time">{live ? <span className="yt-live-dot">LIVE</span> : <span>{clock(current)} / {clock(duration)}</span>}</div>
            {chapter && chapter.title && <div className="yt-chapter-label" title={chapter.title}>• {chapter.title}</div>}
            <div className="yt-control-spacer"/>
            {onAutoplay && <button type="button" role="switch" aria-checked={!!autoplay} className={'yt-ctl yt-autoplay' + (autoplay ? ' on' : '')} aria-label={autoplay ? 'Autoplay is on' : 'Autoplay is off'} title={autoplay ? 'Autoplay is on' : 'Autoplay is off'} onClick={() => onAutoplay(!autoplay)}><span className="yt-autoplay-track"><span className="yt-autoplay-knob">{autoplay ? Icon.play : Icon.pause}</span></span></button>}
            {playback.captions.length > 0 && <button type="button" className={'yt-ctl' + (caption >= 0 ? ' yt-ctl-on' : '')} aria-pressed={caption >= 0} aria-label="Subtitles/closed captions (c)" title="Subtitles/closed captions (c)" onClick={() => setCaption(caption >= 0 ? -1 : 0)}>{Icon.cc}</button>}
            <div className="yt-menu-anchor">
              <button type="button" className={'yt-ctl yt-gear' + (panel ? ' open' : '')} aria-label="Settings" title="Settings" aria-haspopup="menu" aria-expanded={!!panel} onClick={event => { event.stopPropagation(); setPanel(panel ? null : 'main'); }}>{Icon.gear}</button>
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
            <div className="yt-chapters-head">Chapters</div>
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
            <button type="button" className={'yt-comment-author' + (comment.is_creator ? ' yt-creator' : '')} onClick={() => onChannel(author)}>{comment.author}{comment.verified && <span className="yt-verified" title="Verified">{Icon.check}</span>}</button>
            <span className="yt-comment-time">{comment.published_text}</span>
          </div>
          <div className={'yt-comment-text' + (long && !expanded ? ' yt-clamp-4' : '')}><RichText text={comment.text} onSeek={onSeek}/></div>
          {long && <button type="button" className="yt-more" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Read more'}</button>}
          <div className="yt-comment-toolbar">
            <span className="yt-comment-likes" title="Likes">{Icon.like}{comment.likes_text && <span>{comment.likes_text}</span>}</span>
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
        {page.busy && <div className="yt-spinner yt-spinner-small" aria-label="Loading replies"/>}
        {!page.busy && page.token && page.items.length > 0 && <button type="button" className="yt-replies-toggle" onClick={page.fetchPage}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><span>Show more replies</span></button>}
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
    if (details.title && !details.comments_token) return <section className="yt-comments" aria-label="Comments"><div className="yt-comments-off">Comments are turned off.</div></section>;
    if (!details.comments_token) return null;
    return (
      <section className="yt-comments" aria-label="Comments">
        <div className="yt-comments-head">
          <h2>{details.comments_count_text ? details.comments_count_text + ' Comments' : 'Comments'}</h2>
          {sorts.newest && <div className="yt-menu-anchor">
            <button type="button" className="yt-sort-btn" aria-haspopup="menu" aria-expanded={menu} onClick={event => { event.stopPropagation(); setMenu(!menu); }}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M4 7h16M7 12h10M10 17h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><span>Sort by</span></button>
            {menu && <div className="yt-sort-menu" role="menu">
              {[['top', 'Top comments'], ['newest', 'Newest first']].map(([key, label]) => (
                <button type="button" key={key} role="menuitemradio" aria-checked={sort === key} className={'yt-menu-item' + (sort === key ? ' selected' : '')} onClick={() => { setSort(key); setMenu(false); }}>{label}</button>
              ))}
            </div>}
          </div>}
        </div>
        {page.items.map(c => <Comment key={c.id} comment={c} onSeek={onSeek} onChannel={onChannel}/>)}
        {page.error && <div className="yt-card-meta">{page.error}</div>}
        {page.token && <div ref={page.sentinel} className="yt-sentinel">{page.busy && <div className="yt-spinner" aria-label="Loading comments"/>}</div>}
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

  function VideoCard({video, onOpen, onChannel, onPlaylist, onQueue, compact = false, row = false}) {
    const hover = useHoverPreview(video, !compact);
    if (video.type === 'channel') return <ChannelRow channel={video} onChannel={onChannel}/>;
    if (video.type === 'playlist') return <PlaylistCard playlist={video} onPlaylist={onPlaylist} onChannel={onChannel} row={row}/>;
    const meta = [video.views_text, video.published_text].filter(Boolean).join(' • ');
    return (
      <div className={'yt-card' + (compact ? ' yt-card-compact' : '') + (row ? ' yt-card-row' : '')} {...hover.handlers}>
        <button type="button" className="yt-thumb" onClick={() => onOpen(video)} aria-label={video.title}>
          <img src={video.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>
          {hover.previewing && <HoverPreview video={video}/>}
          {video.is_live ? <span className="yt-badge yt-badge-live">LIVE</span> : video.is_upcoming ? <span className="yt-badge">UPCOMING</span> : video.is_short ? <span className="yt-badge">SHORTS</span> : video.duration_text ? <span className="yt-badge">{video.duration_text}</span> : null}
          {video.progress > 0 && <span className="yt-watched" aria-label={'Watched ' + Math.round(video.progress * 100) + '%'}><i style={{width: Math.max(4, video.progress * 100) + '%'}}/></span>}
        </button>
        <div className="yt-card-body">
          {!compact && !row && <button type="button" className="yt-card-avatar" onClick={() => onChannel(video)} aria-label={video.channel_name}><Avatar src={video.channel_avatar} name={video.channel_name}/></button>}
          <div className="yt-card-text">
            <button type="button" className="yt-card-title" title={video.title} onClick={() => onOpen(video)}>{video.title}</button>
            {row && meta && <div className="yt-card-meta">{meta}</div>}
            {video.channel_name && <button type="button" className="yt-card-channel" onClick={() => onChannel(video)}>{row && <Avatar src={video.channel_avatar} name={video.channel_name} size={24}/>}<span>{video.channel_name}</span></button>}
            {!row && meta && <div className="yt-card-meta">{meta}</div>}
          </div>
          {onQueue && !video.is_live && <button type="button" className="yt-card-action" aria-label={'Add ' + video.title + ' to queue'} title="Add to queue" onClick={() => onQueue(video)}>{Icon.queue}</button>}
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
            <button type="button" className="yt-card-meta yt-link-muted" onClick={open}>View full playlist</button>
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
          <button type="button" className="yt-icon-btn" aria-label="Clear queue" title="Clear queue" onClick={onClear}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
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
              {!queue.playlist && i !== queue.index && <button type="button" className="yt-queue-remove" aria-label={'Remove ' + (item.title || 'video') + ' from queue'} title="Remove from queue" onClick={() => onRemove(i)}><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>}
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
      <div className="yt-upnext" role="dialog" aria-label="Up next">
        <div className="yt-upnext-label">Up next in {left}</div>
        <div className="yt-upnext-title">{video.title}</div>
        <div className="yt-upnext-channel">{[video.channel_name, video.views_text].filter(Boolean).join(' • ')}</div>
        <div className="yt-upnext-buttons">
          <button type="button" className="yt-upnext-cancel" onClick={onCancel}>Cancel</button>
          <button type="button" className="yt-upnext-play" onClick={onPlay}>Play now</button>
        </div>
      </div>
    );
  }

  // Autoplay picks the first related video that is a regular upload not already played this session.
  const autoplayPick = (related, played) => related.find(v => v.type !== 'playlist' && !v.is_short && !v.is_live && !v.is_upcoming && !played.has(v.id)) || null;

  function Watch({video, subscribed, theater, onTheater, onOpen, onChannel, onQueueAdd, playerRef, onReport, queue, onQueuePlay, onQueueRemove, onQueueClear,
    autoplay, onAutoplay, mini, onMini, onClose, onNext, queueNext, played, onUpNext}) {
    const [playback, setPlayback] = useState(null);
    const [details, setDetails] = useState(null);
    const [related, setRelated] = useState([]);
    const [more, setMore] = useState('');
    const [error, setError] = useState('');
    const [copied, setCopied] = useState(false);
    const [ended, setEnded] = useState(false);
    const sentinel = useRef(null);
    const loadingMore = useRef(false);
    useEffect(() => {
      const controller = new AbortController();
      setPlayback(null); setDetails(null); setRelated([]); setMore(''); setError(''); setEnded(false);
      // Both requests start together; the player waits for the resume position (or gives up on it).
      const watch = api().watch(video.id, controller.signal).catch(() => null);
      Promise.all([api().resolve(video.id, controller.signal), watch]).then(([info, page]) => {
        if (controller.signal.aborted) return;
        setDetails(page || {});
        setRelated(page && page.related && page.related.length ? page.related : []);
        setMore(page ? page.related_continuation || '' : '');
        setPlayback({...info, start: video.start != null ? video.start : page ? page.resume_at || 0 : 0});
      }).catch(err => { if (!controller.signal.aborted) { setError(err && err.message ? err.message : 'Could not play this video.'); watch.then(page => page && !controller.signal.aborted && (setDetails(page), setRelated(page.related || []))); } });
      return () => controller.abort();
    }, [video.id, video.nonce]);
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
    const title = info.title || video.title || (playback && playback.title) || '';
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
        {playback ? <Player ref={playerRef} key={playback.hls + (video.nonce || '')} playback={playback} startAt={playback.start} chapters={info.chapters || []}
          theater={theater} onTheater={onTheater} onError={setError} onEnded={finished} onNext={upNext ? onNext : null} nextTitle={upNext ? upNext.title : ''}
          autoplay={autoplay} onAutoplay={onAutoplay} mini={mini} onMini={onMini}
          onReport={state => onReport({...state, video_id:video.id, title, channel_name:channelName, up_next: upNext ? upNext.title || '' : ''})}/>
          : <div className="yt-stage-msg">{error || <div className="yt-spinner" aria-label="Loading"/>}</div>}
        {ended && upNext && <UpNext key={upNext.id} video={upNext} seconds={mini ? 5 : 8} onPlay={() => { setEnded(false); onNext(); }} onCancel={() => setEnded(false)}/>}
      </div>
    );
    // One grid in every layout (default, theater, miniplayer), so switching never remounts (and restarts) the player.
    return (
      <div className={'yt-watch' + (theater ? ' yt-theater' : '') + (mini ? ' yt-mini' : '')}>
        <div className="yt-watch-stage">
          {stage}
          {mini && <div className="yt-mini-bar">
            <button type="button" className="yt-mini-text" onClick={() => onMini(false)} title="Expand (i)">
              <span className="yt-mini-title">{title}</span>
              <span className="yt-card-meta">{queue && queue.items.length ? (queue.title || 'Queue') + ' • ' + (queue.index + 1) + ' / ' + queue.items.length : channelName}</span>
            </button>
            <button type="button" className="yt-icon-btn" aria-label="Expand (i)" title="Expand (i)" onClick={() => onMini(false)}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
            <button type="button" className="yt-icon-btn" aria-label="Close player" title="Close" onClick={onClose}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          </div>}
        </div>
        <div className="yt-watch-main">
          {playback && error && <div className="yt-error" role="alert">{error}</div>}
          <h1 className="yt-watch-title">{title}</h1>
          <div className="yt-owner">
            <button type="button" className="yt-owner-avatar" onClick={openChannel} aria-label={channelName}><Avatar src={avatar} name={channelName} size={40}/></button>
            <div className="yt-owner-text">
              <button type="button" className="yt-owner-name" onClick={openChannel}>{channelName}{channel.verified && <span className="yt-verified" title="Verified">{Icon.check}</span>}</button>
              {channel.subscribers_text && <div className="yt-owner-subs">{channel.subscribers_text}</div>}
            </div>
            {subscribed && <span className="yt-subscribed">Subscribed</span>}
            <div className="yt-actions">
              {info.likes_text && <span className="yt-pill" title="Likes">{Icon.like}<span>{info.likes_text}</span></span>}
              <button type="button" className="yt-pill" onClick={share}>{Icon.share}<span>{copied ? 'Link copied' : 'Share'}</span></button>
            </div>
          </div>
          <Description details={info} fallback={[video.views_text, video.published_text].filter(Boolean).join('  ')} onSeek={seekTo}/>
          <Comments key={video.id} details={info} onSeek={seekTo} onChannel={onChannel}/>
        </div>
        <aside className="yt-watch-side" aria-label="Related videos">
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
            onKeyDown={onKey} placeholder="Search or paste a link" aria-label="Search YouTube or paste a link" spellCheck={false} autoComplete="off"
            role="combobox" aria-expanded={open && suggestions.length > 0} aria-controls="yt-suggest" aria-activedescendant={active >= 0 ? 'yt-suggest-' + active : undefined}/>
          {open && suggestions.length > 0 && (
            <ul className="yt-suggest" id="yt-suggest" role="listbox">
              {suggestions.map((s, i) => <li key={s} id={'yt-suggest-' + i} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseDown={event => { event.preventDefault(); pick(s); }}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg><span>{s}</span></li>)}
            </ul>
          )}
        </div>
        <button type="submit" aria-label="Search"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
      </form>
    );
  }

  const Loading = () => <div className="yt-loading"><div className="yt-spinner" aria-label="Loading"/></div>;
  const MoreSentinel = ({more}) => more.token ? <div ref={more.sentinel} className="yt-sentinel">{more.busy && <div className="yt-spinner" aria-label="Loading"/>}</div> : null;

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
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg>Filters{active ? ' · ' + active : ''}</button>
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
        {page && !more.items.length && <div className="yt-empty">No results for “{route.query}”.</div>}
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
            {subscribed && <span className="yt-subscribed">Subscribed</span>}
          </div>
        </div>
        <div className="yt-tabs" role="tablist">
          {page.tabs.map(t => <button type="button" role="tab" key={t.kind} aria-selected={!!t.selected} className={'yt-tab' + (t.selected ? ' on' : '')} onClick={() => !t.selected && go({...route, tab: t.params}, {replace: true})}>{t.title}</button>)}
        </div>
        {page.chips.length > 0 && <div className="yt-chips">{page.chips.map(c => <button type="button" key={c.title} className={'yt-chip' + ((chip ? chip === c.title : c.selected) ? ' on' : '')} onClick={() => pickChip(c)}>{c.title}</button>)}</div>}
        {!more.items.length && <div className="yt-empty">Nothing here yet.</div>}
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
          {first && <button type="button" className="yt-play-all" onClick={() => playFrom(0)}>{Icon.play}<span>Play all</span></button>}
          {info.description && <p className="yt-playlist-desc">{info.description}</p>}
        </aside>
        <div className="yt-playlist-list">
          {!more.items.length && <div className="yt-empty">This playlist is empty.</div>}
          {more.items.map((item, i) => <div className="yt-playlist-entry" key={item.id}><span className="yt-playlist-index">{i + 1}</span><VideoCard video={item} row {...cards} onOpen={() => playFrom(i)}/></div>)}
          <MoreSentinel more={more}/>
        </div>
      </div>
    );
  }

  function HomePage({cards, go}) {
    const [page, setPage] = useState(null);
    useEffect(() => {
      const controller = new AbortController();
      api().home(controller.signal).then(setPage).catch(() => { if (!controller.signal.aborted) setPage({items: [], seeded: false}); });
      return () => controller.abort();
    }, []);
    if (!page) return <Loading/>;
    if (!page.items.length) return (
      <div className="yt-empty">Home fills with videos related to what you watch and search here.
        <div><button type="button" className="yt-chip on" onClick={() => go({page: 'subscriptions'})}>Go to Subscriptions</button></div></div>
    );
    return <div className="yt-grid">{page.items.map(item => <VideoCard key={item.id} video={item} {...cards}/>)}</div>;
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
        <h2 className="yt-section-title">Latest</h2>
        {error && <div className="yt-empty">{error}</div>}
        {refresh && refresh.running && <div className="yt-refreshing">Checking {refresh.done} of {refresh.total} channels for new uploads…</div>}
        {!loading && subCount === 0 && <div className="yt-empty">No subscriptions found. Import your YouTube Takeout in Plugins → YouTube to fill this feed.</div>}
        {!loading && subCount > 0 && !items.length && !(refresh && refresh.running) && <div className="yt-empty">No uploads yet. Use refresh to check your channels.</div>}
        <div className="yt-grid">{items.map(video => <VideoCard key={video.id} video={video} {...cards}/>)}</div>
        <div ref={sentinel} className="yt-sentinel" aria-hidden="true"/>
      </React.Fragment>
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

  function YouTubePage() {
    const [route, setRoute] = useState({page: 'subscriptions'});
    const [history, setHistory] = useState([]);
    const [subs, setSubs] = useState([]);
    const [subCount, setSubCount] = useState(null);
    const [refresh, setRefresh] = useState(null);
    const [watching, setWatching] = useState(null);
    const [mini, setMiniState] = useState(false);
    const [queue, setQueueState] = useState(null);
    const [played, setPlayed] = useState(() => new Set());
    const [autoplay, setAutoplayState] = useState(() => store.get('autoplay', true));
    const [theater, setTheaterState] = useState(() => store.get('theater', false));
    const [query, setQuery] = useState('');
    const [guideOpen, setGuideOpen] = useState(() => window.innerWidth >= 1312);
    const scroller = useRef(null);
    const pageScroll = useRef(0);
    const playerRef = useRef(null);
    const applied = useRef(0);
    const lastReport = useRef(null);
    const upNextRef = useRef(null);
    // Current values for handlers registered once (window listeners, the App Action poller).
    const now = useRef({});
    now.current = {watching, mini, queue, autoplay, theater, route, history};

    useEffect(() => { api().subscriptions().then(r => setSubs(r.channels || [])).catch(() => {}); }, [refresh && refresh.finished_at]);

    const report = useCallback(state => {
      lastReport.current = state;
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
      setWatching(null); setMiniState(false);
      if (!now.current.mini) restorePage();
      return true;
    };
    // The miniplayer: the video keeps playing in a corner while the page underneath is browsed.
    const setMini = (on, {dispatch = true} = {}) => {
      const {watching: current, mini: inMini} = now.current;
      if (!current || on === inMini) return;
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
      if (sameRoute(next, now.current.route)) return;
      if (!replace) setHistory(h => [...h.slice(-30), now.current.route]);
      setRoute(next);
      setQuery(next.page === 'search' ? next.query || '' : '');
      requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0));
    };
    // Navigation from the page goes through youtube.navigate, the action Vellum uses too.
    const navigate = next => {
      go(next);
      const args = {...next};
      delete args.date; delete args.duration; delete args.tab;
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
      const {watching: current, mini: inMini, queue: q} = now.current;
      if (q) { const at = q.items.findIndex(v => v.id === video.id); if (at >= 0 && at !== q.index) setQueue({...q, index: at}); }
      setWatching({...video, nonce: Date.now()});
      setPlayed(set => set.has(video.id) ? set : new Set([...set, video.id]));
      if (keepMini && inMini) return;
      if ((!current || inMini) && scroller.current) pageScroll.current = scroller.current.scrollTop;
      setMiniState(false); now.current.mini = false;
      requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0));
    };
    const open = video => { show(video); api().control({action: 'open', video: video.id}).then(acknowledge).catch(() => {}); };
    const setTheater = on => { setTheaterState(on); store.set('theater', on); };
    const setAutoplay = (on, {dispatch = true} = {}) => {
      setAutoplayState(on); store.set('autoplay', on); now.current.autoplay = on;
      if (dispatch) api().control({action: 'autoplay', on}).then(acknowledge).catch(() => {});
    };

    // The queue: a playlist being played, or videos added with "Add to queue".
    const queueNext = queue && queue.index + 1 < queue.items.length ? queue.items[queue.index + 1] : null;
    const playList = (items, info, index) => {
      if (!items[index]) return;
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
    const showChannel = item => item.channel_id && navigate({page: 'channel', channel: item.channel_id});
    const showPlaylist = item => navigate({page: 'playlist', playlist: item.id});
    const cards = {onOpen: open, onChannel: showChannel, onPlaylist: showPlaylist, onQueue: addToQueue, onPlayList: playList};
    const live = useRef({});
    live.current = {go, show, closeVideo, setTheater, setMini, setAutoplay, addToQueue, next, back};

    // Commands from App Actions (Vellum asking to open, pause, seek, search, queue...).
    const apply = useCallback(command => {
      const player = playerRef.current;
      const act = live.current;
      const {watching: current, route: here} = now.current;
      if (command.action === 'navigate') { const target = routeFromCommand(command); if (!sameRoute(target, here) || (current && !now.current.mini)) act.go(target); }
      else if (command.action === 'open') {
        if (current && current.id === command.video && command.seconds == null && !now.current.mini) return;
        if (current && current.id === command.video && command.seconds == null) { act.setMini(false, {dispatch: false}); return; }
        act.show({id: command.video, start: command.seconds != null ? command.seconds : undefined});
      } else if (command.action === 'close') act.closeVideo();
      else if (command.action === 'theater') act.setTheater(command.on !== false);
      else if (command.action === 'miniplayer') act.setMini(command.on !== false, {dispatch: false});
      else if (command.action === 'autoplay') act.setAutoplay(command.on !== false, {dispatch: false});
      else if (command.action === 'queue') act.addToQueue({id: command.video}, {dispatch: false});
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
    }, []);

    const subscribedIds = useMemo(() => new Set(subs.map(s => s.channel_id)), [subs]);
    const progress = refresh && refresh.running && refresh.total ? refresh.done / refresh.total : null;
    const full = watching && !mini;
    const guideRow = (page, label, icon) => (
      <button type="button" className={'yt-guide-row' + (route.page === page && !full ? ' active' : '')} onClick={() => navigate({page})}>{icon}<span>{label}</span></button>
    );
    return (
      <div className={'yt-page' + (guideOpen ? '' : ' yt-guide-closed')}>
        <header className="yt-masthead">
          {(history.length > 0 || full) && <button type="button" className="yt-icon-btn" aria-label="Back" title="Back" onClick={back}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M20 12H5M11 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>}
          <button type="button" className="yt-icon-btn" aria-label={guideOpen ? 'Hide guide' : 'Show guide'} onClick={() => setGuideOpen(v => !v)}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          <button type="button" className="yt-logo" onClick={() => navigate({page: 'home'})} aria-label="YouTube Home">
            <svg viewBox="0 0 28 20" width="29" height="20" aria-hidden="true"><rect width="28" height="20" rx="5.5" fill="#ff0033"/><path d="M11.2 5.8l7.3 4.2-7.3 4.2z" fill="#fff"/></svg><span>YouTube</span>
          </button>
          <SearchBox value={query} onChange={setQuery} onSubmit={submit}/>
          <button type="button" className="yt-icon-btn" aria-label="Refresh subscriptions" title="Refresh subscriptions" disabled={!!(refresh && refresh.running)} onClick={() => api().refresh().then(r => setRefresh(r.refresh)).catch(() => {})}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12 1M18 17A7 7 0 0 1 6 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
          {progress !== null && <div className="yt-progress" style={{transform: 'scaleX(' + progress + ')'}} role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-label={'Refreshing ' + refresh.done + ' of ' + refresh.total + ' channels'}/>}
        </header>
        <div className="yt-body">
          {guideOpen && (
            <nav className="yt-guide" aria-label="Guide">
              {guideRow('home', 'Home', <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 10.5L12 4l8 6.5V20h-5.5v-6h-5v6H4z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>)}
              {guideRow('subscriptions', 'Subscriptions', <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 6h16v12H4zM10 9.5l4.5 2.5-4.5 2.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg>)}
              <div className="yt-guide-head">Subscriptions{subCount ? ' · ' + subCount : ''}</div>
              {subs.map(sub => (
                <button type="button" key={sub.channel_id} className={'yt-guide-row' + (route.page === 'channel' && route.channel === sub.channel_id && !full ? ' active' : '')} onClick={() => navigate({page: 'channel', channel: sub.channel_id})} title={sub.name}>
                  <Avatar src={sub.avatar} name={sub.name} size={24}/><span>{sub.name}</span>
                </button>
              ))}
            </nav>
          )}
          <main className="yt-main" ref={scroller}>
            {watching && <Watch video={watching} subscribed={subscribedIds.has(watching.channel_id)} theater={theater} onTheater={setTheater}
              onOpen={open} onChannel={showChannel} onQueueAdd={addToQueue} playerRef={playerRef} onReport={report}
              queue={queue} queueNext={queueNext} onQueuePlay={playQueue} onQueueRemove={removeFromQueue} onQueueClear={() => setQueue(null)}
              autoplay={autoplay} onAutoplay={setAutoplay} mini={mini} onMini={on => setMini(on)} onClose={closeVideo} onNext={() => next()}
              played={played} onUpNext={video => { upNextRef.current = video; }}/>}
            <div hidden={!!full}>
              {route.page === 'home' && <HomePage cards={cards} go={navigate}/>}
              {route.page === 'subscriptions' && <SubscriptionsPage cards={cards} refresh={refresh} setRefresh={setRefresh} subCount={subCount} setSubCount={setSubCount}/>}
              {route.page === 'search' && <SearchPage key={route.query} route={route} go={go} cards={cards}/>}
              {route.page === 'channel' && <ChannelPage key={route.channel} route={route} go={go} cards={cards} subscribed={subscribedIds.has(route.channel)}/>}
              {route.page === 'playlist' && <PlaylistPage key={route.playlist} route={route} cards={cards}/>}
            </div>
          </main>
        </div>
      </div>
    );
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.YouTubePage = YouTubePage;
})();
