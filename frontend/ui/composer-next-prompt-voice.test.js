import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import React,{act} from 'react';
import ReactDOM from 'react-dom';
import {createRoot} from 'react-dom/client';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {finishedTurn,createNextPromptStore,acceptsNextPrompt} from '../../design/Velllum/uploads/components/next-prompt.js';
import {composerComponent} from '../../design/Velllum/uploads/components/composer-editor.js';
import GlyphMoundVoiceInput,{advanceLive,liveTimeline,phaseAt} from '../../design/Velllum/uploads/components/glyph-mound-voice-input.tsx';

const ui='../design/Velllum/uploads/';
const chat=(reply={},extra=[])=>({id:'c1',model:'openai/gpt',messages:[...extra,{id:'u',role:'user',text:'Fix the login bug'},{id:'a',role:'assistant',text:'Fixed. Want me to run the tests?',responseStatus:'done',...reply}]});
let host,root;
beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  globalThis.ResizeObserver=class{observe(){}disconnect(){}};
  const box={left:0,top:400,right:600,bottom:440,width:600,height:40};
  vi.spyOn(Element.prototype,'getBoundingClientRect').mockReturnValue(box);
  Range.prototype.getBoundingClientRect=()=>box;Range.prototype.getClientRects=()=>[box];
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});
const render=element=>act(async()=>root.render(element));
const press=key=>act(async()=>{host.querySelector('.ProseMirror').dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));});

test('only a finished, successful turn earns a suggestion',()=>{
  expect(finishedTurn(chat()).request).toMatchObject({message:'Fix the login bug',reply:'Fixed. Want me to run the tests?',writer:'model',model:'openai/gpt'});
  expect(finishedTurn(chat({streaming:true}))).toBeNull();
  expect(finishedTurn(chat({responseStatus:'cancelled'}))).toBeNull();
  expect(finishedTurn(chat({error:'boom'}))).toBeNull();
  expect(finishedTurn(chat(),{writer:'words'})).toBeNull();
});

test('earlier local-model replies stay out of a cloud suggestion',()=>{
  const earlier=[{role:'user',text:'private diary'},{role:'assistant',text:'private answer',model:'ollama/gemma'}];
  expect(finishedTurn(chat({},earlier)).request.earlier).toBe('');
  expect(finishedTurn(chat({model:'ollama/gemma'},earlier)).request.earlier).toContain('private answer');
});

test('the store asks once per turn seen running and forgets a dismissed one',async()=>{
  const ask=vi.fn(async()=>({status:'ready',suggestion:'Yes, run the tests'}));
  const store=createNextPromptStore(ask),done=chat(),turn=finishedTurn(done);
  expect(store.fresh(done,turn)).toBe(false);
  store.watch(chat({streaming:true}));
  expect(store.fresh(done,turn)).toBe(true);
  expect(await store.request(turn)).toBe('Yes, run the tests');
  await store.request(turn);
  expect(ask).toHaveBeenCalledTimes(1);
  store.dismiss(turn.key);
  expect(store.peek(turn.key)).toBe('');
  expect(await createNextPromptStore(async()=>{throw new Error('down');}).request(turn)).toBe('');
});

test('Tab accepts everywhere and Space only on touch devices',()=>{
  expect(acceptsNextPrompt({key:'Tab'},false)).toBe(true);
  expect(acceptsNextPrompt({key:'Tab',shiftKey:true},false)).toBe(false);
  expect(acceptsNextPrompt({key:' '},false)).toBe(false);
  expect(acceptsNextPrompt({key:' '},true)).toBe(true);
});

test('the adapter finds the route through capabilities',async()=>{
  const load=endpoints=>{
    const request=vi.fn(async path=>path==='/api/capabilities'?{features:{conversation_library:{enabled:true,endpoints}}}:{status:'ready',suggestion:'Go on'});
    window.VellumApi={client:{request,jsonOptions:(method,body)=>({method,body})}};
    Function('window',readFileSync(resolve(ui+'api/conversations.js'),'utf8'))(window);
    return request;
  };
  const request=load({next_prompt:'/api/conversations/next-prompt'});
  expect((await window.VellumApi.conversations.suggestNextPrompt({message:'a',reply:'b'})).suggestion).toBe('Go on');
  expect(request).toHaveBeenLastCalledWith('/api/conversations/next-prompt',{method:'POST',body:{message:'a',reply:'b'}});
  load({});
  expect((await window.VellumApi.conversations.suggestNextPrompt({message:'a',reply:'b'})).status).toBe('unavailable');
});

