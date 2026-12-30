import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const source=readFileSync(resolve('../design/Velllum/uploads/api/voice.js'),'utf8');
let api,processor,tracks,request;
const endpoints={dictation_status:'/status',dictation_prepare:'/prepare',dictation_transcribe:'/transcribe'};
beforeEach(() => {
  tracks=[{stop:vi.fn()}];
  class Context {
    constructor(){this.sampleRate=16000;this.destination={};}
    resume(){return Promise.resolve();}
    close(){return Promise.resolve();}
    createMediaStreamSource(){return {connect:vi.fn(),disconnect:vi.fn()};}
    createScriptProcessor(){processor={connect:vi.fn(),disconnect:vi.fn()};return processor;}
    createGain(){return {gain:{},connect:vi.fn(),disconnect:vi.fn()};}
  }
  window.AudioContext=Context;
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:vi.fn(async()=>({getAudioTracks:()=>tracks,getTracks:()=>tracks}))}});
  request=vi.fn(async(path)=>path==='/api/capabilities' ? {features:{voice:{enabled:true,endpoints}}} : path==='/status' ? {available:true,max_input_seconds:300} : path==='/prepare' ? {state:'starting'} : {text:'Dictated words.'});
  window.VellumApi={client:{request,backendBase:()=>''}};
  Function(source)();api=window.VellumApi.voice;
});
afterEach(()=>{delete window.AudioContext;vi.restoreAllMocks();});
function frame(value=0.1){processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(1600).fill(value)}});}
function bytes(blob){return new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsArrayBuffer(blob);});}

test('a Kannada selection made during capture reaches transcription and reports its actual mode',async()=>{
  let language='auto';
  const onLanguage=vi.fn();
  request.mockImplementation(async path=>path==='/api/capabilities' ? {features:{voice:{enabled:true,endpoints}}} : path==='/status' ? {available:true} : path==='/transcribe' ? {text:'Kannada draft',language:'kn',requested_language:'kn'} : {});
  const recorder=api.createDictation({getLanguage:()=>language,onLanguage});
  await recorder.start();frame();language='kn';await recorder.done();
  expect(request.mock.calls.find(([path])=>path==='/transcribe')[1].body.get('language')).toBe('kn');
  expect(onLanguage).toHaveBeenCalledWith('kn','kn');
});

test('failed history storage still inserts the completed transcript and shows the save failure',async()=>{
  const onTranscript=vi.fn(),onChange=vi.fn();
  request.mockImplementation(async path=>path==='/api/capabilities' ? {features:{voice:{enabled:true,endpoints}}} : path==='/status' ? {available:true} : path==='/transcribe' ? {text:'Keep this draft.',history_error:'History could not be saved.'} : {});
  const recorder=api.createDictation({onTranscript,onChange});await recorder.start();frame();await recorder.done();
  expect(onTranscript).toHaveBeenCalledWith('Keep this draft.');
  expect(onChange.mock.lastCall[0]).toMatchObject({state:'error',error:'History could not be saved.'});
});

test('pause excludes audio, resume keeps earlier audio and Done returns a draft after releasing the microphone',async()=>{
  const onChange=vi.fn(),onTranscript=vi.fn();
  const recorder=api.createDictation({onChange,onTranscript});
  await recorder.start();frame();
  expect(onChange.mock.lastCall[0]).toMatchObject({state:'recording',seconds:0.1});
  expect(onChange.mock.lastCall[0].levels[0]).toBeGreaterThan(0);
  recorder.pause();frame(0.9);recorder.resume();frame(0.2);
  await recorder.done();
  const upload=request.mock.calls.find(([path])=>path==='/transcribe')[1];
  const view=new DataView(await bytes(upload.body.get('audio')));
  expect(view.getUint32(40,true)).toBe(9600); // Two 0.1s frames at 24kHz PCM16.
  expect(tracks[0].stop).toHaveBeenCalledTimes(1);
  expect(onTranscript).toHaveBeenCalledExactlyOnceWith('Dictated words.');
  expect(request.mock.calls.map(([path])=>path)).toEqual(['/api/capabilities','/status','/prepare','/transcribe']);
  expect(onChange.mock.lastCall[0].state).toBe('idle');
});

test('Cancel aborts transcription and discards a late response',async()=>{
  let resolveTranscript;
  request.mockImplementation(async path=>path==='/api/capabilities' ? {features:{voice:{enabled:true,endpoints}}} : path==='/status' ? {available:true} : path==='/prepare' ? {} : new Promise(resolve=>{resolveTranscript=resolve;}));
  const onTranscript=vi.fn(),recorder=api.createDictation({onTranscript});
  await recorder.start();frame();
  const finishing=recorder.done();
  await vi.waitFor(()=>expect(resolveTranscript).toBeTypeOf('function'));
  const signal=request.mock.calls.find(([path])=>path==='/transcribe')[1].signal;
  await recorder.cancel();
  expect(signal.aborted).toBe(true);
  resolveTranscript({text:'Must not enter the draft.'});await finishing;
  expect(onTranscript).not.toHaveBeenCalled();
});

