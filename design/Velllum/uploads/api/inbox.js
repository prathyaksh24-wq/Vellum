(function () {
  var client = window.VellumApi.client;
  var line = function (id, mark) { return "/api/inbox/" + encodeURIComponent(id) + "/" + mark; };
  // The person's Inbox: approvals waiting on them, automation reports and failures. Every mark answers with the
  // Inbox as it lists them now.
  window.VellumApi.inbox = {
    view: function () { return client.request("/api/inbox"); },
    count: function () { return client.request("/api/inbox/count"); },
    readAll: function () { return client.request("/api/inbox/read-all", client.jsonOptions("POST", {})); },
    read: function (id) { return client.request(line(id, "read"), client.jsonOptions("POST", {})); },
    unread: function (id) { return client.request(line(id, "unread"), client.jsonOptions("POST", {})); },
    done: function (id) { return client.request(line(id, "done"), client.jsonOptions("POST", {})); },
    answer: function (id, approved) { return client.request(line(id, "answer"), client.jsonOptions("POST", { approved: !!approved })); },
  };
})();