test('the Suggest next prompt switch lives under Settings > Threads > Text generation and saves through device settings',async()=>{
  const build=name=>execFileSync(process.execPath,['-e',`const esbuild=require('node:module').createRequire(require.resolve('vite'))('esbuild');process.stdout.write(esbuild.transformSync(require('node:fs').readFileSync(process.argv[1],'utf8'),{loader:'jsx'}).code);`,resolve(ui+'components/'+name)],{encoding:'utf8',maxBuffer:8e6});
  window.VellumUI={VSelect:()=>null};
  Function('React','window',build('t3-settings.jsx'))(React,window);
  const prefs={scope:'',baseDirectory:'',titleInstructions:'',hostFolders:true,effort:'',fallbackModel:'',checkout:'current',snoozeOptions:[],resumeAfterLimits:false,snoozeAtLimits:false,settleOnMerge:false,settleAfterDays:0,keepPulls:false,titleWriter:'model',streaming:'live'};
  window.VellumUI.useThreadPrefs=()=>prefs;
  window.VellumUI.setThreadPrefs=vi.fn();
  window.VellumUI.threadDefaults={};
  window.VellumUI.AppIcon=()=>null;
  window.VellumUI.githubParts={Icon:()=>null,Popover:()=>null,PopoverPanel:()=>null,Option:()=>null,Size:()=>null,AddProject:()=>null,useActions:()=>({}),useOverlay:()=>({}),useProjects:()=>({data:{projects:[]}}),stateOf:()=>null,problem:()=>null,plural:word=>word,ago:()=>'',refreshPulls:()=>{}};
  window.VellumApi={terminal:{approval:()=>new Promise(()=>{})}};
  Function('React','window',build('github-details.jsx'))(React,window);
  const save=vi.fn();
  await render(React.createElement(window.VellumUI.ThreadSettings,{suggestNextPrompt:false,onDeviceSettings:save}));
  const toggle=host.querySelector('[aria-label="Suggest next prompt"]');
  expect(toggle).not.toBeNull();
  expect(toggle.getAttribute('role')).toBe('switch');
  expect(host.textContent).toContain('Text generation');
  expect(host.textContent).toContain('Show a predicted next message in the empty composer after a turn, for providers that support it. Tab uses it on web and desktop, Space on mobile. Each is an extra cached request on your plan. Open threads may need a restart to pick up a change.');
  await act(async()=>toggle.click());
  expect(save).toHaveBeenCalledWith({suggest_next_prompt:true});
  await render(React.createElement(window.VellumUI.T3Pages.Labs));
  expect(host.querySelector('[aria-label="Suggest next prompt"]')).toBeNull();
});

test('Tab puts the suggestion in the draft without sending, and Escape dismisses it',async()=>{
  const Editor=composerComponent(React,ReactDOM),onChange=vi.fn(),onSubmit=vi.fn(),onDismissPrediction=vi.fn();
  await render(React.createElement(Editor,{value:'',onChange,onSubmit,commands:[],providers:[],prediction:'Yes, run the tests',onDismissPrediction}));
  await press('Escape');
  expect(onDismissPrediction).toHaveBeenCalled();
  await press('Tab');
  expect(onChange).toHaveBeenCalledWith('Yes, run the tests');
  expect(onSubmit).not.toHaveBeenCalled();
});

test('every slash menu row has an icon, with vendor logos for plugins',async()=>{
  const Editor=composerComponent(React,ReactDOM),editorRef=React.createRef();
  const commands=[{kind:'command',k:'web',label:'Web search',description:'Search'},{kind:'skill',k:'skill:x',label:'Review',raw:{id:'x',name:'Review'}},{kind:'plugin',k:'plugin:linear',label:'Linear',owner:'Linear',raw:{id:'linear',name:'Linear'}}];
  await render(React.createElement(Editor,{editorRef,value:'/',onChange(){},commands,providers:[],referenceIcon:ref=>ref.kind==='plugin'?'assets/plugins/linear.png':''}));
  await act(async()=>editorRef.current.setSelection(1));
  for(let i=0;i<4;i++)await act(async()=>{await new Promise(done=>setTimeout(done,30));});
  const rows=[...document.querySelectorAll('.composer-suggestion')];
  expect(rows.map(row=>row.querySelector('strong').textContent)).toEqual(['Web search','Review','Linear']);
  for(const row of rows)expect(row.querySelector('.composer-suggestion-icon').children.length).toBe(1);
  const logo=rows[2].querySelector('img');
  expect(logo.getAttribute('src')).toBe('assets/plugins/linear.png');
  expect(rows[2].querySelector('.composer-suggestion-kind')).toBeNull();
  await act(async()=>logo.dispatchEvent(new Event('error')));
  expect(document.querySelectorAll('.composer-suggestion')[2].querySelector('.composer-suggestion-icon svg')).not.toBeNull();
});

test('live words leave the mound while listening, and only new ones fly again',()=>{
  let tl=advanceLive(liveTimeline(),2,'listening',3);
  expect(phaseAt(tl,120)).toBe('listening');
  expect(tl.spawns).toHaveLength(3);
  const first=[...tl.spawns];
  tl=advanceLive(tl,4,'listening',5);
  expect(tl.spawns.slice(0,3)).toEqual(first);
  expect(tl.spawns[3]).toBeGreaterThanOrEqual(4);
  tl=advanceLive(tl,4.1,'thinking',6);
  expect(phaseAt(tl,60)).toBe('thinking');
  // Stopping reveals every word at once.
  expect(Math.max(...tl.spawns)).toBeLessThan(3.5);
  expect(advanceLive(tl,4.2,'done',200).done).toBeLessThan(4.5);
});

test('live voice draws only over the editor and hides just the words in flight',async()=>{
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
  vi.stubGlobal('Highlight',class extends Set{constructor(...ranges){super(ranges);}});
  vi.stubGlobal('CSS',{highlights:new Map()});
  const editor=document.createElement('div');
  editor.innerHTML='<p><span contenteditable="false">Chip</span> Earlier draft. hello there</p>';
  const show=(state,transcript)=>render(React.createElement(GlyphMoundVoiceInput,{autoPlay:false,live:{state,transcript,editor:()=>editor}}));
  await show('listening','hello there');
  expect(host.querySelector('canvas')).not.toBeNull();
  expect(host.querySelector('button,p')).toBeNull();
  expect(host.textContent).toBe('');
  expect([...CSS.highlights.get('gmv-pending')].map(String)).toEqual(['hello','there']);
  await show('done','');
  expect(CSS.highlights.get('gmv-pending').size).toBe(0);
  await render(null);
  expect(CSS.highlights.size).toBe(0);
  vi.unstubAllGlobals();
});
