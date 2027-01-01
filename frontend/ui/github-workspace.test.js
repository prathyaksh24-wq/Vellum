import React,{act} from 'react';
import ReactDOM,{createRoot} from 'react-dom/client';
import {createPortal} from 'react-dom';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';

const require=createRequire(import.meta.url),here=dirname(fileURLToPath(import.meta.url));
const read=name=>readFileSync(resolve(here,'../../design/Velllum/uploads/components',name),'utf8');
const original=globalThis.Uint8Array;let code,cardCode;
try{globalThis.Uint8Array=new TextEncoder().encode('').constructor;const build=name=>createRequire(require.resolve('vite'))('esbuild').transformSync(read(name),{loader:'jsx'}).code;code=build('github-workspace.jsx');cardCode=build('github-details.jsx');}finally{globalThis.Uint8Array=original;}

const pull={kind:'pull',repo:'me/app',number:7,title:'Fix the sum',url:'https://github.com/me/app/pull/7',state:'open',author:'me',created_at:'2026-12-01T00:00:00Z',updated_at:'2026-12-01T00:00:00Z',comments:0,labels:[],additions:1,deletions:1,head:'fix-sum',base:'main',checks:'failing',conflict:false,review:'',avatar:'',people:[],group:'authored'};
const project={path:'C:/code/app',name:'app',repo:'me/app',project_ids:[],error:''};
const card={machine:'Laptop',link:null,folder:'C:/code/app',home:'C:/code/app',name:'app',worktree:false,repo:'me/app',remote:true,commits:true,branch:'fix-sum',default_branch:'main',ahead:0,behind:0,upstream:true,changes:2,additions:16,deletions:8,compared:'',pull:null,editors:[{id:'files',name:'File Explorer'},{id:'code',name:'VS Code'}],scripts:[],error:''};
const detail={...pull,body:'Why <!-- hidden --> it matters',viewer:'me',can_update:true,can_merge:true,fork:false,head_sha:'abcdef1234567',changed_files:1,commits:1,mergeable:'yes',merge_state:'clean',merge_methods:['squash'],reviewers:[],assignees:[],threads:[],timeline:[],
  check_list:[{id:'1',name:'tests',group:'CI',state:'failing',detail:'',url:'',job_id:5,run_id:4,seconds:65},{id:'2',name:'lint',group:'CI',state:'passed',detail:'',url:'',job_id:6,run_id:4,seconds:3}]};
let host,root,github,actions,chats;
const settle=()=>act(async()=>{await new Promise(done=>setTimeout(done,20));});
const button=(name,at=document)=>[...at.querySelectorAll('button')].find(node=>node.textContent===name);
const click=async node=>{expect(node).toBeTruthy();await act(async()=>node.click());await settle();};
const show=async element=>{await act(async()=>root.render(element));await settle();};
beforeEach(()=>{
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;Element.prototype.scrollIntoView=()=>{};try{localStorage.clear();}catch{}
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  github={items:vi.fn(async()=>({items:[pull],total:1,next_cursor:''})),repositories:vi.fn(async()=>({repositories:['me/app']})),pull:vi.fn(async()=>detail),files:vi.fn(async()=>({files:[{path:'src/sum.py',previous_path:'',status:'modified',additions:1,deletions:1,patch:'@@ -1,2 +1,2 @@ def add\n def add(a, b):\n-    return a - b\n+    return a + b',note:''}],truncated:false})),
    links:vi.fn(async()=>({links:[]})),prompt:vi.fn(async()=>({prompt:'Fix the failing checks'})),log:vi.fn(async()=>({text:'1 failed',truncated:false})),chat:vi.fn(),projects:vi.fn(async()=>({projects:[project],machine:'Laptop',new_root:'C:/Vellum Projects'})),folders:vi.fn(async path=>({path:path||'C:/Users/me',parent:'C:/Users',exists:true,broad:!path,git:false,folders:[{name:'app',path:'C:/Users/me/app',git:true}]})),details:vi.fn(async()=>card),changed:vi.fn(async()=>({files:[{path:'sum.py',status:'modified'},{path:'.env',status:'added',secret:true}]})),branchMenu:vi.fn(async()=>({branches:['fix-sum','main','other'],default_branch:'main',current:'fix-sum',worktrees:[{path:'C:/code/app',branch:'fix-sum',name:'app',main:true},{path:'C:/w/task',branch:'task',name:'task',main:false,changes:0}]})),diff:vi.fn(async()=>({files:[]})),found:vi.fn(async()=>({found:[]})),claim:vi.fn(async()=>({events:[]})),chatPulls:vi.fn(async()=>({pulls:[]}))};
  actions={dispatch:vi.fn(async()=>({status:'applied',message:'Done',result:{worktree:{path:'C:/w/pr-7',branch:'fix-sum',base:'main',repo:'me/app'}}})),confirm:vi.fn(async()=>({status:'applied',message:'Merged',result:{}})),cancel:vi.fn(async()=>({status:'cancelled'}))};
  chats={newId:()=>'new-chat',hasChat:()=>false,busyChats:()=>[],openChat:vi.fn(),send:vi.fn(async()=>{}),expect:vi.fn(),checkNow:vi.fn(),toast:vi.fn(),openPlugins:vi.fn(),makeProject:vi.fn(async()=>{}),runScript:vi.fn(),autoFix:vi.fn(async()=>{})};
  window.VellumApi={github,appActions:actions};window.VellumUI={AnswerMarkdown:({text})=>React.createElement('p',null,text),AppIcon:()=>null};
  window.React=React;
  new Function('window',read('github-diff.js'))(window);
  for(const script of [code,cardCode])new Function('React','ReactDOM','window',script)(React,{...ReactDOM,createPortal},window);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.useRealTimers();});
