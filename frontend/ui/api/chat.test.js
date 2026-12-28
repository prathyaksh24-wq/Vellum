import { beforeEach, describe, expect, test, vi } from "vitest";

function sseStream(chunks) {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
}

async function loadChatApi(fetchImpl) {
  vi.resetModules();
  window.VellumApi = {
    client: {
      backendBase: () => "http://127.0.0.1:8000",
      jsonOptions: (method, body, signal) => ({
        method,
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    },
  };
  globalThis.fetch = fetchImpl;
  await import("../../../design/Velllum/uploads/api/chat.js");
  return window.VellumApi.chat;
}

test('HTTP and rendering failures are not mislabeled as an unreachable API',async()=>{
  const api=await loadChatApi(async()=>({ok:false,status:503}));
  let failure;
  try {await api.stream({},{});} catch(error) {failure=error;}
  expect(api.failureMessage(failure)).toContain('HTTP 503');
  expect(api.failureMessage(new Error('render callback failed'))).not.toContain('unreachable');
  expect(api.failureMessage(new TypeError('Failed to fetch'))).toContain('unreachable');
});

describe("Vellum default chat stream trace", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test("keeps context compaction activity and budget metadata while streaming the answer", async () => {
    const api = await loadChatApi(async () => ({ok:true, body:sseStream([
      'event: response.created\ndata: {"thread_id":"context-qa"}\n\n',
      'event: agent.activity\ndata: {"activity":{"id":"compact-1","type":"context_compacted","label":"Keeping earlier conversation context","status":"completed","metadata":{"context_window":32768,"estimated_input_tokens":14000,"compacted":true}}}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"ORBIT launches on 23 November."}\n\n',
      'event: response.completed\ndata: {"response":{"thread_id":"context-qa","output_text":"ORBIT launches on 23 November.","tools":[],"sources":[]}}\n\n',
    ])}));
    const activities = [], traces = [];
    let answer = "";
    await api.stream({message:"What date did we choose?",thread_id:"context-qa"}, {
      activity:items => activities.push(items), trace:value => traces.push(value), delta:value => {answer=value;},
    });
    expect(activities.flat()).toContainEqual(expect.objectContaining({type:"context_compacted",status:"completed",
      metadata:expect.objectContaining({context_window:32768,compacted:true})}));
    expect(traces.at(-1).status).toBe("done");
    expect(answer).toBe("ORBIT launches on 23 November.");
  });

  test('does not submit music until its existing player device is ready', async () => {
    const fetchImpl = vi.fn(async () => ({ok:true,body:sseStream([
      'event: response.completed\ndata: {"response":{"output_text":"Playing","tools":["music_agent"]}}\n\n',
    ])}));
    const api = await loadChatApi(fetchImpl);
    let release;
    const playbackRequest = {ready:new Promise(resolve => {release=resolve;}),complete:vi.fn(async () => {})};
    const pending = api.stream({message:'play a song'}, {playbackRequest});
    expect(fetchImpl).not.toHaveBeenCalled(); release(); await pending;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(playbackRequest.complete).toHaveBeenCalledWith(expect.objectContaining({tools:['music_agent']}));
  });

  test('failed player readiness cannot send a request that silently uses another device', async () => {
    const fetchImpl=vi.fn(); const api=await loadChatApi(fetchImpl);
    await expect(api.stream({message:'play a song'}, {playbackRequest:{ready:Promise.reject(new Error('player unavailable'))}})).rejects.toThrow('player unavailable');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test("emits visible activity trace updates from semantic SSE events", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1","created_at":"2026-06-17T07:00:00Z"}\n\n',
        'event: response.output_item.added\ndata: {"item":{"id":"i1","type":"subagent_call","name":"SportsAgent","label":"Routed to SportsAgent","detail":"next f1 race","status":"in_progress"}}\n\n',
        'event: response.output_item.added\ndata: {"item":{"id":"i2","type":"source","source":{"url":"https://www.formula1.com/en/racing/2026","title":"F1 calendar","domain":"formula1.com","snippet":"Next round is Austria."}}}\n\n',
        'event: response.output_text.delta\ndata: {"delta":"Austria"}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Austria","tools":["sports_agent"],"sources":[{"url":"https://www.formula1.com/en/racing/2026","domain":"formula1.com"}]}}\n\n',
      ]),
    }));
    const traces = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "next f1 race", thread_id: "t1" },
      { trace: (trace) => traces.push(trace) },
    );

    expect(traces[0]).toMatchObject({ status: "thinking", steps: [{ label: "Thinking" }] });
    expect(traces.some((trace) => trace.steps.some((step) => step.label === "Routed to SportsAgent"))).toBe(true);
    expect(traces.some((trace) => trace.sources.some((source) => source.domain === "formula1.com"))).toBe(true);
    expect(traces.at(-1)).toMatchObject({
      status: "done",
      elapsedSeconds: expect.any(Number),
      sources: [{ url: "https://www.formula1.com/en/racing/2026", domain: "formula1.com" }],
      tools: ["sports_agent"],
    });
  });

  test("keeps final trace done when a late item completion arrives after response.completed", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1"}\n\n',
        'event: response.output_item.added\ndata: {"item":{"id":"tool-1","type":"tool_call","name":"web_search","label":"Searching web","status":"in_progress"}}\n\n',
        'event: response.output_text.delta\ndata: {"delta":"Answer"}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Answer","tools":["web_search"],"sources":[]}}\n\n',
        'event: response.output_item.done\ndata: {"item":{"id":"tool-1","type":"tool_call","name":"web_search","status":"completed"}}\n\n',
      ]),
    }));
    const traces = [];
    const done = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "search", thread_id: "t1" },
      {
        trace: (trace) => traces.push(trace),
        done: (final) => done.push(final),
      },
    );

    expect(done).toHaveLength(1);
    expect(traces.at(-1).status).toBe("done");
    expect(traces.at(-1).completedAt).toEqual(expect.any(Number));
  });

  test("emits activity updates for streamed function call arguments", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1"}\n\n',
        'event: response.output_item.added\ndata: {"item":{"id":"fn-1","type":"function_call","name":"web_search","label":"Preparing web_search","status":"in_progress","arguments":""}}\n\n',
        'event: response.function_call_arguments.delta\ndata: {"item_id":"fn-1","delta":"{\\"query\\":"}\n\n',
        'event: response.function_call_arguments.delta\ndata: {"item_id":"fn-1","delta":"\\"f1\\"}"}\n\n',
        'event: response.function_call_arguments.done\ndata: {"item_id":"fn-1","arguments":"{\\"query\\":\\"f1\\"}"}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Done","tools":["web_search"],"sources":[]}}\n\n',
      ]),
    }));
    const activities = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "search", thread_id: "t1" },
      { activity: (items) => activities.push(items) },
    );

    expect(activities.some((items) => items.some((item) => item.id === "fn-1" && item.detail.includes('"query"')))).toBe(true);
    expect(activities.at(-1).some((item) => item.id === "fn-1" && item.status === "completed")).toBe(true);
  });

  test("routes agent activity lifecycle events to activity trace without changing text deltas", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1"}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"a1","type":"thinking_started","label":"Thinking...","status":"in_progress"}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"a2","type":"tool_call_started","name":"web_search","label":"Using web_search...","detail":"f1 calendar","status":"in_progress"}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"s1","type":"source_reading","label":"Reading Formula 1...","status":"in_progress","source":{"url":"https://www.formula1.com/en/racing/2026","domain":"formula1.com","provider_label":"Formula 1"}}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"a3","type":"final_answer_started","label":"Writing answer...","status":"in_progress"}}\n\n',
        'event: response.output_text.delta\ndata: {"delta":"Austria"}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Austria","tools":["web_search"],"sources":[{"url":"https://www.formula1.com/en/racing/2026","domain":"formula1.com"}]}}\n\n',
      ]),
    }));
    const activities = [];
    const traces = [];
    const deltas = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "next f1 race", thread_id: "t1" },
      {
        activity: (items) => activities.push(items),
        trace: (trace) => traces.push(trace),
        delta: (text, delta) => deltas.push({ text, delta }),
      },
    );

    expect(deltas).toEqual([{ text: "Austria", delta: "Austria" }]);
    expect(activities.some((items) => items.some((item) => item.type === "tool_call_started" && item.label === "Searching the web"))).toBe(true);
    expect(activities.some((items) => items.some((item) => item.type === "source_reading" && item.source.domain === "formula1.com"))).toBe(true);
    expect(traces.some((trace) => trace.steps.some((step) => step.label === "Writing answer"))).toBe(true);
  });

  test("keeps one growing event for streamed reasoning instead of a copy per update", async () => {
    const step = (detail, status = "in_progress") => 'event: agent.activity\ndata: ' + JSON.stringify({ activity: { id: "r1", type: "model_reasoning", label: "Reasoning", detail, status } }) + '\n\n';
    const api = await loadChatApi(vi.fn(async () => ({ ok: true, body: sseStream([
      step("a"), step("ab"), step("abc"), step("different"), step("different", "completed"),
      'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"ok"}}\n\n',
    ]) })));
    const activities = [];
    await api.stream({ message: "x", thread_id: "t1" }, { activity: (items) => activities.push(items) });
    const item = activities.at(-1).find((row) => row.id === "r1");
    expect(item.events.map((event) => [event.detail, event.status])).toEqual([
      ["abc", "in_progress"], ["different", "in_progress"], ["different", "completed"],
    ]);
  });

  test("normalizes sub-agent, SerpAPI, saved-page, and Obsidian activity labels", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1"}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"yt","type":"sub_agent_started","name":"YoutubeAgent","status":"in_progress"}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"x","type":"sub_agent_started","name":"XAgent","status":"in_progress"}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"serp","type":"tool_call_started","name":"serpapi","status":"in_progress"}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"page","type":"tool_call_started","name":"read_file","status":"in_progress"}}\n\n',
        'event: agent.activity\ndata: {"activity":{"id":"obs","type":"tool_call_started","name":"obsidian_api","status":"in_progress"}}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Done","tools":["youtube_agent","x_agent","serpapi","read_file","obsidian_api"],"sources":[]}}\n\n',
      ]),
    }));
    const activities = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "test labels", thread_id: "t1" },
      { activity: (items) => activities.push(items) },
    );

    const labels = activities.flat().map((item) => item.label);
    expect(labels).toContain("Calling YouTube Agent");
    expect(labels).toContain("Calling X Agent");
    expect(labels).toContain("Searching with SerpAPI");
    expect(labels).toContain("Reading a saved page");
    expect(labels).toContain("Reading Obsidian");
  });

  test("exposes stream abort controller to the UI", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1"}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Done","tools":[],"sources":[]}}\n\n',
      ]),
    }));
    const controllers = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "test abort controller", thread_id: "t1" },
      { controller: (controller) => controllers.push(controller) },
    );

    expect(controllers).toHaveLength(1);
    expect(controllers[0]).toBeInstanceOf(AbortController);
    expect(fetchImpl.mock.calls[0][1].signal).toBe(controllers[0].signal);
  });

  test("delivers App Action receipts without changing response text handling", async () => {
    const receipt = {
      receipt_id: "receipt-1",
      request_id: "request-1",
      action_id: "ui.sidebar.set",
      action_version: "1",
      source: "nlp",
      status: "applied",
      result: { workspace_layout_patch: { version: 1, base_revision: 0, revision: 1, surfaces: { sidebar: { visible: false } } } },
    };
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: response.created\ndata: {"thread_id":"t1"}\n\n',
        'event: app.action.requested\ndata: {"request":{"action_id":"ui.sidebar.set"}}\n\n',
        'event: app.action.receipt\ndata: {"receipt":' + JSON.stringify(receipt) + '}\n\n',
        'event: response.output_text.delta\ndata: {"delta":"Sidebar hidden."}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Sidebar hidden.","tools":[],"sources":[]}}\n\n',
      ]),
    }));
    const requested = [];
    const receipts = [];
    const deltas = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "hide the sidebar", thread_id: "t1" },
      {
        actionRequested: (request) => requested.push(request),
        actionReceipt: (value, turn) => receipts.push({value, turn}),
        delta: (text) => deltas.push(text),
      },
    );

    expect(requested).toEqual([{ action_id: "ui.sidebar.set" }]);
    expect(receipts).toEqual([{value: receipt, turn: {turn_kind: "action"}}]);
    expect(deltas).toEqual(["Sidebar hidden."]);
  });

  test("reports whether an App Action belongs to a mixed conversation turn", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      body: sseStream([
        'event: app.action.requested\ndata: {"request":{"action_id":"ui.sidebar.set"},"turn_kind":"mixed"}\n\n',
        'event: response.completed\ndata: {"response":{"thread_id":"t1","output_text":"Answer","tools":[],"sources":[]}}\n\n',
      ]),
    }));
    const requested = [];
    const api = await loadChatApi(fetchImpl);

    await api.stream(
      { message: "hide the sidebar and answer this", thread_id: "t1" },
      { actionRequested: (request, turn) => requested.push({ request, turn }) },
    );

    expect(requested).toEqual([{
      request: { action_id: "ui.sidebar.set" },
      turn: { turn_kind: "mixed" },
    }]);
  });
});


