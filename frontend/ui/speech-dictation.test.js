import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const load=name=>Function(readFileSync(resolve('../design/Velllum/uploads/api/'+name),'utf8'))();
const endpoints={dictation_status:'/status',dictation_prepare:'/prepare',dictation_transcribe:'/transcribe',dictation_partial:'/partial',
  speech_status:'/speech',speech_models:'/models',speech_stream:'/stream/{stream_id}',speech_cleanup:'/cleanup'};
let processor,rate,status,request,dispatch,routes,catalog;
const tick=(ms=5)=>new Promise(done=>setTimeout(done,ms));
const frame=(count=1600)=>processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(count).fill(0.1)}});
const calls=prefix=>request.mock.calls.filter(([path])=>path.startsWith(prefix));
const model=(id,extra={})=>({id,name:id,size:100,languages:['en'],supports_streaming:true,supports_language_detection:false,state:'downloadable',
  benchmark:{accuracy:{en:{grade:'A',error_percent:4}},seconds_per_30s:{cpu:2,accelerated:1}},...extra});

beforeEach(()=>{
  rate=16000;
  class Context {
    constructor(){this.sampleRate=rate;this.destination={};}
    resume(){return Promise.resolve();}
    close(){return Promise.resolve();}
    createMediaStreamSource(){return {connect(){},disconnect(){}};}
    createScriptProcessor(){processor={connect(){},disconnect(){}};return processor;}
    createGain(){return {gain:{},connect(){},disconnect(){}};}
  }
  window.AudioContext=Context;
  const tracks=[{stop:vi.fn()}];
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{
    getUserMedia:vi.fn(async()=>({getAudioTracks:()=>tracks,getTracks:()=>tracks})),
    enumerateDevices:vi.fn(async()=>[{kind:'audioinput',deviceId:'usb',label:'USB'}])}});
  status={provider:'local',state:'ready',live:'stream',model_id:'a',model:'a',language:'en',benchmark_tier:'cpu',microphones:[],max_input_seconds:300};
  catalog={models:[model('a'),model('b',{languages:['fr','de'],supports_language_detection:true})],recommendation_policy:{}};
  routes={'/transcribe':()=>({text:'um hello there'}),'/stream':()=>({status:'ready',text:'hello'})};
  request=vi.fn(async(path,options={})=>{
    if(path==='/api/capabilities')return {features:{voice:{enabled:true,endpoints}}};
    if(path==='/speech')return status;
    if(path.startsWith('/models'))return catalog;
    const key=Object.keys(routes).find(prefix=>path.startsWith(prefix));
    return key?routes[key](path,options):{};
  });
  dispatch=vi.fn(async()=>({status:'applied',result:{}}));
  window.VellumApi={client:{request,backendBase:()=>''},appActions:{dispatch}};
  load('voice.js');load('speech.js');
});
afterEach(()=>{delete window.AudioContext;vi.restoreAllMocks();});
const recorder=extra=>window.VellumApi.voice.createDictation({immediate:true,speech:true,onPartial:vi.fn(),onTranscript:vi.fn(),...extra});

test('streams resampled audio in order and finishes the same stream',async()=>{
  rate=44100;
  const onPartial=vi.fn(),onTranscript=vi.fn(),take=recorder({onPartial,onTranscript});
  await take.start();
  for(let i=0;i<10;i++){frame(4410);await tick(1);}
  expect(onPartial).toHaveBeenCalledExactlyOnceWith('hello');
  await take.done();
  let offset=0;
  for(const [path,options] of calls('/stream/')){expect(path.endsWith('?offset='+offset)).toBe(true);offset+=options.body.byteLength/2;}
  expect(Math.abs(offset-16000)).toBeLessThanOrEqual(1);
  const id=calls('/stream/')[0][0].slice(8).split('?')[0];
  expect(id).toMatch(/^[A-Za-z0-9-]{8,64}$/);
  expect(calls('/transcribe')[0][1].body.get('stream_id')).toBe(id);
  expect(calls('/partial')).toHaveLength(0);
  expect(onTranscript).toHaveBeenCalledWith('um hello there');
});

test('resampling keeps speech and removes frequencies above 8 kHz',async()=>{
  rate=48000;
  async function level(hz){
    request.mockClear();
    const take=recorder();await take.start();
    const tone=Float32Array.from({length:24000},(_,i)=>0.5*Math.sin(2*Math.PI*hz*i/rate));
    for(let at=0;at<tone.length;at+=2000)processor.onaudioprocess({inputBuffer:{getChannelData:()=>tone.subarray(at,at+2000)}});
    await take.done();
    const out=calls('/stream/').flatMap(([,options])=>Array.from(new Int16Array(options.body))).slice(400,-400);
    return Math.sqrt(out.reduce((sum,v)=>sum+(v/32768)**2,0)/out.length);
  }
  expect(await level(1000)).toBeCloseTo(0.5/Math.SQRT2,2);
  expect(await level(11000)).toBeLessThan(0.005);
});