const page=kind=>show(React.createElement(window.VellumUI.GitHubPage,{host:chats,kind}));
const open=async()=>{await page('pull');await click(host.querySelector('.gh-item'));};
const details=more=>show(React.createElement(window.VellumUI.ChatDetails,{chat:{id:'c',messages:[]},host:chats,onPin(){},onOpen:chats.open=vi.fn(),onClose(){},...more}));
const named=(name,at=document)=>at.querySelector('[aria-label="'+name+'"]');
const option=name=>[...document.querySelectorAll('.gh-option')].find(node=>node.textContent.startsWith(name));
const type=async(node,value)=>{await act(async()=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));});await act(async()=>{await new Promise(done=>setTimeout(done,200));});};
const sent=()=>actions.dispatch.mock.calls.map(call=>call[0]);

test('with no projects the page is empty and offers the four ways to add one',async()=>{
  github.projects.mockResolvedValue({projects:[],machine:'Laptop',new_root:'C:/Vellum Projects'});
  await page('pull');expect(host.textContent).toContain('No repositories yet');expect(github.items).not.toHaveBeenCalled();
  await click(button('Add folder'));
  expect([...document.querySelectorAll('.gh-palette-rows span')].map(node=>node.firstChild.textContent)).toEqual(['New folder','Local folder','Git URL','GitHub repository']);
});
test('a new project is made from its name and joins the folder list, without a Vellum Project',async()=>{
  github.projects.mockResolvedValue({projects:[],machine:'Laptop',new_root:'C:/Vellum Projects'});actions.dispatch.mockResolvedValue({status:'applied',message:'',result:{path:'C:/Vellum Projects/demo'}});
  const folders=vi.fn();window.addEventListener('vellum:folders-changed',folders);
  await page('pull');await click(button('Add folder'));await click(document.querySelector('.gh-palette-rows button'));
  await type(document.querySelector('.gh-palette input'),'demo');await click(button('Create'));
  expect(sent()[0]).toMatchObject({action_id:'github.repository.add',arguments:{name:'demo'}});expect(chats.makeProject).not.toHaveBeenCalled();expect(folders).toHaveBeenCalled();expect(document.querySelector('.gh-palette')).toBeNull();
});
test("the whole home folder can't be added, a folder inside it can",async()=>{
  await page('pull');await click(named('Repositories'));await click(option('Add folder'));await click([...document.querySelectorAll('.gh-palette-rows button')][1]);await settle();
  await type(document.querySelector('.gh-palette input'),'C:/Users/me/app');expect(button('Use folder').disabled).toBe(false);
  github.folders.mockResolvedValue({path:'C:/Users/me',parent:'C:/Users',exists:true,broad:true,git:false,folders:[]});
  await type(document.querySelector('.gh-palette input'),'C:/Users/me');expect(button('Use folder').disabled).toBe(true);
});
test('the list shows your own pull requests under Authored, and filters ask GitHub again',async()=>{
  await page('pull');const row=host.querySelector('.gh-item').textContent;
  expect(host.querySelector('.gh-group h2').textContent).toBe('Authored1');for(const part of ['#7','Fix the sum','me/app','+1','−1'])expect(row).toContain(part);
  await click(named('Filters'));await click(button('Merged'));
  expect(github.items.mock.lastCall[0]).toMatchObject({kind:'pull',state:'merged'});
});
test('the panel button waits for a selection, then hides and shows it',async()=>{
  await page('pull');expect(named('Show a pull request').disabled).toBe(true);await click(host.querySelector('.gh-item'));expect(host.querySelector('.gh-detail')).toBeTruthy();
  await click(named('Hide a pull request'));expect(host.querySelector('.gh-detail')).toBeNull();await click(named('Show a pull request'));expect(host.querySelector('.gh-detail')).toBeTruthy();
});