test('Cancel while microphone permission is pending releases a late microphone stream',async()=>{
  let grant;
  navigator.mediaDevices.getUserMedia.mockImplementation(()=>new Promise(resolve=>{grant=resolve;}));
  const recorder=api.createDictation();
  const starting=recorder.start();
  await vi.waitFor(()=>expect(grant).toBeTypeOf('function'));
  await recorder.cancel();
  grant({getAudioTracks:()=>tracks,getTracks:()=>tracks});await starting;
  expect(tracks[0].stop).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.some(([path])=>path==='/transcribe')).toBe(false);
});

test('missing installation and empty speech have actionable errors',async()=>{
  const onChange=vi.fn(),onTranscript=vi.fn();
  request.mockImplementation(async path=>path==='/api/capabilities' ? {features:{voice:{enabled:true,endpoints}}} : {available:false,detail:'Install local Whisper.'});
  const recorder=api.createDictation({onChange,onTranscript});await recorder.start();
  expect(onChange.mock.lastCall[0]).toMatchObject({state:'error',error:'Install local Whisper.'});
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  request.mockImplementation(async path=>path==='/api/capabilities' ? {features:{voice:{enabled:true,endpoints}}} : path==='/status' ? {available:true} : {text:''});
  await recorder.start();frame(0);await recorder.done();
  expect(onChange.mock.lastCall[0].error).toContain('No speech was recognized');
  expect(onTranscript).not.toHaveBeenCalled();
});

test('inserting dictation preserves text typed during transcription',()=>{
  expect(api.appendDictation('Draft with my latest edit.','  Dictated words.  ')).toBe('Draft with my latest edit. Dictated words.');
  expect(api.appendDictation('Draft\n','More.')).toBe('Draft\nMore.');
  expect(api.appendDictation('Unchanged',' ')).toBe('Unchanged');
});


test('composer without a language control leaves the hint to saved server preferences',async()=>{
  const recorder=api.createDictation();await recorder.start();frame();await recorder.done();
  expect(request.mock.calls.find(([path])=>path==='/transcribe')[1].body.has('language')).toBe(false);
});

test('releasing a shortcut during microphone connection releases late capture even with no speech',async()=>{
  let grant; navigator.mediaDevices.getUserMedia.mockImplementation(()=>new Promise(resolve=>{grant=resolve;}));
  const onTranscript=vi.fn(),onChange=vi.fn(),recorder=api.createDictation({onTranscript,onChange});
  const start=recorder.start();await vi.waitFor(()=>expect(grant).toBeTypeOf('function'));
  await recorder.done();
  grant({getAudioTracks:()=>tracks,getTracks:()=>tracks});await start;
  await vi.waitFor(()=>expect(onChange.mock.lastCall[0].state).toBe('error'));
  expect(onTranscript).not.toHaveBeenCalled();
  expect(tracks[0].stop).toHaveBeenCalledTimes(1);
});

function liveBackend(partial){
  const routes={...endpoints,dictation_partial:'/partial'};
  request.mockImplementation(async(path,init)=>path==='/api/capabilities'?{features:{voice:{enabled:true,endpoints:routes}}}:path==='/status'?{available:true}:path==='/partial'?partial(init):path==='/transcribe'?{text:'Final words.'}:{});
}
const speak=(seconds,value=0.1)=>{for(let i=0;i<seconds*10;i++)frame(value);};
const partials=()=>request.mock.calls.filter(([path])=>path==='/partial');
const settle=()=>new Promise(done=>setTimeout(done,0));

test('live words arrive during recording, one request at a time, and the final pass still runs',async()=>{
  const waiting=[];
  liveBackend(()=>new Promise(done=>waiting.push(done)));
  const onPartial=vi.fn(),onTranscript=vi.fn(),recorder=api.createDictation({onPartial,onTranscript,getLanguage:()=>'kn'});
  await recorder.start();speak(2,0);
  expect(partials()).toHaveLength(0);
  speak(3);
  expect(partials()).toHaveLength(1);
  expect(partials()[0][1].body.get('language')).toBe('kn');
  waiting[0]({status:'ready',text:'Live'});await settle();
  expect(onPartial).toHaveBeenCalledWith('Live');
  frame();expect(partials()).toHaveLength(2);
  await recorder.done();
  waiting[1]({status:'ready',text:'Too late'});await settle();
  expect(onPartial).toHaveBeenCalledTimes(1);
  expect(onTranscript).toHaveBeenCalledExactlyOnceWith('Final words.');
});

test('a long take settles earlier live words and reads bounded windows',async()=>{
  let n=0;liveBackend(()=>({status:'ready',text:'w'+(++n),language:'en'}));
  const onPartial=vi.fn(),recorder=api.createDictation({onPartial});
  await recorder.start();
  for(let i=0;i<30;i++){speak(1);await settle();}
  expect(onPartial.mock.lastCall[0].split(' ')).toHaveLength(2);
  expect(partials()[0][1].body.has('language')).toBe(false);
  expect(partials().at(-1)[1].body.get('language')).toBe('en');
  for(const [,init] of partials())expect(init.body.get('audio').size).toBeLessThan(44+48000*21);
  await recorder.cancel();
});

