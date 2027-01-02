import {beforeEach,afterEach,describe,expect,test,vi} from 'vitest';
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

// The page is a plain script in the app: compile its JSX and run it against this window.
const compiled=execFileSync(process.execPath,['-e',`
  const {createRequire}=require('node:module');
  const esbuild=createRequire(require.resolve('vite'))('esbuild');
  process.stdout.write(esbuild.transformSync(require('node:fs').readFileSync(process.argv[1],'utf8'),{loader:'jsx'}).code);
`,resolve('../design/Velllum/uploads/components/providers-settings.jsx')],{encoding:'utf8'});

const provider=(id,more={})=>({id,driver:id,driver_name:id,name:id==='claude'?'Claude':'Codex',icon:id==='claude'?'claude-color.svg':'openai.svg',accent:'',enabled:true,default:true,installed:true,version:'2.0.0',latest:'',update_available:false,
  status:'ready',message:'',auth:{status:'authenticated',email:'me@example.com',label:'Pro'},can_sign_in:true,can_sign_out:true,install_command:'',docs:'',usage_access:true,vellum_tools:true,usage:[],config:{},fields:[],env:[],
  models:[{id:`cli/${id}/big`,slug:'big',name:'Big',efforts:[],hidden:false,favorite:false}],checked_at:1,...more});
let host,root,view,dispatch;
const flush=()=>act(async()=>{await new Promise(done=>setTimeout(done,0));});
const button=name=>[...document.querySelectorAll('button')].find(item=>item.textContent.trim()===name || item.getAttribute('aria-label')===name);
const open=async()=>{await act(async()=>root.render(React.createElement(window.VellumUI.ProvidersSettings.Page)));await flush();};

beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  view={device:{name:'LAPTOP-1',kind:'laptop'},instances:[provider('claude',{status:'warning',auth:{status:'unauthenticated',email:'',label:''},can_sign_out:false,models:[]}),provider('codex')],
    drivers:[{id:'codex',name:'Codex',icon:'openai.svg',badge:'',more:false,fields:[],next_id:'codex_2'},{id:'acp',name:'ACP agent',icon:'',badge:'',more:true,fields:[],next_id:'agent'}],health_interval:300,checked_at:1};
  dispatch=vi.fn(async()=>({status:'applied',message:'Done.',result:{}}));
  window.VellumApi={providers:{view:vi.fn(async()=>view),registry:vi.fn(async()=>({agents:[],source:'',error:''})),setSecret:vi.fn(),submitAuthCallback:vi.fn(async()=>({})),usage:vi.fn(async()=>({ok:true,windows:[]}))},appActions:{dispatch,confirm:vi.fn(async()=>({status:'applied',message:'Done.',result:{}})),cancel:vi.fn(async()=>({}))}};
  Function('React','window',compiled)(React,window);
  host=document.body.appendChild(document.createElement('div'));root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());document.body.replaceChildren();});

