/* Shared motion primitives for Vellum's sliding panels.
 *
 * OpenCode's panel motion is a critically damped spring: duration 0.3s,
 * bounce 0 (omega = 2*pi / 0.3, zeta = 1).  The closed form is integrated
 * exactly, so a mid-flight reversal keeps its velocity across retargets.
 * Reduced motion swaps the slide for a short cross-fade.
 */
(function (global) {
  'use strict';
  const DURATION = 0.3;
  const OMEGA = (2 * Math.PI) / DURATION;
  const REDUCED_FADE = 0.15;
  const FADE_PORTION = 0.5;

  function prefersReducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (_) {
      return false;
    }
  }

  // Stay opaque while most of the panel is visible, then fade near the edge.
  // Opening reaches full opacity at half progress; closing keeps it until then.
  function contentOpacity(progress) {
    const p = Math.min(1, Math.max(0, progress));
    return Math.min(1, p / FADE_PORTION);
  }

  function step(value, velocity, target, dt, omega) {
    const w = omega || OMEGA;
    const d = Math.max(0, dt);
    if (!d) return {value, velocity};
    const offset = value - target;
    const c = velocity + w * offset;
    const decay = Math.exp(-w * d);
    return {
      value: target + (offset + c * d) * decay,
      velocity: (velocity - w * c * d) * decay,
    };
  }

  function createSpring(options) {
    options = options || {};
    const omega = options.omega || OMEGA;
    const restDelta = options.restDelta == null ? 0.001 : options.restDelta;
    const restSpeed = options.restSpeed == null ? 0.01 : options.restSpeed;
    const onFrame = options.onFrame || function () {};
    const onSettle = options.onSettle || function () {};
    const requestFrame = options.requestFrame || function (cb) { return global.requestAnimationFrame(cb); };
    const cancelFrame = options.cancelFrame || function (id) { return global.cancelAnimationFrame(id); };
    const now = options.now || function () {
      return global.performance && typeof global.performance.now === 'function'
        ? global.performance.now()
        : Date.now();
    };
    let value = options.value != null ? options.value : options.from != null ? options.from : 0;
    let velocity = options.velocity || 0;
    let target = options.target != null ? options.target : options.to != null ? options.to : value;
    let frame = 0;
    let last = 0;
    let running = false;

    function finish() {
      running = false;
      if (frame) { cancelFrame(frame); frame = 0; }
      value = target;
      velocity = 0;
      onFrame(value, velocity);
      onSettle(value);
    }

    function tick(timestamp) {
      if (!running) return;
      frame = 0;
      const time = typeof timestamp === 'number' ? timestamp : now();
      // First callback only establishes the clock, so the armed start state
      // gets painted before the spring advances (no first-frame jump).
      const dt = last ? Math.min(0.1, Math.max(0, (time - last) / 1000)) : 0;
      last = time;
      if (dt > 0) {
        const next = step(value, velocity, target, dt, omega);
        value = next.value;
        velocity = next.velocity;
      }
      onFrame(value, velocity);
      if (!running) return;
      if (Math.abs(value - target) <= restDelta && Math.abs(velocity) <= restSpeed) {
        finish();
        return;
      }
      frame = requestFrame(tick);
    }

    function start() {
      if (running) return;
      running = true;
      last = 0;
      frame = requestFrame(tick);
    }

    const controller = {
      get value() { return value; },
      get velocity() { return velocity; },
      get target() { return target; },
      get running() { return running; },
      step(dt) {
        const next = step(value, velocity, target, dt, omega);
        value = next.value;
        velocity = next.velocity;
        return {value, velocity};
      },
      retarget(next, opts) {
        target = next;
        if (opts && Number.isFinite(opts.velocity)) velocity = opts.velocity;
        if (opts && opts.snap) { finish(); return; }
        if (Math.abs(value - target) <= restDelta && Math.abs(velocity) <= restSpeed) {
          finish();
          return;
        }
        if (!running) start();
        else last = last || 0;
      },
      start,
      finish,
      cancel() {
        running = false;
        if (frame) { cancelFrame(frame); frame = 0; }
      },
    };
    if (options.autoStart !== false) {
      if (Math.abs(value - target) > restDelta || Math.abs(velocity) > restSpeed) start();
    }
    return controller;
  }

  function tween(options) {
    options = options || {};
    const from = options.from != null ? options.from : 0;
    const to = options.to != null ? options.to : 1;
    const duration = Math.max(0, options.duration != null ? options.duration : REDUCED_FADE);
    const onFrame = options.onFrame || function () {};
    const onDone = options.onDone || function () {};
    const requestFrame = options.requestFrame || function (cb) { return global.requestAnimationFrame(cb); };
    const cancelFrame = options.cancelFrame || function (id) { return global.cancelAnimationFrame(id); };
    const now = options.now || function () {
      return global.performance && typeof global.performance.now === 'function'
        ? global.performance.now()
        : Date.now();
    };
    let frame = 0;
    let startTime = 0;
    let finished = false;
    onFrame(from);
    if (duration <= 0) {
      finished = true;
      onDone(to);
      return {cancel: function () {}};
    }
    function tick(timestamp) {
      if (finished) return;
      frame = 0;
      const time = typeof timestamp === 'number' ? timestamp : now();
      if (!startTime) startTime = time;
      const t = Math.min(1, Math.max(0, (time - startTime) / 1000 / duration));
      onFrame(from + (to - from) * t);
      if (t < 1) frame = requestFrame(tick);
      else { finished = true; onDone(to); }
    }
    frame = requestFrame(tick);
    return {
      cancel() {
        finished = true;
        if (frame) { cancelFrame(frame); frame = 0; }
      },
      get done() { return finished; },
    };
  }

  // Drives the navigation sidebars: slot width, Music's grid track, Plugins'
  // flex margin, or the workspace content margin used by rail previews.  The
  // controller owns inline geometry only while animating; at rest CSS owns
  // layout (so drag resizing and width settings keep working).
  function createSidebarMotion(root, options) {
    options = options || {};
    const layout = options.layout || 'slot';
    const innerSelector = options.innerSelector || ':scope > .sidebar, :scope > .au-sidebar-host';
    const defaultWidth = Number.isFinite(options.width) ? options.width : 260;
    const scheduler = {
      requestFrame: options.requestFrame,
      cancelFrame: options.cancelFrame,
      now: options.now,
    };
    const prefersReduced = typeof options.prefersReducedMotion === 'function'
      ? options.prefersReducedMotion
      : prefersReducedMotion;
    const onMotionChange = options.onMotionChange || function () {};
    const state = {
      progress: 0,
      velocity: 0,
      target: 0,
      width: 0,
      open: false,
      initialized: false,
      animating: false,
      spring: null,
      tween: null,
    };

    function inner() {
      return root.querySelector(innerSelector);
    }
    function isMobile() {
      try { return !!(global.matchMedia && global.matchMedia('(max-width: 760px)').matches); }
      catch (_) { return false; }
    }
    function isResizing() {
      return layout === 'slot' && !!root.closest('.sidebar-resizing');
    }
    function clearInline() {
      if (layout === 'slot') root.style.removeProperty('width');
      else if (layout === 'grid') root.style.removeProperty('grid-template-columns');
      else if (layout === 'shift') root.style.removeProperty('margin-left');
      const el = inner();
      if (el) {
        el.style.removeProperty('transform');
        el.style.removeProperty('opacity');
        if (layout === 'margin') el.style.removeProperty('margin-left');
      }
    }
    function cssWidth() {
      if (layout !== 'slot') return defaultWidth;
      const drag = parseFloat(root.style.getPropertyValue('--scheduled-sidebar-drag-width'));
      if (Number.isFinite(drag)) return drag;
      if (root.dataset.context === 'scheduled') {
        const scheduled = parseFloat(global.getComputedStyle
          ? global.getComputedStyle(root).getPropertyValue('--scheduled-sidebar-width')
          : root.style.getPropertyValue('--scheduled-sidebar-width'));
        if (Number.isFinite(scheduled)) return scheduled;
      }
      const body = root.parentElement;
      const value = body && global.getComputedStyle
        ? parseFloat(global.getComputedStyle(body).getPropertyValue('--workspace-sidebar-width'))
        : NaN;
      return Number.isFinite(value) ? value : state.width;
    }
    function stopAnimation() {
      if (state.spring) { state.spring.cancel(); state.spring = null; }
      if (state.tween) { state.tween.cancel(); state.tween = null; }
      state.animating = false;
    }
    function paint() {
      if (layout === 'shift') {
        const p = Math.min(1, Math.max(0, state.progress));
        const width = state.width || defaultWidth;
        root.style.setProperty('margin-left', (width * p).toFixed(2) + 'px', 'important');
        root.dataset.motion = state.open ? 'opening' : 'closing';
        return;
      }
      const el = inner();
      if (!el) return;
      if (isResizing()) {
        stopAnimation();
        clearInline();
        root.removeAttribute('data-motion');
        return;
      }
      const p = Math.min(1, Math.max(0, state.progress));
      const width = state.width || cssWidth();
      if (layout === 'slot') {
        if (isMobile()) {
          const mobileWidth = el.offsetWidth || Math.min(280, (global.innerWidth || 1200) - 48);
          el.style.transform = 'translateX(' + (-(1 - p) * mobileWidth).toFixed(2) + 'px)';
        } else {
          root.style.setProperty('width', (width * p).toFixed(2) + 'px', 'important');
          el.style.transform = 'translateX(' + (-(width * (1 - p))).toFixed(2) + 'px)';
        }
      } else if (layout === 'grid') {
        if (isMobile()) {
          const mobileWidth = el.offsetWidth || Math.min(280, (global.innerWidth || 1200) - 44);
          root.style.removeProperty('grid-template-columns');
          el.style.transform = 'translateX(' + (-(1 - p) * mobileWidth).toFixed(2) + 'px)';
        } else {
          root.style.gridTemplateColumns = (width * p).toFixed(2) + 'px minmax(0,1fr)';
          el.style.transform = 'translateX(' + (-(width * (1 - p))).toFixed(2) + 'px)';
        }
        el.style.opacity = String(contentOpacity(p));
      } else if (layout === 'margin') {
        if (isMobile()) {
          const mobileWidth = el.offsetWidth || Math.min(280, (global.innerWidth || 1200) - 44);
          el.style.removeProperty('margin-left');
          el.style.transform = 'translateX(' + (-(1 - p) * mobileWidth).toFixed(2) + 'px)';
        } else {
          el.style.removeProperty('transform');
          el.style.marginLeft = (-(width * (1 - p))).toFixed(2) + 'px';
        }
        el.style.opacity = String(contentOpacity(p));
      }
      root.dataset.motion = state.open ? 'opening' : 'closing';
    }
    function settle() {
      const final = state.target;
      state.progress = final;
      state.velocity = 0;
      state.spring = null;
      state.tween = null;
      state.animating = false;
      clearInline();
      root.removeAttribute('data-motion');
      onMotionChange(false);
    }
    function startSpring(target, from, velocity) {
      if (state.spring) state.spring.cancel();
      state.target = target;
      state.animating = true;
      state.progress = from;
      state.velocity = velocity || 0;
      const spring = createSpring(Object.assign({
        value: from,
        velocity: velocity || 0,
        target,
        restDelta: 0.001,
        restSpeed: 0.01,
        onFrame(next, vel) {
          if (state.spring !== spring) return;
          state.progress = next;
          state.velocity = vel;
          if (isResizing()) {
            stopAnimation();
            clearInline();
            root.removeAttribute('data-motion');
            onMotionChange(false);
            return;
          }
          paint();
        },
        onSettle() {
          if (state.spring !== spring) return;
          settle();
        },
      }, scheduler));
      state.spring = spring;
    }
    function startReduced(open) {
      stopAnimation();
      const el = inner();
      state.target = open ? 1 : 0;
      state.open = open;
      state.velocity = 0;
      state.progress = open ? 1 : 0;
      state.animating = true;
      root.removeAttribute('data-motion');
      if (layout === 'shift') {
        state.animating = false;
        clearInline();
        root.removeAttribute('data-motion');
        onMotionChange(false);
        return;
      }
      if (!el) {
        state.animating = false;
        clearInline();
        onMotionChange(false);
        return;
      }
      const parsed = parseFloat(el.style.opacity);
      const startOpacity = Number.isFinite(parsed) ? parsed : open ? 0 : 1;
      if (layout === 'grid') root.style.removeProperty('grid-template-columns');
      if (layout === 'margin') el.style.removeProperty('margin-left');
      if (open) {
        if (layout === 'slot') root.style.removeProperty('width');
        el.style.removeProperty('transform');
        el.style.opacity = String(startOpacity);
        root.dataset.motion = 'reduced-opening';
      } else {
        el.style.transform = 'none';
        el.style.opacity = String(startOpacity);
        root.dataset.motion = 'reduced-closing';
      }
      onMotionChange(true);
      const tweenHandle = tween(Object.assign({
        from: startOpacity,
        to: open ? 1 : 0,
        duration: REDUCED_FADE,
        onFrame(value) { el.style.opacity = String(value); },
        onDone() {
          if (state.tween !== tweenHandle) return;
          state.tween = null;
          settle();
        },
      }, scheduler));
      state.tween = tweenHandle;
    }
    function update(next) {
      next = next || {};
      const open = !!next.open;
      const width = Number.isFinite(next.width) ? next.width : (state.width || (layout === 'slot' ? 0 : defaultWidth));
      const animate = next.animate !== false;
      const reduced = next.reduced != null ? !!next.reduced : !!prefersReduced();
      if (!state.initialized) {
        state.initialized = true;
        state.open = open;
        state.width = width;
        state.progress = open ? 1 : 0;
        state.target = state.progress;
        state.velocity = 0;
        clearInline();
        root.removeAttribute('data-motion');
        return;
      }
      if (isResizing()) {
        stopAnimation();
        clearInline();
        root.removeAttribute('data-motion');
        state.open = open;
        state.width = width;
        state.progress = open ? 1 : 0;
        state.target = state.progress;
        state.velocity = 0;
        return;
      }
      const previousOpen = state.open;
      const widthChanged = Math.abs(width - state.width) > 0.01;
      state.open = open;
      state.width = width;
      const target = open ? 1 : 0;
      if (!animate) {
        stopAnimation();
        clearInline();
        root.removeAttribute('data-motion');
        state.progress = target;
        state.target = target;
        state.velocity = 0;
        return;
      }
      if (open === previousOpen) {
        if (state.animating) paint();
        else if (widthChanged) { clearInline(); root.removeAttribute('data-motion'); }
        return;
      }
      if (!state.animating) {
        const live = layout === 'slot' ? cssWidth() : 0;
        if (live > 0 && width > 0 && live < width - 0.5) {
          state.progress = Math.min(1, Math.max(0, live / width));
        } else {
          state.progress = open ? 0 : 1;
        }
        state.velocity = 0;
      }
      if (reduced) {
        startReduced(open);
        return;
      }
      startSpring(target, state.progress, state.animating ? state.velocity : 0);
      paint();
      onMotionChange(true);
    }
    function destroy() {
      stopAnimation();
      clearInline();
      root.removeAttribute('data-motion');
    }
    return {
      update,
      destroy,
      get progress() { return state.progress; },
      get velocity() { return state.velocity; },
      get target() { return state.target; },
      get animating() { return state.animating; },
    };
  }

  global.VellumMotion = {
    DURATION,
    OMEGA,
    REDUCED_FADE,
    prefersReducedMotion,
    reducedMotion: prefersReducedMotion,
    contentOpacity,
    step,
    createSpring,
    tween,
    createSidebarMotion,
  };
})(typeof window !== 'undefined' ? window : globalThis);
