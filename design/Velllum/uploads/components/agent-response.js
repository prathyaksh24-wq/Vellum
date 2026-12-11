/* beUI response composition adapted to Vellum's existing React/stylesheet entry.
 * References: beui.dev/components/agents/{agent-activity,loading-states,citations,streaming-response}
 * All content comes from the chat adapter; this module never generates activity.
 */
(function () {
  const h = (...args) => window.React.createElement(...args);
  const terminal = value => ['completed','complete','done','failed','error','blocked','cancelled','interrupted','waiting'].includes(value);
  const time = value => {const n = typeof value === 'number' ? value : Date.parse(value); return Number.isFinite(n) ? n : null;};
  const duration = seconds => {const n = Math.max(0, Math.round(seconds || 0)); return n < 60 ? `${n}s` : `${Math.floor(n/60)}m ${n%60}s`;};
  // Older replies may carry privacy envelope tags a model copied into its text.
  const cleanText = value => String(value || '').replace(/<PROTECTED>[\s\S]*?<\/PROTECTED>\s*/g,'').replace(/<\/?(?:QUERY|PROTECTED)>[ \t]*\n?/g,'');
  const safeUrl = value => /^https?:\/\//i.test(String(value || '')) ? value : undefined;
  function Icon({kind='step', size=15}) {
    const paths = {
      chevron:'m6 9 6 6 6-6', search:'m21 21-4.4-4.4 M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
      tool:'m14 6 4 4 M6 14l-3 7 7-3 11-11-4-4Z',
      agent:'M5 8h14v12H5Z M9 12h.01 M15 12h.01 M9 16h6 M12 8V4 M10 4h4',
      source:'M12 3v18 M3 12h18 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 3c5 5 5 13 0 18 M12 3c-5 5-5 13 0 18',
      book:'M12 6C8 3 4 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-3-1-6 0-10 2Z M12 6v15',
      step:'m5 12 4 4L19 6', reasoning:'M9 18h6 M9 21h6 M8 14a6 6 0 1 1 8 0l-1 2H9Z',
      external:'M14 3h7v7 M21 3 10 14 M10 3H3v18h18v-7',
      error:'M12 8v5 M12 17h.01 M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
      memory:'M9.5 3A2.5 2.5 0 0 0 7 5.5a3 3 0 0 0-3 3 3 3 0 0 0 .5 1.7A3 3 0 0 0 4 13a3 3 0 0 0 2 2.8 2.7 2.7 0 0 0 5.5.7V5.5A2.5 2.5 0 0 0 9.5 3Z M14.5 3A2.5 2.5 0 0 1 17 5.5a3 3 0 0 1 3 3 3 3 0 0 1-.5 1.7A3 3 0 0 1 20 13a3 3 0 0 1-2 2.8 2.7 2.7 0 0 1-5.5.7',
    };
    if (kind === 'memory' && window.VellumUI?.AppIcon) return h(window.VellumUI.AppIcon,{name:'MemoryOnRemember',size});
    return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:paths[kind] || paths.step}));
  }
  const MEMORY_TOOLS = {conversation_history:['Searching past chats','Searched past chats'], memory_orchestrator:['Checking memory','Checked memory']};
  const isMemoryItem = item => /^memory_/.test(item.type || '') || !!MEMORY_TOOLS[item.name] || item.name === 'memory'
    || (item.name === 'delegate_to_agent' && /memory/i.test(String(item.metadata?.input?.agent_id || '')));
  // Friendly names for the memory tools; other rows keep the backend's label.
  function rowLabel(item) {
    const names = MEMORY_TOOLS[item.name];
    if (names && !['failed','error','blocked'].includes(item.status)) return names[terminal(item.status) ? 1 : 0];
    return item.label || item.name || 'Activity';
  }
  function itemKind(item) {
    const type = item.type || '';
    if (isMemoryItem(item)) return 'memory';
    if (/sub.?agent|delegat/.test(type+' '+(item.name || ''))) return 'agent';
    if (/source/.test(type)) return item.source?.source_type === 'book' ? 'book' : 'source';
    if (/reason|thinking/.test(type)) return 'reasoning';
    if (/search/.test(item.name || '')) return 'search';
    if (/tool|function/.test(type)) return 'tool';
    return 'step';
  }
  function activityItems(msg) {
    const rows = new Map();
    for (const item of [...(msg.trace?.steps || []), ...(msg.activity || [])]) {
      if (!item || /^(thinking|thinking_started|final_answer_delta|final_answer_started|final_answer_completed)$/.test(item.type || '') || item.id === 'thinking') continue;
      const id = item.id || `${item.type}-${item.name || item.label}`;
      rows.set(id, {...rows.get(id),...item,id});
    }
    return [...rows.values()];
  }
  function responseSources(msg) {
    const result=[],seen=new Set();
    const add=(source,index)=>{
      if(!source || typeof source!=='object')return;
      if(source.source_type==='web' && source.url && result.some(item=>item.source_type==='web' && item.url===source.url))return;
      const anchor=source.evidence?.id || source.id || '';
      const same=result.find(item=>anchor ? (item.evidence?.id || item.id)===anchor && (!source.source_index || source.source_index===item.source_index)
        : item.url===source.url && item.title===source.title && item.snippet===source.snippet && JSON.stringify(item.evidence || null)===JSON.stringify(source.evidence || null) && (!source.source_index || source.source_index===item.source_index));
      if(same)return;
      const numbered={...source,source_index:source.source_index || index};
      const key=JSON.stringify([numbered.source_index,anchor,source.url,source.evidence || null,source.title]);
      if(seen.has(key))return;
      seen.add(key);result.push(numbered);
    };
    const direct=msg.sources?.length?msg.sources:msg.trace?.sources || [];
    direct.forEach((source,index)=>add(source,index+1));
    const next=()=>Math.max(0,...result.map(source=>Number(source.source_index) || 0))+1;
    activityItems(msg).forEach(item=>{if(item.source)add(item.source,next());});
    return result;
  }
  function Preview({label,value}) {
    if (value === undefined || value === null || value === '') return null;
    return h('div',{className:'agent-detail-block'},h('div',{className:'agent-detail-label'},label),
      h('pre',null,typeof value === 'string' ? value : JSON.stringify(value,null,2)));
  }
  const memoryApi = () => window.VellumApi?.settings;
  function UndoSave({text,threadId}) {
    const [state,setState] = window.React.useState('idle');
    const undo = async () => {
      setState('busy');
      try { await memoryApi().memoryUndoSave(text,threadId); setState('done'); }
      catch (_) { setState('error'); }
    };
    if (state === 'done') return h('span',{className:'agent-memory-undo',role:'status'},'Removed from memory');
    return h('span',{className:'agent-memory-undo'},
      h('button',{type:'button',className:'agent-link-button',disabled:state === 'busy',onClick:undo},'Undo'),
      state === 'error' && h('span',{className:'agent-memory-error'},'Could not undo'));
  }
  // What Vellum shows while it works follows Settings > Responses.
  function visibleSteps(items, prefs) {
    return items.filter(item => isMemoryItem(item) ? prefs.memory_steps !== false : prefs.work_steps !== false);
  }
  function recalledMemories(msg) {
    const seen = new Map();
    for (const item of activityItems(msg)) {
      if (item.type !== 'memory_recall' || !Array.isArray(item.metadata?.memories)) continue;
      for (const memory of item.metadata.memories) if (memory && memory.id != null && !seen.has(memory.id)) seen.set(memory.id, memory);
    }
    return [...seen.values()];
  }
  // Hand-offs (backend agent/handoffs.py): the local model passed the turn to a free cloud model.
  // Under the answer: who solved it, what it was given, and the skill Vellum saved from it.
  function SpriteIcon({name, kind, size=14}) {
    return window.VellumUI?.AppIcon ? h(window.VellumUI.AppIcon,{name,size}) : h(Icon,{kind,size});
  }
  const handoffOf = msg => activityItems(msg).find(item => item.type === 'handoff' && item.metadata?.handoff_id);
  function skillUsesOf(msg) {
    const seen = new Map();
    for (const item of activityItems(msg)) if (item.type === 'skill_used' && item.metadata?.use_id && !seen.has(item.metadata.use_id)) seen.set(item.metadata.use_id, item.metadata);
    return [...seen.values()];
  }
  const shortDate = value => { const date = new Date(value); return isNaN(date) ? '' : date.toLocaleDateString(undefined,{month:'short',day:'numeric'}); };
  function HandoffChips({msg}) {
    const meta = handoffOf(msg)?.metadata || {};
    const [open,setOpen] = window.React.useState(false);
    const [record,setRecord] = window.React.useState(null);
    const region = 'handoff-shared-' + window.React.useId().replace(/:/g,'');
    window.React.useEffect(() => {
      if (!meta.handoff_id) return undefined;
      // The skill is written in the background after the answer; look again until it's saved or skipped.
      let stopped = false, timer = null, tries = 0;
      const look = async () => {
        try {
          const found = await window.VellumApi.client.request('/api/handoffs/' + encodeURIComponent(meta.handoff_id));
          if (stopped) return;
          setRecord(found);
          if (found.learn_state === 'pending' && tries++ < 40) timer = setTimeout(look, 3000);
        } catch (_) { if (!stopped && tries++ < 3) timer = setTimeout(look, 3000); }
      };
      look();
      return () => { stopped = true; clearTimeout(timer); };
    }, [meta.handoff_id]);
    if (!meta.handoff_id) return null;
    const shared = meta.shared || [], kept = meta.kept || [];
    const privateSent = shared.some(text => / \(private\)$/.test(text));
    const failed = !!meta.failed || record?.learn_state === 'gave_up';
    const tried = (meta.tried || []).map(row => row.model).filter(Boolean);
    const learning = !failed && (record?.learn_state === 'pending' || (!record && !msg.streaming));
    return h('div',{className:'agent-handoff'},
      h('div',{className:'agent-handoff-chips'},
        failed
          ? h('span',{className:'agent-handoff-chip agent-handoff-failed'},h(SpriteIcon,{name:'Agent',kind:'agent'}),h('span',null,'Couldn’t hand off: tried ',h('b',null,tried.join(', ') || 'every model')))
          : h('span',{className:'agent-handoff-chip'},h(SpriteIcon,{name:'Agent',kind:'agent'}),h('span',null,'Solved by ',h('b',null,meta.model || 'a cloud model'),
              tried.length ? ' after ' + tried.join(', ') + (tried.length === 1 ? ' stopped' : ' all stopped') : '')),
        h('button',{type:'button',className:'agent-handoff-chip','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
          h(SpriteIcon,{name:'ShieldCheck',kind:'step'}),h('span',null,'Shared ',h('b',null,shared.length + (shared.length === 1 ? ' thing' : ' things')),
          privateSent ? ', including private memories' : kept.length ? ', nothing private' : ''),h(Icon,{kind:'chevron',size:12})),
        record?.learn_state === 'saved' && record.skill_title
          ? h('span',{className:'agent-handoff-chip'},h(SpriteIcon,{name:'Sparkle',kind:'reasoning'}),h('span',null,'Saved skill ',h('b',null,record.skill_title)))
          : record?.learn_state === 'covered' && record.skill_title
          ? h('span',{className:'agent-handoff-chip'},h(SpriteIcon,{name:'Sparkle',kind:'reasoning'}),h('span',null,'Already had skill ',h('b',null,record.skill_title)))
          : learning && h('span',{className:'agent-handoff-chip agent-handoff-pending',role:'status'},h(SpriteIcon,{name:'Sparkle',kind:'reasoning'}),'Saving what it learned…')),
      open && h('div',{id:region,className:'agent-handoff-shared'},
        h('span',{className:'agent-detail-label'},'Sent to ' + (failed ? tried.join(', ') || 'the hand-off models' : meta.model || 'the cloud model')),
        h('ul',null,shared.map(text => h('li',{key:text},text))),
        kept.length > 0 && h('span',{className:'agent-detail-label'},'Kept on this computer'),
        kept.length > 0 && h('ul',{className:'agent-handoff-kept'},kept.map(text => h('li',{key:text},text))),
        !kept.length && h('p',{className:'agent-memory-meta'},'Cloud models may read private memories. Change this in Settings › Memory.')));
  }
  function SkillUseChips({msg}) {
    const uses = skillUsesOf(msg);
    const [marks,setMarks] = window.React.useState({});
    if (!uses.length || msg.streaming) return null;
    const rate = async (use, worked) => {
      setMarks(current => ({...current,[use.use_id]:'busy'}));
      try {
        const receipt = await window.VellumApi.appActions.dispatch({action_id:'skills.learned.feedback', arguments:{use_id:use.use_id, worked}}, {source:'ui'});
        if (receipt?.status !== 'applied') throw new Error('not saved');
        setMarks(current => ({...current,[use.use_id]:worked ? 'worked' : 'failed'}));
      } catch (_) { setMarks(current => ({...current,[use.use_id]:'error'})); }
    };
    return h('div',{className:'agent-handoff'},uses.map(use => {
      const mark = marks[use.use_id], busy = mark === 'busy', learned = shortDate(use.learned_at);
      return h('div',{key:use.use_id,className:'agent-handoff-chips'},
        h('span',{className:'agent-handoff-chip'},h(SpriteIcon,{name:'Sparkle',kind:'reasoning'}),h('span',null,'Used skill ',h('b',null,use.title || use.skill),learned ? ' · learned ' + learned : '')),
        mark === 'worked' || mark === 'failed'
          ? h('span',{className:'agent-memory-meta',role:'status'},mark === 'worked' ? 'Thanks: it counts toward handling this alone.' : 'Noted: if it keeps failing, Vellum hands this off again.')
          : h('span',{className:'agent-handoff-rate'},
            h('button',{type:'button',disabled:busy,onClick:()=>rate(use,true)},'Worked'),
            h('button',{type:'button',disabled:busy,onClick:()=>rate(use,false)},'Didn’t work'),
            mark === 'error' && h('span',{className:'agent-memory-error'},'That did not save. Try again.')));
    }));
  }
  const ORIGIN_LABELS = {stated:'Stated', inferred:'Inferred', imported:'Imported'};
  const MARK_LABELS = {relevant:'Marked relevant', irrelevant:'Marked not relevant', forget:'Vellum will stop using this'};
  // "Recalled from memory · N": which memories shaped this answer, with feedback.
  function MemoryRecall({msg}) {
    const [open,setOpen] = window.React.useState(false);
    const [marks,setMarks] = window.React.useState({});
    const region = 'memory-recall-' + window.React.useId().replace(/:/g,'');
    const memories = recalledMemories(msg);
    if (!memories.length || window.VellumUI.useResponsePreferences().memory_steps === false) return null;
    const mark = async (memory, kind) => {
      setMarks(current => ({...current,[memory.id]:'busy'}));
      try {
        if (kind === 'forget') await memoryApi().memorySuppress({memory_id:memory.id});
        else await memoryApi().memoryFeedback(memory.id, kind === 'relevant');
        setMarks(current => ({...current,[memory.id]:kind}));
      } catch (_) { setMarks(current => ({...current,[memory.id]:'error'})); }
    };
    return h('div',{className:'agent-memory-recall'},
      h('button',{type:'button',className:'agent-citations-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
        h(Icon,{kind:'memory',size:14}),'Recalled from memory',h('span',{className:'agent-source-count'},memories.length),h(Icon,{kind:'chevron',size:12})),
      open && h('ul',{id:region,className:'agent-memory-list'},memories.map(memory => {
        const state = marks[memory.id], busy = state === 'busy';
        return h('li',{key:memory.id,className:'agent-memory-row'},
          h('div',{className:'agent-memory-copy'},h('span',{className:'agent-memory-title'},memory.title || 'Memory'),
            h('span',{className:'agent-memory-meta'},[memory.topic, ORIGIN_LABELS[memory.origin]].filter(Boolean).join(' · '))),
          MARK_LABELS[state] ? h('span',{className:'agent-memory-meta',role:'status'},MARK_LABELS[state])
            : h('span',{className:'agent-memory-actions'},
              state === 'error' && h('span',{className:'agent-memory-error'},'That did not save. Try again.'),
              h('button',{type:'button',className:'agent-link-button',disabled:busy,onClick:()=>mark(memory,'relevant')},'Relevant'),
              h('button',{type:'button',className:'agent-link-button',disabled:busy,onClick:()=>mark(memory,'irrelevant')},'Not relevant'),
              h('button',{type:'button',className:'agent-link-button',disabled:busy,onClick:()=>mark(memory,'forget')},'Forget')));
      })));
  }
  function ActivityRow({item, runStatus}) {
    const [open,setOpen] = window.React.useState(false);
    const region = 'activity-' + window.React.useId().replace(/:/g,'');
    const meta = item.metadata || {}, status = terminal(item.status) ? item.status : runStatus === 'cancelled' ? 'cancelled' : runStatus === 'error' ? 'interrupted' : runStatus === 'done' ? 'interrupted' : 'in_progress';
    const failed = ['failed','error','blocked','interrupted'].includes(status);
    const start = time(item.at), end = time(item.updatedAt), seconds = start !== null && end !== null ? (end-start)/1000 : null;
    return h('div',{className:'agent-activity-row' + (open ? ' is-open' : ''),'data-status':status},
      h('button',{type:'button',className:'agent-activity-trigger','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
        h('span',{className:'agent-row-icon' + (!terminal(status) ? ' is-active' : '')},h(Icon,{kind:failed ? 'error' : itemKind(item)})),
        h('span',{className:'agent-row-label'},rowLabel(item)),
        meta.agent && h('span',{className:'agent-row-agent'},meta.agent),
        h('span',{className:'agent-row-status'},status === 'in_progress' ? 'Running' : status === 'waiting' ? 'Needs input' : status === 'completed' ? (seconds > 0 ? duration(seconds) : 'Done') : status),
        h('span',{className:'agent-chevron'},h(Icon,{kind:'chevron',size:12}))),
      item.type === 'memory_save' && status === 'completed' && meta.text && h(UndoSave,{text:meta.text,threadId:meta.thread_id}),
      open && h('div',{id:region,className:'agent-activity-detail'},
        meta.reported_after_completion && h('p',{className:'agent-report-note'},'Reported by the specialist after completion.'),
        h(Preview,{label:'Input',value:meta.input ?? item.input}),
        Array.isArray(meta.memories) && meta.memories.length > 0
          ? h('ul',{className:'agent-memory-titles'},meta.memories.map((memory,index)=>h('li',{key:memory.id ?? index},memory.title || 'Memory',memory.topic && h('span',null,memory.topic))))
          : h(Preview,{label:item.type === 'reasoning_summary' ? 'Reasoning summary' : 'Details',value:item.detail}),
        h(Preview,{label:'Result',value:meta.output}),
        meta.cache_status && h('p',null,`Cache: ${meta.cache_status}`),
        item.source && h(SourceDetails,{source:item.source}),
        item.events?.length > 0 && h('ol',{className:'agent-event-history'},item.events.map((event,index)=>h('li',{key:index},
          h('span',null,event.label || event.type || 'Activity'),h('span',null,event.status || ''),
          time(event.at) !== null && h('time',null,new Date(time(event.at)).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})))))));
  }
  // Work grouped by where it happened in the answer text: each run is the work
  // done after a stretch of text and before the next one.
  function workRuns(msg) {
    const items=window.VellumUI.workItems(msg);
    if(!items.some(item=>(item.textOffset || 0)>0))return [];
    const runs=new Map();
    for(const item of items){const offset=item.textOffset || 0;if(!runs.has(offset))runs.set(offset,[]);runs.get(offset).push(item);}
    return [...runs.entries()].sort((a,b)=>a[0]-b[0]).map(([offset,runItems])=>({offset,ids:new Set(runItems.map(item=>item.id)),items:runItems}));
  }
  // --- Browser step previews ---------------------------------------------------
  // The backend saves a picture of the page after each agent browser step.
  function stepPreview(item) {
    const preview=item?.metadata?.preview;
    if(!preview || !/^\/api\/browser\/step-previews\/[a-f0-9]{32}\.jpg$/.test(String(preview.image || '')))return null;
    let base='';try{base=window.VellumApi?.client?.backendBase?.() || '';}catch{}
    let host='';try{host=new URL(preview.url).hostname.replace(/^www\./,'');}catch{}
    return {id:item.id,src:base+preview.image,url:safeUrl(preview.url) || '',title:String(preview.title || host || 'Web page'),host,label:window.VellumUI.workLabel?.(item) || item.label || 'Browser step'};
  }
  function responsePreviews(msg) {
    return (window.VellumUI.workItems?.(msg) || activityItems(msg)).map(stepPreview).filter(Boolean);
  }
  const openPage=url=>{if(url)window.dispatchEvent(new CustomEvent('vellum:open-browser-page',{detail:{url}}));};
  const portal=node=>window.ReactDOM?.createPortal ? window.ReactDOM.createPortal(node,document.body) : node;
  function PreviewViewer({previews,index,onIndex,onClose}) {
    const preview=previews[index];
    window.React.useEffect(()=>{
      const key=event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}
        else if(event.key==='ArrowLeft' && index>0){event.preventDefault();onIndex(index-1);}
        else if(event.key==='ArrowRight' && index<previews.length-1){event.preventDefault();onIndex(index+1);}
      };
      document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);
    },[index,previews.length,onClose,onIndex]);
    if(!preview)return null;
    return portal(h('div',{className:'agent-preview-viewer',role:'dialog','aria-modal':true,'aria-label':'Page preview',onClick:event=>{if(event.target===event.currentTarget)onClose();}},
      h('button',{type:'button',className:'agent-preview-viewer-close','aria-label':'Close preview',onClick:onClose},'×'),
      h('figure',null,h('img',{src:preview.src,alt:preview.title,draggable:false}),
        h('figcaption',null,h('span',null,preview.label),
          previews.length>1 && h('span',{className:'agent-preview-nav'},
            h('button',{type:'button','aria-label':'Previous preview',disabled:index===0,onClick:()=>onIndex(index-1)},'‹'),
            h('span',null,`${index+1} of ${previews.length}`),
            h('button',{type:'button','aria-label':'Next preview',disabled:index===previews.length-1,onClick:()=>onIndex(index+1)},'›'))))));
  }
  function StepThumb({previews,index,onOpen}) {
    const [peek,setPeek]=window.React.useState(null);
    const preview=previews[index];
    const show=event=>{const rect=event.currentTarget.getBoundingClientRect();setPeek({left:Math.max(8,Math.min(rect.right-320,window.innerWidth-328)),top:rect.top>220?rect.top-206:rect.bottom+8});};
    return h(window.React.Fragment,null,
      h('button',{type:'button',className:'agent-step-thumb','aria-label':'View page after: '+preview.label,onMouseEnter:show,onMouseLeave:()=>setPeek(null),onFocus:show,onBlur:()=>setPeek(null),
        onClick:event=>{event.stopPropagation();setPeek(null);onOpen(index);}},h('img',{src:preview.src,alt:'',loading:'lazy',draggable:false})),
      peek && portal(h('div',{className:'agent-step-peek',role:'tooltip',style:{left:peek.left,top:peek.top}},
        h('img',{src:preview.src,alt:'',draggable:false}),
        h('div',null,h('span',null,preview.label),previews.length>1 && h('span',null,`${index+1} of ${previews.length}`)))));
  }
  function BrowserPreviewCard({previews,onOpen}) {
    const preview=previews.at(-1);
    if(!preview)return null;
    return h('div',{className:'agent-browser-card'},
      h('button',{type:'button',className:'agent-browser-card-image','aria-label':'View page preview',onClick:()=>onOpen(previews.length-1)},h('img',{src:preview.src,alt:'',loading:'lazy',draggable:false})),
      h('div',{className:'agent-browser-card-body'},
        h('div',{className:'agent-browser-card-copy'},h('strong',null,preview.title),h('span',null,(preview.host ? preview.host+', ' : '')+'opened in Browser')),
        preview.url && h('button',{type:'button',className:'agent-browser-card-open',onClick:()=>openPage(preview.url)},'Open')));
  }

  // --- Terminal commands ---------------------------------------------------------
  // Each command the agent runs: output streams in while it runs, then it folds to one line.
  function TerminalCard({item,live}) {
    const meta=item.metadata || {}, running=live && !terminal(item.status);
    const [choice,setChoice]=window.React.useState(null);
    const screen=window.React.useRef(null),following=window.React.useRef(true);
    const region='terminal-'+window.React.useId().replace(/:/g,'');
    const output=typeof meta.output==='string'?meta.output:meta.output==null?'':JSON.stringify(meta.output,null,2);
    const waiting=running && meta.phase==='approval', open=choice ?? (running && !waiting);
    window.React.useEffect(()=>{if(open && following.current && screen.current)screen.current.scrollTop=screen.current.scrollHeight;},[open,output]);
    const failed=item.status==='failed' || meta.timed_out || typeof meta.exit_code==='number' && meta.exit_code!==0;
    const status=waiting?'Needs your approval':running?'Running':meta.phase==='denied'?'Not allowed':meta.phase==='expired'?'Not approved':!terminal(item.status) || ['stopped'].includes(meta.phase) || ['interrupted','cancelled'].includes(item.status)?'Stopped':
      meta.timed_out?'Time limit reached':item.status==='failed'?'Failed':(meta.exit_code?'Exit code '+meta.exit_code:'Done')+(meta.duration_seconds>=1?' · '+duration(meta.duration_seconds):'');
    return h('div',{className:'agent-terminal','data-running':running || undefined,'data-failed':failed || undefined},
      h('button',{type:'button',className:'agent-terminal-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setChoice(!open)},
        h('span',{className:'agent-terminal-prompt','aria-hidden':true},meta.shell==='bash'?'$':'>'),
        h('code',null,String(meta.command || '').split('\n')[0]),
        h('span',{className:'agent-terminal-status',role:'status'},status),
        h('span',{className:'agent-terminal-chevron','aria-hidden':true},h(Icon,{kind:'chevron',size:12}))),
      open && h('div',{id:region,className:'agent-terminal-body'},
        h('div',{className:'agent-terminal-cwd'},meta.cwd || ''),
        String(meta.command || '').includes('\n') && h('pre',{className:'agent-terminal-command'},meta.command),
        h('pre',{ref:screen,className:'agent-terminal-output',tabIndex:0,'aria-label':'Command output',
          onScroll:event=>{const el=event.currentTarget;following.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;}},
          output || (running?'':'No output'),running && h('span',{className:'agent-terminal-cursor','aria-hidden':true}))));
  }
  function TerminalCards({msg}) {
    const items=window.VellumUI.workItems(msg).filter(item=>item.type==='terminal_command');
    if(!items.length)return null;
    return h('div',{className:'agent-terminals'},items.map(item=>h(TerminalCard,{key:item.id,item,live:!!msg.streaming})));
  }

  // The live phase line (Gathering context, Thinking, Reviewing results...) holds
  // each phase long enough to read; phases that came and went meanwhile are skipped.
  const PHASE_DWELL_MS=1400;
  function useSteadyLabel(label,active) {
    const [shown,setShown]=window.React.useState(label);
    const since=window.React.useRef(Date.now()),wanted=window.React.useRef(label);
    wanted.current=label;
    window.React.useEffect(()=>{
      if(!active || label===shown)return;
      const timer=setTimeout(()=>{since.current=Date.now();setShown(wanted.current);},Math.max(0,PHASE_DWELL_MS-(Date.now()-since.current)));
      return()=>clearTimeout(timer);
    },[label,shown,active]);
    return active?shown:label;
  }
  function ResponseProgress({msg,run,runs,latest=true,previews=[],onPreview}) {
    const whole=window.VellumUI.responseProgress(msg),identity=window.VellumUI.responseModel(msg);
    // An earlier run is finished even while the turn keeps working.
    const progress=latest?whole:{...whole,active:false};
    const prefs=window.VellumUI.useResponsePreferences();
    const allItems=window.VellumUI.workItems(msg),items=run?allItems.filter(item=>run.ids.has(item.id)):allItems;
    const notReasoning=item=>!['model_reasoning','reasoning_summary'].includes(item.type);
    const steps=visibleSteps(items.filter(notReasoning),prefs);
    // One ordered timeline: what Vellum said it would do, then the steps and
    // thinking that followed, for every stretch of work in this reply.
    const groups=runs?.length?runs.map(group=>({note:group.note,items:items.filter(item=>group.ids.has(item.id))})):[{note:'',items}];
    const timeline=groups.flatMap((group,index)=>[...(group.note?[{kind:'note',text:group.note,key:'note-'+index}]:[]),
      ...workTimeline(visibleSteps(group.items.filter(notReasoning),prefs),group.items,prefs)]);
    const hasDetails=timeline.length>0;
    const [expanded,setExpanded]=window.React.useState(null);
    const region='response-work-'+window.React.useId().replace(/:/g,'');
    const viewport=window.React.useRef(null),following=window.React.useRef(true);
    // Collapsed by default: the live status line says what is happening now;
    // the steps open smoothly on request (and on errors, so failures are visible).
    const open=expanded ?? (latest && msg.responseStatus==='error');
    const [now,setNow]=window.React.useState(Date.now());
    window.React.useEffect(()=>{
      if(!progress.active)return;
      const timer=setInterval(()=>setNow(Date.now()),1000);
      return()=>clearInterval(timer);
    },[progress.active]);
    // Follow live work only while the reader is at the bottom and not reading:
    // hovering, touching or scrolling up pauses it so fast thinking can be read.
    const reading=window.React.useRef(false);
    window.React.useEffect(()=>{
      if(open && progress.active && following.current && !reading.current && viewport.current)viewport.current.scrollTop=viewport.current.scrollHeight;
    },[open,progress.active,msg.activity,msg.trace]);
    const phaseLabel=useSteadyLabel(progress.label,!!progress.active);
    if((!progress.active && !hasDetails) || msg.voice)return null;
    const runStart=run?Math.min(...items.map(item=>time(item.at) ?? Infinity)):null;
    const runEnd=run?Math.max(...items.map(item=>time(item.updatedAt ?? item.at) ?? 0)):null;
    const started=run && Number.isFinite(runStart)?runStart:time(msg.trace?.startedAt);
    const finished=run && !latest?runEnd:time(msg.trace?.completedAt);
    const elapsed=started===null?0:((finished || now)-started)/1000;
    const stopped=latest && ['cancelled','interrupted'].includes(msg.responseStatus || msg.trace?.status);
    const stepCount=steps.length;
    // When the model showed its thinking, the whole stretch reads as thinking.
    const thought=timeline.some(entry=>entry.kind==='thought');
    const verb=thought?'Thought':'Worked';
    const doneLabel=(elapsed>=1?verb+' for '+duration(elapsed):verb)+(stepCount?` · ${stepCount} ${stepCount===1?'step':'steps'}`:'');
    const label=progress.active?phaseLabel:stopped?'Stopped':latest && msg.responseStatus==='error'?'Response interrupted':doneLabel;
    const failedState=progress.failed || (latest && msg.responseStatus==='error');
    const Face=window.VellumUI.VellumFace;
    const heading=[
      h('span',{key:'avatar',className:'agent-work-avatar'+(progress.active?' is-active':'')+(failedState?' is-failed':'')},
        Face?h(Face,{animated:!!progress.active,interactive:false,label:'Vellum'}):h(window.VellumUI.ThinkingOrb,{state:progress.state,size:22,className:'agent-thinking-orb'})),
      h('span',{key:'label-slot',className:'agent-label-slot',role:'status','aria-live':'polite'},
        // Keyed by text: each new phase slides in instead of the old one being rewritten.
        h('span',{key:label,className:'agent-progress-label'+(progress.active?' agent-shimmer is-live':''),'data-text':progress.active?label:undefined},label)),
      progress.active && elapsed>=1 && h('span',{key:'time',className:'agent-elapsed','aria-hidden':true},duration(elapsed)),
      hasDetails && h('span',{key:'chevron',className:'agent-work-chevron','aria-hidden':true},h(Icon,{kind:'chevron',size:12}))
    ];
    return h('section',{className:'agent-work','data-state':open?'open':'closed','data-vendor':identity.vendor,'data-model':identity.id,'data-provider':identity.provider,'data-orb-state':progress.state},
      hasDetails?h('button',{type:'button',className:'agent-progress agent-work-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setExpanded(!open)},...heading):h('div',{className:'agent-progress'},...heading),
      hasDetails && h('div',{className:'agent-work-body','data-open':open?'true':'false','aria-hidden':!open,inert:open?undefined:''},h('div',{className:'agent-work-clip'},
      h('div',{id:region,className:'agent-work-viewport',ref:viewport,
        onScroll:event=>{const el=event.currentTarget;following.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;},
        onWheel:event=>{if(event.deltaY<0)following.current=false;},
        onPointerEnter:()=>{reading.current=true;},onPointerLeave:()=>{reading.current=false;}},
        h('ol',{className:'agent-work-steps','aria-label':'Work steps'},timeline.map((entry,index)=>{
          if(entry.kind==='note')return h('li',{key:entry.key,className:'agent-work-step agent-work-note'},
            h('span',{className:'agent-work-marker','aria-hidden':true},h('span',{className:'agent-note-dot'})),
            h('div',{className:'agent-work-copy'},h(window.VellumUI.AnswerMarkdown,{text:entry.text})));
          // Thinking is part of the work itself: its text sits in the timeline,
          // not behind a second "Thinking" dropdown inside this one.
          if(entry.kind==='thought')return h('li',{key:'thought-'+entry.items[0].id,className:'agent-work-step agent-work-thought','data-live':progress.active && entry.items.some(item=>!terminal(item.status))?'true':undefined},
            h('span',{className:'agent-work-marker','aria-hidden':true},h(Icon,{kind:'reasoning',size:14})),
            h('div',{className:'agent-work-copy agent-thought-inline'},entry.items.map(item=>h(window.VellumUI.AnswerMarkdown,{key:item.id,text:item.detail || ''}))));
          const item=entry.item;
          const failed=['failed','error','blocked'].includes(item.status),running=progress.active && !terminal(item.status);
          const status=failed?'failed':running?'running':terminal(item.status)?item.status:'interrupted';
          const input=item.metadata?.input;
          const query=input && typeof input==='object' && (input.query || input.search_query);
          const link=safeUrl(item.source?.url);
          const current=running && !progress.failed && steps.filter(step=>!terminal(step.status)).at(-1)?.id===item.id;
          return h('li',{key:item.id,className:'agent-work-step','data-status':status,'data-current':current,'data-retrospective':!!item.metadata?.reported_after_completion,style:progress.active?{'--work-enter-delay':Math.min(index*35,140)+'ms'}:undefined},
            h('span',{className:'agent-work-marker','aria-hidden':true},h(Icon,{kind:failed?'error':itemKind(item),size:14})),
            h('div',{className:'agent-work-copy'},link?h('a',{href:link,target:'_blank',rel:'noopener noreferrer',className:'agent-work-source'},window.VellumUI.workLabel(item),h(Icon,{kind:'external',size:11})):h('span',null,window.VellumUI.workLabel(item)),
              typeof query==='string' && h('span',{className:'agent-work-query'},query)),
            h('span',{className:'agent-work-step-status'},failed?'Failed':status==='cancelled'?'Stopped':status==='interrupted'?'Interrupted':''),
            (()=>{const at=previews.findIndex(preview=>preview.id===item.id);return at>=0 && onPreview ? h(StepThumb,{previews,index:at,onOpen:onPreview}) : null;})());
        }))))));
  }
  // Tool steps and thinking in the order they happened. Thinking that happens
  // between two tool calls stays between them instead of collecting at the end.
  function workTimeline(steps,items,prefs) {
    const reasoning=prefs.thinking?items.filter(item=>['model_reasoning','reasoning_summary'].includes(item.type) && String(item.detail || '').trim()):[];
    const timeline=[...steps.map((item,order)=>({kind:'step',item,at:time(item.at) ?? 0,order})),
      ...reasoning.map((item,order)=>({kind:'thought',item,at:time(item.at) ?? 0,order:steps.length+order}))]
      .sort((a,b)=>a.at-b.at || a.order-b.order);
    const entries=[];
    for(const entry of timeline) {
      const previous=entries.at(-1);
      if(entry.kind==='thought' && previous?.kind==='thought')previous.items.push(entry.item);
      else entries.push(entry.kind==='thought'?{kind:'thought',items:[entry.item]}:entry);
    }
    return entries;
  }
  function AgentActivity({msg,defaultOpen=false}) {
    const prefs=window.VellumUI.useResponsePreferences();
    const [open,setOpen] = window.React.useState(defaultOpen), [now,setNow] = window.React.useState(Date.now());
    const viewport = window.React.useRef(null), following = window.React.useRef(true), previouslyWorking = window.React.useRef(msg.streaming);
    const progress=window.VellumUI.responseProgress(msg), identity=window.VellumUI.responseModel(msg);
    const allItems=activityItems(msg);
    const items = visibleSteps(allItems.filter(item=>!['model_reasoning','reasoning_summary'].includes(item.type)),prefs), working = progress.active;
    const hasReasoning=prefs.thinking && allItems.some(item=>['model_reasoning','reasoning_summary'].includes(item.type) && String(item.detail || '').trim());
    const hasDetails=items.length>0 || hasReasoning;
    const status = msg.responseStatus || msg.trace?.status || (working ? 'thinking' : 'done');
    const hasFailure = items.some(item=>['failed','error','blocked'].includes(item.status));
    const expanded = open || status === 'error';
    const region = 'agent-log-' + window.React.useId().replace(/:/g,'');
    window.React.useEffect(()=>{
      if (!working) return;
      const timer=setInterval(()=>setNow(Date.now()),1000);
      return ()=>clearInterval(timer);
    },[working]);
    window.React.useEffect(()=>{
      if (previouslyWorking.current && !working) setOpen(status === 'error');
      previouslyWorking.current=working;
    },[working,status]);
    window.React.useEffect(()=>{
      if (working && viewport.current && following.current && !viewport.current.querySelector('.is-open')) viewport.current.scrollTop=viewport.current.scrollHeight;
    },[working,items.length,msg.activity,msg.trace]);
    const started=time(msg.trace?.startedAt), completed=time(msg.trace?.completedAt);
    const elapsed=started === null ? 0 : ((completed || now)-started)/1000;
    const label=working ? progress.label : status === 'cancelled' ? 'Stopped' : status === 'error' ? 'Response interrupted' : items.length ? `${items.length} ${items.length === 1 ? 'activity' : 'activities'}${hasFailure ? ' · includes failed actions' : ''}` : 'Reasoning details';
    if (!working && !hasDetails) return null;
    if (working && !hasDetails && msg.suppressActivity) return null;
    return h('div',{className:'agent-activity','data-state':working?'working':expanded?'open':'closed','data-orb-state':working?progress.state:undefined,'data-model':identity.id,'data-provider':identity.provider,'data-vendor':identity.vendor,'aria-busy':working},
      h('button',{type:'button',className:'agent-activity-heading','aria-expanded':expanded,'aria-controls':hasDetails?region:undefined,disabled:!hasDetails,
        onClick:()=>{setOpen(!open); if(viewport.current)viewport.current.scrollTop=0;}},
        working && h(window.VellumUI.ThinkingOrb,{state:progress.state,size:24,className:'agent-thinking-orb'}),
        h('span',{className:'agent-progress-label'},label),
        elapsed >= 1 && h('span',{className:'agent-elapsed'},duration(elapsed)),
        hasDetails && h('span',{className:'agent-chevron'},h(Icon,{kind:'chevron',size:12}))),
      expanded && hasDetails && h('div',{id:region,className:'agent-activity-viewport',ref:viewport,
        onScroll:event=>{const el=event.currentTarget; following.current=el.scrollHeight-el.scrollTop-el.clientHeight<30;},
        'aria-label':'Response details'},h(ThoughtProcess,{msg}),
        h('div',{role:'list','aria-label':'Agent activity'},items.map(item=>h('div',{key:item.id,role:'listitem'},h(ActivityRow,{item,runStatus:status}))))));
  }
  function SourceDetails({source}) {
    const evidence=source.evidence || {};
    return h('div',{className:'agent-source-details'},
      (evidence.chapter || evidence.section) && h('p',null,[evidence.chapter,evidence.section].filter(Boolean).join(' · ')),
      evidence.edition_id && h('p',null,`Edition: ${evidence.edition_id}`),
      evidence.locator && h('p',null,`${evidence.locator_type === 'file_page' ? 'File page' : 'Location'}: ${evidence.locator}`),
      (evidence.quote || source.snippet) && h('blockquote',null,evidence.quote || source.snippet),
      evidence.id && h('p',{className:'agent-evidence-state'},evidence.validated ? 'Validated source span' : 'Source span has not been validated'),
      safeUrl(source.url) && h('a',{href:source.url,target:'_blank',rel:'noopener noreferrer'},'Open source',h(Icon,{kind:'external',size:12})));
  }
  function ThoughtProcess({msg,items:segment}) {
    const prefs=window.VellumUI.useResponsePreferences();
    const [open,setOpen]=window.React.useState(false);
    const [now,setNow]=window.React.useState(Date.now());
    const region='thought-'+window.React.useId().replace(/:/g,'');
    const textRef=window.React.useRef(null);
    // One segment of thinking when the work list interleaves it with tool steps.
    const items=segment || activityItems(msg).filter(item=>['model_reasoning','reasoning_summary'].includes(item.type) && String(item.detail || '').trim());
    const thinking=!!msg.streaming && items.some(item=>item.status!=='completed');
    const first=items.reduce((min,item)=>Math.min(min,time(item.at) ?? Infinity),Infinity);
    const last=items.reduce((max,item)=>Math.max(max,time(item.completedAt ?? item.at) ?? 0),0);
    window.React.useEffect(()=>{if(!thinking)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[thinking]);
    // Follow the live text while it streams, like watching it think.
    const follow=window.React.useRef(true);
    const detail=items.map(item=>item.detail || '').join('');
    window.React.useEffect(()=>{if(open && thinking && follow.current && textRef.current)textRef.current.scrollTop=textRef.current.scrollHeight;},[open,thinking,detail]);
    if(!items.length || !prefs.thinking)return null;
    const seconds=Number.isFinite(first)?Math.max(1,Math.round(((thinking?now:(last||now))-first)/1000)):0;
    const summaryOnly=!items.some(item=>item.type==='model_reasoning');
    const label=thinking?(summaryOnly?'Summarizing its reasoning':'Thinking')
      :summaryOnly?'Reasoning summary':seconds?`Thought for ${seconds}s`:'Thought process';
    return h('section',{className:'agent-thought-process'+(thinking?' is-thinking':'')},
      h('button',{type:'button',className:'agent-thought-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
        h(Icon,{kind:'reasoning'}),
        thinking && window.VellumUI.AnimatedStatus ? h(window.VellumUI.AnimatedStatus,{text:label+(seconds?` · ${seconds}s`:''),variant:prefs.loading || 'cascade'}) : label,
        h(Icon,{kind:'chevron',size:12})),
      open && h('div',{id:region,ref:textRef,className:'agent-thought-text','aria-live':thinking?'polite':undefined,
        onScroll:event=>{const el=event.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;},
        onPointerEnter:()=>{follow.current=false;},
        onPointerLeave:event=>{const el=event.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;}},
        items.map(item=>h(window.VellumUI.AnswerMarkdown,{key:item.id,text:item.detail || ''}))));
  }
  function Citations({sources=[],idPrefix,activeId,onActivate}) {
    const [open,setOpen]=window.React.useState(false);
    const region=idPrefix+'-sources';
    window.React.useEffect(()=>{if(activeId)setOpen(true);},[activeId]);
    window.React.useEffect(()=>{
      if(open && activeId) document.getElementById(idPrefix+'-'+activeId)?.scrollIntoView?.({block:'nearest',behavior:'instant'});
    },[open,activeId,idPrefix]);
    if(!sources.length)return null;
    return h('div',{className:'agent-citations'},
      h('button',{type:'button',className:'agent-citations-heading','aria-expanded':open,'aria-controls':region,onClick:()=>{setOpen(!open);if(open)onActivate(null);}},
        h('span',{className:'agent-source-stack','aria-hidden':true},sources.slice(0,3).map((source,index)=>h('span',{key:source.id || source.url || index},
          safeUrl(source.favicon_url) && source.source_type === 'web'
            ? h('img',{src:source.favicon_url,alt:'',width:16,height:16,referrerPolicy:'no-referrer'})
            : h(Icon,{kind:source.source_type==='book'?'book':'source',size:14})))),
        'Sources',h('span',{className:'agent-source-count'},sources.length),h(Icon,{kind:'chevron',size:12})),
      open && h('div',{id:region,className:'agent-source-list'},sources.map((source,index)=>{
        const id=String(source.id || source.source_index || index+1), expanded=activeId === id;
        return h('div',{key:id,id:idPrefix+'-'+id,className:'agent-citation-row'},
          h('button',{type:'button',className:'agent-citation-trigger','aria-expanded':expanded,'aria-controls':idPrefix+'-'+id+'-detail',onClick:()=>onActivate(expanded?null:id)},
            h(Icon,{kind:source.source_type==='book' || source.domain==='book'?'book':'source'}),
            h('span',{className:'agent-citation-title'},source.title || source.domain || source.url || 'Source'),
            h('span',{className:'agent-citation-domain'},source.domain || source.source_type || ''),
            h('span',{className:'agent-citation-index'},source.source_index || index+1)),
          expanded && h('div',{id:idPrefix+'-'+id+'-detail',className:'agent-citation-detail'},h(SourceDetails,{source})));
      })));
  }
  // The agent's checklist: the step it is on turns, done ones are ticked.
  function TaskPlan({msg}) {
    const plan=window.VellumUI.taskPlan(msg);
    const [folded,setFolded]=window.React.useState(null);
    if(!plan)return null;
    // One step is current: the one the agent named, or else the first that isn't done.
    const named=plan.steps.findIndex(step=>step.status==='in_progress'),current=named>=0?named:plan.steps.findIndex(step=>step.status!=='completed');
    const live=!!msg.streaming,done=plan.steps.filter(step=>step.status==='completed').length;
    const open=folded===null?live || done<plan.steps.length || plan.steps.length<=8:!folded;
    const mark=status=>status==='completed'?h('svg',{viewBox:'0 0 16 16',className:'task-mark'},h('circle',{cx:8,cy:8,r:6.4}),h('path',{d:'m5.2 8.2 2 2 3.7-4.2'}))
      :h('svg',{viewBox:'0 0 16 16',className:'task-mark'},h('circle',{cx:8,cy:8,r:6.4}));
    return h('section',{className:'task-plan','aria-label':'Task list'},
      h('button',{type:'button',className:'task-plan-head','aria-expanded':open,onClick:()=>setFolded(open)},h('strong',null,plan.intro || (done===plan.steps.length?'Done':'Working through it')),
        h('span',{className:'task-plan-count'},done+' of '+plan.steps.length)),
      open && h('ol',null,plan.steps.map((step,index)=>{
        const status=index===current?(live?'in_progress':'stopped'):step.status==='in_progress'?'pending':step.status;
        return h('li',{key:index,'data-status':status,'aria-current':status==='in_progress'?'step':undefined},mark(status),h('span',null,step.content),
          h('span',{className:'agent-sr-only'},status==='completed'?' (done)':status==='in_progress'?' (working on it)':''));
      })));
  }
  // Text between steps at least this long is an answer, not a remark about the work.
  const ANSWER_LENGTH=240;
  function StreamingResponse({msg,actions,onOpenActivity}) {
    const prefs=window.VellumUI.useResponsePreferences();
    const reveal=window.VellumUI.useStreamingText(msg.text || '',!!msg.streaming,prefs.speed);
    const responseRef=window.React.useRef(null);
    window.React.useLayoutEffect(()=>{
      const root=responseRef.current,box=root?.closest('.msgs');
      if(reveal.animated && box && window.VellumUI.chatFollower(box).following && !root.querySelector('.is-open,.agent-thought-heading[aria-expanded="true"]'))window.VellumUI.chatFollower(box).toBottom();
    },[reveal.text,reveal.animated]);
    const [activeId,setActiveId]=window.React.useState(null);
    const sources=responseSources(msg);
    const isLinked=source=>reveal.text.includes('['+source.source_index+']') || (source.url && reveal.text.includes(source.url)) || source.claims?.some(claim=>claim.text && reveal.text.includes(claim.text));
    const shownSources=sources.filter(source=>String(source.id || source.source_index)===activeId || prefs.citations==='always' || (prefs.citations==='auto' && isLinked(source)));
    const generatedId=window.React.useId();
    const prefix='response-'+String(msg.id || generatedId).replace(/[^\w-]/g,'-');
    const status=msg.responseStatus || msg.trace?.status || (msg.streaming ? 'answering':'done');
    const textBlock=(raw,key,animate)=>{const text=cleanText(raw);return text.trim() && h('div',{key,className:'agent-response-content agent-text-'+prefs.style,'aria-busy':!!msg.streaming || reveal.pending},
      h(window.VellumUI.AnswerMarkdown,{text,sources,idPrefix:prefix+'-'+key,onCitation:id=>setActiveId(id),animate,pencil:prefs.pencil}));};
    // Text and work in the order they happened: narration, then the work it led
    // to, then more text. Older replies without positions keep work on top.
    const previews=responsePreviews(msg);
    const [viewer,setViewer]=window.React.useState(null);
    const runs=workRuns(msg);
    const body=[];
    if(!runs.length || (runs.length===1 && runs[0].offset===0)) {
      body.push(h(ResponseProgress,{key:'work',msg,previews,onPreview:setViewer}));
      if(msg.text)body.push(textBlock(reveal.text,'text',reveal.animated));
    } else {
      // Narration between steps ("Calculator's open, typing the sum now") belongs
      // to the work, so it joins the timeline once newer text replaces it. What was
      // last said stays in view until then, and a real answer stays for good: more
      // work, or a failed step, must never make a reply disappear.
      const full=String(msg.text || '');
      let position=0;
      const notes=runs.map(run=>{const note=cleanText(full.slice(position,run.offset)).trim();position=Math.max(position,run.offset);return {...run,note};});
      const ending=reveal.text.length>position?reveal.text.slice(position):'';
      const latest=cleanText(ending).trim()?-1:notes.findLastIndex(run=>run.note);
      const kept=notes.map((run,index)=>!!run.note && (index===latest || run.note.length>=ANSWER_LENGTH));
      body.push(h(ResponseProgress,{key:'work',msg,runs:notes.map((run,index)=>kept[index]?{...run,note:''}:run),previews,onPreview:setViewer}));
      notes.forEach((run,index)=>{if(kept[index])body.push(textBlock(reveal.text.slice(index?runs[index-1].offset:0,run.offset),'text-'+run.offset,reveal.animated && index===latest));});
      body.push(textBlock(ending,'text-end',reveal.animated));
    }
    const workAt=body.findIndex(node=>node && node.key==='work');
    if(window.VellumUI.taskPlan?.(msg))body.splice(workAt,0,h(TaskPlan,{key:'plan',msg}));
    body.splice(body.findIndex(node=>node && node.key==='work')+1,0,h(TerminalCards,{key:'terminals',msg}));
    body.push(h(BrowserPreviewCard,{key:'browser-card',previews,onOpen:setViewer}));
    if(viewer!==null)body.push(h(PreviewViewer,{key:'viewer',previews,index:Math.min(viewer,previews.length-1),onIndex:setViewer,onClose:()=>setViewer(null)}));
    return h('div',{className:'agent-response',ref:responseRef,'data-status':status},
      ...body,
      prefs.style==='ink' && shownSources.filter(source=>isLinked(source) && source.evidence?.quote).map(source=>h('aside',{key:source.id || source.source_index,className:'agent-provenance-note'},
        h('span',{className:'agent-detail-label'},'From '+(source.title || 'the book')),h('blockquote',null,source.evidence.quote))),
      !msg.streaming && reveal.pending && h('button',{type:'button',className:'agent-show-full',onClick:reveal.finish},'Show full response'),
      msg.error && h('div',{className:'agent-response-error',role:'alert'},h(Icon,{kind:'error'}),msg.error),
      !msg.streaming && (msg.backgroundWork || []).length>0 && h('div',{className:'agent-background-work',role:'status'},
        h('span',{className:'agent-background-dot','aria-hidden':true}),
        h('span',null,'Still running in the background: '+msg.backgroundWork.slice(0,3).join(', ')+(msg.backgroundWork.length>3?' and '+(msg.backgroundWork.length-3)+' more':'')+'. It answers here when done.')),
      !msg.streaming && h(HandoffChips,{msg}),
      h(SkillUseChips,{msg}),
      !msg.streaming && h(MemoryRecall,{msg}),
      h(Citations,{sources:shownSources,idPrefix:prefix,activeId,onActivate:setActiveId}),
      !msg.streaming && !reveal.pending && h('div',{className:'agent-response-actions'},actions));
  }
  function ActivityInspector({msg}) {
    const [activeId,setActiveId]=window.React.useState(null);
    const prefix='inspector-'+window.React.useId().replace(/:/g,'');
    return h('div',{className:'agent-response'},h(AgentActivity,{msg,defaultOpen:true}),
      h(Citations,{sources:msg.sources || msg.trace?.sources || [],idPrefix:prefix,activeId,onActivate:setActiveId}));
  }
  window.VellumUI={...window.VellumUI,TaskPlan,AgentActivity,StreamingResponse,Citations,ActivityInspector,MemoryRecall,HandoffChips,SkillUseChips,activityItems,responseSources,recalledMemories,responsePreviews};
})();
