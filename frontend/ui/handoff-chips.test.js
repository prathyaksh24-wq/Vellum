import React,{act} from 'react';
import ReactDOM from 'react-dom';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';

const components=resolve(dirname(fileURLToPath(import.meta.url)),'../../design/Velllum/uploads/components');
const load=name=>Function('window',readFileSync(resolve(components,name),'utf8'))(window);
const at='2026-12-10T09:00:00Z';
const handoff={id:'handoff-h1',type:'handoff',name:'hand_off',status:'completed',at,label:'Handed to Nemotron 3 Ultra · no skill for Swiggy orders',
  metadata:{handoff_id:'h1',model:'Nemotron 3 Ultra',reason:'no skill for Swiggy orders',
    shared:['This chat','Memory: Wants food orders confirmed'],kept:['What Vellum knows about you (summary)','14 private memories']}};
const used={id:'skill-use-u1',type:'skill_used',name:'skill_view',status:'completed',at,label:'Used skill · Order food on Swiggy',
  metadata:{use_id:'u1',skill:'order-food-on-swiggy',title:'Order food on Swiggy',learned_at:'2026-12-10T08:00:00+00:00'}};
const message=activity=>({id:'m1',text:'Your order is ready to place.',streaming:false,responseStatus:'done',trace:{startedAt:Date.now()-5000,completedAt:Date.now()},activity});

let host,root,request,dispatch;
beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  window.React=React;window.ReactDOM=ReactDOM;
  request=vi.fn(async()=>({learn_state:'saved',skill:'order-food-on-swiggy',skill_title:'Order food on Swiggy'}));
  dispatch=vi.fn(async()=>({status:'applied'}));
  window.VellumApi={client:{backendBase:()=>'http://127.0.0.1:8000',request},appActions:{dispatch}};
  window.VellumUI={useResponsePreferences:()=>({work_steps:true,memory_steps:true,thinking:true,citations:'auto',style:'plain'}),
    useStreamingText:text=>({text,animated:false,pending:false,finish(){}}),AnswerMarkdown:({text})=>React.createElement('p',null,text),ThinkingOrb:()=>null};
  load('response-progress.js');load('agent-response.js');
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();document.body.innerHTML='';});

const chip=text=>[...host.querySelectorAll('.agent-handoff-chip')].find(node=>node.textContent.includes(text));

test('a handed-off answer says who solved it, what was shared, and the skill it saved',async()=>{
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message([handoff]),actions:null})));
  expect(chip('Solved by').textContent).toBe('Solved by Nemotron 3 Ultra');
  expect(request).toHaveBeenCalledWith('/api/handoffs/h1');
  expect(chip('Saved skill').textContent).toBe('Saved skill Order food on Swiggy');
  const shared=chip('Shared');
  expect(shared.textContent).toBe('Shared 2 things, nothing private');
  await act(async()=>shared.click());
  const list=host.querySelector('.agent-handoff-shared');
  expect(list.textContent).toContain('Sent to Nemotron 3 Ultra');
  expect(list.textContent).toContain('Memory: Wants food orders confirmed');
  expect(list.querySelector('.agent-handoff-kept').textContent).toContain('14 private memories');
});

test('private memories sent along are named, and a skill still being written says so',async()=>{
  request.mockResolvedValue({learn_state:'pending',skill:'',skill_title:''});
  const open={...handoff,metadata:{...handoff.metadata,shared:['This chat','Memory: Lives in Pune (private)'],kept:[]}};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message([open]),actions:null})));
  expect(chip('Shared').textContent).toBe('Shared 2 things, including private memories');
  expect(chip('Saving').textContent).toBe('Saving what it learned…');
});

test('a reused learned skill can be marked as worked through its App Action',async()=>{
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message([used]),actions:null})));
  expect(chip('Used skill').textContent).toMatch(/^Used skill Order food on Swiggy · learned /);
  const worked=[...host.querySelectorAll('.agent-handoff-rate button')].find(node=>node.textContent==='Worked');
  await act(async()=>worked.click());
  expect(dispatch).toHaveBeenCalledWith({action_id:'skills.learned.feedback',arguments:{use_id:'u1',worked:true}},{source:'ui'});
  expect(host.textContent).toContain('Thanks: it counts toward handling this alone.');
});

test('when the first hand-off model stopped, the chip names who solved it after', async()=>{
  const switched={...handoff,metadata:{...handoff.metadata,model:'GPT-6 Luna (Codex)',tried:[{model:'Claude Haiku 5.5 (Claude Code)',why:'signed out'}]}};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message([handoff,switched]),actions:null})));
  expect(chip('Solved by').textContent).toBe('Solved by GPT-6 Luna (Codex) after Claude Haiku 5.5 (Claude Code) stopped');
});

test('when every hand-off model failed, nothing claims to have solved it', async()=>{
  request.mockResolvedValue({learn_state:'gave_up',skill:'',skill_title:''});
  const failed={...handoff,status:'failed',metadata:{...handoff.metadata,model:'',failed:true,
    tried:[{model:'Claude Haiku 5.5 (Claude Code)',why:'signed out'},{model:'Nemotron 3 Ultra',why:'rate limited'}]}};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message([failed]),actions:null})));
  expect(chip('Solved by')).toBeUndefined();
  expect(chip('Couldn’t hand off').textContent).toBe('Couldn’t hand off: tried Claude Haiku 5.5 (Claude Code), Nemotron 3 Ultra');
  expect(chip('Saving')).toBeUndefined();
});

test('a task an installed skill already covers says so instead of saving a copy', async()=>{
  request.mockResolvedValue({learn_state:'covered',skill:'notion-calendar',skill_title:'notion-calendar'});
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message([handoff]),actions:null})));
  expect(chip('Already had skill').textContent).toBe('Already had skill notion-calendar');
});
