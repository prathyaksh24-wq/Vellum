(function () {
  // Bots' connected apps, through the person's own Composio account (backend: agent/bots/apps.py). Kept apart from
  // Vellum's Plugins: one shared copy here, which the Plugins window, the bot panels and the Access card all read.
  var client = window.VellumApi.client;
  var state = { loaded: false, loading: false, keySaved: false, apps: [], error: "" };
  var listeners = [];
  var tell = function () { listeners.slice().forEach(function (fn) { fn(state); }); };
  var set = function (view) {
    state = { loaded: true, loading: false, keySaved: !!view.keySaved, apps: view.apps || [], error: view.error || "" };
    tell();
    return state;
  };
  var fail = function (err) {
    state = Object.assign({}, state, { loaded: true, loading: false, error: message(err) });
    tell();
    throw err;
  };
  var message = function (err) {
    var detail = err && (err.detail || (err.body && err.body.detail));
    return String((detail && detail.message) || (err && err.message) || err || "Something went wrong.");
  };
  var api = window.VellumApi.botApps = {
    overview: function (fresh) { return client.request("/api/bot-apps" + (fresh ? "?fresh=true" : "")); },
    saveKey: function (key) { return client.request("/api/bot-apps/key", client.jsonOptions("PUT", { key: key })); },
    forgetKey: function () { return client.request("/api/bot-apps/key", { method: "DELETE" }); },
    connect: function (slug) { return client.request("/api/bot-apps/" + encodeURIComponent(slug) + "/connect", client.jsonOptions("POST", {})); },
    status: function (slug) { return client.request("/api/bot-apps/" + encodeURIComponent(slug) + "/status"); },
    disconnect: function (slug) { return client.request("/api/bot-apps/" + encodeURIComponent(slug), { method: "DELETE" }); },
  };
  window.VellumBotApps = {
    message: message,
    read: function () { return state; },
    subscribe: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
    load: function (fresh) {
      if (state.loading && !fresh) return Promise.resolve(state);
      if (state.loaded && !fresh) return Promise.resolve(state);
      state = Object.assign({}, state, { loading: true }); tell();
      return api.overview(fresh).then(set, fail);
    },
    saveKey: function (key) { return api.saveKey(key).then(set); },
    forgetKey: function () { return api.forgetKey().then(set); },
    connect: function (slug) { return api.connect(slug); },
    // Waits for Composio to report the app connected, up to ten minutes; resolves with the app, or null.
    watch: function (slug, isLive) {
      var until = Date.now() + 600000;
      var step = function () {
        if (isLive && !isLive()) return Promise.resolve(null);
        return new Promise(function (r) { setTimeout(r, 2000); })
          .then(function () { return api.status(slug).catch(function () { return null; }); })
          .then(function (app) {
            if (app && app.connected) return window.VellumBotApps.load(true).then(function () { return app; });
            return Date.now() < until ? step() : null;
          });
      };
      return step();
    },
    disconnect: function (slug) { return api.disconnect(slug).then(function () { return window.VellumBotApps.load(true); }); },
    connected: function () { return state.apps.filter(function (a) { return a.connected; }); },
    // The apps one bot uses: none while its Connected apps switch is off, else every connected app or its appsOnly list.
    enabled: function (settings, connected) {
      if (!settings || !settings.apps) return [];
      var only = Array.isArray(settings.appsOnly) ? settings.appsOnly : null;
      return connected.filter(function (slug) { return !only || only.indexOf(slug) >= 0; });
    },
    // OpenMausBot's appSwitchPatch: one app on or off for one bot.
    switchPatch: function (settings, connected, slug, on) {
      var now = window.VellumBotApps.enabled(settings, connected);
      var next = on ? now.concat(now.indexOf(slug) >= 0 ? [] : [slug]) : now.filter(function (s) { return s !== slug; });
      if (!next.length) return { apps: false, appsOnly: null };
      if (next.length === connected.length) return { apps: true, appsOnly: null };
      return { apps: true, appsOnly: next };
    },
    open: function () { window.dispatchEvent(new CustomEvent("vellum-bots-open-apps")); },
  };
})();
