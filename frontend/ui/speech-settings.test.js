// @vitest-environment jsdom
import {loadPublicIcons} from './public-icons-fixture.js';
import {beforeEach,afterEach,test,expect,vi} from 'vitest';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
const compile=path=>execFileSync(process.execPath,['-e',`
  const {createRequire}=require('node:module');
  const esbuild=createRequire(require.resolve('vite'))('esbuild');
  process.stdout.write(esbuild.transformSync(require('node:fs').readFileSync(process.argv[1],'utf8'),{loader:'jsx'}).code);
`,resolve(path)],{encoding:'utf8'});
const compiled=compile('../design/Velllum/uploads/components/speech-settings.jsx');
const legacyCompiled=compile('../design/Velllum/uploads/components/dictation-settings.jsx');
const selectCompiled=compile('../design/Velllum/uploads/components/v-select.jsx');
const speechSource=readFileSync(resolve('../design/Velllum/uploads/api/speech.js'),'utf8');
let host,root,view,status,models,speech,onAction,onConfirm,onCancel,onTest;

const model=(id,name,extra={})=>({id,name,description:'',size:600e6,license:'mit',languages:['en','kn'],
  benchmark:{accuracy:{en:{grade:'A',error_percent:4}},seconds_per_30s:{cpu:3,accelerated:1}},recommended:false,
  supports_streaming:true,supports_language_detection:true,supports_translation:false,active:false,state:'downloadable',downloaded:0,linked_from:'',legacy:false,...extra});
const needsConfirmation=(id,args)=>({status:'confirmation_required',request_id:'speech_1',action_id:id,confirmation:{token:'bound'},request:{action_id:id,arguments:args}});

beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  view={settings:{language:'auto',save_history:true,dictionary:['Vellum'],dictionary_aliases:{Vellum:['velum']},shared_dictionary:[],
    hold_shortcut:'',toggle_shortcut:'Ctrl+Shift+D',provider:'local',model_id:'small',cleanup_enabled:false,microphones:[]},
    available_languages:['en','kn'],default_cleanup_instructions:'Fix punctuation.'};
  status={provider:'local',state:'ready',detail:'',model_id:'small',model:'Small Speech',size:600e6,legacy:false,supports_streaming:true,
    supports_translation:false,supports_language_detection:true,languages:['en','kn'],language:'auto',effective_language:'auto',streaming:true,
    acceleration:'auto',benchmark_tier:'cpu',unload_timeout:'min_15',load_state:'loaded',gpu_devices:[{id:'0',name:'Test GPU'}],download:null,
    download_error:null,cloud_keys:{openai:false,xai:false,openrouter:false,elevenlabs:false},cloud_blocked:'',cloud_languages:['en','fr'],cleanup_enabled:false,microphones:[]};
  models=[model('small','Small Speech',{active:true,state:'installed'}),model('large','Large Speech',{size:1.6e9})];
  window.VellumApi={client:{},voice:{languageName:code=>({kn:'Kannada',en:'English',fr:'French',auto:'Auto detect'})[code] || code,
    dictationPreferences:vi.fn(async()=>view),dictationHistory:vi.fn(async()=>({...view,items:[],language_counts:{},total:0,offset:0,limit:30})),downloadDictation:vi.fn()}};
  // Keep the adapter's pure helpers and replace everything that reaches the backend.
  Function('window',speechSource)(window);
  speech=window.VellumApi.speech={...window.VellumApi.speech,supported:vi.fn(async()=>true),status:vi.fn(async()=>status),
    models:vi.fn(async()=>({models,recommendation_policy:{}})),cloudModels:vi.fn(async()=>({models:[{id:'openai/whisper-1',name:'Whisper 1'}],default:'openai/whisper-1'})),
    cleanupModels:vi.fn(async()=>({models:[{id:'tiny',name:'Tiny',local:true}],default:''})),
    startSignIn:vi.fn(async()=>({authorization_url:'https://openrouter.ai/auth?x=1',state:'s1'})),
    preferredLanguages:()=>['en'],listMics:vi.fn(async()=>[{deviceId:'usb',label:'USB mic'}]),
    dispatch:vi.fn(async(id,args)=>['speech.consent','provider.credential.configure'].includes(id)?needsConfirmation(id,args):{status:'applied',result:{}})};
  onAction=vi.fn(async(id,args)=>{
    view={...view,settings:{...view.settings,...args.patch}};
    if(args.patch.provider)status={...status,provider:args.patch.provider};
    return {status:'applied',result:{dictation_settings:view.settings}};
  });
  onConfirm=vi.fn(async()=>({status:'applied',result:{}}));
  onCancel=vi.fn(async()=>({status:'cancelled'}));
  onTest=vi.fn();
  loadPublicIcons(React);
  for(const code of [selectCompiled,legacyCompiled,compiled])Function('React','window',code)(React,window);
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});

