/* Bots mode routines and the Automations page, after OpenMausBot (Apache-2.0, Copyright 2026 Milind Soni and
   OpenMausBot contributors): src/components/RoutineCalendarPage.tsx (EventEditor, QuickComposer, EventDetails),
   routines/* (RoutineList, CalendarGrid, CalendarSidebar, MiniMonth, ResultsDestination, CronScheduleFields,
   LimitResetFields), TriggersPage.tsx and automations/* (NewAutomation, AutomationPanel, parts).
   Layout, sizes and wording follow it; bot faces and the app's name are Vellum's.
   This is Bots mode only: Vellum mode keeps its own Scheduled page. Routines live in the backend
   (/api/bots/routines, agent.bots.routines), which runs them on time and posts each report in the bot's chat. */
(function () {
  const {useState, useEffect, useRef, useMemo, useCallback} = React;
  const UI = window.VellumUI = window.VellumUI || {};
  const APP = 'Vellum';

  /* ---------- icons (lucide paths, ISC) ---------- */
  const P = {
    settings:'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    x:'M18 6 6 18M6 6l12 12',
    monitor:'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4',
    calendarClock:'M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5M16 2v4M8 2v4M3 10h5M17.5 17.5 16 16.3V14M22 16a6 6 0 1 1-12 0 6 6 0 0 1 12 0z',
    globe:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20',
    database:'M3 5a9 3 0 1 0 18 0 9 3 0 1 0-18 0M3 5v14a9 3 0 0 0 18 0V5M3 12a9 3 0 0 0 18 0',
    sparkles:'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0zM20 3v4M22 5h-4M4 17v2M5 18H3',
    cloud:'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z',
    box:'M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16ZM3.3 7 12 12l8.7-5M12 22V12',
    power:'M12 2v10M18.4 6.6a9 9 0 1 1-12.77.04',
    check:'M20 6 9 17l-5-5',
    checkCircle:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9 12l2 2 4-4',
    right:'m9 18 6-6-6-6', left:'m15 18-6-6 6-6', down:'m6 9 6 6 6-6',
    plus:'M5 12h14M12 5v14',
    file:'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7zM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8',
    repeat:'m2 9 3-3 3 3M13 18H7a2 2 0 0 1-2-2V6M22 15l-3 3-3-3M11 6h6a2 2 0 0 1 2 2v10',
    loader:'M21 12a9 9 0 1 1-6.219-8.56',
    maximize:'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
    back:'m12 19-7-7 7-7M19 12H5', fwd:'M5 12h14M12 5l7 7-7 7', reload:'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8M21 3v5h-5',
    zap:'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z',
    clock:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6h4.5',
    userPlus:'M2 21a8 8 0 0 1 13.292-6M10 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM19 16v6M22 19h-6',
    clip:'m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48',
    laptop:'M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16',
    search:'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.34-4.34',
    grip:'M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01',
    send:'M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zM21.854 2.147l-10.94 10.939',
    play:'M6 3l14 9-14 9V3z', pause:'M6 4h4v16H6zM14 4h4v16h-4z',
    pencil:'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4',
    trash:'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2',
    alert:'m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
    circleAlert:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 8v4M12 16h.01',
    appWindow:'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM10 4v4M2 8h20M6 4v4',
    share:'M18 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 16a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98',
    hand:'M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15',
    moon:'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z',
  };
  const Ic = ({n, s = 16, className, style}) => <svg className={'om-ic' + (className ? ' ' + className : '')} style={style} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]}/></svg>;
  const cx = (...parts) => parts.filter(Boolean).join(' ');

  /* ---------- primitives ---------- */
  const Switch = ({checked, onClick, label, disabled, className}) => <button type="button" role="switch" aria-checked={!!checked} aria-label={label} disabled={disabled} onClick={onClick} className={cx('om-switch', checked && 'on', className)}><span/></button>;
  // OpenMausBot's Select: a native select with its own 14px chevron (field / sm / md).
  // No object rest here: in-page Babel declares its helper globally and two files using it collide.
  const Select = props => { const rest = Object.assign({}, props); delete rest.size; delete rest.className; delete rest.children;
    return <span className={cx('om-select', 'om-select-' + (props.size || 'md'), props.className)}><select {...rest}>{props.children}</select><Ic n="down" s={14}/></span>; };
  // Menus and dialogs open with OpenMausBot's pop-in (scale .96, 6px rise, 200ms) and close with pop-out.
  function usePop(open) {
    const [mounted, setMounted] = useState(open);
    useEffect(() => { if (open) { setMounted(true); return; } if (!mounted) return; const timer = setTimeout(() => setMounted(false), 200); return () => clearTimeout(timer); }, [open, mounted]);
    return {shown:open || mounted, className:!open && mounted ? 'om-pop-out' : 'om-pop-in'};
  }
  function useEscape(onClose) { useEffect(() => { const key = event => { if (event.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]); }

  /* ---------- dates ---------- */
  const DAY = 86400000;
  const startOfDay = at => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const addDays = (at, n) => { const d = new Date(at); d.setDate(d.getDate() + n); return d.getTime(); };
  const pad = n => String(n).padStart(2, '0');
  const toDateInput = at => { const d = new Date(at); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const toTimeInput = at => { const d = new Date(at); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const fromDateTime = (date, time) => new Date(date + 'T' + (time || '00:00')).getTime();
  const atTime = (day, time) => { const [h, m] = String(time || '09:00').split(':').map(Number); const d = new Date(day); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); };
  const nextHour = () => { const d = new Date(Date.now() + 3600000); d.setMinutes(0, 0, 0); return d.getTime(); };
  const niceTime = at => window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(at) : new Date(at).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'});
  const niceDate = at => new Date(at).toLocaleDateString(undefined, {weekday:'long', month:'long', day:'numeric'});
  const dayName = (day, style = 'short') => new Date(2024, 0, 7 + day).toLocaleDateString(undefined, {weekday:style});
  const monthNames = () => Array.from({length:12}, (_, m) => new Date(2024, m, 1).toLocaleDateString(undefined, {month:'long'}));
  const durationLabel = minutes => minutes < 60 ? minutes + ' min' : minutes % 60 ? Math.floor(minutes / 60) + ' hr ' + (minutes % 60) + ' min' : (minutes / 60) + ' hr';
  const relDay = at => {
    const day = startOfDay(at), today = startOfDay(Date.now());
    if (day === today) return 'today ' + niceTime(at);
    if (day === addDays(today, 1)) return 'tomorrow ' + niceTime(at);
    if (day === addDays(today, -1)) return 'yesterday';
    return new Date(at).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'}) + ' ' + niceTime(at);
  };

  /* ---------- the store: /api/bots/routines (the backend runs them; this keeps the latest copy) ---------- */
  // Routines made before the backend lived in this device's storage: they are sent to the backend once.
  const KEY = 'vellum-bots-routines', IMPORTED_KEY = 'vellum-bots-routines-imported';
  const rapi = () => window.VellumApi && window.VellumApi.botRoutines;
  const readLocal = () => { try { const list = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(list) ? list : []; } catch { return []; } };
  const RUN_WORD = {completed:'Done', failed:'Failed', missed:'Missed', cancelled:'Stopped', running:'Running', queued:'Starting', waiting:'Needs you'};
  let cache = {list:rapi() ? [] : readLocal(), loaded:!rapi(), error:''};
  const changed = () => window.dispatchEvent(new CustomEvent('vellum-bots-routines-changed'));
  // The UI reads runs on each routine ({at, status} for the drawer's Recent runs; run keeps the backend row).
  const shape = data => {
    const runs = data.runs || [];
    return (data.routines || []).map(r => ({...r, runs:runs.filter(run => run.routineId === r.id).map(run => ({id:run.id, at:run.finishedAt || run.startedAt || run.scheduledFor,
      status:RUN_WORD[run.status] || run.status, run}))}));
  };
  let inflight = null;
  const refresh = () => {
    if (!rapi()) return Promise.resolve(cache.list);
    if (inflight) return inflight;
    inflight = rapi().list().then(data => { cache = {list:shape(data), loaded:true, error:''}; changed(); importLocalOnce(); return cache.list; })
      .catch(err => { cache = {...cache, loaded:true, error:String(err?.detail?.message || err?.message || 'Routines could not be loaded.')}; changed(); return cache.list; })
      .finally(() => { inflight = null; });
    return inflight;
  };
  const body = routine => { const copy = Object.assign({}, routine); delete copy.runs; delete copy.weekRuns; delete copy.nextRunAt; return copy; };
  function importLocalOnce() {
    if (localStorage.getItem(IMPORTED_KEY)) return;
    const local = readLocal();
    try { localStorage.setItem(IMPORTED_KEY, String(Date.now())); } catch { /* storage full */ }
    if (!local.length) return;
    Promise.all(local.map(r => rapi().create(body(r)).catch(() => null))).then(refresh);
  }
  const fail = err => { cache = {...cache, error:String(err?.detail?.message || err?.message || 'That change didn’t save.')}; changed(); refresh(); };
  const store = {
    all: () => cache.list,
    error: () => cache.error,
    save(routine) {
      if (!rapi()) return routine;
      const existing = cache.list.some(r => r.id === routine.id);
      cache = {...cache, error:'', list:existing ? cache.list.map(r => r.id === routine.id ? {...r, ...routine} : r) : [...cache.list, {...routine, runs:[]}]};
      changed();
      (existing ? rapi().update(routine.id, body(routine)) : rapi().create(body(routine))).then(refresh, fail);
      return routine;
    },
    patch(id, patch) {
      if (!rapi()) return;
      cache = {...cache, error:'', list:cache.list.map(r => r.id === id ? {...r, ...patch} : r)};
      changed();
      rapi().update(id, patch).then(refresh, fail);
    },
    remove(id) {
      if (!rapi()) return;
      cache = {...cache, error:'', list:cache.list.filter(r => r.id !== id)};
      changed();
      rapi().remove(id).then(refresh, fail);
    },
    setAll(enabled, botId) { if (rapi()) rapi().setAll(enabled, botId).then(refresh, fail); },
    runNow(id) { return rapi() ? rapi().runNow(id).then(result => { refresh(); window.dispatchEvent(new Event('vellum-bots-routine-started')); return result; }) : Promise.reject(new Error('Routines need the app.')); },
    refresh,
  };
  function useRoutines(botId) {
    const [list, setList] = useState(store.all);
    useEffect(() => {
      const sync = () => setList(store.all());
      window.addEventListener('vellum-bots-routines-changed', sync);
      refresh();
      // Runs finish on the backend: look again while the page is open.
      const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 15000);
      window.addEventListener('focus', refresh);
      return () => { window.removeEventListener('vellum-bots-routines-changed', sync); window.removeEventListener('focus', refresh); clearInterval(timer); };
    }, []);
    return botId ? list.filter(r => r.botId === botId) : list;
  }
  // Minute tick so "next" lines and the calendar's now-line stay current.
  function useMinuteTick() { const [, set] = useState(0); useEffect(() => { const id = setInterval(() => set(n => n + 1), 60000); return () => clearInterval(id); }, []); }

  /* ---------- schedules ---------- */
  const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6], WEEKDAYS = [1, 2, 3, 4, 5], INTERVAL_PRESETS = [5, 10, 15, 30, 60];
  const RUN_LIMIT_OPTIONS = [...Array.from({length:48}, (_, i) => (i + 1) * 5), 300, 360, 480, 720, 1440];
  const DEFAULT_RUN_LIMIT = 180;
  const sameDays = (a, b) => Boolean(a && a.length === b.length && a.every((d, i) => d === b[i]));
  const daysWord = days => days.map(d => dayName(d)).join(', ');
  function whenLabel(s) {
    if (!s) return 'On a custom schedule';
    if (s.type === 'once') return 'On ' + new Date(s.at).toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'}) + ' at ' + niceTime(s.at);
    if (s.type === 'daily') {
      const time = niceTime(atTime(Date.now(), s.time));
      if (s.weekdays.length === 7) return 'Every day at ' + time;
      if (sameDays(s.weekdays, WEEKDAYS)) return 'Every weekday at ' + time;
      return 'Every ' + daysWord(s.weekdays) + ' at ' + time;
    }
    if (s.type === 'interval') {
      const base = s.everyMinutes === 60 ? 'Every hour' : s.everyMinutes % 60 === 0 ? 'Every ' + s.everyMinutes / 60 + ' hours' : 'Every ' + s.everyMinutes + ' minutes';
      const days = !s.weekdays || s.weekdays.length === 7 ? base : sameDays(s.weekdays, WEEKDAYS) ? base + ' on weekdays' : base + ' on ' + daysWord(s.weekdays);
      return s.window ? days + ', ' + niceTime(atTime(Date.now(), s.window.start)) + '–' + niceTime(atTime(Date.now(), s.window.end)) : days;
    }
    if (s.type === 'cron') {
      const time = niceTime(atTime(Date.now(), s.time)), day = s.day === 'L' ? 'the last day' : 'day ' + s.day;
      if (s.choice === 'monthly') return 'Monthly on ' + day + ' at ' + time;
      if (s.choice === 'yearly') return 'Every ' + monthNames()[Number(s.month) - 1] + ' on ' + day + ' at ' + time;
      return 'On a custom schedule';
    }
    if (s.type === 'limit_reset') return (s.repeat === 'every_reset' ? 'Each time your ' : 'When your ') + engineName(s.engine) + ' limit resets';
    return 'On a custom schedule';
  }
  const engineName = id => ({vellum:'Vellum', claude:'Claude Code', codex:'Codex'})[id] || id || 'AI';
  // Occurrences of a schedule that start inside [from, to).
  function occurrences(s, from, to, cap = 60) {
    const out = [];
    if (!s) return out;
    if (s.type === 'once') { if (s.at >= from && s.at < to) out.push(s.at); return out; }
    for (let day = startOfDay(from); day < to && out.length < cap; day = addDays(day, 1)) {
      const wd = new Date(day).getDay(), date = new Date(day);
      if (s.type === 'daily') { if (s.weekdays.includes(wd)) out.push(atTime(day, s.time)); continue; }
      if (s.type === 'interval') {
        if (s.weekdays && !s.weekdays.includes(wd)) continue;
        const startAt = s.window ? atTime(day, s.window.start) : day, endAt = s.window ? atTime(day, s.window.end) : addDays(day, 1);
        const step = Math.max(5, s.everyMinutes) * 60000;
        let at = s.anchorAt > startAt ? s.anchorAt : startAt + ((step - ((startAt - s.anchorAt) % step)) % step);
        for (; at < endAt && out.length < cap; at += step) if (at >= from && at < to && (!s.endsAt || at <= s.endsAt)) out.push(at);
        continue;
      }
      if (s.type === 'cron' && s.choice !== 'cron') {
        const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
        const hit = s.day === 'L' ? date.getDate() === last : date.getDate() === Number(s.day);
        if (hit && (s.choice === 'monthly' || date.getMonth() + 1 === Number(s.month))) out.push(atTime(day, s.time));
      }
    }
    return out.filter(at => at >= from && at < to);
  }
  // The backend's next time when it's still ahead (it knows custom cron rules); else worked out here.
  const nextRunAt = r => { if (!r.enabled) return null; const now = Date.now(); if (r.nextRunAt && r.nextRunAt > now) return r.nextRunAt; const next = occurrences(r.schedule, now, now + 400 * DAY, 1); return next[0] ?? null; };
  const runningNow = r => (r.runs || []).some(run => run.status === 'Running' || run.status === 'Starting');
  // A one-time routine whose time has passed stays finished while Run now works on it, so its switch doesn't come and go.
  const finished = r => r.schedule?.type === 'once' && r.schedule.at < Date.now();
  // A run that went wrong and hasn't been seen, never a quiet counted skip: it needs the person.
  const problemRun = r => { const real = (r.runs || []).filter(x => !(x.run && x.run.skipped && !x.run.skipped.told)); const last = real[real.length - 1];
    return last && last.run && (last.run.status === 'failed' || last.run.status === 'missed') && !last.run.seenAt ? last.run : null; };

  /* ---------- automations (status lines, as OpenMausBot words them) ---------- */
  function statusOf(r) {
    const problem = problemRun(r);
    if (problem) return {state:'needs-you', reason:problem.error || 'Its last run didn’t finish.'};
    if (finished(r)) return runningNow(r) ? {state:'done', running:true, reason:'Running now…'} : {state:'done', reason:'Its time has passed. Edit it to pick a new time.'};
    return {state:r.enabled ? 'working' : 'paused'};
  }
  const STATUS_WORD = {working:'On', paused:'Paused', 'needs-you':'Needs you', done:'Done'};
  function statusLine(r) {
    const next = nextRunAt(r), runs = r.runs || [], last = runs[runs.length - 1];
    const parts = [];
    if (last) parts.push('last ran ' + relDay(last.at));
    if (r.enabled && next != null) parts.push('next: ' + relDay(next));
    if (!last) parts.push("hasn't run yet");
    if (r.schedule?.type === 'limit_reset' && r.enabled) parts.push('runs when the limit resets (time not known yet)');
    return parts.join(' · ');
  }
  const lowerFirst = text => text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
  const sentenceOf = (r, botName) => whenLabel(r.schedule) + ', ' + botName + ' ' + (r.description?.trim() ? lowerFirst(r.description.trim().split('\n')[0]) : "does what it's asked");
  function StatusMark({status, className}) {
    if (status.state === 'needs-you') return <Ic n="alert" s={15} className={cx('om-warn', className)}/>;
    if (status.running) return <Ic n="loader" s={14} className={cx('om-spin', className)}/>;
    if (status.state === 'done') return <Ic n="check" s={14} className={cx('om-ink3', className)}/>;
    return <span aria-hidden="true" className={cx('om-status-dot', status.state === 'working' ? 'on' : '', className)}/>;
  }

  /* ---------- the bot's routine list (computer panel Routines tab) ---------- */
  function RoutineList({routines, bots, onOpen, onLogs, onToggle}) {
    useMinuteTick();
    const sorted = [...routines].sort((a, b) => Number(b.enabled) - Number(a.enabled) || (nextRunAt(a) ?? Infinity) - (nextRunAt(b) ?? Infinity) || a.name.localeCompare(b.name));
    return <div className="om-space-3" aria-label={window.VellumI18n.t("Routines")}>
      {sorted.length === 0 && <div className="om-empty-dash"><Ic n="repeat" s={20} className="om-empty-ic"/><T>No schedules yet.</T></div>}
      {sorted.map(routine => {
        const bot = bots?.find(b => b.id === routine.botId), next = nextRunAt(routine), done = finished(routine);
        const last = (routine.runs || []).slice(-1)[0];
        return <article key={routine.id} className="om-routine" aria-label={routine.name}>
          <div className="om-row-start gap2">
            <button type="button" onClick={() => onOpen(routine)} className="om-routine-open">
              <span className="om-routine-name">{routine.name || 'Untitled routine'}</span>
              <span className="om-routine-sub">{bot && bot.name + ' · '}{whenLabel(routine.schedule)}</span>
            </button>
            {!done ? <Switch checked={routine.enabled} label={'Run ' + routine.name + ' on its schedule'} onClick={() => onToggle(routine)}/>
              : <span className="om-chip-state"><T>Done</T></span>}
          </div>
          {!done && <div className="om-routine-next">{routine.enabled ? (next != null ? 'Next ' + relDay(next) : routine.schedule?.type === 'limit_reset' ? 'Runs when the limit resets' : 'No upcoming run') : 'Paused'}</div>}
          <div className="om-row-between mt1">
            <div className="om-min om-12">{last ? <><span>{'Latest: ' + last.status}</span><span className="om-block om-11 om-dim">{relDay(last.at)}</span></> : <span className="om-dim"><T>Not run yet</T></span>}</div>
            <button type="button" onClick={() => onLogs(routine)} aria-label={'Run logs for ' + routine.name} className="om-logs-btn"><Ic n="file" s={12}/><T>Run logs</T></button>
          </div>
        </article>;
      })}
    </div>;
  }

  /* ---------- bot picker (EventEditor) ---------- */
  function BotPicker({bots, selected, locked, onChange}) {
    const [query, setQuery] = useState('');
    const Face = UI.BotFace;
    const filtered = bots.filter(bot => (bot.name + ' ' + (bot.title || '')).toLowerCase().includes(query.toLowerCase()));
    return <div className="om-botpicker">
      {!locked && bots.length > 5 && <label className="om-botpicker-search"><Ic n="search" s={14}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder={window.VellumI18n.t("Find a bot")}/></label>}
      <div className="om-botpicker-grid">
        {filtered.map(bot => {
          const active = selected.includes(bot.id);
          return <button key={bot.id} type="button" disabled={locked} onClick={() => onChange([bot.id])} className={cx('om-botpicker-item', active && 'on', locked && 'locked')}>
            {Face ? <Face bot={bot.id} face={bot.face} size={32} state={active ? 'done' : 'idle'}/> : <span className="om-face-fallback"/>}
            <span className="om-trunc om-13 om-medium om-grow">{bot.name}</span>
            {active && <Ic n="checkCircle" s={14} className="om-accent"/>}
          </button>;
        })}
      </div>
    </div>;
  }

  /* ---------- Post results to ---------- */
  function ResultsDestination({bot, threads, value, allowCurrent, onChange}) {
    const tasks = (threads || []).filter(t => t && t.id);
    return <div className="om-min om-space-15">
      <label htmlFor="om-results" className="om-label-12"><T>Post results to</T></label>
      <Select className="om-w-full" id="om-results" disabled={!bot} value={value === undefined ? (allowCurrent ? 'current' : 'new') : value === null ? 'new' : value} onChange={e => onChange(e.target.value === 'new' ? null : e.target.value === 'current' ? undefined : e.target.value)}>
        {allowCurrent && <option value="current"><T>Keep current destination</T></option>}
        <option value="new"><T>The bot's main thread</T></option>
        {tasks.length > 0 && <optgroup label={window.VellumI18n.t("No folder")}>{tasks.map(t => <option key={t.id} value={t.id}>{t.title || 'Untitled thread'}</option>)}</optgroup>}
      </Select>
      <p className="om-help"><T>Each run starts with fresh context. Dated results collect here, in the bot's main thread unless you choose another; full execution details stay in Run logs.</T></p>
    </div>;
  }

  /* ---------- New event / Edit routine (OpenMausBot EventEditor) ---------- */
  function recurrenceOf(s, at) {
    if (!s || s.type === 'once') return 'none';
    if (s.type === 'limit_reset') return 'limit_reset';
    if (s.type === 'interval') return 'interval';
    if (s.type === 'cron') return s.choice;
    if (s.weekdays.length === 7) return 'daily';
    if (sameDays(s.weekdays, WEEKDAYS)) return 'weekdays';
    if (s.weekdays.length === 1 && s.weekdays[0] === new Date(at).getDay()) return 'weekly';
    return 'custom';
  }
  const isCron = choice => choice === 'monthly' || choice === 'yearly' || choice === 'cron';

  function RoutineEditor({routine, seed = {}, bots, lockedBotId, initialBotId, threadsFor, advanced = true, plain, onClose, onSaved}) {
    const existing = routine || null;
    const s0 = existing?.schedule;
    const at0 = s0?.type === 'once' ? s0.at : s0?.type === 'daily' || s0?.type === 'cron' ? atTime(Date.now(), s0.time) : s0?.type === 'interval' ? s0.anchorAt : (seed.at || nextHour());
    const [name, setName] = useState(existing?.name ?? seed.name ?? '');
    const [description, setDescription] = useState(existing?.description ?? seed.description ?? '');
    const [date, setDate] = useState(toDateInput(at0)), [startTime, setStartTime] = useState(toTimeInput(at0));
    const [recurrence, setRecurrence] = useState(recurrenceOf(s0, at0));
    const [weekdays, setWeekdays] = useState(s0?.type === 'daily' ? s0.weekdays : [new Date(at0).getDay()]);
    const [intervalMinutes, setIntervalMinutes] = useState(s0?.type === 'interval' ? s0.everyMinutes : 30);
    const [intervalDays, setIntervalDays] = useState(s0?.type === 'interval' && s0.weekdays && s0.weekdays.length < 7 ? (sameDays(s0.weekdays, WEEKDAYS) ? 'weekdays' : 'custom') : 'every-day');
    const [intervalWeekdays, setIntervalWeekdays] = useState(s0?.type === 'interval' && s0.weekdays ? s0.weekdays : WEEKDAYS);
    const [intervalWindow, setIntervalWindow] = useState(s0?.type === 'interval' && s0.window ? 'custom' : 'all-day');
    const [windowStart, setWindowStart] = useState(s0?.window?.start || '09:00'), [windowEnd, setWindowEnd] = useState(s0?.window?.end || '17:00');
    const [intervalEnd, setIntervalEnd] = useState(s0?.type === 'interval' && s0.endsAt ? 'on-date' : 'never');
    const [intervalEndDate, setIntervalEndDate] = useState(s0?.endsAt ? toDateInput(s0.endsAt) : toDateInput(addDays(Date.now(), 30)));
    const [cron, setCron] = useState(s0?.type === 'cron' ? {expression:s0.expression || '', day:s0.day || '1', month:s0.month || '1', time:s0.time || '09:00', timeZone:s0.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone} : {expression:'0 9 1 * *', day:String(new Date(at0).getDate()), month:String(new Date(at0).getMonth() + 1), time:toTimeInput(at0), timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone});
    const [limitReset, setLimitReset] = useState(s0?.type === 'limit_reset' ? {engine:s0.engine, repeat:s0.repeat} : {engine:'vellum', repeat:'once'});
    const [timeoutMinutes, setTimeoutMinutes] = useState(existing?.timeoutMinutes ?? null);
    const [overlap, setOverlap] = useState(existing?.overlap || 'skip');
    const [runOnStartup, setRunOnStartup] = useState(!!existing?.runOnStartup);
    const [continuity, setContinuity] = useState(!!existing?.continuity);
    const [botIds, setBotIds] = useState(lockedBotId ? [lockedBotId] : existing ? [existing.botId] : initialBotId ? [initialBotId] : seed.botIds?.length ? seed.botIds : bots.length === 1 ? [bots[0].id] : []);
    const [resultsThreadId, setResultsThreadId] = useState(existing ? existing.resultsThreadId : seed.resultsThreadId);
    const [attachments, setAttachments] = useState(existing?.attachments || []);
    const [runOn, setRunOn] = useState(existing?.runOn || 'maus');
    const [computer, setComputer] = useState(existing?.computer ?? '');
    const [moreOpen, setMoreOpen] = useState(false);
    const [error, setError] = useState('');
    const fileInput = useRef(null), dialogRef = useRef(null);
    useEscape(onClose);
    useEffect(() => { dialogRef.current?.querySelector('input')?.focus(); }, []);
    const at = recurrence === 'none' || recurrence === 'weekly' ? fromDateTime(date, startTime) : atTime(Date.now(), startTime);
    const bot = bots.find(b => b.id === botIds[0]);
    const intervalInvalid = recurrence === 'interval' && !(Number.isInteger(intervalMinutes) && intervalMinutes >= 5 && intervalMinutes <= 1440);
    const intervalDaysInvalid = recurrence === 'interval' && intervalDays === 'custom' && intervalWeekdays.length === 0;
    const windowMinutes = (atTime(0, windowEnd) - atTime(0, windowStart)) / 60000;
    const intervalWindowInvalid = recurrence === 'interval' && intervalWindow === 'custom' && windowMinutes < (intervalMinutes || 5);
    const intervalEndInvalid = recurrence === 'interval' && intervalEnd === 'on-date' && fromDateTime(intervalEndDate, '23:59') < Date.now();
    const valid = name.trim() && botIds.length === 1 && !intervalInvalid && !intervalDaysInvalid && !intervalWindowInvalid && !intervalEndInvalid && (recurrence !== 'cron' || cron.expression.trim().split(/\s+/).length === 5);
    const schedule = () => {
      if (recurrence === 'none') return {type:'once', at};
      if (recurrence === 'interval') return {type:'interval', everyMinutes:intervalMinutes, anchorAt:atTime(Date.now(), startTime), weekdays:intervalDays === 'every-day' ? null : intervalDays === 'weekdays' ? WEEKDAYS : [...intervalWeekdays].sort(), window:intervalWindow === 'custom' ? {start:windowStart, end:windowEnd} : null, endsAt:intervalEnd === 'on-date' ? fromDateTime(intervalEndDate, '23:59') : null};
      if (recurrence === 'limit_reset') return {type:'limit_reset', ...limitReset};
      if (isCron(recurrence)) return {type:'cron', choice:recurrence, ...cron};
      const days = recurrence === 'daily' ? ALL_DAYS : recurrence === 'weekdays' ? WEEKDAYS : recurrence === 'weekly' ? [new Date(at).getDay()] : weekdays;
      return {type:'daily', time:startTime, weekdays:[...days].sort()};
    };
    const save = () => {
      if (!valid) { setError(!name.trim() ? 'Add a title.' : !botIds.length ? 'Choose a bot.' : 'Check the schedule.'); return; }
      const next = {...(existing || {id:'rt_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), createdAt:Date.now(), enabled:true, runs:[]}),
        botId:botIds[0], name:name.trim(), description, schedule:schedule(), timeoutMinutes, overlap, runOnStartup, continuity, resultsThreadId, attachments, runOn, computer:computer || null};
      store.save(next); onSaved?.(next); onClose();
    };
    const pickFiles = files => setAttachments(current => [...current, ...Array.from(files || []).map(file => ({id:'at_' + Math.random().toString(36).slice(2, 9), name:file.name, size:file.size}))]);
    const selectRecurrence = value => { setRecurrence(value); if (value === 'custom' && !weekdays.length) setWeekdays([new Date(at).getDay()]); };

    const whenControls = recurrence !== 'interval' && recurrence !== 'limit_reset' && !isCron(recurrence) && <div className="om-wrap-row">
      {recurrence === 'none' && <span className="om-12 om-medium om-dim"><T>Starts</T></span>}
      {recurrence === 'weekly' && <span className="om-12 om-medium om-dim"><T>On</T></span>}
      {(recurrence === 'none' || recurrence === 'weekly') && <input type="date" value={date} onChange={e => setDate(e.target.value)} className="om-field"/>}
      <input type="time" step={300} value={startTime} onChange={e => setStartTime(e.target.value)} className="om-field"/>
    </div>;
    const repeatSelect = <div className="om-wrap-row">
      <Ic n="repeat" s={14} className="om-dim"/>
      <Select aria-label={window.VellumI18n.t("Repeat")} value={recurrence} onChange={e => selectRecurrence(e.target.value)}>
        <option value="none"><T>Does not repeat</T></option>
        <option value="interval"><T>Every X minutes</T></option>
        <option value="daily"><T>Daily</T></option>
        <option value="weekdays"><T>Every weekday (Monday to Friday)</T></option>
        <option value="weekly">{'Weekly on ' + dayName(new Date(at).getDay())}</option>
        <option value="custom"><T>Selected weekdays</T></option>
        <option value="monthly"><T>Monthly</T></option>
        <option value="yearly"><T>Yearly</T></option>
        <option value="cron"><T>Custom cron (advanced)</T></option>
        <option value="limit_reset"><T>When my AI limit resets</T></option>
      </Select>
    </div>;
    const scheduleNote = <p className="om-help">{'Runs while ' + APP + ' is open on this computer. It can’t wake a sleeping computer; a run missed by less than 12 hours happens when the app is back. '}<button type="button" className="om-note-link" onClick={() => setError('Running routines 24/7 needs a Cloud, which ' + APP + ' doesn’t have yet.')}><T>To run routines 24/7, add a Cloud.</T></button></p>;
    const dayChips = (selected, toggle, label) => <div role="group" aria-label={label} className="om-day-chips">{ALL_DAYS.map(day => <button key={day} type="button" aria-pressed={selected.includes(day)} aria-label={dayName(day, 'long') + (selected.includes(day) ? ', selected' : ', not selected')} onClick={() => toggle(day)} className={cx('om-day-chip', selected.includes(day) && 'on')}>{dayName(day, 'narrow')}</button>)}</div>;
    const repeatDetails = <>
      {recurrence === 'limit_reset' && <div className="om-space-2 om-13">
        <div className="om-wrap-row"><span className="om-medium"><T>Which AI</T></span>
          <Select aria-label={window.VellumI18n.t("Which AI")} value={limitReset.engine} onChange={e => setLimitReset(v => ({...v, engine:e.target.value}))}>{['vellum', 'claude', 'codex'].map(id => <option key={id} value={id}>{engineName(id)}</option>)}</Select>
          <Select aria-label={window.VellumI18n.t("How often")} value={limitReset.repeat} onChange={e => setLimitReset(v => ({...v, repeat:e.target.value}))}><option value="once"><T>Once</T></option><option value="every_reset"><T>Every time it resets</T></option></Select></div>
        <div className="om-12 om-dim"><T>The reset time isn't known yet. It runs as soon as it is.</T></div>
      </div>}
      {isCron(recurrence) && <div className="om-space-3">
        {recurrence === 'cron' ? <label className="om-block om-space-15 om-12 om-dim"><span><T>Cron expression</T></span>
          <input value={cron.expression} onChange={e => setCron(v => ({...v, expression:e.target.value}))} placeholder="0 9 1 * *" spellCheck={false} autoComplete="off" className="om-field om-w-full om-mono"/>
          <span className="om-block om-11"><T>Five fields: minute, hour, day of month, month, day of week.</T></span></label>
        : <div className="om-wrap-row om-items-end">
          {recurrence === 'yearly' && <label className="om-space-15 om-12 om-dim"><span className="om-block"><T>Month</T></span><Select value={cron.month} onChange={e => setCron(v => ({...v, month:e.target.value}))}>{monthNames().map((m, i) => <option key={m} value={String(i + 1)}>{m}</option>)}</Select></label>}
          <label className="om-space-15 om-12 om-dim"><span className="om-block"><T>Day of the month</T></span><Select value={cron.day} onChange={e => setCron(v => ({...v, day:e.target.value}))}>{Array.from({length:31}, (_, i) => <option key={i} value={String(i + 1)}>{i + 1}</option>)}<option value="L"><T>Last day</T></option></Select></label>
          <label className="om-space-15 om-12 om-dim"><span className="om-block"><T>Time</T></span><input type="time" step={60} value={cron.time} onChange={e => setCron(v => ({...v, time:e.target.value}))} className="om-field"/></label>
        </div>}
        {recurrence !== 'cron' && Number(cron.day) > 28 && <p className="om-11 om-dim"><T>Months without that day are skipped.</T></p>}
        <label className="om-block om-space-15 om-12 om-dim"><span><T>Time zone</T></span><input value={cron.timeZone} onChange={e => setCron(v => ({...v, timeZone:e.target.value}))} placeholder={window.VellumI18n.t("America/New_York")} spellCheck={false} className="om-field om-w-full"/></label>
      </div>}
      {recurrence === 'custom' && dayChips(weekdays, day => setWeekdays(cur => cur.includes(day) ? (cur.length === 1 ? cur : cur.filter(v => v !== day)) : [...cur, day].sort()), 'Selected weekdays')}
      {recurrence === 'interval' && <div className="om-space-3">
        <div className="om-wrap-row om-13">
          <span className="om-medium"><T>Runs every</T></span>
          <Select aria-label={window.VellumI18n.t("How often this routine runs")} value={INTERVAL_PRESETS.includes(intervalMinutes) ? String(intervalMinutes) : 'custom'} onChange={e => setIntervalMinutes(e.target.value === 'custom' ? 0 : Number(e.target.value))}>{INTERVAL_PRESETS.map(m => <option key={m} value={m}>{m}</option>)}<option value="custom"><T>Custom…</T></option></Select>
          {!INTERVAL_PRESETS.includes(intervalMinutes) && <input type="number" min={5} max={1440} step={1} value={intervalMinutes || ''} onChange={e => setIntervalMinutes(Number(e.target.value))} aria-label={window.VellumI18n.t("Custom interval in minutes")} aria-invalid={intervalInvalid} autoFocus className={cx('om-field om-w-20 om-tabular', intervalInvalid && 'bad')}/>}
          <span><T>minutes</T></span>
        </div>
        <div className="om-wrap-row om-13">
          <span className="om-nowrap-row"><span className="om-medium"><T>On</T></span><Select aria-label={window.VellumI18n.t("Days this interval runs")} value={intervalDays} onChange={e => setIntervalDays(e.target.value)}><option value="every-day"><T>Every day</T></option><option value="weekdays"><T>Weekdays</T></option><option value="custom"><T>Custom…</T></option></Select></span>
          <span aria-hidden="true" className="om-dim">·</span>
          <span className="om-nowrap-row"><span className="om-medium"><T>During</T></span><Select aria-label={window.VellumI18n.t("Hours this interval runs")} value={intervalWindow} onChange={e => setIntervalWindow(e.target.value)}><option value="all-day"><T>All day</T></option><option value="custom"><T>Custom hours…</T></option></Select></span>
          <span aria-hidden="true" className="om-dim">·</span>
          <span className="om-nowrap-row"><span className="om-medium"><T>Ends</T></span><Select aria-label={window.VellumI18n.t("When this interval ends")} value={intervalEnd} onChange={e => setIntervalEnd(e.target.value)}><option value="never"><T>Never</T></option><option value="on-date"><T>On a date…</T></option></Select></span>
        </div>
        {intervalDays === 'custom' && <div><div className="om-11 om-medium om-dim om-mb2"><T>Choose the days</T></div>{dayChips(intervalWeekdays, day => setIntervalWeekdays(cur => cur.includes(day) ? cur.filter(v => v !== day) : [...cur, day].sort()), 'Custom interval days')}</div>}
        {intervalWindow === 'custom' && <div className="om-wrap-row om-12"><span className="om-medium om-dim"><T>Run between</T></span><input aria-label={window.VellumI18n.t("Interval window start")} type="time" step={300} value={windowStart} onChange={e => setWindowStart(e.target.value)} className={cx('om-field', intervalWindowInvalid && 'bad')}/><span className="om-dim"><T>and</T></span><input aria-label={window.VellumI18n.t("Interval window end")} type="time" step={300} value={windowEnd} onChange={e => setWindowEnd(e.target.value)} className={cx('om-field', intervalWindowInvalid && 'bad')}/></div>}
        {intervalEnd === 'on-date' && <label className="om-wrap-row om-12"><span className="om-medium om-dim"><T>Stop scheduling after</T></span><input aria-label={window.VellumI18n.t("Interval end date")} type="date" min={toDateInput(Date.now())} value={intervalEndDate} onChange={e => setIntervalEndDate(e.target.value)} className={cx('om-field', intervalEndInvalid && 'bad')}/></label>}
        {intervalInvalid && <div className="om-11 om-danger"><T>Choose a whole number from 5 to 1,440 minutes.</T></div>}
        {intervalDaysInvalid && <div className="om-11 om-danger"><T>Choose at least one day.</T></div>}
        {intervalWindowInvalid && <div className="om-11 om-danger">{'Choose a same-day window at least ' + (intervalMinutes || 5) + ' minutes long.'}</div>}
        {intervalEndInvalid && <div className="om-11 om-danger"><T>Choose an end date after the first run.</T></div>}
        <div className="om-help">{overlap === 'queue' ? 'Keep one scheduled run waiting until this routine finishes. Skip further occurrences until it starts. Manual runs are separate.' : 'Skip scheduled occurrences while this routine is working. Manual runs are separate.'}</div>
      </div>}
    </>;
    const runLimitControls = <details className="om-details">
      <summary>{timeoutMinutes == null ? 'Advanced · stops after ' + durationLabel(DEFAULT_RUN_LIMIT) + ' of work' : 'Advanced · ' + durationLabel(timeoutMinutes) + ' run limit'}</summary>
      <div className="om-details-body">
        <label className="om-wrap-row om-12"><span><T>Stop if still running after</T></span>
          <Select aria-label={window.VellumI18n.t("Routine safety limit")} value={timeoutMinutes ?? ''} onChange={e => setTimeoutMinutes(e.target.value ? Number(e.target.value) : null)}><option value="">{'Default (' + durationLabel(DEFAULT_RUN_LIMIT) + ' of work)'}</option>{RUN_LIMIT_OPTIONS.map(m => <option key={m} value={m}>{durationLabel(m)}</option>)}</Select></label>
        <div className="om-help mt15">{'A run with no limit of its own stops after ' + durationLabel(DEFAULT_RUN_LIMIT) + ' of work; the time it waits on you is not counted. A limit set here counts from when the run starts.'}</div>
        {recurrence !== 'none' && <div className="mt3">
          <label className="om-wrap-row om-12"><span><T>If the previous run is still working</T></span><Select aria-label={window.VellumI18n.t("If the previous run is still working")} value={overlap} onChange={e => setOverlap(e.target.value === 'queue' ? 'queue' : 'skip')}><option value="skip"><T>Skip this occurrence</T></option><option value="queue"><T>Queue one run</T></option></Select></label>
          <p className="om-help mt15">{overlap === 'queue' ? 'Keep one scheduled run waiting until this routine finishes. Skip further occurrences until it starts. Manual runs are separate.' : 'Skip scheduled occurrences while this routine is working. Manual runs are separate.'}</p>
        </div>}
        {recurrence !== 'none' && <label className="om-check-row mt3"><input type="checkbox" checked={runOnStartup} onChange={e => setRunOnStartup(e.target.checked)}/>
          <span><span className="om-block">{'Also run when ' + APP + ' starts'}</span><span className="om-help om-block mt1"><T>Runs once each time the app opens, for a computer that is often off at the scheduled time. The schedule keeps running as usual.</T></span></span></label>}
      </div>
    </details>;
    const continuityControl = recurrence !== 'none' && <label className={cx('om-continuity', advanced && 'ml8')}><input type="checkbox" checked={continuity} onChange={e => setContinuity(e.target.checked)}/>
      <span><span className="om-block om-13 om-medium"><T>Remember the last run</T></span><span className="om-help om-block mt1"><T>Each run starts with the previous run's report, so the bot knows what it found last time. Good for checks like QA or monitoring.</T></span></span></label>;
    const resultsControl = <div className={cx(advanced && 'ml8')}><ResultsDestination bot={bot} threads={bot && threadsFor ? threadsFor(bot.id) : []} value={resultsThreadId} allowCurrent={Boolean(existing)} onChange={setResultsThreadId}/></div>;
    const attachmentsRow = <div className="om-ed-row">
      <Ic n="clip" s={18} className="om-ed-ic"/>
      <div className="om-min om-grow om-space-2">
        <input ref={fileInput} type="file" multiple hidden onChange={e => { pickFiles(e.target.files); e.target.value = ''; }}/>
        <button type="button" onClick={() => fileInput.current?.click()} className="om-btn-outline"><T>Add attachment</T></button>
        {attachments.length > 0 && <div className="om-chips">{attachments.map(a => <div key={a.id} className="om-attach"><Ic n="file" s={14} className="om-accent"/><span className="om-trunc om-grow">{a.name}</span><button type="button" onClick={() => setAttachments(cur => cur.filter(x => x.id !== a.id))} aria-label={'Remove ' + a.name}><Ic n="x" s={12}/></button></div>)}</div>}
        <div className="om-help"><T>Attachments are passed to each local routine run and excluded from shared team files.</T></div>
      </div>
    </div>;
    const runOnRow = <div className="om-ed-row">
      <Ic n={runOn === 'cloud' ? 'cloud' : 'laptop'} s={18} className="om-ed-ic"/>
      <div className="om-min om-grow">
        <div className="om-grid2">
          <button type="button" onClick={() => setRunOn('maus')} className={cx('om-choice', runOn === 'maus' && 'on')}><div className="om-13 om-medium"><T>Bot’s current setup</T></div><div className="om-11 om-dim mt1"><T>Keeps its model and configured computer, including a self-hosted VPS.</T></div></button>
          <button type="button" disabled className={cx('om-choice', runOn === 'cloud' && 'on')}><div className="om-13 om-medium"><T>Cloud desktop</T></div><div className="om-11 om-dim mt1">{'Runs the whole job on the bot’s cloud desktop while ' + APP + ' is open.'}</div></button>
        </div>
        {runOn === 'maus' && <div className="mt3 om-min om-space-15">
          <label htmlFor="om-computer" className="om-label-12"><T>Computer</T></label>
          <Select className="om-w-full" id="om-computer" value={computer} onChange={e => setComputer(e.target.value)}>
            <option value=""><T>The bot's Works on setting</T></option><option value="local"><T>This computer</T></option><option value="vm"><T>The bot's private desktop</T></option><option value="browser"><T>The built-in browser</T></option>
          </Select>
          <p className="om-help"><T>A run that starts a new conversation works on this computer; one that continues a conversation keeps that conversation's computer. A routine this bot makes in a chat keeps the computer you chose for that chat.</T></p>
        </div>}
      </div>
    </div>;
    const title = !advanced ? (plain ? (existing ? 'Edit automation' : 'New automation') : existing ? 'Edit routine' : 'New routine') : existing ? 'Edit event' : 'New event';
    const repeatChoices = [['none', 'Once'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Every week']];

    return <div className="om-scrim om-scrim-dark" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={existing ? 'Edit calendar event' : 'Create calendar event'} tabIndex={-1} className="om-dialog om-pop-in">
        <div className="om-dialog-head"><div className="om-15 om-semibold">{title}</div><button type="button" onClick={onClose} className="om-round-x" aria-label={window.VellumI18n.t("Close")}><Ic n="x" s={18}/></button></div>
        <div className="om-dialog-body">
          <div className="om-ed-row">
            <span className="om-swatch"/>
            <input value={name} onChange={e => setName(e.target.value)} aria-label={window.VellumI18n.t("Title")} placeholder={advanced ? 'Add title' : 'What should happen?'} className="om-title-input"/>
          </div>
          {advanced ? <div className="om-ed-row">
            <Ic n="clock" s={18} className="om-ed-ic"/>
            <div className="om-min om-grow om-space-3">{whenControls}{repeatSelect}{scheduleNote}{repeatDetails}{runLimitControls}</div>
          </div> : <div className="om-ed-row">
            <Ic n="clock" s={18} className="om-ed-ic"/>
            <div className="om-min om-grow om-space-3">
              <div className="om-13 om-medium"><T>When</T></div>
              {whenControls}
              <div role="group" aria-label={window.VellumI18n.t("Repeat")} className="om-chips">{repeatChoices.map(([choice, label]) => <button key={choice} type="button" aria-pressed={recurrence === choice} onClick={() => selectRecurrence(choice)} className={cx('om-pill', recurrence === choice && 'on')}>{label}</button>)}</div>
              {!repeatChoices.some(([c]) => c === recurrence) && <div className="om-12 om-dim"><T>This routine uses a custom repeat. Change it under More options.</T></div>}
            </div>
          </div>}
          <div className="om-ed-row">
            <Ic n="userPlus" s={18} className="om-ed-ic"/>
            <div className="om-min om-grow">
              <div className="om-13 om-medium om-mb2">{advanced ? 'Assign a bot' : 'Who does it'}</div>
              {bots.length > 0 ? <>
                <BotPicker bots={bots} selected={botIds} locked={Boolean(lockedBotId)} onChange={setBotIds}/>
                <div className="om-12 om-dim mt2"><T>This bot owns each scheduled run.</T></div>
              </> : <div className="om-first-bot"><div className="om-13 om-medium om-accent"><T>Create your first bot</T></div><div className="om-12 om-dim mt1"><T>A calendar event needs at least one bot.</T></div></div>}
            </div>
          </div>
          {advanced && resultsControl}
          <div className="om-ed-row">
            <Ic n="file" s={18} className="om-ed-ic"/>
            <textarea value={description} onChange={e => setDescription(e.target.value)} rows={5} aria-label={window.VellumI18n.t("Description")} placeholder={advanced ? 'Add instructions for the bot' : 'Tell the bot what to do each time'} className="om-textarea"/>
          </div>
          {continuityControl}
          {advanced && attachmentsRow}
          {advanced && runOnRow}
          {!advanced && <div>
            <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(open => !open)} className="om-more-btn"><Ic n="right" s={14} className={cx('om-rot', moreOpen && 'on')}/>{moreOpen ? 'Fewer options' : 'More options'}</button>
            {moreOpen && <div className="om-more-box">
              <div className="om-space-3">{repeatSelect}{scheduleNote}{repeatDetails}{runLimitControls}</div>
              {resultsControl}{attachmentsRow}{runOnRow}
            </div>}
          </div>}
          {error && <div className="om-error-box"><Ic n="circleAlert" s={15}/>{error}</div>}
        </div>
        <div className="om-dialog-foot">
          <button type="button" onClick={onClose} className="om-btn-ghost"><T>Cancel</T></button>
          <button type="button" onClick={save} disabled={!valid} className="om-btn-primary"><T>Save</T></button>
        </div>
      </div>
    </div>;
  }

  /* ---------- "+ New" (OpenMausBot NewAutomation) ---------- */
  function NewAutomation({initialText = '', bots, defaultBotId, onClose, onAsk, onSetUpYourself}) {
    const [text, setText] = useState(initialText), [botId, setBotId] = useState(defaultBotId || bots[0]?.id || '');
    const [yourself, setYourself] = useState(false), [kind, setKind] = useState('schedule');
    useEscape(onClose);
    const bot = bots.find(b => b.id === botId);
    const send = () => { const request = text.trim(); if (!request || !bot) return; onAsk(bot.id, request); onClose(); };
    const choice = (value, label, icon, disabled) => <button type="button" role="radio" aria-checked={kind === value} disabled={disabled} onClick={() => setKind(value)} className={cx('om-radio-card', kind === value && 'on')}><Ic n={icon} s={16} className="om-accent"/>{label}</button>;
    return <div className="om-scrim om-scrim-blur" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={window.VellumI18n.t("What should happen?")} className="om-newbox om-pop-in">
        <div className="om-row-between gap3"><h2 className="om-17 om-semibold">{yourself ? 'When' : 'What should happen?'}</h2><button type="button" onClick={onClose} aria-label={window.VellumI18n.t("Cancel")} className="om-round-x sm"><Ic n="x" s={16}/></button></div>
        {yourself ? <>
          <div role="radiogroup" aria-label={window.VellumI18n.t("When")} className="om-space-2 mt4">{choice('schedule', 'On a schedule', 'calendarClock')}{choice('app', 'When something happens in an app', 'appWindow', true)}{choice('webhook', 'When another app sends something', 'share', true)}</div>
          <div className="om-row-between mt5"><button type="button" onClick={() => setYourself(false)} className="om-btn-ghost sm"><T>Back</T></button><button type="button" onClick={() => onSetUpYourself(kind, bot?.id || '')} className="om-btn-primary rounded-xl"><T>Continue</T></button></div>
        </> : <>
          <textarea autoFocus value={text} onChange={e => setText(e.target.value)} rows={3} aria-label={window.VellumI18n.t("What should happen?")} placeholder={window.VellumI18n.t("e.g. every morning at 9, send me a summary of my inbox")} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} className="om-newbox-text"/>
          {bots.length === 0 && <p className="om-13 om-warn mt2"><T>Create a bot first, then come back here.</T></p>}
          {bots.length > 1 && <label className="om-wrap-row om-13 om-dim mt3"><T>Who should do it?</T><Select size="sm" value={botId} onChange={e => setBotId(e.target.value)} aria-label={window.VellumI18n.t("Who should do it?")} className="om-maxw-220">{bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></label>}
          <div className="om-row-between mt4"><button type="button" onClick={() => setYourself(true)} className="om-btn-ghost sm underline"><T>Set it up yourself</T></button><button type="button" disabled={!text.trim() || !bot} onClick={send} className="om-btn-primary rounded-xl"><Ic n="send" s={14}/><T>Set it up</T></button></div>
        </>}
      </div>
    </div>;
  }

  /* ---------- the automation drawer (OpenMausBot AutomationPanel) ---------- */
  function AutomationPanel({routine, botName, onClose, onEdit, onRunNow, notice}) {
    const status = statusOf(routine), name = routine.name.trim(), sentence = sentenceOf(routine, botName);
    // Opening it is seeing its failed run: the routine stops asking for the person afterwards.
    const problem = problemRun(routine);
    useEffect(() => { if (problem && rapi()) rapi().seen(problem.id).then(() => refresh(), () => {}); }, [problem && problem.id]);
    const runs = (routine.runs || []).slice(-20).reverse();
    return <aside aria-label={window.VellumI18n.t("Automation")} className="om-drawer om-panel-in">
      <div className="om-drawer-head">
        <div className="om-min om-grow"><h2 className="om-16 om-semibold om-snug">{name || sentence}</h2>{name && <p className="om-13 om-dim mt05">{botName + ' · ' + whenLabel(routine.schedule)}</p>}</div>
        <button type="button" onClick={onClose} className="om-round-x sm" aria-label={window.VellumI18n.t("Close")}><Ic n="x" s={16}/></button>
      </div>
      <div className="om-drawer-body">
        <div className="om-wrap-row om-13"><StatusMark status={status}/><span className={cx('om-medium', status.state === 'needs-you' && 'om-warn')}>{STATUS_WORD[status.state]}</span>{status.reason && <span className="om-min om-dim">{status.reason}</span>}</div>
        {name && routine.description && <p className="om-pre om-13 om-relaxed">{routine.description}</p>}
        <section>
          <h3 className="om-caps"><T>Recent runs</T></h3>
          {runs.length === 0 ? <p className="om-13 om-dim"><T>It hasn't run yet.</T></p> : <ul className="om-space-1">{runs.map(run => <li key={run.id}><div className="om-run-line" title={(run.run && (run.run.error || run.run.attention)) || ''}><span className="om-dim">{relDay(run.at)}</span><span className={run.status === 'Done' ? 'om-success' : run.status === 'Running' || run.status === 'Starting' ? 'om-dim' : 'om-danger'}>{run.status === 'Done' ? '✓' : run.status === 'Running' || run.status === 'Starting' ? '…' : '✗'}</span><span className="om-trunc">{run.run && run.run.skipped && run.run.skipped.count > 1 ? run.run.error : run.status === 'Done' && run.run && run.run.report && run.run.report.state === 'quiet' ? 'Done · nothing new' : (run.run && run.status !== 'Done' && run.run.error) || run.status}</span></div></li>)}</ul>}
        </section>
        {notice && <p role="status" className="om-notice">{notice}</p>}
      </div>
      <div className="om-drawer-foot">
        <button type="button" onClick={onRunNow} className="om-dbtn primary"><Ic n="play" s={14}/><T>Run now</T></button>
        {status.state !== 'done' && <button type="button" onClick={() => store.patch(routine.id, {enabled:!routine.enabled})} className="om-dbtn control">{routine.enabled ? <Ic n="pause" s={14}/> : <Ic n="play" s={14}/>}{routine.enabled ? 'Pause' : 'Resume'}</button>}
        <button type="button" onClick={onEdit} className="om-dbtn"><Ic n="pencil" s={14}/><T>Edit</T></button>
        <button type="button" onClick={() => { if (window.confirm('Delete this automation? “' + sentence + '”')) { store.remove(routine.id); onClose(); } }} className="om-dbtn danger"><Ic n="trash" s={14}/><T>Delete</T></button>
      </div>
    </aside>;
  }

  /* ---------- calendar: mini month, bots sidebar, week/day grid, quick create ---------- */
  const HOUR_HEIGHT = 64, BOT_DRAG = 'application/x-vellum-bot', EVENT_DRAG = 'application/x-vellum-routine';
  function MiniMonth({anchor, onSelect}) {
    const [month, setMonth] = useState(() => { const d = new Date(anchor); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); });
    useEffect(() => { const d = new Date(anchor); setMonth(new Date(d.getFullYear(), d.getMonth(), 1).getTime()); }, [anchor]);
    const first = new Date(month), start = addDays(month, -first.getDay()), today = startOfDay(Date.now()), selected = startOfDay(anchor);
    const shift = n => setMonth(m => { const d = new Date(m); return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime(); });
    return <section aria-label={window.VellumI18n.t("Mini calendar")} className="om-mini">
      <div className="om-row-between om-mb2 om-px1"><div className="om-13 om-semibold">{first.toLocaleDateString(undefined, {month:'long', year:'numeric'})}</div>
        <div className="om-flex gap05"><button type="button" onClick={() => shift(-1)} aria-label={window.VellumI18n.t("Previous month")} className="om-mini-nav"><Ic n="left" s={15}/></button><button type="button" onClick={() => shift(1)} aria-label={window.VellumI18n.t("Next month")} className="om-mini-nav"><Ic n="right" s={15}/></button></div></div>
      <div className="om-grid7" aria-hidden="true">{ALL_DAYS.map(d => <div key={d} className="om-mini-dow">{dayName(d, 'narrow')}</div>)}</div>
      <div className="om-grid7 gapy05">{Array.from({length:42}, (_, i) => { const day = addDays(start, i), d = new Date(day), inMonth = d.getMonth() === first.getMonth();
        return <button key={day} type="button" onClick={() => onSelect(day)} className="om-mini-cell"><span className={cx('om-mini-day', !inMonth && 'out', day === today && 'today', day === selected && day !== today && 'sel')}>{d.getDate()}</span></button>; })}</div>
    </section>;
  }
  function CalendarSidebar({bots, anchor, onSelectDate}) {
    const [query, setQuery] = useState('');
    const Face = UI.BotFace;
    const filtered = bots.filter(b => (b.name + ' ' + (b.title || '')).toLowerCase().includes(query.trim().toLowerCase()));
    return <aside aria-label={window.VellumI18n.t("Schedule sidebar")} className="om-cal-side">
      <MiniMonth anchor={anchor} onSelect={onSelectDate}/>
      <div className="om-hr mx4"/>
      <section className="om-cal-bots">
        <div className="om-row-between om-mb2 om-px1"><div className="om-cal-bots-head"><Ic n="userPlus" s={13}/><T>My bots</T></div><span className="om-count-pill">{bots.length}</span></div>
        <label className="om-cal-search"><Ic n="search" s={13}/><input value={query} onChange={e => setQuery(e.target.value)} type="search" placeholder={window.VellumI18n.t("Search bots")} aria-label={window.VellumI18n.t("Search bots")}/></label>
        <div role="list" aria-label={window.VellumI18n.t("Bots available to schedule")} className="om-cal-bot-list">
          {filtered.map(bot => <div key={bot.id} draggable role="listitem" onDragStart={e => { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData(BOT_DRAG, bot.id); e.dataTransfer.setData('text/plain', bot.id); }} className="om-cal-bot" title={'Drag ' + bot.name + ' onto the schedule'}>
            <Ic n="grip" s={13} className="om-grip"/>
            {Face ? <Face bot={bot.id} face={bot.face} size={27} state="idle"/> : <span className="om-face-fallback sm"/>}
            <div className="om-min om-grow"><div className="om-trunc om-12 om-medium">{bot.name}</div><div className="om-trunc om-10 om-ink3">{bot.title || 'Bot'}</div></div>
            <span className="om-drag-tag"><T>Drag</T></span>
          </div>)}
          {filtered.length === 0 && <div className="om-cal-none">{bots.length === 0 ? 'Create a bot to schedule work.' : 'No bots match your search.'}</div>}
        </div>
        <p className="om-10 om-ink3 mt2 om-px2 om-relaxed"><T>Drag a bot onto any time to schedule it.</T></p>
      </section>
    </aside>;
  }
  function CalendarGrid({anchor, days, items, onOpen, onCreate, onMove, selectedId}) {
    const scrollRef = useRef(null);
    const [selection, setSelection] = useState(null), [preview, setPreview] = useState(null);
    useMinuteTick();
    const today = startOfDay(Date.now()), starts = Array.from({length:days}, (_, i) => addDays(anchor, i));
    const minDayWidth = days === 7 ? 64 : 280, cols = '64px repeat(' + days + ', minmax(' + minDayWidth + 'px, 1fr))', minWidth = 64 + days * minDayWidth;
    useEffect(() => { const el = scrollRef.current; if (!el) return; el.scrollTo({top:(starts.includes(today) ? Math.max(0, new Date().getHours() - 2) : 7) * HOUR_HEIGHT}); }, [days]);
    const slotAt = (day, y, top) => { const minutes = Math.max(0, Math.min(24 * 60 - 5, Math.round(((y - top) / HOUR_HEIGHT) * 60 / 5) * 5)); return day + minutes * 60000; };
    const top = at => ((new Date(at).getHours() * 60 + new Date(at).getMinutes()) / 60) * HOUR_HEIGHT;
    const begin = (e, day) => {
      if (e.button !== 0 || e.target.closest('[data-event-card]')) return;
      const rect = e.currentTarget.getBoundingClientRect(), start = slotAt(day, e.clientY, rect.top);
      let end = start + 30 * 60000; setSelection({day, start, end});
      const move = p => { end = Math.max(start + 5 * 60000, slotAt(day, p.clientY, rect.top) + 5 * 60000); setSelection({day, start, end}); };
      const up = p => { document.removeEventListener('pointermove', move); setSelection(null); onCreate({at:start, durationMinutes:Math.max(5, Math.round((end - start) / 60000)), botIds:[], anchor:{x:p.clientX, y:p.clientY}}); };
      document.addEventListener('pointermove', move); document.addEventListener('pointerup', up, {once:true});
    };
    const drop = (e, day) => {
      e.preventDefault(); setPreview(null);
      const at = slotAt(day, e.clientY, e.currentTarget.getBoundingClientRect().top);
      const botId = e.dataTransfer.getData(BOT_DRAG);
      if (botId) return onCreate({at, durationMinutes:30, botIds:[botId], anchor:{x:e.clientX, y:e.clientY}});
      const id = e.dataTransfer.getData(EVENT_DRAG); if (id) onMove(id, at);
    };
    const over = (e, day) => {
      if (!e.dataTransfer.types.includes(BOT_DRAG) && !e.dataTransfer.types.includes(EVENT_DRAG)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes(EVENT_DRAG) ? 'move' : 'copy';
      const at = slotAt(day, e.clientY, e.currentTarget.getBoundingClientRect().top);
      setPreview(cur => cur?.day === day && cur.at === at ? cur : {day, at});
    };
    const offset = -new Date(anchor).getTimezoneOffset(), gmt = 'GMT' + (offset >= 0 ? '+' : '-') + Math.floor(Math.abs(offset) / 60) + (Math.abs(offset) % 60 ? ':' + pad(Math.abs(offset) % 60) : '');
    return <div ref={scrollRef} className="om-cal-grid-wrap">
      <div className="om-cal-head" style={{gridTemplateColumns:cols, minWidth}}>
        <div className="om-cal-gmt">{gmt}</div>
        {starts.map(start => { const d = new Date(start), isToday = start === today;
          return <div key={start} role="columnheader" className={cx('om-cal-colhead', isToday && 'today')}><div className="om-cal-dow">{dayName(d.getDay())}</div><div className="om-cal-date">{d.getDate()}</div></div>; })}
      </div>
      <div role="grid" aria-label={window.VellumI18n.t("Routine calendar")} onDragEnd={() => setPreview(null)} className="om-cal-body" style={{height:HOUR_HEIGHT * 24, gridTemplateColumns:cols, minWidth}}>
        <div className="om-cal-hours">{Array.from({length:24}, (_, h) => <div key={h} className="om-cal-hour" style={{top:h * HOUR_HEIGHT}}>{h === 0 ? '' : (window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(new Date(2000, 0, 1, h), {hour:'numeric'}) : new Date(2000, 0, 1, h).toLocaleTimeString(undefined, {hour:'numeric'}))}</div>)}</div>
        {starts.map(start => {
          const dayItems = items.filter(item => startOfDay(item.at) === start), sel = selection?.day === start ? selection : null, pre = preview?.day === start ? preview : null;
          return <div key={start} role="gridcell" aria-label={niceDate(start) + ' calendar'} onPointerDown={e => begin(e, start)} onDragOver={e => over(e, start)} onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setPreview(null); }} onDrop={e => drop(e, start)} className={cx('om-cal-day', start === today && 'today')}>
            {Array.from({length:48}, (_, half) => <div key={half} className={cx('om-cal-line', half % 2 ? 'half' : '')} style={{top:(half / 2) * HOUR_HEIGHT}}/>)}
            {start === today && <div className="om-cal-now" style={{top:top(Date.now())}}><span/><i/></div>}
            {sel && <div className="om-cal-sel" style={{top:top(sel.start), height:Math.max(16, ((sel.end - sel.start) / 3600000) * HOUR_HEIGHT)}}/>}
            {pre && <div className="om-cal-preview" style={{top:top(pre.at), height:HOUR_HEIGHT / 2}}><div>{niceTime(pre.at)}</div></div>}
            {dayItems.map(item => <button key={item.key} type="button" data-event-card draggable onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(EVENT_DRAG, item.routine.id); }} onClick={() => onOpen(item.routine)}
              className={cx('om-cal-event', days === 7 && 'compact', !item.routine.enabled && 'paused', selectedId === item.routine.id && 'selected')} style={{top:top(item.at) + 1, height:Math.max(20, HOUR_HEIGHT / 2 - 2)}} title={item.routine.name}>
              <span className="om-trunc om-medium">{item.routine.name || 'Untitled'}</span><span className="om-cal-event-time">{niceTime(item.at)}{item.botName ? ' · ' + item.botName : ''}</span>
            </button>)}
          </div>;
        })}
      </div>
    </div>;
  }
  function QuickComposer({seed, bots, onClose, onMore}) {
    const [name, setName] = useState(''), [botId, setBotId] = useState(seed.botIds[0] || ''), [description, setDescription] = useState(''), [resultsThreadId, setResultsThreadId] = useState(null);
    useEscape(onClose);
    const valid = name.trim() && botId;
    const pos = seed.anchor ? {left:Math.min(seed.anchor.x + 12, window.innerWidth - 442), top:Math.max(12, Math.min(seed.anchor.y - 40, window.innerHeight - 520))} : null;
    const save = () => { if (!valid) return; store.save({id:'rt_' + Date.now().toString(36), createdAt:Date.now(), enabled:true, runs:[], botId, name:name.trim(), description, schedule:{type:'once', at:seed.at}, resultsThreadId, overlap:'skip'}); onClose(); };
    return <div role="dialog" aria-label={window.VellumI18n.t("Quick create")} style={pos || undefined} className={cx('om-quick om-pop-in', !pos && 'centered')}>
      <div className="om-quick-head"><div className="om-12 om-medium om-dim"><T>New calendar event</T></div><button type="button" onClick={onClose} className="om-round-x sm" aria-label={window.VellumI18n.t("Close")}><Ic n="x" s={16}/></button></div>
      <div className="om-space-3 om-p4">
        <input autoFocus value={name} onChange={e => setName(e.target.value)} aria-label={window.VellumI18n.t("Title")} placeholder={window.VellumI18n.t("Add title")} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) save(); }} className="om-title-input sm"/>
        <div className="om-row-start gap3 om-13"><Ic n="clock" s={16} className="om-dim mt05"/><div><div>{niceDate(seed.at)}</div><div className="om-dim mt05">{niceTime(seed.at)}</div></div></div>
        <div className="om-row-start gap3"><Ic n="userPlus" s={16} className="om-dim mt25"/>{bots.length === 0 ? <div className="om-first-bot om-grow"><div className="om-12 om-medium om-accent"><T>Create your first bot</T></div><div className="om-11 om-dim mt05"><T>Then come back to schedule it.</T></div></div>
          : <Select value={botId} onChange={e => setBotId(e.target.value)} className="om-grow"><option value=""><T>Assign a bot</T></option>{bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}</div>
        <div className="om-row-start gap3"><Ic n="file" s={16} className="om-dim mt25"/><textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} aria-label={window.VellumI18n.t("Description")} placeholder={window.VellumI18n.t("What should the bot do?")} className="om-textarea sm"/></div>
        <ResultsDestination bot={bots.find(b => b.id === botId)} value={resultsThreadId} onChange={v => setResultsThreadId(v ?? null)}/>
      </div>
      <div className="om-quick-foot"><button type="button" onClick={() => onMore({...seed, name, description, botIds:botId ? [botId] : [], resultsThreadId})} title={window.VellumI18n.t("Choose repeating schedules and other options")} className="om-btn-link"><T>More options</T></button><button type="button" onClick={save} disabled={!valid} className="om-btn-primary sm"><T>Save</T></button></div>
    </div>;
  }
  function AutomationsCalendar({routines, bots, selectedId, onOpen, onEditSeed}) {
    const [anchor, setAnchor] = useState(() => startOfDay(Date.now())), [days, setDays] = useState(7), [quick, setQuick] = useState(null);
    const rangeStart = days === 7 ? addDays(anchor, -new Date(anchor).getDay()) : anchor;
    const botName = id => bots.find(b => b.id === id)?.name || '';
    const items = useMemo(() => routines.flatMap(r => occurrences(r.schedule, rangeStart, addDays(rangeStart, days), 400).map(at => ({key:r.id + ':' + at, at, routine:r, botName:botName(r.botId)}))), [routines, rangeStart, days, bots]);
    const label = days === 1 ? new Date(rangeStart).toLocaleDateString(undefined, {weekday:'long', month:'long', day:'numeric', year:'numeric'})
      : (() => { const a = new Date(rangeStart), b = new Date(addDays(rangeStart, 6)); return a.getMonth() === b.getMonth() ? a.toLocaleDateString(undefined, {month:'long', year:'numeric'}) : a.toLocaleDateString(undefined, {month:'short'}) + ' – ' + b.toLocaleDateString(undefined, {month:'short', year:'numeric'}); })();
    const move = (id, at) => { const r = routines.find(x => x.id === id); if (!r) return;
      if (r.schedule.type === 'once') store.patch(id, {schedule:{type:'once', at}});
      else if (r.schedule.type === 'daily' || (r.schedule.type === 'cron' && r.schedule.choice !== 'cron')) { if (window.confirm('Move every time it repeats?')) store.patch(id, {schedule:{...r.schedule, time:toTimeInput(at)}}); }
      else window.alert('Open this automation to change its repeating schedule.'); };
    const seg = on => cx('om-seg-btn sm', on && 'on');
    return <div className="om-cal">
      <div className="om-cal-bar">
        <button type="button" onClick={() => setAnchor(a => addDays(a, -days))} className="om-icon-btn" aria-label={window.VellumI18n.t("Previous dates")}><Ic n="left" s={16}/></button>
        <button type="button" onClick={() => setAnchor(a => addDays(a, days))} className="om-icon-btn" aria-label={window.VellumI18n.t("Next dates")}><Ic n="right" s={16}/></button>
        <div className="om-trunc om-14 om-medium om-px1" aria-live="polite">{label}</div>
        <button type="button" onClick={() => setAnchor(startOfDay(Date.now()))} className="om-today-btn"><T>Today</T></button>
        <div role="group" aria-label={window.VellumI18n.t("Schedule view")} className="om-seg ml-auto"><button type="button" aria-pressed={days === 1} onClick={() => setDays(1)} className={seg(days === 1)}><T>Day</T></button><button type="button" aria-pressed={days === 7} onClick={() => setDays(7)} className={seg(days === 7)}><T>Week</T></button></div>
      </div>
      <div className="om-cal-main">
        {!selectedId && <div className="om-cal-side-wrap"><CalendarSidebar bots={bots} anchor={anchor} onSelectDate={day => setAnchor(day)}/></div>}
        <CalendarGrid anchor={rangeStart} days={days} items={items} selectedId={selectedId} onOpen={onOpen} onCreate={seed => setQuick(seed)} onMove={move}/>
      </div>
      {quick && <><div className="om-quick-scrim" onMouseDown={() => setQuick(null)}/><QuickComposer seed={quick} bots={bots} onClose={() => setQuick(null)} onMore={seed => { setQuick(null); onEditSeed(seed); }}/></>}
    </div>;
  }

  /* ---------- Automations page (OpenMausBot TriggersPage) ---------- */
  const AWAKE_KEY = 'vellum-bots-keep-awake';
  function AutomationsPage({bots, focusBotId, focusRoutineId, initialView = 'list', defaultBotId, advanced = true, threadsFor, onBack, onAskBot}) {
    const routines = useRoutines();
    useMinuteTick();
    const [view, setView] = useState(initialView);
    const [openId, setOpenId] = useState(null), [newText, setNewText] = useState(null), [editing, setEditing] = useState(null);
    const [botFilter, setBotFilter] = useState(focusBotId || 'all');
    const [awake, setAwake] = useState(() => localStorage.getItem(AWAKE_KEY) !== 'false');
    const [notice, setNotice] = useState('');
    const backRef = useRef(null);
    useEffect(() => { backRef.current?.focus({preventScroll:true}); }, []);
    useEffect(() => { setBotFilter(focusBotId || 'all'); }, [focusBotId]);
    useEffect(() => { setView(initialView); }, [initialView]);
    // Run logs from a chat or the computer panel opens that routine's runs.
    useEffect(() => { if (focusRoutineId) { setView('list'); setOpenId(focusRoutineId); } }, [focusRoutineId]);
    // OpenMausBot's calendar has the whole window: the bots sidebar (with Inbox) steps aside while it shows.
    useEffect(() => {
      if (view !== 'calendar') return;
      document.documentElement.dataset.botsCalendar = 'true';
      return () => { delete document.documentElement.dataset.botsCalendar; };
    }, [view]);
    const botName = id => bots.find(b => b.id === id)?.name || 'A bot that no longer exists';
    const showFilter = routines.length >= 9 && new Set(routines.map(r => r.botId)).size > 1;
    const order = {'needs-you':0, working:1, paused:2, done:3};
    const listed = routines.filter(r => !showFilter || botFilter === 'all' || r.botId === botFilter).sort((a, b) => order[statusOf(a).state] - order[statusOf(b).state] || (nextRunAt(a) ?? Infinity) - (nextRunAt(b) ?? Infinity));
    const open = routines.find(r => r.id === openId) || null;
    const switchable = listed.filter(r => statusOf(r).state !== 'done');
    const setAllOffer = switchable.length < 2 ? null : switchable.some(r => r.enabled) ? 'pause' : 'resume';
    const runNow = () => { if (!open) return; setNotice('Starting…');
      store.runNow(open.id).then(() => setNotice('Started. ' + botName(open.botId) + ' posts the report in its chat.'),
        err => setNotice(String(err?.detail?.message || err?.message || 'It didn’t start.'))); };
    return <main className="om-page om-workspace-in" aria-label={window.VellumI18n.t("Automations")}>
      <header className="om-page-head">
        <button type="button" ref={backRef} onClick={onBack} aria-label={window.VellumI18n.t("Back")} title={window.VellumI18n.t("Back")} className="om-page-back"><Ic n="back" s={18}/></button>
        <h1 className="om-page-title"><T>Automations</T></h1>
        <div className="om-page-actions">
          {showFilter && view === 'list' && <Select size="sm" aria-label={window.VellumI18n.t("All bots")} value={botFilter} onChange={e => setBotFilter(e.target.value)} className="om-maxw-180"><option value="all"><T>All bots</T></option>{bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>}
          {setAllOffer && view === 'list' && <button type="button" className="om-btn-outline sm" onClick={() => store.setAll(setAllOffer === 'resume', showFilter && botFilter !== 'all' ? botFilter : null)}><Ic n={setAllOffer === 'pause' ? 'pause' : 'play'} s={14}/>{setAllOffer === 'pause' ? 'Pause all' : 'Resume all'}</button>}
          <div role="group" aria-label={window.VellumI18n.t("Show as")} className="om-seg">{['list', 'calendar'].map(option => <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)} className={cx('om-seg-btn', view === option && 'on')}>{option === 'list' ? 'List' : 'Calendar'}</button>)}</div>
          <button type="button" onClick={() => setNewText('')} className="om-new-btn"><Ic n="plus" s={15}/><T>New</T></button>
        </div>
      </header>
      <div className="om-page-body">
        {store.error() && <p role="alert" className="om-notice">{store.error()}</p>}
        {view === 'calendar' ? <AutomationsCalendar routines={routines} bots={bots} selectedId={openId} onOpen={r => setOpenId(r.id)} onEditSeed={seed => setEditing({seed})}/> : <div className="om-page-scroll"><div className="om-page-inner">
          {routines.length === 0 ? <section aria-label={window.VellumI18n.t("Your bots can do things on their own.")} className="om-auto-empty">
            <div className="om-auto-empty-ic"><Ic n="zap" s={22}/></div>
            <h2 className="om-17 om-semibold"><T>Your bots can do things on their own.</T></h2>
            <button type="button" onClick={() => setNewText('every morning, summarize my inbox')} className="om-try"><T>Try: every morning, summarize my inbox</T></button>
            <div><button type="button" onClick={() => setNewText('')} className="om-new-btn lg"><Ic n="plus" s={15}/><T>New</T></button></div>
          </section> : <ul aria-label={window.VellumI18n.t("Automations")} className="om-auto-list">
            {listed.map(r => { const status = statusOf(r), name = r.name.trim();
              return <li key={r.id} className={cx('om-auto-row', openId === r.id && 'on')}>
                <StatusMark status={status} className="om-mt5"/>
                <div className="om-min om-grow">
                  <button type="button" onClick={() => setOpenId(r.id)} className="om-auto-name">{name || sentenceOf(r, botName(r.botId))}</button>
                  {name && <div className="om-13 mt05">{sentenceOf(r, botName(r.botId))}</div>}
                  <div className="om-13 om-dim mt05">{status.state === 'done' ? status.reason : statusLine(r)}</div>
                </div>
                {status.state !== 'done' && <Switch checked={r.enabled} label={'Turn “' + r.name + '” on or off'} onClick={() => store.patch(r.id, {enabled:!r.enabled})} className="om-auto-switch"/>}
              </li>; })}
          </ul>}
          <div className="om-wake"><span><T>Keep this computer awake for scheduled automations</T></span><Switch checked={awake} label={window.VellumI18n.t("Keep this computer awake for scheduled automations")} onClick={() => { setAwake(v => { localStorage.setItem(AWAKE_KEY, String(!v)); return !v; }); }}/></div>
        </div></div>}
        {open && <div className="om-drawer-wrap"><AutomationPanel key={open.id} routine={open} botName={botName(open.botId)} notice={notice} onRunNow={runNow} onClose={() => { setOpenId(null); setNotice(''); }} onEdit={() => setEditing({id:open.id})}/></div>}
      </div>
      {newText !== null && <NewAutomation initialText={newText} bots={bots} defaultBotId={defaultBotId} onClose={() => setNewText(null)} onAsk={(id, text) => onAskBot?.(id, text)} onSetUpYourself={(kind, botId) => { setNewText(null); setEditing({botId}); }}/>}
      {editing && <RoutineEditor routine={editing.id ? routines.find(r => r.id === editing.id) : undefined} seed={editing.seed} initialBotId={editing.botId} bots={bots} advanced={advanced} plain threadsFor={threadsFor} onClose={() => setEditing(null)} onSaved={r => setOpenId(r.id)}/>}
    </main>;
  }

  UI.BotsRoutines = {Ic, Switch, Select, usePop, store, useRoutines, whenLabel, nextRunAt, relDay, RoutineList, RoutineEditor, AutomationsPage};
})();