test('the next git step follows the state of the folder',()=>{
  const next=more=>window.VellumUI.gitSteps({...card,...more}).primary.label,open={state:'open'};
  expect(next({})).toBe('Commit, push & PR');expect(next({pull:open})).toBe('Commit & push');expect(next({repo:'',remote:false})).toBe('Commit');
  expect(next({changes:0,ahead:1})).toBe('Push & create PR');expect(next({changes:0,ahead:1,pull:open})).toBe('Push');expect(next({changes:0,pull:open})).toBe('View PR');
  expect(next({changes:0,behind:2})).toBe('Pull');expect(next({changes:0,branch:'main',ahead:1})).toBe('Push');expect(next({changes:0,remote:false,repo:''})).toBe('Publish repository…');
  expect(next({changes:0})).toBe('Nothing to commit');
});
test('committing leaves out a file that may hold a secret, and confirms once',async()=>{
  actions.dispatch.mockResolvedValue({status:'confirmation_required',message:'Commit and push?',confirmation:{token:'t'}});actions.confirm.mockResolvedValue({status:'applied',message:'Pushed.',result:{}});
  await details();expect(host.textContent).toContain('Laptop');expect(host.textContent).toContain('Uncommitted');
  await click(button('Commit, push & PR'));
  const menu=document.querySelector('.gh-pop');expect(menu).toBeTruthy();
  expect([...menu.querySelectorAll('.gh-option')].map(node=>node.textContent)).toEqual(['Commit','Commit & push','Commit, push & PR','Pull']);
  expect(document.querySelector('.gh-work-dialog')).toBeNull();
  await click(option('Commit, push & PR'));await click(document.querySelector('.gh-pick-all input'));await click(document.querySelector('.gh-pick-all input'));
  await click(button('Commit, push & PR',document.querySelector('.gh-work-dialog')));
  expect(sent()[0].arguments).toMatchObject({commit:true,push:true,pull_request:true,files:['sum.py'],new_branch:false,conversation_id:'c'});
  expect(actions.confirm).toHaveBeenCalledTimes(1);expect(document.querySelector('[role=alertdialog]')).toBeNull();expect(document.querySelector('.gh-work-dialog')).toBeNull();
});
test('a pull request from the default branch gets a branch of its own',async()=>{
  github.details.mockResolvedValue({...card,branch:'main'});await details();await click(button('Commit, push & PR'));await click(option('Commit, push & PR'));
  const dialog=document.querySelector('.gh-work-dialog');expect(dialog.textContent).toContain('needs its own branch');expect(button('Use a new branch',dialog)).toBeFalsy();
  await click(button('Commit, push & PR',dialog));expect(sent()[0].arguments.new_branch).toBe(true);
});
test('pushing without a dialog asks first',async()=>{
  github.details.mockResolvedValue({...card,changes:0,ahead:1,pull:{state:'open',repo:'me/app',number:7,title:'Fix'}});
  actions.dispatch.mockResolvedValue({status:'confirmation_required',message:'Push on fix-sum?',confirmation:{token:'t'}});
  await details();await click(button('Push'));await click(option('Push'));expect(document.querySelector('[role=alertdialog]').textContent).toContain('Push on fix-sum?');
  await click(button('Cancel',document.querySelector('[role=alertdialog]')));expect(actions.confirm).not.toHaveBeenCalled();
});
test('the branch menu holds the worktrees: switch, make or remove one',async()=>{
  await details();await click(named('Branch'));
  const menu=document.querySelector('.gh-pop');expect(menu.textContent).toContain('Current checkout');
  const options=[...menu.querySelectorAll('.gh-option')].map(node=>node.textContent);
  expect(options.findIndex(text=>text.startsWith('New worktree'))).toBeLessThan(options.findIndex(text=>text.startsWith('task')));
  await click(option('New worktree'));
  await click(named('Branch'));await click(option('task'));await click(named('Branch'));await click(option('other'));
  expect(sent().map(row=>[row.action_id,row.arguments.path])).toEqual([['github.worktree.create','C:/code/app'],['github.worktree.attach','C:/w/task'],['github.branch.switch','C:/code/app']]);
});
test('branch menus open at once with the last known branches and refresh quietly',async()=>{
  const branchMenu={branches:['fix-sum','main','other'],default_branch:'main',current:'fix-sum',worktrees:[{path:'C:/code/app',branch:'fix-sum',name:'app',main:true}]};
  let release;const calls=[];
  github.branchMenu=vi.fn(path=>{calls.push(path);return calls.length===1?Promise.resolve(branchMenu):new Promise(done=>{release=done;});});
  await details();await settle();
  expect(calls).toHaveLength(1);
  await click(named('Branch'));
  expect(document.querySelector('.gh-pop').textContent).not.toContain('Loading branches…');
  expect(document.querySelector('.gh-pop').textContent).toContain('other');
  expect(calls).toHaveLength(2);
  await act(async()=>{release({...branchMenu,branches:['fix-sum','main','fresh'],worktrees:branchMenu.worktrees});});await settle();
  expect(document.querySelector('.gh-pop').textContent).toContain('fresh');
});
test('a chat without a folder only asks for a project',async()=>{
  github.details.mockResolvedValue({...card,folder:'',home:''});await details();
  expect(host.textContent).toContain('Choose a folder');expect(named('Branch')).toBeNull();await click(named('Choose a folder'));await click(option('app'));
  expect(sent()[0]).toMatchObject({action_id:'github.worktree.attach',arguments:{path:'C:/code/app',conversation_id:'c',main:true}});
});
test('a saved script runs in the folder',async()=>{
  github.details.mockResolvedValue({...card,scripts:[{name:'Dev',command:'npm run dev'}]});await details();await click(button('Dev'));
  expect(chats.runScript).toHaveBeenCalledWith({name:'Dev',command:'npm run dev',cwd:'C:/code/app'});
});
test('Changes opens the diff beside the chat',async()=>{
  await details();await click([...host.querySelectorAll('.gh-card-row')].at(-1));
  expect(chats.open).toHaveBeenCalledWith({kind:'changes',path:'C:/code/app',branch:'fix-sum',base:'',uncommitted:true});
});