const settle=()=>act(async()=>{await new Promise(done=>setTimeout(done,10));});
const render=async()=>{await act(async()=>root.render(React.createElement(window.VellumUI.SpeechSettings.Settings,{onAction,onConfirm,onCancel,onTest})));await settle();};
const find=(selector,scope=host)=>scope.querySelector(selector);
const button=(text,scope=host)=>[...scope.querySelectorAll('button')].find(node=>node.textContent===text);
const click=async node=>{await act(async()=>node.click());await settle();};
const choose=async(label,option)=>{
  await click(find(`[aria-label="${label}"][role="combobox"]`));
  await click([...find(`[role="listbox"][aria-label="${label}"]`).querySelectorAll('[role="option"]')].find(node=>node.textContent.includes(option)));
};
const type=(input,value)=>act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));});
const openAdvanced=async()=>{const details=find('.speech-disclosure');await act(async()=>{details.open=true;details.dispatchEvent(new Event('toggle'));});await settle();};
const useCloud=provider=>{view.settings.provider=provider;status={...status,provider,state:'missing-key'};};

test('renders the main controls without dispatching anything',async()=>{
  await render();
  expect(host.textContent).toContain('Transcribe with');
  expect(find('.speech-summary').textContent).toContain('Small Speech · 600 MB · Ready');
  expect(host.textContent).toContain('Your dictionary');
  expect(find('.speech-chip').textContent).toContain('velum');
  expect(find('[aria-label="Raw audio"]').disabled).toBe(true);
  expect(host.textContent).toContain("Vellum's chat models do not accept audio attachments yet.");
  expect(host.textContent).toContain('Recordings and history');
  expect(speech.models).toHaveBeenCalledWith(true);
  await openAdvanced();
  expect(host.textContent).toContain('System default');
  expect(host.textContent).toContain('USB mic');
  expect(onAction).not.toHaveBeenCalled();
  expect(speech.dispatch).not.toHaveBeenCalled();
});

test('choosing xAI waits for consent before saving the provider',async()=>{
  await render();
  await choose('Transcribe with','Grok Voice Transcribe');
  expect(speech.dispatch).toHaveBeenCalledWith('speech.consent',{provider:'xai'});
  expect(onAction).not.toHaveBeenCalled();
  await click(button('Allow xAI'));
  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onAction).toHaveBeenCalledWith('dictation.settings.update',{patch:{provider:'xai'}});
  expect(find('[aria-label="xAI API key"]')).toBeTruthy();
});

