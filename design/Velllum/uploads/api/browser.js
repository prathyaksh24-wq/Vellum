(function () {
  var client = window.VellumApi.client;
  window.VellumApi.browser = {
    engines: [
      {id:'google', name:'Google', wallpaper:'google.png', icon:'google.ico'},
      {id:'brave', name:'Brave', wallpaper:'brave.png', icon:'brave.svg', mask:true},
      {id:'duckduckgo', name:'DuckDuckGo', wallpaper:'duckduckgo.png', icon:'duckduckgo-logo.png'},
      {id:'startpage', name:'Startpage', wallpaper:'startpage.png', icon:'startpage.svg', mask:true},
      {id:'searxng', name:'SearXNG', wallpaper:'searxng.png', icon:'searxng.svg', mask:true},
    ],
    defaultPreferences: {search_engine:'google', searxng_url:'', suggestions_enabled:true, shortcuts:[
      {id:'github', name:'GitHub', url:'https://github.com/'},
      {id:'wikipedia', name:'Wikipedia', url:'https://www.wikipedia.org/'},
      {id:'youtube', name:'YouTube', url:'https://www.youtube.com/'},
    ]},
    searchUrl: function (query, preferences) {
      var selected = preferences || this.defaultPreferences;
      var endpoints = {google:'https://www.google.com/search?q=', brave:'https://search.brave.com/search?q=',
        duckduckgo:'https://duckduckgo.com/?q=', startpage:'https://www.startpage.com/sp/search?query='};
      var endpoint = endpoints[selected.search_engine] || endpoints.google;
      if (selected.search_engine === 'searxng') {
        var instance = String(selected.searxng_url || '').trim();
        if (!instance) throw new Error('Set a SearXNG instance URL before searching.');
        var parsed = new URL(instance);
        if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
          throw new Error('Enter an http or https SearXNG instance URL without credentials, a query or fragment.');
        }
        endpoint = instance.replace(/\/+$/, '') + '/search?q=';
      }
      return endpoint + encodeURIComponent(String(query || '').trim());
    },
    // Address-bar engine shortcuts: "@brave cats" searches Brave once, whatever the default.
    engineKeywords: {google:'google', g:'google', brave:'brave', b:'brave', duckduckgo:'duckduckgo', ddg:'duckduckgo', d:'duckduckgo',
      startpage:'startpage', s:'startpage', searxng:'searxng', searx:'searxng'},
    engineHomes: {google:'https://www.google.com/', brave:'https://search.brave.com/', duckduckgo:'https://duckduckgo.com/', startpage:'https://www.startpage.com/'},
    engineShortcut: function (input) {
      var match = /^@([a-z]+)(?:\s+([\s\S]*))?$/i.exec(String(input || '').trim());
      var id = match && this.engineKeywords[match[1].toLowerCase()];
      return id ? {engine:id, query:(match[2] || '').trim()} : null;
    },
    addressUrl: function (input, preferences) {
      var value = String(input || '').trim();
      if (!value || /^https?:\/\//i.test(value) || value === 'about:blank') return value;
      var selected = preferences || this.defaultPreferences;
      var shortcut = this.engineShortcut(value);
      if (shortcut) {
        if (shortcut.query) return this.searchUrl(shortcut.query, Object.assign({}, selected, {search_engine:shortcut.engine}));
        if (this.engineHomes[shortcut.engine]) return this.engineHomes[shortcut.engine];
        // SearXNG has no homepage until an instance is set.
        return shortcut.engine === 'searxng' && selected.searxng_url ? String(selected.searxng_url).trim() : '';
      }
      // A search engine's name is a search with the chosen engine ("google" with
      // Brave selected shows Brave results), unless it names the chosen engine.
      var lowered = value.toLowerCase(), named = this.engineKeywords[lowered];
      if (named && lowered.length > 1 && named !== selected.search_engine) return this.searchUrl(value, selected);
      // Exact site names open their destination instead of searching for it.
      var sites = {google:'https://www.google.com/', brave:'https://search.brave.com/', duckduckgo:'https://duckduckgo.com/',
        youtube:'https://www.youtube.com/', reddit:'https://www.reddit.com/', wikipedia:'https://www.wikipedia.org/',
        spotify:'https://open.spotify.com/', x:'https://x.com/', twitter:'https://x.com/'};
      if (Object.prototype.hasOwnProperty.call(sites, lowered)) return sites[lowered];
      var host = value.split(/[/?#]/)[0];
      var local = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?$/i.test(host);
      var website = /^(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?$/i.test(host) || /^\[[a-f0-9:]+\](?::\d+)?$/i.test(host);
      if (!/\s/.test(value) && (local || website)) return (local ? 'http://' : 'https://') + value;
      // Unsupported schemes remain subject to the canonical server validator.
      if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return value;
      return this.searchUrl(value, preferences);
    },
    // The chat on screen (set by the app): the browser lists its tabs, and tabs opened from the panel belong to it.
    chat: '',
    status: function () {
      var chat = window.VellumApi && window.VellumApi.browser && window.VellumApi.browser.chat;
      return client.request('/api/browser/status' + (chat ? '?chat=' + encodeURIComponent(chat) : ''), {cache:'no-store'});
    },
    suggestions: function (query) { return client.request('/api/browser/suggestions?q=' + encodeURIComponent(String(query || '').slice(0,256)), {cache:'no-store'}); },
    // The pages visited last, for the new tab page.
    recentPages: function () { return client.request('/api/browser/suggestions?q=', {cache:'no-store'}); },
    addressSuggestions: function (query, tabs, shortcuts, history, preferences, queries) {
      var value = String(query || '').trim();
      var needle = value.toLowerCase();
      if (value.charAt(0) === '@') {
        // "@" lists the engines; "@brave cats" offers that one search.
        var typed = /^@([a-z]*)\s*([\s\S]*)$/i.exec(value) || ['', '', ''];
        var term = typed[2].trim(), self = this;
        return this.engines.filter(function (engine) {
          var keys = Object.keys(self.engineKeywords).filter(function (key) { return self.engineKeywords[key] === engine.id; });
          return keys.some(function (key) { return key.indexOf(typed[1].toLowerCase()) === 0; });
        }).map(function (engine) {
          var url;
          try { url = term ? self.searchUrl(term, Object.assign({}, preferences || self.defaultPreferences, {search_engine:engine.id})) : self.addressUrl('@' + engine.id, preferences); } catch (_) { return null; }
          return url && {title:term ? 'Search ' + engine.name + ' for ' + term : engine.name + '  ·  @' + engine.id, url:url, kind:'engine', engine:engine.id};
        }).filter(Boolean).slice(0, 5);
      }
      var seen = new Set();
      var items = [];
      (tabs || []).map(function (tab) { return {title:tab.title, url:tab.url, tab_id:tab.id, kind:'tab'}; })
        .concat((history || []).map(function (item) { return {title:item.title, url:item.url, kind:'history'}; }),
          (shortcuts || []).map(function (item) { return {title:item.name, url:item.url, kind:'shortcut'}; }),
          value ? [{title:'Spotify',url:'https://open.spotify.com/',kind:'website'},
            {title:'GitHub',url:'https://github.com/',kind:'website'},
            {title:'YouTube',url:'https://www.youtube.com/',kind:'website'},
            {title:'Wikipedia',url:'https://www.wikipedia.org/',kind:'website'},
            {title:'Reddit',url:'https://www.reddit.com/',kind:'website'},
            {title:'Google',url:'https://www.google.com/',kind:'website'}] : [])
        .forEach(function (item) {
          try { var parsed = new URL(item.url); if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return; } catch (_) { return; }
          if (seen.has(item.url) || needle && !(item.url + ' ' + item.title).toLowerCase().includes(needle)) return;
          seen.add(item.url); items.push(item);
        });
      items = items.slice(0,4);
      if (value) {
        try { items.push({title:value, url:this.searchUrl(value,preferences), kind:'search'}); } catch (_) {}
      }
      (queries || []).forEach(function (text) {
        if (typeof text !== 'string' || !text.trim() || text.length > 256 || text.toLowerCase() === needle) return;
        try {
          var url = this.searchUrl(text,preferences);
          if (!items.some(function (item) { return item.url === url; })) items.push({title:text,url:url,kind:'query'});
        } catch (_) {}
      },this);
      return items.slice(0,8);
    },
    // Merge what the desktop browser just reported into the last known session state.
    applyTabState: function (state, event) {
      // A page on its way is named by its site until it can be shown.
      var pendingTitle = function (live) { try { return live.pending_url ? new URL(live.pending_url).hostname.replace(/^www\./, '') : 'New tab'; } catch (_) { return 'New tab'; } };
      var reported = new Map((event.tabs || []).map(function (tab) { return [tab.target_id, tab]; }));
      var changed = false;
      var tabs = (state.tabs || []).map(function (tab) {
        var live = reported.get(tab.native_target_id);
        if (!live) return tab;
        var title = live.url === 'about:blank' ? pendingTitle(live) : live.title || tab.title;
        var next = {url:live.url, title:title, loading:!!live.loading, error:live.error || '', can_go_back:!!live.can_go_back, can_go_forward:!!live.can_go_forward};
        ['pending_url','favicon'].forEach(function (key) { if (live[key] || tab[key]) next[key] = live[key] || ''; });
        if (Object.keys(next).every(function (key) { return tab[key] === next[key]; })) return tab;
        changed = true;
        return Object.assign({}, tab, next);
      });
      var merged = changed ? Object.assign({}, state, {tabs:tabs}) : state;
      // A report naming the selected tab is the whole tab strip; without one it is only changes.
      if (!state.running || !reported.has(event.active_target_id)) return merged;
      // When scoped to a specific chat, never inject another session's native tabs into this chat's strip.
      var scopedChat = window.VellumApi && window.VellumApi.browser && window.VellumApi.browser.chat;
      if (scopedChat && Array.isArray(state.chats) && state.chats.length > 0) {
        if (!state.chats.includes(scopedChat)) return merged;
        if (state.chats.length > 1) return merged;
      }
      var known = new Map(tabs.map(function (tab) { return [tab.native_target_id, tab]; }));
      tabs = event.tabs.map(function (live, index) {
        var tab = known.get(live.target_id) || {id:live.target_id, native_target_id:live.target_id, incognito:!!live.incognito, pending_url:live.pending_url || '', favicon:live.favicon || '', url:live.url, title:live.url === 'about:blank' ? pendingTitle(live) : live.title || 'New tab', loading:!!live.loading, error:live.error || '', can_go_back:!!live.can_go_back, can_go_forward:!!live.can_go_forward};
        var active = live.target_id === event.active_target_id;
        return tab.active === active && tab.index === index ? tab : Object.assign({}, tab, {active:active, index:index});
      });
      var selected = tabs.find(function (tab) { return tab.active; });
      if (merged.active_tab_id === selected.id && merged.native_target_id === selected.native_target_id && tabs.length === merged.tabs.length && tabs.every(function (tab, index) { return tab === merged.tabs[index]; })) return merged;
      return Object.assign({}, merged, {tabs:tabs, active_tab_id:selected.id, native_target_id:selected.native_target_id});
    },
    frame: function () { return client.request('/api/browser/frame', {cache:'no-store'}); },
    viewport: function (rect) {
      // Preserve the panel's aspect ratio within the transport's bounded viewport.
      var scale = Math.min(1, 1920 / rect.width, 1080 / rect.height);
      // The screen's pixel density goes along, so the page is captured at real pixels and text stays sharp.
      var density = Math.min(3, Math.max(1, Math.round((window.devicePixelRatio || 1) / scale * 100) / 100));
      return {width:Math.max(240, Math.round(rect.width * scale)), height:Math.max(160, Math.round(rect.height * scale)), scale:density};
    },
    stream: function (onFrame, onError) {
      var url = new URL(client.backendBase() + '/api/browser/stream');
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      var socket = new WebSocket(url.href);
      socket.onmessage = function (event) {
        try {
          var frame = JSON.parse(event.data);
          if (frame.error) onError(new Error(frame.error));
          else onFrame(frame);
        } catch (_) { onError(new Error('The browser sent an invalid frame.')); }
      };
      socket.onerror = function () { onError(new Error('The live browser view disconnected.')); };
      socket.onclose = function () { onError(new Error('The live browser view disconnected.')); };
      return function () { socket.onclose = null; socket.onerror = null; socket.close(); };
    },
    control: function (arguments_, context) {
      var chat = window.VellumApi.browser.chat;
      if (chat && arguments_ && !arguments_.chat && /^(open|new_tab|reopen_tab|navigate)$/.test(arguments_.operation || '')) arguments_ = Object.assign({}, arguments_, {chat:chat});
      return window.VellumApi.appActions.dispatch(
        {action_id:'browser.session.control', action_version:'1', arguments:arguments_},
        Object.assign({source:'ui'}, context || {}, {source:'ui'}),
      ).then(function (receipt) {
        if (receipt.status !== 'applied') throw new Error(receipt.message || 'Browser action failed.');
        return receipt;
      });
    },
    settings: function () { return client.request('/api/browser/settings'); },
    isOwnPage: function (url) {
      // href="#" and other addresses on this origin are the Vellum window, not a site to browse.
      try { return new URL(url, window.location.href).origin === window.location.origin; }
      catch (_) { return false; }
    },
    linkDestination: function (url, preferences) {
      var target = new URL(url);
      if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Open an http or https website.');
      var local = ['localhost','127.0.0.1','[::1]'].includes(target.hostname.toLowerCase());
      // The desktop app never hands a local address to another browser, so it would open nowhere.
      if (local && window.VellumDesktop && window.VellumDesktop.browser) return 'vellum';
      return (preferences || {})[local ? 'local_link_destination' : 'web_link_destination'] || 'default';
    },
    point: function (rect, frame, clientX, clientY) {
      var scale = Math.min(rect.width / frame.width, rect.height / frame.height);
      var x = (clientX - rect.left - (rect.width - frame.width * scale) / 2) / scale;
      var y = (clientY - rect.top - (rect.height - frame.height * scale) / 2) / scale;
      if (x < 0 || y < 0 || x >= frame.width || y >= frame.height) return null;
      return {x:x, y:y};
    },
  };
})();
