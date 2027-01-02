import React,{act} from 'react';
import ReactDOM from 'react-dom';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';

const components=resolve(dirname(fileURLToPath(import.meta.url)),'../../design/Velllum/uploads/components');
const load=name=>Function('window',readFileSync(resolve(components,name),'utf8'))(window);
const at=seconds=>new Date(Date.parse('2026-12-04T09:00:00Z')+seconds*1000).toISOString();
const reply={id:'m1',text:'Done.',streaming:false,responseStatus:'done',
  trace:{startedAt:Date.parse(at(0)),completedAt:Date.parse(at(27))},
  activity:[
    {id:'r1',type:'model_reasoning',status:'completed',detail:'The user wants Petdex gone. List the plugins.',at:at(1),completedAt:at(4)},
    {id:'t1',type:'tool_call_completed',name:'plugin_manager',status:'completed',label:'Used Plugin Manager',at:at(5)},
    {id:'r2',type:'model_reasoning',status:'completed',detail:'ui-petdex is the entry to turn off.',at:at(6),completedAt:at(8)},
  ]};

let host,root;
beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  window.React=React;window.ReactDOM=ReactDOM;
  window.VellumUI={useResponsePreferences:()=>({work_steps:true,memory_steps:true,thinking:true,citations:'auto',style:'plain'}),
    useStreamingText:text=>({text,animated:false,pending:false,finish(){}}),AnswerMarkdown:({text})=>React.createElement('p',null,text),ThinkingOrb:()=>null};
  load('response-progress.js');load('agent-response.js');
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});

const show=msg=>act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg,actions:null})));
// Renders a reply, with a finished one's "Worked for" fold opened so its steps can be read.
const render=async msg=>{await show(msg);const fold=host.querySelector('.agent-worked-heading');if(fold && fold.getAttribute('aria-expanded')==='false')await act(async()=>fold.click());};
// The reply's pieces as they read top to bottom (inside the opened fold too).
const pieces=()=>[...host.querySelector('.agent-response').children].flatMap(node=>node.classList.contains('agent-worked')?[...(node.querySelector('.agent-worked-body .agent-fold-inner') || node.querySelector('.agent-worked-body')).children]:[node]).map(node=>
  node.classList.contains('agent-response-content')?'text:'+node.textContent
  :node.classList.contains('agent-steps')?'steps:'+node.querySelector('.agent-steps-label').textContent
  :node.classList.contains('agent-thought-process')?'thought'
  :node.className).filter(piece=>piece!=='agent-response-actions');

test('text, thinking and steps read in the order they happened, with no work box around them',async()=>{
  const said='Let me list your plugins.';
  const msg={...reply,text:said+'Turned off Petdex.',activity:[
    {...reply.activity[0],textOffset:0},{...reply.activity[1],textOffset:said.length},{...reply.activity[2],textOffset:said.length}]};
  await render(msg);
  expect(pieces()).toEqual(['thought','text:'+said,'steps:Used Plugin Manager','thought','text:Turned off Petdex.']);
  expect(host.querySelector('.agent-work')).toBeNull();
  // Finished thinking is folded to its time; the steps are folded to one line.
  expect(host.querySelector('.agent-thought-heading').textContent).toContain('Thought for 3s');
  expect(host.querySelector('.agent-thought-text')).toBeNull();
  expect(host.querySelector('.agent-steps-list')).toBeNull();
});

