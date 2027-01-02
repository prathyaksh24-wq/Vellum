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
    // Memory lookups are Vellum's own housekeeping, not steps of the task: they never show. A save does, with its Undo.
    return items.filter(item => !/^memory_(recall|retriev)/.test(item.type || '') && !/^(memory_orchestrator|memory_search)$/.test(item.name || '')
      && (isMemoryItem(item) ? prefs.memory_steps !== false : prefs.work_steps !== false));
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
          time(event.at) !== null && h('time',null,window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(time(event.at), {hour:'2-digit',minute:'2-digit',second:'2-digit'}) : new Date(time(event.at)).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'})))))));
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
  // The page as the agent left it after a run of browser steps, full width in the reply.
  function PageShot({previews,index,onOpen}) {
    const preview=previews[index];
    if(!preview)return null;
    return h('figure',{className:'agent-shot'},
      h('button',{type:'button',className:'agent-shot-image','aria-label':'View page: '+preview.title,onClick:()=>onOpen(index)},h('img',{src:preview.src,alt:preview.title,loading:'lazy',draggable:false})),
      h('figcaption',null,h('span',null,preview.title+(preview.host && preview.title!==preview.host?' · '+preview.host:'')),
        preview.url && h('button',{type:'button',onClick:()=>openPage(preview.url)},'Open')));
  }
  // What the reply changed in files: one slim row, as Claude Code's "View changes"; it opens the Diff panel at this turn.
  function ChangesRow({msg}) {
    const found=[...(msg.trace?.steps || []),...(msg.activity || [])].filter(item=>item?.type==='turn_changes' && item.metadata?.number).at(-1);
    const [open,setOpen]=window.React.useState(false);
    if(!found)return null;
    const meta=found.metadata,files=meta.files || [],count=meta.count || files.length;
    const region='changes-'+String(msg.id || '').replace(/[^\w-]/g,'-');
    const show=()=>window.dispatchEvent(new CustomEvent('vellum:open-changes',{detail:{turn:meta.number}}));
    const name=path=>String(path).split(/[\\/]/).pop();
    return h('section',{className:'agent-changes'},
      h('div',{className:'agent-changes-line'},
        h('button',{type:'button',className:'agent-changes-open',onClick:show},'View changes'),
        h('button',{type:'button',className:'agent-changes-sum','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
          plural(count,'file','files'),h('span',{className:'agent-changes-add'},'+'+(meta.additions || 0)),h('span',{className:'agent-changes-del'},'−'+(meta.deletions || 0)),
          h('span',{className:'agent-steps-chevron','aria-hidden':true},h(Icon,{kind:'chevron',size:11})))),
      open && h('ul',{id:region,className:'agent-changes-files'},files.map(file=>h('li',{key:file.path},
        h('button',{type:'button',onClick:show,title:file.path},h('span',{className:'agent-changes-name'},name(file.path)),h('span',{className:'agent-changes-path'},file.path)),
        file.status==='added' && h('span',{className:'agent-changes-tag'},'new'),
        h('span',{className:'agent-changes-add'},'+'+(file.additions || 0)),h('span',{className:'agent-changes-del'},'−'+(file.deletions || 0))))));
  }
  // The one decision the finished work leaves you, under the reply: a question and one or two buttons.
  // A click sends the button's words as your next message; it goes once you've answered or moved on.
  function NextStep({msg,latest}) {
    const found=[...(msg.trace?.steps || []),...(msg.activity || [])].filter(item=>item?.type==='next_step' && item.metadata?.ask).at(-1);
    const [chosen,setChosen]=window.React.useState('');
    const root=window.React.useRef(null);
    if(!found || latest===false && !chosen)return null;
    const {ask,actions=[]}=found.metadata;
    const pick=label=>{setChosen(label);window.dispatchEvent(new CustomEvent('vellum:send-text',{detail:{text:label,from:root.current}}));};
    return h('div',{ref:root,className:'agent-next','data-chosen':chosen?'true':undefined},
      h('span',{className:'agent-next-ask'},ask),
      h('span',{className:'agent-next-actions'},actions.map((label,index)=>h('button',{key:label,type:'button',className:'agent-next-action'+(index===0?' is-primary':''),
        disabled:!!chosen,'aria-pressed':chosen===label || undefined,onClick:()=>pick(label)},label))));
  }


  // --- Terminal commands ---------------------------------------------------------
  // Each command the agent runs: output streams in while it runs, then it folds to one line.
  // --- Copy what the agent ran ----------------------------------------------------
  function CopyButton({text,label='Copy command'}) {
    const [done,setDone]=window.React.useState(false);
    const copy=event=>{
      event.stopPropagation();
      navigator.clipboard?.writeText(String(text)).then(()=>{setDone(true);setTimeout(()=>setDone(false),1400);}).catch(()=>{});
    };
    const svg=(...paths)=>h('svg',{width:13,height:13,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},...paths);
    return h('button',{type:'button',className:'agent-copy'+(done?' is-done':''),onClick:copy,'aria-label':done?'Copied':label,title:done?'Copied':label},
      done?svg(h('path',{key:'c',d:'M20 6 9 17l-5-5'})):svg(h('rect',{key:'a',x:9,y:9,width:12,height:12,rx:2}),h('path',{key:'b',d:'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'})));
  }
  // The command a step ran, as the agent wrote it (no shell wrapper), copyable.
  function stepCommand(item) {
    if(stepKind(item)!=='command')return '';
    const input=item.metadata?.input ?? item.input;
    let given=input;
    if(typeof input==='string'){try{given=JSON.parse(input);}catch{given={command:input};}}
    const command=given && typeof given==='object'?(given.command ?? given.cmd ?? given.arguments?.command):'';
    return String(Array.isArray(command)?command.join(' '):command || '').trim();
  }
  // OpenCode-style smooth disclosure fold. Uses VellumMotion's critically damped
  // spring (zero bounce, momentum-preserving on mid-flight reversal) when available
  // and height is measurable; falls back to a CSS grid transition otherwise.
  const FOLD_DURATION = 0.22;
  const FOLD_OMEGA = (2 * Math.PI) / FOLD_DURATION;
  const FOLD_FALLBACK_MS = 220;
  const foldFrame = callback => typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame(callback) : setTimeout(() => callback(Date.now()), 16);
  const cancelFoldFrame = handle => typeof window.cancelAnimationFrame === 'function'
    ? window.cancelAnimationFrame(handle) : clearTimeout(handle);
  function clearFoldStyles(el) {
    if (!el) return;
    el.style.removeProperty('height');
    el.style.removeProperty('opacity');
    el.style.removeProperty('overflow');
    el.style.removeProperty('mask-image');
    el.style.removeProperty('-webkit-mask-image');
  }
  function paintFoldFrame(el, progress, targetHeight) {
    if (!el) return;
    const p = Math.min(1, Math.max(0, progress));
    const px = Math.max(0, targetHeight * p);
    el.style.height = px.toFixed(2) + 'px';
    el.style.opacity = Math.min(1, p / 0.45).toFixed(3);
    el.style.overflow = 'hidden';
    if (px > 4 && p < 0.995) {
      const feather = Math.min(24, Math.max(6, Math.round(px * 0.35)));
      const mask = `linear-gradient(to bottom, #000 calc(100% - ${feather}px), transparent 100%)`;
      el.style.maskImage = mask;
      el.style.webkitMaskImage = mask;
    } else {
      el.style.removeProperty('mask-image');
      el.style.removeProperty('-webkit-mask-image');
    }
  }
  function Fold({open, id, className='', children, ...rest}) {
    const reduced = window.React.useMemo(() => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, []);
    const [mounted, setMounted] = window.React.useState(!!open);
    const [shown, setShown] = window.React.useState(!!open);
    const [folding, setFolding] = window.React.useState(false);
    const [cssFallback, setCssFallback] = window.React.useState(false);
    const mountedRef = window.React.useRef(!!open);
    const progressRef = window.React.useRef(open ? 1 : 0);
    const heightRef = window.React.useRef(0);
    const springRef = window.React.useRef(null);
    const timer = window.React.useRef(null);
    const frame = window.React.useRef(null);
    const root = window.React.useRef(null);
    const inner = window.React.useRef(null);

    const stopAll = () => {
      if (springRef.current) { springRef.current.cancel(); springRef.current = null; }
      if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; }
      if (frame.current !== null) { cancelFoldFrame(frame.current); frame.current = null; }
    };

    // Mount immediately when opening so layout effect can measure and arm at 0px before paint.
    if (open && !mountedRef.current) {
      mountedRef.current = true;
      setMounted(true);
    }

    window.React.useLayoutEffect(() => {
      if (!mounted) return;
      const el = root.current;
      const Motion = window.VellumMotion;
      const canSpring = !reduced && !!Motion?.createSpring && !!el && el.scrollHeight > 0;

      if (open) {
        if (reduced) {
          stopAll();
          progressRef.current = 1;
          clearFoldStyles(el);
          setCssFallback(false);
          setShown(true);
          setFolding(false);
          return;
        }
        if (progressRef.current >= 0.999 && !springRef.current) {
          clearFoldStyles(el);
          setShown(true);
          setFolding(false);
          return;
        }
        if (canSpring) {
          setCssFallback(false);
          setShown(true);
          setFolding(true);
          heightRef.current = Math.max(heightRef.current, el.scrollHeight);
          if (springRef.current) {
            springRef.current.retarget(1);
            return;
          }
          paintFoldFrame(el, progressRef.current, heightRef.current);
          springRef.current = Motion.createSpring({
            value: progressRef.current,
            target: 1,
            omega: FOLD_OMEGA,
            restDelta: 0.002,
            restSpeed: 0.01,
            onFrame(value) {
              progressRef.current = value;
              const liveHeight = el.scrollHeight > heightRef.current ? el.scrollHeight : heightRef.current;
              heightRef.current = liveHeight;
              paintFoldFrame(el, value, liveHeight);
            },
            onSettle() {
              springRef.current = null;
              progressRef.current = 1;
              clearFoldStyles(el);
              setFolding(false);
            },
          });
          return;
        }
        // Fallback when VellumMotion isn't loaded or element has 0 height (e.g. jsdom).
        stopAll();
        setCssFallback(true);
        setFolding(true);
        frame.current = foldFrame(() => {
          frame.current = null;
          progressRef.current = 1;
          setShown(true);
          timer.current = setTimeout(() => {
            timer.current = null;
            setFolding(false);
          }, FOLD_FALLBACK_MS);
        });
      } else {
        if (reduced) {
          stopAll();
          progressRef.current = 0;
          mountedRef.current = false;
          clearFoldStyles(el);
          setShown(false);
          setFolding(false);
          setMounted(false);
          return;
        }
        if (canSpring) {
          setCssFallback(false);
          setShown(false);
          setFolding(true);
          if (springRef.current) {
            springRef.current.retarget(0);
            return;
          }
          heightRef.current = el.offsetHeight || el.scrollHeight;
          paintFoldFrame(el, progressRef.current, heightRef.current);
          springRef.current = Motion.createSpring({
            value: progressRef.current,
            target: 0,
            omega: FOLD_OMEGA,
            restDelta: 0.002,
            restSpeed: 0.01,
            onFrame(value) {
              progressRef.current = value;
              paintFoldFrame(el, value, heightRef.current);
            },
            onSettle() {
              springRef.current = null;
              progressRef.current = 0;
              mountedRef.current = false;
              // Keep collapsed geometry until React unmounts the node so it never
              // flashes back to natural height for a frame before disappearing.
              el.style.height = '0px';
              el.style.opacity = '0';
              el.style.overflow = 'hidden';
              setFolding(false);
              setMounted(false);
            },
          });
          return;
        }
        // Fallback close.
        stopAll();
        setCssFallback(true);
        setShown(false);
        setFolding(true);
        timer.current = setTimeout(() => {
          timer.current = null;
          progressRef.current = 0;
          mountedRef.current = false;
          setFolding(false);
          setMounted(false);
        }, FOLD_FALLBACK_MS);
      }
    }, [open, mounted, reduced]);

    window.React.useEffect(() => () => stopAll(), []);
    window.React.useEffect(() => {
      // Closed content must not keep focus or be read by assistive tech while it finishes closing.
      if (inner.current) inner.current.inert = !open;
    }, [open, mounted]);
    if (!mounted) return null;
    return h('div', {
      ref: root,
      id,
      className: 'agent-fold' + (className ? ' ' + className : ''),
      'data-open': shown ? 'true' : 'false',
      'data-folding': folding ? 'true' : undefined,
      'data-css-fold': cssFallback ? 'true' : undefined,
      'aria-hidden': open ? undefined : true,
      ...rest,
    }, h('div', {ref: inner, className: 'agent-fold-inner'}, children));
  }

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
      h(Fold,{open,id:region,className:'agent-terminal-body'},
        h('div',{className:'agent-terminal-surface'},
          h('div',{className:'agent-terminal-cwd'},h('span',null,meta.cwd || ''),meta.command && h(CopyButton,{text:meta.command})),
          String(meta.command || '').includes('\n') && h('pre',{className:'agent-terminal-command'},meta.command),
          h('pre',{ref:screen,className:'agent-terminal-output',tabIndex:0,'aria-label':'Command output',
            onScroll:event=>{const el=event.currentTarget;following.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;}},
            output || (running?'':'No output'),running && h('span',{className:'agent-terminal-cursor','aria-hidden':true})))));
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
  // --- The reply as a stream, like Claude Code and Codex -----------------------
  // Text, thinking and work in the order they happened. Each run of tool steps
  // between two stretches of text folds to one plain line ("Ran 3 commands,
  // read 2 files") that opens on click; the text itself always stays in view.
  const isReasoning=item=>['model_reasoning','reasoning_summary'].includes(item.type);
  const failedStatus=status=>['failed','error','blocked'].includes(status);
  const plural=(n,one,many)=>n+' '+(n===1?one:many);
  function stepKind(item) {
    const name=String(item.name==='tool_call'?(item.metadata?.input?.name || item.metadata?.input?.tool_name || ''):item.name || '');
    if(item.type==='terminal_command' || /^(Bash|PowerShell|command|shell|run_command)$/.test(name))return 'command';
    if(/^(Edit|MultiEdit|Write|NotebookEdit|file change|write_file|edit_file|apply_patch)$/.test(name))return 'edit';
    if(/^(Read|read_file|WebFetch|web_extract_pages|list_files)$/.test(name) || /source_reading/.test(item.type || ''))return 'read';
    if(/^(AskUserQuestion|ask_user)$/.test(name))return 'question';
    const bare=window.VellumUI.bareTool?.(name) || name;
    if(bare==='browser_navigate' || bare==='browser_tabs' && /new/.test(JSON.stringify(item.metadata?.input || '')))return 'page';
    if(/^browser_/.test(bare))return 'browse';
    if(bare==='vellum_chats' && /start_thread/.test(JSON.stringify(item.metadata?.input || '')))return 'thread';
    if(/^(web_search|search_web|web_research)$/.test(bare))return 'search';
    if(/^(web_extract|web_extract_pages|web_fetch)$/.test(bare))return 'webread';
    if(window.VellumUI.appTool?.(name))return 'app';
    if(isMemoryItem(item))return 'memory';
    if(/^(Grep|Glob|WebSearch)$/.test(name) || /search|serpapi/i.test(name) || /source_discovered/.test(item.type || ''))return 'search';
    return 'tool';
  }
  // "Ran 3 commands, read 2 files": what a run of steps did, in plain words.
  function stepsSummary(items) {
    const work=items.filter(item=>!isReasoning(item));
    if(!work.length)return 'Thinking';
    if(work.length===1)return window.VellumUI.workLabel(work[0]);
    const count={},apps=[];
    for(const item of work){
      const kind=stepKind(item);count[kind]=(count[kind] || 0)+1;
      const app=kind==='app' && window.VellumUI.appTool(item.name==='tool_call'?(item.metadata?.input?.name || item.metadata?.input?.tool_name):item.name)?.app;
      if(app && !apps.includes(app))apps.push(app);
    }
    const parts=[];
    if(count.command)parts.push('ran '+plural(count.command,'command','commands'));
    if(count.read)parts.push('read '+plural(count.read,'file','files'));
    if(count.edit)parts.push('edited '+plural(count.edit,'file','files'));
    if(count.search)parts.push(count.search===1?'searched once':'searched '+count.search+' times');
    if(count.webread)parts.push('read '+plural(count.webread,'page','pages'));
    if(count.page)parts.push('opened '+plural(count.page,'page','pages'));
    if(count.browse && !count.page)parts.push('used the browser');
    if(count.thread)parts.push('started '+plural(count.thread,'thread','threads'));
    if(count.memory)parts.push('checked memory');
    if(count.question)parts.push(count.question===1?'asked you a question':'asked you '+count.question+' questions');
    if(apps.length)parts.push('used '+(apps.length===1?apps[0]:apps.slice(0,-1).join(', ')+' and '+apps.at(-1)));
    if(count.tool)parts.push('used '+plural(count.tool,'tool','tools'));
    const text=parts.join(', ');
    return text.charAt(0).toUpperCase()+text.slice(1);
  }
  const sameText=(a,b)=>{const flat=value=>{if(value==null)return '';if(typeof value==='string'){try{return JSON.stringify(JSON.parse(value));}catch{return value.trim();}}return JSON.stringify(value);};return !!a && flat(a)===flat(b);};
  const hasValue=value=>value!=null && value!=='' && !(typeof value==='object' && !Object.keys(value).length);
  function StepRow({item,live,previews,onPreview}) {
    const [open,setOpen]=window.React.useState(false);
    const region='step-'+window.React.useId().replace(/:/g,'');
    if(item.type==='terminal_command')return h('li',{className:'agent-step agent-step-terminal'},h(TerminalCard,{item,live}));
    if(isReasoning(item)){
      const detail=String(item.detail || '').trim();
      const start=time(item.at), end=time(item.completedAt ?? item.updatedAt ?? item.at);
      const sec=start!==null && end!==null && end>start?(end-start)/1000:0;
      const label=item.type==='reasoning_summary'?'Reasoning summary':sec>=1?'Thought for '+duration(sec):'Thought';
      return h('li',{className:'agent-step agent-step-thought','data-status':live && item.status!=='completed'?'running':'done'},
        h('div',{className:'agent-step-line'},
          h('button',{type:'button',className:'agent-step-trigger','aria-expanded':detail?open:undefined,'aria-controls':detail?region:undefined,disabled:!detail,onClick:()=>setOpen(!open)},
            h('span',{className:'agent-step-label'},label),
            detail && h('span',{className:'agent-step-chevron','aria-hidden':true},h(Icon,{kind:'chevron',size:11})))),
        detail && h(Fold,{open,id:region,className:'agent-step-detail'},
          h('div',{className:'agent-step-detail-inner'},h(window.VellumUI.AnswerMarkdown,{text:detail}))));
    }
    const meta=item.metadata || {}, failed=failedStatus(item.status), running=live && !terminal(item.status);
    const link=safeUrl(item.source?.url);
    const opens=[meta.input ?? item.input,item.detail,meta.output].some(hasValue) || !!item.source;
    const command=stepCommand(item);
    const at=previews.findIndex(preview=>preview.id===item.id);
    return h('li',{className:'agent-step','data-status':failed?'failed':running?'running':'done'},
      h('div',{className:'agent-step-line'},
        h('button',{type:'button',className:'agent-step-trigger','aria-expanded':opens?open:undefined,'aria-controls':opens?region:undefined,disabled:!opens,onClick:()=>setOpen(!open)},
          h('span',{className:'agent-step-label'},window.VellumUI.workLabel(item)),
          failed && h('span',{className:'agent-step-flag'},'Failed'),
          opens && h('span',{className:'agent-step-chevron','aria-hidden':true},h(Icon,{kind:'chevron',size:11}))),
        link && h('a',{href:link,target:'_blank',rel:'noopener noreferrer',className:'agent-step-link','aria-label':'Open source'},h(Icon,{kind:'external',size:11})),
        command && h(CopyButton,{text:command}),
        at>=0 && onPreview && h(StepThumb,{previews,index:at,onOpen:onPreview})),
      h(Fold,{open,id:region,className:'agent-step-detail'},
        h('div',{className:'agent-step-detail-inner'},
          command ? h('div',{className:'agent-step-command'},h('pre',null,command),h(CopyButton,{text:command}))
            : h(Preview,{label:'Input',value:meta.input ?? item.input}),
          // The same text as the input again adds nothing.
          !isMemoryItem(item) && !sameText(item.detail,meta.input ?? item.input) && !(command && String(item.detail || '').includes(command.slice(0,60))) && h(Preview,{label:'Details',value:item.detail}),
          h(Preview,{label:'Result',value:meta.output}),
          item.source && h(SourceDetails,{source:item.source}))));
  }
  const commandFailed=item=>item.type==='terminal_command' && terminal(item.status) && (item.metadata?.timed_out || typeof item.metadata?.exit_code==='number' && item.metadata.exit_code!==0);
  function StepGroup({items,live,previews,onPreview}) {
    const [choice,setChoice]=window.React.useState(null);
    const region='steps-'+window.React.useId().replace(/:/g,'');
    const work=items.filter(item=>!isReasoning(item));
    const current=work.filter(item=>live && !terminal(item.status)).at(-1) || items.filter(item=>live && !terminal(item.status)).at(-1);
    // A command waiting for the user's yes is the one thing worth opening unasked.
    const waiting=items.some(item=>item.type==='terminal_command' && item.metadata?.phase==='approval' && !terminal(item.status));
    const open=choice ?? waiting;
    const failed=items.filter(item=>failedStatus(item.status) || commandFailed(item)).length;
    const label=current?window.VellumUI.workLabel(current):stepsSummary(items);
    const started=time(items[0].at), ended=Math.max(...items.map(item=>time(item.updatedAt ?? item.at) ?? 0));
    const seconds=!current && started!==null && ended>started?(ended-started)/1000:0;
    const stepCount=work.length || items.length;
    return h('section',{className:'agent-steps','data-running':current?'true':undefined},
      h('button',{type:'button',className:'agent-steps-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setChoice(!open)},
        current && h('span',{className:'agent-steps-dot','aria-hidden':true}),
        h('span',{key:label,className:'agent-steps-label'+(current?' agent-shimmer':''),'data-text':current?label:undefined},label),
        current && stepCount>1 && h('span',{className:'agent-steps-meta'},plural(stepCount,'step','steps')),
        !current && seconds>=1 && h('span',{className:'agent-steps-meta'},duration(seconds)),
        !current && failed>0 && h('span',{className:'agent-steps-meta agent-steps-failed'},failed+' failed'),
        h('span',{className:'agent-steps-chevron','aria-hidden':true},h(Icon,{kind:'chevron',size:12}))),
      h(Fold,{open,id:region},h('ol',{className:'agent-steps-list'},items.map(item=>h(StepRow,{key:item.id,item,live,previews,onPreview})))));
  }
  // The pieces of one reply in order: text, thinking, and runs of steps.
  // Contiguous interleaved thought + step runs with no spoken text between them
  // and 2+ step runs coalesce into one summary row (with thoughts inspectable
  // inside), while an actively streaming thought stays visible outside the fold.
  // The task list is anchored separately so it stays in view while the reply runs.
  function replySegments(msg,prefs,live=false) {
    const text=String(msg.text || '');
    const all=window.VellumUI.workItems(msg);
    const steps=msg.voice?[]:visibleSteps(all.filter(item=>!isReasoning(item)),prefs);
    const thoughts=prefs.thinking?all.filter(item=>isReasoning(item) && String(item.detail || '').trim()):[];
    const steers=(msg.steers || []).map(item=>({kind:'steer',item}));
    const events=[...steps.map(item=>({kind:'steps',item})),...thoughts.map(item=>({kind:'thought',item})),...steers]
      .map((event,order)=>({...event,offset:Math.min(text.length,Math.max(0,event.item.textOffset || 0)),at:time(event.item.at) ?? 0,order}))
      .sort((a,b)=>a.offset-b.offset || a.at-b.at || a.order-b.order);
    const segments=[];
    let position=0;
    for(const event of events) {
      if(event.offset>position){segments.push({kind:'text',from:position,to:event.offset});position=event.offset;}
      const last=segments.at(-1);
      if(last && last.kind===event.kind && event.kind!=='steer')last.items.push(event.item);
      else segments.push({kind:event.kind,items:[event.item]});
    }
    if(text.length>position || !segments.length)segments.push({kind:'text',from:position,to:Infinity});
    const coalesced=[];
    for(let i=0;i<segments.length;) {
      if(segments[i].kind!=='steps' && segments[i].kind!=='thought') { coalesced.push(segments[i++]); continue; }
      let j=i;
      while(j<segments.length && (segments[j].kind==='steps' || segments[j].kind==='thought')) j++;
      let end=j;
      // Keep an actively streaming thought at the tail open and readable live.
      if(live && end>i && segments[end-1].kind==='thought' && segments[end-1].items.some(item=>item.status!=='completed')) end--;
      const slice=segments.slice(i,end);
      const stepRuns=slice.filter(segment=>segment.kind==='steps').length;
      if(stepRuns>=2) coalesced.push({kind:'steps',items:slice.flatMap(segment=>segment.items)});
      else coalesced.push(...slice);
      if(end<j) coalesced.push(...segments.slice(end,j));
      i=j;
    }
    return coalesced;
  }
  // What this task is doing right now, in its own words: the step that is running,
  // else the item on its task list it is working on, else the heading of its latest
  // thinking. Never a generic phase ("Starting", "Preparing reply"): with nothing
  // specific to say, the line is only a quiet dot.
  const thoughtHeading=items=>{
    const found=String(items.filter(isReasoning).at(-1)?.detail || '').match(/\*\*([^*\n]{3,80})\*\*/g);
    return found?found.at(-1).replace(/\*\*/g,'').trim():'';
  };
  function taskFocus(msg) {
    const items=window.VellumUI.workItems(msg);
    const running=items.filter(item=>!isReasoning(item) && !terminal(item.status)).at(-1);
    if(running)return window.VellumUI.workLabel(running);
    const step=window.VellumUI.taskPlan(msg)?.steps.find(item=>item.status==='in_progress');
    if(step)return String(step.content);
    return thoughtHeading(items);
  }
  // --- Finished work, folded -------------------------------------------------------
  // Once a reply is done, the notes and steps that led to the answer fold into one
  // line ("Worked for 1m 21s", or "Continued for 41s" after a steer), as T3 Code and Codex do.
  function workedSeconds(msg) {
    const trace=msg.trace || {};
    if(Number(trace.elapsedSeconds)>0)return Number(trace.elapsedSeconds);
    const start=time(trace.startedAt),end=time(trace.completedAt);
    if(start!==null && end!==null && end>start)return (end-start)/1000;
    const stamps=window.VellumUI.workItems(msg).flatMap(item=>[time(item.startedAt || item.at),time(item.completedAt || item.at)]).filter(value=>value!==null);
    return stamps.length>1?(Math.max(...stamps)-Math.min(...stamps))/1000:0;
  }
  function WorkedFor({msg,children,seconds:given,continued}) {
    const [open,setOpen]=window.React.useState(false);
    const region=window.React.useId();
    const seconds=given ?? workedSeconds(msg);
    const verb=continued?'Continued':'Worked';
    return h('section',{className:'agent-worked'+(open?' is-open':'')},
      h('button',{type:'button',className:'agent-worked-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
        h('span',null,seconds>=1?verb+' for '+duration(seconds):verb),h(Icon,{kind:'chevron',size:12})),
      h(Fold,{open,id:region,className:'agent-worked-body'},children));
  }
  function LiveLine({msg}) {
    const [now,setNow]=window.React.useState(Date.now());
    window.React.useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
    // Holds each label long enough to read, but fills an empty line at once.
    // Before its first word, the app says what it is doing ("Starting Claude", "Resuming Claude session").
    const opening=!taskFocus(msg) && !String(msg.content || '').trim() && window.VellumUI.workItems(msg).length===0
      ? (msg.activity || []).filter(item=>item && item.type==='engine_status').at(-1) : null;
    const focus=taskFocus(msg) || opening?.label || '',label=useSteadyLabel(focus,true) || focus;
    const started=time(msg.trace?.startedAt), elapsed=started===null?0:(now-started)/1000;
    const Logo=window.VellumUI.ModelLogo;
    return h('div',{className:'agent-live-line'+(opening?' is-opening':''),role:'status','aria-live':'polite','aria-label':label || 'Working'},
      opening && Logo ? h('span',{className:'agent-live-logo','aria-hidden':true},h(Logo,{model:{id:opening.metadata?.model || ''}})) : h('span',{className:'agent-steps-dot','aria-hidden':true}),
      label && h('span',{key:label,className:'agent-steps-label agent-shimmer','data-text':label},label),
      label && elapsed>=1 && h('span',{className:'agent-steps-meta'},duration(elapsed)));
  }
  // --- Questions the agent asks ------------------------------------------------
  // Its choices as buttons, answered right in the reply. The window-wide approval
  // box leaves alone any question a reply is already showing.
  const shownQuestions=new Map();
  window.VellumQuestions={
    shown:id=>(shownQuestions.get(id) || 0)>0,
    show(ids){for(const id of ids)shownQuestions.set(id,(shownQuestions.get(id) || 0)+1);window.dispatchEvent(new CustomEvent('vellum-questions-shown'));},
    hide(ids){for(const id of ids){const n=(shownQuestions.get(id) || 0)-1;if(n>0)shownQuestions.set(id,n);else shownQuestions.delete(id);}window.dispatchEvent(new CustomEvent('vellum-questions-shown'));},
  };
  function questionOptions(details) {
    return (Array.isArray(details.options)?details.options:[]).map(option=>typeof option==='string'?{label:option}:option)
      .filter(option=>option && String(option.label || '').trim()).slice(0,8);
  }
  // --- Antigravity-style 4-option permission card ------------------------------
  // 1: Yes, allow this time
  // 2: Yes, and always allow '<prefix>' in this conversation (session scope)
  // 3: Yes, and always allow '<prefix>' (persistent allowlist / full scope)
  // 4: No (tell the agent what to do instead)
  function commandPrefixLabel(command) {
    const text = String(command || '').trim().replace(/\s+/g, ' ');
    if (!text) return '';
    if (/(?:&&|\|\||[;|\n]|`|\$\()/.test(text)) return text;
    const parts = text.split(' ');
    if (parts.length <= 2) return text;
    const head = parts[0].toLowerCase().replace(/\.(?:exe|cmd)$/i, '');
    if (['python', 'py', 'python3'].includes(head) && parts[1] === '-m' && parts.length >= 3) return parts.slice(0, 3).join(' ');
    if (!parts[1].startsWith('-')) return parts.slice(0, 2).join(' ');
    return parts[0];
  }
  function clipText(value, max = 140) {
    const s = String(value || '').trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }
  function PermissionPrompt({item, onAllowAll}) {
    const details = item.details || {};
    const terminal = details.kind === 'terminal', computer = details.kind === 'computer_use', provider = details.kind === 'provider', send = details.kind === 'bot_send';
    const [selected, setSelected] = window.React.useState(1);
    const [feedback, setFeedback] = window.React.useState('');
    const [busy, setBusy] = window.React.useState(false);
    const [error, setError] = window.React.useState('');
    const inputRef = window.React.useRef(null);
    const prefix = terminal ? (details.prefix || commandPrefixLabel(details.command)) : '';
    const shortPrefix = clipText(prefix || details.command || item.title, 120);
    const codePreview = terminal ? details.command
      : details.patch ? details.patch
      : computer && details.command ? ['agent-desktop', details.headed ? '--headed' : '', details.command, ...(details.args || [])].filter(Boolean).join(' ')
      : send && Array.isArray(details.calls) ? details.calls.map(c => `${c.tool}\n${c.arguments || ''}`).join('\n\n')
      : '';
    const subtitle = terminal
      ? (details.description && details.description.startsWith('Install') ? details.description : `Runs in ${details.cwd || 'workspace'} with ${details.shell || 'shell'}.`)
      : (details.description || (send ? `Asked because ${details.bot_name || 'this bot'}'s Sending on your behalf is set to Ask every time.`
        : provider ? 'Asked because of the approval setting under the message box.'
        : computer ? 'Stand it down any time in Settings › Computer use.'
        : 'Applies to every chat and stays after restart.'));
    const options = [
      {num: 1, label: 'Yes, allow this time'},
      {num: 2, label: terminal ? `Yes, and always allow '${shortPrefix}' in this conversation`
        : send && Array.isArray(details.allow_keys) && details.allow_keys.length ? `Yes, and always allow ${details.allow_keys.join(', ')}`
        : 'Yes, and always allow in this conversation'},
      {num: 3, label: terminal ? `Yes, and always allow '${shortPrefix}'`
        : computer ? 'Yes, and allow computer use without asking'
        : provider ? 'Yes, and allow all commands without asking'
        : 'Yes, and always allow'},
      {num: 4, label: 'No (tell the agent what to do instead)'},
    ];
    const submit = async (choice = selected) => {
      if (busy) return;
      setBusy(true); setError('');
      try {
        if (choice === 1) {
          await window.VellumHarness.decide(item.id, true);
        } else if (choice === 2) {
          if (terminal) await window.VellumHarness.decide(item.id, true, null, {scope: 'session', prefix});
          else if (send && window.VellumBotSends) await window.VellumBotSends.alwaysAllow(item);
          else await window.VellumHarness.decide(item.id, true, null, {scope: 'session'});
        } else if (choice === 3) {
          if (terminal) await window.VellumHarness.decide(item.id, true, null, {scope: 'always', prefix});
          else if (typeof onAllowAll === 'function') await onAllowAll();
          else await window.VellumHarness.decide(item.id, true, null, {scope: 'always'});
        } else {
          await window.VellumHarness.decide(item.id, false, feedback.trim() || null);
        }
      } catch (_) {
        setBusy(false);
        setError('That did not reach the agent. Try again.');
      }
    };
    const skip = () => {
      if (busy) return;
      setBusy(true); setError('');
      window.VellumHarness.decide(item.id, false).catch(() => { setBusy(false); setError('That did not reach the agent. Try again.'); });
    };
    window.React.useEffect(() => {
      if (selected === 4 && inputRef.current) inputRef.current.focus();
    }, [selected]);
    window.React.useEffect(() => {
      const onKey = event => {
        const inInput = event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA');
        if (event.key === 'Escape') { event.preventDefault(); skip(); return; }
        if (!inInput && ['1', '2', '3', '4'].includes(event.key)) {
          event.preventDefault();
          setSelected(Number(event.key));
          return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          submit(selected);
        }
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [selected, feedback, busy]);
    return h('section', {className: 'agent-perm', role: 'dialog', 'aria-label': item.title, 'data-approval-id': item.id},
      h('div', {className: 'agent-perm-head'},
        h('span', {className: 'agent-perm-icon', 'aria-hidden': true}, h(Icon, {kind: terminal ? 'tool' : 'step', size: 15})),
        h('h3', {className: 'agent-perm-title'}, item.title || 'Allow this action?')),
      subtitle && h('p', {className: 'agent-perm-desc'}, subtitle),
      details.runsHostCode && h('p', {className: 'agent-perm-warn'}, "This plugin includes code that runs in Vellum's backend with full access."),
      codePreview && h('pre', {className: 'agent-perm-code'}, codePreview),
      Array.isArray(details.files) && details.files.length > 0 && h('p', {className: 'agent-perm-files'}, details.files.join(' · ')),
      h('div', {className: 'agent-perm-options', role: 'radiogroup', 'aria-label': 'Permission options'},
        options.map(opt => {
          const active = selected === opt.num;
          return h('div', {
            key: opt.num,
            role: 'radio',
            tabIndex: 0,
            'aria-checked': active,
            className: 'agent-perm-opt' + (active ? ' is-selected' : ''),
            onClick: () => setSelected(opt.num),
            onDoubleClick: () => { if (opt.num !== 4) submit(opt.num); },
            onKeyDown: e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setSelected(opt.num); } },
          },
            h('span', {className: 'agent-perm-num'}, String(opt.num)),
            opt.num === 4 && active
              ? h('input', {
                  ref: inputRef,
                  type: 'text',
                  className: 'agent-perm-input',
                  value: feedback,
                  disabled: busy,
                  placeholder: 'Tell the agent what to do instead…',
                  'aria-label': 'Tell the agent what to do instead',
                  onClick: e => e.stopPropagation(),
                  onChange: e => setFeedback(e.target.value),
                })
              : h('span', {className: 'agent-perm-label'}, opt.label));
        })),
      error && h('p', {className: 'agent-question-error', role: 'alert'}, error),
      h('div', {className: 'agent-perm-foot'},
        h('button', {type: 'button', className: 'agent-perm-skip', disabled: busy, onClick: skip}, 'Skip'),
        h('button', {type: 'button', className: 'agent-perm-submit', disabled: busy, onClick: () => submit(selected)}, 'Submit ↵')));
  }

  function QuestionPrompt({item}) {
    const details=item.details || {};
    const [busy,setBusy]=window.React.useState(false),[other,setOther]=window.React.useState(''),[error,setError]=window.React.useState('');
    const options=questionOptions(details);
    const send=(approved,answer)=>{
      setBusy(true);setError('');
      window.VellumHarness.decide(item.id,approved,answer).catch(()=>{setBusy(false);setError('That did not reach the agent. Try again.');});
    };
    return h('div',{className:'agent-question',role:'group','aria-label':details.question || item.title,'data-question-id':item.id},
      details.header && h('span',{className:'agent-question-header'},details.header),
      // At the end of a stage: what it finished and what the next step would do.
      [['Done',details.done],['Next',details.next]].map(([title,rows])=>Array.isArray(rows) && rows.length>0 && h('section',{key:title,className:'agent-question-section'},
        h('h4',null,title),
        h('ul',null,rows.map((row,index)=>h('li',{key:index},String(row)))))),
      h('p',{className:'agent-question-text'},details.question || item.title),
      options.length>0 && h('div',{className:'agent-question-options'},options.map((option,index)=>
        h('button',{key:index,type:'button',className:'agent-question-option'+(index===0?' is-first':''),disabled:busy,onClick:()=>send(true,String(option.label))},
          h('span',{className:'agent-question-label'},String(option.label)),
          option.description && h('span',{className:'agent-question-desc'},String(option.description))))),
      h('form',{className:'agent-question-other',onSubmit:event=>{event.preventDefault();if(other.trim())send(true,other.trim());}},
        h('input',{type:'text',value:other,disabled:busy,placeholder:options.length?'Or type your own answer':'Type your answer','aria-label':'Your answer',onChange:event=>setOther(event.target.value)}),
        h('button',{type:'submit',className:'agent-question-send',disabled:busy || !other.trim()},'Send'),
        h('button',{type:'button',className:'agent-question-skip',disabled:busy,onClick:()=>send(false)},'Skip')),
      error && h('p',{className:'agent-question-error',role:'alert'},error));
  }
  function QuestionCards({msg}) {
    const harness=window.VellumHarness;
    const all=harness?.useApprovals?harness.useApprovals():[];
    const thread=String(msg.thread_id || msg.threadId || '');
    const asked=msg.streaming?all.filter(item=>item.details?.kind==='question' && (!thread || !item.details.thread_id || item.details.thread_id===thread)):[];
    const ids=asked.map(item=>item.id).join(' ');
    window.React.useEffect(()=>{
      const list=ids?ids.split(' '):[];
      window.VellumQuestions.show(list);
      return()=>window.VellumQuestions.hide(list);
    },[ids]);
    if(!asked.length)return null;
    return h('div',{className:'agent-questions'},asked.map(item=>h(QuestionPrompt,{key:item.id,item})));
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
    const [choice,setOpen]=window.React.useState(null);
    const [now,setNow]=window.React.useState(Date.now());
    const region='thought-'+window.React.useId().replace(/:/g,'');
    const textRef=window.React.useRef(null);
    // One segment of thinking when the work list interleaves it with tool steps.
    const items=segment || activityItems(msg).filter(item=>['model_reasoning','reasoning_summary'].includes(item.type) && String(item.detail || '').trim());
    const ended=['done','completed','cancelled','interrupted','error','failed'].includes(msg.responseStatus || msg.trace?.status);
    const thinking=!!msg.streaming && !ended && items.some(item=>item.status!=='completed');
    // Open while it thinks, so the thinking can be read live; folded once it is done.
    const open=choice ?? thinking;
    const first=items.reduce((min,item)=>Math.min(min,time(item.at) ?? Infinity),Infinity);
    const last=items.reduce((max,item)=>Math.max(max,time(item.completedAt ?? item.at) ?? 0),0);
    window.React.useEffect(()=>{if(!thinking)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[thinking]);
    // Follow the live text while it streams, like watching it think.
    const follow=window.React.useRef(true);
    const detail=items.map(item=>item.detail || '').join('\n\n');
    // The thought is real streamed text; reveal it smoothly as it arrives, like the reply.
    const reveal = (window.VellumUI.useStreamingText || (value=>({text:value})))(detail,thinking,prefs.speed);
    const shown=String(reveal.text || '');
    let cursor=0;
    const parts=items.map(item=>{
      const value=String(item.detail || '');
      const piece=shown.slice(cursor,cursor+value.length);
      cursor+=value.length+2; // joined with a blank line below
      return piece.trim() ? h(window.VellumUI.AnswerMarkdown,{key:item.id,text:piece,animate:thinking && reveal.animated}) : null;
    });
    window.React.useEffect(()=>{if(open && thinking && follow.current && textRef.current)textRef.current.scrollTop=textRef.current.scrollHeight;},[open,thinking,shown]);
    if(!items.length || !prefs.thinking)return null;
    const seconds=Number.isFinite(first)?Math.max(1,Math.round(((thinking?now:(last||now))-first)/1000)):0;
    const summaryOnly=!items.some(item=>item.type==='model_reasoning');
    const label=thinking?(thoughtHeading(items) || 'Thinking')
      :summaryOnly?'Reasoning summary':seconds?`Thought for ${seconds}s`:'Thought process';
    return h('section',{className:'agent-thought-process'+(thinking?' is-thinking':'')},
      h('button',{type:'button',className:'agent-thought-heading','aria-expanded':open,'aria-controls':region,onClick:()=>setOpen(!open)},
        h(Icon,{kind:'reasoning'}),
        thinking && window.VellumUI.AnimatedStatus ? h(window.VellumUI.AnimatedStatus,{text:label+(seconds?` · ${seconds}s`:''),variant:prefs.loading || 'cascade'}) : label,
        h(Icon,{kind:'chevron',size:12})),
      h(Fold,{open,id:region,className:'agent-thought-text'},h('div',{ref:textRef,className:'agent-thought-text-inner','aria-live':thinking?'polite':undefined,
        onScroll:event=>{const el=event.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;},
        onPointerEnter:()=>{follow.current=false;},
        onPointerLeave:event=>{const el=event.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<24;}},
        parts)));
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
    const ended=['done','completed','cancelled','interrupted','error','failed'].includes(msg.responseStatus || msg.trace?.status);
    const live=!!msg.streaming && !ended,done=plan.steps.filter(step=>step.status==='completed').length;
    const open=folded===null?live || done<plan.steps.length || plan.steps.length<=8:!folded;
    const mark=status=>status==='completed'?h('svg',{viewBox:'0 0 16 16',className:'task-mark'},h('circle',{cx:8,cy:8,r:6.4}),h('path',{d:'m5.2 8.2 2 2 3.7-4.2'}))
      :h('svg',{viewBox:'0 0 16 16',className:'task-mark'},h('circle',{cx:8,cy:8,r:6.4}));
    return h('section',{className:'task-plan'+(live?' is-live':''),'aria-label':'Task list'},
      h('button',{type:'button',className:'task-plan-head','aria-expanded':open,onClick:()=>setFolded(open)},h('strong',null,plan.intro || (done===plan.steps.length?'Done':'Working through it')),
        h('span',{className:'task-plan-count'},done+' of '+plan.steps.length)),
      h(Fold,{open},h('ol',null,plan.steps.map((step,index)=>{
        const status=index===current?(live?'in_progress':'stopped'):step.status==='in_progress'?'pending':step.status;
        return h('li',{key:index,style:{'--i':index},'data-status':status,'aria-current':status==='in_progress'?'step':undefined},mark(status),h('span',null,step.content),
          h('span',{className:'agent-sr-only'},status==='completed'?' (done)':status==='in_progress'?' (working on it)':''));
      }))));
  }
  function StreamingResponse({msg,actions,onOpenActivity,latest}) {
    const prefs=window.VellumUI.useResponsePreferences();
    const endedStatus=['done','completed','cancelled','interrupted','error','failed'].includes(msg.responseStatus || msg.trace?.status);
    const reveal=window.VellumUI.useStreamingText(msg.text || '',!!msg.streaming && !endedStatus,prefs.speed);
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
    const previews=responsePreviews(msg);
    const [viewer,setViewer]=window.React.useState(null);
    const ended=['done','completed','cancelled','interrupted','error','failed'].includes(msg.responseStatus || msg.trace?.status);
    // A finished reply never stays live, even if a late activity tick left streaming on.
    const live=!!msg.streaming && !ended;
    // Everything in the order it happened: what the agent said, what it thought,
    // and the steps it took in between, each run of steps folded to one line.
    const segments=replySegments(msg,prefs,live);
    const lastText=segments.findLastIndex(segment=>segment.kind==='text');
    let body=segments.map((segment,index)=>{
      if(segment.kind==='text')return textBlock(reveal.text.slice(segment.from,segment.to),'text-'+segment.from,(live || reveal.pending) && reveal.animated && index===lastText);
      const key=segment.kind+'-'+segment.items[0].id;
      if(segment.kind==='thought')return h(ThoughtProcess,{key,msg,items:segment.items});
      if(segment.kind==='plan')return h(TaskPlan,{key,msg});
      if(segment.kind==='steer')return h('div',{key,className:'agent-steer'},
        h('span',{className:'agent-steer-label'},h('svg',{width:12,height:12,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},h('path',{d:'M15 14l5-5-5-5'}),h('path',{d:'M20 9H9.5A5.5 5.5 0 0 0 4 14.5V20'})),'Steer'),
        h('div',{className:'agent-steer-bubble'},segment.items[0].text));
      // The page itself shows in the floating browser preview, so the steps stay text, as in T3 Code.
      return h(StepGroup,{key,items:segment.items,live,previews:[],onPreview:setViewer});
    });
    const hasPlan=!!window.VellumUI.taskPlan(msg);
    // Done: the work folds, as in T3 Code. Each stretch before a message you sent mid-reply
    // folds whole under "Worked for …"; the last folds up to its answer, "Continued for …" after a steer.
    if(!live){
      const cuts=segments.map((segment,index)=>segment.kind==='steer'?index:-1).filter(index=>index>=0);
      const steerAt=index=>time(segments[index].items[0].at);
      const spans=[],folded=[];
      let from=0;
      for(const cut of [...cuts,segments.length]){spans.push([from,cut]);from=cut+1;}
      spans.forEach(([start,end],n)=>{
        const final=n===spans.length-1;
        const kinds=segments.slice(start,end);
        // Keep the last spoken answer in view. Empty trailing text, or work that
        // arrived after the answer, must not pull that answer into the fold.
        const lastSpoken=kinds.findLastIndex(segment=>segment.kind==='text' && cleanText(reveal.text.slice(segment.from,segment.to)).trim());
        const answer=final?(lastSpoken<0?kinds.length:kinds.slice(0,lastSpoken).findLastIndex(segment=>segment.kind!=='text')+1):kinds.length;
        const began=n===0?time(msg.trace?.startedAt):steerAt(cuts[n-1]);
        const ended=final?time(msg.trace?.completedAt):steerAt(cuts[n]);
        const seconds=n===0 && final?undefined:(began!==null && ended!==null && ended>began?(ended-began)/1000:0);
        const planNode=final && hasPlan ? h(TaskPlan,{key:'plan',msg}) : null;
        if(answer>0 && kinds.slice(0,answer).some(segment=>segment.kind!=='text'))
          folded.push(h(WorkedFor,{key:'worked-'+n,msg,seconds,continued:n>0},[...body.slice(start,start+answer),...(planNode?[planNode]:[])]),...body.slice(start+answer,end));
        else folded.push(...body.slice(start,end),...(planNode?[planNode]:[]));
        if(!final)folded.push(body[end]);
      });
      body=folded;
    } else if(hasPlan) {
      // Keep the live task list anchored below the activity stream and narration, right above the composer.
      body.push(h(TaskPlan,{key:'plan',msg}));
    }
    // The live line shows only when nothing else on screen is visibly moving.
    const last=segments.at(-1);
    const moving=live && last && (last.kind==='steps' && last.items.some(item=>!terminal(item.status))
      || last.kind==='thought' && last.items.some(item=>item.status!=='completed')
);
    if(live && !moving && !msg.voice)body.push(h(LiveLine,{key:'live',msg}));
    body.push(h(QuestionCards,{key:'questions',msg}));
    if(!live){body.push(h(ChangesRow,{key:'changes',msg}));body.push(h(NextStep,{key:'next',msg,latest}));}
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

      h(Citations,{sources:shownSources,idPrefix:prefix,activeId,onActivate:setActiveId}),
      !msg.streaming && !reveal.pending && h('div',{className:'agent-response-actions'},actions));
  }
  function ActivityInspector({msg}) {
    const [activeId,setActiveId]=window.React.useState(null);
    const prefix='inspector-'+window.React.useId().replace(/:/g,'');
    return h('div',{className:'agent-response'},h(AgentActivity,{msg,defaultOpen:true}),
      h(Citations,{sources:msg.sources || msg.trace?.sources || [],idPrefix:prefix,activeId,onActivate:setActiveId}));
  }
  window.VellumUI={...window.VellumUI,QuestionPrompt,PermissionPrompt,stepsSummary,TaskPlan,AgentActivity,StreamingResponse,Citations,ActivityInspector,MemoryRecall,HandoffChips,SkillUseChips,activityItems,responseSources,recalledMemories,responsePreviews};
})();
