import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

const html=readFileSync(resolve('../design/Velllum/uploads/Vellum Default Re-designed.html'),'utf8');
const source=html.slice(html.indexOf('const YouTubeConnectModal ='),html.indexOf('const SRC_DOMAINS ='))+'\nreturn YouTubeConnectModal;';
const compiled=execFileSync(process.execPath,['-e',`
  const {createRequire}=require('node:module');
  const esbuild=createRequire(require.resolve('vite'))('esbuild');
  process.stdout.write(esbuild.transformSync(process.argv[1],{loader:'jsx'}).code);
`,source],{encoding:'utf8'});
let root,container;
const open=async(status,props={},api={})=>{
  const youtube={status:vi.fn(async()=>status),oauthStatus:vi.fn(async()=>({status:'pending'})),
    historyStatus:vi.fn(async()=>({status:'ready',config:{url:'https://www.youtube.com/feed/history',timezone:'UTC'},records:661,message:'Saved'})),...api};
  const icon=()=>React.createElement('span');
  const Modal=Function('React','useState','useEffect','YouTubeAPI','YTLogo','IcX',compiled)(React,React.useState,React.useEffect,youtube,icon,icon);
  const given={onClose:vi.fn(),onConnected:vi.fn(),onDisconnect:vi.fn(),onOpenHistory:vi.fn(),onAction:vi.fn(async()=>({status:'applied'})),...props};
  await act(async()=>root.render(React.createElement(Modal,given)));
  return {youtube,...given};
};
const button=text=>[...container.querySelectorAll('button')].find(item=>item.textContent===text);
beforeEach(()=>{globalThis.IS_REACT_ACT_ENVIRONMENT=true;vi.useFakeTimers();container=document.createElement('div');document.body.append(container);root=createRoot(container);});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();delete window.VellumDesktop;});

test('a connected account shows two short rows and one main button',async()=>{
  const {onClose}=await open({connected:true,configured:true,channel_title:'Ana'});
  expect(container.textContent).toContain('Connected as Ana');
  expect(container.textContent).toContain('661 videos saved');
  expect([...container.querySelectorAll('.ytc-btn')].map(item=>item.textContent)).toEqual(['Done']);
  button('Done').click();
  expect(onClose).toHaveBeenCalled();
});

test('a rejected Google grant asks to reconnect',async()=>{
  await open({connected:true,configured:true,authorization_required:true,channel_title:'Ana'});
  expect(container.querySelector('[role="alert"]').textContent).toContain('sign in again');
  expect(button('Reconnect with Google')).toBeTruthy();
});

test('history that needs a sign-in offers to open YouTube in Vellum',async()=>{
  const {onOpenHistory}=await open({connected:true,configured:true},{},{historyStatus:vi.fn(async()=>({status:'sign_in_required',config:{url:'https://www.youtube.com/feed/history'},records:5}))});
  button('Sign in').click();
  expect(onOpenHistory).toHaveBeenCalledWith('https://www.youtube.com/feed/history');
});

const started=async action=>action==='youtube.connection.start'
  ? {status:'applied',result:{connection:{open_url:'http://127.0.0.1:8000/api/plugins/youtube/oauth/open?flow_id='+'a'.repeat(43)}}}
  : {status:'applied'};

test('finishing the Google sign-in continues in Vellum without a click',async()=>{
  window.VellumDesktop={runtime:'electron',invoke:vi.fn(async()=>({opened:true}))};
  const {youtube,onConnected,onAction}=await open({connected:false,configured:true},{onAction:vi.fn(started)});
  await act(async()=>{button('Continue with Google').click();await vi.advanceTimersByTimeAsync(1600);});
  expect(window.VellumDesktop.invoke).toHaveBeenCalledWith('open_plugin_oauth',expect.anything());
  expect(container.textContent).toContain('Waiting for Google');
  expect(onConnected).not.toHaveBeenCalled();
  youtube.oauthStatus.mockResolvedValue({status:'complete'});
  await act(async()=>vi.advanceTimersByTimeAsync(1600));
  expect(onConnected).toHaveBeenCalledTimes(1);
  expect(onAction).toHaveBeenCalledWith('youtube.sync',expect.anything(),expect.anything());
});

test('a refused Google sign-in says so and can be tried again',async()=>{
  window.VellumDesktop={runtime:'electron',invoke:vi.fn(async()=>({opened:true}))};
  await open({connected:false,configured:true},{onAction:vi.fn(started)},{oauthStatus:vi.fn(async()=>({status:'failed'}))});
  await act(async()=>{button('Continue with Google').click();await vi.advanceTimersByTimeAsync(1600);});
  expect(container.querySelector('[role="alert"]').textContent).toContain('did not finish');
  expect(button('Continue with Google')).toBeTruthy();
});