test('a pull request shows what needs attention, without the HTML comments in its description',async()=>{
  await open();
  expect(host.textContent).toContain('1 check failing');expect(host.textContent).toContain('it matters');expect(host.textContent).not.toContain('hidden');
});
test('Fix gives a new chat a worktree of the pull request, then sends it the work',async()=>{
  await open();await click(button('Fix'));
  expect(actions.dispatch.mock.calls[0][0]).toMatchObject({action_id:'github.worktree.create',arguments:{repo:'me/app',pull:7,conversation_id:'new-chat'}});
  expect(github.prompt).toHaveBeenCalledWith({kind:'fix_checks',repo:'me/app',number:7,conversation_id:'new-chat'});
  expect(chats.send).toHaveBeenCalledWith('Fix the failing checks','new-chat',{show:true});
});
test('a chat already on the pull request carries on with it',async()=>{
  github.links.mockResolvedValue({links:[{conversation_id:'old',repo:'Me/App',number:7,auto_fix:false}]});chats.hasChat=id=>id==='old';
  await open();await click(button('Fix'));
  expect(chats.send.mock.calls[0][1]).toBe('old');
});
test('nothing is sent when the worktree could not be made',async()=>{
  actions.dispatch.mockResolvedValue({status:'failed',message:'No space left.'});
  await open();await click(button('Fix'));
  expect(chats.send).not.toHaveBeenCalled();expect(host.querySelector('[role=alert]').textContent).toContain('No space left.');
});
test('merging asks first, and Cancel merges nothing',async()=>{
  actions.dispatch.mockResolvedValue({status:'confirmation_required',message:'Merge me/app #7?',confirmation:{token:'t'}});
  await open();await click([...host.querySelectorAll('button')].find(node=>node.textContent==='Merge'));await click(button('Squash and merge'));
  expect(actions.dispatch.mock.calls[0][0].arguments).toEqual({repo:'me/app',number:7,method:'squash',head_sha:detail.head_sha});
  await click(button('Cancel',document.querySelector('.gh-dialog')));
  expect(actions.confirm).not.toHaveBeenCalled();expect(actions.cancel).toHaveBeenCalledWith('t',{source:'ui'});
});
test('a pull request from a fork can be reviewed but not fixed',async()=>{
  github.pull.mockResolvedValue({...detail,fork:true});
  await open();expect(button('Fix')).toBeFalsy();await click([...host.querySelectorAll('button')].find(node=>node.textContent==='Review'));
  expect(host.textContent).toContain('Review in a chat');expect(host.textContent).not.toContain('Review and fix');
});
test('checks that failed come first and open their log',async()=>{
  await open();await click([...host.querySelectorAll('[role=tab]')].find(node=>node.textContent.startsWith('Checks')));
  expect(host.querySelector('.gh-checks h3').textContent).toBe('Needs attention');await click(button('Log'));
  expect(github.log).toHaveBeenCalledWith('me/app',5);expect(host.querySelector('.gh-log').textContent).toBe('1 failed');
});
test('the code tab shows the changed lines',async()=>{
  await open();await click([...host.querySelectorAll('[role=tab]')].find(node=>node.textContent.startsWith('Code')));
  expect(host.querySelector('td.gh-line.gh-del').textContent).toContain('return a - b');expect(host.querySelector('td.gh-line.gh-add').textContent).toContain('return a + b');
});
test('the bar above a chat turns Auto-fix on for that chat',async()=>{
  github.chat.mockResolvedValue({link:{conversation_id:'c',repo:'me/app',number:7,path:'C:/w',auto_fix:false,paused:''},pull:detail,worktree:{path:'C:/w',branch:'fix-sum',main:false,changes:0},additions:0,deletions:0,error:''});
  await show(React.createElement(window.VellumUI.GitHubChatBar,{chat:{id:'c',messages:[]},host:chats,onOpen:()=>{}}));
  expect(host.textContent).toContain('1 check failing');await click(host.querySelector('[role=switch]'));
  expect(actions.dispatch.mock.calls[0][0]).toMatchObject({action_id:'github.chat.link',arguments:{conversation_id:'c',repo:'me/app',number:7,auto_fix:true}});
});
test("someone else's pull request that was only mentioned shows no bar",async()=>{
  github.chat.mockResolvedValue({link:null,pull:{...detail,author:'other',can_merge:false},worktree:null,additions:0,deletions:0,error:''});
  await show(React.createElement(window.VellumUI.GitHubChatBar,{chat:{id:'c',messages:[{text:'see https://github.com/x/y/pull/9'}]},host:chats,onOpen:()=>{}}));
  expect(github.chat).toHaveBeenCalledWith('c','x/y',9);expect(host.querySelector('.gh-bar')).toBeNull();
});
test('the bar stays away when nothing needs the user',async()=>{
  const bar=async(link,pull)=>{github.chat.mockResolvedValue({link:{conversation_id:'c',repo:'me/app',number:7,path:'C:/w',auto_fix:false,paused:'',...link},pull:{...detail,...pull},worktree:{path:'C:/w',branch:'fix-sum',main:false,changes:0},additions:0,deletions:0,error:''});
    await show(React.createElement(window.VellumUI.GitHubChatBar,{key:JSON.stringify([link,pull]),chat:{id:'c',messages:[]},host:chats,onOpen:()=>{}}));return !!host.querySelector('.gh-bar');};
  expect(await bar({},{})).toBe(true);expect(await bar({},{checks:'passing',check_list:[]})).toBe(false);expect(await bar({auto_fix:true},{})).toBe(false);expect(await bar({auto_fix:true,paused:'Tried 3 times'},{})).toBe(true);
});
test('Auto-fix asks for work only when a chat has it on',async()=>{
  const Poll=()=>{window.VellumUI.useGitHubAutoFix(chats);return null;};
  await show(React.createElement(Poll));const check=async()=>{window.dispatchEvent(new Event('vellum:github-check'));await settle();};
  await check();expect(github.claim).not.toHaveBeenCalled();
  const event={conversation_id:'c',kind:'fix_checks',title:'Checks failed',prompt:'Fix'};
  github.links.mockResolvedValue({links:[{auto_fix:true}]});github.claim.mockResolvedValue({events:[event]});
  await check();expect(chats.autoFix).toHaveBeenCalledWith(event);
});

