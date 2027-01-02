import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import React from 'react';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const ui='../design/Velllum/uploads/';
const require=createRequire(import.meta.url);
const generalSource=readFileSync(resolve(ui+'components/general-settings.js'),'utf8');
const nativeUint=globalThis.Uint8Array;
let toastCode;
try{
  globalThis.Uint8Array=new TextEncoder().encode('').constructor;
  toastCode=createRequire(require.resolve('vite'))('esbuild').transformSync(readFileSync(resolve(ui+'components/notification-toasts.jsx'),'utf8'),{loader:'jsx'}).code;
}finally{globalThis.Uint8Array=nativeUint;}

function loadGeneral(mode='off'){
  window.localStorage.clear();
  delete window.VellumGeneral;
  Function(generalSource)();
  window.VellumGeneral.publish({...window.VellumGeneral.DEFAULTS,notification_mode:mode});
  return window.VellumGeneral;
}

function loadToasts(){
  delete window.VellumNotify;
  new Function('React','ReactDOM','window',toastCode)(React,{createPortal:()=>null},window);
  return window.VellumNotify;
}

function mockAudio(){
  const contexts=[];
  class MockAudioContext{
    constructor(){
      this.state='suspended';
      this.currentTime=0;
      this.destination={};
      this.oscillators=[];
      contexts.push(this);
    }
    resume(){this.state='running';return Promise.resolve();}
    createOscillator(){
      const frequency=[];
      const oscillator={type:'',frequency:{setValueAtTime:(value,at)=>frequency.push({value,at})},connect:vi.fn(),start:vi.fn(),stop:vi.fn(),frequencyValues:frequency};
      this.oscillators.push(oscillator);
      return oscillator;
    }
    createGain(){return {gain:{setValueAtTime:vi.fn(),exponentialRampToValueAtTime:vi.fn()},connect:vi.fn()};}
  }
  window.AudioContext=MockAudioContext;
  return contexts;
}

beforeEach(()=>{
  window.localStorage.clear();
  delete window.VellumGeneral;
  delete window.VellumNotify;
  delete window.VellumDesktop;
  delete window.AudioContext;
  delete window.webkitAudioContext;
});

