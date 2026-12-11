(function () {
  var client = window.VellumApi.client;
  // Bots Settings for every bot on This computer (after OpenMausBot's place settings): About you, New bots, Limits,
  // Features, Data, Devices, Desktops & browser. Kept by the backend in data/bots/place.json.
  window.VellumApi.botsPlace = {
    get: function () { return client.request("/api/bots-place", {cache: "no-store"}); },
    patch: function (patch) { return client.request("/api/bots-place", client.jsonOptions("PATCH", patch)); },
    computer: function () { return client.request("/api/bots-place/computer", {cache: "no-store"}); },
    spending: function (days) { return client.request("/api/bots-place/spending?days=" + encodeURIComponent(days || 30), {cache: "no-store"}); },
    spendingCsvUrl: function (days) { return client.backendBase() + "/api/bots-place/spending.csv?days=" + encodeURIComponent(days || 30); },
    files: function () { return client.request("/api/bots-place/files", {cache: "no-store"}); },
    // Returns the encrypted backup as a Blob.
    backup: function (password) {
      return fetch(client.backendBase() + "/api/bots-place/backup", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({password: password})})
        .then(function (res) { if (res.ok) return res.blob(); return res.json().then(function (body) { throw new Error((body && body.detail && body.detail.message) || "The backup didn't work."); }); });
    },
    restore: function (file, password) {
      var form = new FormData(); form.append("backup", file); form.append("password", password);
      return fetch(client.backendBase() + "/api/bots-place/restore", {method: "POST", body: form})
        .then(function (res) { return res.json().then(function (body) { if (!res.ok) throw new Error((body && body.detail && body.detail.message) || "That backup didn't open."); return body; }); });
    },
  };
})();
