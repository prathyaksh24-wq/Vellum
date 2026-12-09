/* The card a chat's details button opens: where the chat works, its branch, and what to do with its changes.
   Laid out after T3 Code's thread details. */
(function(){
  const {useCallback,useEffect,useRef,useState}=React;
  const {Icon,Popover,Option,Size,AddProject,useActions,useOverlay,useProjects,stateOf,problem,plural,ago,refreshPulls}=window.VellumUI.githubParts;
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
        <ul>{files.map(file=><li key={file.path}><label title={file.path}><input type="checkbox" checked={!!picked[file.path]} disabled={busy} onChange={event=>setPicked({...picked,[file.path]:event.target.checked})}/><span><bdi>{file.path}</bdi></span>{file.secret?<em className="gh-amber">May hold a secret</em>:<em className={'gh-'+({added:'green',removed:'red'}[file.status]||'dim')}>{file.conflict?'conflict':file.status}</em>}</label></li>)}</ul></div>}
      <label className="gh-field">Commit message (optional)<textarea rows={3} value={message} disabled={busy} placeholder="Leave empty to have Vellum write it" onChange={event=>setMessage(event.target.value)}/></label>
      {error&&<p className="gh-problem" role="alert">{error}</p>}
      <div className="gh-dialog-actions"><button type="button" className="gh-button" disabled={busy} onClick={onClose}>Cancel</button>
        {!(base&&request)&&<button type="button" className="gh-button" disabled={off} onClick={()=>go(true)}>{step==='commit'?'Commit on new branch':'Use a new branch'}</button>}
        <button type="button" className="gh-button primary" disabled={off} onClick={()=>go(base&&request)}>{busy?'Working…':label}</button></div></Dialog>;
  }
  function PublishDialog({card,run,onClose,onDone}){
    const [name,setName]=useState(card.name.replace(/[^\w.-]+/g,'-')),[hidden,setHidden]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const go=async event=>{event.preventDefault();setBusy(true);setError('');try{onDone(await run('github.repository.publish',{path:card.home,name:name.trim(),private:hidden},'publish',true));}catch(failure){setError(problem(failure));setBusy(false);}};
    return <Dialog label="Publish repository" onClose={onClose} busy={busy}><form onSubmit={go}><label className="gh-field">Name on GitHub<input value={name} disabled={busy} maxLength={100} onChange={event=>setName(event.target.value)}/></label>
      <label className="gh-tick"><input type="checkbox" checked={hidden} disabled={busy} onChange={event=>setHidden(event.target.checked)}/>Private: only you can see it</label>
      {error&&<p className="gh-problem" role="alert">{error}</p>}
      <div className="gh-dialog-actions"><button type="button" className="gh-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="gh-button primary" disabled={busy||!/^[\w.-]+$/.test(name.trim())}>{busy?'Publishing…':'Publish'}</button></div></form></Dialog>;
  }
  function ScriptDialog({card,at,run,onClose,onDone}){
    const old=card.scripts[at],[name,setName]=useState(old?.name||''),[command,setCommand]=useState(old?.command||''),[busy,setBusy]=useState(false),[error,setError]=useState('');
    const save=async scripts=>{setBusy(true);try{await run('github.scripts.save',{path:card.home,scripts},'scripts');onDone();}catch(failure){setError(problem(failure));setBusy(false);}};
    const next={name:name.trim(),command:command.trim()};
    return <Dialog label={old?'Edit project script':'Add project script'} onClose={onClose} busy={busy}><form onSubmit={event=>{event.preventDefault();save(old?card.scripts.map((entry,index)=>index===at?next:entry):[...card.scripts,next]);}}>
      <p className="gh-quiet">A command for {card.name} that you can run from here.</p>
      <label className="gh-field">Name<input value={name} maxLength={60} placeholder="Dev server" onChange={event=>setName(event.target.value)}/></label>
      <label className="gh-field">Command<input value={command} maxLength={1000} placeholder="npm run dev" className="gh-mono" spellCheck={false} onChange={event=>setCommand(event.target.value)}/></label>
      {error&&<p className="gh-problem" role="alert">{error}</p>}
      <div className="gh-dialog-actions">{old&&<><button type="button" className="gh-button" disabled={busy} onClick={()=>save(card.scripts.filter((_,index)=>index!==at))}>Delete</button><span className="gh-grow"/></>}<button type="button" className="gh-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="gh-button primary" disabled={busy||!next.name||!next.command}>Save</button></div></form></Dialog>;
  }

  // Branches and worktrees of the chat's project.
  function BranchMenu({card,act,host,close}){
    const [data,setData]=useState(null),[error,setError]=useState(''),[text,setText]=useState('');
    const load=()=>api().branchMenu(card.folder).then(setData,failure=>setError(problem(failure)));
    useEffect(()=>{load();},[]);
    const query=text.trim().toLowerCase(),fits=name=>name.toLowerCase().includes(query);
    if(!data)return <p className="gh-quiet gh-pop-note">{error||'Loading branches…'}</p>;
    const main=data.worktrees.find(tree=>tree.main),trees=data.worktrees.filter(tree=>!tree.main&&fits(tree.branch||tree.name)),taken=new Set(data.worktrees.map(tree=>tree.branch));
    const names=data.branches.filter(name=>!taken.has(name)&&fits(name)).slice(0,80);
    const work=(...request)=>{close();act(...request);};
    const note=tree=>[tree.changes&&plural(tree.changes,'change'),ago(tree.committed_at)].filter(Boolean).join(' · ');
    return <><label className="gh-search gh-pop-search"><Icon name="search" size={14}/><input value={text} placeholder="Search branches" aria-label="Search branches" onChange={event=>setText(event.target.value)}/></label>
      <div className="gh-pop-scroll">
        {query&&!data.branches.includes(text.trim())&&<Option icon="plus" label={'Create branch '+text.trim()} onClick={()=>work('github.branch.switch',{path:card.folder,branch:text.trim(),create:true})}/>}
        {!query&&<p className="gh-pop-head">Work in</p>}
        {main&&fits('current checkout '+main.branch)&&<Option icon="folder" label="Current checkout" hint={main.branch} on={!card.worktree} title={main.path} onClick={()=>work('attach',main)}/>}
        {trees.map(tree=><Option key={tree.path} icon="branch" label={tree.branch||tree.name} hint={tree.missing?'Its folder is gone':'Worktree'+(note(tree)?' · '+note(tree):'')} title={tree.path} on={card.worktree&&tree.path===card.folder} disabled={tree.missing} onClick={()=>work('attach',tree)}
          end={!tree.locked&&<button type="button" className="gh-ghost" aria-label={'Remove worktree '+(tree.branch||tree.name)} title="Remove this worktree" onClick={()=>work('github.worktree.remove',{path:tree.path,discard_changes:tree.changes>0})}><Icon name="cross" size={12}/></button>}/>)}
        {!query&&<Option icon="plus" label="New worktree" hint="A separate folder and branch for this chat" onClick={()=>work('worktree')}/>}
        {names.length>0&&<p className="gh-pop-head">Switch branch</p>}
        {names.map(name=><Option key={name} icon="branch" label={name} onClick={()=>work('github.branch.switch',{path:card.folder,branch:name})}/>)}
      </div>
      <hr/><Option icon="copy" label="Copy branch name" disabled={!card.branch} onClick={()=>{close();navigator.clipboard.writeText(card.branch).then(()=>host.toast('Copied.'),()=>{});}}/></>;
  }

  function ChatDetails({chat,host,pinned,onPin,onOpen,onClose}){
    const id=chat.thread_id||chat.id,busyChat=!!chat.messages?.some(message=>message.streaming);
    const card=useChatCard(id),[error,setError]=useState(''),[dialog,setDialog]=useState(null),[adding,setAdding]=useState(false);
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
    const projectMenu=close=><>{(projects?.projects||[]).filter(entry=>!entry.error).map(entry=><Option key={entry.path} icon="folder" label={entry.name} hint={entry.repo||entry.path} title={entry.path} on={card?.home===entry.path} onClick={()=>{close();choose(entry.path);}}/>)}{projects?.projects.length>0&&<hr/>}<Option icon="plus" label="Add project" onClick={()=>{close();setAdding(true);}}/></>;
    const busy=!!working,git=card?.folder?gitSteps(card):null,editors=card?.editors||[],editor=editors.find(entry=>entry.id===app)||editors[0];
    const tone=card?.pull?stateOf({...card.pull,kind:'pull'}):null;
    return <section className="gh-card" aria-label="Chat details" aria-busy={busy}>{asking}{adding&&<AddProject host={host} onClose={path=>{setAdding(false);if(path)choose(path);}}/>}
      {dialog?.what.startsWith('commit')&&<CommitDialog card={card} step={dialog.what} run={run} id={id} onClose={()=>setDialog(null)} onDone={done}/>}
      {dialog?.what==='publish'&&<PublishDialog card={card} run={run} onClose={()=>setDialog(null)} onDone={done}/>}
      {dialog?.what==='script'&&<ScriptDialog card={card} at={dialog.at} run={run} onClose={()=>setDialog(null)} onDone={()=>done()}/>}
      <div className="gh-card-row gh-card-top"><Icon name="laptop"/><span title={card?.folder||''}>{card?.machine||projects?.machine||'This computer'}</span>
        <button type="button" className="gh-ghost" aria-label={pinned?'Unpin details':'Pin details'} aria-pressed={pinned} title={pinned?'Unpin':'Keep open'} onClick={onPin}><window.VellumUI.AppIcon name="Pin" size={15}/></button>
        {card?.folder&&<Popover name="Change project" className="gh-ghost" width={270} title={card.name} label={<Icon name="folder"/>}>{projectMenu}</Popover>}</div>
      {!card?!error&&<div className="gh-card-wait" role="status" aria-label="Reading the project"><i/><i/><i/></div>:!card.folder?<Popover name="Choose a project" className="gh-card-row" align="start" width={270} label={<><Icon name="folder"/><span>Choose a project</span><Icon name="down" size={13}/></>}>{projectMenu}</Popover>
      :<>
        <div className="gh-card-pair"><button type="button" className="gh-card-row" onClick={()=>open(editor.id)}><Icon name="out"/><span>Open in {editor.name}</span></button>
          <Popover name="Open in" className="gh-card-more" width={200} label={<Icon name="down" size={13}/>}>{close=>editors.map(entry=><Option key={entry.id} label={entry.name} on={entry===editor} onClick={()=>{close();open(entry.id);}}/>)}</Popover></div>
        {card.scripts.map((script,index)=><div className="gh-card-pair" key={index}><button type="button" className="gh-card-row" title={script.command} onClick={()=>{if(!pinned)onClose();host.runScript({...script,cwd:card.folder});}}><Icon name="play"/><span>{script.name}</span></button><button type="button" className="gh-card-more" aria-label={'Edit '+script.name} onClick={()=>setDialog({what:'script',at:index})}><Icon name="pencil" size={13}/></button></div>)}
        <button type="button" className="gh-card-row" onClick={()=>setDialog({what:'script',at:-1})}><Icon name="plus"/><span>Add project script</span></button>
        <hr/>
        <Popover name="Branch" className="gh-card-row" align="end" width={284} title={card.folder} disabled={busy} label={<><Icon name="branch"/><span>{card.branch||'No branch'}</span><Icon name="down" size={13}/></>}>{close=><BranchMenu card={card} act={act} host={host} close={close}/>}</Popover>
        {tone&&<button type="button" className="gh-card-row" title={card.pull.title} onClick={()=>onOpen({kind:'pull',repo:card.pull.repo,number:card.pull.number})}><Icon name={tone[0]} className={'gh-'+tone[2]}/><span>#{card.pull.number} {card.pull.title}</span></button>}
        <div className="gh-card-pair"><button type="button" className="gh-card-row" disabled={busy||git.primary.disabled} onClick={()=>step(git.primary.id)}><Icon name={busy?'ring':'mark'} spin={busy}/><span>{busy?'Working…':git.primary.label}</span></button>
          <Popover name="More git actions" className="gh-card-more" width={200} disabled={busy} label={<Icon name="down" size={13}/>}>{close=>git.items.map(entry=><Option key={entry.id} label={entry.label} disabled={entry.disabled} onClick={()=>{close();step(entry.id);}}/>)}</Popover></div>
        <button type="button" className="gh-card-row" onClick={()=>onOpen({kind:'changes',path:card.folder,branch:card.branch,base:card.compared,uncommitted:!card.compared})}><Icon name="file"/><span className="gh-card-label">Changes</span><small>{card.changes?'Uncommitted':card.compared?'vs '+card.compared:'None'}</small><Size additions={card.additions} deletions={card.deletions}/></button>
      </>}
      {(error||card?.error)&&<p className="gh-problem" role="alert">{error||card.error}</p>}
    </section>;
  }
    // ---- a new chat in a project (T3 Code's new thread) ----
  function NewThreadHero({folder,onLeave}){
    return <div className="gh-hero"><h1>What should we build in <b>{folder.name}</b>?</h1><button type="button" className="gh-hero-skip" onClick={onLeave}>or start without a project</button></div>;
  }
  // Under the composer: where the chat will work, and on which branch. It spans the composer's width.
  // checkout: 'current', or 'worktree' / 'worktree:<base branch>' for a new worktree.
  function NewThreadBar({folder,checkout,onCheckout}){
    const {data,load}=useProjects(),{run,dialog}=useActions(),project=data?.projects.find(entry=>entry.path===folder.path);
    const worktree=checkout.startsWith('worktree'),base=worktree?checkout.slice(9):'',bar=useRef(null),[problemText,setProblem]=useState('');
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
        <Option icon="folder" label="Current checkout" hint="Work in the project's own folder." on={!worktree} onClick={()=>{onCheckout('current');close();}}/>
        <Option icon="branch" label="New worktree" hint="A separate folder and branch, so your checkout is left alone." on={worktree} onClick={()=>{onCheckout('worktree');close();}}/></>}</Popover>
      <span className="gh-grow"/>
      {problemText&&<span className="gh-newbar-problem" role="alert" title={problemText}>{problemText}</span>}
      <Popover name="Branch" className="gh-newbar-item gh-newbar-branch" align="end" width={284} title={worktree?'The branch the new worktree starts from':'Switch the project to another branch'} label={<><Icon name="branch" size={14}/><span>{branchLabel}</span><Icon name="down" size={12}/></>}>{close=><BranchPicker path={folder.path} current={worktree?base:project?.branch||''} worktree={worktree} onPick={(branch,create)=>{close();switchTo(branch,create);}}/>}</Popover>
      {dialog}
    </div>;
  }
  function BranchPicker({path,current,worktree,onPick}){
    const [data,setData]=useState(null),[error,setError]=useState(''),[text,setText]=useState('');
    useEffect(()=>{api().branchMenu(path).then(setData,failure=>setError(problem(failure)));},[path]);
    if(!data)return <p className="gh-quiet gh-pop-note">{error||'Loading branches…'}</p>;
    const query=text.trim(),names=data.branches.filter(name=>name.toLowerCase().includes(query.toLowerCase())).slice(0,80);
    return <><label className="gh-search gh-pop-search"><Icon name="search" size={14}/><input autoFocus value={text} placeholder="Search branches" aria-label="Search branches" onChange={event=>setText(event.target.value)}/></label>
      <div className="gh-pop-scroll">
        {!worktree&&query&&!data.branches.includes(query)&&<Option icon="plus" label={'Create branch '+query} onClick={()=>onPick(query,true)}/>}
        <p className="gh-pop-head">{worktree?'Start the worktree from':'Switch branch'}</p>
        {worktree&&!query&&<Option icon="branch" label="The default branch" on={!current} onClick={()=>onPick('')}/>}
        {names.map(name=><Option key={name} icon="branch" label={name} on={name===current} onClick={()=>onPick(name)}/>)}
        {!names.length&&<p className="gh-quiet gh-pop-note">No branch matches.</p>}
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
    return <button type="button" className={className} data-command="chat.new" title="New chat" aria-haspopup={asks?'dialog':undefined} onClick={()=>asks?onPick():onNew(null)}>{children}</button>;
  }
  // The header's "Project / Chat": the chat's project folder, or No project.
  function ThreadCrumb({chatId,draft,onOpen}){
    const card=useChatCard(chatId),name=chatId?(card?.folder?card.name:card?'':null):draft?.name;
    if(name===null||(chatId&&!card))return null;
    return <><button type="button" className="gh-crumb" title={name?'Project: '+name:'This chat has no project'} onClick={onOpen} disabled={!chatId}><Icon name={name?'folder':'none'} size={14}/><span>{name||'No project'}</span></button><span className="gh-crumb-slash" aria-hidden="true">/</span></>;
  }
  // ---- Resume after usage limits (T3 Code): a reply a usage limit stopped runs again once the limit resets ----
  const limitHit=message=>message?.role==='assistant'&&message.responseStatus==='error'&&/usage limit|plan_exhausted/i.test(String(message.error||'')+' '+String(message.text||''));
  // When the limit resets: from Claude's or ChatGPT's own usage windows for an account model, else in an hour.
  async function limitResetAt(model){
    const engine=/^cli[:/](claude|codex)/.exec(String(model||''))?.[1];
    if(engine){
      try{
        const windows=((await window.VellumApi.engines.usage(engine,true)).windows||[]).filter(row=>row.resets_at&&Date.parse(row.resets_at)>Date.now());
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
      if(!prefs.resumeAfterLimits){if(resumes.size){resumes.forEach(entry=>clearTimeout(entry.timer));resumes.clear();tellResumes();}return;}
      for(const chat of chats){
        const last=(chat.messages||[]).at(-1),entry=resumes.get(chat.id);
        if(!limitHit(last)||old.current.has(last.id)){if(entry){clearTimeout(entry.timer);resumes.delete(chat.id);tellResumes();}continue;}
        if(entry?.messageId===last.id)continue;
        if(entry)clearTimeout(entry.timer);
        const next={messageId:last.id,at:0,cancelled:false,timer:0,run:()=>{if(resumes.get(chat.id)!==next||next.cancelled)return;clearTimeout(next.timer);resumes.delete(chat.id);tellResumes();latest.current(chat.id,last.id);}};
        resumes.set(chat.id,next);tellResumes();
        limitResetAt(chat.model).then(at=>{if(resumes.get(chat.id)!==next||next.cancelled)return;next.at=at;next.timer=setTimeout(next.run,Math.min(Math.max(at-Date.now(),5000),2147483000));tellResumes();});
      }
    },[chats,prefs.resumeAfterLimits]);
  }
  // Above the composer of a chat waiting on its limit: when it resumes, Resume now, or Cancel.
  function LimitResumeNote({chatId}){
    const entry=useResumeEntry(chatId);
    if(!entry)return null;
    const when=entry.at?new Date(entry.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):'';
    return <div className="gh-resume-note" role="status"><Icon name="ring" size={14}/><span>{when?'Usage limit reached. This thread resumes at '+when+'.':'Usage limit reached. Checking when it resets…'}</span>
      <button type="button" className="gh-ghost" onClick={entry.run}>Resume now</button>
      <button type="button" className="gh-ghost" onClick={()=>{entry.cancelled=true;clearTimeout(entry.timer);tellResumes();}}>Cancel auto-resume</button></div>;
  }
  // Settings › Threads, after T3 Code's: where new projects go, and when sidebar chats settle.
  const TITLE_WRITERS=[['model','Memory model'],['local','Local model only'],['words','Key words, no model']];
  const SETTLE_DAYS=[[0,'Never'],[1,'After 1 day'],[3,'After 3 days'],[7,'After 7 days'],[14,'After 14 days'],[30,'After 30 days']];
  function ThreadSettings(){
    const prefs=window.VellumUI.useThreadPrefs(),set=window.VellumUI.setThreadPrefs,{data}=useProjects();
    const [folder,setFolder]=useState(prefs.baseDirectory),[instructions,setInstructions]=useState(prefs.titleInstructions);
    useEffect(()=>setFolder(prefs.baseDirectory),[prefs.baseDirectory]);
    useEffect(()=>setInstructions(prefs.titleInstructions),[prefs.titleInstructions]);
    const row=(title,note,control,changed,reset)=><div className="set-row"><div>{title}<p className="cfg-note">{note}</p></div><span className="sr-end">{changed&&<button type="button" className="gh-ghost thread-reset" aria-label={reset} title={reset} onClick={changed}><window.VellumUI.AppIcon name="ArrowRotateCw" size={14}/></button>}{control}</span></div>;
    const toggle=(key,label)=><input type="checkbox" checked={!!prefs[key]} aria-label={label} onChange={event=>set({[key]:event.target.checked})}/>;
    return <section className="thread-settings">
      <div className="set-h">Threads</div>
      <p className="cfg-note">How new projects are added, what happens at a usage limit, when chats settle into Settled, how threads are named, and how replies appear.</p>
      <h3 className="thread-settings-h">New projects</h3>
      {row('Add project base directory',(data?.new_root?'Leave empty to use '+data.new_root:'Leave empty to use Vellum Projects in Documents')+' when Add project makes or clones a project.',
        <input className="thread-folder" value={folder} placeholder={data?.new_root||'Folder on this computer'} aria-label="Add project base directory" spellCheck={false} onChange={event=>setFolder(event.target.value)} onBlur={()=>set({baseDirectory:folder.trim()})} onKeyDown={event=>{if(event.key==='Enter')event.currentTarget.blur();}}/>,
        prefs.baseDirectory?()=>set({baseDirectory:''}):null,'Reset add project base directory to default')}
      {row('Clone into host folders','Clones go to github.com/owner/repo under the folder above, like ghq.',toggle('hostFolders','Clone into host folders'),prefs.hostFolders?()=>set({hostFolders:false}):null,'Reset clone into host folders to default')}
      <h3 className="thread-settings-h">Usage limits</h3>
      {row('Resume after usage limits','Automatically resume threads when their usage limits reset. You can cancel auto-resume in each thread.',toggle('resumeAfterLimits','Resume after usage limits'),prefs.resumeAfterLimits?()=>set({resumeAfterLimits:false}):null,'Reset resume after usage limits to default')}
      <h3 className="thread-settings-h">Auto-settle</h3>
      {row('Auto-settle merged threads','Settle a chat when its pull request merges. Chats whose pull request closed settle anyway.',toggle('settleOnMerge','Auto-settle merged threads'),!prefs.settleOnMerge?()=>set({settleOnMerge:true}):null,'Reset auto-settle on merge to default')}
      {row('Auto-settle inactive threads','Sidebar chats with no activity for this long settle automatically.',
        <window.VellumUI.VSelect ariaLabel="Auto-settle inactive threads" value={String(prefs.settleAfterDays)} className="pdrop-select" menuWidth={190} options={SETTLE_DAYS.map(([value,label])=>({value:String(value),label}))} onValueChange={value=>set({settleAfterDays:Number(value)})}/>,
        prefs.settleAfterDays?()=>set({settleAfterDays:0}):null,'Reset auto-settle to default')}
      {row('Keep threads with a PR','Inactivity does not settle chats with an open pull request. Merging or closing it still does.',toggle('keepPulls','Keep threads with a PR'),!prefs.keepPulls?()=>set({keepPulls:true}):null,'Reset keep threads with a PR to default')}
      <h3 className="thread-settings-h">Text generation</h3>
      {row('Text generation model','For thread titles. The memory model is the one Vellum learns with; a local model keeps titles on this computer.',
        <window.VellumUI.VSelect ariaLabel="Text generation model" value={prefs.titleWriter} className="pdrop-select" menuWidth={230} options={TITLE_WRITERS.map(([value,label])=>({value,label}))} onValueChange={value=>set({titleWriter:value})}/>,
        prefs.titleWriter!=='model'?()=>set({titleWriter:'model'}):null,'Reset text generation model to default')}
      <div className="set-row thread-instructions"><div>Thread title instructions<p className="cfg-note">Added to what the model is asked when it names a thread, for example: Keep titles to a few words. Lead with the main subject.</p>
        <textarea value={instructions} maxLength={300} rows={2} aria-label="Thread title instructions" placeholder="Keep titles to a few words. Lead with the main subject." onChange={event=>setInstructions(event.target.value)} onBlur={()=>set({titleInstructions:instructions.trim()})}/></div>
        <span className="sr-end">{prefs.titleInstructions&&<button type="button" className="gh-ghost thread-reset" aria-label="Reset thread title instructions to default" title="Reset thread title instructions to default" onClick={()=>set({titleInstructions:''})}><window.VellumUI.AppIcon name="ArrowRotateCw" size={14}/></button>}</span></div>
      <h3 className="thread-settings-h">Response streaming</h3>
      {row('Response streaming','Live shows a reply as it is written. Finished paragraphs shows each paragraph once it is complete, so the text does not shift while you read.',
        <window.VellumUI.VSelect ariaLabel="Response streaming" value={prefs.streaming} className="pdrop-select" menuWidth={230} options={[{value:'live',label:'Live'},{value:'paragraphs',label:'Show finished paragraphs'}]} onValueChange={value=>set({streaming:value})}/>,
        prefs.streaming!=='live'?()=>set({streaming:'live'}):null,'Reset response streaming to default')}
    </section>;
  }
  // The bottom of the sidebar: settled chats, folded away until opened (T3 Code's Settled).
  function SettledChats({chats,activeId,renderRow}){
    const prefs=window.VellumUI.useThreadPrefs(),pulls=window.VellumUI.useChatPullMap(),[open,setOpen]=useState(false);
    const settled=chats.filter(chat=>!chat.archived&&chat.id!==activeId&&window.VellumUI.settledChat(chat,prefs,pulls[chat.thread_id]||pulls[chat.id]));
    return <section className="sb-settled" aria-label="Settled chats">
      <button type="button" className="sb-settled-head" aria-expanded={open} onClick={()=>setOpen(!open)}><span>Settled</span><span className="sb-settled-count">{settled.length}</span><Icon name="down" size={13}/></button>
      {open&&<div className="sb-settled-list">{settled.length?settled.map(chat=>renderRow(chat)):<p className="sb-empty">Nothing has settled yet.</p>}</div>}
    </section>;
  }
  // Which chats are settled, so the lists above can leave them out.
  function useSettled(chats,activeId){
    const prefs=window.VellumUI.useThreadPrefs(),pulls=window.VellumUI.useChatPullMap();
    return new Set(chats.filter(chat=>chat.id!==activeId&&window.VellumUI.settledChat(chat,prefs,pulls[chat.thread_id]||pulls[chat.id])).map(chat=>chat.id));
  }
  window.VellumUI=Object.assign(window.VellumUI||{},{ThreadSettings,LimitResumeNote,useLimitResume,SettledChats,useSettled,ThreadCrumb,NewThreadHero,NewThreadBar,NewThreadButton,startThreadIn,ChatDetails,gitSteps,useChatCard,loadChatCard:loadCard,chatCard:id=>cards.get(id)||null});
})();