test('a failed stream falls back to transcribing the whole recording',async()=>{
  routes['/stream']=()=>({status:'failed'});
  const take=recorder();await take.start();frame();await take.done();
  expect(calls('/transcribe')[0][1].body.get('stream_id')).toBe(null);
});

test('cancelling closes the stream',async()=>{
  const take=recorder();await take.start();frame();await tick();await take.cancel();await tick();
  expect(calls('/stream/').at(-1)[1].method).toBe('DELETE');
});

test('cloud transcription sends no live audio',async()=>{
  status={...status,provider:'openai',live:'off'};
  const take=recorder();await take.start();frame(16000);await take.done();
  expect(calls('/stream')).toHaveLength(0);expect(calls('/partial')).toHaveLength(0);
  expect(calls('/transcribe')).toHaveLength(1);
});

test('records from the preferred microphone',async()=>{
  status.microphones=[{kind:'device',device_id:'usb',label:'USB'}];
  await window.VellumApi.speech.status();
  const take=recorder();await take.start();
  expect(navigator.mediaDevices.getUserMedia.mock.calls[0][0].audio.deviceId).toEqual({exact:'usb'});
  await take.cancel();
});

test('a missing model starts setup without opening the microphone',async()=>{
  status.state='missing-model';await window.VellumApi.speech.status();
  const onSetup=vi.fn(),onChange=vi.fn();
  await recorder({onSetup,onChange}).start();
  expect(onSetup).toHaveBeenCalledWith(status);
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  expect(onChange.mock.calls.map(([value])=>value.state)).toEqual(['idle']);
});

test('a missing cloud key explains itself',async()=>{
  status={...status,provider:'xai',state:'missing-key',detail:'Add an API key for xAI in Voice settings.'};
  const onChange=vi.fn();await recorder({onChange}).start();
  expect(onChange.mock.lastCall[0]).toMatchObject({state:'error',error:status.detail});
});

test('cleanup replaces the transcript and can be skipped',async()=>{
  status.cleanup_enabled=true;
  routes['/cleanup']=()=>({status:'ready',text:'Hello there.'});
  const onTranscript=vi.fn(),onChange=vi.fn(),take=recorder({onTranscript,onChange,getContext:()=>({before:'Draft'})});
  await take.start();frame();await take.done();
  expect(onChange.mock.calls.some(([value])=>value.cleaning)).toBe(true);
  expect(JSON.parse(calls('/cleanup')[0][1].body)).toEqual({transcript:'um hello there',before:'Draft',after:''});
  expect(onTranscript).toHaveBeenLastCalledWith('Hello there.');
  routes['/cleanup']=()=>new Promise(()=>{});
  await take.start();frame();const finishing=take.done();await tick();take.skip();await finishing;
  expect(onTranscript).toHaveBeenLastCalledWith('um hello there');
});

test('setup downloads the model for the saved language and reports progress',async()=>{
  status={...status,state:'missing-model',language:'fr'};
  dispatch.mockImplementation(async({arguments:args})=>{status={...status,download:{model_id:args.model_id,name:'b',downloaded:5,size:100}};return {status:'applied'};});
  const seen=[];
  const setup=window.VellumApi.speech.createSetup(value=>{
    seen.push(value);
    if(value.percent===5)status={...status,state:'ready',model_id:'b',download:null};
  },1);
  await setup.start(status);
  expect(dispatch.mock.calls[0][0]).toMatchObject({action_id:'speech.model.download',arguments:{model_id:'b',select:true}});
  expect(seen.at(-1)).toEqual({phase:'ready'});
  expect(setup.active()).toBe(false);
});

test('setup can be cancelled and reports failures',async()=>{
  status={...status,state:'missing-model'};
  dispatch.mockImplementation(async({action_id})=>{if(action_id.endsWith('download'))status={...status,download:{model_id:'a',name:'a',downloaded:50,size:100}};return {status:'applied'};});
  const seen=[];const setup=window.VellumApi.speech.createSetup(value=>seen.push(value),1);
  const running=setup.start(status);await tick(20);await setup.cancel();await running;
  expect(dispatch.mock.lastCall[0]).toMatchObject({action_id:'speech.model.cancel',arguments:{model_id:'a'}});
  expect(seen.at(-1).phase).toBe('idle');
  dispatch.mockImplementation(async()=>{status={...status,download:null,download_error:{model_id:'a',message:'No space.'}};return {status:'applied'};});
  await setup.start({...status,download:null});
  expect(seen.at(-1)).toEqual({phase:'error',message:'No space.'});
  await setup.start({...status,language:'zz'});
  expect(seen.at(-1).message).toContain('No model matches');
});
