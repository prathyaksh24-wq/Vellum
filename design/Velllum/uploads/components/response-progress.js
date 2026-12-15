/* Presentation derived from this response's real lifecycle, never a timed stage loop. */
(function () {
  const ended=status=>['completed','complete','done','failed','error','blocked','cancelled','interrupted','waiting'].includes(status);
  const stamp=item=>{
    const value=item.updatedAt || item.metadata?.occurred_at || item.at;
    const n=typeof value==='number'?value:Date.parse(value);
    return Number.isFinite(n)?n:0;
  };
  const internal=/^(thinking|thinking_started|runtime_preparing|runtime_prepared|engine_status|context_preparing|context_ready|tool_call_preparing|function_call_preparing|function_call_prepared|final_answer.*)$/;
  const human=value=>String(value || '').replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_:.]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase()).replace(/\bWeb Search\b/g,'web search');
  const sourceName=source=>{
    if(source.source_type==='book')return source.title || 'book';
    const provider=source.provider_label || '';
    if(provider && !/^(web|search|source|serpapi|tavily|exa|brave|firecrawl)$/i.test(provider))return provider;
    if(source.domain && source.domain!=='web')return source.domain;
    try{return new URL(source.url).hostname.replace(/^www\./,'');}catch{return source.title || 'source';}
  };
  const commandInput=item=>item.metadata?.input?.arguments || item.metadata?.input || {};
  const isCommand=item=>item.name==='run_command' || item.name==='tool_call' && item.metadata?.input?.name==='run_command';
  // The checklist has its own card; its updates are not steps of the work.
  const PLAN_TOOLS=/^(?:update_plan|next_step|TodoWrite|TaskCreate|TaskUpdate|TaskList|TaskGet)$/;
  const isPlan=item=>['task_plan','next_step','turn_changes'].includes(item.type) || PLAN_TOOLS.test(item.name || '') || item.name==='tool_call' && PLAN_TOOLS.test(item.metadata?.input?.name || item.metadata?.input?.tool_name || '');
  function taskPlan(msg) {
    const found=[...(msg.trace?.steps || []),...(msg.activity || [])].filter(item=>item?.type==='task_plan' && Array.isArray(item.metadata?.steps)).sort((a,b)=>stamp(a)-stamp(b)).at(-1);
    if(!found)return null;
    const steps=found.metadata.steps.filter(step=>step && step.content);
    return steps.length?{intro:String(found.metadata.intro || ''),steps}:null;
  }
  function workItems(msg) {
    const entries=new Map();
    for(const item of [...(msg.trace?.steps || []),...(msg.activity || [])]) {
      if(!item || internal.test(item.type || '') || item.id==='thinking' || isPlan(item))continue;
      // Memory lookups are Vellum's own housekeeping, not steps of the task.
      if(/^memory_(recall|retriev)/.test(item.type || '') || /^(memory_orchestrator|memory_search)$/.test(item.name || ''))continue;
      const id=item.id || item.type+'-'+(item.name || '');
      // A step's finish keeps what its start said it acted on ("Searched “…”"), when the finish leaves it out.
      const before=entries.get(id);
      entries.set(id,{...before,...item,...(before?.metadata || item.metadata?{metadata:{...before?.metadata,...item.metadata}}:{})});
    }
    const rows=[];
    for(const item of entries.values()) {
      if(item.metadata?.reported_after_completion && item.name && rows.some(row=>row.name===item.name && !row.metadata?.reported_after_completion))continue;
      // Context bookkeeping shows only when it really compacted the conversation.
      if(item.type==='context_compacted' && (item.metadata?.compacted===false || /already fits/i.test(item.label || '')))continue;
      // A question the agent asks shows as its own card with buttons, not as a step.
      if(/^(AskUserQuestion|ask_user)$/.test(item.name || ''))continue;
      // An agent loading one of its own tools is housekeeping, not a step of the task.
      if(item.name==='ToolSearch')continue;
      // Argument token events are preparation, not additional tool executions.
      if(item.type==='function_call' && !item.name)continue;
      if(item.type==='function_call' && [...entries.values()].some(other=>other!==item && other.name===item.name && /^tool_call/.test(other.type || '')))continue;
      // A terminal command has its own row with live output; its tool call is the same run.
      if(item.type!=='terminal_command' && isCommand(item) && [...entries.values()].some(other=>other.type==='terminal_command' && other.metadata?.command===String(commandInput(item)?.command || '').trim()))continue;
      const input=item.metadata?.input || item.input || (item.type==='terminal_command'?item.id:undefined);
      const key=item.source ? 'source:'+ (item.source.url || item.source.id || item.id) : null;
      const duplicate=rows.find(row=>key ? row.workKey===key : item.name && row.name===item.name && JSON.stringify(row.metadata?.input || row.input || '')===JSON.stringify(input || '') && stamp(item)>=stamp(row) && Math.abs(stamp(item)-stamp(row))<1000);
      if(duplicate)Object.assign(duplicate,item,{id:duplicate.id,at:duplicate.at,workKey:key});
      else rows.push({...item,id:item.id || 'work-'+rows.length,workKey:key});
    }
    return rows;
  }
  // The coding apps' own tools (Claude Code, Codex) in plain words, with what they acted on.
  // The command itself, not the shell an agent wrapped it in: Codex on Windows runs
  // "...\\powershell.exe" -Command '<the command>', and others bash -lc '<the command>'.
  function bareCommand(value) {
    let text=String(value || '').trim();
    const wrapped=text.match(/^"?[^"\s]*?(?:powershell|pwsh|bash|sh|zsh|cmd)(?:\.exe)?"?\s+(?:-NoProfile\s+|-NoLogo\s+)*(?:-Command|-c|-lc|\/c)\s+([\s\S]+)$/i);
    if(wrapped)text=wrapped[1].trim().replace(/^(['"])([\s\S]*)\1$/,'$2');
    return text.replace(/\\\\/g,'\\');
  }
  function codingLabel(name,input,done) {
    let given=input;
    if(typeof given==='string')try{given=JSON.parse(given);}catch{
      // A long input arrives cut short: still read the file it names.
      const path=given.match(/"(?:file_path|path|notebook_path)"\s*:\s*"((?:[^"\\]|\\.)*)"/);
      given=path?{file_path:path[1].replace(/\\\\/g,'\\')}:/^\s*\{/.test(given)?{}:{command:given};
    }
    given=given && typeof given==='object'?given:{};
    const file=String(given.file_path || given.path || given.notebook_path || given.absolute_path || given.abs_path || given.filePath || given.target_file || '').split(/[\\/]/).at(-1);
    const short=value=>String(value || '').split('\n')[0].slice(0,70);
    const size=()=>{
      const pairs=Array.isArray(given.edits)?given.edits:[given],lines=key=>pairs.reduce((sum,edit)=>sum+(edit?.[key]?String(edit[key]).split('\n').length:0),0);
      return given.old_string===undefined && !given.edits?'':' +'+lines('new_string')+' −'+lines('old_string');
    };
    // An ACP agent's step without a file or pattern Vellum can read: its own title already says it ("Read README").
    if(/^(Read|Edit|MultiEdit|Write|Grep|Glob|WebFetch)$/.test(name) && !file && !given.pattern && !given.url && given.description)return short(given.description);
    switch(name) {
      case 'Bash': case 'PowerShell': case 'command': case 'shell': return (done?'Ran ':'Running ')+(short(given.description || bareCommand(given.command)) || 'a command');
      case 'Read': return (done?'Read ':'Reading ')+(file || 'a file');
      case 'Edit': case 'MultiEdit': case 'NotebookEdit': return (done?'Edited ':'Editing ')+(file || 'a file')+size();
      case 'file change': {const paths=Array.isArray(given)?given:[];return (done?'Edited ':'Editing ')+(paths.length>1?paths.length+' files':String(paths[0]?.path || 'a file').split(/[\\/]/).at(-1));}
      case 'Write': return (done?'Wrote ':'Writing ')+(file || 'a file');
      case 'Grep': case 'Glob': return (done?'Searched for ':'Searching for ')+(short(given.pattern) || 'files');
      case 'WebFetch': return (done?'Read ':'Reading ')+(short(given.url) || 'a page');
      case 'WebSearch': return (done?'Searched the web for ':'Searching the web for ')+short(given.query);
      case 'Task': case 'Agent': return short(given.description) || '';
      default: return '';
    }
  }
  // A connected app's tool by the app's name and what it does: "Slack · send message".
  const APPS={slack:'Slack',notion:'Notion',linear:'Linear',github:'GitHub',gmail:'Gmail',gdrive:'Google Drive',drive:'Google Drive',calendar:'Calendar',gcal:'Calendar',
    spotify:'Spotify',asana:'Asana',airtable:'Airtable',clickup:'ClickUp',discord:'Discord',youtube:'YouTube',obsidian:'Obsidian',jira:'Jira',confluence:'Confluence',
    figma:'Figma',apify:'Apify',district:'District',todoist:'Todoist',trello:'Trello',hubspot:'HubSpot',stripe:'Stripe',vercel:'Vercel',sentry:'Sentry',telegram:'Telegram',whatsapp:'WhatsApp'};
  function appTool(name) {
    const parts=String(name || '').split(/__|[_\-:.\s]+/).filter(Boolean);
    const at=parts.findIndex(part=>APPS[part.toLowerCase()]);
    if(at<0)return null;
    const app=APPS[parts[at].toLowerCase()];
    const action=parts.slice(at+1).filter(part=>!APPS[part.toLowerCase()] && !/^(mcp|api|tool|read|write)$/i.test(part)).join(' ').toLowerCase();
    return {app,action};
  }
  // Vellum's own tools by what each call did, so three searches read as three different steps.
  const bareTool=name=>String(name || '').split('__').at(-1);
  function inputOf(input) {
    if(typeof input==='string')try{input=JSON.parse(input);}catch{return {};}
    return input && typeof input==='object' && !Array.isArray(input)?(input.arguments && typeof input.arguments==='object'?input.arguments:input):{};
  }
  function siteOf(url) {
    try{const at=new URL(/^[a-z]+:/i.test(url)?url:'https://'+url);return (at.hostname.replace(/^www\./,'')+(at.pathname.length>1?at.pathname:'')).slice(0,60);}catch{return String(url || '').slice(0,60);}
  }
  function stepLabel(name,input,done) {
    const given=inputOf(input), quote=value=>{const text=String(value || '').replace(/\s+/g,' ').trim();return text?'“'+(text.length>60?text.slice(0,59)+'…':text)+'”':'';};
    const verb=(past,now)=>done?past:now;
    switch(bareTool(name).trim().toLowerCase().replace(/[\s-]+/g,'_')) {
      case 'web_search': case 'search_web': case 'web_research': case 'websearch': {
        const query=given.query || given.q || given.search_query || (Array.isArray(given.queries)?given.queries[0]:'');
        return verb('Searched ','Searching ')+(quote(query) || 'the web');
      }
      case 'web_extract': case 'web_extract_pages': case 'web_fetch': {
        const url=given.url || (Array.isArray(given.urls)?given.urls[0]:'');
        return verb('Read ','Reading ')+(url?siteOf(url):'a page')+(Array.isArray(given.urls) && given.urls.length>1?' and '+(given.urls.length-1)+' more':'');
      }
      case 'browser_navigate': return verb('Opened ','Opening ')+(given.url?siteOf(given.url):'a page');
      case 'browser_snapshot': return verb('Read the page','Reading the page');
      case 'browser_click': return verb('Clicked ','Clicking ')+(quote(given.element) || 'on the page');
      case 'browser_type': return verb('Typed ','Typing ')+(quote(given.text) || 'on the page');
      case 'browser_scroll': return verb('Scrolled ','Scrolling ')+(given.direction || 'down');
      case 'browser_press': case 'browser_press_key': return verb('Pressed ','Pressing ')+(given.key || 'a key');
      case 'browser_back': return verb('Went back','Going back');
      case 'browser_forward': return verb('Went forward','Going forward');
      case 'browser_reload': return verb('Reloaded the page','Reloading the page');
      case 'browser_hover': return verb('Pointed at ','Pointing at ')+(quote(given.element) || 'an element');
      case 'browser_select_option': return verb('Chose ','Choosing ')+(quote(given.value) || 'an option');
      case 'browser_vision': case 'browser_get_images': return verb('Looked at the page','Looking at the page');
      case 'browser_wait': return verb('Waited for the page','Waiting for the page');
      case 'browser_close': return verb('Closed the browser','Closing the browser');
      case 'browser_console': return verb('Read the page console','Reading the page console');
      case 'browser_tabs': {
        const act=given.tab_action || given.action || 'list';
        return act==='new'?verb('Opened a tab','Opening a tab')+(given.url?' · '+siteOf(given.url):''):act==='close'?verb('Closed a tab','Closing a tab'):act==='select'?verb('Switched tabs','Switching tabs'):verb('Listed tabs','Listing tabs');
      }
      case 'vellum_chats': {
        const named=given.name?' · '+String(given.name).slice(0,60):'';
        switch(given.action || 'list') {
          case 'start_thread': return verb('Started thread','Starting thread')+named;
          case 'create_project': return verb('Created project','Creating project')+named;
          case 'move_to_project': return verb('Moved a chat to a project','Moving a chat to a project')+named;
          case 'project_memory': return verb('Updated project memory','Updating project memory');
          case 'archive': return verb('Archived chats','Archiving chats');
          case 'delete': return verb('Deleted chats','Deleting chats');
          default: return verb('Listed chats','Listing chats');
        }
      }
      default: return '';
    }
  }
  // "Used Notes · meeting.md": a tool without its own wording still says what it acted on.
  function namedTarget(input) {
    const given=inputOf(input);
    for(const key of ['query','title','name','url','path','file_path','text','prompt','task','command']) {
      const value=given[key];
      if(typeof value==='string' && value.trim())return ' · '+(key==='url'?siteOf(value):value.replace(/\s+/g,' ').trim().slice(0,60));
    }
    return '';
  }
  function workLabel(item) {
    const failed=['failed','error','blocked'].includes(item.status), done=ended(item.status);
    const type=item.type || '', name=item.name || '';
    if(type==='terminal_command') {
      const phase=item.metadata?.phase, command=bareCommand(item.metadata?.command).split('\n')[0].slice(0,80);
      const verb=phase==='approval' && !done?'Waiting for your approval':phase==='denied' || phase==='expired'?'Did not run':phase==='stopped' || item.status==='interrupted'?'Stopped':done?'Ran':'Running';
      return verb+(command?' · '+command:'');
    }
    if(failed) {
      // Still what it tried ("Ran py hello.py"); the row's "1 failed" says how it went.
      const tried=codingLabel(name,item.metadata?.input,true);
      if(tried)return tried;
      const evidence=[name,item.detail,item.metadata?.output].map(v=>typeof v==='string'?v:JSON.stringify(v || '')).join(' ');
      return (/serpapi/i.test(evidence)?'SerpAPI search':human(name) || 'Tool')+(item.status==='blocked'?' blocked':' failed');
    }
    if(item.source)return (/reading/.test(type)?done?'Read ':'Reading ':'Found ')+sourceName(item.source);
    if(name==='conversation_history')return done?'Searched past chats':'Searching past chats';
    if(name==='memory_orchestrator')return done?'Checked memory':'Checking memory';
    if(name==='delegate_to_agent') {
      const target=item.metadata?.input?.agent_id;
      return (done?'Asked ':'Asking ')+(target?human(target).replace(/ ?Agent$/,' agent'):'an agent');
    }
    if(name==='tool_search')return done?'Searched tools':'Searching tools';
    if(name==='tool_describe')return done?'Read tool details':'Reading tool details';
    if(name==='tool_call') {
      const inner=item.metadata?.input?.name || item.metadata?.input?.tool_name;
      if(inner)return workLabel({...item,name:inner});
    }
    const coding=codingLabel(name,item.metadata?.input,done);
    if(coding)return coding;
    if(name==='cronjob')return done?'Updated scheduled task':'Scheduling task';
    if(name==='agent_desktop' || name==='computer_use') {
      const command=item.metadata?.input?.command;
      return (done?'Used the computer':'Using the computer')+(command?' · '+command:'');
    }
    const said=stepLabel(name,item.metadata?.input,done);
    if(said)return said;
    const connected=appTool(name);
    if(connected)return connected.app+(connected.action?' · '+connected.action:'');
    if(/sub.?agent/.test(type))return human(name) || item.label || 'Agent';
    if(/model_reasoning|reasoning_summary/.test(type))return 'Thinking';
    const label=item.label && !/^(Agent activity|Activity)$/.test(item.label) ? item.label.replace(/\.{3}$/, '') : (done?'Used ':'Using ')+human(name || 'tool');
    return /^(Used|Using) /.test(label)?label+namedTarget(item.metadata?.input):label;
  }
  function responseProgress(msg) {
    const status=msg.responseStatus || msg.trace?.status;
    if(!msg.streaming || ended(status) || msg.phase==='queued')return {active:false,state:'base',label:status==='cancelled'?'Stopped':status==='error'?'Response interrupted':'Complete'};
    const all=workItems(msg);
    const answering=!!msg.text || msg.phase==='answering' || status==='answering';
    const answerStart=Math.max(0,...(msg.trace?.steps || []).filter(item=>/^final_answer/.test(item.type || '')).map(stamp));
    const live=all.filter(item=>!item.metadata?.reported_after_completion && (!answering || answerStart>0 && stamp(item)>answerStart));
    const latest=live.slice().reverse().sort((a,b)=>stamp(b)-stamp(a)).at(0);
    if(latest && ['failed','error','blocked'].includes(latest.status))return {active:true,state:'base',label:workLabel(latest),failed:true};
    const active=live.filter(item=>!ended(item.status)).reverse().sort((a,b)=>stamp(b)-stamp(a)).at(0);
    if(active) {
      const type=String(active.type || '').toLowerCase(), name=String(active.name || '').toLowerCase();
      if(/retry|fallback/.test(type))return {active:true,state:'retrying',label:'Retrying'};
      if(/compact|compress/.test(type))return {active:true,state:'compacting',label:'Working'};
      if(/background/.test(type))return {active:true,state:'background',label:'Working in the background'};
      if(/reasoning/.test(type))return String(active.detail || '').trim()?{active:true,state:'reasoning',label:'Thinking'}:{active:true,state:'working',label:'Preparing reply'};
      if(/source_reading/.test(type))return {active:true,state:'searching',label:workLabel(active)};
      const web=/(?:^|__)(?:web_search|search_web|websearch|serpapi|tavily_search|brave_search|exa_search|firecrawl_search)(?:$|__)/.test(name);
      if(web || /(?:^|[_:. ])(?:search|retriev)/.test(type+' '+name)) {
        return {active:true,state:'searching',label:workLabel(active)};
      }
      return {active:true,state:'working',label:workLabel(active)};
    }
    // In a multi-step turn, narration between tool calls is answer text too.
    // Say "Writing answer" only while answer text is the newest thing happening.
    const lastAnswer=Math.max(0,...(msg.trace?.steps || []).filter(item=>/^final_answer/.test(item.type || '')).map(stamp));
    const lastWork=Math.max(0,...all.map(stamp));
    if((answering || answerStart) && lastAnswer>=lastWork)return {active:true,state:'working',label:'Writing answer'};
    return lifecycleState(msg,all);
  }
  // Between tool steps the model is preparing, reading context or thinking: name
  // that real phase instead of a generic "Working".
  function lifecycleState(msg,work) {
    const events=[...(msg.trace?.steps || []),...(msg.activity || [])].filter(Boolean);
    const newest=events.slice().sort((a,b)=>stamp(b)-stamp(a))[0];
    const type=String(newest?.type || ''), name=String(newest?.name || '');
    const local=String(responseModel(msg).id || '').startsWith('ollama/');
    if(!newest)return {active:true,state:'working',label:local?'Loading model':'Starting'};
    if(type==='runtime_preparing')return {active:true,state:'working',label:local?'Loading model':'Starting'};
    if(type==='runtime_prepared' || type==='context_preparing')return {active:true,state:'working',label:'Gathering context'};
    if(/^(tool_call_preparing|function_call_preparing|function_call_prepared)$/.test(type) || type==='function_call' && !ended(newest.status))
      return {active:true,state:'working',label:name?workLabel({...newest,status:'in_progress'}):'Choosing a tool'};
    if(work.length && ended(newest.status) && !internal.test(type))return {active:true,state:'reasoning',label:'Reviewing results'};
    // "Thinking" is said only once the model's thinking is there to read; until then
    // it is still reading the conversation.
    return {active:true,state:'working',label:'Preparing reply'};
  }
  function responseModel(msg) {
    const snapshot=msg.responseModel || {};
    // Runtime-prepared metadata is authoritative; a later picker change is not.
    const prepared=[...(msg.trace?.steps || []),...(msg.activity || [])].filter(item=>item?.type==='runtime_prepared' && item.metadata?.model).at(-1);
    const id=prepared?.metadata.model || msg.trace?.model || snapshot.id || '';
    const vendor=id.split('/')[0].toLowerCase();
    return {
      id, vendor,
      provider:snapshot.route_provider || (vendor==='ollama'?'ollama':undefined),
    };
  }
  // One follower per chat: new text keeps the bottom in view until the reader moves
  // up, and again only once they come back to the bottom. Any upward move counts at
  // once; waiting for a distance let each new word pull a slow scroll back down.
  const followers=new WeakMap();
  function chatFollower(box) {
    if(followers.has(box))return followers.get(box);
    const follower={following:true,toBottom(){follower.following=true;box.scrollTop=box.scrollHeight;last=box.scrollTop;}};
    let last=box.scrollTop,holding=false;
    const atBottom=()=>box.scrollHeight-box.scrollTop-box.clientHeight<=24;
    const passive={passive:true};
    box.addEventListener('scroll',()=>{
      const top=box.scrollTop;
      if(top<last-1 && box.scrollHeight-top-box.clientHeight>1)follower.following=false;
      else if(top>last && atBottom() && !holding)follower.following=true;
      last=top;
    },passive);
    box.addEventListener('wheel',event=>{
      if(event.deltaY<0 && box.scrollTop>0)follower.following=false;
      else if(event.deltaY>0 && atBottom())follower.following=true;
    },passive);
    box.addEventListener('keydown',event=>{
      if(['PageUp','ArrowUp','Home'].includes(event.key) && !event.target.closest?.('input,textarea,[contenteditable="true"]'))follower.following=false;
    });
    // Dragging the scrollbar, or a finger on the page.
    const release=()=>{if(!holding)return;holding=false;if(atBottom())follower.following=true;};
    box.addEventListener('pointerdown',event=>{
      if(event.pointerType!=='touch' && !(event.target===box && event.offsetX>=box.clientWidth))return;
      holding=true;follower.following=false;
    });
    for(const name of ['pointerup','touchend','touchcancel'])window.addEventListener(name,release,passive);
    followers.set(box,follower);
    return follower;
  }
  window.VellumUI={...window.VellumUI,appTool,bareTool,chatFollower,responseProgress,responseModel,workItems,workLabel,taskPlan};
})();
