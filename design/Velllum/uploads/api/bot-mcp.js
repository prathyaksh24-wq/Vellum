(function () {
  // Bots' own MCP servers (backend: agent/bots/mcp_servers.py), apart from Vellum's own connectors. One shared copy,
  // which the Apps window's MCP servers view and every bot's Access list read.
  var client = window.VellumApi.client;
  var state = { loaded: false, loading: false, servers: [], error: "" };
  var listeners = [];
  var tell = function () { listeners.slice().forEach(function (fn) { fn(state); }); };
  var message = function (err) {
    var detail = err && (err.detail || (err.body && err.body.detail));
    return String((detail && detail.message) || (err && err.message) || err || "Something went wrong.");
  };
  var one = function (name) { return "/api/bot-mcp/" + encodeURIComponent(name); };
  var api = window.VellumApi.botMcp = {
    list: function () { return client.request("/api/bot-mcp", { cache: "no-store" }); },
    add: function (server) { return client.request("/api/bot-mcp", client.jsonOptions("POST", server)); },
    edit: function (name, server) { return client.request(one(name), client.jsonOptions("PUT", server)); },
    setEnabled: function (name, enabled) { return client.request(one(name), client.jsonOptions("PATCH", { enabled: enabled })); },
    test: function (name) { return client.request(one(name) + "/test", client.jsonOptions("POST", {})); },
    remove: function (name) { return client.request(one(name), { method: "DELETE" }); },
    signIn: function (name) { return client.request(one(name) + "/sign-in", client.jsonOptions("POST", {})); },
    signInStatus: function (name) { return client.request(one(name) + "/sign-in", { cache: "no-store" }); },
    signOut: function (name) { return client.request(one(name) + "/sign-out", client.jsonOptions("POST", {})); },
  };
  var put = function (server, old) {
    var name = (old || server.name).toLowerCase();
    var rest = state.servers.filter(function (s) { return s.name.toLowerCase() !== name; });
    state = Object.assign({}, state, { servers: rest.concat([server]) });
    tell();
    return server;
  };
  // A call that changes one server, then the list once more so a failed test's message shows on its row.
  var after = function (promise, old) {
    return promise.then(function (res) { return put(res.server, old); }, function (err) {
      return window.VellumBotMcp.load(true).then(function () { throw err; }, function () { throw err; });
    });
  };
  window.VellumBotMcp = {
    message: message,
    read: function () { return state; },
    subscribe: function (fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; },
    load: function (fresh) {
      if (state.loaded && !fresh) return Promise.resolve(state);
      state = Object.assign({}, state, { loading: true }); tell();
      return api.list().then(function (res) {
        state = { loaded: true, loading: false, servers: res.servers || [], error: "" }; tell(); return state;
      }, function (err) {
        state = Object.assign({}, state, { loaded: true, loading: false, error: message(err) }); tell(); throw err;
      });
    },
    add: function (server) { return after(api.add(server)); },
    edit: function (name, server) { return after(api.edit(name, server), name); },
    setEnabled: function (name, enabled) { return after(api.setEnabled(name, enabled), name); },
    test: function (name) { return after(api.test(name), name); },
    remove: function (name) {
      return api.remove(name).then(function () {
        state = Object.assign({}, state, { servers: state.servers.filter(function (s) { return s.name !== name; }) }); tell();
      });
    },
    // Opens the server's sign-in page (the backend opens the browser; the app opens it when it couldn't), then waits up
    // to ten minutes for it to come back. Resolves with the final status.
    signIn: function (name, onWaiting, isLive) {
      return api.signIn(name).then(function (start) {
        if (start.url && !start.opened) window.open(start.url, "_blank", "noopener,noreferrer");
        if (onWaiting && start.url) onWaiting(start.url);
        var until = Date.now() + 600000;
        var step = function (status) {
          if (status.status === "done" || status.status === "failed") {
            return window.VellumBotMcp.load(true).then(function () { return status; }, function () { return status; });
          }
          if ((isLive && !isLive()) || Date.now() > until) return Promise.resolve({ status: "failed", error: "Sign-in didn't finish. Try again." });
          return new Promise(function (r) { setTimeout(r, 1500); })
            .then(function () { return api.signInStatus(name).catch(function () { return { status: "waiting" }; }); })
            .then(step);
        };
        return step(start);
      });
    },
    signOut: function (name) { return after(api.signOut(name), name); },
    ready: function () { return state.servers.filter(function (s) { return s.enabled && s.tools && s.tools.length; }); },
    // OpenMausBot's mcpServersForBot: every enabled server, or the bot's own list of them.
    enabled: function (settings) {
      var own = settings && Array.isArray(settings.mcpServers) ? settings.mcpServers.map(function (n) { return n.toLowerCase(); }) : null;
      return window.VellumBotMcp.ready().filter(function (s) { return !own || own.indexOf(s.name.toLowerCase()) >= 0; }).map(function (s) { return s.name; });
    },
    // OpenMausBot's mcpSwitch: an absent list means every enabled server, so the first flip starts from those.
    switchPatch: function (settings, name, on) {
      var now = window.VellumBotMcp.enabled(settings);
      var next = on ? now.concat(now.indexOf(name) >= 0 ? [] : [name]) : now.filter(function (n) { return n !== name; });
      return { mcpServers: next };
    },
    open: function () { window.dispatchEvent(new CustomEvent("vellum-bots-open-apps", { detail: { view: "mcp" } })); },
  };
})();
