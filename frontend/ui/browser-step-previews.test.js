import React,{act} from 'react';
import ReactDOM from 'react-dom';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';

const components=resolve(dirname(fileURLToPath(import.meta.url)),'../../design/Velllum/uploads/components');
const load=name=>Function('window',readFileSync(resolve(components,name),'utf8'))(window);
const image=letter=>'/api/browser/step-previews/'+letter.repeat(32)+'.jpg';
let clock=Date.parse('2026-11-22T09:00:00Z');
const step=(id,url,title,picture)=>{clock+=5000;return [
  {id,type:'tool_call_started',name:'browser_navigate',status:'in_progress',label:'Opening '+title,at:new Date(clock).toISOString(),metadata:{input:{url}}},
  {id,type:'tool_call_completed',name:'browser_navigate',status:'completed',label:'Opened '+title,at:new Date(clock+2000).toISOString(),metadata:{output:'ok',preview:{id,url,title,image:picture}}},
];};
const message={id:'m1',text:'Here is the video.',streaming:false,responseStatus:'done',trace:{startedAt:Date.now()-5000,completedAt:Date.now()},
  activity:[...step('s1','https://www.youtube.com/','YouTube',image('a')),...step('s2','https://www.youtube.com/watch?v=x','A video - YouTube',image('b')),
    // A preview whose image is not a saved step preview is ignored.
    ...step('s3','https://example.com/','Forged','//evil.test/x.jpg')]};

let host,root;
beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  window.React=React;window.ReactDOM=ReactDOM;
  window.VellumApi={client:{backendBase:()=>'http://127.0.0.1:8000'}};
  window.VellumUI={useResponsePreferences:()=>({work_steps:true,memory_steps:true,thinking:true,citations:'auto',style:'plain'}),
    useStreamingText:text=>({text,animated:false,pending:false,finish(){}}),AnswerMarkdown:({text})=>React.createElement('p',null,text),ThinkingOrb:()=>null};
  load('response-progress.js');load('agent-response.js');
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();document.body.innerHTML='';});

const button=label=>document.querySelector(`[aria-label="${label}"]`);

test('browser steps read as what they did, and the page shows only in the floating preview',async()=>{
  for(const msg of [message,{...message,streaming:true,responseStatus:'answering',text:''}]) {
    await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg,actions:null})));
    host.querySelector('.agent-worked-heading')?.click();
    await act(async()=>{});
    await act(async()=>[...host.querySelectorAll('.agent-steps-heading')].forEach(node=>node.getAttribute('aria-expanded')==='false' && node.click()));
    expect(host.querySelector('.agent-shot, .agent-step-thumb')).toBeNull();
    expect([...host.querySelectorAll('.agent-step-label')].map(node=>node.textContent)).toEqual(
      expect.arrayContaining(['Opened youtube.com','Opened youtube.com/watch']));
    expect(document.body.innerHTML).not.toContain('evil.test');
  }
});

test('repeated searches and started threads say what each one was',()=>{
  const label=(name,input)=>window.VellumUI.workLabel({name,status:'completed',metadata:{input}});
  expect(label('web_search',{query:'Daytona sandboxes'})).toBe('Searched “Daytona sandboxes”');
  expect(label('mcp__vellum__web_search',JSON.stringify({query:'OpenHands'}))).toBe('Searched “OpenHands”');
  expect(label('vellum_chats',{action:'start_thread',name:'Messaging app research'})).toBe('Started thread · Messaging app research');
  expect(label('browser_click',{ref:'@e2',element:'Learn more'})).toBe('Clicked “Learn more”');
  expect(label('some_tool',{title:'Weekly notes'})).toBe('Used Some Tool · Weekly notes');
});

test('opening a finished thread does not keep the leftover browser preview',()=>{
  load('browser-float.js');
  const visible=window.VellumUI.browserFloatVisible;
  expect(visible({float:true,here:true,running:true,panelVisible:false,live:false,personHidPanel:false})).toBe(false);
  expect(visible({float:true,here:true,running:true,panelVisible:false,live:true,personHidPanel:false})).toBe(true);
  expect(visible({float:true,here:true,running:true,panelVisible:false,live:false,personHidPanel:true})).toBe(true);
  const html=readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),'../../design/Velllum/uploads/Vellum Default Re-designed.html'),'utf8');
  expect(html).toContain('browserFloatVisible');
  expect(html).toContain('if (before !== activeChatId) setBrowserFloat(false);');
});

test('the floating preview sits beside the input box, or above it when the column is narrow',()=>{
  load('browser-float.js');
  const frame=window.VellumUI.browserFloatFrame;
  const rect=(left,top,right,bottom)=>({left,top,right,bottom,width:right-left,height:bottom-top});
  // A wide column: room right of the input box, so the float takes the corner at full size.
  const wide=frame(rect(0,0,1600,900),rect(460,760,1140,860),16/10);
  expect(wide).toEqual({left:1268,top:688,width:320,height:200});
  expect(wide.left).toBeGreaterThan(1140);
  // A narrow column: the input box spans it, so the float goes just above, never over it.
  const narrow=frame(rect(0,0,800,900),rect(60,760,740,860),16/10);
  expect(narrow.top+narrow.height).toBeLessThanOrEqual(760-12);
  expect(narrow.left+narrow.width).toBe(788);
  expect(narrow.width).toBeGreaterThanOrEqual(240);
});

test('a finished reply offers its next step as a slim line whose buttons send your answer',async()=>{
  const done={...message,activity:[...message.activity,
    {id:'next-step',type:'next_step',name:'next_step',status:'completed',label:'Commit and release?',metadata:{ask:'Commit and release?',actions:['Commit and release','Not yet']}}]};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:done,actions:null,latest:true})));
  const line=host.querySelector('.agent-next');
  expect(line.textContent).toContain('Commit and release?');
  expect(host.querySelector('.agent-steps-heading')?.textContent || '').not.toContain('next_step');
  const sent=vi.fn();window.addEventListener('vellum:send-text',event=>sent(event.detail.text));
  await act(async()=>line.querySelector('.agent-next-action.is-primary').click());
  expect(sent).toHaveBeenCalledWith('Commit and release');
  expect(line.querySelector('.agent-next-action').disabled).toBe(true);
});

test('an older reply no longer offers its next step',async()=>{
  const old={...message,activity:[...message.activity,{id:'next-step',type:'next_step',name:'next_step',status:'completed',metadata:{ask:'Ship it?',actions:['Ship it']}}]};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:old,actions:null,latest:false})));
  expect(host.querySelector('.agent-next')).toBeNull();
});

test('a reply that changed files ends with View changes, which opens its turn in the Diff panel',async()=>{
  const done={...message,activity:[...message.activity,{id:'turn-changes',type:'turn_changes',name:'turn_changes',status:'completed',
    metadata:{number:3,count:2,additions:12,deletions:4,files:[{path:'src/game.py',status:'added',additions:10,deletions:0},{path:'README.md',status:'modified',additions:2,deletions:4}]}}]};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:done,actions:null})));
  const row=host.querySelector('.agent-changes');
  expect(row.textContent).toContain('2 files');expect(row.textContent).toContain('+12');expect(row.textContent).toContain('−4');
  await act(async()=>row.querySelector('.agent-changes-sum').click());
  expect(row.querySelector('.agent-changes-files').textContent).toContain('game.py');
  const opened=vi.fn();window.addEventListener('vellum:open-changes',event=>opened(event.detail.turn));
  await act(async()=>row.querySelector('.agent-changes-open').click());
  expect(opened).toHaveBeenCalledWith(3);
});
