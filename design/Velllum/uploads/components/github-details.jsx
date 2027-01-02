/* The card a chat's details button opens: where the chat works, its branch, and what to do with its changes.
   Laid out after T3 Code's thread details. */
(function(){
  const {useCallback,useEffect,useRef,useState}=React;
  const {Icon,Popover,PopoverPanel,Option,Size,AddProject,useActions,useOverlay,useProjects,stateOf,problem,plural,ago,refreshPulls}=window.VellumUI.githubParts;
  const api=()=>window.VellumApi.github;

  // Each chat's card, kept so it shows at once and is refreshed behind the scenes.
  // The header and the right panel read the same copy.
  // The last known cards are kept on this device, so a chat's project shows at once after a restart too.
  const cards=new Map((()=>{try{return JSON.parse(localStorage.getItem('vellum-chat-cards')||'[]');}catch{return [];}})()),cardWatchers=new Set(),cardLoads=new Map();
  const keepCards=()=>{try{localStorage.setItem('vellum-chat-cards',JSON.stringify([...cards].slice(-60)));}catch{}};
  const tellCards=()=>cardWatchers.forEach(tell=>tell());
  function loadCard(id){
    if(!id||!window.VellumApi?.github)return Promise.resolve(null);
    if(cardLoads.has(id))return cardLoads.get(id);
    const loading=api().details(id).then(value=>{if(JSON.stringify(value)!==JSON.stringify(cards.get(id))){cards.delete(id);cards.set(id,value);keepCards();tellCards();}return value;}).finally(()=>cardLoads.delete(id));
    cardLoads.set(id,loading);
    return loading;
  }
  function useChatCard(id){
    const card=React.useSyncExternalStore(tell=>{cardWatchers.add(tell);return()=>cardWatchers.delete(tell);},()=>id?cards.get(id)||null:null);
    useEffect(()=>{if(id)loadCard(id).catch(()=>{});},[id]);
    return card;
  }

  // Branches and worktrees are kept per folder so every branch menu opens with the last
  // known list at once and refreshes quietly behind it.
  const branchMenus=new Map(),branchLoads=new Map(),branchWatchers=new Set();
  const branchKey=path=>String(path||'').replace(/\\/g,'/').replace(/\/+$/,'').toLowerCase();
  const tellBranches=()=>branchWatchers.forEach(tell=>tell());
  function loadBranchMenu(path){
    if(!path||!window.VellumApi?.github?.branchMenu)return Promise.resolve(null);
    const key=branchKey(path);
    if(branchLoads.has(key))return branchLoads.get(key);
    const loading=api().branchMenu(path).then(value=>{
      if(JSON.stringify(value)!==JSON.stringify(branchMenus.get(key))){branchMenus.set(key,value);tellBranches();}
      return value;
    }).finally(()=>branchLoads.delete(key));
    branchLoads.set(key,loading);
    return loading;
  }
  function useBranchMenu(path){
    const key=branchKey(path),data=React.useSyncExternalStore(tell=>{branchWatchers.add(tell);return()=>branchWatchers.delete(tell);},()=>key?branchMenus.get(key)||null:null);
    const [error,setError]=useState('');
    useEffect(()=>{
      if(!key)return;
      let live=true;setError('');
      loadBranchMenu(path).catch(failure=>{if(live)setError(problem(failure));});
      return()=>{live=false;};
    },[key]);
    return {data,error};
  }

  // Which git step comes next, and the ones under its arrow.
  function gitSteps(card){
    const base=!card.default_branch||card.branch===card.default_branch,dirty=card.changes>0,pull=!!card.pull&&['open','draft'].includes(card.pull.state);
    const unpushed=card.remote&&card.commits&&(card.ahead>0||!card.upstream),work=card.ahead>0||!!card.compared&&card.additions+card.deletions>0;
    const commit={id:'commit',label:'Commit',disabled:!dirty};
    const push=dirty?{id:'commit-push',label:'Commit & push',disabled:!card.remote}:{id:'push',label:'Push',disabled:!unpushed};
    const request=pull?{id:'view',label:'View PR'}:dirty?{id:'commit-push-pr',label:'Commit, push & PR',disabled:!card.repo}:{id:'pr',label:unpushed?'Push & create PR':'Create PR',disabled:!card.repo||base||!work};
    const last=card.remote?{id:'pull',label:'Pull',disabled:!card.upstream}:{id:'publish',label:'Publish repository…',disabled:!card.commits};
    const primary=dirty?(pull?push:request.disabled?commit:request):card.behind>0&&!card.ahead?last:!pull&&!request.disabled?request:!push.disabled?push:pull?request:last.id==='publish'&&!last.disabled?last:{id:'none',label:'Nothing to commit',disabled:true};
    return{primary,items:[commit,push,request,last],base};
  }

  function Dialog({label,children,onClose,busy}){
    const ref=useRef(null);
    useOverlay();
    useEffect(()=>{
      ref.current?.querySelector('input:not([type=checkbox]),textarea,button')?.focus();
      const key=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!busy)onClose();}};
      document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);
    },[busy]);
    return ReactDOM.createPortal(<div className="gh-scrim" data-card-popup="" data-shell-overlay="true" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)onClose();}}><div className="gh-dialog gh-work-dialog" ref={ref} role="dialog" aria-modal="true" aria-label={label}><h2>{label}</h2>{children}</div></div>,document.body);
  }
  function CommitDialog({card,step,run,id,onClose,onDone}){
    const [files,setFiles]=useState(null),[picked,setPicked]=useState({}),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
    useEffect(()=>{api().changed(card.folder).then(value=>{setFiles(value.files);setPicked(Object.fromEntries(value.files.filter(file=>!file.secret).map(file=>[file.path,true])));},failure=>setError(problem(failure)));},[]);
    const {base}=gitSteps(card),push=step!=='commit',request=step==='commit-push-pr',chosen=(files||[]).filter(file=>picked[file.path]).map(file=>file.path);
    const go=async fresh=>{
      setBusy(true);setError('');
      try{onDone(await run('github.changes.publish',{path:card.folder,commit:true,push,pull_request:request,message:message.trim(),files:chosen,new_branch:fresh,conversation_id:id},'publish',true));}
      catch(failure){setError(problem(failure));setBusy(false);}
    };
    const label={commit:'Commit','commit-push':'Commit & push','commit-push-pr':'Commit, push & PR'}[step],off=busy||!chosen.length;
    // Ticking everything leaves out files that may hold a secret; those are picked one by one.
    const safe=(files||[]).filter(file=>!file.secret),all=safe.length>0&&safe.every(file=>picked[file.path]);
    return <Dialog label={label} onClose={onClose} busy={busy}>
      <p className="gh-dialog-line"><Icon name="branch" size={14}/><code>{card.branch}</code>{base&&<span className="gh-amber">{request?'A pull request needs its own branch, so Vellum makes one.':push?'This goes straight to your default branch.':'This is your default branch.'}</span>}</p>
      {!files?<p className="gh-quiet">{error?'':'Looking at your changes…'}</p>:<div className="gh-pick"><label className="gh-pick-all"><input type="checkbox" checked={all} onChange={()=>setPicked(all?{}:{...picked,...Object.fromEntries(safe.map(file=>[file.path,true]))})}/>{plural(files.length,'file')}</label>
        <ul>{files.map(file=><li key={file.path}><label title={file.path}><input type="checkbox" checked={!!picked[file.path]} disabled={busy} onChange={event=>setPicked({...picked,[file.path]:event.target.checked})}/><span><bdi>{file.path}</bdi></span>{file.secret?<em className="gh-amber"><T>May hold a secret</T></em>:<em className={'gh-'+({added:'green',removed:'red'}[file.status]||'dim')}>{file.conflict?'conflict':file.status}</em>}</label></li>)}</ul></div>}
      <label className="gh-field"><T>Commit message (optional)</T><textarea rows={3} value={message} disabled={busy} placeholder={window.VellumI18n.t("Leave empty to have Vellum write it")} onChange={event=>setMessage(event.target.value)}/></label>
      {error&&<p className="gh-problem" role="alert">{error}</p>}
      <div className="gh-dialog-actions"><button type="button" className="gh-button" disabled={busy} onClick={onClose}><T>Cancel</T></button>
        {!(base&&request)&&<button type="button" className="gh-button" disabled={off} onClick={()=>go(true)}>{step==='commit'?'Commit on new branch':'Use a new branch'}</button>}
        <button type="button" className="gh-button primary" disabled={off} onClick={()=>go(base&&request)}>{busy?'Working…':label}</button></div></Dialog>;
  }
  function PublishDialog({card,run,onClose,onDone}){
    const [name,setName]=useState(card.name.replace(/[^\w.-]+/g,'-')),[hidden,setHidden]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const go=async event=>{event.preventDefault();setBusy(true);setError('');try{onDone(await run('github.repository.publish',{path:card.home,name:name.trim(),private:hidden},'publish',true));}catch(failure){setError(problem(failure));setBusy(false);}};
    return <Dialog label={window.VellumI18n.t("Publish repository")} onClose={onClose} busy={busy}><form onSubmit={go}><label className="gh-field"><T>Name on GitHub</T><input value={name} disabled={busy} maxLength={100} onChange={event=>setName(event.target.value)}/></label>
      <label className="gh-tick"><input type="checkbox" checked={hidden} disabled={busy} onChange={event=>setHidden(event.target.checked)}/><T>Private: only you can see it</T></label>
      {error&&<p className="gh-problem" role="alert">{error}</p>}
      <div className="gh-dialog-actions"><button type="button" className="gh-button" disabled={busy} onClick={onClose}><T>Cancel</T></button><button type="submit" className="gh-button primary" disabled={busy||!/^[\w.-]+$/.test(name.trim())}>{busy?'Publishing…':'Publish'}</button></div></form></Dialog>;
  }
  function ScriptDialog({card,at,run,onClose,onDone}){
    const old=card.scripts[at],[name,setName]=useState(old?.name||''),[command,setCommand]=useState(old?.command||''),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const save=async scripts=>{setBusy(true);try{await run('github.scripts.save',{path:card.home,scripts},'scripts');onDone();}catch(failure){setError(problem(failure));setBusy(false);}};
    const next={name:name.trim(),command:command.trim()};
    return <Dialog label={old?'Edit folder script':'Add folder script'} onClose={onClose} busy={busy}><form onSubmit={event=>{event.preventDefault();save(old?card.scripts.map((entry,index)=>index===at?next:entry):[...card.scripts,next]);}}>
      <p className="gh-quiet"><T>A command for</T> {card.name} <T>that you can run from here.</T></p>
      <label className="gh-field"><T>Name</T><input value={name} maxLength={60} placeholder={window.VellumI18n.t("Dev server")} onChange={event=>setName(event.target.value)}/></label>
      <label className="gh-field"><T>Command</T><input value={command} maxLength={1000} placeholder={window.VellumI18n.t("npm run dev")} className="gh-mono" spellCheck={false} onChange={event=>setCommand(event.target.value)}/></label>
      {error&&<p className="gh-problem" role="alert">{error}</p>}
      <div className="gh-dialog-actions">{old&&<><button type="button" className="gh-button" disabled={busy} onClick={()=>save(card.scripts.filter((_,index)=>index!==at))}><T>Delete</T></button><span className="gh-grow"/></>}<button type="button" className="gh-button" disabled={busy} onClick={onClose}><T>Cancel</T></button><button type="submit" className="gh-button primary" disabled={busy||!next.name||!next.command}><T>Save</T></button></div></form></Dialog>;
  }

  // Branches and worktrees of the chat's project.
  function BranchMenu({card,act,host,close}){
    const {data,error}=useBranchMenu(card.folder),[text,setText]=useState('');
    const query=text.trim().toLowerCase(),fits=name=>name.toLowerCase().includes(query);
    if(!data)return <p className="gh-quiet gh-pop-note">{error||'Loading branches…'}</p>;
    const main=data.worktrees.find(tree=>tree.main),trees=data.worktrees.filter(tree=>!tree.main&&fits(tree.branch||tree.name)),taken=new Set(data.worktrees.map(tree=>tree.branch));
    const names=data.branches.filter(name=>!taken.has(name)&&fits(name)).slice(0,80);
    const work=(...request)=>{close();act(...request);};
    const note=tree=>[tree.changes&&plural(tree.changes,'change'),ago(tree.committed_at)].filter(Boolean).join(' · ');
    return <><label className="gh-search gh-pop-search"><Icon name="search" size={14}/><input value={text} placeholder={window.VellumI18n.t("Search branches")} aria-label={window.VellumI18n.t("Search branches")} onChange={event=>setText(event.target.value)}/></label>
      <div className="gh-pop-scroll">
        {query&&!data.branches.includes(text.trim())&&<Option icon="plus" label={'Create branch '+text.trim()} onClick={()=>work('github.branch.switch',{path:card.folder,branch:text.trim(),create:true})}/>}
        {!query&&<p className="gh-pop-head"><T>Work in</T></p>}
        {main&&fits('current checkout '+main.branch)&&<Option icon="folder" label={window.VellumI18n.t("Current checkout")} hint={main.branch} on={!card.worktree} title={main.path} onClick={()=>work('attach',main)}/>}
        {!query&&<Option icon="plus" label={window.VellumI18n.t("New worktree")} hint="A separate folder and branch for this chat" onClick={()=>work('worktree')}/>}
        {trees.map(tree=><Option key={tree.path} icon="branch" label={tree.branch||tree.name} hint={tree.missing?'Its folder is gone':'Worktree'+(note(tree)?' · '+note(tree):'')} title={tree.path} on={card.worktree&&tree.path===card.folder} disabled={tree.missing} onClick={()=>work('attach',tree)}
          end={!tree.locked&&<button type="button" className="gh-ghost" aria-label={'Remove worktree '+(tree.branch||tree.name)} title={window.VellumI18n.t("Remove this worktree")} onClick={()=>work('github.worktree.remove',{path:tree.path,discard_changes:tree.changes>0})}><Icon name="cross" size={12}/></button>}/>)}
        {names.length>0&&<p className="gh-pop-head"><T>Switch branch</T></p>}
        {names.map(name=><Option key={name} icon="branch" label={name} onClick={()=>work('github.branch.switch',{path:card.folder,branch:name})}/>)}
      </div>
      <hr/><Option icon="copy" label={window.VellumI18n.t("Copy branch name")} disabled={!card.branch} onClick={()=>{close();navigator.clipboard.writeText(card.branch).then(()=>host.toast('Copied.'),()=>{});}}/></>;
  }

  function ChatDetails({chat,host,pinned,onPin,onOpen,onClose}){
    const id=chat.thread_id||chat.id,busyChat=!!chat.messages?.some(message=>message.streaming);
    const card=useChatCard(id),[error,setError]=useState(''),[dialog,setDialog]=useState(null),[adding,setAdding]=useState(false);
    const [gitOpen,setGitOpen]=useState(false),gitRef=useRef(null);
    useEffect(()=>{if(card?.folder)loadBranchMenu(card.folder).catch(()=>{});},[card?.folder]);
    const [app,setApp]=useState(()=>{try{return localStorage.getItem('vellum-github-open-in')||'files';}catch{return 'files';}});
    const {run,working,dialog:asking}=useActions(),{data:projects}=useProjects(),turn=useRef(0);
    const load=useCallback(async()=>{const mine=++turn.current;try{cardLoads.delete(id);await loadCard(id);if(mine===turn.current)setError('');}catch(failure){if(mine===turn.current)setError(problem(failure));}},[id]);
    useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)load();},busyChat?10000:30000);return()=>clearInterval(timer);},[load,busyChat]);
    const attempt=async work=>{setError('');try{const value=await work();if(value?.message)host.toast(value.message);await load();refreshPulls();return value;}catch(failure){setError(problem(failure));await load();return null;}};
    const act=(what,args)=>attempt(()=>what==='attach'?run('github.worktree.attach',{path:args.path,conversation_id:id,main:!!args.main},'attach')
      :what==='worktree'?run('github.worktree.create',{path:card.home,conversation_id:id},'worktree'):run(what,args).then(async value=>{
        // The chat's own worktree is gone: it goes back to the project's folder.
        if(value&&what==='github.worktree.remove'&&args.path===card.folder)await run('github.worktree.attach',{path:card.home,conversation_id:id,main:true},'attach');
        return value;
      }));
    const done=value=>{setDialog(null);attempt(async()=>value||{});if(value?.pull)onOpen({kind:'pull',repo:value.pull.repo,number:value.pull.number});};
    const step=async what=>{
      if(what==='view')return onOpen({kind:'pull',repo:card.pull.repo,number:card.pull.number});
      if(what.startsWith('commit')||what==='publish')return setDialog({what});
      if(what==='pull')return act('github.changes.pull',{path:card.folder});
      const value=await act('github.changes.publish',{path:card.folder,push:true,pull_request:what==='pr',conversation_id:id});
      if(value?.pull)onOpen({kind:'pull',repo:value.pull.repo,number:value.pull.number});
    };
    const choose=path=>act('attach',{path,main:true});
    const open=which=>{setApp(which);try{localStorage.setItem('vellum-github-open-in',which);}catch{}attempt(()=>run('github.folder.open',{path:card.folder,app:which}).then(()=>({})));};
    const projectMenu=close=><>{(projects?.projects||[]).filter(entry=>!entry.error).map(entry=><Option key={entry.path} icon="folder" label={entry.name} hint={entry.repo||entry.path} title={entry.path} on={card?.home===entry.path} onClick={()=>{close();choose(entry.path);}}/>)}{projects?.projects.length>0&&<hr/>}<Option icon="plus" label={window.VellumI18n.t("Add folder")} onClick={()=>{close();setAdding(true);}}/></>;
    const busy=!!working,git=card?.folder?gitSteps(card):null,editors=card?.editors||[],editor=editors.find(entry=>entry.id===app)||editors[0];
    const tone=card?.pull?stateOf({...card.pull,kind:'pull'}):null;
    return <section className="gh-card" aria-label={window.VellumI18n.t("Chat details")} aria-busy={busy}>{asking}{adding&&<AddProject host={host} onClose={path=>{setAdding(false);if(path)choose(path);}}/>}
      {dialog?.what.startsWith('commit')&&<CommitDialog card={card} step={dialog.what} run={run} id={id} onClose={()=>setDialog(null)} onDone={done}/>}
      {dialog?.what==='publish'&&<PublishDialog card={card} run={run} onClose={()=>setDialog(null)} onDone={done}/>}
      {dialog?.what==='script'&&<ScriptDialog card={card} at={dialog.at} run={run} onClose={()=>setDialog(null)} onDone={()=>done()}/>}
      <div className="gh-card-row gh-card-top"><Icon name="laptop"/><span title={card?.folder||''}>{card?.machine||projects?.machine||'This computer'}</span>
        <button type="button" className="gh-ghost" aria-label={pinned?'Unpin details':'Pin details'} aria-pressed={pinned} title={pinned?'Unpin':'Keep open'} onClick={onPin}><window.VellumUI.AppIcon name="Pin" size={15}/></button>
        {card?.folder&&<Popover name="Change folder" className="gh-ghost" width={270} title={card.name} label={<Icon name="folder"/>}>{projectMenu}</Popover>}</div>
      {!card?!error&&<div className="gh-card-wait" role="status" aria-label={window.VellumI18n.t("Reading the folder")}><i/><i/><i/></div>:!card.folder?<Popover name="Choose a folder" className="gh-card-row" align="start" width={270} label={<><Icon name="folder"/><span><T>Choose a folder</T></span><Icon name="down" size={13}/></>}>{projectMenu}</Popover>
      :<>
        <div className="gh-card-pair"><button type="button" className="gh-card-row" onClick={()=>open(editor.id)}><Icon name="out"/><span><T>Open in</T> {editor.name}</span></button>
          <Popover name="Open in" className="gh-card-more" width={200} label={<Icon name="down" size={13}/>}>{close=>editors.map(entry=><Option key={entry.id} label={entry.name} on={entry===editor} onClick={()=>{close();open(entry.id);}}/>)}</Popover></div>
        {card.scripts.map((script,index)=><div className="gh-card-pair" key={index}><button type="button" className="gh-card-row" title={script.command} onClick={()=>{if(!pinned)onClose();host.runScript({...script,cwd:card.folder});}}><Icon name="play"/><span>{script.name}</span></button><button type="button" className="gh-card-more" aria-label={'Edit '+script.name} onClick={()=>setDialog({what:'script',at:index})}><Icon name="pencil" size={13}/></button></div>)}
        <button type="button" className="gh-card-row" onClick={()=>setDialog({what:'script',at:-1})}><Icon name="plus"/><span><T>Add folder script</T></span></button>
        <hr/>
        <Popover name="Branch" className="gh-card-row" align="end" width={284} title={card.folder} disabled={busy} label={<><Icon name="branch"/><span>{card.branch||'No branch'}</span><Icon name="down" size={13}/></>}>{close=><BranchMenu card={card} act={act} host={host} close={close}/>}</Popover>
        {tone&&<button type="button" className="gh-card-row" title={card.pull.title} onClick={()=>onOpen({kind:'pull',repo:card.pull.repo,number:card.pull.number})}><Icon name={tone[0]} className={'gh-'+tone[2]}/><span>#{card.pull.number} {card.pull.title}</span></button>}
        <div className="gh-card-pair" ref={gitRef}>
          <button type="button" className="gh-card-row" disabled={busy||git.primary.disabled} aria-haspopup="dialog" aria-expanded={gitOpen} onClick={()=>setGitOpen(open=>!open)}><Icon name={busy?'ring':'mark'} spin={busy}/><span>{busy?'Working…':git.primary.label}</span></button>
          <button type="button" className="gh-card-more" aria-label="More git actions" aria-haspopup="dialog" aria-expanded={gitOpen} disabled={busy} onClick={()=>setGitOpen(open=>!open)}><Icon name="down" size={13}/></button>
          {gitOpen&&<PopoverPanel anchor={gitRef} width={200} align="end" label="More git actions" onClose={()=>setGitOpen(false)}>{close=>git.items.map(entry=><Option key={entry.id} label={entry.label} disabled={entry.disabled} onClick={()=>{close();step(entry.id);}}/>)}</PopoverPanel>}
        </div>
        <button type="button" className="gh-card-row" onClick={()=>onOpen({kind:'changes',path:card.folder,branch:card.branch,base:card.compared,uncommitted:!card.compared})}><Icon name="file"/><span className="gh-card-label"><T>Changes</T></span><small>{card.changes?'Uncommitted':card.compared?'vs '+card.compared:'None'}</small><Size additions={card.additions} deletions={card.deletions}/></button>
      </>}
      {(error||card?.error)&&<p className="gh-problem" role="alert">{error||card.error}</p>}
    </section>;
  }
    // ---- before there is anything: no projects and no chats (T3 Code's first screen) ----
  function EmptyStart({empty,allow=true,children}){
    // Shown on a first run with nothing yet, and once after the welcome page's Start (or Ctrl+K "Show the first screen").
    const {data}=useProjects(),[skipped,setSkipped]=useState(()=>sessionStorage.getItem('vellum-start-without')==='1'),[forced,setForced]=useState(()=>sessionStorage.getItem('vellum-show-start')==='1');
    if(!(forced&&allow)&&(!empty||skipped||!data||data.projects.length))return children;
    const skip=()=>{try{sessionStorage.setItem('vellum-start-without','1');sessionStorage.removeItem('vellum-show-start');}catch{}setSkipped(true);setForced(false);};
    return <div className="gh-empty-start"><h1><T>What should we work on?</T></h1><p><T>Add a folder, or start without one.</T></p>
      <div className="gh-empty-start-actions"><button type="button" className="gh-empty-primary" onClick={()=>{try{sessionStorage.removeItem('vellum-show-start');}catch{}setForced(false);window.dispatchEvent(new Event('vellum:add-project'));}}><Icon name="plus" size={15}/><T>Add folder</T></button>
        <button type="button" className="gh-empty-secondary" onClick={skip}><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect x="2.6" y="2.6" width="10.8" height="10.8" rx="1.6" strokeDasharray="2.2 1.8"/></svg><T>Start without a folder</T></button></div></div>;
  }
    // ---- a new chat in a project (T3 Code's new thread) ----
  function NewThreadHero({folder,onLeave}){
    return <div className="gh-hero"><h1><T>What should we build in</T> <b>{folder.name}</b>?</h1><button type="button" className="gh-hero-skip" onClick={onLeave}><T>or start without a folder</T></button></div>;
  }
  // Under the composer: where the chat will work, and on which branch. It spans the composer's width.
  // checkout: 'current', or 'worktree' / 'worktree:<base branch>' for a new worktree.
  function NewThreadBar({folder,checkout,onCheckout}){
    const {data,load}=useProjects(),{run,dialog}=useActions(),project=data?.projects.find(entry=>entry.path===folder.path);
    const worktree=checkout.startsWith('worktree'),base=worktree?checkout.slice(9):'',bar=useRef(null),[problemText,setProblem]=useState('');
    useEffect(()=>{if(folder?.path)loadBranchMenu(folder.path).catch(()=>{});},[folder?.path]);
    useEffect(()=>{
      const box=bar.current,composer=box?.previousElementSibling;if(!composer)return;
      const fit=()=>{box.style.maxWidth=composer.getBoundingClientRect().width+'px';};
      fit();const watch=new ResizeObserver(fit);watch.observe(composer);return()=>watch.disconnect();
    },[]);
    const switchTo=async(branch,create=false)=>{
      setProblem('');
      if(worktree)return onCheckout('worktree:'+branch);
      try{if(await run('github.branch.switch',{path:folder.path,branch,create},'switch'))await load();}catch(failure){setProblem(problem(failure));}
    };
    const branchLabel=worktree?(base?'From '+base:'New branch'):project?.branch||'No branch';
    return <div className="gh-newbar" ref={bar}>
      <Popover name="Where this chat works" className="gh-newbar-item" align="start" width={280} label={<><Icon name={worktree?'branch':'folder'} size={14}/><span>{worktree?'New worktree':'Current checkout'}</span><Icon name="down" size={12}/></>}>{close=><>
        <Option icon="folder" label={window.VellumI18n.t("Current checkout")} hint="Work in the folder's own checkout." on={!worktree} onClick={()=>{onCheckout('current');close();}}/>
        <Option icon="branch" label={window.VellumI18n.t("New worktree")} hint="A separate folder and branch, so your checkout is left alone." on={worktree} onClick={()=>{onCheckout('worktree');close();}}/></>}</Popover>
      <span className="gh-grow"/>
      {problemText&&<span className="gh-newbar-problem" role="alert" title={problemText}>{problemText}</span>}
      <Popover name="Branch" className="gh-newbar-item gh-newbar-branch" align="end" width={284} title={worktree?'The branch the new worktree starts from':'Switch the folder to another branch'} label={<><Icon name="branch" size={14}/><span>{branchLabel}</span><Icon name="down" size={12}/></>}>{close=><BranchPicker path={folder.path} current={worktree?base:project?.branch||''} worktree={worktree} onPick={(branch,create)=>{close();switchTo(branch,create);}}/>}</Popover>
      {dialog}
    </div>;
  }
  // The new-chat bar's checkout and branch buttons (ADR 0012: one control per choice), for a repository folder:
  // where the chat works (its folder's checkout or a new worktree) and its branch. On the folder's own checkout, picking a
  // branch switches the folder to it, after the user confirms; for a new worktree it is the branch the worktree starts from.
  function CheckoutControls({folder,checkout,onCheckout,className='cc-bar-btn'}){
    const {data}=useProjects(),{run,dialog}=useActions(),[problemText,setProblem]=useState('');
    const project=folder?.path?data?.projects.find(entry=>!entry.error&&entry.path.toLowerCase()===folder.path.toLowerCase()):null;
    useEffect(()=>{if(project?.path)loadBranchMenu(project.path).catch(()=>{});},[project?.path]);
    if(!project)return null;
    const worktree=checkout.startsWith('worktree'),base=worktree?checkout.slice(9):'';
    const switchTo=async(branch,create=false)=>{
      setProblem('');
      if(worktree)return onCheckout(branch?'worktree:'+branch:'worktree');
      try{if(await run('github.branch.switch',{path:project.path,branch,create},'switch'))window.dispatchEvent(new Event('vellum:folders-changed'));}
      catch(failure){setProblem(problem(failure));}
    };
    return <>
      <Popover name="Where this chat works" className={className} align="start" width={280} label={<><Icon name={worktree?'branch':'folder'} size={14}/><span>{worktree?'New worktree':'Current checkout'}</span><Icon name="down" size={12}/></>}>{close=><>
        <Option icon="folder" label={window.VellumI18n.t("Current checkout")} hint="Work in the folder itself." on={!worktree} onClick={()=>{onCheckout('current');close();}}/>
        <Option icon="branch" label={window.VellumI18n.t("New worktree")} hint="Its own folder and branch, so your checkout is left alone." on={worktree} onClick={()=>{onCheckout('worktree');close();}}/></>}</Popover>
      <Popover name="Branch" className={className} align="start" width={284} title={worktree?'The branch the new worktree starts from':'Switch the folder to another branch'} label={<><Icon name="branch" size={14}/><span>{worktree?(base?'From '+base:'From default branch'):project.branch||'No branch'}</span><Icon name="down" size={12}/></>}>{close=><BranchPicker path={project.path} current={worktree?base:project.branch||''} worktree={worktree} onPick={(branch,create)=>{close();switchTo(branch,create);}}/>}</Popover>
      {problemText&&<span className="gh-newbar-problem" role="alert" title={problemText}>{problemText}</span>}
      {dialog}
    </>;
  }
  function BranchPicker({path,current,worktree,onPick}){
    const {data,error}=useBranchMenu(path),[text,setText]=useState('');
    if(!data)return <p className="gh-quiet gh-pop-note">{error||'Loading branches…'}</p>;
    const query=text.trim(),names=data.branches.filter(name=>name.toLowerCase().includes(query.toLowerCase())).slice(0,80);
    return <><label className="gh-search gh-pop-search"><Icon name="search" size={14}/><input autoFocus value={text} placeholder={window.VellumI18n.t("Search branches")} aria-label={window.VellumI18n.t("Search branches")} onChange={event=>setText(event.target.value)}/></label>
      <div className="gh-pop-scroll">
        {!worktree&&query&&!data.branches.includes(query)&&<Option icon="plus" label={'Create branch '+query} onClick={()=>onPick(query,true)}/>}
        <p className="gh-pop-head">{worktree?'Start the worktree from':'Switch branch'}</p>
        {worktree&&!query&&<Option icon="branch" label={window.VellumI18n.t("The default branch")} on={!current} onClick={()=>onPick('')}/>}
        {names.map(name=><Option key={name} icon="branch" label={name} on={name===current} onClick={()=>onPick(name)}/>)}
        {!names.length&&<p className="gh-quiet gh-pop-note"><T>No branch matches.</T></p>}
      </div></>;
  }
  // Start the new chat where the user chose, before its first message runs there.
  async function startThreadIn(folder,checkout,conversationId){
    const worktree=checkout.startsWith('worktree'),base=checkout.slice(9);
    const request={request_id:'github_'+crypto.randomUUID(),action_id:worktree?'github.worktree.create':'github.worktree.attach',
      arguments:worktree?{path:folder.path,conversation_id:conversationId,...(base?{base}:{})}:{path:folder.path,conversation_id:conversationId,main:true}};
    const receipt=await window.VellumApi.appActions.dispatch(request,{source:'ui'});
    if(receipt.status!=='applied')throw new Error(receipt.message||'The chat could not start in '+folder.name+'.');
    loadCard(conversationId).catch(()=>{});
    return receipt.result;
  }
  // The sidebar's new-chat button: with projects, it asks where (T3 Code's project picker); without, it starts one.
  function NewThreadButton({className,onNew,onPick,children}){
    const {data}=useProjects(),folders=(data?.projects||[]).filter(entry=>!entry.error),asks=folders.length>0&&!!onPick;
    return <button type="button" className={className} data-command="chat.new" title={window.VellumI18n.t("New chat")} aria-haspopup={asks?'dialog':undefined} onClick={()=>asks?onPick():onNew(null)}>{children}</button>;
  }
  // The header's "Project / Chat": the chat's project folder, or No project.
  // A chat in a Vellum project with no folder shows the project's name (projectName); clicking it opens the project.
  function ThreadCrumb({chatId,draft,onOpen,projectName='',plainFolder='',onOpenProject}){
    // A chat in a plain (non-git) folder shows that folder's name, as the sidebar's Folders section does.
    const card=useChatCard(chatId),folderName=chatId?(card?.folder?card.name:card?'':null):draft?.name,name=folderName||(chatId&&card?(projectName||plainFolder):folderName);
    if(name===null||(chatId&&!card))return null;
    return <><button type="button" className="gh-crumb" title={folderName?'Folder: '+name:name?'Project: '+name:'This chat has no folder'} onClick={!folderName&&projectName&&onOpenProject?onOpenProject:onOpen} disabled={!chatId}><Icon name={name?'folder':'none'} size={14}/><span>{name||window.VellumI18n.t('No folder')}</span></button><span className="gh-crumb-slash" aria-hidden="true">/</span></>;
  }
  // ---- Resume after usage limits (T3 Code): a reply a usage limit stopped runs again once the limit resets ----
  const limitHit=message=>message?.role==='assistant'&&message.responseStatus==='error'&&/usage limit|plan_exhausted/i.test(String(message.error||'')+' '+String(message.text||''));
  // When the limit resets: from Claude's or ChatGPT's own usage windows for an account model, else in an hour.
  // ---- snooze (T3 Code): a snoozed thread leaves the sidebar until its time, then comes back ----
  const DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
  const UNITS={minute:60000,hour:3600000,day:86400000};
  const readSnoozes=()=>{try{return JSON.parse(localStorage.getItem('vellum-snoozes')||'{}')||{};}catch{return {};}};
  const snoozeWatchers=new Set();let snoozeTimer=0;
  function wakeLater(){
    clearTimeout(snoozeTimer);const next=Math.min(...Object.values(readSnoozes()).filter(at=>at>0));
    if(Number.isFinite(next))snoozeTimer=setTimeout(()=>{const now=Date.now(),kept=Object.fromEntries(Object.entries(readSnoozes()).filter(([,at])=>!at||at>now));writeSnoozes(kept);},Math.min(Math.max(next-Date.now(),1000),2147483000));
  }
  function writeSnoozes(map){try{localStorage.setItem('vellum-snoozes',JSON.stringify(map));}catch{}snoozeWatchers.forEach(tell=>tell());wakeLater();}
  const snoozeChat=(chatId,until)=>writeSnoozes({...readSnoozes(),[chatId]:until||0});
  const unsnoozeChat=chatId=>{const map=readSnoozes();delete map[chatId];writeSnoozes(map);};
  function useSnoozes(){
    const [map,setMap]=useState(readSnoozes);
    useEffect(()=>{const tell=()=>setMap(readSnoozes());snoozeWatchers.add(tell);wakeLater();return()=>snoozeWatchers.delete(tell);},[]);
    const now=Date.now();return Object.fromEntries(Object.entries(map).filter(([,at])=>!at||at>now));
  }
  // When an option goes off; weekdays mean the next one after today.
  function snoozeTime(option,from=new Date()){
    if(option.kind==='in')return from.getTime()+Math.max(1,option.n||1)*(UNITS[option.unit]||UNITS.hour);
    const [h,m]=String(option.at||'09:00').split(':').map(Number),at=new Date(from);at.setHours(h||0,m||0,0,0);
    if(option.kind==='tomorrow')at.setDate(at.getDate()+1);
    else if(option.kind==='day'){let ahead=((option.day??1)-from.getDay()+7)%7;if(!ahead)ahead=7;at.setDate(at.getDate()+ahead);}
    return at.getTime();
  }
  function snoozeName(option,at){
    if(option.kind==='in')return 'In '+(option.n||1)+' '+option.unit+((option.n||1)===1?'':'s');
    if(option.kind==='today')return Number(String(option.at).split(':')[0])>=17?'This evening':'Later today';
    if(option.kind==='tomorrow')return 'Tomorrow';
    return (option.day??1)===1&&new Date(at).getDay()===1?'Next week':DAYS[option.day??1];
  }
  const clock=at=>(window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(at) : new Date(at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})).toLowerCase();
  const whenText=at=>{const d=new Date(at),today=new Date();const same=d.toDateString()===today.toDateString();return (same?'':d.toLocaleDateString([],{weekday:'short'})+' ')+clock(at);};
  function snoozeChoices(prefs){
    const now=Date.now();
    return (prefs.snoozeOptions||[]).map(option=>{const at=snoozeTime(option);return {at,label:snoozeName(option,at),when:whenText(at)};}).filter(choice=>choice.at>now).sort((a,b)=>a.at-b.at);
  }
  // Snooze in a chat's menu: hover for the choices, as with Move to project.
  function SnoozeItems({chatId,onDone,side='right'}){
    const prefs=window.VellumUI.useThreadPrefs(),snoozes=useSnoozes(),[open,setOpen]=useState(false);
    if(chatId in snoozes)return <div className="ctx-item" onClick={()=>{unsnoozeChat(chatId);onDone?.();}}><span className="sb-ic"><Icon name="clock" size={14}/></span><T>Unsnooze</T></div>;
    return <div className="ctx-item" style={{position:'relative'}} onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)} onClick={()=>setOpen(true)}>
      <span className="sb-ic"><Icon name="clock" size={14}/></span><T>Snooze</T><span className="p-arr"><Icon name="next" size={13}/></span>
      {open&&<div className="plus-sub gh-snooze-sub" style={side==='left'?{left:'auto',right:'calc(100% - 4px)'}:undefined}>
        {snoozeChoices(prefs).map(choice=><div key={choice.label+choice.at} className="plus-item" onClick={event=>{event.stopPropagation();snoozeChat(chatId,choice.at);onDone?.();}}><span>{choice.label}</span><small>{choice.when}</small></div>)}
        <div className="plus-item" onClick={event=>{event.stopPropagation();snoozeChat(chatId,0);onDone?.();}}><span><T>Indefinitely</T></span></div>
      </div>}
    </div>;
  }
  // Whether a model's own account is out of usage now (for the fallback model). Refreshed every few minutes.
  const usageOut=new Map();
  async function refreshUsage(engine){
    try{const fetchUsage=window.VellumApi?.providers?.usage||window.VellumApi?.engines?.usage;const windows=((await fetchUsage?.(engine,false))||{}).windows||[];usageOut.set(engine,windows.some(row=>Number(row.used_percent)>=99&&(!row.resets_at||Date.parse(row.resets_at)>Date.now())));}catch{}
  }
  const engineOf=model=>/^cli[:/]([^/]+)/.exec(String(model||''))?.[1]||'';
  function modelForNewThread(model){
    const prefs=window.VellumUI.threadPrefs(),engine=engineOf(model);
    if(engine)refreshUsage(engine);
    return prefs.fallbackModel&&engine&&usageOut.get(engine)?prefs.fallbackModel:model;
  }
  async function limitResetAt(model){
    const engine=engineOf(model);
    if(engine){
      try{
        const fetchUsage=window.VellumApi?.providers?.usage||window.VellumApi?.engines?.usage;
        const windows=(((await fetchUsage?.(engine,true))||{}).windows||[]).filter(row=>row.resets_at&&Date.parse(row.resets_at)>Date.now());
        const full=windows.filter(row=>Number(row.used_percent)>=99),pick=full.length?Math.max(...full.map(row=>Date.parse(row.resets_at))):windows.length?Math.min(...windows.map(row=>Date.parse(row.resets_at))):0;
        if(pick)return pick+30000;
      }catch{}
    }
    return Date.now()+60*60000;
  }
  const resumes=new Map(),resumeWatchers=new Set();let resumeVersion=0;
  const tellResumes=()=>{resumeVersion++;resumeWatchers.forEach(tell=>tell());};
  function useResumeEntry(chatId){
    React.useSyncExternalStore(tell=>{resumeWatchers.add(tell);return()=>resumeWatchers.delete(tell);},()=>resumeVersion);
    const entry=resumes.get(chatId);return entry&&!entry.cancelled?entry:null;
  }
  // Watches every chat; only limits hit while Vellum is open are resumed, never old ones.
  function useLimitResume(chats,resume){
    const prefs=window.VellumUI.useThreadPrefs(),latest=useRef(resume),old=useRef(null);latest.current=resume;
    useEffect(()=>{
      if(!old.current)old.current=new Set(chats.flatMap(chat=>(chat.messages||[]).filter(limitHit).map(message=>message.id)));
      if(prefs.snoozeAtLimits&&!prefs.resumeAfterLimits)for(const chat of chats){const last=(chat.messages||[]).at(-1);if(limitHit(last)&&!old.current.has(last.id)&&!(chat.id in readSnoozes()))limitResetAt(chat.model).then(at=>snoozeChat(chat.id,at));}
      if(!prefs.resumeAfterLimits){if(resumes.size){resumes.forEach(entry=>clearTimeout(entry.timer));resumes.clear();tellResumes();}return;}
      for(const chat of chats){
        const last=(chat.messages||[]).at(-1),entry=resumes.get(chat.id);
        if(prefs.snoozeAtLimits&&limitHit(last)&&!old.current.has(last.id)&&!(chat.id in readSnoozes()))limitResetAt(chat.model).then(at=>snoozeChat(chat.id,at));
        if(!limitHit(last)||old.current.has(last.id)){if(entry){clearTimeout(entry.timer);resumes.delete(chat.id);tellResumes();}continue;}
        if(entry?.messageId===last.id)continue;
        if(entry)clearTimeout(entry.timer);
        const next={messageId:last.id,at:0,cancelled:false,timer:0,run:()=>{if(resumes.get(chat.id)!==next||next.cancelled)return;clearTimeout(next.timer);resumes.delete(chat.id);tellResumes();latest.current(chat.id,last.id);}};
        resumes.set(chat.id,next);tellResumes();
        limitResetAt(chat.model).then(at=>{if(resumes.get(chat.id)!==next||next.cancelled)return;next.at=at;next.timer=setTimeout(next.run,Math.min(Math.max(at-Date.now(),5000),2147483000));tellResumes();});
      }
    },[chats,prefs.resumeAfterLimits,prefs.snoozeAtLimits]);
  }
  // Above the composer of a chat waiting on its limit: when it resumes, Resume now, or Cancel.
  function LimitResumeNote({chatId}){
    const entry=useResumeEntry(chatId);
    if(!entry)return null;
    const when=entry.at?(window.VellumGeneral?.formatTime ? window.VellumGeneral.formatTime(entry.at) : new Date(entry.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})):'';
    return <div className="gh-resume-note" role="status"><Icon name="ring" size={14}/><span>{when?'Usage limit reached. This thread resumes at '+when+'.':'Usage limit reached. Checking when it resets…'}</span>
      <button type="button" className="gh-ghost" onClick={entry.run}><T>Resume now</T></button>
      <button type="button" className="gh-ghost" onClick={()=>{entry.cancelled=true;clearTimeout(entry.timer);tellResumes();}}><T>Cancel auto-resume</T></button></div>;
  }
  // Settings › Threads, after T3 Code's: where new projects go, and when sidebar chats settle.
  const TITLE_WRITERS=[['model','Memory model'],['local','Local model only'],['words','Key words, no model']];
  const SETTLE_DAYS=[[0,'Never'],[1,'After 1 day'],[3,'After 3 days'],[7,'After 7 days'],[14,'After 14 days'],[30,'After 30 days']];
  // T3 Code's settings pieces (a heading over a card of rows, a switch, a bordered dropdown) come from t3-settings.jsx.
  const SetSwitch=props=><window.VellumUI.T3Set.Switch {...props}/>;
  const SetSelect=props=><window.VellumUI.T3Set.Select {...props}/>;
  const SetSection=props=><window.VellumUI.T3Set.Section {...props}/>;
  const SetRow=props=><window.VellumUI.T3Set.Row {...props}/>;
  const APPROVALS=[{value:'ask',label:'Ask for approval'},{value:'auto',label:'Approve for me'},{value:'full',label:'Full access'}];
  const EFFORTS=[{value:'',label:'Default'},{value:'light',label:'Light'},{value:'medium',label:'Medium'},{value:'high',label:'High'},{value:'extra high',label:'Extra high'},{value:'max',label:'Max'}];
  const OPTION_KINDS=[{value:'in',label:'In'},{value:'today',label:'Today'},{value:'tomorrow',label:'Tomorrow'},...DAYS.map((day,index)=>({value:'day:'+index,label:day}))];
  const OPTION_UNITS=[{value:'minute',label:'minutes'},{value:'hour',label:'hours'},{value:'day',label:'days'}];
  function SnoozeOptions({prefs,set}){
    const options=prefs.snoozeOptions||[],save=list=>set({snoozeOptions:list});
    const change=(index,patch)=>save(options.map((option,i)=>i===index?{...option,...patch}:option));
    const kindOf=option=>option.kind==='day'?'day:'+(option.day??1):option.kind;
    const setKind=(index,value)=>{const [kind,day]=value.split(':');change(index,kind==='in'?{kind,n:options[index].n||1,unit:options[index].unit||'hour'}:{kind,day:day===undefined?undefined:Number(day),at:options[index].at||'09:00'});};
    const shown=options.map(option=>{const at=snoozeTime(option);return {at,label:snoozeName(option,at)};});
    return <SetRow stack title={window.VellumI18n.t("Snooze options")} note={window.VellumI18n.t("Choices in every snooze menu, listed soonest first. Weekdays mean the next one after today.")}>
      <div className="t3s-snooze">
        {options.map((option,index)=><div key={index} className="t3s-snooze-row">
          <SetSelect label={window.VellumI18n.t("When")} value={kindOf(option)} width={170} options={OPTION_KINDS} onChange={value=>setKind(index,value)}/>
          {option.kind==='in'?<><span className="t3s-stepper"><button type="button" aria-label={window.VellumI18n.t("Fewer")} onClick={()=>change(index,{n:Math.max(1,(option.n||1)-1)})}>−</button><b>{option.n||1}</b><button type="button" aria-label={window.VellumI18n.t("More")} onClick={()=>change(index,{n:Math.min(99,(option.n||1)+1)})}>+</button></span>
            <SetSelect label={window.VellumI18n.t("Unit")} value={option.unit||'hour'} width={150} options={OPTION_UNITS} onChange={value=>change(index,{unit:value})}/></>
            :<><span className="t3s-at"><T>at</T></span><input className="t3s-input t3s-time" type="time" value={option.at||'09:00'} aria-label={window.VellumI18n.t("Time")} onChange={event=>change(index,{at:event.target.value})}/></>}
          <span className="t3s-snooze-when"><b>{shown[index].label}</b> {whenText(shown[index].at)}</span>
          <button type="button" className="t3s-reset" aria-label={window.VellumI18n.t("Remove this option")} onClick={()=>save(options.filter((_,i)=>i!==index))}><Icon name="cross" size={14}/></button>
        </div>)}
        <p className="t3s-menu-now"><T>Menu now:</T> {[...snoozeChoices(prefs).map(choice=>choice.label),'Indefinitely'].join(' · ')}</p>
        <button type="button" className="t3s-add" disabled={options.length>=8} onClick={()=>save([...options,{kind:'in',n:2,unit:'hour'}])}><Icon name="plus" size={14}/><T>Add option</T></button>
      </div>
    </SetRow>;
  }
  function ThreadSettings({model,models=[],onModel,modelIcon,suggestNextPrompt=false,onDeviceSettings}){
    const prefs=window.VellumUI.useThreadPrefs(),set=window.VellumUI.setThreadPrefs,{data}=useProjects();
    const [shared,setShared]=window.VellumUI.T3Set.usePrefs();
    const defaults=window.VellumUI.threadDefaults||{};
    // T3 Code's "Reset all" beside a section heading, shown once anything in it differs from the default.
    const resetSection=keys=>keys.some(key=>key in defaults&&JSON.stringify(prefs[key])!==JSON.stringify(defaults[key]))?()=>set(Object.fromEntries(keys.filter(key=>key in defaults).map(key=>[key,defaults[key]]))):null;
    const vendor=entry=>{const name=String(entry.provider||entry.id.split('/')[0]||'');return name.charAt(0).toUpperCase()+name.slice(1);};
    const modelOptions=list=>list.map(entry=>({value:entry.id,label:entry.label||entry.id,icon:modelIcon?.(entry),provider:entry.id.includes('/')||entry.provider?vendor(entry):''}));
    const {ModelChip,EffortChip}=window.VellumUI.T3Set;
    const projects=data?.projects||[],scope=projects.find(project=>project.path===prefs.scope);
    const [approval,setApproval]=useState(''),[approvalError,setApprovalError]=useState('');
    useEffect(()=>{let alive=true;window.VellumApi.terminal?.approval?.().then(result=>{if(alive&&result?.mode)setApproval(result.mode);}).catch(()=>{});return()=>{alive=false;};},[]);
    const chooseApproval=async mode=>{
      setApprovalError('');
      try{const receipt=await window.VellumApi.appActions.dispatch({action_id:'terminal.approval.set',arguments:{mode}},{source:'ui'});
        if(receipt?.status!=='applied')throw new Error(receipt?.message||'Permissions could not be changed.');setApproval(receipt.result?.mode||mode);}
      catch(failure){setApprovalError(failure.message||'Permissions could not be changed.');}
    };
    const [folder,setFolder]=useState(prefs.baseDirectory),[instructions,setInstructions]=useState(prefs.titleInstructions),[advanced,setAdvanced]=useState(!!prefs.titleInstructions);
    useEffect(()=>setFolder(prefs.baseDirectory),[prefs.baseDirectory]);
    useEffect(()=>setInstructions(prefs.titleInstructions),[prefs.titleInstructions]);
    const toggle=(key,label)=><SetSwitch on={prefs[key]} label={label} onChange={on=>set({[key]:on})}/>;
    return <div className="t3s-page thread-settings">
      <window.VellumUI.T3Set.ScopeBar project={prefs.scope} projects={projects} onProject={value=>set({scope:value})}>
        {scope&&<p><T>Overrides for</T> {scope.name}<T>. Anything you leave alone follows All folders.</T></p>}
      </window.VellumUI.T3Set.ScopeBar>
      <SetSection title={window.VellumI18n.t("New folders")} onReset={resetSection(['baseDirectory','hostFolders'])}>
        <SetRow title={window.VellumI18n.t("Base directory for new folders")} note={(data?.new_root?'Leave empty to use '+data.new_root:'Leave empty to use Vellum Projects in Documents')+' when Add folder makes or clones one.'}
          reset={window.VellumI18n.t("Reset base directory for new folders")} onReset={prefs.baseDirectory?()=>set({baseDirectory:''}):null}>
          <input className="t3s-input" value={folder} placeholder={data?.new_root||'Folder on this computer'} aria-label={window.VellumI18n.t("Base directory for new folders")} spellCheck={false} onChange={event=>setFolder(event.target.value)} onBlur={()=>set({baseDirectory:folder.trim()})} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>
        </SetRow>
        <SetRow title={window.VellumI18n.t("Clone into host folders")} note={window.VellumI18n.t("Clones go to github.com/owner/repo under the folder above, like ghq.")}>{toggle('hostFolders','Clone into host folders')}</SetRow>
      </SetSection>
      <SetSection title={window.VellumI18n.t("New threads")} onReset={resetSection(['effort','fallbackModel','checkout'])}>
        <SetRow title={window.VellumI18n.t("Model")} note={models.length?'Default model and reasoning effort for new threads. You can switch both in the message box for any thread.':'Default model for new threads. Connect a provider under Providers to choose one.'}
          reset={window.VellumI18n.t("Reset default effort to default")} onReset={prefs.effort?()=>set({effort:''}):null}>
          <ModelChip label={window.VellumI18n.t("Default model")} value={model} disabled={!onModel||!models.length} none={models.length?undefined:'No models yet'} options={modelOptions(models)} onChange={onModel}/>
          <EffortChip label={window.VellumI18n.t("Default effort")} value={prefs.effort} options={EFFORTS} onChange={value=>set({effort:value})}/>
        </SetRow>
        <SetRow title={window.VellumI18n.t("Fallback model")} note={window.VellumI18n.t("Used for new threads when the default model's account is out of usage.")} reset={window.VellumI18n.t("Reset fallback model to default")} onReset={prefs.fallbackModel?()=>set({fallbackModel:''}):null}>
          <ModelChip label={window.VellumI18n.t("Fallback model")} value={prefs.fallbackModel} none="None" disabled={!models.length} options={modelOptions(models.filter(entry=>entry.id!==model))} onChange={value=>set({fallbackModel:value})}/>
        </SetRow>
        <SetRow title={window.VellumI18n.t("Permissions")} note={approvalError||'Whether threads ask before running commands on this computer.'}>
          <SetSelect label={window.VellumI18n.t("Permissions")} value={approval} width={220} options={APPROVALS} onChange={chooseApproval}/>
        </SetRow>
        <SetRow title={window.VellumI18n.t("Workspace")} note={window.VellumI18n.t("Where new threads in a folder start. You can change it under the message box before sending.")}>
          <SetSelect label={window.VellumI18n.t("Workspace")} value={prefs.checkout} width={200} options={[{value:'current',label:'Current checkout'},{value:'worktree',label:'New worktree'}]} onChange={value=>set({checkout:value})}/>
        </SetRow>
        {prefs.checkout==='worktree'&&<SetRow title={window.VellumI18n.t("New worktrees start from remote")} note={window.VellumI18n.t("Start from the latest commit of the base branch on its remote, so new work doesn't begin from a stale local branch.")}>
          <SetSwitch on={shared.startFromRemote} label={window.VellumI18n.t("New worktrees start from remote")} onChange={on=>setShared({startFromRemote:on})}/>
        </SetRow>}
      </SetSection>
      <SetSection title={window.VellumI18n.t("Snooze")} onReset={resetSection(['snoozeOptions'])}><SnoozeOptions prefs={prefs} set={set}/></SetSection>
      <SetSection title={window.VellumI18n.t("Usage limits")} onReset={resetSection(['resumeAfterLimits','snoozeAtLimits'])}>
        <SetRow title={window.VellumI18n.t("Resume after usage limits")} note={window.VellumI18n.t("Automatically resume threads when their usage limits reset. You can cancel auto-resume in each thread.")}>{toggle('resumeAfterLimits','Resume after usage limits')}</SetRow>
        <SetRow title={window.VellumI18n.t("Snooze until limits reset")} note={window.VellumI18n.t("Snooze threads until their usage limits reset. Turn on auto-resume to continue the agent after the reset.")}>{toggle('snoozeAtLimits','Snooze until limits reset')}</SetRow>
      </SetSection>
      <SetSection title={window.VellumI18n.t("Auto-settle")} onReset={resetSection(['settleOnMerge','settleAfterDays','keepPulls'])}>
        <SetRow title={window.VellumI18n.t("Auto-settle merged threads")} note={window.VellumI18n.t("Settle a thread when its pull request merges. Closed pull requests still settle automatically.")}>{toggle('settleOnMerge','Auto-settle merged threads')}</SetRow>
        <SetRow title={window.VellumI18n.t("Auto-settle inactive threads")} note={window.VellumI18n.t("Sidebar threads with no activity for this long settle automatically.")}>
          <SetSwitch on={prefs.settleAfterDays>0} label={window.VellumI18n.t("Auto-settle inactive threads")} onChange={on=>set({settleAfterDays:on?7:0})}/>
        </SetRow>
        {prefs.settleAfterDays>0&&<SetRow title={window.VellumI18n.t("Days of inactivity before auto-settle")} note={window.VellumI18n.t("Any new activity un-settles a thread automatically.")}>
          <input className="t3s-input t3s-number" type="number" min={1} max={365} value={prefs.settleAfterDays} aria-label={window.VellumI18n.t("Days of inactivity before auto-settle")} onChange={event=>{const days=Math.max(1,Math.min(365,parseInt(event.target.value,10)||1));set({settleAfterDays:days});}}/>
        </SetRow>}
        <SetRow title={window.VellumI18n.t("Keep threads with a PR")} note={window.VellumI18n.t("Inactivity does not settle threads with a pull request. Merge and close still do.")}>{toggle('keepPulls','Keep threads with a PR')}</SetRow>
      </SetSection>
      <SetSection title={window.VellumI18n.t("Text generation")} onReset={resetSection(['titleWriter','streaming','titleInstructions'])}>
        <SetRow title={window.VellumI18n.t("Text generation model")} note={window.VellumI18n.t("For thread titles and next prompt suggestions. The memory model is the one Vellum learns with; a local model keeps them on this computer.")}>
          <SetSelect label={window.VellumI18n.t("Text generation model")} value={prefs.titleWriter} options={TITLE_WRITERS.map(([value,label])=>({value,label}))} onChange={value=>set({titleWriter:value})}/>
        </SetRow>
        <SetRow title={window.VellumI18n.t("Response streaming")} note={window.VellumI18n.t("Live shows a reply as it is written. Finished paragraphs shows each paragraph once it is complete.")}>
          <SetSelect label={window.VellumI18n.t("Response streaming")} value={prefs.streaming} options={[{value:'live',label:'Live'},{value:'paragraphs',label:'Show finished paragraphs'}]} onChange={value=>set({streaming:value})}/>
        </SetRow>
        <SetRow title={window.VellumI18n.t("Suggest next prompt")} note={window.VellumI18n.t("Show a predicted next message in the empty composer after a turn, for providers that support it. Tab uses it on web and desktop, Space on mobile. Each is an extra cached request on your plan. Open threads may need a restart to pick up a change.")} reset={window.VellumI18n.t("Reset suggest next prompt to default")} onReset={suggestNextPrompt?()=>onDeviceSettings?.({suggest_next_prompt:false}):null}>
          <SetSwitch on={suggestNextPrompt} label={window.VellumI18n.t("Suggest next prompt")} disabled={!onDeviceSettings} onChange={on=>onDeviceSettings?.({suggest_next_prompt:on})}/>
        </SetRow>
        <button type="button" className="t3s-advanced" aria-expanded={advanced} onClick={()=>setAdvanced(!advanced)}><window.VellumUI.AppIcon name={advanced?'ChevronDown':'ChevronRight'} size={13}/><T>Advanced</T></button>
        {advanced&&<SetRow stack title={window.VellumI18n.t("Thread title instructions")} note={window.VellumI18n.t("Added to what the model is asked when it names a thread.")} reset={window.VellumI18n.t("Reset thread title instructions")} onReset={prefs.titleInstructions?()=>set({titleInstructions:''}):null}>
          <textarea className="t3s-input t3s-textarea" value={instructions} maxLength={300} rows={2} aria-label={window.VellumI18n.t("Thread title instructions")} placeholder={window.VellumI18n.t("Keep titles to a few words. Lead with the main subject.")} onChange={event=>setInstructions(event.target.value)} onBlur={()=>set({titleInstructions:instructions.trim()})}/>
        </SetRow>}
      </SetSection>
    </div>;
  }
  // The bottom of the sidebar: settled chats, folded away until opened (T3 Code's Settled).
  function SettledChats({chats,activeId,renderRow}){
    const prefs=window.VellumUI.useThreadPrefs(),pulls=window.VellumUI.useChatPullMap(),[open,setOpen]=useState(false);
    const snoozes=useSnoozes(),snoozed=chats.filter(chat=>!chat.archived&&chat.id in snoozes);
    const settled=chats.filter(chat=>!chat.archived&&chat.id!==activeId&&!(chat.id in snoozes)&&window.VellumUI.settledChat(chat,prefs,pulls[chat.thread_id]||pulls[chat.id]));
    return <section className="sb-settled" aria-label={window.VellumI18n.t("Settled chats")}>
      <button type="button" className="sb-settled-head" aria-expanded={open} onClick={()=>setOpen(!open)}><span><T>Settled</T></span><span className="sb-settled-count">{settled.length+snoozed.length}</span><Icon name="down" size={13}/></button>
      {open&&<div className="sb-settled-list">{settled.length?settled.map(chat=>renderRow(chat)):<p className="sb-empty"><T>Nothing has settled yet.</T></p>}
        {snoozed.length>0&&<><h4 className="sb-snoozed-h"><T>Snoozed</T></h4>{snoozed.map(chat=><div key={chat.id} className="sb-snoozed-row">{renderRow(chat)}<small>{snoozes[chat.id]?'until '+whenText(snoozes[chat.id]):'indefinitely'}</small></div>)}</>}</div>}
    </section>;
  }
  // Which chats are settled, so the lists above can leave them out.
  function useSettled(chats,activeId){
    const prefs=window.VellumUI.useThreadPrefs(),pulls=window.VellumUI.useChatPullMap();
    const snoozes=useSnoozes();
    return new Set(chats.filter(chat=>chat.id!==activeId&&(chat.id in snoozes||window.VellumUI.settledChat(chat,prefs,pulls[chat.thread_id]||pulls[chat.id]))).map(chat=>chat.id));
  }
  window.VellumUI=Object.assign(window.VellumUI||{},{SnoozeItems,snoozeChat,unsnoozeChat,modelForNewThread,EmptyStart,ThreadSettings,LimitResumeNote,useLimitResume,SettledChats,useSettled,ThreadCrumb,NewThreadHero,NewThreadBar,CheckoutControls,NewThreadButton,startThreadIn,ChatDetails,gitSteps,useChatCard,loadChatCard:loadCard,chatCard:id=>cards.get(id)||null,useBranchMenu,loadBranchMenu});
})();