test('cancelling consent keeps the current provider',async()=>{
  await render();
  await choose('Transcribe with','OpenAI');
  await click(button('Cancel'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onAction).not.toHaveBeenCalled();
});

test('the summary Download button downloads and selects the model',async()=>{
  status={...status,state:'missing-model',model_id:'large',model:'Large Speech'};
  models=[model('large','Large Speech')];
  await render();
  expect(find('.speech-summary').textContent).toContain('Not downloaded');
  await click(button('Download',find('.speech-summary')));
  expect(speech.dispatch).toHaveBeenCalledWith('speech.model.download',{model_id:'large',select:true});
});

test('a downloading model shows its progress',async()=>{
  status={...status,state:'missing-model',model_id:'large',download:{model_id:'large',name:'Large Speech',downloaded:400e6,size:1.6e9,state:'downloading'}};
  models=[model('large','Large Speech',{size:1.6e9,state:'downloading',downloaded:100e6})];
  await render();
  expect(find('.speech-summary').textContent).toContain('25% downloaded');
  await click(button('Cancel',find('.speech-summary')));
  expect(speech.dispatch).toHaveBeenCalledWith('speech.model.cancel',{model_id:'large'});
});

test('download errors appear inline',async()=>{
  status={...status,download_error:{model_id:'large',message:'The download was interrupted.'}};
  await render();
  expect(find('.speech-summary [role="alert"]').textContent).toBe('The download was interrupted.');
});

test('deleting a model asks first',async()=>{
  await render();await openAdvanced();
  await click(find('[aria-label="Delete Small Speech"]'));
  expect(host.textContent).toContain('Delete this model?');
  expect(speech.dispatch).not.toHaveBeenCalled();
  const receipt=needsConfirmation('speech.model.remove',{model_id:'small'});
  speech.dispatch.mockResolvedValueOnce(receipt);
  await click(button('Delete model'));
  expect(speech.dispatch).toHaveBeenCalledWith('speech.model.remove',{model_id:'small'});
  expect(onConfirm).toHaveBeenCalledWith(receipt);
  expect(find('[role="alertdialog"]')).toBeNull();
});

test('model and engine controls dispatch their actions',async()=>{
  models.push(model('linked','Linked Speech',{state:'installed',linked_from:'C:/models/a.gguf'}));
  await render();await openAdvanced();
  const card=name=>find(`article[aria-label="${name}"]`);
  expect(card('Small Speech').textContent).toContain('3 s per 30 s on reference CPU');
  await click(button('Test model'));expect(onTest).toHaveBeenCalledTimes(1);
  await click(button('Download',card('Large Speech')));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.model.download',{model_id:'large',select:false});
  await click(button('Use model',card('Linked Speech')));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.model.select',{model_id:'linked'});
  await click(find('[aria-label="Stop using Linked Speech"]'));
  expect(host.textContent).toContain('Stop using this file? The file stays on disk.');
  await click(button('Unload now'));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.model.unload');
  await type(find('[aria-label="Path to an existing model"]'),'C:/models');
  await click(button('Use existing'));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.model.link',{path:'C:/models'});
  await choose('Hardware','Test GPU');
  expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{acceleration:'gpu:0'}});
  await click(find('[aria-label="Move USB mic up"]'));
  expect(onAction.mock.lastCall[1].patch.microphones.map(entry=>entry.kind)).toEqual(['device','default']);
});

test('dictionary terms and aliases save together',async()=>{
  await render();
  await type(find('[aria-label="Add to your dictionary"]'),'Parakeet, Whisper');
  await click(button('Add'));
  expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{dictionary:['Vellum','Parakeet','Whisper'],dictionary_aliases:{Vellum:['velum']}}});
  await click(find('[aria-label="Add an alias for Parakeet"]'));
  await type(find('[aria-label="Alias for Parakeet"]'),'para keet');
  await click(button('Add alias'));
  expect(onAction.mock.lastCall[1].patch.dictionary_aliases).toEqual({Vellum:['velum'],Parakeet:['para keet']});
});

test('the cleanup switch asks for consent',async()=>{
  await render();
  await click(find('[aria-label="Clean up transcripts"]'));
  expect(speech.dispatch).toHaveBeenCalledWith('speech.consent',{cleanup:true});
  onConfirm.mockImplementationOnce(async()=>{view={...view,settings:{...view.settings,cleanup_enabled:true}};return {status:'applied',result:{}};});
  await click(button('Turn on'));
  expect(find('[aria-label="Clean up transcripts"]').getAttribute('aria-checked')).toBe('true');
  await openAdvanced();
  expect(find('[aria-label="Cleanup model"][role="combobox"]').textContent).toBe('Same as chat');
});

test('the key field never echoes a saved key',async()=>{
  useCloud('xai');
  await render();
  const field=()=>find('[aria-label="xAI API key"]');
  expect(field().type).toBe('password');
  await type(field(),'fixture-secret-value');
  await click(button('Save key'));
  expect(speech.dispatch).toHaveBeenCalledWith('provider.credential.configure',{provider:'xai',secret:'fixture-secret-value',keep_chat_model:true});
  expect(field().value).toBe('');
  onConfirm.mockImplementationOnce(async()=>{status={...status,state:'ready',cloud_keys:{...status.cloud_keys,xai:true}};return {status:'applied',result:{configured:true},message:'saved fixture-secret-value'};});
  await click(button('Save key',find('[role="alertdialog"]')));
  await click(button('Manage key'));
  expect(field().value).toBe('');
  expect(host.innerHTML).not.toContain('fixture-secret-value');
  await click(button('Remove key'));
  expect(speech.dispatch).toHaveBeenLastCalledWith('provider.credential.configure',{provider:'xai',clear:true});
});

