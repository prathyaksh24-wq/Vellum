(function () {
  var client = window.VellumApi.client;
  var RATE = 24000;

  function withDeadline(promise, ms, message) {
    return new Promise(function (resolve,reject) {
      var timer=setTimeout(function () { reject(new Error(message)); },ms);
      Promise.resolve(promise).then(function (value) {clearTimeout(timer);resolve(value);},function (error) {clearTimeout(timer);reject(error);});
    });
  }

  function encodeWav(chunks, inputRate) {
    var length = chunks.reduce(function (total, chunk) { return total + chunk.length; }, 0);
    if (!length) throw new Error("No microphone audio was captured.");
    var samples = new Float32Array(length);
    var offset = 0;
    chunks.forEach(function (chunk) { samples.set(chunk, offset); offset += chunk.length; });
    var count = Math.floor(length * RATE / inputRate);
    var buffer = new ArrayBuffer(44 + count * 2);
    var view = new DataView(buffer);
    function ascii(at, value) { for (var i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i)); }
    ascii(0, "RIFF"); view.setUint32(4, 36 + count * 2, true); ascii(8, "WAVE");
    ascii(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
    view.setUint16(22, 1, true); view.setUint32(24, RATE, true); view.setUint32(28, RATE * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); ascii(36, "data"); view.setUint32(40, count * 2, true);
    for (var i = 0; i < count; i++) {
      var position = i * inputRate / RATE;
      var left = Math.floor(position);
      var mix = position - left;
      var value = samples[left] * (1 - mix) + samples[Math.min(left + 1, length - 1)] * mix;
      value = Math.max(-1, Math.min(1, value));
      view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
    }
    return new Blob([buffer], {type: "audio/wav"});
  }

  function createTurnDetector(options) {
    options = options || {};
    var noise = 0.001, voiced = 0, silent = 0, elapsed = 0, calibration = 0;
    var speechLevel = 0, pauseFloor = 0, quietMs = 0, quietMean = 0;
    var heard = false, ended = false;
    return {get heardSpeech() { return heard; }, push: function (frame, rate) {
      if (ended || !frame.length) return;
      var energy = 0;
      for (var index=0;index<frame.length;index++) energy += frame[index] * frame[index];
      var rms = Math.sqrt(energy / frame.length), ms = frame.length * 1000 / rate;
      if (calibration < 200) {
        noise = Math.min(0.006, Math.max(noise, rms));
        calibration += ms;
        return;
      }
      // Do not train sustained quieter speech into an ever-higher noise floor.
      var threshold = Math.min(0.012, Math.max(0.0025, noise * 1.65));
      if (heard && rms < speechLevel * 0.85) {
        quietMean = (quietMean * quietMs + rms * ms) / (quietMs + ms);
        quietMs += ms;
        // AGC/fan noise can rise after initial calibration. Learn a sustained
        // drop, but cap the pause floor so louder words do not hide quiet ones.
        if (quietMs >= 200) pauseFloor = Math.max(threshold, Math.min(threshold * 2, quietMean * 1.3));
      } else { quietMs = 0; quietMean = 0; }
      var speechThreshold = heard ? Math.max(threshold,pauseFloor) : threshold;
      if (rms > speechThreshold) {
        speechLevel = speechLevel ? speechLevel * 0.8 + rms * 0.2 : rms;
        voiced += ms; silent = 0;
        if (!heard && voiced >= 240) { heard = true; if (options.onSpeech) options.onSpeech(); }
      } else if (!heard) {
        noise = Math.min(0.006, noise * 0.98 + rms * 0.02);
        voiced = Math.max(0, voiced - ms);
      } else silent += ms;
      if (heard) elapsed += ms;
      if (heard && (silent >= (options.pauseMs || 1400) || elapsed >= 88000)) {
        ended = true;
        if (options.onEnd) options.onEnd();
      }
    }};
  }

  async function capture(options) {
    options = options || {};
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("Microphone access requires localhost or HTTPS.");
    var Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) throw new Error("This browser does not support audio capture.");
    var context = new Context();
    var resume = context.resume();
    var stream;
    try {
      var audio = {channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl:true};
      var deviceId = options.microphones ? await options.microphones : "";
      if (deviceId) {
        try { stream = await navigator.mediaDevices.getUserMedia({audio: Object.assign({deviceId:{exact:deviceId}}, audio), video:false}); }
        catch (error) { if (error && error.name === "NotAllowedError") throw error; }
      }
      if (!stream) stream = await navigator.mediaDevices.getUserMedia({audio: audio, video: false});
      await withDeadline(resume,5000,"The microphone audio engine did not start. Restart voice.");
    } catch (error) { if (stream) stream.getTracks().forEach(function (track) { track.stop(); }); await context.close(); throw error; }
    var source = context.createMediaStreamSource(stream);
    var processor = context.createScriptProcessor(options.frameSize || 4096, 1, 1);
    var silence = context.createGain(); silence.gain.value = 0;
    var chunks = [];
    var samples = 0;
    var closed = false;
    var paused = false, lastMeter = 0, limitReached = false;
    var maxSeconds = options.maxSeconds || 90;
    var lastFrame = Date.now(), failed = false;
    function reportFailure(message) {
      if (closed || failed) return;
      failed = true;
      if (options.onError) options.onError(new Error(message));
    }
    var heartbeat = setInterval(function () {
      if (Date.now() - lastFrame > 6000) reportFailure("The microphone stopped sending audio. End voice and start it again.");
    }, 2000);
    stream.getAudioTracks().forEach(function (track) {
      track.onended = function () { reportFailure("The microphone disconnected. Start voice again."); };
    });
    var detector = options.automatic ? createTurnDetector({onSpeech:options.onSpeech, onEnd:options.onEnd, pauseMs:options.pauseMs}) : null;
    processor.onaudioprocess = function (event) {
      if (closed) return;
      lastFrame = Date.now();
      if (paused || limitReached) return;
      var copy = new Float32Array(event.inputBuffer.getChannelData(0));
      copy = copy.subarray(0, Math.max(0, Math.floor(context.sampleRate * maxSeconds) - samples));
      chunks.push(copy); samples += copy.length;
      if (options.onFrame) options.onFrame(copy, context.sampleRate);
      if (options.onLevel && Date.now() - lastMeter >= 100) {
        lastMeter = Date.now();
        var energy = 0;
        for (var meterIndex = 0; meterIndex < copy.length; meterIndex++) energy += copy[meterIndex] * copy[meterIndex];
        options.onLevel(Math.min(1, Math.sqrt(energy / Math.max(1,copy.length)) * 8), samples / context.sampleRate);
      }
      if (detector) {
        detector.push(copy, context.sampleRate);
        // Keep only a small pre-roll while waiting, not minutes of room noise.
        if (!detector.heardSpeech && samples > context.sampleRate) {
          while (chunks.length > 1 && samples - chunks[0].length >= context.sampleRate) samples -= chunks.shift().length;
        }
      }
      if (samples >= context.sampleRate * maxSeconds) {
        limitReached = true;
        if (options.onLimit) options.onLimit();
      }
    };
    source.connect(processor); processor.connect(silence); silence.connect(context.destination);
    async function release() {
      if (closed) return;
      closed = true; processor.onaudioprocess = null;
      clearInterval(heartbeat);
      source.disconnect(); processor.disconnect(); silence.disconnect();
      stream.getTracks().forEach(function (track) { track.onended = null; track.stop(); });
      await context.close();
    }
    return {
      captured: function () { return samples / context.sampleRate; },
      stop: async function () { var rate = context.sampleRate; await release(); var audio = encodeWav(chunks, rate); chunks = []; return audio; },
      cancel: async function () { await release(); chunks = []; },
      pause: function () { paused = true; },
      resume: function () { paused = false; },
    };
  }

  function appendDictation(draft, transcript) {
    var value = String(transcript || "").trim();
    if (!value) return draft;
    return draft + (draft && !/\s$/.test(draft) ? " " : "") + value;
  }

  function dictationWords(value) { return String(value || "").trim().split(/\s+/).filter(Boolean); }

  // Keeps one take's live words inside a draft the user may keep editing.
  function createLiveDraft() {
    var state = {draft:null, start:0, owned:"", shown:0, consumed:0};
    var memo = null;
    function follow(draft) {
      var next = Object.assign({}, state);
      if (!next.owned || draft === next.draft) return next;
      var before = next.draft, end = next.start + next.owned.length, kept = before.slice(next.start);
      // Only an edit wholly in front of the live words leaves them ours.
      if (draft.length >= kept.length && draft.endsWith(kept)) next.start += draft.length - before.length;
      else if (end < before.length && draft.startsWith(before.slice(0, end + 1))) { /* edited after them */ }
      else {
        // The user changed or continued these words, so they are theirs now.
        next.consumed += next.shown; next.owned = ""; next.shown = 0;
      }
      return next;
    }
    function apply(draft, transcript) {
      draft = String(draft || "");
      var value = String(transcript || "").trim();
      // React may run the same state update twice.
      if (memo && memo.draft === draft && memo.value === value) return memo.result;
      var next = follow(draft), words = dictationWords(value);
      var fresh = next.consumed ? words.slice(next.consumed).join(" ") : value;
      var at = next.owned ? next.start : draft.length;
      var left = draft.slice(0, at), right = draft.slice(at + next.owned.length);
      var lead = left && !/\s$/.test(left) ? " " : "";
      if (fresh && right && !/^\s/.test(right)) fresh += " ";
      next.start = at;
      next.owned = fresh ? lead + fresh : "";
      next.shown = fresh ? words.length - next.consumed : 0;
      next.draft = left + next.owned + right;
      state = next;
      memo = {draft:draft, value:value, result:next.draft};
      return next.draft;
    }
    return {
      update:apply,
      discard:function (draft) { return apply(draft, ""); },
      // The draft in front of this take's words.
      before:function (draft) { draft = String(draft || ""); var next = follow(draft); return next.owned ? draft.slice(0, next.start) : draft; },
      // Words at the end of the draft that still belong to this take.
      trailingWords:function () { return state.owned && state.start + state.owned.length === state.draft.length ? state.shown : 0; },
    };
  }

  // Asks the local model for a provisional reading while capture continues.
  function createLivePreview(options) {
    var frames = [], total = 0, sent = 0, tried = 0, heard = 0, quiet = 0, gap = 0.6, rate = 0;
    var committed = "", current = "", language = null, busy = false, failures = 0, stopped = false;
    function join(a, b) { return a && b ? a + " " + b : a || b; }
    async function pass(force) {
      if (busy || stopped || !frames.length || heard <= sent) return;
      if (total - tried < (force ? 0.2 : gap) || total < 0.7) return;
      // One request at a time, and never more than the model reads in one window.
      var count = 0, length = 0;
      while (count < frames.length && length < 20 * rate) length += frames[count++].data.length;
      var batch = frames.slice(0, count), span = length / rate;
      var settle = count < frames.length || span >= 16 || (span >= 8 && quiet >= 0.4);
      var upTo = batch[count - 1].end, started = Date.now(), again = false;
      tried = total;
      var chosen = options.getLanguage();
      var form = new FormData();
      form.append("audio", encodeWav(batch.map(function (frame) { return frame.data; }), rate), "live.wav");
      if (chosen && chosen !== "auto") form.append("language", chosen);
      else if (chosen) form.append("language", language || chosen);
      else if (language) form.append("language", language);
      busy = true;
      try {
        var result = await client.request(options.endpoint, {method:"POST", body:form, signal:AbortSignal.any([options.signal, AbortSignal.timeout(30000)])});
        if (stopped || !options.alive()) return;
        var cost = (Date.now() - started) / 1000;
        gap = Math.min(4, Math.max(0.6, cost));
        if (!result || result.status === "busy") { gap = 0.6; return; }
        sent = upTo;
        if (result.status !== "ready") { if (++failures >= 3) stopped = true; return; }
        failures = 0;
        again = true;
        current = String(result.text || "").trim();
        // A steadier guess keeps later previews in one language and skips detection.
        if (!language && current && span >= 4 && result.language) language = result.language;
        if (settle) { committed = join(committed, current); current = ""; frames = frames.slice(count); }
        // Whisper closes every clip with a full stop, even mid-sentence.
        options.onText(join(committed, current.replace(/(^|[^\s.])\.{1,3}$/, "$1")));
      } catch (error) {
        if (++failures >= 3) stopped = true;
        sent = upTo;
      } finally { busy = false; }
      if (again && options.paused()) { tried = 0; void pass(true); }
    }
    return {
      push:function (data, sampleRate) {
        if (stopped || !data.length) return;
        rate = sampleRate;
        var energy = 0;
        for (var i = 0; i < data.length; i++) energy += data[i] * data[i];
        var voiced = Math.sqrt(energy / data.length) > 0.004, span = data.length / rate;
        total += span;
        if (voiced) { heard = total; quiet = 0; } else quiet += span;
        frames.push({data:data, voiced:voiced, end:total});
        // Leading silence would only lengthen the window.
        if (!busy && !voiced && !frames[0].voiced && frames.every(function (frame) { return !frame.voiced; })) {
          while (frames.length > 1 && total - frames[0].end > 0.4) frames.shift();
        }
        void pass(false);
      },
      flush:function () { void pass(true); },
      stop:function () { stopped = true; frames = []; },
    };
  }

  // Continuous conversion to 16 kHz PCM16, adapted from T3 Code's PcmResampler
  // (MIT, Copyright (c) 2026 T3 Tools Inc.; see backend/agent/voice/T3_LICENSE.txt).
  // A windowed-sinc low-pass keeps higher frequencies from folding into speech.
  var resamplerTables = {};
  function resamplerTable(rate) {
    if (resamplerTables[rate]) return resamplerTables[rate];
    var table = new Float32Array(65 * 64), middle = 31, cutoff = 7200 / rate;
    for (var phase = 0; phase <= 64; phase++) {
      var row = phase * 64, sum = 0, tap;
      for (tap = 0; tap < 64; tap++) {
        var x = tap - middle - phase / 64;
        if (Math.abs(x) > middle) continue;
        var sinc = x === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * x) / (Math.PI * x);
        var weight = sinc * (0.54 + 0.46 * Math.cos(Math.PI * x / middle));
        table[row + tap] = weight; sum += weight;
      }
      for (tap = 0; tap < 64; tap++) table[row + tap] /= sum;
    }
    return (resamplerTables[rate] = table);
  }
  function createResampler(rate) {
    var ratio = rate / 16000, table = ratio > 1 ? resamplerTable(rate) : null;
    var history = new Float32Array(64), position = 0, phase = ratio < 1 ? 1 : 0, previous = 0;
    function pcm16(value) {
      value = Math.max(-1, Math.min(1, value));
      return Math.round(value * (value < 0 ? 32768 : 32767));
    }
    return function (data) {
      var out = new Int16Array(Math.ceil(data.length / ratio) + 2), count = 0, i;
      if (ratio === 1) for (i = 0; i < data.length; i++) out[count++] = pcm16(data[i]);
      else if (ratio < 1) {
        // Headsets on an 8 kHz call profile are interpolated up.
        for (i = 0; i < data.length; i++) {
          for (; phase <= 1; phase += ratio) out[count++] = pcm16(previous + (data[i] - previous) * phase);
          phase -= 1; previous = data[i];
        }
      } else {
        for (i = 0; i < data.length; i++) {
          history[position] = data[i];
          phase += 1;
          if (phase >= ratio) {
            phase -= ratio;
            var offset = phase * 64, lower = Math.floor(offset), blend = offset - lower, row = lower * 64, value = 0;
            for (var tap = 0; tap < 64; tap++) {
              var low = table[row + tap];
              value += history[(position - tap) & 63] * (low + (table[row + 64 + tap] - low) * blend);
            }
            out[count++] = pcm16(value);
          }
          position = (position + 1) & 63;
        }
      }
      return out.subarray(0, count);
    };
  }

  // Feeds new audio to a streaming model and shows what it has heard so far.
  function createSpeechStream(options) {
    var id = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(36).slice(2, 12));
    var path = options.endpoint.replace("{stream_id}", id);
    var queue = [], queued = 0, sent = 0, resample = null, running = null, opened = false, failed = false, stopped = false;
    function drop() {
      if (!opened) return;
      opened = false;
      Promise.resolve().then(function () { return client.request(path, {method:"DELETE", signal:AbortSignal.timeout(8000)}); }).catch(function () {});
    }
    function take() {
      var count = Math.min(queued, 16000 * 20), out = new Int16Array(count), at = 0;
      while (at < count) {
        var part = queue[0], used = Math.min(part.length, count - at);
        out.set(part.subarray(0, used), at); at += used;
        if (used === part.length) queue.shift(); else queue[0] = part.subarray(used);
      }
      queued -= count;
      return out;
    }
    async function send(samples) {
      var busy = 0, errors = 0;
      while (!stopped) {
        try {
          opened = true;
          var result = await client.request(path + "?offset=" + sent, {method:"POST", body:samples.buffer,
            headers:{"Content-Type":"application/octet-stream"}, signal:AbortSignal.timeout(120000)});
          if (result && result.status === "ready") {
            sent += samples.length;
            if (!stopped && options.alive()) options.onText(String(result.text || "").trim());
            return true;
          }
          if (!result || result.status !== "busy" || ++busy > 2) return false;
        } catch (error) {
          // Offsets make a repeated chunk harmless.
          if (++errors > 2) return false;
          await new Promise(function (resolve) { setTimeout(resolve, 300); });
        }
      }
      return false;
    }
    function pump() {
      if (running || stopped || failed || !queued) return running || Promise.resolve();
      running = (async function () {
        while (queued && !stopped) {
          if (!(await send(take()))) { if (!stopped) { failed = true; queue = []; queued = 0; } break; }
        }
      })().then(function () { running = null; if (stopped || failed) drop(); });
      return running;
    }
    // A paused take sends nothing, so keep its stream from expiring.
    var alive = setInterval(function () { if (sent && !running && !stopped && !failed) void send(new Int16Array(0)); }, 10000);
    return {
      push:function (data, rate) {
        if (stopped || failed || !data.length) return;
        resample = resample || createResampler(rate);
        var samples = resample(data);
        if (samples.length) { queue.push(samples); queued += samples.length; void pump(); }
      },
      flush:function () { void pump(); },
      // Delivers the tail and names the stream the final request should finish.
      finish:async function () {
        clearInterval(alive);
        while (!stopped && !failed && (running || queued)) await pump();
        if (stopped || failed || !sent) return "";
        stopped = true; opened = false;
        return id;
      },
      stop:function () {
        clearInterval(alive);
        if (stopped) return;
        stopped = true; queue = []; queued = 0;
        if (!running) drop();
      },
    };
  }

  function microphoneMessage(error) {
    var name = error && error.name;
    if (name === "NotAllowedError" || name === "SecurityError") return "Allow microphone access to dictate.";
    if (name === "NotFoundError" || name === "OverconstrainedError") return "No microphone was found.";
    if (name === "NotReadableError") return "The microphone is busy or unavailable.";
    return (error && error.message) || "Dictation failed. Try again.";
  }

  function createDictation(options) {
    options = options || {};
    var active = null;
    function update(run, state, extra) {
      if (active !== run) return;
      run.state = state;
      if (options.onChange) options.onChange(Object.assign({state:state, seconds:run.seconds || 0, levels:run.levels || [], error:""}, extra));
    }
    async function cancel() {
      var run = active;
      active = null;
      if (run && run.live) { run.live.stop(); if (options.onDiscard) options.onDiscard(); }
      if (run) { clearTimeout(run.expiry); run.controller.abort(); if (run.capture) await run.capture.cancel(); }
      if (options.onChange) options.onChange({state:"idle",seconds:0,levels:[],error:""});
    }
    async function fail(run, error) {
      if (active !== run) return;
      if (run.live) run.live.stop();
      clearTimeout(run.expiry); run.controller.abort();
      if (run.capture) await run.capture.cancel().catch(function () {});
      update(run,"error",{error:options.immediate ? microphoneMessage(error) : error.message || "Dictation failed. Try again."});
      active = null;
    }
    // Silence is an ordinary outcome for callers that handle it.
    function empty(run) {
      if (run.live) run.live.stop();
      options.onEmpty();
      update(run,"idle"); active = null;
    }
    async function done() {
      var run = active;
      if (run && run.state === "connecting") {run.finishRequested=true;return;}
      if (!run || !run.capture || ["recording","paused"].indexOf(run.state) < 0) return;
      clearTimeout(run.expiry);
      update(run,"processing");
      try {
        if (options.onEmpty && run.capture.captured() < 0.25) {
          await run.capture.cancel();
          if (active === run) empty(run);
          return;
        }
        var audio = await run.capture.stop();
        run.capture = null;
        if (active !== run) return;
        var form = new FormData(); form.append("audio",audio,"dictation.wav");
        if (run.live && run.live.finish) {
          var streamId = await run.live.finish();
          if (active !== run) return;
          if (streamId) form.append("stream_id", streamId);
        }
        var language = options.getLanguage && options.getLanguage();
        if (language) form.append("language",language);
        var result = await client.request(run.endpoints.dictation_transcribe,{method:"POST",body:form,signal:AbortSignal.any([run.controller.signal,AbortSignal.timeout(490000)])});
        if (active !== run) return;
        if (options.onEmpty && result && !String(result.text || "").trim()) { empty(run); return; }
        if (!result || !String(result.text || "").trim()) throw new Error("No speech was recognized. Try again closer to the microphone.");
        if (run.live) run.live.stop();
        var text = result.text;
        if (run.speech && run.speech.cleanup_enabled && run.endpoints.speech_cleanup) {
          if (options.onPartial && text !== run.partial) { run.partial = text; options.onPartial(text); }
          run.cleanup = new AbortController();
          var skipped = new Promise(function (resolve) { run.skip = function () { run.cleanup.abort(); resolve(null); }; });
          update(run,"processing",{cleaning:true});
          var around = (options.getContext && options.getContext()) || {};
          var cleaned = await Promise.race([skipped, Promise.resolve().then(function () {
            return client.request(run.endpoints.speech_cleanup, {method:"POST", headers:{"Content-Type":"application/json"},
              body:JSON.stringify({transcript:result.text, before:String(around.before || "").slice(-4000), after:String(around.after || "").slice(0, 4000)}),
              signal:AbortSignal.any([run.controller.signal, run.cleanup.signal, AbortSignal.timeout(60000)])});
          }).catch(function () { return run.cleanup.signal.aborted ? null : {status:"unavailable"}; })]);
          run.skip = null;
          if (active !== run) return;
          if (cleaned && cleaned.status === "ready" && String(cleaned.text || "").trim()) text = cleaned.text;
          else if (cleaned && cleaned.status !== "off" && options.onNotice) options.onNotice(cleaned.detail || "Cleanup was unavailable, so the original transcript was kept.");
        }
        if (options.onTranscript) options.onTranscript(text);
        if (options.onLanguage) options.onLanguage(result.language,result.requested_language || language || "auto");
        window.dispatchEvent(new CustomEvent("vellum:dictation-history"));
        update(run,result.history_error ? "error" : "idle",result.history_error ? {error:result.history_error} : {}); active = null;
      } catch (error) { await fail(run,error); }
    }
    return {
      start: async function () {
        if (active) return;
        var run = {controller:new AbortController(),state:"connecting",seconds:0,levels:[]};
        var speech = options.speech ? window.VellumApi.speech : null;
        var known = speech && speech.cached();
        // A take known to need setup never flashes the recording view.
        var unsure = !!(known && ["ready","transcribing"].indexOf(known.state) < 0);
        active = run; if (!unsure) update(run,"connecting");
        var limit = 300, early = [], opening = null;
        function open() {
          var chosen = (run.speech || known || {}).microphones;
          return capture({maxSeconds:limit,onLimit:done,
            frameSize:speech ? 2048 : 0,
            microphones:speech && chosen && chosen.length ? speech.recordingMic(chosen) : null,
            onFrame:!options.onPartial ? null : function (data, rate) {
              if (run.live) run.live.push(data, rate);
              else if (!run.endpoints) early.push([data, rate]);
            },
            onLevel:function (level,seconds) {
              run.seconds=seconds; run.levels=run.levels.slice(-79).concat(level);
              if (options.immediate && seconds >= limit) { void done(); return; }
              if (run.state !== "connecting") update(run,run.state);
            },
            onError:function (error) {void fail(run,error);}});
        }
        // Immediate mode opens the microphone while the backend is being checked.
        if (options.immediate && !unsure) { opening = open(); opening.catch(function () {}); }
        try {
          var signal = AbortSignal.any([run.controller.signal,AbortSignal.timeout(8000)]);
          var contract = await client.request("/api/capabilities",{signal:signal});
          var feature = contract.features && contract.features.voice;
          var endpoints = feature && feature.endpoints;
          if (!feature || !feature.enabled || !endpoints.dictation_status || !endpoints.dictation_prepare || !endpoints.dictation_transcribe) throw new Error("Local dictation is unavailable. Restart the Vellum backend and try again.");
          var status;
          if (speech && endpoints.speech_status) {
            run.speech = await speech.status();
            if (active !== run) throw new Error("cancelled");
            if (run.speech.state === "missing-model" && options.onSetup) {
              if (opening) opening.then(function (recording) { return recording.cancel(); }).catch(function () {});
              update(run,"idle"); active = null;
              options.onSetup(run.speech);
              return;
            }
            if (["ready","transcribing"].indexOf(run.speech.state) < 0) {
              throw new Error(run.speech.state === "off" && run.speech.provider === "off" ? "Voice input is off. Turn it on in Voice settings." : run.speech.detail || "Voice input is unavailable.");
            }
            status = run.speech;
            if (unsure) { update(run,"connecting"); opening = open(); opening.catch(function () {}); }
            // The first streamed chunk loads the model itself.
            var prepared = client.request(endpoints.dictation_prepare,{method:"POST",signal:signal});
            if (run.speech.legacy) await prepared; else prepared.catch(function () {});
          } else {
            status = await client.request(endpoints.dictation_status,{signal:signal,cache:"no-store"});
            if (!status.available) throw new Error(status.detail || "Local dictation is not installed.");
            await client.request(endpoints.dictation_prepare,{method:"POST",signal:signal});
          }
          if (active !== run) throw new Error("cancelled");
          run.endpoints = endpoints;
          limit = Math.min(300,status.max_input_seconds || 300);
          var live = run.speech ? run.speech.live : "preview";
          if (options.onPartial && live === "stream" && run.endpoints.speech_stream) {
            run.live = createSpeechStream({
              endpoint:run.endpoints.speech_stream,
              alive:function () { return active === run; },
              onText:function (text) { if (text && text !== run.partial) { run.partial = text; options.onPartial(text); } },
            });
            early.forEach(function (frame) { run.live.push(frame[0], frame[1]); });
          }
          // Live words are opt-in, and older backends do not offer them.
          else if (options.onPartial && live === "preview" && run.endpoints.dictation_partial) {
            run.live = createLivePreview({
              endpoint:run.endpoints.dictation_partial, signal:run.controller.signal,
              getLanguage:function () { return options.getLanguage && options.getLanguage(); },
              alive:function () { return active === run; },
              paused:function () { return run.state === "paused"; },
              onText:function (text) { if (text && text !== run.partial) { run.partial = text; options.onPartial(text); } },
            });
            early.forEach(function (frame) { run.live.push(frame[0], frame[1]); });
          }
          early = [];
          var recording = await (opening || open());
          if (active !== run) { await recording.cancel(); return; }
          run.capture = recording;
          run.expiry = setTimeout(function () {void fail(run,new Error("Dictation timed out. Start a new recording."));},900000);
          update(run,"recording");
          if (run.finishRequested) void done();
        } catch (error) {
          if (opening && !run.capture) opening.then(function (recording) { return recording.cancel(); }).catch(function () {});
          await fail(run,error);
        }
      },
      pause: function () {var run=active; if (run && run.state==="recording") {run.capture.pause(); update(run,"paused"); if (run.live) run.live.flush();}},
      resume: function () {var run=active; if (run && run.state==="paused") {run.capture.resume(); update(run,"recording");}},
      skip: function () { if (active && active.skip) active.skip(); },
      done:done, cancel:cancel,
    };
  }

  var dictationRoutes;
  async function dictationEndpoint(name) {
    if (!dictationRoutes) dictationRoutes=client.request("/api/capabilities").then(function (contract) {
      var voice=contract.features && contract.features.voice;
      if (!voice || !voice.enabled) throw new Error("Local dictation is unavailable.");
      return voice.endpoints;
    }).catch(function(error){dictationRoutes=null;throw error;});
    var routes=await dictationRoutes;
    if (!routes[name]) throw new Error("Restart the Vellum backend to load dictation settings.");
    return routes[name];
  }
  async function dictationRead(name,params) {
    var route=await dictationEndpoint(name);
    var query=params ? "?"+new URLSearchParams(params).toString() : "";
    return client.request(route+query,{cache:"no-store",signal:AbortSignal.timeout(10000)});
  }
  async function downloadDictation(entryId) {
    if (!/^[a-f0-9]{32}$/.test(entryId)) throw new Error("Invalid recording.");
    var route=(await dictationEndpoint("dictation_recording")).replace("{entry_id}",entryId);
    var response=await fetch(client.backendBase()+route,{cache:"no-store",signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error(response.status===404 ? "This transcript has no saved recording." : "The recording could not be downloaded. Try again.");
    var url=URL.createObjectURL(await response.blob());
    var link=document.createElement("a");link.href=url;link.download="vellum-dictation-"+entryId+".wav";
    document.body.appendChild(link);link.click();link.remove();setTimeout(function(){URL.revokeObjectURL(url);},1000);
  }
  function languageName(code) {
    if (code === "auto") return "Auto detect";
    if (!code || code === "unknown") return "Unknown";
    try { return new Intl.DisplayNames(["en"],{type:"language"}).of(code) || code; }
    catch (_) { return code; }
  }

  window.VellumApi.voice = Object.assign(window.VellumApi.voice || {}, {
    dictationPreferences:function () {return dictationRead("dictation_preferences");},
    dictationHistory:function (params) {return dictationRead("dictation_history",params);},
    downloadDictation:downloadDictation, languageName:languageName,
    createDictation:createDictation, appendDictation:appendDictation, createLiveDraft:createLiveDraft,
  });
})();
