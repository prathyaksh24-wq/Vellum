(function () {
  var client = window.VellumApi.client;
  var nextPromptRoute = null;
  function findNextPromptRoute() {
    if (!nextPromptRoute) nextPromptRoute = client.request("/api/capabilities").then(function (contract) {
      var feature = contract && contract.features && contract.features.conversation_library;
      return (feature && feature.enabled && feature.endpoints && feature.endpoints.next_prompt) || "";
    }).catch(function (error) { nextPromptRoute = null; throw error; });
    return nextPromptRoute;
  }
  window.VellumApi.conversations = {
    list: function () { return client.request("/api/conversations"); },
    library: function (options) { return client.request("/api/conversations/library" + (options?.includeMessages === false ? "?include_messages=false" : "")); },
    search: function (query, filters) {
      var params = new URLSearchParams();
      params.set("q", query || "");
      Object.keys(filters || {}).forEach(function (key) {
        var value = filters[key];
        if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
      });
      return client.request("/api/conversations/search?" + params.toString());
    },
    suggestTitle: function (message, reply, options) {
      var extra = options || {};
      return client.request("/api/conversations/title-suggestion", client.jsonOptions("POST", { message: message, reply: reply || "", writer: extra.writer || "model", instructions: extra.instructions || "" }));
    },
    suggestNextPrompt: function (turn) {
      return findNextPromptRoute().then(function (route) {
        if (!route) return { suggestion: "", status: "unavailable" };
        return client.request(route, client.jsonOptions("POST", turn, AbortSignal.timeout(45000)));
      });
    },
    get: function (id) { return client.request("/api/conversations/" + encodeURIComponent(id)); },
    save: function (conversation) {
      return client.request("/api/conversations/" + encodeURIComponent(conversation.id), client.jsonOptions("PUT", conversation));
    },
    patch: function (id, patch) {
      return client.request("/api/conversations/" + encodeURIComponent(id), client.jsonOptions("PATCH", patch));
    },
    organize: function (id, patch) {
      return client.request("/api/conversations/" + encodeURIComponent(id) + "/organization", client.jsonOptions("PATCH", patch));
    },
    rebuildOrganization: function () {
      return client.request("/api/conversations/organization/rebuild", { method: "POST" });
    },
    remove: function (id) {
      return client.request("/api/conversations/" + encodeURIComponent(id), { method: "DELETE" });
    },
  };
})();