test('a run of steps folds to one plain summary that opens on click',async()=>{
  const at2=seconds=>at(10+seconds);
  const activity=[
    {id:'c1',type:'terminal_command',name:'run_command',status:'completed',at:at2(0),updatedAt:at2(1),metadata:{command:'npm test',exit_code:0,output:'ok'}},
    {id:'c2',type:'terminal_command',name:'run_command',status:'completed',at:at2(2),updatedAt:at2(3),metadata:{command:'npm run build',exit_code:1,output:'boom'}},
    {id:'f1',type:'tool_call_completed',name:'Read',status:'completed',at:at2(4),updatedAt:at2(5),metadata:{input:{file_path:'C:/app/main.js'}}},
  ].map(item=>({...item,textOffset:8}));
  await render({...reply,text:'Testing.All done.',activity});
  const heading=host.querySelector('.agent-steps-heading');
  expect(heading.textContent).toContain('Ran 2 commands, read 1 file');
  expect(heading.textContent).toContain('1 failed');
  expect(host.querySelector('.agent-terminal')).toBeNull(); // no wall of commands
  await act(async()=>heading.click());
  const rows=[...host.querySelectorAll('.agent-steps-list > li')];
  expect(rows).toHaveLength(3);
  expect(rows[0].textContent).toContain('npm test');
  expect(rows[2].textContent).toContain('Read main.js');
});

test('while it works: running steps say what is happening now, and live thinking is open to read',async()=>{
  const live={...reply,text:'Checking.',streaming:true,responseStatus:'answering',activity:[
    {id:'r9',type:'model_reasoning',status:'in_progress',detail:'Which file holds the config?',at:at(1),textOffset:0},
  ]};
  await render(live);
  expect(host.querySelector('.agent-thought-text').textContent).toContain('Which file holds the config?');
  await render({...live,activity:[{...live.activity[0],status:'completed',completedAt:at(3)},
    {id:'c9',type:'terminal_command',name:'run_command',status:'in_progress',at:at(4),textOffset:9,metadata:{command:'git status'}}]});
  const label=host.querySelector('.agent-steps-heading .agent-steps-label');
  expect(label.textContent).toBe('Running · git status');
  expect(label.classList.contains('agent-shimmer')).toBe(true);
  expect(host.querySelector('.agent-thought-heading').getAttribute('aria-expanded')).toBe('false'); // folds smoothly once the thinking finished
  expect(host.querySelector('.agent-thought-text').getAttribute('data-open')).toBe('false');
  expect(host.querySelector('.agent-live-line')).toBeNull(); // the running step already says it
});

test('a reply never disappears when more work follows it',async()=>{
  const said='Which city are you in?';
  const step={id:'t9',type:'tool_call_completed',name:'district_mcp_read',status:'failed',label:'District',at:at(9),textOffset:said.length};
  const visible=()=>[...host.querySelectorAll('.agent-response-content')].map(node=>node.textContent);
  await render({...reply,text:said,streaming:true,responseStatus:'answering',activity:[step]});
  expect(visible()).toEqual([said]);
  await render({...reply,text:said+'Here are the films.',activity:[step]});
  expect(visible()).toEqual([said,'Here are the films.']);
});

test('a question the agent asks shows its choices as buttons and sends the pick back',async()=>{
  const decide=vi.fn(()=>Promise.resolve({}));
  const question={id:'q1',title:'Which permission model?',status:'pending',
    details:{kind:'question',question:'Which permission model should the chat use?',header:'Permissions',
      options:[{label:'Confirm outward',description:'Ask before sending'},{label:'Full freedom'}]}};
  window.VellumHarness={useApprovals:()=>[question],decide};
  await render({...reply,text:'One choice first.',streaming:true,responseStatus:'answering',activity:[]});
  const card=host.querySelector('.agent-question');
  expect(card.textContent).toContain('Which permission model should the chat use?');
  expect(window.VellumQuestions.shown('q1')).toBe(true); // the window-wide approval box leaves it alone
  const buttons=[...card.querySelectorAll('.agent-question-option')].map(node=>node.querySelector('.agent-question-label').textContent);
  expect(buttons).toEqual(['Confirm outward','Full freedom']);
  await act(async()=>card.querySelectorAll('.agent-question-option')[1].click());
  expect(decide).toHaveBeenCalledWith('q1',true,'Full freedom');
  delete window.VellumHarness;
});

