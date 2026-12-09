import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';

const require=createRequire(import.meta.url),rootPath=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const original=globalThis.Uint8Array;let code;
try{
  globalThis.Uint8Array=new TextEncoder().encode('').constructor;
  code=createRequire(require.resolve('vite'))('esbuild').transformSync(readFileSync(resolve(rootPath,'design/Velllum/uploads/components/navigation-shell.jsx'),'utf8'),{loader:'jsx'}).code;
}finally{globalThis.Uint8Array=original;}

let host,root,onDrop;
beforeEach(async()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;window.React=React;window.VellumUI={};
  new Function('React',code)(React);
  host=document.createElement('div');document.body.append(host);root=createRoot(host);onDrop=vi.fn();
  function Harness(){
    const drag=window.VellumUI.useSidebarDrag({onDrop});
    const row=(id,zone)=>React.createElement('div',{key:id,id,'data-drag-chat':id,onPointerDown:event=>drag.start(event,{kind:'chat',id,fromZone:zone})},id);
    return React.createElement('div',{className:'sb-scroll',id:'scroll'},
      React.createElement('div',{id:'head','data-drop-project':'p1'}),
      React.createElement('section',{id:'recents','data-drop-zone':'recents'},row('a','recents'),row('b','recents'),row('c','recents')));
  }
  await act(async()=>root.render(React.createElement(Harness)));
  const boxes={scroll:[0,400],head:[0,30],recents:[50,200],a:[60,90],b:[90,120],c:[120,150]};
  for(const [id,[top,bottom]] of Object.entries(boxes))document.getElementById(id).getBoundingClientRect=()=>({left:0,right:200,width:200,top,bottom,height:bottom-top});
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const fire=(type,node,x,y)=>act(async()=>{node.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,button:0,clientX:x,clientY:y}));});

test('manual order keeps saved places and puts new chats on top',()=>{
  const {applySidebarOrder,moveInSidebarOrder}=window.VellumUI;
  expect(applySidebarOrder([{id:'new'},{id:'a'},{id:'b'}],['b','a']).map(item=>item.id)).toEqual(['new','b','a']);
  expect(moveInSidebarOrder(['a','b','c'],'c','a',null)).toEqual(['c','a','b']);
  expect(moveInSidebarOrder(['a','b','c'],'a',null,'c')).toEqual(['b','c','a']);
  expect(moveInSidebarOrder(['a'],'x','a',null)).toEqual(['x','a']);
});
test('dropping a row reports where it landed',async()=>{
  await fire('pointerdown',document.getElementById('c'),50,135);
  await fire('pointermove',document,50,62);
  expect(document.querySelector('.sb-drag-ghost')).toBeTruthy();
  await fire('pointerup',document,50,62);
  expect(onDrop).toHaveBeenCalledWith(expect.objectContaining({id:'c',fromZone:'recents',zone:'recents',beforeId:'a'}));
  expect(document.querySelector('.sb-drag-ghost')).toBeNull();
});
test('dropping on a project row moves the chat into it, and Escape cancels',async()=>{
  await fire('pointerdown',document.getElementById('a'),50,75);
  await fire('pointermove',document,50,15);
  await fire('pointerup',document,50,15);
  expect(onDrop).toHaveBeenCalledWith(expect.objectContaining({id:'a',zone:'project:p1',onHeader:true}));
  onDrop.mockClear();
  await fire('pointerdown',document.getElementById('a'),50,75);
  await fire('pointermove',document,50,130);
  await act(async()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));
  await fire('pointerup',document,50,130);
  expect(onDrop).not.toHaveBeenCalled();
});
test('a plain click is not a drag',async()=>{
  await fire('pointerdown',document.getElementById('a'),50,75);
  await fire('pointerup',document,51,75);
  expect(onDrop).not.toHaveBeenCalled();
});
