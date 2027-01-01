import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

const motionSource = readFileSync(resolve('../design/Velllum/uploads/components/motion-spring.js'), 'utf8');
const panelSource = resolve('../design/Velllum/uploads/components/browser-panel.jsx');
const htmlSource = readFileSync(resolve('../design/Velllum/uploads/Vellum Default Re-designed.html'), 'utf8');
const sidebarCss = readFileSync(resolve('../design/Velllum/uploads/components/sidebar-inset.css'), 'utf8');
const panelCss = readFileSync(resolve('../design/Velllum/uploads/components/browser-panel.css'), 'utf8');
const viewsCss = readFileSync(resolve('../design/Velllum/uploads/components/workspace-views.css'), 'utf8');
const musicSource = readFileSync(resolve('../design/Velllum/uploads/components/music-page.jsx'), 'utf8');
const pluginSource = readFileSync(resolve('../design/Velllum/uploads/components/plugin-workspace.jsx'), 'utf8');

function loadMotion() {
  Function('window', motionSource)(window);
  return window.VellumMotion;
}

function manualFrames() {
  let time = 0, nextId = 1;
  const queue = new Map();
  const original = {requestAnimationFrame: window.requestAnimationFrame, cancelAnimationFrame: window.cancelAnimationFrame};
  window.requestAnimationFrame = cb => { const id = nextId++; queue.set(id, cb); return id; };
  window.cancelAnimationFrame = id => { queue.delete(id); };
  return {
    pending: () => queue.size,
    frame(dt = 16) {
      time += dt;
      const batch = [...queue.entries()];
      queue.clear();
      for (const [, cb] of batch) cb(time);
    },
    advance(ms, dt = 16) {
      for (let elapsed = 0; elapsed < ms; elapsed += dt) this.frame(dt);
    },
    restore() {
      queue.clear();
      window.requestAnimationFrame = original.requestAnimationFrame;
      window.cancelAnimationFrame = original.cancelAnimationFrame;
    },
  };
}

function setMatchMedia(reduced = false, mobile = false) {
  window.matchMedia = query => ({
    media: query,
    matches: query.includes('prefers-reduced-motion') ? reduced : query.includes('max-width: 760px') ? mobile : false,
    addEventListener() {},
    removeEventListener() {},
  });
}

let cleanup = [];
afterEach(() => {
  for (const fn of cleanup.reverse()) fn();
  cleanup = [];
  document.body.innerHTML = '';
  delete window.VellumMotion;
});

test('critically damped spring approaches without overshoot and keeps velocity when retargeted', () => {
  const motion = loadMotion();
  expect(motion.DURATION).toBe(0.3);
  expect(motion.OMEGA).toBeCloseTo((2 * Math.PI) / 0.3, 8);
  let value = 0, velocity = 0;
  for (let i = 0; i < 300; i++) {
    ({value, velocity} = motion.step(value, velocity, 1, 0.001));
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  }
  expect(value).toBeGreaterThan(0.98);
  expect(motion.contentOpacity(0)).toBe(0);
  expect(motion.contentOpacity(0.5)).toBe(1);
  expect(motion.contentOpacity(0.25)).toBeCloseTo(0.5, 6);
  expect(motion.contentOpacity(1)).toBe(1);

  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  const settled = [];
  const spring = motion.createSpring({
    value: 0, target: 1, restDelta: 0.001, restSpeed: 0.01,
    onSettle: value => settled.push(value),
  });
  frames.frame();
  frames.advance(96);
  const midValue = spring.value, midVelocity = spring.velocity;
  expect(midValue).toBeGreaterThan(0);
  expect(midValue).toBeLessThan(1);
  expect(midVelocity).toBeGreaterThan(0);
  spring.retarget(0);
  expect(spring.target).toBe(0);
  expect(spring.velocity).toBe(midVelocity);
  frames.frame(16);
  // Mid-flight reversal keeps the old velocity for the next frame.
  expect(spring.value).toBeGreaterThan(midValue);
  frames.advance(1200);
  expect(spring.value).toBe(0);
  expect(spring.running).toBe(false);
  expect(settled.at(-1)).toBe(0);
  expect(frames.pending()).toBe(0);
});

