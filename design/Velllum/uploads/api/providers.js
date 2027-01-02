(function () {
  var client = window.VellumApi.client;
  // The user's own AI accounts on this computer (Settings, Providers). Changes are App Actions (providers.*).
  window.VellumApi.providers = {
    view: function () { return client.request("/api/ai-providers", {cache: "no-store"}); },
    registry: function () { return client.request("/api/ai-providers/registry"); },
    // A sensitive variable's value goes straight to the system's credential store, never through an action receipt.
    setSecret: function (id, name, value) {
      return client.request("/api/ai-providers/" + encodeURIComponent(id) + "/secret", client.jsonOptions("POST", {name: name, value: value}));
    },
    submitAuthCallback: function (id, value) {
      return client.request("/api/ai-providers/" + encodeURIComponent(id) + "/auth-callback", client.jsonOptions("POST", {value: value}));
    },
    usage: function (id, fresh) {
      return client.request("/api/ai-providers/" + encodeURIComponent(id) + "/usage" + (fresh ? "?fresh=true" : ""), {cache: "no-store"});
    },
  };
})();
