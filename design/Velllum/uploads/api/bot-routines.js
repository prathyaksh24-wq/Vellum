(function () {
  var client = window.VellumApi.client;
  var one = function (id) { return "/api/bots/routines/" + encodeURIComponent(id); };
  var post = function (body) { return client.jsonOptions("POST", body || {}); };
  // Bots-mode routines (after OpenMausBot / Grok Bot): a bot's scheduled work and its runs. Vellum's own
  // Scheduled tasks are api/automations.js.
  window.VellumApi.botRoutines = {
    list: function (botId) { return client.request("/api/bots/routines" + (botId ? "?bot_id=" + encodeURIComponent(botId) : "")); },
    create: function (body) { return client.request("/api/bots/routines", post(body)); },
    update: function (id, patch) { return client.request(one(id), client.jsonOptions("PATCH", patch || {})); },
    remove: function (id) { return client.request(one(id), { method: "DELETE" }); },
    setAll: function (enabled, botId) { return client.request("/api/bots/routines/set-all", post({ enabled: enabled !== false, botId: botId || null })); },
    runNow: function (id) { return client.request(one(id) + "/run", post({})); },
    wake: function () { return client.request("/api/bots/routines/wake"); },
    cancelRun: function (runId) { return client.request("/api/bots/routine-runs/" + encodeURIComponent(runId) + "/cancel", post({})); },
    seen: function (runId) { return client.request("/api/bots/routine-runs/" + encodeURIComponent(runId) + "/seen", post({})); },
    seenAll: function () { return client.request("/api/bots/routine-runs/seen-all", post({})); },
  };
})();
