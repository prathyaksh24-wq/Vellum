/* YouTube view, step 1: paste a link, play it ad-free through the backend's HLS relay.
   Feed, watch page and YouTube-style controls come in later steps. */
(function () {
  const {useState, useEffect, useRef} = React;
  const LAST_KEY = 'vellum:youtube:last-video';

  function YouTubePlayerSurface({playback, onError}) {
    const videoRef = useRef(null);
    useEffect(() => {
      const video = videoRef.current;
      if (!video || !playback) return undefined;
      let hls = null;
      if (window.Hls && window.Hls.isSupported()) {
        hls = new window.Hls({enableWorker:true, lowLatencyMode:false, startLevel:-1, capLevelToPlayerSize:true, maxBufferLength:30, maxMaxBufferLength:90});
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
      } else {
        onError('This app cannot play HLS video.');
        return undefined;
      }
      video.play().catch(() => {});
      return () => { if (hls) hls.destroy(); video.removeAttribute('src'); video.load(); };
    }, [playback && playback.hls]);
    return <video ref={videoRef} className="yt-video" controls playsInline poster={playback ? playback.thumbnail : undefined} aria-label={playback ? playback.title : 'YouTube player'}/>;
  }

  function YouTubePage() {
    const [input, setInput] = useState(() => { try { return localStorage.getItem(LAST_KEY) || ''; } catch { return ''; } });
    const [playback, setPlayback] = useState(null);
    const [status, setStatus] = useState('idle');
    const [error, setError] = useState('');
    const pending = useRef(null);

    const open = async value => {
      const video = String(value || '').trim();
      if (!video) return;
      pending.current?.abort();
      const controller = new AbortController();
      pending.current = controller;
      setStatus('loading'); setError('');
      try {
        const info = await window.VellumApi.youtubePlayer.resolve(video, controller.signal);
        if (controller.signal.aborted) return;
        setPlayback(info); setStatus('ready');
        try { localStorage.setItem(LAST_KEY, video); } catch {}
      } catch (err) {
        if (controller.signal.aborted) return;
        setStatus('error'); setError(err && err.message ? err.message : 'Could not open that video.');
      }
    };
    useEffect(() => () => pending.current?.abort(), []);

    return (
      <div className="yt-page">
        <form className="yt-bar" onSubmit={e => { e.preventDefault(); open(input); }}>
          <span className="yt-logo" aria-hidden="true"><svg viewBox="0 0 28 20" width="28" height="20"><rect width="28" height="20" rx="5" fill="#ff0033"/><path d="M11 6l7 4-7 4z" fill="#fff"/></svg></span>
          <input className="yt-input" value={input} onChange={e => setInput(e.target.value)} placeholder="Paste a YouTube link or video id" aria-label="YouTube link or video id" spellCheck={false}/>
          <button className="yt-go" type="submit" disabled={!input.trim() || status === 'loading'}>{status === 'loading' ? 'Opening…' : 'Play'}</button>
        </form>
        <div className="yt-stage">
          {playback ? <YouTubePlayerSurface playback={playback} onError={message => { setStatus('error'); setError(message); }}/>
            : <div className="yt-empty">{status === 'loading' ? 'Finding the stream…' : 'Paste a link to play it here, without ads.'}</div>}
        </div>
        {error && <div className="yt-error" role="alert">{error}</div>}
        {playback && (
          <div className="yt-meta">
            <h1 className="yt-title">{playback.title}</h1>
            <div className="yt-channel">{playback.author}{playback.is_live ? <span className="yt-live">LIVE</span> : null}</div>
          </div>
        )}
      </div>
    );
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.YouTubePage = YouTubePage;
})();