test('sidebar motion drives slot width and fixed-width content on the same spring frames', () => {
  const motion = loadMotion();
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(false, false);
  const slot = document.createElement('div');
  slot.className = 'main-sidebar-slot';
  const sidebar = document.createElement('div');
  sidebar.className = 'sidebar';
  slot.append(sidebar);
  document.body.append(slot);
  const changes = [];
  const controller = motion.createSidebarMotion(slot, {
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
    onMotionChange: value => changes.push(value),
  });
  controller.update({open: true, width: 260, reduced: false});
  expect(slot.hasAttribute('data-motion')).toBe(false);
  expect(controller.progress).toBe(1);

  controller.update({open: false, width: 260, reduced: false});
  expect(slot.dataset.motion).toBe('closing');
  expect(controller.animating).toBe(true);
  expect(parseFloat(slot.style.width)).toBeCloseTo(260, 2);
  expect(sidebar.style.transform).toBe('translateX(0.00px)');
  expect(changes.at(-1)).toBe(true);
  frames.frame();
  expect(parseFloat(slot.style.width)).toBeCloseTo(260, 2);
  frames.advance(96);
  const mid = controller.progress;
  const midWidth = parseFloat(slot.style.width);
  const midOffset = parseFloat(sidebar.style.transform.match(/-?[\d.]+/)[0]);
  expect(mid).toBeGreaterThan(0);
  expect(mid).toBeLessThan(1);
  expect(midWidth).toBeCloseTo(260 * mid, 1);
  expect(midOffset).toBeCloseTo(-260 * (1 - mid), 0);

  const midVelocity = controller.velocity;
  expect(midVelocity).toBeLessThan(0);
  controller.update({open: true, width: 260, reduced: false});
  expect(controller.target).toBe(1);
  expect(controller.velocity).toBe(midVelocity);
  expect(controller.progress).toBeLessThan(1);
  frames.advance(1600);
  expect(controller.animating).toBe(false);
  expect(controller.progress).toBe(1);
  expect(slot.hasAttribute('data-motion')).toBe(false);
  expect(slot.style.width).toBe('');
  expect(sidebar.style.transform).toBe('');
  expect(sidebar.style.opacity).toBe('');
  expect(changes.at(-1)).toBe(false);
});

test('sidebar reduced motion snaps geometry and cross-fades briefly', () => {
  const motion = loadMotion();
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(true, false);
  const slot = document.createElement('div');
  slot.className = 'main-sidebar-slot';
  const sidebar = document.createElement('div');
  sidebar.className = 'sidebar';
  slot.append(sidebar);
  document.body.append(slot);
  const controller = motion.createSidebarMotion(slot, {
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
  });
  controller.update({open: true, width: 260});
  controller.update({open: false, width: 260});
  expect(slot.dataset.motion).toBe('reduced-closing');
  expect(controller.progress).toBe(0);
  expect(sidebar.style.opacity).toBe('1');
  expect(sidebar.style.transform).toBe('none');
  frames.advance(64);
  expect(parseFloat(sidebar.style.opacity)).toBeLessThan(1);
  expect(parseFloat(sidebar.style.opacity)).toBeGreaterThan(0);
  frames.advance(240);
  expect(controller.animating).toBe(false);
  expect(slot.hasAttribute('data-motion')).toBe(false);
});

let compiledPanel;
const compilePanel = () => compiledPanel ||= execFileSync(process.execPath, ['-e', `
 const {createRequire}=require('node:module');
 const esbuild=createRequire(require.resolve('vite'))('esbuild');
 process.stdout.write(esbuild.transformSync(require('node:fs').readFileSync(process.argv[1],'utf8'),
 {loader:'jsx',jsxFactory:'React.createElement',jsxFragment:'React.Fragment'}).code);
`, panelSource], {encoding: 'utf8'});

function bootPanel() {
  loadMotion();
  Function('React', 'window', compilePanel())(React, window);
  window.VellumUI = Object.assign(window.VellumUI || {}, {AppIcon: () => null});
  window.VellumI18n = window.VellumI18n || {t: text => text};
}

let bounds;
beforeEach(() => {
  bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, width: 1000, height: 720, right: 1000, bottom: 720,
  });
});
afterEach(() => bounds.mockRestore());

async function mountSplit(props, frames) {
  bootPanel();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const onMotionChange = vi.fn();
  const element = active => React.createElement(window.VellumUI.BrowserSplitView,
    {mode: 'split', value: 38, onMotionChange, ...props, active},
    React.createElement('main', {className: 'main'}),
    React.createElement('aside', {className: 'workspace-side'}));
  await act(async () => root.render(element(props.active)));
  return {
    host, onMotionChange,
    render: active => act(async () => root.render(element(active))),
    frame: () => act(async () => { frames.frame(); }),
    advance: ms => act(async () => { frames.advance(ms); }),
    cleanup: async () => { await act(async () => root.unmount()); host.remove(); },
  };
}

