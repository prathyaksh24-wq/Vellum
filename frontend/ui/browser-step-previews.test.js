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

test('a finished reply shows the last page full width, and it opens in the browser',async()=>{
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message,actions:null})));
  const card=[...host.querySelectorAll('.agent-shot')].at(-1);
  expect(card.querySelector('figcaption').textContent).toContain('A video - YouTube · youtube.com');
  expect(card.querySelector('img').getAttribute('src')).toBe('http://127.0.0.1:8000'+image('b'));
  const opened=vi.fn();window.addEventListener('vellum:open-browser-page',event=>opened(event.detail.url));
  await act(async()=>[...card.querySelectorAll('button')].find(node=>node.textContent==='Open').click());
  expect(opened).toHaveBeenCalledWith('https://www.youtube.com/watch?v=x');
});

test('browser steps carry thumbnails that peek on hover and open a full view with paging',async()=>{
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:message,actions:null})));
  await act(async()=>host.querySelector('.agent-worked-heading').click()); // the finished reply's work, folded
  await act(async()=>host.querySelector('.agent-steps-heading').click());
  const thumbs=[...host.querySelectorAll('.agent-step-thumb')];
  expect(thumbs).toHaveLength(2);
  expect(document.body.innerHTML).not.toContain('evil.test');
  await act(async()=>thumbs[0].dispatchEvent(new MouseEvent('mouseover',{bubbles:true})));
  expect(document.querySelector('.agent-step-peek').textContent).toContain('1 of 2');
  await act(async()=>thumbs[0].click());
  const viewer=()=>document.querySelector('.agent-preview-viewer');
  expect(viewer().textContent).toContain('1 of 2');
  expect(viewer().querySelector('img').getAttribute('src')).toBe('http://127.0.0.1:8000'+image('a'));
  await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})));
  expect(viewer().textContent).toContain('2 of 2');
  expect(button('Next preview').disabled).toBe(true);
  await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
  expect(viewer()).toBeNull();
});

test('while it works, each run of browser steps shows the page it left full width',async()=>{
  const live={...message,streaming:true,responseStatus:'answering',text:''};
  await act(async()=>root.render(React.createElement(window.VellumUI.StreamingResponse,{msg:live,actions:null})));
  const shots=[...host.querySelectorAll('.agent-shot img')];
  expect(shots).toHaveLength(1); // one run of steps: the last page it saw
  expect(shots[0].getAttribute('src')).toBe('http://127.0.0.1:8000'+image('b'));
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
