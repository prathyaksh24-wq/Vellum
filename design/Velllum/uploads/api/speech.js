// Speech models, providers and recommendations. Recommendation, language and
// microphone rules are adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.).
(function () {
  var client = window.VellumApi.client;
  var routes = null, cached = null, lastWarm = 0;

  function endpoints() {
    if (!routes) routes = client.request("/api/capabilities").then(function (contract) {
      var voice = contract.features && contract.features.voice;
      return (voice && voice.enabled && voice.endpoints) || {};
    }).catch(function (error) { routes = null; throw error; });
    return routes;
  }
  async function route(name) {
    var found = (await endpoints())[name];
    if (!found) throw new Error("Restart the Vellum backend to load voice settings.");
    return found;
  }
  async function read(name, params, timeout) {
    var query = params ? "?" + new URLSearchParams(params).toString() : "";
    return client.request((await route(name)) + query, {cache:"no-store", signal:AbortSignal.timeout(timeout || 20000)});
  }
  async function supported() {
    try { return !!(await endpoints()).speech_status; } catch (_) { return false; }
  }
  async function status() {
    cached = await read("speech_status");
    return cached;
  }
  function changed() {
    cached = null; lastWarm = 0;
    window.dispatchEvent(new CustomEvent("vellum:speech-changed"));
  }
  window.addEventListener("vellum:dictation-preferences", function () { cached = null; });

  // Loads the local model before the press lands. Quiet on every failure.
  async function prewarm() {
    if (Date.now() - lastWarm < 15000) return;
    lastWarm = Date.now();
    try {
      if (!(await supported())) return;
      var now = cached || await status();
      if (now.provider !== "local" || now.state !== "ready" || now.legacy) return;
      await client.request(await route("dictation_prepare"), {method:"POST", signal:AbortSignal.timeout(8000)});
    } catch (_) { /* the press reports real problems */ }
  }

  async function dispatch(actionId, args) {
    return window.VellumApi.appActions.dispatch({request_id:"speech_" + crypto.randomUUID(), action_id:actionId, arguments:args || {}}, {source:"ui"});
  }

  var POLICY = {speedTradeErrorShare:0.2, errorOffsetPercent:3, instantWaitSeconds:1.5, worstLanguageWeight:0.5,
    streamingErrorDiscount:0.05, overallMaxWaitSeconds:5, maxLanguageErrorPercent:20, accurateMaxWaitSeconds:10, fastMaxWaitSeconds:4};

  function wait(model, tier) {
    var times = model.benchmark && model.benchmark.seconds_per_30s;
    return times && tier ? times[tier] : null;
  }
  function errorOf(model, language) {
    var entry = model.benchmark && model.benchmark.accuracy && model.benchmark.accuracy[language];
    return entry ? entry.error_percent : undefined;
  }
  function lowest(items, score) {
    return items.reduce(function (best, item) { return best === undefined || score(item) < score(best) ? item : best; }, undefined);
  }
  // Map of model id -> "recommended" | "faster" | "accurate".
  function recommend(models, languages, tier, policy) {
    var p = Object.assign({}, POLICY, policy || {});
    var wanted = Array.from(new Set(languages)), roles = new Map();
    if (!wanted.length || !tier) return roles;
    var weight = Math.log(1 / (1 - p.speedTradeErrorShare)) / Math.log(3);
    var scored = [];
    models.forEach(function (model) {
      if (!wanted.every(function (code) { return model.languages.indexOf(code) >= 0; })) return;
      var errors = wanted.map(function (code) { return errorOf(model, code); }), time = wait(model, tier);
      if (time == null || !isFinite(time) || time < 0 || errors.some(function (e) { return e === undefined || !isFinite(e) || e < 0; })) return;
      var error = Math.exp(errors.reduce(function (sum, e) { return sum + Math.log(e); }, 0) / errors.length);
      var worst = Math.max.apply(null, errors);
      var blended = (1 - p.worstLanguageWeight) * error + p.worstLanguageWeight * worst;
      var accuracy = model.supports_streaming ? blended * (1 - p.streamingErrorDiscount) : blended;
      scored.push({id:model.id, error:error, worst:worst, wait:time,
        cost:Math.log(accuracy + p.errorOffsetPercent) + weight * Math.log(Math.max(time, p.instantWaitSeconds))});
    });
    if (!scored.length) return roles;
    var useful = scored.filter(function (m) { return m.worst < p.maxLanguageErrorPercent; });
    var pool = useful.length ? useful : scored;
    var within = function (limit) { return pool.filter(function (m) { return m.wait <= limit; }); };
    var cost = function (m) { return m.cost; }, err = function (m) { return m.error; };
    var quick = function (m) { return m.wait + m.error / 1000; };
    var best = useful.length
      ? (lowest(within(p.overallMaxWaitSeconds), cost) || lowest(within(p.accurateMaxWaitSeconds), cost) || lowest(pool, quick))
      : lowest(pool, function (m) { return m.worst + m.error / 1000; });
    var quicker = pool.filter(function (m) { return m.wait < best.wait; });
    var fast = useful.length ? (lowest(quicker.filter(function (m) { return m.wait <= p.fastMaxWaitSeconds; }), err) || lowest(quicker, quick)) : undefined;
    var accurate = useful.length ? lowest(pool.filter(function (m) { return m.error < best.error && m.wait <= p.accurateMaxWaitSeconds; }), err) : undefined;
    [[best, "recommended"], [fast, "faster"], [accurate, "accurate"]].forEach(function (pair) {
      if (pair[0] && !roles.has(pair[0].id)) roles.set(pair[0].id, pair[1]);
    });
    return roles;
  }
  function effectiveLanguage(model, intent) {
    var list = model.languages || [];
    if (list.length === 1) return list[0];
    if (intent !== "auto" && list.indexOf(intent) >= 0) return intent;
    if (model.supports_language_detection) return "auto";
    return list.indexOf("en") >= 0 ? "en" : list[0] || "auto";
  }
  function preferredLanguages() {
    return Array.from(new Set((navigator.languages || [navigator.language || "en"]).map(function (tag) { return String(tag).toLowerCase().split(/[-_]/)[0]; })));
  }
  function chooseSetupModel(models, input) {
    var find = function (list, id) { return list.find(function (m) { return m.id === id; }); };
    var preferred = input.preferred || [];
    if (input.intent === "auto" && !preferred.length) {
      var only = find(models, input.selectedModelId);
      return only ? {model:only, language:null, recommended:false} : undefined;
    }
    var order = input.intent === "auto" ? preferred : [input.intent];
    for (var i = 0; i < order.length; i++) {
      var language = order[i];
      var capable = models.filter(function (m) {
        if (m.legacy) return false;
        var effective = effectiveLanguage(m, input.intent);
        return effective === language || (effective === "auto" && m.languages.indexOf(language) >= 0);
      });
      var pick = recommend(capable, [language], input.tier, input.policy).keys().next().value;
      var model = find(capable, input.selectedModelId) || find(capable, pick) || capable[0];
      if (model) return {model:model, language:language, recommended:model.id === pick};
    }
    return undefined;
  }
  function percent(downloaded, size) { return Math.min(99, Math.floor(((downloaded || 0) * 100) / Math.max(1, size || 1))); }
  function formatSize(bytes) {
    return bytes >= 1e9 ? (bytes / 1e9).toFixed(1) + " GB" : Math.max(1, Math.round(bytes / 1e6)) + " MB";
  }

  // Microphone priority: the first connected entry wins.
  var DEFAULT_MIC = {kind:"default", device_id:"", label:""};
  function micKey(entry) { return entry.kind === "default" ? "default" : "device:" + entry.device_id; }
  function micOrder(saved) {
    var seen = new Set(), order = [];
    (saved || []).forEach(function (entry) { var key = micKey(entry); if (!seen.has(key)) { seen.add(key); order.push(entry); } });
    if (!seen.has("default")) order.push(DEFAULT_MIC);
    return order;
  }
  function rememberMics(order, devices) {
    var next = order.slice(), at = next.findIndex(function (e) { return e.kind === "default"; }) + 1;
    devices.forEach(function (device) {
      if (!device.label || ["", "default", "communications"].indexOf(device.deviceId) >= 0) return;
      var entry = {kind:"device", device_id:device.deviceId, label:device.label};
      var index = next.findIndex(function (e) { return e.kind === "device" && e.device_id === device.deviceId; });
      if (index >= 0) next[index] = entry; else next.splice(at++, 0, entry);
    });
    return next;
  }
  function preferredMic(order, devices) {
    var entry = devices.every(function (d) { return !d.deviceId; }) ? order[0]
      : order.find(function (e) { return e.kind === "default" || devices.some(function (d) { return d.deviceId === e.device_id; }); });
    return entry && entry.kind === "device" ? entry.device_id : "";
  }
  async function listMics() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).filter(function (d) { return d.kind === "audioinput"; })
      .map(function (d) { return {deviceId:d.deviceId, label:d.label}; });
  }
  async function recordingMic(saved) {
    var order = micOrder(saved);
    if (order[0].kind === "default") return "";
    try { return preferredMic(order, await listMics()); } catch (_) { return ""; }
  }

  async function apply(actionId, args, failure) {
    var receipt = await dispatch(actionId, args);
    if (!receipt || receipt.status !== "applied") throw new Error((receipt && receipt.message) || failure);
    return receipt;
  }

  // First-use setup beside the microphone: downloads the suggested model and reports progress.
  // onChange receives {phase:"downloading"|"ready"|"error"|"idle", percent, message}.
  function createSetup(onChange, interval) {
    var run = null;
    function emit(owner, value) { if (run === owner) onChange(value); }
    function end(owner, value) { emit(owner, value); if (run === owner) run = null; }
    async function follow(owner, now) {
      var misses = 0;
      while (run === owner) {
        var job = now && now.download;
        if (now && (!job || job.model_id !== owner.id)) {
          if (now.download_error && now.download_error.model_id === owner.id) return end(owner, {phase:"error", message:now.download_error.message});
          if (now.model_id === owner.id && now.state !== "missing-model") { void prewarm(); return end(owner, {phase:"ready"}); }
          return end(owner, {phase:"idle"});
        }
        if (job) emit(owner, {phase:"downloading", percent:percent(job.downloaded, job.size), name:job.name});
        await new Promise(function (resolve) { setTimeout(resolve, interval || 500); });
        if (run !== owner) return;
        try { now = await status(); misses = 0; }
        catch (error) { now = null; if (++misses > 10) return end(owner, {phase:"error", message:"Lost contact with the model download. Try again."}); }
      }
    }
    return {
      active:function () { return !!run; },
      start:async function (now) {
        if (run) return;
        var owner = run = {id:""};
        emit(owner, {phase:"downloading", percent:0, name:now.model});
        try {
          var model;
          if (now.download) model = {id:now.download.model_id, name:now.download.name};
          else {
            var catalog = await read("speech_models", {benchmarks:"true"});
            if (run !== owner) return;
            var choice = chooseSetupModel(catalog.models || [], {selectedModelId:now.model_id, intent:now.language || "auto",
              preferred:preferredLanguages(), tier:now.benchmark_tier, policy:catalog.recommendation_policy});
            if (!choice) return end(owner, {phase:"error", message:"No model matches your language. Choose a model or change the language in Voice settings."});
            model = choice.model;
          }
          owner.id = model.id;
          emit(owner, {phase:"downloading", percent:now.download ? percent(now.download.downloaded, now.download.size) : 0, name:model.name});
          owner.starting = apply("speech.model.download", {model_id:model.id, select:true}, "The model could not be downloaded.");
          await owner.starting;
          if (run !== owner) return;
          await follow(owner, await status());
        } catch (error) {
          end(owner, {phase:"error", message:(error && error.message) || "The model could not be downloaded."});
        }
      },
      cancel:async function () {
        var owner = run;
        if (!owner) return;
        end(owner, {phase:"idle"});
        if (!owner.starting) return;
        try { await owner.starting; await apply("speech.model.cancel", {model_id:owner.id}); } catch (_) { /* it may have just finished */ }
        changed();
      },
      // Leaving the composer keeps the download going in the background.
      detach:function () { run = null; },
    };
  }

  // -- Read aloud ----------------------------------------------------------
  // Markdown becomes one sentence per line, each ending in punctuation so the voice pauses.
  var SENTENCE_END = /[.!?:;…。！？：；]["'”’)\]]*$/;
  function spokenUrl(href) {
    var match = /^https?:\/\/(?:[^@\/?#]*@)?([^\/?#:]+)(?::\d*)?(\/[^?#]*)?/i.exec(href);
    if (!match) return href;
    var host = match[1].toLowerCase().replace(/^www\./, ""), path = (match[2] || "").split("/").filter(Boolean);
    if (host === "github.com" && path[1]) {
      if (path[2] === "pull" && path[3]) return path[1] + " pull request " + path[3];
      if (path[2] === "issues" && path[3]) return path[1] + " issue " + path[3];
      return path[1] + " on GitHub";
    }
    return host;
  }
  function stripRepeated(text, pattern) {
    var prev;
    do {
      prev = text;
      text = text.replace(pattern, "");
    } while (text !== prev);
    return text;
  }
  function spokenInline(line) {
    var kept = [];
    var keep = function (text) { kept.push(text); return "\u0000" + (kept.length - 1) + "\u0000"; };
    var stripped = line
      .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, function (_, ticks, code) {
        code = code.trim();
        var file = /^(?:[A-Za-z]:)?(?:[^\s:\/\\]*[\/\\])+([^\s:\/\\]+\.\w+)(?::(\d+))?(?::\d+)?$/.exec(code);
        return keep(file ? file[1] + (file[2] ? " line " + file[2] : "") : code);
      })
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)/g, "$1")
      .replace(/\[\^[^\]]+\]/g, "")
      .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
      .replace(/<?(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])>?/gi, function (_, href) { return keep(spokenUrl(href)); })
      .replace(/<br\s*\/?>/gi, " ");
    return stripRepeated(stripped, /<\/?[a-zA-Z][^>]*>/g)
      .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
      .replace(/(^|[^\w*])[*_]([^*_\s](?:[^*_]*[^*_\s])?)[*_](?![\w*])/g, "$1$2")
      .replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, "$1")
      .replace(/\u0000(\d+)\u0000/g, function (_, i) { return kept[i]; })
      .replace(/\s+/g, " ").trim();
  }
  function spokenText(markdown, skipCode) {
    var out = [], fence = null, skip = false;
    var say = function (text) {
      text = text.trim();
      if (/[\p{L}\p{N}]/u.test(text)) out.push(SENTENCE_END.test(text) ? text : text.replace(/,$/, "") + ".");
    };
    stripRepeated(String(markdown || "").replace(/\u0000/g, ""), /<!--[\s\S]*?-->/g).split(/\r?\n/).forEach(function (raw) {
      var line = raw.replace(/^\s*(?:>\s?)+/, ""), mark = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})\s*([^\s`]*)/.exec(line);
      if (fence) {
        if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2]) fence = null;
        else if (!skip) say(line);
        return;
      }
      if (mark) { fence = mark[1]; skip = skipCode || mark[2] === "mermaid"; return; }
      if (/^\s*([-*_]\s*){3,}$/.test(line) || /^\s*=+\s*$/.test(line) || /^\s*\[[^\^\]]+\]:\s*\S+/.test(line)) return;
      if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line)) return;
      if (/^\s*\|.*\|\s*$/.test(line)) {
        say(line.trim().slice(1, -1).split(/(?<!\\)\|/).map(spokenInline).filter(Boolean).join(", "));
        return;
      }
      say(spokenInline(line.replace(/^\s*#{1,6}\s+(.*?)(\s+#+)?\s*$/, "$1")
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "").replace(/^\s*\[\^[^\]]+\]:\s*/, "")));
    });
    return out.join("\n");
  }
  // The first piece is short so playback starts early; later pieces grow while it plays.
  function splitSpoken(text, first, most) {
    var pieces = [], rest = text.trim(), limit = first;
    while (rest.length > limit) {
      var at = 0, ends = /[.!?…。！？]["'”’)\]]*(?=\s)|\n/g, match, head = rest.slice(0, limit + 1);
      while ((match = ends.exec(head))) if (match.index + match[0].length <= limit) at = match.index + match[0].length;
      if (at < limit / 4) at = rest.lastIndexOf(" ", limit);
      if (at <= 0) at = /[\uD800-\uDBFF]/.test(rest[limit - 1]) ? limit - 1 : limit;
      pieces.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
      limit = Math.min(most, limit * 2);
    }
    if (rest) pieces.push(rest);
    return pieces;
  }

  var IDLE = {id:"", status:"idle", error:""};
  var readerPrefs = null, readerLoad = null, readerRetry = 0, readerWarm = 0, playback = null, listeners = new Set();
  var snapshot = {enabled:false, id:"", status:"idle", error:""};
  function publish(next) {
    snapshot = Object.assign({}, snapshot, next, {enabled:!!readerPrefs && !!readerPrefs.read_aloud_provider && readerPrefs.read_aloud_provider !== "off"});
    listeners.forEach(function (fn) { fn(); });
  }
  function readerKey(p) { return p ? [p.read_aloud_provider, p.read_aloud_model, p.read_aloud_voice, p.read_aloud_speed, p.read_aloud_skip_code].join("\n") : ""; }
  function adoptReader(prefs) {
    if (!prefs) return;
    var moved = readerKey(prefs) !== readerKey(readerPrefs);
    readerPrefs = prefs;
    if (moved) { readerWarm = 0; stopReading(); }
  }
  window.addEventListener("vellum:dictation-preferences", function (event) { adoptReader(event.detail && event.detail.settings); });
  function loadReader() {
    if (readerPrefs || readerLoad || Date.now() < readerRetry) return readerLoad;
    readerLoad = (async function () {
      try {
        if (!(await endpoints()).read_aloud_speak) { readerRetry = Infinity; return; }
        var view = await window.VellumApi.voice.dictationPreferences();
        if (!readerPrefs) adoptReader(view && view.settings);
      } catch (_) { readerRetry = Date.now() + 10000; }
      finally { readerLoad = null; }
    })();
    return readerLoad;
  }
  function stopReading() {
    var old = playback; playback = null;
    if (old) {
      old.abort.abort();
      if (old.halt) old.halt();
      if (old.resume) old.resume();
    }
    publish(IDLE);
  }
  function systemVoices() {
    // Only voices installed on this computer: online voices would send the text away.
    return window.speechSynthesis ? window.speechSynthesis.getVoices().filter(function (v) { return v.localService !== false; }) : [];
  }
  async function fetchPiece(run, index) {
    var body = {provider:run.prefs.read_aloud_provider, text:run.pieces[index]};
    if (index === 0 && body.provider !== "local") body.screen = run.text.slice(0, 200000);
    var timeout = AbortSignal.timeout(240000);
    return client.request(await route("read_aloud_speak"), {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(body), signal:AbortSignal.any ? AbortSignal.any([run.abort.signal, timeout]) : run.abort.signal});
  }
  function playAudio(run, piece) {
    return new Promise(function (resolve, reject) {
      var bytes = Uint8Array.from(atob(piece.audio), function (c) { return c.charCodeAt(0); });
      var url = URL.createObjectURL(new Blob([bytes], {type:piece.mime})), audio = new Audio(url);
      audio.defaultPlaybackRate = audio.playbackRate = piece.rate || 1;
      var done = function (error) {
        run.halt = run.pause = run.play = null;
        audio.onended = audio.onerror = null;
        audio.pause(); URL.revokeObjectURL(url);
        if (error) reject(error); else resolve();
      };
      run.halt = function () { done(); };
      run.pause = function () { audio.pause(); };
      run.play = function () { Promise.resolve(audio.play()).catch(function (e) { if (e && e.name !== "AbortError") done(new Error("The audio could not be played.")); }); };
      audio.onended = function () { done(); };
      audio.onerror = function () { done(new Error("The audio could not be played.")); };
      run.play();
    });
  }
  function playSystem(run, text) {
    return new Promise(function (resolve, reject) {
      var synth = window.speechSynthesis, voices = systemVoices();
      if (!synth || !voices.length) return reject(new Error("No system voices are installed on this computer."));
      var lang = String(navigator.language || "en").toLowerCase();
      var chosen = voices.find(function (v) { return v.voiceURI === run.prefs.read_aloud_voice; })
        || voices.find(function (v) { return v.default; })
        || voices.find(function (v) { return String(v.lang).toLowerCase().split(/[-_]/)[0] === lang.split("-")[0]; }) || voices[0];
      var say = new SpeechSynthesisUtterance(text);
      say.voice = chosen; say.lang = chosen.lang; say.rate = run.prefs.read_aloud_speed || 1;
      run.utterance = say; // Chromium drops events for collected utterances.
      var done = function (error) { say.onend = say.onerror = null; run.halt = run.pause = run.play = null; if (error) reject(error); else resolve(); };
      say.onend = function () { done(); };
      say.onerror = function () { done(new Error("The system voice could not read this.")); };
      run.halt = function () { done(); synth.cancel(); synth.resume(); };
      run.pause = function () { synth.pause(); };
      run.play = function () { synth.resume(); };
      synth.speak(say);
    });
  }
  async function startReading(id, markdown, prefs) {
    stopReading();
    prefs = prefs || readerPrefs;
    if (!prefs || !prefs.read_aloud_provider || prefs.read_aloud_provider === "off") return;
    var system = prefs.read_aloud_provider === "system", local = prefs.read_aloud_provider === "local";
    var text = spokenText(markdown, prefs.read_aloud_skip_code !== false);
    var run = playback = {id:id, prefs:prefs, text:text, abort:new AbortController(),
      pieces:system ? splitSpoken(text, 220, 220) : local ? splitSpoken(text, 160, 500) : splitSpoken(text, 300, 1200)};
    var show = function (status) { if (playback === run) publish({id:id, status:status, error:""}); };
    try {
      if (!run.pieces.length) throw new Error("There is nothing to read aloud here.");
      show("loading");
      var ahead = function (i) { var p = fetchPiece(run, i); p.catch(function () {}); return p; };
      var next = system ? null : ahead(0);
      for (var i = 0; i < run.pieces.length; i++) {
        var piece = system ? run.pieces[i] : await next;
        if (playback !== run) return;
        if (!system && i + 1 < run.pieces.length) next = ahead(i + 1);
        if (run.paused) await new Promise(function (resolve) { run.resume = resolve; });
        if (playback !== run) return;
        show("playing");
        await (system ? playSystem(run, piece) : playAudio(run, piece));
        if (playback !== run) return;
      }
      stopReading();
    } catch (error) {
      if (playback !== run) return;
      stopReading();
      publish({id:id, status:"error", error:error && error.name === "TimeoutError" ? "The voice took too long to answer." : (error && error.message) || "This could not be read aloud."});
    }
  }
  var readAloud = {
    PROVIDERS:[{id:"xai", label:"Grok TTS", name:"xAI"}, {id:"openrouter", label:"OpenRouter", name:"OpenRouter"}, {id:"elevenlabs", label:"ElevenLabs", name:"ElevenLabs"}],
    SPEEDS:[0.75, 1, 1.25, 1.5],
    supported:async function () { try { return !!(await endpoints()).read_aloud_speak; } catch (_) { return false; } },
    models:function (provider) { return read("read_aloud_models", {provider:provider}, 30000); },
    voices:systemVoices, text:spokenText, split:splitSpoken, adopt:adoptReader,
    subscribe:function (fn) { listeners.add(fn); void loadReader(); return function () { listeners.delete(fn); }; },
    snapshot:function () { return snapshot; },
    warm:async function () {
      if (!readerPrefs || readerPrefs.read_aloud_provider !== "local" || Date.now() - readerWarm < 60000) return;
      readerWarm = Date.now();
      try { await client.request(await route("read_aloud_prepare"), {method:"POST", signal:AbortSignal.timeout(8000)}); } catch (_) { /* playing reports it */ }
    },
    start:startReading, stop:stopReading,
    toggle:function (id, markdown) {
      if (!playback || playback.id !== id) return startReading(id, markdown);
      var run = playback;
      if (run.paused) {
        run.paused = false; publish({status:"playing"});
        if (run.play) run.play();
        if (run.resume) { run.resume(); run.resume = null; }
      } else if (snapshot.status === "loading") stopReading();
      else { run.paused = true; publish({status:"paused"}); if (run.pause) run.pause(); }
    },
  };

  window.VellumApi.speech = {
    readAloud:readAloud,
    createSetup:createSetup,
    supported:supported, route:route, status:status, cached:function () { return cached; }, changed:changed,
    prewarm:prewarm, dispatch:dispatch,
    models:function (benchmarks) { return read("speech_models", {benchmarks:benchmarks === false ? "false" : "true"}); },
    cloudModels:function () { return read("speech_cloud_models"); },
    cleanupModels:function () { return read("speech_cleanup_models"); },
    startSignIn:async function () { return client.request(await route("speech_sign_in"), {method:"POST", signal:AbortSignal.timeout(10000)}); },
    recommend:recommend, effectiveLanguage:effectiveLanguage, preferredLanguages:preferredLanguages,
    chooseSetupModel:chooseSetupModel, percent:percent, formatSize:formatSize,
    micKey:micKey, micOrder:micOrder, rememberMics:rememberMics, preferredMic:preferredMic, listMics:listMics, recordingMic:recordingMic,
    PROVIDERS:[
      {id:"openai", label:"OpenAI", name:"OpenAI"},
      {id:"xai", label:"Grok Voice Transcribe", name:"xAI"},
      {id:"openrouter", label:"OpenRouter", name:"OpenRouter"},
      {id:"elevenlabs", label:"ElevenLabs", name:"ElevenLabs"},
    ],
  };
})();