test('the live line uses the task\'s own words, never a generic phase',async()=>{
  const base={...reply,text:'',streaming:true,responseStatus:'thinking',trace:{startedAt:Date.now()},activity:[]};
  await render(base);
  const line=()=>host.querySelector('.agent-live-line');
  // Nothing specific yet: only the dot, no "Starting" or "Preparing reply".
  expect(line()).not.toBeNull();
  expect(line().textContent).toBe('');
  // The task list's current item says what this task is doing.
  const plan={id:'p1',type:'task_plan',status:'in_progress',at:at(1),textOffset:0,metadata:{intro:'',steps:[
    {content:'Plan the 3D game',status:'completed'},{content:'Post the plan to Slack',status:'in_progress'},{content:'Add it to Notion',status:'pending'}]}};
  await render({...base,activity:[plan]});
  expect(line().textContent).toContain('Post the plan to Slack');
  // A connected app's step, while it runs, names the app and what it does.
  await render({...base,activity:[plan,{id:'s1',type:'tool_call_started',name:'slack_send_message',status:'in_progress',at:at(2),textOffset:0}]});
  expect(host.querySelector('.agent-steps-heading').textContent).toContain('Slack · send message');
  expect(line()).toBeNull();
});

test('a run of app steps says which apps it used',async()=>{
  const activity=['slack_send_message','slack_send_message','notion_create_page'].map((name,index)=>
    ({id:'a'+index,type:'tool_call_completed',name,status:'completed',at:at(index),textOffset:0}));
  await render({...reply,text:'Posted.',activity});
  expect(host.querySelector('.agent-steps-heading').textContent).toContain('Used Slack and Notion');
});

test('context bookkeeping shows only when it really compacted',async()=>{
  const row=(compacted)=>({id:'c1',type:'context_compacted',name:'conversation_context',label:compacted?'Compacted context':'Context already fits',status:'completed',at:at(0),textOffset:0,metadata:{compacted}});
  await render({...reply,text:'Done.',activity:[row(false)]});
  expect(host.textContent).not.toContain('Context already fits');
  await render({...reply,text:'Done.',activity:[row(true)]});
  expect(host.textContent).toContain('Compacted context');
});

test('a question that closes a stage shows what is done and what comes next',async()=>{
  const decide=vi.fn(async()=>({}));
  window.VellumHarness={decide,useApprovals:()=>[{id:'q2',status:'pending',details:{kind:'question',question:'Start phase 2?',header:'Phase 2',
    options:[{label:'Start phase 2'},{label:'Not now'}],done:['Wrote index.html and style.css'],next:['Add game.js with movement and scoring']}}]};
  await render({...reply,text:'Phase 1 is in.',streaming:true,activity:[]});
  const sections=[...host.querySelectorAll('.agent-question-section')].map(node=>node.textContent);
  expect(sections).toEqual(['DoneWrote index.html and style.css','NextAdd game.js with movement and scoring']);
});

test('a finished reply folds its work under "Worked for" and keeps the answer in view',async()=>{
  const said='Let me list your plugins.';
  await show({...reply,text:said+'Turned off Petdex.',activity:[
    {...reply.activity[0],textOffset:0},{...reply.activity[1],textOffset:said.length},{...reply.activity[2],textOffset:said.length}]});
  const fold=host.querySelector('.agent-worked-heading');
  expect(fold.textContent).toBe('Worked for 27s');
  expect(fold.getAttribute('aria-expanded')).toBe('false');
  expect([...host.querySelectorAll('.agent-response-content')].map(node=>node.textContent)).toEqual(['Turned off Petdex.']);
  await act(async()=>fold.click());
  expect(host.querySelector('.agent-worked-body').textContent).toContain(said);
  // While it still works, nothing is folded.
  await show({...reply,text:said,streaming:true,responseStatus:'answering',activity:[{...reply.activity[1],textOffset:said.length,status:'in_progress'}]});
  expect(host.querySelector('.agent-worked')).toBeNull();
});