test("a chat's merged pull request shows in the sidebar, with its title and size on hover",async()=>{
  github.chatPulls.mockResolvedValue({pulls:[{conversation_id:'c',repo:'me/app',number:7,title:'Fix the sum',url:'',state:'merged',additions:6143,deletions:1281,checks:''}]});
  const onShow=vi.fn(),onRow=vi.fn();window.addEventListener('vellum:github-show',onShow,{once:true});
  const Card=()=>{const pull=window.VellumUI.useChatPull({id:'x',thread_id:'c'});return pull&&React.createElement(window.VellumUI.ChatPullCard,{pull});};
  const Side=()=>{window.VellumUI.useChatPulls();return React.createElement('div',null,React.createElement('div',{className:'chat-row',onClick:onRow},['c','other'].map(id=>React.createElement(window.VellumUI.ChatPullBadge,{key:id,chat:{id}}))),React.createElement(Card));};
  await show(React.createElement(Side));expect(host.querySelector('.gh-badge')).toBeNull();
  window.dispatchEvent(new Event('vellum:github-pulls'));await settle();
  const badges=host.querySelectorAll('.gh-badge');expect(badges).toHaveLength(1);expect(badges[0].className).toContain('gh-purple');
  const card=host.querySelector('.gh-pull-open').textContent;for(const part of ['Fix the sum','Merged','me/app','#7','+6,143','−1,281'])expect(card).toContain(part);
  await click(badges[0]);
  expect(onShow.mock.calls[0][0].detail).toEqual({kind:'pull',repo:'me/app',number:7});expect(onRow).not.toHaveBeenCalled();
});
test('a pull request the chat opened becomes its own, one it only talks about does not',async()=>{
  const bar=async(created,role)=>{
    github.chat.mockResolvedValue({link:null,pull:{...detail,created_at:created},worktree:null,additions:0,deletions:0,error:''});actions.dispatch.mockClear();
    await show(React.createElement(window.VellumUI.GitHubChatBar,{key:created+role,chat:{id:'c',created_at:'2026-12-01T00:00:00Z',messages:[{role,text:'https://github.com/me/app/pull/7'}]},host:chats,onOpen:()=>{}}));
    return actions.dispatch.mock.calls.map(call=>call[0].arguments);
  };
  expect(await bar('2026-11-01T00:00:00Z','assistant')).toEqual([]);expect(await bar('2026-12-02T00:00:00Z','user')).toEqual([]);
  expect(await bar('2026-12-02T00:00:00Z','assistant')).toEqual([{conversation_id:'c',repo:'me/app',number:7}]);
});

