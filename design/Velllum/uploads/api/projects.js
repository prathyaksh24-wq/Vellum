// A project's files, MEMORY.md and usage (/api/projects/...). Settings go through
// the project.update App Action; these routes carry file bytes, memory text and usage.
(function () {
  var client = window.VellumApi.client;
  function base(id) { return "/api/projects/" + encodeURIComponent(id); }
  window.VellumApi.projects = {
    uploadFiles: function (id, files) {
      var form = new FormData();
      Array.prototype.forEach.call(files || [], function (file) {
        form.append("files", file, file.webkitRelativePath || file.name);
      });
      return client.request(base(id) + "/context/files", {method: "POST", body: form});
    },
    link: function (id, kind, value, name) { return client.request(base(id) + "/context/link", client.jsonOptions("POST", {kind: kind, value: value, name: name || ""})); },
    removeContext: function (id, itemId) { return client.request(base(id) + "/context/" + encodeURIComponent(itemId), client.jsonOptions("DELETE")); },
    fileUrl: function (id, itemId) { return client.backendBase() + base(id) + "/context/" + encodeURIComponent(itemId) + "/content"; },
    memory: function (id) { return client.request(base(id) + "/memory", {cache: "no-store"}); },
    saveMemory: function (id, text) { return client.request(base(id) + "/memory", client.jsonOptions("PUT", {text: text})); },
    usage: function (id) { return client.request(base(id) + "/usage", {cache: "no-store"}); },
  };
})();