test('before its first word, the app says it is starting, with its mark',async()=>{
  window.VellumUI.ModelLogo=({model})=>React.createElement('i',{className:'logo','data-model':model.id});
  await show({id:'m2',text:'',streaming:true,responseStatus:'answering',trace:{startedAt:Date.now()},
    activity:[{id:'engine-status',type:'engine_status',status:'in_progress',label:'Resuming Claude session',metadata:{model:'cli/claude/opus'}}]});
  const line=host.querySelector('.agent-live-line');
  expect(line.textContent).toContain('Resuming Claude session');
  expect(line.querySelector('.logo').dataset.model).toBe('cli/claude/opus');
  expect(host.querySelector('.agent-steps')).toBeNull(); // not a step
});

test('a command step can be copied',async()=>{
  await render({...reply,text:'Ran it.Done.',activity:[{id:'b1',type:'tool_call_completed',name:'Bash',status:'completed',at:at(3),textOffset:7,metadata:{input:{command:'npm test -- --run'}}}]});
  const steps=host.querySelector('.agent-steps-heading');
  if(steps && !host.querySelector('.agent-step'))await act(async()=>steps.click());
  expect(host.querySelector('.agent-step .agent-copy')).not.toBeNull();
  await act(async()=>host.querySelector('.agent-step-trigger').click());
  expect(host.querySelector('.agent-step-command pre').textContent).toBe('npm test -- --run');
});

test('a message sent mid-reply shows where it joined, and the work on each side folds',async()=>{
  const first='Looking at the repo.';
  const msg={...reply,text:first+'Checked it.It is by David.',trace:{startedAt:Date.parse(at(0)),completedAt:Date.parse(at(60))},
    steers:[{id:'s1',text:"it's by david ondrej",textOffset:first.length,at:at(40)}],
    activity:[{...reply.activity[1],id:'a',textOffset:first.length,at:at(10)},{...reply.activity[1],id:'b',name:'Read',textOffset:first.length+'Checked it.'.length,at:at(45)}]};
  await show(msg);
  expect(host.querySelector('.agent-steer-bubble').textContent).toBe("it's by david ondrej");
  expect([...host.querySelectorAll('.agent-worked-heading')].map(node=>node.textContent)).toEqual(['Worked for 40s','Continued for 20s']);
  expect([...host.querySelectorAll('.agent-response-content')].map(node=>node.textContent)).toEqual(['It is by David.']);
});

test('the final answer stays outside Continued when later work or empty text follows it',async()=>{
  const first='Looking at the repo.';
  const answer='It is by David.';
  const msg={...reply,text:first+'Checked it.'+answer,streaming:true,responseStatus:'done',
    trace:{startedAt:Date.parse(at(0)),completedAt:Date.parse(at(60)),status:'done'},
    steers:[{id:'s1',text:"it's by david ondrej",textOffset:first.length,at:at(40)}],
    activity:[
      {...reply.activity[1],id:'a',textOffset:first.length,at:at(10)},
      {...reply.activity[1],id:'b',name:'Read',textOffset:first.length+'Checked it.'.length,at:at(45)},
      {...reply.activity[1],id:'c',name:'Read',textOffset:first.length+'Checked it.'.length+answer.length,at:at(50)},
    ]};
  await show(msg);
  expect([...host.querySelectorAll('.agent-worked-heading')].map(node=>node.textContent)).toEqual(['Worked for 40s','Continued for 20s']);
  expect([...host.querySelectorAll('.agent-response-content')].map(node=>node.textContent)).toEqual([answer]);
  expect(host.querySelector('.agent-response-content').closest('.agent-worked')).toBeNull();
});

