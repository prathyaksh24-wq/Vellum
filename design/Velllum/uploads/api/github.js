// Pull requests, issues, projects and a chat's details. Changes are App Actions (github.*).
(function () {
  var client = window.VellumApi.client;
  var base = '/api/plugins/github/workspace';
  function query(values) {
    var text = new URLSearchParams(Object.entries(values || {}).filter(function (entry) { return entry[1] !== '' && entry[1] != null; })).toString();
    return text ? '?' + text : '';
  }
  function read(path, values) {
    return client.request(base + path + query(values), {headers: {'X-Vellum-Accounts': '1'}, cache: 'no-store'});
  }
  var item = function (repo, number) { return repo.split('/').map(encodeURIComponent).join('/') + '/' + number; };
  window.VellumApi.github = {
    items: function (filters) { return read('/items', filters); },
    repositories: function (q) { return read('/repositories', q ? {q: q} : undefined); },
    repoBranches: function (repo) { return read('/repo-branches', {repo: repo}); },
    pull: function (repo, number) { return read('/pulls/' + item(repo, number)); },
    files: function (repo, number) { return read('/pulls/' + item(repo, number) + '/files'); },
    issue: function (repo, number) { return read('/issues/' + item(repo, number)); },
    log: function (repo, jobId) { return read('/logs/' + item(repo, jobId)); },
    prompt: function (values) { return read('/prompt', values); },
    links: function () { return read('/links'); },
    chat: function (conversationId, repo, number) { return read('/chat', {conversation_id: conversationId, repo: repo, number: number}); },
    chatPulls: function () { return read('/chat-pulls'); },
    claim: function (busy) {
      return client.request(base + '/auto-fix/claim', Object.assign(client.jsonOptions('POST', {busy: busy}), {headers: {'Content-Type': 'application/json', 'X-Vellum-Accounts': '1'}}));
    },
    projects: function () { return read('/projects'); },
    folders: function (path) { return read('/folders', {path: path}); },
    foundProjects: function () { return read('/found-projects'); },
    found: function () { return read('/worktrees/found'); },
    details: function (conversationId) { return read('/details', {conversation_id: conversationId}); },
    instructions: function (conversationId, model) { return read('/instructions', {conversation_id: conversationId, model: model}); },
    draftInstructions: function (conversationId, model, scope) {
      return client.request(base + '/instructions/draft', Object.assign(client.jsonOptions('POST', {conversation_id: conversationId || '', model: model || '', scope: scope}), {headers: {'Content-Type': 'application/json', 'X-Vellum-Accounts': '1'}, signal: AbortSignal.timeout(90000)}));
    },
    saveInstructions: function (conversationId, model, scope, text) {
      return client.request(base + '/instructions', Object.assign(client.jsonOptions('POST', {conversation_id: conversationId || '', model: model || '', scope: scope, text: text}), {headers: {'Content-Type': 'application/json', 'X-Vellum-Accounts': '1'}}));
    },
    changed: function (path) { return read('/changed', {path: path}); },
    branchMenu: function (path) { return read('/branches', {path: path}); },
    commits: function (path) { return read('/worktrees/commits', {path: path}); },
    commit: function (path, sha) { return read('/worktrees/commit', {path: path, sha: sha}); },
    chatTurns: function (conversationId) { return read('/chat-turns', {conversation_id: conversationId}); },
    chatTurn: function (conversationId, number) { return read('/chat-turn', {conversation_id: conversationId, number: number}); },
    diff: function (path, uncommitted) { return read('/worktrees/diff', {path: path, uncommitted: uncommitted ? 'true' : ''}); },
  };
})();