test('image submissions send the canonical bytes once while retaining the composer preview',async()=>{
  let submitted;
  const api=await loadChatApi(async(_url,options)=>{
    submitted=JSON.parse(options.body);
    return {ok:true,body:sseStream(['event: response.completed\ndata: {"response":{"output_text":"Image answer"}}\n\n'])};
  });
  const dataUrl='data:image/png;base64,'+'A'.repeat(8192);
  const attachment={name:'screenshot.png',mime_type:'image/png',data_url:dataUrl,url:dataUrl,egress_scope:'current_turn',metadata_stripped:true};
  await api.stream({message:'What can you see?',attachments:[attachment]},{});
  expect(submitted.attachments[0].data_url).toBe(dataUrl);
  expect(submitted.attachments[0]).not.toHaveProperty('url');
  expect(submitted.attachments[0]).toMatchObject({egress_scope:'current_turn',metadata_stripped:true});
  expect(attachment.url).toBe(dataUrl);
});

test('attachment validation failures identify the attachment and never echo its payload',async()=>{
  const api=await loadChatApi(async()=>({ok:false,status:422,json:async()=>({detail:[
    {loc:['body','attachments',0,'url'],type:'string_too_long',input:'PRIVATE_IMAGE_PAYLOAD'},
  ]})}));
  let failure;
  try {await api.stream({message:'Describe the image'},{});}catch(error){failure=error;}
  expect(api.failureMessage(failure)).toContain('attachment');
  expect(api.failureMessage(failure)).not.toContain('PRIVATE_IMAGE_PAYLOAD');
  expect(api.failureMessage(failure)).not.toContain('Backend unreachable');
});

