(function () {
  var client = window.VellumApi.client;
  var base = function (id) { return "/api/bot-computers/" + encodeURIComponent(id); };
  // Each bot's own computer: a local container (WSL + Podman on Windows) with a desktop the user can watch.
  window.VellumApi.botComputers = {
    status: function (id) { return client.request(base(id)); },
    // Which bots' computers are on (for the sidebar).
    on: function () { return client.request("/api/bot-computers"); },
    start: function (id) { return client.request(base(id) + "/start", { method: "POST" }); },
    stop: function (id) { return client.request(base(id) + "/stop", { method: "POST" }); },
    wipe: function (id) { return client.request(base(id) + "/wipe", client.jsonOptions("POST", { confirm: true })); },
    setup: function () { return client.request("/api/bot-computers/setup", { method: "POST" }); },
  };
})();
