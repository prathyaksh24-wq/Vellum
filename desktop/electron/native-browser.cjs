const http = require('node:http');
const CommandRegistry = require('./commands.cjs');
const SignIn = require('./browser-signin.cjs');
const path = require('node:path');
const fs = require('node:fs/promises');
const {randomBytes, randomUUID, timingSafeEqual} = require('node:crypto');

function profilePath(root, identity) {
  if (!/^(default|[a-f0-9]{32})$/.test(identity)) throw new Error('Unknown browser profile.');
  return path.join(root, 'data/browser-session', ...(identity === 'default' ? [] : ['profiles', identity]), 'electron');
}

function webURL(value) {
  if (value === 'about:blank') return value;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported website address.');
  return url.href;
}

async function createNativeBrowser(electron, {root, cdpEndpoint, ownerWindow}) {
  const {WebContentsView, session, ipcMain, Menu, screen, dialog} = electron;
  const token = randomBytes(32).toString('hex');
  const tabs = new Map(), downloads = new Map();
  let preferences, profile, active = '', mount = null, humanInput = false, agentAction = false, agentActed = 0, control = 'closed', still = '', stillFor = '', publishTimer = null;
  // What the person did to tabs since the backend last asked. It adopts this, never undoes it.
  let selection = '', signIn = null;
  const closedPages = [];
  const popups = new Set();
  const activeSession = () => session.fromPath(profilePath(root, profile.id));
  // Incognito tabs share one in-memory session. The backend never hears of them, so they
  // reach neither history nor the agent, and everything goes when the last one closes.
  const incognitoSession = () => session.fromPartition('vellum-incognito');
  const tabSession = incognito => incognito ? incognitoSession() : activeSession();
  const isIncognito = id => tabs.get(id)?.incognito === true;
  const owned = contents => [...tabs.values()].find(tab => tab.view.webContents === contents);
  const guest = contents => owned(contents) || [...popups].some(window => !window.isDestroyed() && window.webContents === contents);
  async function applyCursor(tab) {
    const settings=preferences || {};
    const signature=JSON.stringify([settings.cursor_style,settings.cursor_size,settings.cursor_image,settings.cursor_hotspot_x,settings.cursor_hotspot_y]);
    if(tab.cursorSignature===signature || !tab.view.webContents || tab.view.webContents.isDestroyed()) return;
    tab.cursorSignature=signature;
    if(tab.cursorCSS) await tab.view.webContents.removeInsertedCSS(tab.cursorCSS).catch(()=>{});
    tab.cursorCSS='';
    if(!settings.cursor_style || settings.cursor_style==='classic') return;
    const size=Math.max(16,Math.min(48,settings.cursor_size || 28));
    const colors={light:['#ffffff','#20252b'],ember:['#ff8655','#332016'],mint:['#7ce8bd','#12372c'],pixel:['#fff5cf','#252525']};
    let image;
    if(settings.cursor_style==='custom' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(settings.cursor_image || '')) {
      image=electron.nativeImage.createFromDataURL(settings.cursor_image).resize({width:size,height:size}).toDataURL();
    } else {
      const [fill,stroke]=colors[settings.cursor_style] || colors.light;
      const shape=settings.cursor_style==='pixel' ? 'M3 2h4v4h4v4h4v4h4v4h-8v4H7v-8H3Z' : 'M3 2 24 18l-10 1-5 9Z';
      image='data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32"><path d="${shape}" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/></svg>`);
    }
    const x=Math.max(0,Math.min(size-1,settings.cursor_hotspot_x || 0));
    const y=Math.max(0,Math.min(size-1,settings.cursor_hotspot_y || 0));
    tab.cursorCSS=await tab.view.webContents.insertCSS(`html,body,a,button,input,textarea,select,[role="button"],[role="link"]{cursor:url("${image}") ${x} ${y},auto !important}`,{cssOrigin:'user'});
  }
  function permissionFor(url, category) {
    let origin;
    try { origin = new URL(url).origin; } catch { return 'block'; }
    const rule = profile.site_rules.find(item => item.origin === origin);
    return (rule?.permissions || profile.site_defaults)[category] || 'block';
  }
  // Tell the workspace what every tab is doing as it happens, rather than waiting for its next poll.
  function tabState() {
    return [...tabs].filter(([,item])=>item.view.webContents&&!item.view.webContents.isDestroyed()).map(([id,item])=>{
      const page=item.view.webContents;
      return {target_id:id,background:item.background,behind:item.behind===true,url:shownURL(item),pending_url:item.ready?'':item.pending||'',incognito:item.incognito,favicon:item.favicon||'',page_url:page.getURL()||'about:blank',title:pageTitle(page),
        loading:page.isLoadingMainFrame(),error:item.error||'',can_go_back:!!page.navigationHistory?.canGoBack(),can_go_forward:!!page.navigationHistory?.canGoForward()};
    });
  }
  // A first page still arriving shows as the homepage until it can be drawn.
  function shownURL(tab) {
    return tab.ready?tab.view.webContents.getURL()||'about:blank':'about:blank';
  }
  function publishNow() {
    clearTimeout(publishTimer);publishTimer=null;
    const window=mount?.window;
    if (window && !window.isDestroyed()) window.webContents.send('vellum:browser-event',{type:'state',active_target_id:active,tabs:tabState().filter(tab=>!tab.background)});
  }
  function publish() {
    if (publishTimer) return;
    publishTimer=setTimeout(publishNow,30);
    publishTimer.unref?.();
  }
  const visibleTabs=()=>[...tabs.keys()].filter(id=>!tabs.get(id).background);
  function neighbour(target) {
    const list=visibleTabs(),index=list.indexOf(target);
    return list[index+1]||list[index-1]||'';
  }
  function ready(tab) {
    clearTimeout(tab.readyTimer);
    const page=tab.view.webContents;
    if(tab.ready||!page||page.isDestroyed()||(page.getURL()||'about:blank')==='about:blank')return;
    tab.ready=true;tab.pending='';present();publishNow();
  }
  async function openTab(details,incognito=false) {
    const behind=details.disposition==='background-tab';
    const {target_id}=await create(false,behind,{incognito,url:details.url==='about:blank'?'':webURL(details.url),chosen:!behind&&!agentAction});
    const page=tabs.get(target_id)?.view.webContents;
    if(!page)return;
    const body=details.postBody;
    await page.loadURL(webURL(details.url),{
      ...(details.referrer?.url?{httpReferrer:details.referrer}:{}),
      ...(body?.data?.length?{postData:body.data,extraHeaders:'Content-Type: '+body.contentType+(body.boundary?'; boundary='+body.boundary:'')}:{}),
    }).catch(()=>{});
  }
  function openPopup(options,url,incognito=false) {
    const size=(value,fallback,low,high)=>Math.round(Math.max(low,Math.min(high,Number.isFinite(value)&&value>0?value:fallback)));
    const parent=mount&&!mount.window.isDestroyed()?mount.window:undefined;
    const window=new electron.BrowserWindow({width:size(options.width,520,320,1280),height:size(options.height,680,320,960),
      parent,center:true,show:true,autoHideMenuBar:true,webContents:options.webContents,
      webPreferences:{session:tabSession(incognito),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true}});
    const contents=window.webContents;
    popups.add(window);
    window.once('closed',()=>popups.delete(window));
    window.removeMenu?.();
    // Show the real site, not a name the page chose, so a sign-in page can be recognised.
    const title=()=>{if(window.isDestroyed())return;let host='';try{host=new URL(contents.getURL()||url).host;}catch{}window.setTitle(host||'Vellum');};
    contents.on('page-title-updated',event=>{event.preventDefault();title();});
    contents.on('did-navigate',()=>{
      title();
      if(incognito||!SignIn.signInBlocked(contents.getURL())||!mount||mount.window.isDestroyed())return;
      mount.window.webContents.send('vellum:browser-event',{type:'signin_needed'});
      setImmediate(()=>{if(!window.isDestroyed())window.close();});
    });title();
    const guard=(event,next)=>{try{webURL(next);}catch{event.preventDefault();}};
    contents.on('will-navigate',guard);
    contents.on('will-redirect',(event,next,_inPlace,main)=>{if(main)guard(event,next);});
    contents.on('will-prevent-unload',event=>event.preventDefault());
    contents.on('context-menu',(_event,info)=>{
      if(info.isEditable||info.selectionText)Menu.buildFromTemplate([...(info.isEditable?[{role:'cut'},{role:'copy'},{role:'paste'}]:[{role:'copy'}]),{role:'selectAll'}]).popup({window});
    });
    contents.setWindowOpenHandler(details=>{
      try{webURL(details.url);openTab({...details,disposition:'foreground-tab'},incognito).catch(()=>{});}catch{}
      return {action:'deny'};
    });
    if(!options.webContents)window.loadURL(url).catch(()=>{});
    return contents;
  }
  function sendShortcut(command) {
    if (mount && !mount.window.isDestroyed()) {
      mount.window.webContents.focus();
      mount.window.webContents.send('vellum:browser-event', {type:'shortcut', command});
    }
  }
  // Views stay attached and only switch visibility, so changing tabs redraws nothing.
  function present() {
    const order=[...tabs].sort(([a],[b])=>(b===active)-(a===active)); // Show the new page before hiding the old one.
    for (const [id, tab] of order) {
      const page=tab.view.webContents;
      const shows=!!(mount && mount.visible && id===active && !tab.background && page && !page.isDestroyed() && (page.getURL()||'about:blank')!=='about:blank');
      const visible=shows && tab.ready;
      if (shows) {
        if (tab.parent!==mount.window) {
          if (tab.parent && !tab.parent.isDestroyed()) tab.parent.contentView.removeChildView(tab.view);
          mount.window.contentView.addChildView(tab.view);
          tab.parent=mount.window;
        }
        const [width,height]=mount.window.getContentSize();
        const bounds=tab.fullscreen?{x:0,y:0,width,height}:mount.bounds;
        // A first page is drawn off to the side, then moved in once it has something to show.
        tab.view.setBounds({x:visible?bounds.x:width+50,y:bounds.y,width:bounds.width,height:bounds.height});
        tab.view.setVisible(true);
      } else if (tab.parent) {
        if (tab.shown)captureTabPreview(tab).catch(()=>{});
        if (tab.parent.isDestroyed())tab.parent=null;
        else tab.view.setVisible(false);
      }
      tab.shown=visible;
    }
  }
  async function captureTabPreview(tab,{maxAgeMs=2000}={}) {
    const page=tab?.view.webContents;
    if(!page || page.isDestroyed() || page.getURL()==='about:blank')return '';
    const url=page.getURL();
    if(tab.preview && tab.previewURL===url && Date.now()-tab.previewAt<maxAgeMs)return tab.preview;
    if(tab.previewRequest)return tab.previewRequest;
    const pending=(async()=>{
      try {
        // Capturing a background tab must not bring it forward or change focus.
        // A hidden view playing video can stall capturePage; never let the
        // hover preview hang on it — fall back to the last good frame.
        const image=await Promise.race([page.capturePage(undefined,{stayHidden:true,stayAwake:true}),
          new Promise((_,reject)=>setTimeout(()=>reject(new Error('Preview capture timed out.')),1200))]);
        if(page.isDestroyed() || image.isEmpty() || page.getURL()!==url)return tab.previewURL===url?tab.preview||'':'';
        tab.preview='data:image/jpeg;base64,'+image.resize({width:480}).toJPEG(70).toString('base64');
        tab.previewAt=Date.now();tab.previewURL=url;
        return tab.preview;
      }catch{return tab.previewURL===url?tab.preview||'':'';}
    })();
    tab.previewRequest=pending;
    try{return await pending;}finally{if(tab.previewRequest===pending)tab.previewRequest=null;}
  }
  async function create(background = false, behind = false, {incognito = false, url = '', chosen = false} = {}) {
    if (!profile) throw new Error('Open the browser profile first.');
    const view = new WebContentsView({webPreferences:{
      session: tabSession(incognito), sandbox:true, contextIsolation:true, nodeIntegration:false,
      webSecurity:true, preload:path.join(__dirname, 'browser-preload.cjs'),
      // Site script policy is enforced with CSP below; keep the isolated cursor preload available.
      javascript:true,
      // Background tabs are never attached to a window, so Chromium would never
      // draw them: pages that render on animation frames (YouTube History) stay
      // blank. Offscreen rendering keeps them drawing without being shown.
      ...(background ? {offscreen:true} : {}),
    }});
    const contents = view.webContents;
    // Navigation and planning may begin before the workspace has mounted the pane.
    view.setBounds({x:0,y:0,width:1280,height:800});
    const target = contents.getOrCreateDevToolsTargetId();
    const tab = {view, background, behind, incognito, pending:url, parent:null, fullscreen:false, ready:false};
    tabs.set(target, tab);
    contents.on('did-finish-load',()=>{captureTabPreview(tab).catch(()=>{});});
    if (!background && !behind) active = target;
    if (chosen) selection = target;
    contents.on('page-favicon-updated', (_event, icons) => loadFavicon(tab, icons));
    contents.on('did-navigate', (_event, next) => {
      let origin='';try{origin=new URL(next).origin;}catch{}
      if (tab.iconOrigin!==origin) { tab.iconOrigin=origin; tab.favicon=''; }
    });
    const navigate = (event, url) => { try { webURL(url); } catch { event.preventDefault(); } };
    contents.on('will-navigate', navigate);
    contents.on('will-redirect', (event, url, _inPlace, main) => { if (main) navigate(event, url); });
    contents.on('did-navigate', () => {
      clearTimeout(tab.readyTimer);
      if ((contents.getURL()||'about:blank') === 'about:blank') tab.ready=false;
      else if (!tab.ready) { tab.readyTimer=setTimeout(()=>ready(tab),1500); tab.readyTimer.unref?.(); }
      present();
    });
    contents.on('dom-ready', () => { if (!tab.ready) setTimeout(()=>ready(tab),60); });
    contents.on('did-stop-loading', () => ready(tab));
    contents.on('did-finish-load',()=>{tab.cursorSignature='';applyCursor(tab).catch(()=>{});});
    contents.on('destroyed', () => {
      if (active === target) active = neighbour(target);
      if (selection === target) selection = active;
      clearTimeout(tab.readyTimer);
      if (tab.parent && !tab.parent.isDestroyed()) tab.parent.contentView.removeChildView(tab.view);
      tabs.delete(target); present(); publishNow();
      if (incognito && ![...tabs.values()].some(item=>item.incognito)) forgetIncognito().catch(()=>{});
    });
    contents.on('enter-html-full-screen', () => {
      tab.fullscreen = true;
      if (mount) { tab.wasFullscreen = mount.window.isFullScreen(); mount.window.setFullScreen(true); }
      present();
    });
    contents.on('leave-html-full-screen', () => {
      tab.fullscreen = false;
      if (mount && !tab.wasFullscreen) mount.window.setFullScreen(false);
      present();
    });
    contents.on('before-input-event', (event, input) => {
      if (!['keyDown','rawKeyDown'].includes(input.type)) return;
      const key = input.key.toLowerCase(), modifier = input.control || input.meta;
      if (key === 'escape' && tab.fullscreen) {
        event.preventDefault();
        contents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()').catch(()=>{});
        return;
      }
      if(input.control&&input.alt&&!input.meta&&input.key.length===1&&!/^[a-z0-9]$/i.test(input.key))return;
      const inputEvent={key:input.key,code:input.code,ctrlKey:input.control,metaKey:input.meta,shiftKey:input.shift,altKey:input.alt};
      const entry=CommandRegistry.match(inputEvent,{native:true,browser:true,tabs:true,chat:true,chats:true,attention:true,composer:true,sidebar:true,desktop:true,find:true});
      if(entry&&mount&&!mount.window.isDestroyed()){
        event.preventDefault();mount.window.webContents.focus();
        mount.window.webContents.send('vellum:browser-event',{type:'command',input:inputEvent});
      }
    });
    contents.on('input-event', (_event, input) => {
      if (['mouseDown','mouseUp','keyDown','rawKeyDown','touchStart','touchEnd','gestureTap'].includes(input.type)) tab.gestureAt = Date.now();
    });
    contents.setWindowOpenHandler(details => {
      try { webURL(details.url || 'about:blank'); } catch { return {action:'deny'}; }
      // Like any browser: what a click asked for opens. A page opening windows on its
      // own needs the site's pop-up permission.
      const asked = agentAction || Date.now() - (tab.gestureAt || 0) < 5000;
      if (!asked && permissionFor(contents.getURL(), 'popups') !== 'allow') return {action:'deny'};
      // A sized pop-up (Google, GitHub and Apple sign-in) must stay connected to the page
      // that opened it, or the sign-in can never report back.
      if (details.disposition === 'new-window' && !agentAction) {
        return popups.size >= 6 ? {action:'deny'} : {action:'allow', createWindow:options => openPopup(options, details.url, incognito)};
      }
      openTab(details, incognito).catch(() => {});
      return {action:'deny'};
    });
    contents.on('will-prevent-unload', event => {
      // Electron otherwise cancels the navigation silently: the click looks dead.
      let leave = true;
      if (!agentAction && mount && !mount.window.isDestroyed() && mount.visible && target === active) {
        leave = dialog.showMessageBoxSync(mount.window, {type:'question', message:'Leave this page?',
          detail:'Changes you made may not be saved.', buttons:['Leave','Stay'], defaultId:0, cancelId:1}) === 0;
      }
      if (leave) event.preventDefault();
    });
    contents.on('render-process-gone', (_event, details) => {
      if (['clean-exit','launch-failed','integrity-failure'].includes(details.reason)) return;
      if (Date.now() - (tab.recoveredAt || 0) < 15000) { tab.error='This page stopped working. Reload it to try again.'; publish(); return; }
      tab.recoveredAt = Date.now();
      setTimeout(() => { if (!contents.isDestroyed()) contents.reload(); }, 300);
    });
    contents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) { tab.error=''; publish(); } });
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      tab.pending='';
      tab.error = code === -105 || code === -137 ? 'This site could not be found. Check the address.'
        : code === -106 ? 'You are offline. Check your connection and reload.'
        : code === -102 ? 'This site refused to connect.' : 'This page could not load (' + (description || code) + ').';
      publish();
    });
    for (const name of ['did-start-loading','did-stop-loading','did-navigate','did-navigate-in-page','page-title-updated']) contents.on(name, publish);
    contents.on('context-menu', (_event, info) => {
      const items = info.isEditable ? [{role:'cut'}, {role:'copy'}, {role:'paste'}, {role:'selectAll'}]
        : info.selectionText ? [{role:'copy'}, {role:'selectAll'}] : [{label:'Back',click:()=>sendShortcut('back')},{label:'Reload',click:()=>sendShortcut('reload')}];
      Menu.buildFromTemplate(items).popup({window:tab.parent || ownerWindow()});
    });
    await contents.loadURL('about:blank');
    present(); publishNow();
    return {target_id:target};
  }
  // Small site icons for the tab strip, read through the tab's own session.
  async function loadFavicon(tab, icons) {
    const page=tab.view.webContents,url=(icons||[]).find(icon=>/^https?:/.test(icon));
    const origin=tab.iconOrigin;
    if(!url||tab.background||page.isDestroyed())return;
    try {
      const response=await page.session.fetch(url),type=response.headers.get('content-type')||'';
      const bytes=Buffer.from(await response.arrayBuffer());
      if(!response.ok||!/^image\/[\w.+-]+/.test(type)||!bytes.length||bytes.length>65536||tab.iconOrigin!==origin)return;
      tab.favicon='data:'+type.split(';')[0]+';base64,'+bytes.toString('base64');publish();
    } catch {}
  }
  async function forgetIncognito() {
    const browserSession=incognitoSession();
    for (const window of [...popups]) if (!window.isDestroyed() && window.webContents.session===browserSession) window.destroy();
    await Promise.allSettled([browserSession.clearStorageData(),browserSession.clearCache(),browserSession.clearAuthCache?.()]);
  }
  function configureSession(browserSession = activeSession(), incognito = false) {
    browserSession.setPermissionCheckHandler((contents, permission) => {
      if (!guest(contents)) return false;
      if (['fullscreen','clipboard-sanitized-write'].includes(permission)) return true;
      // Embedded sign-in frames ask for this to see the session they just created.
      if (['storage-access','top-level-storage-access'].includes(permission)) return profile.site_defaults.third_party_cookies !== 'block';
      const key = {geolocation:'location', media:'camera', notifications:'notifications'}[permission];
      return key && permissionFor(contents.getURL(), key) === 'allow';
    });
    browserSession.setPermissionRequestHandler(async (contents, permission, callback, details) => {
      if (!guest(contents)) return callback(false);
      if (['fullscreen','clipboard-sanitized-write'].includes(permission)) return callback(true);
      if (['storage-access','top-level-storage-access'].includes(permission)) return callback(profile.site_defaults.third_party_cookies !== 'block');
      const keys = permission === 'media' ? (details.mediaTypes || []).map(type=>type === 'audio' ? 'microphone' : 'camera')
        : [{geolocation:'location',notifications:'notifications',clipboard:'clipboard'}[permission]];
      if (!keys.length || keys.some(key => !key || permissionFor(contents.getURL(), key) === 'block')) return callback(false);
      if (keys.every(key=>permissionFor(contents.getURL(), key) === 'allow')) return callback(true);
      try {
        const answer = await dialog.showMessageBox(ownerWindow(), {type:'question', title:'Website permission',
          message:`Allow ${new URL(contents.getURL()).hostname} to use ${keys.join(' and ')}?`,
          buttons:['Do not allow','Allow'],defaultId:0,cancelId:0});
        callback(answer.response === 1);
      } catch { callback(false); }
    });
    // Inspecting every request and response slows every page, so only do it for a profile that blocks something.
    const blocks = [profile.site_defaults, ...profile.site_rules.map(rule => rule.permissions || {})].some(rules => rules.images === 'block' || rules.javascript === 'block');
    if (!blocks) {
      browserSession.webRequest.onBeforeRequest(null);
      browserSession.webRequest.onHeadersReceived(null);
    } else {
    browserSession.webRequest.onBeforeRequest((details, callback) => callback({cancel:
      details.resourceType === 'image' && permissionFor(details.url, 'images') === 'block'}));
    browserSession.webRequest.onHeadersReceived((details,callback)=>{
      const directives=[];
      if (permissionFor(details.url,'javascript')==='block') directives.push("script-src 'none'");
      if (permissionFor(details.url,'images')==='block') directives.push("img-src 'none'");
      const headers={...details.responseHeaders};
      if (directives.length) headers['Content-Security-Policy']=[...(headers['Content-Security-Policy'] || []),directives.join('; ')];
      callback({responseHeaders:headers});
    });
    }
    browserSession.removeAllListeners('will-download');
    // Incognito downloads ask where to save and leave no record.
    if (incognito) return;
    browserSession.on('will-download', (event, item, contents) => {
      const tab = owned(contents);
      if (!tab) { event.preventDefault(); return; }
      const rule = profile.site_rules.find(rule=>rule.origin === new URL(contents.getURL()).origin);
      if ((agentAction || Date.now() - agentActed < 5000) && (rule?.downloads || preferences.agent_downloads) === 'block') { event.preventDefault(); return; }
      const id = randomUUID();
      const directory = path.join(profilePath(root, profile.id), 'staging-downloads', id);
      const filename = path.basename(item.getFilename()).replace(/[<>:"|?*\x00-\x1f]/g, '_') || 'download';
      require('node:fs').mkdirSync(directory, {recursive:true});
      const destination = path.join(directory, filename);
      item.setSavePath(destination); item.pause();
      const record = {id, profile_id:profile.id, name:filename, item, path:destination, target_id:contents.getOrCreateDevToolsTargetId(), state:'paused',received_bytes:0,total_bytes:0,paused:true};
      downloads.set(id, record);
      const update=()=>{try{record.received_bytes=Math.max(0,item.getReceivedBytes?.()||0);record.total_bytes=Math.max(0,item.getTotalBytes?.()||0);record.paused=!!item.isPaused?.();}catch{}};
      update();item.on('updated',(_event,state)=>{record.state=state;update();});
      item.on('done', (_event,state)=>{record.state=state;update();record.paused=false;});
    });
  }
  async function close() {
    for (const window of [...popups]) if (!window.isDestroyed()) window.destroy();
    for (const record of downloads.values()) {
      if (!['completed','cancelled','interrupted'].includes(record.state)) record.item.cancel();
    }
    for (const tab of [...tabs.values()]) {
      if (tab.parent && !tab.parent.isDestroyed()) tab.parent.contentView.removeChildView(tab.view);
      tab.view.webContents.close();
    }
    tabs.clear(); active=''; selection=''; control='closed'; humanInput=false;
  }
  // Until a page names itself, Chromium uses its whole address as the title.
  function pageTitle(page) {
    const title=page.getTitle(),url=page.getURL();
    if(!title||!/^https?:/.test(url)||!url.replace(/^https?:\/\/(www\.)?/,'').startsWith(title.replace(/^https?:\/\/(www\.)?/,'')))return title;
    const host=new URL(url).hostname;
    return title.length>host.length?host:title;
  }
  async function saveScreenshot(page) {
    const image=await page.capturePage();
    if(image.isEmpty())throw new Error('The screenshot could not be taken.');
    let name='page';try{name=new URL(page.getURL()).hostname||name;}catch{}
    const choice=await dialog.showSaveDialog(ownerWindow(),{title:'Save screenshot',defaultPath:path.join(electron.app.getPath('pictures'),name+'.png'),filters:[{name:'PNG image',extensions:['png']}]});
    if(choice.canceled||!choice.filePath)return {saved:false};
    await fs.writeFile(choice.filePath,image.toPNG());
    return {saved:true};
  }
  // The person's own navigation. It goes straight to the page instead of through
  // the agent's automation connection, so it never waits for the agent.
  async function controlTabs(data) {
    let result={};
    if(data.action==='new_tab') {
      if(!profile)throw new Error('Open the browser first.');
      const incognito=data.incognito===true,url=data.url?webURL(String(data.url)):'';
      if(incognito)configureSession(incognitoSession(),true);
      const {target_id}=await create(false,false,{incognito,url,chosen:true});
      if(url)tabs.get(target_id)?.view.webContents.loadURL(url).catch(()=>{});
      result={target_id};
    } else {
      const tab=tabs.get(data.target_id);
      if(!tab||tab.background||tab.view.webContents.isDestroyed())throw new Error('This embedded tab is closed.');
      if(data.action==='select_tab')active=selection=data.target_id;
      else {
        if(visibleTabs().length<2)throw new Error('The last tab closes the browser.');
        const url=tab.view.webContents.getURL();
        if(!tab.incognito&&/^https?:/.test(url))closedPages.push(url);
        if(active===data.target_id)active=selection=neighbour(data.target_id);
        present();
        tab.view.webContents.close();
      }
    }
    if(control==='agent'&&!agentAction)humanInput=true;
    present();publishNow();
    return result;
  }
  // Runs in a browser the person has; see browser-signin.cjs.
  async function googleSignIn(data) {
    if(data.action==='sign_in_check')return {browser:SignIn.findSignInBrowser()?.name||''};
    if(data.action==='sign_in_done'){await signIn?.finish();return {};}
    if(data.action==='sign_in_cancel'){signIn?.cancel();return {};}
    if(data.action!=='sign_in')throw new Error('Unsupported browser control.');
    if(!profile)throw new Error('Open the browser first.');
    if(signIn)throw new Error('A sign-in window is already open.');
    const browser=SignIn.findSignInBrowser();
    if(!browser)throw new Error('Install Chrome, Edge or Brave to sign in to Google.');
    const page=tabs.get(data.target_id)?.view.webContents;
    const from=page&&!page.isDestroyed()?page.getURL():'';
    try {
      signIn=SignIn.startSignIn({browser,directory:path.join(path.dirname(profilePath(root,profile.id)),'signin-'+browser.name.toLowerCase()),
        url:'https://accounts.google.com/ServiceLogin?continue='+encodeURIComponent('https://www.google.com/'),target:activeSession()});
      const result=await signIn.result;
      // The page that sent a sign-in pop-up reloads itself; a refused sign-in page moves on.
      if(!result.cancelled&&page&&!page.isDestroyed()&&SignIn.signInBlocked(from))page.loadURL(SignIn.signInReturn(from)).catch(()=>{});
      else if(!result.cancelled&&page&&!page.isDestroyed())page.reload();
      return result;
    } finally { signIn=null; }
  }
  function movePage(tab,data) {
    const page=tab.view.webContents;
    if(data.action==='navigate') {
      const url=webURL(String(data.url||''));
      tab.error='';
      if(!tab.ready&&url!=='about:blank')tab.pending=url;
      page.loadURL(url).catch(()=>{}); // did-fail-load reports the reason
    } else if(data.action==='back') { if(page.navigationHistory.canGoBack())page.navigationHistory.goBack(); }
    else if(data.action==='forward') { if(page.navigationHistory.canGoForward())page.navigationHistory.goForward(); }
    else if(data.action==='reload') { if(data.ignore_cache===true)page.reloadIgnoringCache(); else page.reload(); }
    else if(data.action==='stop')page.stop();
    else throw new Error('Unsupported browser control.');
  }
  function navigateTab(data) {
    if(['new_tab','select_tab','close_tab'].includes(data.action))return controlTabs(data);
    if(String(data.action).startsWith('sign_in'))return googleSignIn(data);
    const page=tabs.get(data.target_id)?.view.webContents;
    if(!page||page.isDestroyed())throw new Error('This embedded tab is closed.');
    if(data.action==='screenshot')return saveScreenshot(page);
    if(['find','zoom','print'].includes(data.action))return commands.page_tool({target_id:data.target_id,kind:data.action,text:data.text,find_next:data.find_next,forward:data.forward,factor:data.zoom_factor});
    movePage(tabs.get(data.target_id),data);
    if(control==='agent'&&!agentAction)humanInput=true;
    publish();
    return {};
  }
  const commands = {
    async open(data) {
      if (!Array.isArray(data.preferences?.profiles)) throw new Error('Invalid browser preferences.');
      preferences = data.preferences;
      const next = preferences.profiles.find(item=>item.id === preferences.active_profile_id);
      if (!next) throw new Error('Unknown browser profile.');
      profilePath(root,next.id);
      if (profile?.id !== next.id) await close();
      profile = next; configureSession();
      if (![...tabs.values()].some(tab=>!tab.incognito) && !data.background) await create();
      return {cdp_endpoint:cdpEndpoint, control, ...await commands.status()};
    },
    async create(data) { return create(data.background === true); },
    async close() { await close(); return {}; },
    async activate(data) {
      if (data.target_id && !tabs.has(data.target_id)) throw new Error('This embedded tab is closed.');
      const before=active;
      if(!selection&&!isIncognito(active))active=data.target_id;
      control=data.control;
      if (data.preferences) preferences=data.preferences;
      await Promise.all([...tabs.values()].map(tab=>applyCursor(tab).catch(()=>{})));
      if (control !== 'agent') for (const tab of tabs.values()) tab.view.webContents?.send('vellum:browser-pointer', null);
      present(); if(active!==before)publishNow();
      return {};
    },
    async status() {
      const tab=tabs.get(active), bounds=tab?.view.getBounds();
      const result={active_target_id:isIncognito(active)?'':active,selected_target_id:isIncognito(selection)?'':selection,closed_urls:closedPages.splice(0),zoom_factor:tab?.view.webContents?.getZoomFactor?.()||1,tabs:tabState().filter(tab=>!tab.incognito),
        human_input:humanInput, viewport:bounds && bounds.width>=240 && bounds.height>=160 ? {width:bounds.width,height:bounds.height} : null,
        downloads:[...downloads.values()].filter(item=>item.profile_id===profile?.id).map(({id,name,target_id,received_bytes,total_bytes,paused})=>({id,name,target_id,received_bytes,total_bytes,paused}))};
      humanInput=false; selection=''; return result;
    },
    // The backend's own navigation, for tabs it has not attached automation to.
    async page(data) {
      const page=tabs.get(data.target_id)?.view.webContents;
      if(!page||page.isDestroyed())throw new Error('This embedded tab is closed.');
      if(data.action==='close')page.close();
      else movePage(tabs.get(data.target_id),data);
      return {};
    },
    async activity(data) { agentAction=data.active === true; agentActed=Date.now(); return {}; },
    // A small JPEG of a tab for the chat's step previews; never brings it forward.
    async preview(data) { return {preview:await captureTabPreview(tabs.get(data.target_id))}; },
    async pointer(data) {
      const tab=tabs.get(data.target_id);
      if (!tab) throw new Error('The embedded tab changed.');
      tab.view.webContents?.send('vellum:browser-pointer', {...data.pointer, preferences:data.preferences}); return {};
    },
    async clear(data) {
      const identity = data.profile_id;
      const browserSession = session.fromPath(profilePath(root,identity));
      if (data.data_types.includes('cache')) await browserSession.clearCache();
      if (data.data_types.includes('cookies')) await browserSession.clearStorageData({storages:['cookies','localstorage','indexdb','serviceworkers','cachestorage']});
      return {};
    },
    async find(data) {
      const tab=tabs.get(data.target_id),text=String(data.text||'');
      if(!tab||tab.view.webContents.isDestroyed()||text.length>10000)throw new Error('Find is unavailable for this tab.');
      if(text)tab.view.webContents.findInPage(text,{findNext:!!data.find_next,forward:data.forward!==false});
      else tab.view.webContents.stopFindInPage('clearSelection');
      return {};
    },
    async page_tool(data) {
      const tab=tabs.get(data.target_id);
      if (!tab || tab.view.webContents.isDestroyed()) throw new Error('The embedded tab changed.');
      const page=tab.view.webContents;
      if(data.kind==='find') {
        if(typeof data.text!=='string'||data.text.length>10000)throw new Error('Invalid find text.');
        if(data.text)page.findInPage(data.text,{forward:data.forward!==false,findNext:data.find_next===true});
        else page.stopFindInPage('clearSelection');
      }else if(data.kind==='zoom') {
        if(!Number.isFinite(data.factor)||data.factor<0.25||data.factor>3)throw new Error('Invalid zoom.');
        page.setZoomFactor(data.factor);
      }else if(data.kind==='print')page.print({silent:false});
      else throw new Error('Unsupported browser control.');
      return {};
    },
    async reveal_download(data) {
      if(!downloads.has(data.download_id)||typeof data.path!=='string'||!path.isAbsolute(data.path)||(await fs.stat(data.path)).isFile()!==true)throw new Error('Download is unavailable.');
      electron.shell.showItemInFolder(data.path);return {};
    },
    async download_pause(data) {const item=downloads.get(data.download_id);if(!item)throw new Error('Download is unavailable.');item.item.pause();item.paused=true;return {};},
    async download_resume(data) { const item=downloads.get(data.download_id); if (!item) throw new Error('Download is unavailable.'); item.item.resume();item.paused=false; return {}; },
    async download_cancel(data) { downloads.get(data.download_id)?.item.cancel(); return {}; },
    async download_status(data) { const item=downloads.get(data.download_id); if (!item) throw new Error('Download is unavailable.'); return {state:item.state,path:item.path}; },
  };
  ipcMain.on('vellum:browser-human-input', event => {
    if (owned(event.sender) && !agentAction) humanInput=true;
  });
  const server=http.createServer(async (req,res)=>{
    const received=Buffer.from(req.headers.authorization || '');
    const expected=Buffer.from('Bearer '+token);
    if (req.method !== 'POST' || req.url !== '/browser' || req.headers.origin || received.length !== expected.length || !timingSafeEqual(received,expected)) {
      res.writeHead(403).end(); return;
    }
    try {
      const chunks=[];let size=0;
      for await (const chunk of req) { size+=chunk.length; if (size>4000000) throw new Error('Browser command is too large.'); chunks.push(chunk); }
      const data=JSON.parse(Buffer.concat(chunks));
      if (!Object.hasOwn(commands,data.operation)) throw new Error('Unknown browser command.');
      const result=await commands[data.operation](data);
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(result));
    } catch { res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({error:'The embedded browser command could not complete.'})); }
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const descriptor={version:1, endpoint:'http://127.0.0.1:'+server.address().port, token};
  const descriptorPath=path.join(root,'.desktop-runtime/browser-bridge.json');
  await fs.mkdir(path.dirname(descriptorPath),{recursive:true});
  await fs.writeFile(descriptorPath,JSON.stringify(descriptor),{mode:0o600});
  return {
    async mount(window, data) {
      // Read only, via the existing trusted-workspace IPC guard. Never select,
      // navigate or mount a page just to show its tab preview.
      if (data.preview_only === true) {
        // A live hover preview asks for fresh frames (max_age_ms down to 100 ms) so video keeps playing.
        const maxAgeMs=Number.isFinite(data.max_age_ms)?Math.min(2000,Math.max(100,data.max_age_ms)):2000;
        return {preview:await captureTabPreview(tabs.get(data.target_id),{maxAgeMs})};
      }
      if (data.focus_chrome === true) { window.webContents.focus(); return; }
      // The still is cosmetic. Chromium cannot capture a hidden or unpainted view
      // (UnknownVizError); that must never stop the view being hidden or moved.
      const captureStill=async page=>{
        const key=active+' '+(page&&!page.isDestroyed()?page.getURL():'');
        if (stillFor!==key) still='';
        if (!page || page.isDestroyed() || still || !tabs.get(active)?.ready) return;
        try { const image=await page.capturePage(undefined,{stayHidden:true}); if (!image.isEmpty()) { still=image.toDataURL(); stillFor=key; } } catch {}
      };
      if (data.prepare_only === true) {
        await captureStill(tabs.get(active)?.view.webContents);
        return {still};
      }
      if (data.visible === false) {
        if (data.snapshot) await captureStill(tabs.get(active)?.view.webContents);
        mount={window,visible:false};present();return {still:data.snapshot ? still : ''};
      }
      // The selected tab is decided by the click that chose it, never by a redraw.
      if (!tabs.has(active)) active=data.target_id;
      if (!tabs.has(active)) throw new Error('This embedded tab is closed.');
      const rect=data.bounds;
      if (!rect || !['x','y','width','height'].every(key=>Number.isFinite(rect[key]))) throw new Error('Invalid browser bounds.');
      const [width,height]=window.getContentSize();
      const zoom=window.webContents.getZoomFactor();
      const x=Math.max(0,Math.round(rect.x*zoom)), y=Math.max(0,Math.round(rect.y*zoom));
      mount={window,visible:true,bounds:{x,y,width:Math.max(1,Math.min(Math.round(rect.width*zoom),width-x)),height:Math.max(1,Math.min(Math.round(rect.height*zoom),height-y))}};
      still='';present();publish();
    },
    unmount(window) { if(mount?.window===window) {mount=null;present();} },
    navigate(data) { return navigateTab(data); },
    async stop() {
      if(profile&&preferences?.keep_cookies==='until_quit')await activeSession().clearStorageData({storages:['cookies','localstorage','indexdb','serviceworkers','cachestorage']}).catch(()=>{});
      signIn?.cancel();await close();server.close();
      try { const value=JSON.parse(await fs.readFile(descriptorPath,'utf8')); if (value.token===token) await fs.unlink(descriptorPath); } catch {}
    },
    // Close every tab, e.g. when the backend that owned them is replaced.
    async closeTabs() {
      await close();
      if (mount && !mount.window.isDestroyed()) mount.window.webContents.send('vellum:browser-event', {type:'closed'});
    },
    descriptor,
  };
}

async function readDebuggerEndpoint(app) {
  const file=path.join(app.getPath('userData'),'DevToolsActivePort');
  for (let i=0;i<100;i++) {
    try {
      const [port, route]=(await fs.readFile(file,'utf8')).trim().split(/\r?\n/);
      if (/^\d+$/.test(port) && /^\/devtools\/browser\/[a-f0-9-]+$/.test(route)) return `ws://127.0.0.1:${port}${route}`;
    } catch {}
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw new Error('Vellum embedded browser debugging transport did not start.');
}
module.exports={createNativeBrowser,readDebuggerEndpoint,profilePath,webURL};
