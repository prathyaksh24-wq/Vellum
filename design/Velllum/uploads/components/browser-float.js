/* The browser the agent is using, floating small in the chat's corner while the side panel is closed
 * (T3 Code's preview mini player). Sized to the page's shape inside a 320×320 box, never under
 * 240×150, 12px from the edges. The input box is an obstacle: the float sits beside it when there is
 * room, else just above it, so it never covers what you type. Dock opens it in the side panel.
 */
(function () {
  const h = (...args) => window.React.createElement(...args);
  const GAP = 12, BOX = 320, MIN = {width: 240, height: 150};
  const hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  // The chat column and its input box: the visible composer that sits in a thread column.
  function chatArea() {
    const wrap = [...document.querySelectorAll('.thread-col .composer-wrap')].find(node => node.offsetParent !== null);
    const column = wrap?.closest('.thread-col');
    return column ? {column: column.getBoundingClientRect(), composer: wrap.getBoundingClientRect()} : null;
  }
  // Exported for tests: where the float goes in a column, given the input box and the page's shape.
  function floatFrame(column, composer, aspect) {
    const ratio = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 10;
    const fit = (width, maxWidth, maxHeight) => {
      const w = Math.max(1, Math.min(width, maxWidth, maxHeight * ratio));
      return {width: Math.round(w), height: Math.round(w / ratio)};
    };
    const preferred = Math.max(Math.min(BOX, BOX * ratio), MIN.height * ratio);
    const right = column.right - GAP, bottom = column.bottom - GAP;
    // Beside the input box, in the room to its right.
    if (composer) {
      const room = right - (composer.right + GAP);
      const beside = fit(preferred, room, bottom - column.top - GAP);
      if (beside.width >= MIN.width && beside.height >= MIN.height)
        return {left: right - beside.width, top: bottom - beside.height, ...beside};
    }
    // Over the chat, just above the input box (or at the bottom when there is none).
    const floor = (composer ? composer.top : column.bottom) - GAP;
    const size = fit(preferred, column.width - GAP * 2, floor - column.top - GAP);
    return {left: right - size.width, top: Math.max(column.top + GAP, floor - size.height), ...size};
  }
  function BrowserFloat({state, fallbackPreview, onDock, onClose}) {
    const React = window.React;
    const [frame, setFrame] = React.useState(null);
    const [box, setBox] = React.useState(null);
    const tabList = state.tabs || [];
    const tab = tabList.find(item => item.active) || tabList[0] || {};
    const agent = state.control === 'agent';
    const nativeTarget = tab.native_target_id || state.native_target_id || '';
    const tabId = tab.id || state.active_tab_id || '';
    React.useEffect(() => { setFrame(null); }, [tabId, nativeTarget]);
    React.useEffect(() => {
      let alive = true, timer, busy = false;
      const read = async () => {
        if (!busy && !document.hidden) {
          busy = true;
          try {
            const nativeBrowser = window.VellumDesktop?.browser;
            if (nativeBrowser?.mount && nativeTarget) {
              // Desktop Electron browser renders natively; capture a live preview frame via IPC
              // instead of polling /api/browser/frame (which returns 409 for native views).
              const next = await nativeBrowser.mount({preview_only: true, target_id: nativeTarget, max_age_ms: agent ? 500 : 1500});
              if (alive && next?.preview) setFrame({data_url: next.preview, tab_id: tabId, width: 16, height: 10});
            } else {
              const next = await window.VellumApi.browser.frame();
              if (alive && next?.data_url) setFrame(next);
            }
          } catch (_) {}
          busy = false;
        }
        if (alive) timer = setTimeout(read, agent ? 700 : 2000);
      };
      read();
      return () => { alive = false; clearTimeout(timer); };
    }, [agent, nativeTarget, tabId]);
    const aspect = frame?.width && frame?.height ? frame.width / frame.height : 16 / 10;
    // Follow the chat's layout: window size, side panels, the input box growing as you type.
    React.useLayoutEffect(() => {
      let raf = 0;
      const place = () => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const area = chatArea();
          const next = area ? floatFrame(area.column, area.composer, aspect) : null;
          setBox(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
        });
      };
      place();
      const observer = new ResizeObserver(place);
      const wrap = [...document.querySelectorAll('.thread-col .composer-wrap')].find(node => node.offsetParent !== null);
      if (wrap) { observer.observe(wrap); observer.observe(wrap.closest('.thread-col')); }
      window.addEventListener('resize', place);
      const settle = setInterval(place, 1000);  // a chat switch swaps the column without resizing it
      return () => { cancelAnimationFrame(raf); observer.disconnect(); window.removeEventListener('resize', place); clearInterval(settle); };
    }, [aspect]);
    if (!box || !tabList.length) return null;
    const title = tab.title || hostOf(tab.url) || 'Browser';
    const previewSrc = (frame?.data_url && (!frame.tab_id || (state.tabs || []).some(item => item.id === frame.tab_id)))
      ? frame.data_url
      : (fallbackPreview || '');
    return h('aside', {className: 'browser-float', 'aria-label': 'Browser preview',
        style: {left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px'}},
      h('button', {type: 'button', className: 'browser-float-view', onClick: onDock, 'aria-label': 'Open the browser beside the chat'},
        // Only a picture of one of this chat's tabs; another chat's page never shows here.
        previewSrc ? h('img', {src: previewSrc, alt: ''}) : h('span', {className: 'browser-float-empty'}, 'Loading page…')),
      h('div', {className: 'browser-float-pill'},
        agent && h('span', {className: 'browser-float-live', title: 'Vellum is using the browser'}),
        h('span', {className: 'browser-float-title', title: tab.url || ''}, title),
        h('button', {type: 'button', className: 'browser-float-btn', onClick: onDock, title: 'Open in side panel', 'aria-label': 'Open in side panel'},
          h('svg', {viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true}, h('rect', {x: 2, y: 3, width: 12, height: 10, rx: 1.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3}), h('path', {d: 'M10 3v10', stroke: 'currentColor', strokeWidth: 1.3}))),
        h('button', {type: 'button', className: 'browser-float-btn', onClick: onClose, title: 'Hide preview', 'aria-label': 'Hide preview'},
          h('svg', {viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true}, h('path', {d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round'})))));
  }
  // The corner preview belongs to a live reply, or to a panel the person hid in this chat.
  function floatVisible({float, here, running, panelVisible, live, personHidPanel}) {
    return !!(float && here && running && !panelVisible && (live || personHidPanel));
  }
  window.VellumUI = {...window.VellumUI, BrowserFloat, browserFloatFrame: floatFrame, browserFloatVisible: floatVisible};
})();
