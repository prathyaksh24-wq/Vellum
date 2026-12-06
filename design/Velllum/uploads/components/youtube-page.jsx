/* YouTube view: subscriptions feed from Takeout, YouTube's grid and watch layout, ad-free playback
   through the backend's HLS relay. Search, YouTube-style controls and comments come in later steps. */
(function () {
  const {useState, useEffect, useRef, useCallback} = React;
  const api = () => window.VellumApi.youtubePlayer;
  const PAGE = 60;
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

  function Avatar({src, name, size = 36}) {
    const [failed, setFailed] = useState(false);
    if (!src || failed) return <span className="yt-avatar yt-avatar-letter" style={{width:size,height:size}} aria-hidden="true">{(name || '?').trim().charAt(0).toUpperCase()}</span>;
    return <img className="yt-avatar" src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
  }

  function PlayerSurface({playback, onError}) {
    const videoRef = useRef(null);
    useEffect(() => {
      const video = videoRef.current;
      if (!video || !playback) return undefined;
      let hls = null;
      if (window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls({enableWorker:true, startLevel:-1, capLevelToPlayerSize:true, maxBufferLength:30, maxMaxBufferLength:90});
        hls.on(window.Hls.Events.ERROR, (_, data) => {
          if (!data.fatal) return;
          if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
          else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
          else onError('Playback stopped: ' + (data.details || 'unknown error'));
        });
        hls.loadSource(playback.hls);
        hls.attachMedia(video);
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = playback.hls;
      else { onError('This app cannot play HLS video.'); return undefined; }
      video.play().catch(() => {});
      return () => { if (hls) hls.destroy(); video.removeAttribute('src'); video.load(); };
    }, [playback && playback.hls]);
    return <video ref={videoRef} className="yt-video" controls playsInline autoPlay poster={playback ? playback.thumbnail : undefined} aria-label={playback ? playback.title : 'YouTube player'}/>;
  }

  function VideoCard({video, onOpen, onChannel, compact = false}) {
    const meta = [video.views_text, video.published_text].filter(Boolean).join(' • ');
    return (
      <div className={'yt-card' + (compact ? ' yt-card-compact' : '')}>
        <button type="button" className="yt-thumb" onClick={() => onOpen(video)} aria-label={video.title}>
          <img src={video.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer"/>
          {video.is_live ? <span className="yt-badge yt-badge-live">LIVE</span> : video.duration_text ? <span className="yt-badge">{video.duration_text}</span> : null}
        </button>
        <div className="yt-card-body">
          {!compact && <button type="button" className="yt-card-avatar" onClick={() => onChannel(video)} aria-label={video.channel_name}><Avatar src={video.channel_avatar} name={video.channel_name}/></button>}
          <div className="yt-card-text">
            <button type="button" className="yt-card-title" title={video.title} onClick={() => onOpen(video)}>{video.title}</button>
            <button type="button" className="yt-card-channel" onClick={() => onChannel(video)}>{video.channel_name}</button>
            {meta && <div className="yt-card-meta">{meta}</div>}
          </div>
        </div>
      </div>
    );
  }

  function Watch({video, upNext, onOpen, onChannel}) {
    const [playback, setPlayback] = useState(null);
    const [error, setError] = useState('');
    useEffect(() => {
      const controller = new AbortController();
      setPlayback(null); setError('');
      api().resolve(video.id, controller.signal).then(setPlayback).catch(err => { if (!controller.signal.aborted) setError(err && err.message ? err.message : 'Could not play this video.'); });
      return () => controller.abort();
    }, [video.id]);
    const title = video.title || (playback && playback.title) || '';
    const channel = video.channel_name || (playback && playback.author) || '';
    const meta = [video.views_text, video.published_text].filter(Boolean).join('  ');
    return (
      <div className="yt-watch">
        <div className="yt-watch-main">
          <div className="yt-stage">
            {playback ? <PlayerSurface playback={playback} onError={setError}/> : <div className="yt-stage-msg">{error || 'Loading…'}</div>}
          </div>
          {playback && error && <div className="yt-error" role="alert">{error}</div>}
          <h1 className="yt-watch-title">{title}</h1>
          <div className="yt-owner">
            <button type="button" className="yt-owner-avatar" onClick={() => onChannel(video)}><Avatar src={video.channel_avatar} name={channel} size={40}/></button>
            <div className="yt-owner-text"><button type="button" className="yt-owner-name" onClick={() => onChannel(video)}>{channel}</button></div>
          </div>
          {meta && <div className="yt-description"><b>{meta}</b></div>}
        </div>
        <aside className="yt-watch-side" aria-label="Up next">
          {upNext.map(item => <VideoCard key={item.id} video={item} compact onOpen={onOpen} onChannel={onChannel}/>)}
        </aside>
      </div>
    );
  }

  function YouTubePage() {
    const [items, setItems] = useState([]);
    const [total, setTotal] = useState(0);
    const [subs, setSubs] = useState([]);
    const [subCount, setSubCount] = useState(null);
    const [refresh, setRefresh] = useState(null);
    const [channel, setChannel] = useState(null);
    const [watching, setWatching] = useState(null);
    const [query, setQuery] = useState('');
    const [notice, setNotice] = useState('');
    const [guideOpen, setGuideOpen] = useState(() => window.innerWidth >= 1312);
    const [loading, setLoading] = useState(true);
    const scroller = useRef(null);
    const sentinel = useRef(null);
    const feedScroll = useRef(0);
    const loadingMore = useRef(false);

    const load = useCallback(async ({reset = false} = {}) => {
      if (loadingMore.current) return;
      loadingMore.current = true;
      try {
        const offset = reset ? 0 : items.length;
        const page = await api().feed({offset, limit:PAGE, channelId:channel ? channel.channel_id : ''});
        setItems(current => reset ? page.items : [...current, ...page.items.filter(v => !current.some(c => c.id === v.id))]);
        setTotal(page.total); setSubCount(page.subscriptions); setRefresh(page.refresh);
      } catch (err) {
        setNotice(err && err.message ? err.message : 'Could not load the feed.');
      } finally { loadingMore.current = false; setLoading(false); }
    }, [items.length, channel]);

    useEffect(() => { setLoading(true); load({reset:true}); }, [channel]);
    useEffect(() => { api().subscriptions().then(r => setSubs(r.channels || [])).catch(() => {}); }, [refresh && refresh.finished_at]);
    // While a refresh runs, poll its progress and show new uploads when it finishes.
    useEffect(() => {
      if (!refresh || !refresh.running) return undefined;
      // Keep a long scrolled feed in place: only the first page is replaced while channels refresh.
      const timer = setTimeout(() => {
        if (items.length <= PAGE) { load({reset:true}); return; }
        api().feed({offset:0, limit:1, channelId:channel ? channel.channel_id : ''}).then(page => {
          if (page.refresh && !page.refresh.running) load({reset:true}); else setRefresh(page.refresh);
        }).catch(() => {});
      }, 1500);
      return () => clearTimeout(timer);
    }, [refresh]);
    useEffect(() => {
      const node = sentinel.current;
      if (!node || watching) return undefined;
      const observer = new IntersectionObserver(entries => { if (entries[0].isIntersecting && items.length < total) load(); }, {root:scroller.current, rootMargin:'800px'});
      observer.observe(node);
      return () => observer.disconnect();
    }, [items.length, total, watching, load]);

    const open = video => {
      if (!watching && scroller.current) feedScroll.current = scroller.current.scrollTop;
      setWatching(video);
      requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = 0));
    };
    const back = () => { setWatching(null); requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = feedScroll.current)); };
    const showChannel = video => { setWatching(null); setChannel({channel_id:video.channel_id, name:video.channel_name, avatar:video.channel_avatar}); };
    const submit = event => {
      event.preventDefault();
      const id = videoIdFrom(query);
      if (id) { setNotice(''); open({id}); return; }
      if (query.trim()) setNotice('Searching YouTube comes in a later step. Paste a video link to play it now.');
    };
    useEffect(() => {
      const onKey = event => { if (event.key === 'Escape' && watching && !document.fullscreenElement) back(); };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [watching]);

    const upNext = watching ? items.filter(v => v.id !== watching.id).slice(0, 20) : [];
    const progress = refresh && refresh.running && refresh.total ? refresh.done / refresh.total : null;
    return (
      <div className={'yt-page' + (guideOpen ? '' : ' yt-guide-closed')}>
        <header className="yt-masthead">
          <button type="button" className="yt-icon-btn" aria-label={guideOpen ? 'Hide guide' : 'Show guide'} onClick={() => setGuideOpen(v => !v)}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          <button type="button" className="yt-logo" onClick={() => { setChannel(null); back(); }} aria-label="Subscriptions home">
            <svg viewBox="0 0 28 20" width="29" height="20" aria-hidden="true"><rect width="28" height="20" rx="5.5" fill="#ff0033"/><path d="M11.2 5.8l7.3 4.2-7.3 4.2z" fill="#fff"/></svg><span>YouTube</span>
          </button>
          <form className="yt-search" onSubmit={submit} role="search">
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search or paste a link" aria-label="Search or paste a YouTube link" spellCheck={false}/>
            <button type="submit" aria-label="Search"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></button>
          </form>
          <button type="button" className="yt-icon-btn" aria-label="Refresh subscriptions" title="Refresh subscriptions" disabled={!!(refresh && refresh.running)} onClick={() => api().refresh().then(r => setRefresh(r.refresh)).catch(() => {})}><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12 1M18 17A7 7 0 0 1 6 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></button>
          {progress !== null && <div className="yt-progress" style={{transform:'scaleX(' + progress + ')'}} role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-label={'Refreshing ' + refresh.done + ' of ' + refresh.total + ' channels'}/>}
        </header>
        <div className="yt-body">
          {guideOpen && (
            <nav className="yt-guide" aria-label="Subscriptions">
              <button type="button" className={'yt-guide-row' + (!channel && !watching ? ' active' : '')} onClick={() => { setChannel(null); back(); }}>
                <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 6h16v12H4zM10 9.5l4.5 2.5-4.5 2.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/></svg><span>Subscriptions</span>
              </button>
              <div className="yt-guide-head">Subscriptions{subCount ? ' · ' + subCount : ''}</div>
              {subs.map(sub => (
                <button type="button" key={sub.channel_id} className={'yt-guide-row' + (channel && channel.channel_id === sub.channel_id ? ' active' : '')} onClick={() => { setWatching(null); setChannel(sub); }} title={sub.name}>
                  <Avatar src={sub.avatar} name={sub.name} size={24}/><span>{sub.name}</span>
                </button>
              ))}
            </nav>
          )}
          <main className="yt-main" ref={scroller}>
            {notice && <div className="yt-notice" role="status">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice('')}>×</button></div>}
            {watching ? <Watch video={watching} upNext={upNext} onOpen={open} onChannel={showChannel}/> : (
              <React.Fragment>
                {channel && <div className="yt-channel-head"><Avatar src={channel.avatar} name={channel.name} size={56}/><h1>{channel.name}</h1><button type="button" className="yt-chip" onClick={() => setChannel(null)}>All subscriptions</button></div>}
                {refresh && refresh.running && <div className="yt-refreshing">Checking {refresh.done} of {refresh.total} channels for new uploads…</div>}
                {!loading && subCount === 0 && <div className="yt-empty">No subscriptions found. Import your YouTube Takeout in Plugins → YouTube to fill this feed.</div>}
                {!loading && subCount > 0 && !items.length && !(refresh && refresh.running) && <div className="yt-empty">No uploads yet. Use refresh to check your channels.</div>}
                <div className="yt-grid">
                  {items.map(video => <VideoCard key={video.id} video={video} onOpen={open} onChannel={showChannel}/>)}
                </div>
                <div ref={sentinel} className="yt-sentinel" aria-hidden="true"/>
              </React.Fragment>
            )}
          </main>
        </div>
      </div>
    );
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.YouTubePage = YouTubePage;
})();