test('pause finishes reading captured audio, and cancel discards live words',async()=>{
  let late;
  liveBackend(()=>partials().length<3?{status:'ready',text:'one'}:new Promise(done=>{late=done;}));
  const onPartial=vi.fn(),onDiscard=vi.fn(),recorder=api.createDictation({onPartial,onDiscard});
  await recorder.start();speak(0.8);await settle();
  speak(0.3);expect(partials()).toHaveLength(1);
  recorder.pause();await settle();
  expect(partials()).toHaveLength(2);
  speak(2);expect(partials()).toHaveLength(2);
  recorder.resume();speak(1);
  await recorder.cancel();
  late({status:'ready',text:'gone'});await settle();
  expect(onDiscard).toHaveBeenCalledTimes(1);
  expect(onPartial).toHaveBeenCalledTimes(1);
});

test('failing previews stop quietly and callers that did not ask get none',async()=>{
  liveBackend(()=>{throw new Error('down');});
  const onTranscript=vi.fn();
  let recorder=api.createDictation({onTranscript});
  await recorder.start();speak(2);await recorder.done();
  expect(partials()).toHaveLength(0);
  recorder=api.createDictation({onTranscript,onPartial:vi.fn()});
  await recorder.start();
  for(let i=0;i<6;i++){speak(1);await settle();}
  expect(partials()).toHaveLength(3);
  await recorder.done();
  expect(onTranscript).toHaveBeenCalledTimes(2);
});

test('live words follow the draft, are replaced once by the final text, and cancel removes them',()=>{
  let live=api.createLiveDraft();
  expect(live.update('Note:','hello')).toBe('Note: hello');
  expect(live.update('Note:','hello')).toBe('Note: hello');
  expect(live.update('Note: hello','Hello there.')).toBe('Note: Hello there.');
  expect(live.trailingWords()).toBe(2);
  expect(live.discard('Note: Hello there.')).toBe('Note:');
  live=api.createLiveDraft();
  expect(live.discard(live.update('','hello'))).toBe('');
});

test('edits made while dictating survive',()=>{
  let live=api.createLiveDraft();
  live.update('Note','hello');
  expect(live.update('My note hello','hello world')).toBe('My note hello world');
  expect(live.discard('My note hello world')).toBe('My note');
  live=api.createLiveDraft();
  live.update('','helo world');
  expect(live.update('Hello world','helo world again')).toBe('Hello world again');
  expect(live.discard('Hello world again')).toBe('Hello world');
  live=api.createLiveDraft();
  live.update('','one two');
  expect(live.update('one two!','one two three')).toBe('one two! three');
});

test('immediate dictation opens the microphone before the backend answers',async()=>{
  let answer;liveBackend(()=>({status:'ready',text:'early words'}));
  const normal=request.getMockImplementation();
  request.mockImplementation((path,init)=>path==='/status'?new Promise(done=>{answer=done;}):normal(path,init));
  const onPartial=vi.fn(),recorder=api.createDictation({immediate:true,onPartial});
  const starting=recorder.start();
  expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
  await vi.waitFor(()=>expect(answer).toBeTypeOf('function'));
  speak(1);answer({available:true});await starting;await settle();
  expect(onPartial).toHaveBeenCalledWith('early words');
  await recorder.cancel();
});

test('immediate dictation releases the microphone when the engine is unavailable or the take is cancelled',async()=>{
  const onChange=vi.fn(),recorder=api.createDictation({immediate:true,onChange});
  const normal=request.getMockImplementation();
  request.mockImplementation((path,init)=>path==='/status'?Promise.resolve({available:false,detail:'Install local Whisper.'}):normal(path,init));
  await recorder.start();await settle();
  expect(onChange.mock.lastCall[0]).toMatchObject({state:'error',error:'Install local Whisper.'});
  expect(tracks[0].stop).toHaveBeenCalledTimes(1);
  request.mockImplementation(normal);
  const starting=recorder.start();await recorder.cancel();await starting;await settle();
  expect(tracks[0].stop).toHaveBeenCalledTimes(2);
  expect(onChange.mock.lastCall[0].state).toBe('idle');
});

test('silence ends quietly for callers that handle it, and a blocked microphone is explained',async()=>{
  const normal=request.getMockImplementation();
  request.mockImplementation((path,init)=>path==='/transcribe'?Promise.resolve({text:''}):normal(path,init));
  const onChange=vi.fn(),onEmpty=vi.fn(),recorder=api.createDictation({immediate:true,onChange,onEmpty});
  await recorder.start();speak(1,0);await recorder.done();
  await recorder.start();await recorder.done();
  expect(onEmpty).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.filter(([path])=>path==='/transcribe')).toHaveLength(1);
  expect(onChange.mock.calls.some(([value])=>value.state==='error')).toBe(false);
  navigator.mediaDevices.getUserMedia.mockRejectedValue(Object.assign(new Error('Permission denied'),{name:'NotAllowedError'}));
  await recorder.start();
  expect(onChange.mock.lastCall[0]).toMatchObject({state:'error',error:'Allow microphone access to dictate.'});
});