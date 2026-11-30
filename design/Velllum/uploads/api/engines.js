(function () {
  var client = window.VellumApi.client;
  var one = function (id) { return "/api/engines/" + encodeURIComponent(id); };
  // Claude Code and Codex on this computer: detection, usage, updates, models, and bringing in skills and MCP servers.
  window.VellumApi.engines = {
    list: function (checkUpdates) { return client.request("/api/engines" + (checkUpdates === false ? "?check_updates=false" : "")); },
    usage: function (id, fresh) { return client.request(one(id) + "/usage" + (fresh ? "?fresh=true" : "")); },
    models: function (id) { return client.request(one(id) + "/models"); },
    update: function (id) { return client.request(one(id) + "/update", client.jsonOptions("POST", {})); },
    imports: function (id) { return client.request(one(id) + "/imports"); },
    bringIn: function (id, body) { return client.request(one(id) + "/imports", client.jsonOptions("POST", body || {})); },
  };
})();
