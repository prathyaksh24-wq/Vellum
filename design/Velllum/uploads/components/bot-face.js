/* Bot faces for Bots mode: one simple shape per bot with two eyes, animated by state.
   States follow Grok Bot and Open Bot Avatar (MIT): idle, thinking, working, waiting, blocked, done.
   The shapes are Vellum's own; nothing here is copied from either project. */
(function () {
  var SHAPES = {
    books: { c: '#5b8fd6', p: 'M24 18h46a8 8 0 0 1 8 8v58H26a6 6 0 0 1-6-6V24a6 6 0 0 1 4-6Z', e: [49, 46, 11] },
    browser: { c: '#1fb5a8', p: 'M18 26a10 10 0 0 1 10-10h44a10 10 0 0 1 10 10v48a10 10 0 0 1-10 10H28a10 10 0 0 1-10-10Z', e: [50, 54, 12] },
    calendar: { c: '#f0a24a', p: 'M20 28a8 8 0 0 1 8-8h6v-6h6v6h20v-6h6v6h6a8 8 0 0 1 8 8v48a8 8 0 0 1-8 8H28a8 8 0 0 1-8-8Z', e: [50, 54, 11] },
    music: { c: '#e2647c', p: 'M50 14c22 0 34 16 34 36S72 86 50 86 16 70 16 50 28 14 50 14Z', e: [50, 50, 12] },
    memory: { c: '#a084dc', p: 'M50 12c20 0 30 15 30 32v38l-8-6-7 6-8-6-7 6-8-6-7 6-8-6-7 6V44c0-17 10-32 30-32Z', e: [50, 44, 11] },
    sports: { c: '#4fae6a', p: 'M50 12l32 10v24c0 20-14 34-32 42-18-8-32-22-32-42V22Z', e: [50, 46, 11] },
    youtube: { c: '#e5534b', p: 'M14 34a14 14 0 0 1 14-14h44a14 14 0 0 1 14 14v32a14 14 0 0 1-14 14H28a14 14 0 0 1-14-14Z', e: [50, 50, 12] },
    x: { c: '#5d6b78', p: 'M50 16 82 50 50 84 18 50Z', e: [50, 50, 10] },
    discord: { c: '#7a86e8', p: 'M22 30c8-8 18-10 28-10s20 2 28 10c4 14 4 28 0 40-8 8-18 10-28 10s-20-2-28-10c-4-12-4-26 0-40Z', e: [50, 50, 12] },
    vellum: { c: '#8fc7ea', p: 'M24 74a16 16 0 0 1 2-31 20 20 0 0 1 36-12 17 17 0 0 1 22 15 15 15 0 0 1-4 28Z', e: [50, 54, 11] },
  };
  var FALLBACK = [
    'M50 14c22 0 34 16 34 36S72 86 50 86 16 70 16 50 28 14 50 14Z',
    'M22 22h56a6 6 0 0 1 6 6v44a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6V28a6 6 0 0 1 6-6Z',
    'M50 12c20 0 30 15 30 32v38l-8-6-7 6-8-6-7 6-8-6-7 6-8-6-7 6V44c0-17 10-32 30-32Z',
    'M50 14 84 76H16Z',
  ];
  var COLORS = ['#5b8fd6', '#1fb5a8', '#f0a24a', '#e2647c', '#a084dc', '#4fae6a', '#d98b5f', '#5d9ec7'];
  var STATES = ['idle', 'thinking', 'working', 'waiting', 'blocked', 'done'];
  var streaming = {}, finished = {};

  function hash(value) {
    var h = 0, s = String(value || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  // A user bot's own face: shape index (0-5) and color, chosen when it is made and changeable in its panel.
  var USER_SHAPES = [
    'M50 14c22 0 34 16 34 36S72 86 50 86 16 70 16 50 28 14 50 14Z',
    'M22 22h56a6 6 0 0 1 6 6v44a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6V28a6 6 0 0 1 4-6Z',
    'M50 12c20 0 30 15 30 32v38l-8-6-7 6-8-6-7 6-8-6-7 6-8-6-7 6V44c0-17 10-32 30-32Z',
    'M50 14 84 76H16Z',
    'M50 16 82 50 50 84 18 50Z',
    'M24 74a16 16 0 0 1 2-31 20 20 0 0 1 36-12 17 17 0 0 1 22 15 15 15 0 0 1-4 28Z',
  ];
  function shapeFor(id, face) {
    if (face && typeof face.shape === 'number' && USER_SHAPES[face.shape]) return { c: face.color || COLORS[0], p: USER_SHAPES[face.shape], e: [50, 53, 11] };
    var key = String(id || '').toLowerCase();
    if (SHAPES[key]) return SHAPES[key];
    var n = hash(key);
    return { c: COLORS[n % COLORS.length], p: FALLBACK[n % FALLBACK.length], e: [50, 52, 11] };
  }

  // A bot's state comes from its latest reply: streaming before any text is thinking,
  // streaming with text or tools is working, queued is waiting, an error is blocked,
  // and a reply that finished in the last 30 seconds is done.
  function stateFromMessages(messages, now) {
    var list = Array.isArray(messages) ? messages : [];
    var last = null;
    for (var i = list.length - 1; i >= 0; i--) { if (list[i] && list[i].role === 'assistant') { last = list[i]; break; } }
    if (!last) return 'idle';
    var key = String(last.id || '');
    if (last.queued) return 'waiting';
    if (last.streaming) { if (key) streaming[key] = true; return (last.phase === 'thinking' && !last.text) ? 'thinking' : 'working'; }
    // Replies carry no finish time, so note the moment a reply seen streaming stops.
    if (key && streaming[key]) { delete streaming[key]; finished[key] = Date.now(); }
    if (last.error || last.responseStatus === 'error') return 'blocked';
    var at = Date.parse(last.finished_at || '') || finished[key] || 0;
    if (at && (now || Date.now()) - at < 30000) return 'done';
    return 'idle';
  }

  // A bot's look beyond shape and colour (facial features, finish, resting expression), chosen in its panel's
  // Identity section. Kept on this device until the bots store saves it: {[botId]: {eyes, finish, expression}}.
  var LOOKS_KEY = 'vellum-bot-looks';
  function readLooks() { try { return JSON.parse(window.localStorage.getItem(LOOKS_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function lookFor(id) { var all = readLooks(); return all[String(id || '')] || {}; }
  function setLook(id, patch) {
    var all = readLooks(), key = String(id || ''), next = {}, k;
    var cur = all[key] || {};
    for (k in cur) next[k] = cur[k];
    for (k in patch) { if (patch[k] == null) delete next[k]; else next[k] = patch[k]; }
    all[key] = next;
    try { window.localStorage.setItem(LOOKS_KEY, JSON.stringify(all)); } catch (e) { /* storage full or blocked */ }
    try { window.dispatchEvent(new CustomEvent(LOOKS_KEY, { detail: { id: key } })); } catch (e) { /* old browser */ }
  }
  var uid = 0;

  function BotFace(props) {
    var React = window.React, h = React.createElement;
    var d = shapeFor(props.bot, props.face), size = props.size || 24;
    var look = props.look || lookFor(props.bot);
    if (look.image && look.crop && look.crop !== 'mascot') {
      var r = look.crop === 'circle' ? 50 : look.crop === 'rounded' ? 22 : 4;
      return h('img', { className: 'bot-face bf-image' + (props.className ? ' ' + props.className : ''), src: look.image, width: size, height: size,
        alt: props.label || '', 'aria-hidden': props.label ? undefined : true, draggable: false,
        style: { width: size, height: size, objectFit: 'cover', borderRadius: (r / 100 * size) + 'px', display: 'block' } });
    }
    var rest = STATES.indexOf(look.expression) >= 0 ? look.expression : 'idle';
    var state = STATES.indexOf(props.state) >= 0 && props.state !== 'idle' ? props.state : rest;
    var ink = look.eyes === 'white' ? '#ffffff' : '#151515';
    var x = d.e[0], y = d.e[1], sp = d.e[2];
    var eyes;
    if (state === 'done') {
      eyes = h('path', { d: 'M' + (x - sp - 5) + ' ' + (y + 2) + 'q5-7 10 0M' + (x + sp - 5) + ' ' + (y + 2) + 'q5-7 10 0', stroke: ink, strokeWidth: 3.6, fill: 'none', strokeLinecap: 'round' });
    } else if (state === 'blocked') {
      eyes = h('path', { d: 'M' + (x - sp - 5) + ' ' + y + 'h10M' + (x + sp - 5) + ' ' + y + 'h10', stroke: ink, strokeWidth: 3.8, strokeLinecap: 'round' });
    } else {
      eyes = h('g', { className: 'bf-lids' }, h('g', { className: 'bf-pupils' },
        h('ellipse', { cx: x - sp, cy: y, rx: 4.6, ry: 6.6, fill: ink }),
        h('ellipse', { cx: x + sp, cy: y, rx: 4.6, ry: 6.6, fill: ink })));
    }
    // Finish: matte is a soft top light, metallic a bright banded sheen, fluffy a fur-edged body.
    var finish = look.finish, defs = null, overlay = null, bodyFilter;
    if (finish === 'matte' || finish === 'metallic' || finish === 'fluffy') {
      var id = 'bf' + (++uid);
      if (finish === 'matte') {
        defs = h('defs', null, h('radialGradient', { id: id + 'g', cx: '38%', cy: '28%', r: '75%' },
          h('stop', { offset: '0', stopColor: '#fff', stopOpacity: 0.28 }), h('stop', { offset: '1', stopColor: '#000', stopOpacity: 0.22 })));
        overlay = h('path', { d: d.p, fill: 'url(#' + id + 'g)', pointerEvents: 'none' });
      } else if (finish === 'metallic') {
        defs = h('defs', null, h('linearGradient', { id: id + 'g', x1: '0', y1: '0', x2: '1', y2: '1' },
          h('stop', { offset: '0', stopColor: '#fff', stopOpacity: 0.55 }), h('stop', { offset: '.35', stopColor: '#fff', stopOpacity: 0.05 }),
          h('stop', { offset: '.55', stopColor: '#fff', stopOpacity: 0.35 }), h('stop', { offset: '1', stopColor: '#000', stopOpacity: 0.35 })));
        overlay = h('path', { d: d.p, fill: 'url(#' + id + 'g)', pointerEvents: 'none' });
      } else {
        defs = h('defs', null, h('filter', { id: id + 'f', x: '-10%', y: '-10%', width: '120%', height: '120%' },
          h('feTurbulence', { type: 'fractalNoise', baseFrequency: 0.9, numOctaves: 2, seed: 3 }),
          h('feDisplacementMap', { in: 'SourceGraphic', scale: 4.5 })),
          h('radialGradient', { id: id + 'g', cx: '40%', cy: '30%', r: '80%' },
            h('stop', { offset: '0', stopColor: '#fff', stopOpacity: 0.18 }), h('stop', { offset: '1', stopColor: '#000', stopOpacity: 0.18 })));
        bodyFilter = 'url(#' + id + 'f)';
        overlay = h('path', { d: d.p, fill: 'url(#' + id + 'g)', filter: bodyFilter, pointerEvents: 'none' });
      }
    }
    var fx = h('g', { className: 'bf-fx' },
      h('circle', { className: 'bf-t1', cx: 74, cy: 10, r: 4, fill: d.c }),
      h('circle', { className: 'bf-t2', cx: 84, cy: 4, r: 3, fill: d.c }),
      h('circle', { className: 'bf-t3', cx: 92, cy: -1, r: 2.2, fill: d.c }),
      h('g', { className: 'bf-gear' }, h('circle', { cx: 86, cy: 14, r: 8, fill: 'none', stroke: d.c, strokeWidth: 4, strokeDasharray: '4 2.3' })),
      h('g', { className: 'bf-bang' }, h('circle', { cx: 84, cy: 14, r: 10, fill: 'var(--bf-wait, #c98a12)' }), h('path', { d: 'M84 8v7M84 19v.5', stroke: '#fff', strokeWidth: 3, strokeLinecap: 'round' })),
      h('path', { className: 'bf-sp1', d: 'M86 6l2 6 6 2-6 2-2 6-2-6-6-2 6-2z', fill: d.c }),
      h('path', { className: 'bf-sp2', d: 'M12 14l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z', fill: d.c }),
      h('g', { className: 'bf-x' }, h('circle', { cx: 84, cy: 14, r: 10, fill: 'var(--bf-block, #c94a3c)' }), h('path', { d: 'M80 10l8 8M88 10l-8 8', stroke: '#fff', strokeWidth: 3, strokeLinecap: 'round' })));
    return h('svg', {
      className: 'bot-face bf-' + state + (props.className ? ' ' + props.className : ''),
      width: size, height: size, viewBox: '0 0 100 100', 'aria-hidden': props.label ? undefined : true,
      role: props.label ? 'img' : undefined, 'aria-label': props.label || undefined,
      'data-bot-state': state,
    }, defs, h('g', { className: 'bf-body' }, h('path', { d: d.p, fill: props.color || d.c, filter: bodyFilter }), overlay, eyes), fx);
  }

  window.VellumUI = window.VellumUI || {};
  window.VellumUI.BotFace = BotFace;
  window.VellumUI.BotFaces = { shapeFor: shapeFor, userShapes: USER_SHAPES.slice(), colors: COLORS.slice(), stateFromMessages: stateFromMessages, states: STATES.slice(), lookFor: lookFor, setLook: setLook, LOOKS_KEY: LOOKS_KEY };
})();
