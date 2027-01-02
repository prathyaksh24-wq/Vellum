// Notifications in the style of Claude Code's desktop app: a quiet card stack in
// the bottom-right corner while you are in Vellum, and a native Windows
// notification (also bottom-right) when you are away. Clicking either opens
// what it is about. Anything can post one with window.VellumNotify.push(...).
(function () {
  const {useState, useEffect, useRef} = React;
  const MAX_VISIBLE = 3;
  const listeners = new Set();
  const queue = [];
  let nextId = 1;
  let activeTarget = '';

  // Notification sound: one shared AudioContext unlocked by the first gesture while a
  // sound mode is on, a short two-tone chime, and a cooldown so notices never overlap.
  const SOUND_SECONDS = 0.22;
  let audio = null;
  let soundUnlocked = false;
  let soundReady = false;
  let soundUntil = 0;

  function soundEnabled() {
    return window.VellumGeneral?.playSound ? window.VellumGeneral.playSound() : false;
  }

  function soundContext() {
    if (audio) return audio;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try { audio = new AudioContextClass(); } catch (_) { return null; }
    return audio;
  }

  function unlockSound() {
    if (!soundEnabled()) return;
    const context = soundContext();
    if (!context || context.state === 'running' || !context.resume) return;
    try {
      const resumed = context.resume();
      if (resumed?.catch) resumed.catch(() => {});
    } catch (_) {}
  }

  function syncSoundUnlock() {
    const enabled = soundEnabled();
    if (enabled === soundUnlocked) return;
    soundUnlocked = enabled;
    const method = enabled ? 'addEventListener' : 'removeEventListener';
    document[method]('pointerdown', unlockSound, true);
    document[method]('keydown', unlockSound, true);
  }

  function initSound() {
    if (soundReady) return true;
    if (!window.VellumGeneral) return false;
    soundReady = true;
    syncSoundUnlock();
    window.VellumGeneral.subscribe?.(syncSoundUnlock);
    return true;
  }
  if (!initSound()) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initSound, {once: true});
    window.addEventListener('load', initSound, {once: true});
  }

  function playSound() {
    if (!soundEnabled() || !audio || audio.state !== 'running') return;
    const context = audio;
    const now = context.currentTime;
    if (now < soundUntil) return;
    soundUntil = now + SOUND_SECONDS;
    try {
      [0, 0.09].forEach((delay, index) => {
        const oscillator = context.createOscillator(), gain = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(index ? 880 : 660, now + delay);
        gain.gain.setValueAtTime(0.0001, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.055, now + delay + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.12);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now + delay);
        oscillator.stop(now + delay + 0.13);
      });
    } catch (_) {}
  }

  function away() {
    return document.visibilityState === 'hidden' || !document.hasFocus();
  }

  function nativeNotify(note) {
    const desktop = window.VellumDesktop?.notifications;
    if (desktop) {
      // The app plays its own chime for sound modes, so never let the OS double it.
      desktop.show({title: note.title, body: note.body || '', target: note.target || '', silent: true}).catch(() => {});
      return true;
    }
    if (typeof Notification === 'undefined') return false;
    const show = () => {
      try {
        const native = new Notification(note.title, {body: note.body || '', tag: note.tag || undefined, silent: true});
        native.onclick = () => {window.focus(); openTarget(note.target);};
      } catch (_) {}
    };
    if (Notification.permission === 'granted') show();
    else if (Notification.permission !== 'denied') Notification.requestPermission().then(state => state === 'granted' && show());
    return true;
  }

  function openTarget(target) {
    if (!target) return;
    window.dispatchEvent(new CustomEvent('vellum:open-target', {detail: {target}}));
  }

  // {title, body?, source?, kind?: 'done'|'failed'|'info'|'video', target?, actionLabel?, onAction?, native?: 'away'|'always'|'never'}
  function push(input) {
    const note = {id: nextId++, kind: 'info', native: 'away', duration: 7000, ...input, createdAt: Date.now()};
    if (!note.title) return null;
    const isAway = away();
    // Never pop a toast or chime for the exact session the user is already viewing in focus.
    if (!isAway && note.target && activeTarget && String(note.target) === String(activeTarget) && note.forceWhenViewing !== true) return null;
    const general = window.VellumGeneral;
    if (general?.allowNotice && !general.allowNotice(note)) return null;
    if (!soundEnabled() || note.silent === true) note.silent = true;
    if (general?.showNative && !general.showNative(note)) note.native = 'never';
    if (note.native === 'always' || (note.native === 'away' && isAway)) nativeNotify(note);
    if (!note.silent) playSound();
    const toastOk = general?.showInApp
      ? (isAway ? note.alsoInApp !== false : general.showInApp())
      : (!isAway || note.alsoInApp !== false);
    if (toastOk) {
      queue.push(note);
      listeners.forEach(listener => listener());
    }
    return note.id;
  }

  function dismiss(id) {
    const index = queue.findIndex(note => note.id === id);
    if (index >= 0) queue.splice(index, 1);
    listeners.forEach(listener => listener());
  }

  function KindIcon({kind}) {
    if (kind === 'done') return <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>;
    if (kind === 'failed') return <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.4"/><path d="M8 4.8v3.8M8 10.9v.3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/></svg>;
    if (kind === 'video') return <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="3.5" width="12" height="9" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.4"/><path d="M7 6.2v3.6L10 8z" fill="currentColor"/></svg>;
    return <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.2 10.6V7.4a3.8 3.8 0 017.6 0v3.2l1 1.4H3.2zM6.6 13.4a1.5 1.5 0 002.8 0" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>;
  }

  function Toast({note}) {
    const [leaving, setLeaving] = useState(false);
    const timer = useRef(null);
    const remaining = useRef(note.duration);
    const started = useRef(Date.now());
    function close() {
      setLeaving(true);
      setTimeout(() => dismiss(note.id), 160);
    }
    function arm() {
      if (!note.duration) return;
      started.current = Date.now();
      timer.current = setTimeout(close, remaining.current);
    }
    function pause() {
      clearTimeout(timer.current);
      remaining.current = Math.max(1500, remaining.current - (Date.now() - started.current));
    }
    useEffect(() => {arm(); return () => clearTimeout(timer.current);}, []);
    const actionable = !!(note.target || note.onAction);
    function act() {
      if (note.onAction) note.onAction();
      else openTarget(note.target);
      close();
    }
    const time = window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(note.createdAt) : new Date(note.createdAt).toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'});
    return <article className={'vn-toast' + (leaving ? ' leaving' : '') + ' kind-' + note.kind}
      role={note.kind === 'failed' ? 'alert' : 'status'} onPointerEnter={pause} onPointerLeave={arm}>
      <button type="button" className="vn-toast-body" onClick={actionable ? act : undefined} disabled={!actionable}
        aria-label={actionable ? `${note.title}. ${note.actionLabel || 'Open'}` : undefined}>
        <span className="vn-toast-icon"><KindIcon kind={note.kind}/></span>
        <span className="vn-toast-text">
          <span className="vn-toast-meta"><span>{note.source || 'Vellum'}</span><time>{time}</time></span>
          <strong>{note.title}</strong>
          {note.body && <span className="vn-toast-detail">{note.body}</span>}
          {actionable && <span className="vn-toast-action">{note.actionLabel || 'Open'}</span>}
        </span>
      </button>
      <button type="button" className="vn-toast-close" aria-label={window.VellumI18n.t("Dismiss notification")} onClick={close}>
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/></svg>
      </button>
    </article>;
  }

  function NotificationToasts() {
    const [, setVersion] = useState(0);
    useEffect(() => {
      const listener = () => setVersion(value => value + 1);
      listeners.add(listener);
      const unsubscribe = window.VellumDesktop?.notifications?.subscribe?.(openTarget);
      return () => {listeners.delete(listener); unsubscribe?.();};
    }, []);
    const visible = queue.slice(-MAX_VISIBLE);
    const hidden = queue.length - visible.length;
    if (!visible.length) return null;
    return ReactDOM.createPortal(<section className="vn-toasts" aria-label={window.VellumI18n.t("Notifications")} aria-live="polite">
      {hidden > 0 && <button type="button" className="vn-toasts-more" onClick={() => {queue.splice(0, hidden); setVersion(v => v + 1);}}>+{hidden} <T>more · Clear</T></button>}
      {visible.map(note => <Toast key={note.id} note={note}/>)}
    </section>, document.body);
  }

  function setActiveTarget(target) { activeTarget = String(target || ''); }

  window.VellumNotify = {push, dismiss, away, setActiveTarget, NotificationToasts};
})();
