const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createDesktopHost}=require('../electron/host.cjs');
const {workspaceURL}=require('../electron/policy.cjs');

function fixture({openExternal,onWorkspaceClose}={}){
  const instances=[],prompts=[],external=[],workspace=workspaceURL();let invoke;
  class Window extends EventEmitter{
    constructor(options){
      super();this.options=options;this.destroyed=false;this.focused=0;instances.push(this);
      this.webContents=new EventEmitter();
      Object.assign(this.webContents,{id:instances.length,getURL:()=>this.url,
        setWindowOpenHandler:fn=>this.openHandler=fn,
        session:{setPermissionCheckHandler:fn=>this.check=fn,setPermissionRequestHandler:fn=>this.permission=fn}});
      this.webContents.mainFrame={url:workspace};
    }
    isDestroyed(){return this.destroyed;}
    isMinimized(){return false;}
    show(){}
    focus(){this.focused++;}
    loadURL(url){this.url=url;return Promise.resolve();}
    close(){this.destroyed=true;this.emit('closed');}
    destroy(){this.close();}
  }
  const host=createDesktopHost({BrowserWindow:Window,ipcMain:{handle(channel,fn){if(channel==='vellum:desktop')invoke=fn;}},screen:{},
    dialog:{showMessageBox(_window,options){prompts.push(options);return Promise.resolve({response:0});}},shell:{openExternal(url){external.push(url);return openExternal?openExternal(url):Promise.resolve();}}},
    {workspace,showWindows:true,onWorkspaceClose});
  const owner=host.openWorkspace();
  return {host,owner,instances,prompts,external,workspace,invoke:(command,args)=>invoke({sender:owner.webContents,senderFrame:owner.webContents.mainFrame},command,args)};
}

test('closing the workspace invokes its lifecycle owner after removing the window',()=>{
  let closed=0;
  const f=fixture({onWorkspaceClose:()=>{closed++;assert.equal(f.host.windows.has('workspace'),false);}});
  f.host.openControls().close();
  assert.equal(closed,0);
  f.owner.close();
  assert.equal(closed,1);
});

for(const provider of ['youtube','github','linear','slack','airtable','notion','firecrawl','apify','exa','tavily','supabase','district','zomato','swiggy','vercel','clickup','asana','hubspot'])test(provider+' OAuth opens the system browser without embedded auth content',async()=>{
  const f=fixture();
  const url='http://127.0.0.1:8000/api/plugins/'+provider+'/oauth/open?flow_id='+'a'.repeat(43);
  assert.deepEqual(f.owner.openHandler({url}),{action:'deny'});
  await Promise.resolve();
  assert.equal(f.instances.length,1);assert.equal(f.prompts.length,0);
  assert.deepEqual(f.external,[url]);
  f.owner.openHandler({url});assert.equal(f.external.length,1);
  f.owner.close();
});

test('explicit sign-in IPC waits for the system browser and reports launch failures',async()=>{
  let resolve;
  const f=fixture({openExternal:()=>new Promise(done=>{resolve=done;})});
  const url='http://127.0.0.1:8000/api/plugins/swiggy/oauth/open?flow_id='+'a'.repeat(43);
  let settled=false;
  const pending=f.invoke('open_plugin_oauth',{url}).then(value=>{settled=true;return value;});
  await Promise.resolve();assert.equal(settled,false);assert.deepEqual(f.external,[url]);
  resolve();assert.deepEqual(await pending,{opened:true});f.owner.close();
  const broken=fixture({openExternal:()=>Promise.reject(new Error('OS launch failed'))});
  await assert.rejects(broken.invoke('open_plugin_oauth',{url}),/Could not open your default browser/);
  broken.owner.close();
});

test('sign-in IPC rejects arbitrary links and unregistered flow entries',async()=>{
  const f=fixture();
  for(const url of ['https://example.test','http://127.0.0.1:8000/api/plugins/github/oauth/open?flow_id=short']){
    await assert.rejects(f.invoke('open_plugin_oauth',{url}));
  }
  assert.deepEqual(f.external,[]);f.owner.close();
});

test('a browser sign-in that returns to this computer brings Vellum back',async t=>{
  const real=globalThis.fetch,asked=[];let returned=false;
  t.after(()=>{globalThis.fetch=real;});
  t.mock.timers.enable({apis:['setTimeout']});
  globalThis.fetch=async url=>{asked.push(String(url));return {ok:true,json:async()=>({returned})};};
  const settle=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
  for(const auth of ['https://accounts.google.com/o/oauth2/v2/auth','https://accounts.spotify.com/authorize','https://twitter.com/i/oauth2/authorize']){
    returned=false;asked.length=0;
    const f=fixture(),url=auth+'?state='+'s'.repeat(43)+'&redirect_uri='+encodeURIComponent('http://127.0.0.1:8000/callback');
    f.owner.setAlwaysOnTop=()=>{};
    f.owner.openHandler({url});assert.deepEqual(f.external,[url]);
    t.mock.timers.tick(1500);await settle();assert.equal(f.owner.focused,0);
    returned=true;t.mock.timers.tick(1500);await settle();
    assert.equal(f.owner.focused,1);assert.equal(asked.length,2);
    assert.ok(asked.every(value=>!value.includes('sss')));
    t.mock.timers.tick(5000);await settle();assert.equal(asked.length,2);f.owner.close();
  }
  asked.length=0;
  const f=fixture();
  f.owner.openHandler({url:'https://example.com/?state='+'s'.repeat(43)+'&redirect_uri='+encodeURIComponent('https://example.com/cb')});
  t.mock.timers.tick(5000);await settle();assert.deepEqual(asked,[]);f.owner.close();
});

test('arbitrary origins, extra parameters and ambiguous flow IDs cannot create auth children',()=>{
  const f=fixture(),id='a'.repeat(43);
  for(const url of [
    'https://example.test/api/plugins/github/oauth/open?flow_id='+id,
    'http://127.0.0.1:8000/unrelated?flow_id='+id,
    'http://127.0.0.1:8000/api/plugins/github/oauth/open?flow_id=short',
    'http://127.0.0.1:8000/api/plugins/github/oauth/open?flow_id='+id+'&next=https://example.test',
    'http://127.0.0.1:8000/api/plugins/github/oauth/open?flow_id='+id+'&flow_id='+id,
  ])assert.deepEqual(f.owner.openHandler({url}),{action:'deny'});
  assert.equal(f.instances.length,1);
});


test('external authorization is restricted to an exact local flow entry',()=>{
  const f=fixture(),id='a'.repeat(43);
  for(const url of [
    'http://127.0.0.1:8001/api/plugins/slack/oauth/open?flow_id='+id,
    'http://user:pass@127.0.0.1:8000/api/plugins/linear/oauth/open?flow_id='+id,
    'http://127.0.0.1:8000/api/plugins/linear/oauth/open?flow_id='+id+'#extra',
  ])f.owner.openHandler({url});
  assert.deepEqual(f.external,[]);assert.equal(f.instances.length,1);
});

test('a clicked web link opens in the default browser without a prompt',()=>{
  const f=fixture();
  f.owner.openHandler({url:'https://github.com/NodeOps-app/createos-sandbox'});
  f.owner.openHandler({url:'http://localhost:8000/api/anything'});
  f.owner.openHandler({url:'https://user:pw@example.com/'});
  assert.deepEqual(f.external,['https://github.com/NodeOps-app/createos-sandbox']);
  assert.equal(f.prompts.length,0);
});