test('OpenRouter sign-in accepts a pasted code',async()=>{
  useCloud('openrouter');
  const open=vi.spyOn(window,'open').mockImplementation(()=>null);
  await render();
  await click(button('Sign in with OpenRouter'));
  expect(open).toHaveBeenCalledWith('https://openrouter.ai/auth?x=1','_blank','noopener,noreferrer');
  await type(find('[aria-label="OpenRouter sign-in code"]'),'abc');
  await click(button('Finish sign-in'));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.sign_in.finish',{state:'s1',code:'abc'});
});

test('Test model records and shows the words on the page',async()=>{
  let options;const done=vi.fn(()=>{options.onTranscript('Testing one two.');options.onChange({state:'idle',error:''});});
  window.VellumApi.voice.createDictation=vi.fn(o=>{options=o;return {start:async()=>o.onChange({state:'recording',error:''}),done,cancel:async()=>{}};});
  onTest=undefined;
  await render();await openAdvanced();
  await click(button('Test model'));
  expect(find('.speech-test').textContent).toContain('Listening');
  await click(button('Stop',find('.speech-test')));
  expect(find('.speech-test').textContent).toContain('Testing one two.');
});

test('providers show their logos and this computer its name',async()=>{
  status={...status,device_name:'LAPTOP-TEST',device_kind:'laptop'};
  await render();
  expect(find('[aria-label="Transcribe with"][role="combobox"]').textContent).toBe('LAPTOP-TEST');
  expect([...find('[role="listbox"][aria-label="Transcribe with"]').querySelectorAll('[data-logo]')].map(n=>n.dataset.logo)).toEqual(['openai','xai','openrouter','elevenlabs']);
  await choose('Transcribe with','ElevenLabs');
  expect(speech.dispatch).toHaveBeenCalledWith('speech.consent',{provider:'elevenlabs'});
});

test('language stays a dropdown for a single-language model',async()=>{
  status={...status,languages:['en'],supports_language_detection:false};
  await render();
  const trigger=()=>find('[aria-label="Transcription language"][role="combobox"]');
  expect(trigger().textContent).toBe('Auto (English)');
  await click(trigger());
  await click(find('[role="listbox"][aria-label="Transcription language"]').querySelectorAll('[role="option"]')[1]);
  expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{language:'en'}});
  expect(trigger().textContent).toBe('English');
});

test('the microphone test records and plays back',async()=>{
  const stopTrack=vi.fn();
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[{stop:stopTrack}]})}});
  vi.stubGlobal('MediaRecorder',class{start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable({data:new Blob(['a'])});this.onstop();}});
  URL.createObjectURL=()=>'blob:x';URL.revokeObjectURL=()=>{};
  const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();
  try{
    await render();await openAdvanced();
    await click(button('Record'));
    await click(find('[aria-label="Stop recording"]'));
    expect(stopTrack).toHaveBeenCalled();
    await click(find('[aria-label="Play recording"]'));
    expect(play).toHaveBeenCalled();
    expect(button('Record again')).toBeTruthy();
  }finally{vi.unstubAllGlobals();delete navigator.mediaDevices;}
});

const readerApi=extra=>speech.readAloud={...speech.readAloud,supported:async()=>true,models:vi.fn(async()=>({models:[]})),...extra};

test('read aloud settings save and preview',async()=>{
  vi.stubGlobal('speechSynthesis',{getVoices:()=>[{voiceURI:'v1',name:'Zira',lang:'en-US',localService:true},{voiceURI:'v2',name:'Online',lang:'en-US',localService:false}]});
  const api=readerApi({start:vi.fn()});
  try{
    await render();
    expect(find('[aria-label="Read aloud"]').textContent).toContain('Speech provider');
    expect(button('Play preview')).toBeUndefined();
    await choose('Read-aloud provider','System voices');
    expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{read_aloud_provider:'system',read_aloud_model:'',read_aloud_voice:''}});
    expect(host.textContent).not.toContain('Online');
    await choose('Read-aloud voice','Zira');
    expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{read_aloud_voice:'v1'}});
    await choose('Read-aloud speed','1.25');
    expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{read_aloud_speed:1.25}});
    await click(find('[aria-label="Skip code blocks when reading"]'));
    expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{read_aloud_skip_code:false}});
    await click(button('Play preview'));
    expect(api.start.mock.lastCall[2].read_aloud_voice).toBe('v1');
    await choose('Read-aloud provider','Grok TTS');
    expect(speech.dispatch).toHaveBeenLastCalledWith('speech.consent',{read_aloud:'xai'});
    expect(find('[aria-label="Read aloud"] [role="alertdialog"]')).toBeTruthy();
  }finally{vi.unstubAllGlobals();}
});