afterEach(()=>{
  delete window.VellumGeneral;
  delete window.VellumNotify;
  delete window.VellumDesktop;
  delete window.AudioContext;
  delete window.webkitAudioContext;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('notification sound unlocks on a gesture, dedupes rapid notices and respects quiet modes',()=>{
  const contexts=mockAudio();
  const general=loadGeneral('notifications-and-sound');
  const notify=loadToasts();

  // Nothing is created or played before a user gesture.
  notify.push({title:'Before gesture',kind:'done',native:'never'});
  expect(contexts).toHaveLength(0);

  document.dispatchEvent(new Event('pointerdown'));
  expect(contexts).toHaveLength(1);
  expect(contexts[0].state).toBe('running');
  expect(contexts[0].oscillators).toHaveLength(0);

  notify.push({title:'Finished',kind:'done',native:'never'});
  expect(contexts[0].oscillators).toHaveLength(2);
  expect(contexts[0].oscillators.map(item=>item.frequencyValues[0].value)).toEqual([660,880]);
  expect(contexts[0].oscillators.every(item=>item.start.mock.calls.length===1&&item.stop.mock.calls.length===1)).toBe(true);

  // A notice arriving before the chime finishes stays quiet.
  notify.push({title:'Finished again',kind:'done',native:'never'});
  expect(contexts[0].oscillators).toHaveLength(2);

  contexts[0].currentTime=1;
  contexts[0].state='suspended';
  notify.push({title:'Audio suspended',kind:'done',native:'never'});
  expect(contexts[0].oscillators).toHaveLength(2);
  contexts[0].state='running';
  notify.push({title:'Explicitly quiet',kind:'done',native:'never',silent:true});
  expect(contexts[0].oscillators).toHaveLength(2);

  contexts[0].currentTime=2;
  notify.push({title:'Chime over',kind:'done',native:'never'});
  expect(contexts[0].oscillators).toHaveLength(4);

  contexts[0].currentTime=3;
  general.publish({...general.DEFAULTS,notification_mode:'notifications'});
  notify.push({title:'No sound mode',kind:'done',native:'never'});
  expect(contexts[0].oscillators).toHaveLength(4);

  contexts[0].currentTime=4;
  general.publish({...general.DEFAULTS,notification_mode:'sound'});
  notify.push({title:'Sound only',kind:'done',native:'never'});
  expect(contexts[0].oscillators).toHaveLength(6);
});

test('unlock listeners attach only while a sound mode is enabled',()=>{
  const contexts=mockAudio();
  const add=vi.spyOn(document,'addEventListener'),remove=vi.spyOn(document,'removeEventListener');
  const general=loadGeneral('notifications');
  loadToasts();
  expect(add.mock.calls.some(([type])=>type==='pointerdown')).toBe(false);
  expect(add.mock.calls.some(([type])=>type==='keydown')).toBe(false);

  general.publish({...general.DEFAULTS,notification_mode:'sound'});
  expect(add.mock.calls.filter(([type])=>type==='pointerdown'||type==='keydown')).toHaveLength(2);
  document.dispatchEvent(new Event('keydown'));
  expect(contexts).toHaveLength(1);

  general.publish({...general.DEFAULTS,notification_mode:'off'});
  expect(remove.mock.calls.filter(([type])=>type==='pointerdown'||type==='keydown')).toHaveLength(2);
});

test('desktop notifications stay silent so the app chime is not doubled',async()=>{
  const contexts=mockAudio();
  const show=vi.fn(async()=>{});
  window.VellumDesktop={notifications:{show}};
  loadGeneral('notifications-and-sound');
  const notify=loadToasts();
  document.dispatchEvent(new Event('pointerdown'));
  notify.push({title:'Finished',body:'All done',target:'chat:1',kind:'done',native:'always'});
  expect(show).toHaveBeenCalledWith({title:'Finished',body:'All done',target:'chat:1',silent:true});
  expect(contexts[0].oscillators).toHaveLength(2);

  // Notifications-only shows the same silent native notice and no chime.
  window.VellumGeneral.publish({...window.VellumGeneral.DEFAULTS,notification_mode:'notifications'});
  contexts[0].currentTime=1;
  notify.push({title:'Next',kind:'done',native:'always'});
  expect(show).toHaveBeenLastCalledWith({title:'Next',body:'',target:'',silent:true});
  expect(contexts[0].oscillators).toHaveLength(2);
});

test('web notifications are silent and the app plays the chime',()=>{
  const contexts=mockAudio();
  const shown=[];
  class MockNotification{
    static permission='granted';
    constructor(title,options){shown.push({title,options});this.onclick=null;}
  }
  vi.stubGlobal('Notification',MockNotification);
  loadGeneral('notifications-and-sound');
  const notify=loadToasts();
  document.dispatchEvent(new Event('pointerdown'));
  notify.push({title:'Finished',kind:'done',native:'always'});
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({title:'Finished',options:{silent:true}});
  expect(contexts[0].oscillators).toHaveLength(2);
});

test('notifications are suppressed for the session currently open in focus, but still fire for other sessions',()=>{
  vi.spyOn(document,'hasFocus').mockReturnValue(true);
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
  loadGeneral('notifications-and-sound');
  const notify=loadToasts();
  notify.setActiveTarget('chat:c-active');
  // Same session while focused -> suppressed (returns null).
  expect(notify.push({title:'Finished same session',kind:'done',target:'chat:c-active',native:'never'})).toBeNull();
  // Different session -> still notifies.
  expect(notify.push({title:'Finished other session',kind:'done',target:'chat:c-other',native:'never'})).not.toBeNull();
  // Same session while window is unfocused/away -> still notifies.
  document.hasFocus.mockReturnValue(false);
  expect(notify.push({title:'Finished while away',kind:'done',target:'chat:c-active',native:'never'})).not.toBeNull();
});