test('split panel slides with the spring, keeps width fixed, and reverses mid-flight', async () => {
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(false, false);
  const panel = await mountSplit({active: false}, frames);
  cleanup.push(panel.cleanup);
  const region = panel.host.querySelector('.workspace-split');
  const side = panel.host.querySelector('.workspace-side');
  const main = panel.host.querySelector('.main');
  expect(region.dataset.splitMode).toBe('closed');
  expect(region.dataset.panelMotion).toBe('closed');

  await panel.render(true);
  expect(region.dataset.splitMode).toBe('split');
  expect(region.dataset.panelMotion).toBe('entering');
  expect(panel.onMotionChange).toHaveBeenLastCalledWith(true);
  // Armed at progress 0: before the first frames advance, the chat is full width and panel hidden.
  expect(parseFloat(region.style.getPropertyValue('--split-left-width'))).toBeCloseTo(1000, 1);
  expect(parseFloat(side.style.opacity)).toBe(0);
  expect(main).not.toBeNull();

  await panel.frame();
  expect(parseFloat(region.style.getPropertyValue('--split-left-width'))).toBeCloseTo(1000, 1);
  await panel.advance(96);
  const midLeft = parseFloat(region.style.getPropertyValue('--split-left-width'));
  const sideWidth = parseFloat(region.style.getPropertyValue('--split-right-width'));
  expect(midLeft).toBeLessThan(1000);
  expect(midLeft).toBeGreaterThan(379.62);
  expect(parseFloat(side.style.opacity)).toBeGreaterThan(0);
  expect(parseFloat(side.style.opacity)).toBeLessThanOrEqual(1);
  expect(sideWidth).toBeCloseTo(619.38, 1);
  expect(side.style.transform).toBe('');

  // Reversing while opening continues from the current progress with live velocity.
  await panel.render(false);
  expect(region.dataset.panelMotion).toBe('leaving');
  expect(region.dataset.splitMode).toBe('split');
  await panel.frame();
  const reversedLeft = parseFloat(region.style.getPropertyValue('--split-left-width'));
  expect(reversedLeft).toBeLessThan(1000);
  await panel.advance(1800);
  expect(region.dataset.splitMode).toBe('closed');
  expect(region.dataset.panelMotion).toBe('closed');
  expect(side.hidden).toBe(true);
  expect(panel.onMotionChange).toHaveBeenLastCalledWith(false);
});

test('split panel settles open, then closes and hides the side pane', async () => {
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(false, false);
  const panel = await mountSplit({active: false}, frames);
  cleanup.push(panel.cleanup);
  const region = panel.host.querySelector('.workspace-split');
  const side = panel.host.querySelector('.workspace-side');
  await panel.render(true);
  await panel.advance(1800);
  expect(region.dataset.panelMotion).toBe('open');
  expect(parseFloat(region.style.getPropertyValue('--split-left-width'))).toBeCloseTo(379.62, 1);
  expect(side.style.opacity).toBe('');
  expect(panel.onMotionChange).toHaveBeenLastCalledWith(false);

  await panel.render(false);
  expect(region.dataset.panelMotion).toBe('leaving');
  await panel.advance(600);
  expect(parseFloat(side.style.opacity)).toBeLessThan(1);
  await panel.advance(1400);
  expect(region.dataset.splitMode).toBe('closed');
  expect(side.hidden).toBe(true);
});