test('local read-aloud models download, select and delete',async()=>{
  view.settings.read_aloud_provider='local';
  const entry=(id,name,state)=>({id,name,description:'',voices:[{id:'a',name:'Ada'}],languages:['en'],recommended:false,state,size:100e6,downloaded:0,linked_from:''});
  readerApi({models:vi.fn(async()=>({default_model:'one',models:[entry('one','One','installed'),entry('two','Two','installed'),entry('three','Three','downloadable')]}))});
  await render();
  const card=name=>find(`article[aria-label="${name}"]`);
  await click(button('Download',card('Three')));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.read_aloud.download',{model_id:'three',select:true});
  await click(button('Use model',card('Two')));
  expect(onAction).toHaveBeenLastCalledWith('dictation.settings.update',{patch:{read_aloud_model:'two',read_aloud_voice:''}});
  await click(find('[aria-label="Delete One"]'));
  await click(button('Delete model'));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.read_aloud.remove',{model_id:'one'});
  await type(find('[aria-label="Path to an existing read-aloud model"]'),'C:/m');
  await click(button('Use existing'));
  expect(speech.dispatch).toHaveBeenLastCalledWith('speech.read_aloud.link',{path:'C:/m'});
});

test('read aloud turns markdown into spoken sentences',()=>{
  const md='# Title\n\nSome **bold** `snake_case` and [a link](https://x.com/a).\n\n```js\nlet a = 1\n```\n- item one\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nSee https://www.example.com/long/path.';
  expect(speech.readAloud.text(md,true)).toBe('Title.\nSome bold snake_case and a link.\nitem one.\nA, B.\n1, 2.\nSee example.com.');
  expect(speech.readAloud.text(md,false)).toContain('let a = 1.');
  const long='This is a sentence. '.repeat(100),pieces=speech.readAloud.split(long,100,400);
  expect(pieces[0].length).toBeLessThanOrEqual(100);
  expect(Math.max(...pieces.map(p=>p.length))).toBeLessThanOrEqual(400);
  expect(pieces.join(' ')).toBe(long.trim());
});

test('the reply button plays, pauses, stops and reports errors',async()=>{
  const players=[];
  vi.stubGlobal('Audio',class{constructor(){players.push(this);}play(){this.on=true;return Promise.resolve();}pause(){this.on=false;}});
  URL.createObjectURL=()=>'blob:x';URL.revokeObjectURL=()=>{};
  const prefs={read_aloud_provider:'xai',read_aloud_skip_code:true};
  let fail=false;const sent=[];
  window.VellumApi.voice.dictationPreferences=async()=>({settings:prefs});
  window.VellumApi.client.request=async(path,init)=>{
    if(path==='/api/capabilities')return {features:{voice:{enabled:true,endpoints:{read_aloud_speak:'/speak'}}}};
    sent.push(JSON.parse(init.body));
    if(fail)throw new Error('No key.');
    return {audio:btoa('abc'),mime:'audio/wav',rate:1.5};
  };
  try{
    await act(async()=>root.render(React.createElement(window.VellumUI.SpeechSettings.ReadAloudButton,{id:'m1',text:'Hello **there**.'})));await settle();
    await click(find('[aria-label="Read aloud"]'));
    expect(sent[0]).toEqual({provider:'xai',text:'Hello there.',screen:'Hello there.'});
    expect(players[0].playbackRate).toBe(1.5);
    await click(find('[aria-label="Pause reading"]'));expect(players[0].on).toBe(false);
    await click(find('[aria-label="Resume reading"]'));expect(players[0].on).toBe(true);
    await click(find('[aria-label="Stop reading"]'));expect(players[0].on).toBe(false);
    fail=true;
    await click(find('[aria-label="Read aloud"]'));
    expect(find('[role="alert"]').textContent).toBe('No key.');
    await act(async()=>window.dispatchEvent(new CustomEvent('vellum:dictation-preferences',{detail:{settings:{read_aloud_provider:'off'}}})));
    expect(host.innerHTML).toBe('');
  }finally{vi.unstubAllGlobals();}
});
