(function () {
  var client = window.VellumApi.client;
  window.VellumApi.telemetry = {
    status: function () {
      return client.request("/api/telemetry", {cache: "no-store"});
    },
  };
})();