test('live task list sits below activity steps and narration text',async()=>{
  const said='Checking the project files.';
  const plan={id:'p1',type:'task_plan',status:'in_progress',at:at(0),textOffset:0,metadata:{intro:'Plan',steps:[
    {content:'Inspect files',status:'completed'},{content:'Fix animations',status:'in_progress'}]}};
  const step={id:'c1',type:'terminal_command',name:'run_command',status:'completed',at:at(1),textOffset:said.length,metadata:{command:'git status',exit_code:0}};
  await show({...reply,text:said,streaming:true,responseStatus:'answering',activity:[plan,step]});
  const nodes=[...host.querySelector('.agent-response').children].map(node=>node.className);
  const textAt=nodes.findIndex(name=>name.includes('agent-response-content'));
  const stepsAt=nodes.findIndex(name=>name.includes('agent-steps'));
  const planAt=nodes.findIndex(name=>name.includes('task-plan'));
  expect(planAt).toBeGreaterThan(textAt);
  expect(planAt).toBeGreaterThan(stepsAt);
});

test('interleaved multi-step thought and tool runs coalesce into one summary row',async()=>{
  const activity=[
    {id:'r1',type:'model_reasoning',status:'completed',detail:'Check files first.',at:at(1),completedAt:at(2),textOffset:0},
    {id:'c1',type:'terminal_command',name:'run_command',status:'completed',at:at(3),updatedAt:at(4),textOffset:0,metadata:{command:'dir',exit_code:0}},
    {id:'r2',type:'model_reasoning',status:'completed',detail:'Run tests next.',at:at(5),completedAt:at(6),textOffset:0},
    {id:'c2',type:'terminal_command',name:'run_command',status:'completed',at:at(7),updatedAt:at(8),textOffset:0,metadata:{command:'npm test',exit_code:0}},
    {id:'r3',type:'model_reasoning',status:'completed',detail:'Read the result file.',at:at(9),completedAt:at(10),textOffset:0},
    {id:'f1',type:'tool_call_completed',name:'Read',status:'completed',at:at(11),updatedAt:at(12),textOffset:0,metadata:{input:{file_path:'C:/app/main.js'}}},
  ];
  await render({...reply,text:'All done.',activity});
  const groups=[...host.querySelectorAll('.agent-steps-heading')];
  expect(groups).toHaveLength(1);
  expect(groups[0].textContent).toContain('Ran 2 commands, read 1 file');
  expect(host.querySelector('.agent-response > .agent-thought-process')).toBeNull();
  await act(async()=>groups[0].click());
  const rows=[...host.querySelectorAll('.agent-steps-list > li')];
  expect(rows).toHaveLength(6);
  expect(rows[0].textContent).toContain('Thought for 1s');
  await act(async()=>rows[0].querySelector('.agent-step-trigger').click());
  expect(rows[0].textContent).toContain('Check files first.');
});

test('actively streaming thought stays visible outside a coalesced step group while live',async()=>{
  const activity=[
    {id:'r1',type:'model_reasoning',status:'completed',detail:'Check files first.',at:at(1),completedAt:at(2),textOffset:0},
    {id:'c1',type:'terminal_command',name:'run_command',status:'completed',at:at(3),updatedAt:at(4),textOffset:0,metadata:{command:'dir',exit_code:0}},
    {id:'r2',type:'model_reasoning',status:'completed',detail:'Run tests next.',at:at(5),completedAt:at(6),textOffset:0},
    {id:'c2',type:'terminal_command',name:'run_command',status:'completed',at:at(7),updatedAt:at(8),textOffset:0,metadata:{command:'npm test',exit_code:0}},
    {id:'r3',type:'model_reasoning',status:'in_progress',detail:'Analyzing the test output now.',at:at(9),textOffset:0},
  ];
  await show({...reply,text:'',streaming:true,responseStatus:'answering',activity});
  expect(host.querySelectorAll('.agent-steps-heading')).toHaveLength(1);
  expect(host.querySelector('.agent-thought-text').textContent).toContain('Analyzing the test output now.');
});