describe("Replies that run on the server", () => {
  test("a dropped stream picks the reply up again after the last event it saw", async () => {
    const calls = [];
    const api = await loadChatApi(async (url, options) => {
      calls.push(String(url));
      if (calls.length === 1) return {ok:true, body:sseStream([
        'id: 1\nevent: run.started\ndata: {"run_id":"run_7","kind":"turn","thread_id":"t1"}\n\n',
        'id: 2\nevent: response.output_text.delta\ndata: {"delta":"Hello"}\n\n',
      ])};
      return {ok:true, body:sseStream([
        'id: 3\nevent: response.output_text.delta\ndata: {"delta":" there"}\n\n',
        'id: 4\nevent: response.completed\ndata: {"response":{"output_text":"Hello there","tools":[],"sources":[]}}\n\n',
      ])};
    });
    let done;
    await api.stream({message:"hi", thread_id:"t1"}, {done:value => {done=value;}});
    expect(calls[1]).toBe("http://127.0.0.1:8000/api/chat/runs/t1/events?run_id=run_7&after=2");
    expect(done.text).toBe("Hello there");
  });

  test("background work the app left running is reported with where to listen from", async () => {
    const api = await loadChatApi(async () => ({ok:true, body:sseStream([
      'id: 1\nevent: run.started\ndata: {"run_id":"run_1","kind":"turn","thread_id":"t2"}\n\n',
      'id: 2\nevent: response.output_text.delta\ndata: {"delta":"Tests are running."}\n\n',
      'id: 3\nevent: run.waiting\ndata: {"thread_id":"t2","tasks":["Run the test suite"]}\n\n',
      'id: 4\nevent: response.completed\ndata: {"response":{"output_text":"Tests are running.","tools":[],"sources":[]}}\n\n',
    ])}));
    const waits = [];
    await api.stream({message:"fix CI", thread_id:"t2"}, {waiting:value => waits.push(value)});
    expect(waits).toEqual([{tasks:["Run the test suite"], thread_id:"t2", seq:3}]);
  });

  test("Stop ends the reply on the server; attaching replays a running reply from its start", async () => {
    const calls = [];
    let release;
    const api = await loadChatApi(async (url, options) => {
      calls.push([String(url), options?.method || "GET"]);
      if (String(url).includes("/stop")) return {ok:true};
      return {ok:true, body:new ReadableStream({start(controller) {
        controller.enqueue(new TextEncoder().encode('id: 5\nevent: run.started\ndata: {"run_id":"run_9","kind":"wake","thread_id":"t3"}\n\n'));
        release = () => controller.error(new DOMException("Stopped.", "AbortError"));
      }})};
    });
    let ctl;
    const pending = api.attach({thread_id:"t3", run_id:"run_9"}, {controller:value => {ctl=value;}});
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(calls[0][0]).toBe("http://127.0.0.1:8000/api/chat/runs/t3/events?run_id=run_9");
    ctl.abort(); release();
    await expect(pending).rejects.toThrow();
    expect(calls).toContainEqual(["http://127.0.0.1:8000/api/chat/runs/t3/stop?run_id=run_9", "POST"]);
  });

  test("cumulative answer snapshots replace the reply instead of looping", async () => {
    const api = await loadChatApi(async () => ({ok:true, body:sseStream([
      'event: response.created\ndata: {"thread_id":"snap"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"Hello"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"Hello there"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"Hello there"}\n\n',
      'event: response.completed\ndata: {"response":{"thread_id":"snap","output_text":"Hello there","tools":[],"sources":[]}}\n\n',
    ])}));
    const seen = [];
    await api.stream({message:"Hi", thread_id:"snap"}, {delta:value => seen.push(value)});
    expect(seen.at(-1)).toBe("Hello there");
    expect(seen.every(value => !String(value).includes("HelloHello"))).toBe(true);
  });
});