test('reduced motion snaps split geometry and cross-fades without sliding', async () => {
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(true, false);
  const panel = await mountSplit({active: false}, frames);
  cleanup.push(panel.cleanup);
  const region = panel.host.querySelector('.workspace-split');
  const side = panel.host.querySelector('.workspace-side');

  await panel.render(true);
  expect(region.dataset.panelMotion).toBe('entering');
  expect(parseFloat(region.style.getPropertyValue('--split-left-width'))).toBeCloseTo(379.62, 1);
  expect(side.style.transform).toBe('none');
  expect(parseFloat(side.style.opacity)).toBe(0);
  await panel.advance(208);
  expect(region.dataset.panelMotion).toBe('open');
  expect(side.style.opacity).toBe('');
  expect(panel.onMotionChange).toHaveBeenLastCalledWith(false);

  await panel.render(false);
  expect(region.dataset.panelMotion).toBe('leaving');
  expect(region.dataset.panelReduced).toBe('closing');
  expect(parseFloat(region.style.getPropertyValue('--split-left-width'))).toBeCloseTo(1000, 1);
  expect(side.style.transform).toBe('none');
  expect(parseFloat(side.style.opacity)).toBe(1);
  await panel.frame();
  await panel.advance(64);
  expect(parseFloat(side.style.opacity)).toBeLessThan(1);
  expect(parseFloat(side.style.opacity)).toBeGreaterThan(0);
  expect(region.dataset.splitMode).toBe('split');
  await panel.advance(240);
  expect(region.dataset.splitMode).toBe('closed');
  expect(region.hasAttribute('data-panel-reduced')).toBe(false);
  expect(side.hidden).toBe(true);
});

test('music grid sidebar slides its track and inner panel on one spring and reverses mid-flight', () => {
  const motion = loadMotion();
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(false, false);
  const root = document.createElement('section');
  root.className = 'mw-workspace';
  const sidebar = document.createElement('aside');
  sidebar.className = 'mw-sidebar';
  root.append(sidebar);
  document.body.append(root);
  const controller = motion.createSidebarMotion(root, {
    layout: 'grid', innerSelector: ':scope > .mw-sidebar', width: 260,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
  });
  controller.update({open: true, width: 260});
  expect(controller.progress).toBe(1);
  controller.update({open: false, width: 260});
  expect(root.dataset.motion).toBe('closing');
  expect(root.style.gridTemplateColumns).toBe('260.00px minmax(0,1fr)');
  expect(sidebar.style.transform).toBe('translateX(0.00px)');
  frames.frame();
  frames.advance(96);
  const mid = controller.progress;
  expect(mid).toBeGreaterThan(0);
  expect(mid).toBeLessThan(1);
  expect(parseFloat(root.style.gridTemplateColumns)).toBeCloseTo(260 * mid, 1);
  expect(parseFloat(sidebar.style.transform.match(/-?[\d.]+/)[0])).toBeCloseTo(-260 * (1 - mid), 0);
  expect(parseFloat(sidebar.style.opacity)).toBeCloseTo(motion.contentOpacity(mid), 5);
  const midVelocity = controller.velocity;
  controller.update({open: true, width: 260});
  expect(controller.velocity).toBe(midVelocity);
  frames.advance(1800);
  expect(controller.animating).toBe(false);
  expect(root.hasAttribute('data-motion')).toBe(false);
  expect(root.style.gridTemplateColumns).toBe('');
  expect(sidebar.style.transform).toBe('');
  expect(sidebar.style.opacity).toBe('');
});

test('plugin margin sidebar slides once, snaps under reduced motion, and fades out as an overlay', () => {
  const motion = loadMotion();
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(false, false);
  const root = document.createElement('div');
  root.className = 'vplug';
  const bd = document.createElement('div'); bd.className = 'bd';
  const ct = document.createElement('div'); ct.className = 'ct';
  const pn = document.createElement('aside'); pn.className = 'pn';
  ct.append(pn); bd.append(ct); root.append(bd);
  document.body.append(root);
  const controller = motion.createSidebarMotion(root, {
    layout: 'margin', innerSelector: ':scope > .bd > .ct > .pn', width: 260,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
  });
  controller.update({open: true, width: 260});
  controller.update({open: false, width: 260});
  expect(root.dataset.motion).toBe('closing');
  expect(parseFloat(pn.style.marginLeft)).toBe(0);
  expect(pn.style.transform).toBe('');
  frames.frame();
  frames.advance(96);
  const mid = controller.progress;
  expect(parseFloat(pn.style.marginLeft)).toBeCloseTo(-260 * (1 - mid), 1);
  expect(parseFloat(pn.style.opacity)).toBeGreaterThan(0);
  frames.advance(1800);
  expect(controller.animating).toBe(false);
  expect(pn.style.marginLeft).toBe('');

  const reducedRoot = document.createElement('div');
  reducedRoot.className = 'vplug';
  const reducedInner = document.createElement('aside');
  reducedInner.className = 'pn';
  reducedRoot.append(reducedInner);
  document.body.append(reducedRoot);
  const reduced = motion.createSidebarMotion(reducedRoot, {
    layout: 'margin', innerSelector: ':scope > .pn', width: 260, reduced: true,
    prefersReducedMotion: () => true,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
  });
  reduced.update({open: true, width: 260});
  reduced.update({open: false, width: 260});
  expect(reducedRoot.dataset.motion).toBe('reduced-closing');
  expect(reduced.progress).toBe(0);
  expect(reducedInner.style.transform).toBe('none');
  expect(reducedInner.style.opacity).toBe('1');
  expect(reducedInner.style.marginLeft).toBe('');
  frames.advance(240);
  expect(reduced.animating).toBe(false);
  expect(reducedRoot.hasAttribute('data-motion')).toBe(false);
  expect(reducedInner.style.opacity).toBe('');
});