test('smooth fold keeps content mounted while closing and unmounts after settle',async()=>{
  vi.useFakeTimers();
  try {
    await show({...reply,text:'Done.',activity:[
      {id:'c1',type:'terminal_command',name:'run_command',status:'completed',at:at(1),textOffset:0,metadata:{command:'echo ok',exit_code:0}},
      {id:'c2',type:'terminal_command',name:'run_command',status:'completed',at:at(2),textOffset:0,metadata:{command:'echo hi',exit_code:0}},
    ]});
    const fold=host.querySelector('.agent-worked-heading');
    await act(async()=>fold.click());
    await act(async()=>{vi.advanceTimersByTime(20);});
    expect(host.querySelector('.agent-worked-body').getAttribute('data-open')).toBe('true');
    await act(async()=>fold.click());
    expect(host.querySelector('.agent-worked-body').getAttribute('data-open')).toBe('false');
    expect(host.querySelector('.agent-worked-body').getAttribute('data-folding')).toBe('true');
    await act(async()=>{vi.advanceTimersByTime(250);});
    expect(host.querySelector('.agent-worked-body')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('spring-driven fold animates height with VellumMotion and clears inline styles on settle',async()=>{
  load('motion-spring.js');
  const frames=[];
  let now=0;
  const origRaf=window.requestAnimationFrame, origCancel=window.cancelAnimationFrame;
  const origScrollHeight=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'scrollHeight');
  const origOffsetHeight=Object.getOwnPropertyDescriptor(HTMLElement.prototype,'offsetHeight');
  Object.defineProperty(HTMLElement.prototype,'scrollHeight',{configurable:true,get(){return 160;}});
  Object.defineProperty(HTMLElement.prototype,'offsetHeight',{configurable:true,get(){return 160;}});
  window.requestAnimationFrame=cb=>{frames.push(cb);return frames.length;};
  window.cancelAnimationFrame=()=>{};
  try {
    await show({...reply,text:'Done.',activity:[
      {id:'c1',type:'terminal_command',name:'run_command',status:'completed',at:at(1),textOffset:0,metadata:{command:'echo ok',exit_code:0}},
      {id:'c2',type:'terminal_command',name:'run_command',status:'completed',at:at(2),textOffset:0,metadata:{command:'echo hi',exit_code:0}},
    ]});
    const fold=host.querySelector('.agent-worked-heading');
    await act(async()=>fold.click());
    const body=host.querySelector('.agent-worked-body');
    expect(body.getAttribute('data-folding')).toBe('true');
    expect(parseFloat(body.style.height)).toBe(0);
    // Advance frames until spring settles.
    for(let i=0;i<60 && frames.length;i++){
      now+=16;
      const cb=frames.shift();
      await act(async()=>cb(now));
    }
    expect(body.getAttribute('data-folding')).toBeNull();
    expect(body.style.height).toBe('');
    // Close smoothly and unmount on settle without flashing back to natural height.
    let settledHeight=null;
    const origSetTimeout=window.setTimeout;
    await act(async()=>fold.click());
    expect(host.querySelector('.agent-worked-body').getAttribute('data-folding')).toBe('true');
    for(let i=0;i<60 && frames.length;i++){
      now+=16;
      const cb=frames.shift();
      await act(async()=>cb(now));
      const still=host.querySelector('.agent-worked-body');
      if(still)settledHeight=still.style.height;
    }
    expect(host.querySelector('.agent-worked-body')).toBeNull();
    expect(settledHeight).not.toBe('');
  } finally {
    window.requestAnimationFrame=origRaf;
    window.cancelAnimationFrame=origCancel;
    if(origScrollHeight)Object.defineProperty(HTMLElement.prototype,'scrollHeight',origScrollHeight);
    else delete HTMLElement.prototype.scrollHeight;
    if(origOffsetHeight)Object.defineProperty(HTMLElement.prototype,'offsetHeight',origOffsetHeight);
    else delete HTMLElement.prototype.offsetHeight;
    delete window.VellumMotion;
  }
});

test('streaming text glides smoothly even after the stream ends instead of dumping all at once',async()=>{
  load('streaming-text.js');
  const frames=[];
  let now=0;
  const origRaf=window.requestAnimationFrame, origCancel=window.cancelAnimationFrame;
  window.requestAnimationFrame=cb=>{frames.push(cb);return frames.length;};
  window.cancelAnimationFrame=()=>{};
  const sentence='One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen.';
  let latestReveal=null;
  function Harness({text,streaming}){
    latestReveal=window.VellumUI.useStreamingText(text,streaming,12);
    return React.createElement('div',null,latestReveal.text);
  }
  try {
    // Starts live with empty text, then receives a fast burst and stream ends immediately.
    await act(async()=>root.render(React.createElement(Harness,{text:'',streaming:true})));
    await act(async()=>root.render(React.createElement(Harness,{text:sentence,streaming:false})));
    // Should NOT dump the whole sentence at once when streaming flips to false.
    expect(latestReveal.pending).toBe(true);
    expect(latestReveal.text.length).toBeLessThan(sentence.length);
    // Advance one frame: reveals gradually, not the full burst.
    now+=16;
    const first=frames.shift();
    await act(async()=>first(now));
    expect(latestReveal.text.length).toBeGreaterThan(0);
    expect(latestReveal.text.length).toBeLessThan(sentence.length);
    // Advance remaining frames until fully revealed.
    for(let i=0;i<120 && frames.length;i++){
      now+=16;
      const cb=frames.shift();
      await act(async()=>cb(now));
    }
    expect(latestReveal.text).toBe(sentence);
    expect(latestReveal.pending).toBe(false);
  } finally {
    window.requestAnimationFrame=origRaf;
    window.cancelAnimationFrame=origCancel;
  }
});

test('PermissionPrompt offers 4 numbered Antigravity-style options with session/always scopes and decline feedback',async()=>{
  const decide=vi.fn(()=>Promise.resolve({}));
  window.VellumHarness={decide};
  const item={id:'perm-1',title:'Allow run command?',status:'pending',details:{
    kind:'terminal',command:'git diff --stat',prefix:'git diff',cwd:'C:/repo',shell:'powershell',description:'Check working tree diff.'}};
  try {
    await act(async()=>root.render(React.createElement(window.VellumUI.PermissionPrompt,{item})));
    const opts=[...host.querySelectorAll('.agent-perm-opt')];
    expect(opts).toHaveLength(4);
    expect(opts[0].textContent).toContain('Yes, allow this time');
    expect(opts[1].textContent).toContain("Yes, and always allow 'git diff' in this conversation");
    expect(opts[2].textContent).toContain("Yes, and always allow 'git diff'");
    expect(opts[3].textContent).toContain('No (tell the agent what to do instead)');
    // Option 2 -> session allowlist scope
    await act(async()=>opts[1].click());
    await act(async()=>host.querySelector('.agent-perm-submit').click());
    expect(decide).toHaveBeenCalledWith('perm-1',true,null,{scope:'session',prefix:'git diff'});
    // Option 4 -> decline with user instructions
    decide.mockClear();
    await act(async()=>root.render(React.createElement(window.VellumUI.PermissionPrompt,{key:'p2',item:{...item,id:'perm-2'}})));
    const opts2=[...host.querySelectorAll('.agent-perm-opt')];
    await act(async()=>opts2[3].click());
    const input=host.querySelector('.agent-perm-input');
    expect(input).not.toBeNull();
    await act(async()=>{
      const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      setter.call(input,'Use git status instead');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await act(async()=>host.querySelector('.agent-perm-submit').click());
    expect(decide).toHaveBeenCalledWith('perm-2',false,'Use git status instead');
  } finally {
    delete window.VellumHarness;
  }
});
