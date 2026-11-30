(function () {
  var client = window.VellumApi.client;
  var one = function (id) { return "/api/bots/" + encodeURIComponent(id); };
  // The user's own bots: create, rename, face, job, instructions, Chief of Staff, pause and delete.
  window.VellumApi.bots = {
    list: function () { return client.request("/api/bots"); },
    create: function (body) { return client.request("/api/bots", client.jsonOptions("POST", body || {})); },
    update: function (id, patch) { return client.request(one(id), client.jsonOptions("PATCH", patch)); },
    remove: function (id) { return client.request(one(id), { method: "DELETE" }); },
    setChief: function (id) { return client.request("/api/bots/chief", client.jsonOptions("POST", { bot_id: id || null })); },
    startingPoints: function (id) { return client.request(one(id) + "/starting-points"); },
    pauseAll: function (paused) { return client.request("/api/bots/pause-all", client.jsonOptions("POST", { paused: paused !== false })); },
  };
})();
