(function () {
  // A bot's settings and memory, kept by the backend (after OpenMausBot). The bot panel and the computer panel
  // read one shared copy: kept here for an instant first paint, loaded from the backend, and every change is sent
  // back. Values this device kept before the backend held them are moved up once.
  var client = window.VellumApi.client;
  var one = function (id) { return "/api/bots/" + encodeURIComponent(id); };
  var BACKEND = ["folder", "browser", "apps", "appsOnly", "mcpServers", "toolsOff", "alwaysAllow", "approvalExtra", "memoryEnabled", "memoryUpkeep",
    "upkeepModel", "learnRooms", "aboutMe", "lastTidy", "replyStyle", "readAloud", "voiceNotes", "voiceSpeed",
    "voiceProvider", "voice", "outbound", "notifications", "recordSteps", "checkWork", "backups", "skills", "history", "routines"];
  var KEY = function (id) { return "vellum-bot-panel:" + id; };
  var cache = {}, loading = {};

  window.VellumApi.botSettings = {
    get: function (id) { return client.request(one(id) + "/settings"); },
    patch: function (id, patch) { return client.request(one(id) + "/settings", client.jsonOptions("PATCH", patch)); },
    memory: {
      view: function (id) { return client.request(one(id) + "/memory"); },
      write: function (id, name, text) { return client.request(one(id) + "/memory", client.jsonOptions("PUT", { name: name, text: text })); },
      remove: function (id, name) { return client.request(one(id) + "/memory/" + encodeURIComponent(name), { method: "DELETE" }); },
      revert: function (id, entry) { return client.request(one(id) + "/memory/journal/" + encodeURIComponent(entry) + "/revert", client.jsonOptions("POST", {})); },
      open: function (id, where) { return client.request(one(id) + "/memory/open", client.jsonOptions("POST", { in: where || "folder" })); },
    },
  };

  var readLocal = function (id) { try { return JSON.parse(localStorage.getItem(KEY(id)) || "{}") || {}; } catch (e) { return {}; } };
  var keep = function (id, value) {
    cache[id] = value;
    try { localStorage.setItem(KEY(id), JSON.stringify(value)); } catch (e) { /* storage full */ }
    window.dispatchEvent(new CustomEvent("vellum-bot-panel-local", { detail: { id: id } }));
    return value;
  };
  var pick = function (record, keys) {
    var out = {};
    Object.keys(record || {}).forEach(function (key) { if (keys.indexOf(key) >= 0) out[key] = record[key]; });
    return out;
  };

  window.VellumBotSettings = {
    read: function (id) { return cache[id] || (cache[id] = readLocal(id)); },
    // Load from the backend once per bot; worksOn comes from the bot itself (bot.works_on).
    load: function (id, worksOn) {
      loading[id] = loading[id] || window.VellumApi.botSettings.get(id).then(function (data) {
        var local = readLocal(id), server = data && data.settings || {};
        var missing = pick(local, BACKEND.filter(function (key) { return !(key in server); }));
        if (Object.keys(missing).length) window.VellumApi.botSettings.patch(id, missing).catch(function () {});
        keep(id, Object.assign({}, local, missing, server));
      }).catch(function () { delete loading[id]; });
      return loading[id].then(function () {
        var now = window.VellumBotSettings.read(id), mode = worksOn === "auto" ? null : worksOn;
        return worksOn === undefined || now.worksOn === mode ? now : keep(id, Object.assign({}, now, { worksOn: mode }));
      });
    },
    patch: function (id, patch) {
      var next = keep(id, Object.assign({}, window.VellumBotSettings.read(id), patch));
      var sent = pick(patch, BACKEND);
      if (Object.keys(sent).length) window.VellumApi.botSettings.patch(id, sent).catch(function () {});
      if ("worksOn" in patch && window.VellumApi.bots) {
        window.VellumApi.bots.update(id, { works_on: patch.worksOn || "auto" }).catch(function () {});
      }
      return next;
    },
  };
})();
