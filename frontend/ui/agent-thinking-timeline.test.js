import React,{act} from 'react';
import ReactDOM from 'react-dom';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,expect,test} from 'vitest';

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

test('thinking is the work itself: one dropdown, thoughts inline between steps, no nested Thinking dropdown',async()=>{
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:reply,actions:null})));
  const heading=host.querySelector('.agent-work-heading');
  expect(heading.textContent).toContain('Thought for 27s');
  expect(heading.textContent).not.toContain('Worked');
  await act(async()=>heading.click());
  const steps=[...host.querySelectorAll('.agent-work-steps > li')].map(li=>li.textContent);
  expect(steps).toEqual(['The user wants Petdex gone. List the plugins.','Used Plugin Manager','ui-petdex is the entry to turn off.']);
  // No second Thinking/Thought control inside the work dropdown.
  expect(host.querySelector('.agent-work .agent-thought-heading')).toBeNull();
  expect(host.querySelectorAll('[aria-expanded]')).toHaveLength(1);
});

test('a reply without shown thinking still reads "Worked for"',async()=>{
  const plain={...reply,activity:reply.activity.filter(item=>item.type!=='model_reasoning')};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:plain,actions:null})));
  expect(host.querySelector('.agent-work-heading').textContent).toContain('Worked for 27s');
});

test('a reply never disappears when more work follows it',async()=>{
  const said='Which city are you in?';
  const step={id:'t9',type:'tool_call_completed',name:'district_mcp_read',status:'failed',label:'District',at:at(9),textOffset:said.length};
  const render=msg=>act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg,actions:null})));
  const visible=()=>[...host.querySelectorAll('.agent-response-content')].map(node=>node.textContent);
  await render({...reply,text:said,streaming:true,responseStatus:'answering',activity:[...reply.activity,step]});
  expect(visible()).toEqual([said]);
  await render({...reply,text:said,activity:[...reply.activity,step]});
  expect(visible()).toEqual([said]);
  // A passing remark joins the steps once newer text replaces it.
  await render({...reply,text:said+'Here are the films.',activity:[...reply.activity,step]});
  expect(visible()).toEqual(['Here are the films.']);
  // A full answer stays, whatever follows.
  const long='Films this week. '.repeat(20);
  await render({...reply,text:long+'One more.',activity:[...reply.activity,{...step,textOffset:long.length}]});
  expect(visible()).toEqual([long,'One more.'].map(text=>expect.stringContaining(text.trim())));
});
