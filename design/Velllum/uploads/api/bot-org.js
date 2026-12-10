(function () {
  var client = window.VellumApi.client;
  var post = function (path, body) { return client.request(path, client.jsonOptions("POST", body || {})); };
  var group = function (id) { return "/api/bots/groups/" + encodeURIComponent(id); };
  // Bots-mode departments, group chats and the Team map (after OpenMausBot). Department names go in the body,
  // since they may hold spaces or slashes.
  window.VellumApi.botOrg = {
    view: function () { return client.request("/api/bots/org"); },
    addDepartment: function (name, botIds, instructions) { return post("/api/bots/org/departments", { name: name, botIds: botIds || [], instructions: instructions || "" }); },
    updateDepartment: function (name, patch) { return post("/api/bots/org/departments/update", Object.assign({ name: name }, patch || {})); },
    deleteDepartment: function (name) { return post("/api/bots/org/departments/delete", { name: name }); },
    setDepartmentBots: function (name, botIds) { return post("/api/bots/org/departments/members", { name: name, botIds: botIds || [] }); },
    moveBot: function (botId, department) { return post("/api/bots/org/move-bot", { botId: botId, department: department || null }); },
    setMap: function (positions, order) { return post("/api/bots/org/map", { positions: positions || {}, order: order || {} }); },
    addGroup: function (body) { return post("/api/bots/groups", body); },
    updateGroup: function (id, patch) { return client.request(group(id), client.jsonOptions("PATCH", patch || {})); },
    deleteGroup: function (id) { return client.request(group(id), { method: "DELETE" }); },
    messages: function (id) { return client.request(group(id) + "/messages"); },
    send: function (id, text) { return post(group(id) + "/messages", { text: text }); },
    stop: function (id) { return post(group(id) + "/stop", {}); },
  };
})();
