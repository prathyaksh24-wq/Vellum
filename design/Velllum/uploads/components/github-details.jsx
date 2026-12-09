/* The card a chat's details button opens: where the chat works, its branch, and what to do with its changes.
   Laid out after T3 Code's thread details. */
(function(){
  const {useCallback,useEffect,useRef,useState}=React;
  const {Icon,Popover,Option,Size,AddProject,useActions,useOverlay,useProjects,stateOf,problem,plural,ago,refreshPulls}=window.VellumUI.githubParts;
  const api=()=>window.VellumApi.github;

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
    const [card,setCard]=useState(null),[error,setError]=useState(''),[dialog,setDialog]=useState(null),[adding,setAdding]=useState(false);
    const [app,setApp]=useState(()=>{try{return localStorage.getItem('vellum-github-open-in')||'files';}catch{return 'files';}});
    const {run,working,dialog:asking}=useActions(),{data:projects}=useProjects(),turn=useRef(0);
    const load=useCallback(async()=>{const mine=++turn.current;try{const value=await api().details(id);if(mine===turn.current){setCard(value);setError('');}}catch(failure){if(mine===turn.current)setError(problem(failure));}},[id]);
    useEffect(()=>{setCard(null);load();},[load]);
    useEffect(()=>{load();const timer=setInterval(()=>{if(!document.hidden)load();},busyChat?10000:30000);return()=>clearInterval(timer);},[load,busyChat]);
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
      {!card?!error&&<p className="gh-card-note">Loading…</p>:!card.folder?<Popover name="Choose a project" className="gh-card-row" align="start" width={270} label={<><Icon name="folder"/><span>Choose a project</span><Icon name="down" size={13}/></>}>{projectMenu}</Popover>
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
  window.VellumUI=Object.assign(window.VellumUI||{},{ChatDetails,gitSteps});
})();