test('patches become numbered rows',()=>{
  const {parsePatch,pairs,ignoreSpaces}=window.VellumUI.githubDiff;
  const [hunk]=parsePatch('@@ -3,3 +3,3 @@ def f\n a\n-b\n+  b\n+c\n\\ No newline at end of file');
  expect(hunk.rows.map(row=>[row.kind,row.before,row.after])).toEqual([['same',3,3],['del',4,undefined],['add',undefined,4],['add',undefined,5],['note',undefined,undefined]]);
  expect(pairs(hunk.rows)[2]).toEqual([null,expect.objectContaining({text:'c'})]);
  expect(ignoreSpaces(hunk.rows).map(row=>row.kind)).toContain('same');
});
test('hiding whitespace keeps every other row, notes included',()=>{
  const {parsePatch,ignoreSpaces}=window.VellumUI.githubDiff;
  const [hunk]=parsePatch('@@ -1,2 +1,2 @@\n x\n-a\n+b\n\\ No newline at end of file');
  expect(ignoreSpaces(hunk.rows)).toEqual(hunk.rows);
});
test('a file tree folds folders that hold only one folder',()=>{
  const rows=window.VellumUI.githubDiff.fileTree([{path:'a/b/c.py'},{path:'top.md'}]);
  expect(rows.map(row=>row.folder||row.name)).toEqual(['a/b','c.py','top.md']);
});

