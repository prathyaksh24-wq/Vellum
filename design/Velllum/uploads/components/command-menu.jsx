(function(){
  const {useState,useEffect,useLayoutEffect,useRef,useMemo}=React;
  const Icon=props=><window.VellumUI.AppIcon {...props}/>;
  const Shared=props=><window.VellumUI.SharedRowBackground {...props}/>;
  // Ctrl+K, laid out after T3 Code's: actions first, then projects and threads; some rows open a
  // second list (New thread in…, Add project) that Backspace or the arrow leaves.
  const SOURCES=[['name','New project','Start a new Git repository from a name','FolderPlus'],['folder','Local folder','Browse a folder on disk','FolderOpen'],['url','Git URL','Clone from a remote URL','Link'],['repo','GitHub repository','Clone GitHub owner/repo','GitHub']];
  const Glyph=props=>React.createElement(window.VellumUI.WorkspaceIcon||window.VellumUI.AppIcon,props);
  const noProjects=()=>({data:null});
  function CommandMenu({runtime,chats=[],projects=[],scope='all',actions=[],onClose,onCommand,onChat,onProject,onNewIn,onAddProject}){
    const [query,setQuery]=useState(''),[active,setActive]=useState(''),[menu,setMenu]=useState(scope==='projects'?'projects':''),input=useRef(null),panel=useRef(null),previous=useRef(document.activeElement);
    const folders=((window.VellumUI.githubParts?.useProjects||noProjects)().data?.projects||[]).filter(entry=>!entry.error);
    const entries=runtime?.entries({overlay:false,browser:true})||[];
    const taken=new Set(actions.map(action=>action.command).filter(Boolean));
    const rows=useMemo(()=>{
      const q=query.trim().toLocaleLowerCase(),matches=(...text)=>!q||text.join(' ').toLocaleLowerCase().includes(q);
      const keyOf=keys=>keys&&window.VellumCommands?.displayKey?window.VellumCommands.displayKey(keys):keys;
      if(menu==='folders')return [...folders.filter(entry=>matches(entry.name,entry.path)).map(entry=>({id:'in:'+entry.path,label:entry.name,detail:entry.repo||entry.path,icon:'Folder',group:'New thread in',run:()=>onNewIn(entry)})),
        ...(matches('add project')?[{id:'add',label:'Add project',icon:'FolderPlus',group:'New thread in',menu:'sources'}]:[])];
      if(menu==='sources')return SOURCES.filter(([,label,detail])=>matches(label,detail)).map(([id,label,detail,icon])=>({id:'source:'+id,label,detail,icon,group:'Sources',run:()=>onAddProject(id)}));
      if(menu==='projects')return projects.filter(project=>matches(project.name)).map(project=>({id:'project:'+project.id,label:project.name,icon:'Folder',group:'Projects',run:()=>onProject(project.id)}));
      const actionRows=actions.filter(action=>matches(action.text||action.label,action.detail||'')).map(action=>({...action,keys:keyOf(action.keys),group:'Actions'}));
      const folderRows=q?folders.filter(entry=>matches(entry.name)).slice(0,6).map(entry=>({id:'in:'+entry.path,label:<>New thread in <b>{entry.name}</b></>,detail:entry.repo||'',icon:'Folder',group:'Projects',run:()=>onNewIn(entry)})):[];
      const projectRows=q?projects.filter(project=>matches(project.name)).slice(0,6).map(project=>({id:'project:'+project.id,label:project.name,detail:'Vellum project',icon:'Folder',group:'Projects',run:()=>onProject(project.id)})):[];
      const chatRows=chats.filter(chat=>!chat.archived&&matches(chat.title)).slice(0,q?12:5).map(chat=>({id:'chat:'+chat.id,label:chat.title,icon:'Chat',group:'Threads',detail:projects.find(project=>project.id===chat.projectId)?.name||'',run:()=>onChat(chat.id)}));
      const commandRows=entries.filter(entry=>!taken.has(entry.id)&&matches(entry.label,entry.id)).slice(0,q?18:8).map(entry=>({id:entry.id,label:entry.label,icon:'ArrowRight',keys:entry.keys?.[0]&&keyOf(entry.keys[0]),group:'Commands',run:()=>onCommand(entry.id)}));
      return [...actionRows,...folderRows,...projectRows,...chatRows,...commandRows];
    },[query,menu,scope,chats,projects,actions,folders.map(entry=>entry.path).join('|'),entries.map(entry=>entry.id).join('|')]);
    const selected=rows.find(row=>row.id===active)||rows[0];
    useEffect(()=>{input.current?.focus();return()=>{if(previous.current?.isConnected)previous.current.focus({preventScroll:true});};},[]);
    useLayoutEffect(()=>{window.dispatchEvent(new Event('vellum:shell-overlay'));return()=>requestAnimationFrame(()=>window.dispatchEvent(new Event('vellum:shell-overlay')));},[]);
    useLayoutEffect(()=>{panel.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({block:'nearest'});},[selected?.id]);
    const trail=useRef([]);
    const go=next=>{setMenu(next);setQuery('');setActive('');input.current?.focus();};
    const open=next=>{trail.current.push(menu);go(next);};
    const back=()=>go(trail.current.pop()||'');
    const choose=row=>{if(!row)return;if(row.menu)return open(row.menu);onClose();row.run?.();};
    const title=menu==='folders'?'New thread in…':menu==='sources'?'Add project':menu==='projects'?'Choose a project':'';
    return ReactDOM.createPortal(<div className="command-backdrop" data-shell-overlay="true" onPointerDown={event=>{if(event.target===event.currentTarget)onClose();}}>
      <section className="command-menu" role="dialog" aria-modal="true" aria-label={title||'Search commands, projects and threads'} onKeyDown={event=>{
        if((event.ctrlKey||event.metaKey)&&event.code==='KeyK'){event.preventDefault();event.stopPropagation();input.current?.select();}
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}
        if(event.key==='Backspace'&&!query&&menu&&scope!=='projects'){event.preventDefault();back();}
        if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)&&!event.ctrlKey&&!event.metaKey){event.preventDefault();const index=rows.indexOf(selected);setActive(rows[event.key==='Home'?0:event.key==='End'?rows.length-1:(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.id||'');}
        if(event.key==='ArrowRight'&&selected?.menu&&input.current?.selectionStart===query.length){event.preventDefault();choose(selected);}
        if(event.key==='Enter'){event.preventDefault();choose(selected);}
        if(event.key==='Tab'){event.preventDefault();input.current?.focus();}
      }}>
        <label className="command-query">{menu&&scope!=='projects'?<button type="button" className="command-back" aria-label="Back" onClick={back}><Icon name="ArrowLeft" size={16}/></button>:<Icon name="Search" size={16}/>}
          <input ref={input} role="combobox" aria-expanded="true" aria-controls="vellum-command-results" aria-activedescendant={selected?'command-result-'+selected.id:undefined} aria-label={title||'Search commands, projects and threads'} placeholder={menu?'Search…':'Search commands, projects, and threads...'} value={query} onChange={event=>{setQuery(event.target.value);setActive('');}}/></label>
        <Shared className="command-results" role="listbox" id="vellum-command-results" activeSelector='[aria-selected="true"]' refreshKey={selected?.id}>
          <div ref={panel}>{rows.map((row,index)=><React.Fragment key={row.id}>{rows[index-1]?.group!==row.group&&<h3>{row.group}</h3>}<button type="button" role="option" id={'command-result-'+row.id} aria-selected={row===selected} data-shared-row="" tabIndex={-1} className={row.detail?'command-two-line':undefined} onPointerMove={()=>setActive(row.id)} onClick={()=>choose(row)}>
            <Glyph name={row.icon||'ArrowRight'} size={16}/><span className="command-text"><span>{row.label}</span>{row.detail&&<small>{row.detail}</small>}</span>{row.keys&&<kbd>{row.keys}</kbd>}{row.menu&&<Icon name="ChevronRight" size={14}/>}</button></React.Fragment>)}
            {!rows.length&&<p className="command-empty">{menu==='folders'&&!query?'No projects yet.':'Nothing matches.'}</p>}</div>
        </Shared>
        <footer><span><kbd aria-label="Up">↑</kbd><kbd aria-label="Down">↓</kbd>Navigate</span><span><kbd>Enter</kbd>Select</span>{menu&&scope!=='projects'&&<span><kbd>Backspace</kbd>Back</span>}<span><kbd>Esc</kbd>Close</span></footer>
      </section>
    </div>,document.body);
  }
  function ShortcutReference({dictation={},numberPrimary='tabs',onNumberPrimary}){
    const [query,setQuery]=useState(''),[ready,setReady]=useState(!!window.VellumCommands);
    useEffect(()=>{const update=()=>setReady(true);window.addEventListener('vellum:commands-ready',update);return()=>window.removeEventListener('vellum:commands-ready',update);},[]);
    if(!ready)return <p>Loading shortcuts…</p>;
    const registry=window.VellumCommands;
    const entries=registry.commands.filter(command=>!command.hidden&&command.keys.length&&(!query||(command.label+' '+command.keys.join(' ')).toLowerCase().includes(query.toLowerCase())));
    const groups=[...new Set(entries.map(entry=>entry.group))];
    return <div className="shortcut-reference"><label className="shortcut-search"><Icon name="Search" size={16}/><input aria-label="Search keyboard shortcuts" placeholder="Search shortcuts" value={query} onChange={event=>setQuery(event.target.value)}/></label>
      <div className="shortcut-number-choice"><div><strong>Number keys</strong><p>Use 1–8 for a position and 9 for the last item.</p></div>{onNumberPrimary?<window.VellumUI.VSelect sharedLayout ariaLabel="Number shortcut preference" value={numberPrimary} options={[{value:'tabs',label:'Tabs primary'},{value:'chats',label:'Chats primary'}]} onValueChange={onNumberPrimary}/>:<span>{numberPrimary==='tabs'?'Tabs primary':'Chats primary'}</span>}</div>
      <p className="set-note">Ctrl+1–9 switches {numberPrimary==='tabs'?'browser tabs':'sidebar chats'}; Alt+1–9 switches {numberPrimary==='tabs'?'sidebar chats':'browser tabs'}. Text editors and open popups keep their own editing keys.</p>
      {groups.map(group=><section className="sc-group" key={group}><h3 className="sc-grp-h">{group}</h3>{entries.filter(entry=>entry.group===group).map(entry=><div className="sc-row" key={entry.id}><span className="sc-label">{entry.label}{entry.scope==='browser'&&<small>Browser focus</small>}</span><span className="sc-keys">{entry.keys.map(key=><kbd className="kbd" key={key}>{registry.displayKey(key)}</kbd>)}</span></div>)}</section>)}
      {!query&&<section className="sc-group"><h3 className="sc-grp-h">Dictation and editing</h3>{[['Toggle dictation',dictation.toggle_shortcut],['Hold to dictate',dictation.hold_shortcut],['Send message','Enter'],['New line','Shift+Enter']].map(([label,key])=><div className="sc-row" key={label}><span>{label}</span><kbd className="kbd">{key||'Not assigned'}</kbd></div>)}</section>}
      {!query&&<section className="sc-group"><h3 className="sc-grp-h">Not available yet</h3>{registry.unavailable.map(item=><div className="shortcut-unavailable" key={item.label}><strong>{item.label}</strong><p>{item.reason}</p></div>)}</section>}
    </div>;
  }
  function SurfaceFind({onFind,onClose,label='Find on this page'}){
    const [text,setText]=useState(''),input=useRef(null),previous=useRef(document.activeElement),last=useRef('');
    useEffect(()=>{input.current?.focus();return()=>{if(previous.current?.isConnected)previous.current.focus({preventScroll:true});};},[]);
    useEffect(()=>{const timer=setTimeout(()=>{if(last.current!==text){last.current=text;onFind(text,false,true);}},180);return()=>clearTimeout(timer);},[text]);
    useLayoutEffect(()=>{window.dispatchEvent(new Event('vellum:shell-overlay'));return()=>requestAnimationFrame(()=>window.dispatchEvent(new Event('vellum:shell-overlay')));},[]);
    return <div className="surface-find" data-shell-overlay="true" role="search" aria-label={label} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();}if(event.key==='Enter'){event.preventDefault();onFind(text,true,!event.shiftKey);}}}><input ref={input} aria-label={label} value={text} placeholder="Find…" onChange={event=>setText(event.target.value)}/><button type="button" title="Previous result" aria-label="Previous result" disabled={!text} onClick={()=>onFind(text,true,false)}><Icon name="ChevronLeft" size={16}/></button><button type="button" title="Next result" aria-label="Next result" disabled={!text} onClick={()=>onFind(text,true,true)}><Icon name="ChevronRight" size={16}/></button><button type="button" title="Close find" aria-label="Close find" onClick={onClose}><Icon name="X" size={16}/></button></div>;
  }
  window.VellumUI=Object.assign(window.VellumUI||{},{CommandMenu,ShortcutReference,SurfaceFind});
})();