test('rail preview shift moves workspace content with an important spring margin, not a CSS transition', () => {
  const motion = loadMotion();
  const frames = manualFrames();
  cleanup.push(() => frames.restore());
  setMatchMedia(false, false);
  const content = document.createElement('div');
  content.className = 'workspace-content';
  document.body.append(content);
  const controller = motion.createSidebarMotion(content, {
    layout: 'shift', width: 260,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
  });
  controller.update({open: false, width: 260});
  controller.update({open: true, width: 260});
  expect(content.dataset.motion).toBe('opening');
  expect(parseFloat(content.style.getPropertyValue('margin-left'))).toBe(0);
  expect(content.style.getPropertyPriority('margin-left')).toBe('important');
  frames.frame();
  frames.advance(96);
  const mid = controller.progress;
  expect(parseFloat(content.style.getPropertyValue('margin-left'))).toBeCloseTo(260 * mid, 1);
  frames.advance(1800);
  expect(controller.animating).toBe(false);
  expect(content.hasAttribute('data-motion')).toBe(false);
  expect(content.style.marginLeft).toBe('');

  const reducedRoot = document.createElement('div');
  document.body.append(reducedRoot);
  const reduced = motion.createSidebarMotion(reducedRoot, {
    layout: 'shift', width: 260, prefersReducedMotion: () => true,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
  });
  reduced.update({open: false, width: 260});
  reduced.update({open: true, width: 260});
  expect(reduced.animating).toBe(false);
  expect(reducedRoot.style.marginLeft).toBe('');
});

test('spring motion is wired before the panel component and replaces fixed CSS transitions', () => {
  const motionIndex = htmlSource.indexOf('src="components/motion-spring.js');
  const panelIndex = htmlSource.indexOf('src="components/browser-panel.jsx');
  expect(motionIndex).toBeGreaterThan(0);
  expect(panelIndex).toBeGreaterThan(motionIndex);
  expect(htmlSource).toContain('createSidebarMotion(node)');
  expect(htmlSource).toContain('ref={mainSidebarRef}');
  expect(htmlSource).toContain('layout:\'shift\'');
  expect(musicSource).toContain("layout:'grid'");
  expect(musicSource).toContain("innerSelector:':scope > .mw-sidebar'");
  expect(musicSource).toContain('ref={rootRef}');
  expect(pluginSource).toContain("layout: 'margin'");
  expect(pluginSource).toContain("innerSelector: ':scope > .bd > .ct > .pn'");
  expect(pluginSource).toContain('ref={rootRef}');
  const hostRule = htmlSource.match(/\.au-sidebar-host\{[^}]*\}/)?.[0] || '';
  expect(hostRule).not.toContain('transition');
  expect(sidebarCss).not.toContain('transition:width .2s cubic-bezier(.22,1,.36,1)');
  expect(sidebarCss).not.toContain('transition:grid-template-columns .2s');
  expect(sidebarCss).not.toContain('transition:margin-left .2s');
  expect(sidebarCss).not.toContain('transition:transform .2s');
  expect(sidebarCss).not.toContain('transition:margin-left .2s cubic-bezier(.22,1,.36,1)');
  expect(sidebarCss).not.toContain('>.workspace-content{transition:margin-left');
  expect(sidebarCss).toContain('.main-sidebar-slot[data-motion=reduced-closing]');
  expect(sidebarCss).toContain('.mw-workspace[data-motion=reduced-closing]>.mw-sidebar');
  expect(sidebarCss).toContain('.vplug[data-motion=reduced-closing] .pn');
  expect(panelCss).not.toContain('transition:flex-basis .16s ease-out');
  expect(viewsCss).not.toContain('workspace-panel-enter');
  expect(viewsCss).toContain('data-panel-reduced=closing');
});