test('the checklist has its own card, so it is not also a step of the work',async()=>{
  await import('../../design/Velllum/uploads/components/response-progress.js');
  const {taskPlan,workItems,workLabel}=window.VellumUI;
  const plan=(steps,at)=>({id:'task-plan',type:'task_plan',status:'completed',at,metadata:{intro:'On it',steps}});
  const message={activity:[plan([{content:'Read',status:'in_progress'}],1),{id:'u',type:'tool_use',name:'update_plan',status:'completed',at:1},{id:'b',type:'tool_use',name:'Bash',status:'completed',at:2,metadata:{input:'{"command":"git diff"}'}},plan([{content:'Read',status:'completed'}],3)]};
  expect(taskPlan(message)).toEqual({intro:'On it',steps:[{content:'Read',status:'completed'}]});
  const rows=workItems(message);expect(rows.map(row=>row.name)).toEqual(['Bash']);expect(workLabel(rows[0])).toBe('Ran git diff');
});
test('the new-chat checkout buttons: a branch on the folder itself is switched after confirming, a worktree only starts from it',async()=>{
  github.branchMenu=vi.fn(async()=>({branches:['main','fix-sum']}));
  github.projects.mockResolvedValue({projects:[{...project,branch:'main'}],machine:'Laptop',new_root:'C:/Vellum Projects'});
  const onCheckout=vi.fn();
  await show(React.createElement(window.VellumUI.CheckoutControls,{folder:{path:'c:/code/app',name:'app'},checkout:'current',onCheckout}));
  expect(named('Where this chat works').textContent).toBe('Current checkout');expect(named('Branch').textContent).toBe('main');
  await click(named('Branch'));await click(option('fix-sum'));
  expect(sent().at(-1)).toMatchObject({action_id:'github.branch.switch',arguments:{path:'C:/code/app',branch:'fix-sum',create:false}});expect(onCheckout).not.toHaveBeenCalled();
  await show(React.createElement(window.VellumUI.CheckoutControls,{folder:{path:'C:/code/app',name:'app'},checkout:'worktree',onCheckout}));
  const switches=sent().length;
  await click(named('Branch'));await click(option('fix-sum'));
  expect(onCheckout).toHaveBeenCalledWith('worktree:fix-sum');expect(sent().length).toBe(switches);
  await click(named('Where this chat works'));await click(option('Current checkout'));expect(onCheckout).toHaveBeenLastCalledWith('current');
});
test('the checkout branch menu opens with cached branches while refreshing quietly',async()=>{
  const branchMenu={branches:['main','fix-sum']};
  let release,calls=0;
  github.branchMenu=vi.fn(()=>{calls++;return calls===1?Promise.resolve(branchMenu):new Promise(done=>{release=done;});});
  github.projects.mockResolvedValue({projects:[{...project,branch:'main'}],machine:'Laptop',new_root:'C:/Vellum Projects'});
  await show(React.createElement(window.VellumUI.CheckoutControls,{folder:{path:'C:/code/app',name:'app'},checkout:'current',onCheckout(){}}));
  await settle();
  await click(named('Branch'));
  expect(document.querySelector('.gh-pop').textContent).not.toContain('Loading branches…');
  expect(option('fix-sum')).toBeTruthy();
  expect(calls).toBe(2);
  await act(async()=>{release({branches:['main','fix-sum','new-one']});});await settle();
  expect(option('new-one')).toBeTruthy();
});
test('the checkout buttons stay away for a folder that is not a repository',async()=>{
  await show(React.createElement(window.VellumUI.CheckoutControls,{folder:{path:'C:/notes',name:'notes'},checkout:'current',onCheckout(){}}));
  expect(host.textContent).toBe('');
});