describe('Settings, Providers',()=>{
  test('names this computer and says who is signed in',async()=>{
    await open();
    expect(host.textContent).toContain('LAPTOP-1');
    const rows=[...host.querySelectorAll('[role="option"]')].map(row=>row.textContent);
    expect(rows[0]).toContain('Not signed in');
    expect(rows[1]).toContain('Authenticated · Pro');
  });
  test('turning one off and signing in are App Actions',async()=>{
    await open();
    await act(async()=>button('Use Codex').click());await flush();
    expect(dispatch).toHaveBeenCalledWith({action_id:'providers.update',arguments:{provider:'codex',enabled:false}},{source:'ui'});
    await act(async()=>button('Sign in').click());await flush();
    expect(dispatch).toHaveBeenCalledWith({action_id:'providers.sign_in',arguments:{provider:'claude'}},{source:'ui'});
  });
  test('signing out waits for a yes',async()=>{
    dispatch.mockImplementation(async()=>({status:'confirmation_required',message:'Sign out of Codex on this computer?',confirmation:{token:'bound'}}));
    await open();
    await act(async()=>host.querySelectorAll('[role="option"]')[1].click());
    await act(async()=>button('Sign out').click());await flush();
    expect(document.body.textContent).toContain('Sign out of Codex on this computer?');
    expect(window.VellumApi.appActions.confirm).not.toHaveBeenCalled();
    await act(async()=>button('Cancel').click());await flush();
    expect(window.VellumApi.appActions.cancel).toHaveBeenCalledWith('bound',{source:'ui'});
    expect(window.VellumApi.appActions.confirm).not.toHaveBeenCalled();
  });
  test('a failed change is said on the page',async()=>{
    dispatch.mockImplementation(async()=>({status:'failed',message:'Codex couldn’t be updated.'}));
    await open();
    await act(async()=>button('Use Codex').click());await flush();
    expect(host.querySelector('[role="alert"]').textContent).toBe('Codex couldn’t be updated.');
  });
  test('antigravity shows download progress, retry install, and Google sign-in link',async()=>{
    view.instances=[provider('antigravity',{driver:'antigravity',driver_name:'Antigravity',name:'Antigravity',default:false,installed:false,status:'checking',
      auth:{status:'unknown',email:'',label:''},can_sign_in:false,can_sign_out:false,can_install:true,install_state:'downloading',install_progress:42,
      install_downloaded_mb:140.0,install_total_mb:333.0,models:[]})];
    await open();
    expect(host.textContent).toContain('Downloading… 42%');
    expect(host.textContent).toContain('140 / 333 MB');
    expect(host.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('42');

    view.instances=[provider('antigravity',{driver:'antigravity',driver_name:'Antigravity',name:'Antigravity',default:false,installed:false,status:'error',
      message:'Download interrupted.',auth:{status:'unknown',email:'',label:''},can_sign_in:false,can_sign_out:false,can_install:true,install_state:'failed',models:[]})];
    await act(async()=>root.render(React.createElement(window.VellumUI.ProvidersSettings.Page)));await flush();
    await act(async()=>button('Retry installation').click());await flush();
    expect(dispatch).toHaveBeenCalledWith({action_id:'providers.update_app',arguments:{provider:'antigravity'}},{source:'ui'});

    view.instances=[provider('antigravity',{driver:'antigravity',driver_name:'Antigravity',name:'Antigravity',default:false,installed:true,status:'warning',
      auth:{status:'unauthenticated',email:'',label:'Google account'},can_sign_in:true,can_sign_out:false,auth_url:'https://accounts.google.com/o/oauth2/v2/auth?state=1',
      fields:[{key:'auth_method',label:'Authentication',placeholder:'oauth-personal',options:[{id:'oauth-personal',label:'Google account'},{id:'oauth-business',label:'Gemini Enterprise'}]},
              {key:'gcp_project',label:'Google Cloud project',placeholder:'my-gcp-project'}],models:[]})];
    await act(async()=>root.render(React.createElement(window.VellumUI.ProvidersSettings.Page)));await flush();
    const link=[...host.querySelectorAll('a')].find(a=>a.textContent.includes('Open sign-in link'));
    expect(link?.getAttribute('href')).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=1');
    expect(host.querySelector('input[aria-label="Google Cloud project"]')).toBeNull();
    const select=host.querySelector('select[aria-label="Authentication"]');
    expect(select?.value).toBe('oauth-personal');
    const cbInput=host.querySelector('input[aria-label="Redirect URL or sign-in code"]');
    expect(cbInput).not.toBeNull();
    await act(async()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(cbInput,'code_123');
      cbInput.dispatchEvent(new Event('input',{bubbles:true}));
    });
    await act(async()=>button('Complete').click());await flush();
    expect(window.VellumApi.providers.submitAuthCallback).toHaveBeenCalledWith('antigravity','code_123');
  });
});

describe('the model picker',()=>{
  test('starred models come first and older ones wait, except the one in use',()=>{
    const {splitVisible}=window.VellumUI.ProvidersSettings;
    const models=[{id:'a'},{id:'old',legacy:true},{id:'older',legacy:true},{id:'b',favorite:true}];
    expect(splitVisible(models,'older').main.map(m=>m.id)).toEqual(['b','a','older']);
    expect(splitVisible(models,'older').rest.map(m=>m.id)).toEqual(['old']);
    expect(splitVisible([{id:'old',legacy:true}],'').main).toHaveLength(1);
  });
  test('efforts are the model’s own',()=>{
    expect(window.VellumUI.ProvidersSettings.effortChoices({efforts:[{id:'low'},{id:'xhigh'},{id:'odd'}]})).toEqual([['light','Low'],['extra high','Extra High']]);
    expect(window.VellumUI.ProvidersSettings.effortChoices(undefined)).toEqual([]);
  });
  test('signing in from it refreshes the picker when it worked',async()=>{
    vi.useFakeTimers();
    const changed=vi.fn();window.addEventListener('vellum:model-provider-changed',changed);
    try{
      await window.VellumUI.ProvidersSettings.signIn('claude');
      await vi.advanceTimersByTimeAsync(7000);
      expect(changed).not.toHaveBeenCalled();
      view.instances[0].auth.status='authenticated';
      await vi.advanceTimersByTimeAsync(5000);
      expect(changed).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(20000);
      expect(changed).toHaveBeenCalledTimes(1);
    }finally{window.removeEventListener('vellum:model-provider-changed',changed);vi.useRealTimers();}
  });
});
