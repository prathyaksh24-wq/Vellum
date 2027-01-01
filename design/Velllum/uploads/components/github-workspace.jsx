/* GitHub: the pull request and issue pages, and the bar a chat shows when its own pull request needs something.
   Laid out after T3 Code's pages and Claude Code's pull-request bar, in Vellum's colors. */
(function(){
  const {useCallback,useEffect,useMemo,useRef,useState}=React;
  const api=()=>window.VellumApi.github;
  const uid=()=>Math.random().toString(36).slice(2,10)+Math.random().toString(36).slice(2,6);
  const plural=(count,word,many=word+'s')=>count+' '+(count===1?word:many);

  // ---- icons (16px, drawn for Vellum) ----
  const SHAPES={
    pull:<><circle cx="4" cy="3.5" r="1.75"/><circle cx="4" cy="12.5" r="1.75"/><circle cx="12" cy="12.5" r="1.75"/><path d="M4 5.3v5.4M12 10.7V6a2 2 0 0 0-2-2H7.4M9.2 2 7.2 4l2 2"/></>,
    merged:<><circle cx="4" cy="3.5" r="1.75"/><circle cx="4" cy="12.5" r="1.75"/><circle cx="12" cy="8.5" r="1.75"/><path d="M4 5.3v5.4M4.3 5.2c.6 2 2.6 3.3 5.9 3.3"/></>,
    closed:<><circle cx="4" cy="3.5" r="1.75"/><circle cx="4" cy="12.5" r="1.75"/><circle cx="12" cy="12.5" r="1.75"/><path d="M4 5.3v5.4M12 10.7V8M10.2 2.4l3.6 3.6M13.8 2.4l-3.6 3.6"/></>,
    issue:<><circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="1.3" fill="currentColor" stroke="none"/></>,
    done:<><circle cx="8" cy="8" r="6"/><path d="m5.4 8.2 1.8 1.8 3.4-3.8"/></>,
    branch:<><circle cx="4.5" cy="3.5" r="1.75"/><circle cx="4.5" cy="12.5" r="1.75"/><circle cx="11.5" cy="4.5" r="1.75"/><path d="M4.5 5.3v5.4M11.5 6.3c0 2.6-3.4 2.2-6.3 3.6"/></>,
    check:<path d="m3.2 8.4 3.1 3.1 6.5-7"/>,
    cross:<path d="m4 4 8 8M12 4l-8 8"/>,
    skip:<path d="M4 8h8"/>,
    dot:<circle cx="8" cy="8" r="3" fill="currentColor" stroke="none"/>,
    ring:<circle cx="8" cy="8" r="5.6" strokeDasharray="24 12"/>,
    back:<path d="M9.8 3.5 5.3 8l4.5 4.5"/>,
    down:<path d="m4.5 6.5 3.5 3.5 3.5-3.5"/>,
    out:<path d="M6 3.5H3.5v9h9V10M9 3.5h3.5V7M12.3 3.7 7.5 8.5"/>,
    refresh:<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.8v2.7h-2.7"/>,
    search:<><circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3.3 3.3"/></>,
    chat:<path d="M13.5 8a5.5 5.5 0 0 1-8 4.9l-3 .8.8-2.9A5.5 5.5 0 1 1 13.5 8z"/>,
    plus:<path d="M8 3.5v9M3.5 8h9"/>,
    file:<path d="M4 2.5h5l3 3v8H4zM9 2.5v3h3"/>,
    warn:<path d="M8 2.6 14.2 13H1.8zM8 6.6v3M8 11.2v.1"/>,
    note:<path d="M2.8 3.5h10.4v7.6H8.4L5.4 13.4v-2.3H2.8z"/>,
    commit:<><circle cx="8" cy="8" r="2.6"/><path d="M2 8h3.4M10.6 8H14"/></>,
    folder:<path d="M2 12.5v-9h4l1.5 1.8H14v7.2z"/>,
    clock:<><circle cx="8" cy="8" r="6"/><path d="M8 4.6V8l2.4 1.6"/></>,
    laptop:<path d="M3.5 3.5h9v6.8h-9zM1.8 12.6h12.4"/>,
    globe:<><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c-4 4-4 8 0 12M8 2c4 4 4 8 0 12"/></>,
    eye:<><path d="M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.9"/></>,
    pencil:<path d="m3 13 .6-2.8 7.2-7.2 2.2 2.2-7.2 7.2zM9.4 4.4l2.2 2.2"/>,
    play:<path d="M4.8 3v10l8-5z"/>,
    copy:<path d="M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3"/>,
    sort:<path d="M4.8 3v10M2.6 10.8 4.8 13 7 10.8M9 4h5M9 8h4M9 12h3"/>,
    filter:<path d="M2 4h12M4.4 8h7.2M6.6 12h2.8"/>,
    next:<path d="m6.2 3.5 4.5 4.5-4.5 4.5"/>,
    none:<rect x="2.6" y="2.6" width="10.8" height="10.8" rx="1.6" strokeDasharray="2.2 1.8"/>,
    person:<><circle cx="8" cy="5.4" r="2.6"/><path d="M3 13.6c.6-2.6 2.6-4 5-4s4.4 1.4 5 4"/></>,
    tag:<><path d="M2.5 2.5h5.3l5.7 5.7-5.3 5.3-5.7-5.7z"/><circle cx="5.4" cy="5.4" r=".9"/></>,
    stack:<path d="M8 2.2 14 5.2 8 8.2 2 5.2zM2 8l6 3 6-3M2 10.8l6 3 6-3"/>,
    bookmark:<path d="M4 2.5h8v11L8 10.6l-4 2.9z"/>,
    plug:<path d="M5.5 2v3M10.5 2v3M3.8 5h8.4v2.6a4.2 4.2 0 0 1-8.4 0zM8 11.8V14"/>,
    alert:<path fill="currentColor" strokeWidth="1" d="M8 2 15 14H1z"/>,
    bad:<><circle cx="8" cy="8" r="6"/><path d="m5.9 5.9 4.2 4.2M10.1 5.9l-4.2 4.2"/></>,
    mark:<path fill="currentColor" stroke="none" d="M8 1.2a6.9 6.9 0 0 0-2.2 13.4c.35.06.47-.15.47-.33v-1.2c-1.9.41-2.3-.82-2.3-.82-.32-.8-.77-1.01-.77-1.01-.63-.43.05-.42.05-.42.69.05 1.06.71 1.06.71.62 1.05 1.61.75 2 .57.07-.44.25-.75.44-.92-1.53-.17-3.14-.77-3.14-3.41 0-.75.27-1.37.71-1.85-.07-.18-.31-.88.07-1.83 0 0 .58-.18 1.9.71a6.6 6.6 0 0 1 3.45 0c1.32-.89 1.9-.71 1.9-.71.37.95.14 1.65.07 1.83.44.48.7 1.1.7 1.85 0 2.65-1.61 3.23-3.15 3.4.25.21.47.63.47 1.28v1.89c0 .18.12.4.47.33A6.9 6.9 0 0 0 8 1.2z"/>,
  };
  function Icon({name,size=16,className='',spin=false}){
    return <svg className={'gh-icon '+className+(spin?' gh-spin':'')} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SHAPES[name]}</svg>;
  }
  const STATE={open:['pull','Open','green'],draft:['pull','Draft','dim'],merged:['merged','Merged','purple'],closed:['closed','Closed','red']};
  const stateOf=item=>item.kind==='issue'?(item.state==='open'?['issue','Open','green']:['done','Closed','purple']):STATE[item.state]||STATE.open;
  const CHECK={failing:['cross','red'],cancelled:['skip','dim'],running:['ring','amber'],passed:['check','green'],skipped:['skip','dim']};
  const CheckIcon=({state,size=14})=><Icon name={CHECK[state][0]} size={size} className={'gh-'+CHECK[state][1]} spin={state==='running'}/>;

  function ago(value){
    const at=typeof value==='number'?value*1000:Date.parse(value);if(!Number.isFinite(at)||!at)return '';
    const seconds=Math.max(0,(Date.now()-at)/1000);
    for(const [size,unit] of [[31536000,'y'],[2592000,'mo'],[604800,'w'],[86400,'d'],[3600,'h'],[60,'m']])if(seconds>=size)return Math.floor(seconds/size)+unit+' ago';
    return 'just now';
  }
  const took=seconds=>seconds>=3600?Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m':seconds>=60?Math.floor(seconds/60)+'m '+seconds%60+'s':seconds?seconds+'s':'';
  const Size=({additions,deletions})=>additions||deletions?<span className="gh-size"><b>+{additions.toLocaleString()}</b><i>−{deletions.toLocaleString()}</i></span>:null;
  // GitHub text: the HTML it allows is not shown.
  const HIDDEN_TAG=/<\/?(?:img|details|summary|sub|sup|br|p|div|picture|source|h\d|table|tbody|thead|tr|td|th|a|kbd|b|i|em|strong|ul|ol|li|hr)\b[^>]*>/iy;
  // Read from the start, skipping comments (an unclosed one hides the rest) and the tags GitHub allows; anything else is
  // kept as written. React shows what is left as text, never as HTML.
  const skipped=text=>{
    let out='',at=0;
    while(at<text.length){
      const next=text.indexOf('<',at);
      if(next<0){out+=text.slice(at);break;}
      out+=text.slice(at,next);
      if(text.startsWith('<!--',next)){const close=text.indexOf('-->',next+4);at=close<0?text.length:close+3;continue;}
      HIDDEN_TAG.lastIndex=next;const tag=HIDDEN_TAG.exec(text);
      if(tag){at=next+tag[0].length;continue;}
      out+='<';at=next+1;
    }
    return out;
  };
  // Again until nothing changes, so what was skipped can never leave a new tag or comment behind.
  const plain=text=>{let value=String(text||''),last;do{last=value;value=skipped(value);}while(value!==last);return value.replace(/\n{3,}/g,'\n\n').trim();};
  const Markdown=({text})=>{const value=plain(text);return value?<div className="gh-markdown"><window.VellumUI.AnswerMarkdown text={value}/></div>:null;};
  const problem=error=>String(error?.detail?.message||(typeof error?.detail==='string'?error.detail:'')||error?.message||'GitHub did not answer.');
  function checkCounts(pull){
    const counts={failing:0,cancelled:0,running:0,passed:0,skipped:0};
    for(const check of pull?.check_list||[])counts[check.state]++;
    return counts;
  }
  function checkSummary(pull){
    const counts=checkCounts(pull),total=(pull?.check_list||[]).length;
    if(!total)return null;
    if(counts.failing)return{state:'failing',text:plural(counts.failing,'check')+' failing'};
    if(counts.running)return{state:'running',text:plural(counts.running,'check')+' running'};
    if(counts.cancelled)return{state:'cancelled',text:plural(counts.cancelled,'check')+' cancelled'};
    return{state:'passed',text:'All checks passed'};
  }
  const openThreads=pull=>(pull?.threads||[]).filter(thread=>!thread.resolved&&!thread.outdated);

  // ---- changes: typed App Actions, with a confirmation when Vellum asks for one ----
  function useActions(){
    const [asking,setAsking]=useState(null),[working,setWorking]=useState('');
    // reviewed: the user just read and pressed the button for exactly this, so the confirmation isn't asked twice.
    const run=useCallback(async(action_id,args,name=action_id,reviewed=false)=>{
      const request={request_id:'github_'+crypto.randomUUID(),action_id,arguments:args};
      setWorking(name);
      try{
        let receipt=await window.VellumApi.appActions.dispatch(request,{source:'ui'});
        if(receipt.status==='confirmation_required'){
          const yes=reviewed||await new Promise(resolve=>setAsking({message:receipt.message,title:action_id==='github.worktree.remove'?'Remove':action_id==='github.pull.merge'?'Merge':args.pull_request?'Create PR':args.push?'Push':'Continue',resolve}));
          setAsking(null);
          if(!yes){await window.VellumApi.appActions.cancel(receipt.confirmation.token,{source:'ui'}).catch(()=>{});return null;}
          receipt=await window.VellumApi.appActions.confirm(receipt.confirmation.token,request,{source:'ui'});
        }
        if(receipt.status!=='applied')throw new Error(receipt.message||'GitHub did not do that.');
        if(FOLDER_ACTIONS.has(action_id))foldersChanged();
        return {...receipt.result,message:receipt.message};
      }finally{setWorking('');}
    },[]);
    const dialog=asking&&<Confirm {...asking}/>;
    return{run,working,dialog};
  }
  function Confirm({message,title,resolve}){
    const ref=useRef(null);
    useEffect(()=>{ref.current?.focus();const key=event=>{if(event.key==='Escape'){event.stopPropagation();resolve(false);}};document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);},[]);
    return ReactDOM.createPortal(<div className="gh-scrim" onMouseDown={event=>{if(event.target===event.currentTarget)resolve(false);}}>
      <div className="gh-dialog" role="alertdialog" aria-modal="true" aria-label={title}><p>{message}</p><div className="gh-dialog-actions">
        <button type="button" className="gh-button" onClick={()=>resolve(false)}><T>Cancel</T></button>
        <button type="button" ref={ref} className={'gh-button primary'+(title==='Remove'?' danger':'')} onClick={()=>resolve(true)}>{title}</button></div></div>
    </div>,document.body);
  }

  // Give a chat its worktree, then send it the work. A chat already on this pull request carries on.
  async function startWork(host,run,{kind,repo='',number=0,path='',base='',branch='',task='',fresh=false}){
    const {links}=await api().links();
    const known=!fresh&&number&&kind!=='review'?links.find(link=>link.repo.toLowerCase()===repo.toLowerCase()&&link.number===number&&host.hasChat(link.conversation_id)):null;
    const id=known?.conversation_id||host.newId();
    const made=await run('github.worktree.create',{repo,path,base,branch,pull:kind==='fix_issue'?0:number,conversation_id:id},kind||'worktree');
    if(!made)return null;
    const text=task||(kind?(await api().prompt({kind,repo,number,conversation_id:id})).prompt:'');
    if(text)await host.send(text,id,{show:true});
    return{id,...made};
  }

  // ---- diff ----
  function useChoice(key,fallback){
    const [value,setValue]=useState(()=>{try{return localStorage.getItem('vellum-github-'+key)||fallback;}catch{return fallback;}});
    return[value,next=>{setValue(next);try{localStorage.setItem('vellum-github-'+key,next);}catch{}}];
  }
  function Line({row,side,split}){
    if(!row)return <td className="gh-line gh-blank" colSpan={2}/>;
    const number=side==='left'?row.before:row.after;
    const mark=row.kind==='add'?'+':row.kind==='del'?'−':' ';
    return <><td className={'gh-number gh-'+row.kind}>{split?number:row.before}</td>{!split&&<td className={'gh-number gh-'+row.kind}>{row.after}</td>}<td className={'gh-line gh-'+row.kind}><span className="gh-mark">{mark}</span>{row.text}</td></>;
  }
  function Remarks({thread,columns}){
    return <tr className="gh-remarks"><td colSpan={columns}><div className="gh-remark-box" data-resolved={thread.resolved}>{thread.comments.map(said=><div key={said.id} className="gh-remark"><header><b>{said.author}</b><time>{ago(said.at)}</time>{thread.resolved&&<span><T>Resolved</T></span>}</header><Markdown text={said.body}/></div>)}</div></td></tr>;
  }
  function FileDiff({file,layout,wrap,spaces,viewed,onViewed,threads,closed}){
    const [open,setOpen]=useState(!closed&&!viewed);
    const {parsePatch,pairs,ignoreSpaces}=window.VellumUI.githubDiff;
    const hunks=useMemo(()=>open?parsePatch(file.patch).map(hunk=>({...hunk,rows:spaces?ignoreSpaces(hunk.rows):hunk.rows})):[],[file.patch,open,spaces]);
    const split=layout==='split',columns=split?4:3;
    const at=row=>row?.after?threads.filter(thread=>thread.line===row.after):[];
    return <section className="gh-file" id={'gh-file-'+file.index} data-viewed={viewed}>
      <header className="gh-file-head">
        <button type="button" className="gh-file-name" aria-expanded={open} onClick={()=>setOpen(!open)}><Icon name="down" size={13} className={open?'':'gh-turned'}/><span>{file.previous_path&&<i>{file.previous_path} → </i>}{file.path}</span></button>
        {file.status!=='modified'&&<span className={'gh-tag gh-'+({added:'green',removed:'red'}[file.status]||'dim')}>{file.status}</span>}
        <Size additions={file.additions} deletions={file.deletions}/>
        {onViewed&&<label className="gh-viewed"><input type="checkbox" checked={viewed} onChange={event=>{onViewed(event.target.checked);setOpen(!event.target.checked);}}/><T>Viewed</T></label>}
      </header>
      {open&&(file.patch?<div className={'gh-code'+(wrap?' gh-wrap':'')}><table className={split?'gh-split':''}>{split&&<colgroup><col className="gh-col-n"/><col/><col className="gh-col-n"/><col/></colgroup>}<tbody>{hunks.map((hunk,index)=><React.Fragment key={index}>
        <tr className="gh-hunk"><td colSpan={columns}>{hunk.label||'Line '+hunk.start}</td></tr>
        {split?pairs(hunk.rows).map(([left,right],n)=><React.Fragment key={n}><tr>{left?.kind==='note'?<td colSpan={4} className="gh-note">{left.text}</td>:<><Line row={left} side="left" split/><Line row={right} side="right" split/></>}</tr>{at(right).map((thread,i)=><Remarks key={i} thread={thread} columns={4}/>)}</React.Fragment>)
          :hunk.rows.map((row,n)=><React.Fragment key={n}><tr>{row.kind==='note'?<td colSpan={3} className="gh-note">{row.text}</td>:<Line row={row}/>}</tr>{at(row).map((thread,i)=><Remarks key={i} thread={thread} columns={3}/>)}</React.Fragment>)}
      </React.Fragment>)}</tbody></table></div>:<p className="gh-quiet gh-file-note">{file.note||'No changes to show.'}</p>)}
    </section>;
  }
  function Diff({data,error,threads=[],viewKey,toolbar}){
    const [layout,setLayout]=useChoice('layout','stacked'),[wrap,setWrap]=useChoice('wrap',''),[spaces,setSpaces]=useChoice('spaces','');
    const [seen,setSeen]=useState({});
    useEffect(()=>{try{setSeen(JSON.parse(localStorage.getItem('vellum-github-viewed')||'{}')[viewKey]||{});}catch{setSeen({});}},[viewKey]);
    const mark=(path,on)=>setSeen(current=>{
      const next={...current};if(on)next[path]=1;else delete next[path];
      try{const all=JSON.parse(localStorage.getItem('vellum-github-viewed')||'{}');delete all[viewKey];localStorage.setItem('vellum-github-viewed',JSON.stringify({...Object.fromEntries(Object.entries(all).slice(-39)),[viewKey]:next}));}catch{}
      return next;
    });
    const files=data?.files||[];
    const tree=useMemo(()=>window.VellumUI.githubDiff.fileTree(files),[files]);
    // Very large changes start folded so the page stays quick.
    const folded=useMemo(()=>{let rows=0;return files.map(file=>{const size=file.patch.split('\n').length;rows+=size;return size>500||rows>4000;});},[files]);
    if(error)return <p className="gh-problem" role="alert">{error}</p>;
    if(!data)return <Loading label={window.VellumI18n.t("Loading the changes")}/>;
    if(!files.length)return <p className="gh-empty"><T>No changes yet.</T></p>;
    const viewed=files.filter(file=>seen[file.path]).length;
    const jump=index=>document.getElementById('gh-file-'+index)?.scrollIntoView({block:'start',behavior:'auto'});
    return <div className="gh-diff">
      <div className="gh-diff-bar"><span>{plural(files.length,'file')}{data.truncated?' (first '+files.length+')':''}</span><Size additions={files.reduce((sum,file)=>sum+file.additions,0)} deletions={files.reduce((sum,file)=>sum+file.deletions,0)}/>
        {viewKey&&viewed>0&&<span className="gh-quiet">{viewed} <T>viewed</T></span>}<span className="gh-grow"/>{toolbar}
        <div className="gh-segment" role="group" aria-label={window.VellumI18n.t("Diff layout")}>{[['stacked','Stacked'],['split','Split']].map(([id,label])=><button type="button" key={id} aria-pressed={layout===id} onClick={()=>setLayout(id)}>{label}</button>)}</div>
        <button type="button" className="gh-toggle" aria-pressed={!!wrap} onClick={()=>setWrap(wrap?'':'1')}><T>Wrap lines</T></button>
        <button type="button" className="gh-toggle" aria-pressed={!!spaces} onClick={()=>setSpaces(spaces?'':'1')}><T>Hide whitespace</T></button></div>
      <div className="gh-diff-body"><nav className="gh-tree" aria-label={window.VellumI18n.t("Changed files")}>{tree.map((row,index)=>row.folder?<div key={index} className="gh-tree-folder" style={{paddingLeft:8+row.depth*12}}>{row.folder}</div>
        :<button type="button" key={index} title={row.file.path} data-viewed={!!seen[row.file.path]} style={{paddingLeft:8+row.depth*12}} onClick={()=>jump(row.index)}><Icon name={seen[row.file.path]?'check':'file'} size={13}/><span>{row.name}</span><Size additions={row.file.additions} deletions={row.file.deletions}/></button>)}</nav>
        <div className="gh-files">{files.map((file,index)=><FileDiff key={viewKey+file.path} file={{...file,index}} layout={layout} wrap={!!wrap} spaces={!!spaces} closed={folded[index]} viewed={!!seen[file.path]} onViewed={viewKey?on=>mark(file.path,on):null} threads={threads.filter(thread=>thread.path===file.path&&!thread.outdated)}/>)}</div></div>
    </div>;
  }
  const Loading=({label='Loading'})=><div className="gh-loading" role="status"><Icon name="ring" spin/><span>{label}…</span></div>;

  // ---- checks ----
  // What went wrong is at the end of a log.
  const logEnd=node=>{if(node)node.scrollTop=node.scrollHeight;};
  function CheckRow({repo,check}){
    const [log,setLog]=useState(null),[open,setOpen]=useState(false);
    const show=async()=>{setOpen(!open);if(!log)try{setLog(await api().log(repo,check.job_id));}catch(error){setLog({text:problem(error)});}};
    const canRead=check.job_id>0&&check.state!=='running';
    return <li className="gh-check"><div className="gh-check-row"><CheckIcon state={check.state}/><span className="gh-check-name">{check.group&&<i>{check.group} / </i>}{check.name}</span>
      {check.detail&&<span className="gh-quiet gh-check-detail">{check.detail}</span>}<span className="gh-grow"/><span className="gh-quiet">{check.state==='running'?'Running':took(check.seconds)}</span>
      {canRead&&<button type="button" className="gh-link" aria-expanded={open} onClick={show}>{open?'Hide log':'Log'}</button>}
      {check.url&&<a className="gh-ghost" href={check.url} target="_blank" rel="noreferrer" aria-label={'Open '+check.name+' on GitHub'}><Icon name="out" size={13}/></a>}</div>
      {open&&(log?<pre className="gh-log" tabIndex="0" ref={logEnd}>{log.text||'The log is empty.'}</pre>:<Loading label={window.VellumI18n.t("Reading the log")}/>)}</li>;
  }
  function Checks({pull}){
    const [all,setAll]=useState(false);
    const list=pull.check_list,groups=[['Needs attention',list.filter(check=>['failing','cancelled'].includes(check.state))],['Running',list.filter(check=>check.state==='running')]].filter(([,rows])=>rows.length);
    const rest=list.filter(check=>['passed','skipped'].includes(check.state)),shown=all||!groups.length;
    if(!list.length)return <p className="gh-empty"><T>No checks run on this pull request.</T></p>;
    return <div className="gh-checks">{groups.map(([label,rows])=><section key={label}><h3>{label}</h3><ul>{rows.map(check=><CheckRow key={check.id} repo={pull.repo} check={check}/>)}</ul></section>)}
      {rest.length>0&&<section><h3><T>Completed</T>{groups.length>0&&<button type="button" className="gh-link" onClick={()=>setAll(!all)}>{all?'Show fewer':'Show all '+rest.length}</button>}</h3>{shown&&<ul>{rest.map(check=><CheckRow key={check.id} repo={pull.repo} check={check}/>)}</ul>}</section>}</div>;
  }

  // ---- one pull request or issue ----
  function Switch({on,label,disabled,onChange,title}){
    return <button type="button" role="switch" aria-checked={on} className="gh-switch" disabled={disabled} title={title} onClick={()=>onChange(!on)}><span className="gh-switch-track"><i/></span>{label}</button>;
  }
  function Menu({label,items,primary=false,disabled}){
    const [open,setOpen]=useState(false),ref=useRef(null);
    useEffect(()=>{if(!open)return;const close=event=>{if(event.type==='keydown'?event.key==='Escape':!ref.current?.contains(event.target))setOpen(false);};document.addEventListener('pointerdown',close);document.addEventListener('keydown',close);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',close);};},[open]);
    return <div className="gh-menu" ref={ref}><button type="button" className={'gh-button'+(primary?' primary':'')} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)}>{label}<Icon name="down" size={12}/></button>
      {open&&<div className="gh-menu-list" role="menu">{items.map(item=><button type="button" role="menuitem" key={item.label} disabled={item.disabled} onClick={()=>{setOpen(false);item.run();}}>{item.label}{item.hint&&<small>{item.hint}</small>}</button>)}</div>}</div>;
  }
  function Comment({onPost,busy,placeholder='Write a comment',label='Comment'}){
    const [text,setText]=useState('');
    return <form className="gh-comment" onSubmit={async event=>{event.preventDefault();if(text.trim()&&await onPost(text.trim()))setText('');}}><textarea value={text} rows={3} placeholder={placeholder} aria-label={placeholder} onChange={event=>setText(event.target.value)}/><button type="submit" className="gh-button" disabled={busy||!text.trim()}>{label}</button></form>;
  }
  function Timeline({detail}){
    const says={approved:'approved',changes_requested:'asked for changes',dismissed:'had their review dismissed',commented:'reviewed'};
    if(!detail.timeline.length)return <p className="gh-empty"><T>Nothing has happened here yet.</T></p>;
    return <ol className="gh-timeline">{detail.timeline.map(event=>event.kind==='commit'
      ?<li key={event.id} className="gh-event"><Icon name="commit" className="gh-dim"/><span className="gh-event-line">{event.body}</span><code>{event.id.slice(0,7)}</code><time>{ago(event.at)}</time></li>
      :<li key={event.id} className="gh-event gh-said"><Icon name={event.state==='approved'?'check':event.state==='changes_requested'?'cross':'note'} className={event.state==='approved'?'gh-green':event.state==='changes_requested'?'gh-red':'gh-dim'}/><div><header><b>{event.author}</b> {event.kind==='review'?says[event.state]||'reviewed':'commented'}<time>{ago(event.at)}</time></header><Markdown text={event.body}/></div></li>)}</ol>;
  }
  function Detail({target,host,onBack,onChanged}){
    const {repo,number,kind}=target,key=repo+'#'+number;
    const [detail,setDetail]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[tab,setTab]=useState('summary'),[files,setFiles]=useState(null),[fileError,setFileError]=useState(''),[links,setLinks]=useState([]);
    const {run,working,dialog}=useActions(),alive=useRef(true);
    const load=useCallback(async()=>{
      try{
        const [value,known]=await Promise.all([kind==='issue'?api().issue(repo,number):api().pull(repo,number),api().links()]);
        if(alive.current){setDetail(value);setLinks(known.links);setError('');}
      }catch(failure){if(alive.current)setError(problem(failure));}
    },[key,kind]);
    useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;};},[load]);
    const running=detail?.check_list?.some(check=>check.state==='running')||detail?.mergeable==='unknown'&&['open','draft'].includes(detail?.state);
    useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden)load();},running?20000:90000);return()=>clearInterval(timer);},[load,running]);
    useEffect(()=>{
      if(tab!=='code'||kind==='issue')return;let current=true;setFileError('');
      api().files(repo,number).then(value=>current&&setFiles(value),failure=>current&&setFileError(problem(failure)));
      return()=>{current=false;};
    },[tab,key,detail?.head_sha]);
    const attempt=async work=>{setNotice('');setError('');try{const value=await work();if(value===null)return false;if(value?.message)setNotice(value.message);await load();onChanged?.();return true;}catch(failure){setError(problem(failure));return false;}};
    const start=(what,options={})=>attempt(()=>startWork(host,run,{kind:what,repo,number,...options}).then(value=>value&&{...value,message:''}));
    const update=(change,body='')=>attempt(()=>run('github.item.update',{repo,number,kind,change,body},change,!!body));
    const back=onBack&&<button type="button" className="gh-ghost gh-back" aria-label={window.VellumI18n.t("Back to the list")} onClick={onBack}><Icon name="back"/></button>;
    if(!detail)return <div className="gh-detail"><header className="gh-detail-head">{back}</header>{error?<p className="gh-problem" role="alert">{error} <button type="button" className="gh-link" onClick={load}><T>Try again</T></button></p>:<Loading/>}</div>;
    const [icon,label,tone]=stateOf(detail),open=['open','draft'].includes(detail.state),pull=kind!=='issue';
    const counts=checkCounts(detail),waiting=openThreads(detail),summary=checkSummary(detail);
    const link=links.find(entry=>entry.repo.toLowerCase()===repo.toLowerCase()&&entry.number===number&&host.hasChat(entry.conversation_id));
    const canFix=pull&&open&&!detail.fork&&detail.can_merge,busy=!!working;
    const needs=[
      counts.failing&&{key:'checks',icon:'cross',tone:'red',text:plural(counts.failing,'check')+' failing',action:'Fix',run:()=>start('fix_checks')},
      detail.conflict&&{key:'conflict',icon:'warn',tone:'amber',text:'Conflicts with '+detail.base,action:'Resolve',run:()=>start('resolve_conflicts')},
      waiting.length&&{key:'comments',icon:'note',tone:'amber',text:plural(waiting.length,'open review comment'),action:'Address',run:()=>start('address_comments')},
    ].filter(Boolean);
    const setAutoFix=on=>attempt(async()=>{
      let id=link?.conversation_id;
      if(!id&&on){id=host.newId();const made=await run('github.worktree.create',{repo,pull:number,conversation_id:id},'auto-fix');if(!made)return null;host.expect(id);}
      const value=await run('github.chat.link',{conversation_id:id,repo,number,auto_fix:on},'auto-fix');
      if(on)host.checkNow();
      return value;
    });
    const tabs=pull?[['summary','Summary'],['code','Code',detail.changed_files],['checks','Checks',detail.check_list.length],['timeline','Timeline',detail.timeline.length]]:[['summary','Summary'],['timeline','Comments',detail.timeline.length]];
    const blocked=detail.state==='draft'||detail.conflict||detail.merge_state==='blocked';
    const more=pull?[
      open&&{label:'Approve',run:()=>update('approve'),disabled:detail.author===detail.viewer},
      open&&detail.merge_state==='behind'&&{label:'Update branch',run:()=>update('update_branch')},
      counts.failing+counts.cancelled>0&&{label:'Rerun failed checks',run:()=>update('rerun_checks')},
      detail.state==='draft'&&{label:'Ready for review',run:()=>update('ready')},
      detail.state==='open'&&{label:'Change to draft',run:()=>update('draft')},
      open&&{label:'Close pull request',run:()=>update('close')},detail.state==='closed'&&{label:'Reopen',run:()=>update('reopen')},
    ].filter(Boolean):[{label:open?'Close issue':'Reopen issue',run:()=>update(open?'close':'reopen')}];
    return <article className="gh-detail" aria-busy={busy}>{dialog}
      <header className="gh-detail-head">{back}<span className={'gh-state gh-'+tone}><Icon name={icon} size={14}/>{label}</span><span className="gh-quiet">{repo} #{number}</span><span className="gh-grow"/>
        {link&&<button type="button" className="gh-button" onClick={()=>host.openChat(link.conversation_id)}><Icon name="chat" size={14}/><T>Open chat</T></button>}
        {pull&&open&&<Menu label={window.VellumI18n.t("Review")} disabled={busy} items={[{label:'Review in a chat',hint:'Reads it and lists problems',run:()=>start('review',{fresh:true})},...(canFix?[{label:'Review and fix',hint:'Then pushes the fixes',run:()=>start('review_and_fix')}]:[])]}/>}
        {!pull&&open&&<button type="button" className="gh-button primary" disabled={busy} onClick={()=>start('fix_issue',{fresh:true})}><T>Fix in a chat</T></button>}
        {pull&&detail.state==='open'&&detail.can_merge&&detail.merge_methods.length>0&&<Menu primary={!needs.length} label={window.VellumI18n.t("Merge")} disabled={busy||blocked&&detail.conflict} items={detail.merge_methods.map(method=>({label:{squash:'Squash and merge',merge:'Merge commit',rebase:'Rebase and merge'}[method],run:()=>attempt(()=>run('github.pull.merge',{repo,number,method,head_sha:detail.head_sha},'merge'))}))}/>}
        {detail.can_update&&more.length>0&&<Menu label={window.VellumI18n.t("More")} disabled={busy} items={more}/>}
        <button type="button" className="gh-ghost" aria-label={window.VellumI18n.t("Refresh")} onClick={load}><Icon name="refresh"/></button>
        <a className="gh-ghost" href={detail.url} target="_blank" rel="noreferrer" aria-label={window.VellumI18n.t("Open on GitHub")}><Icon name="out"/></a></header>
      <div className="gh-detail-title"><h2>{detail.title}</h2><p className="gh-meta"><b>{detail.author}</b>{pull&&<><span className="gh-branches"><code>{detail.head}</code><span aria-label={window.VellumI18n.t("into")}>→</span><code>{detail.base}</code></span><Size additions={detail.additions} deletions={detail.deletions}/></>}<span><T>updated</T> {ago(detail.updated_at)}</span>{detail.fork&&<span><T>from a fork</T></span>}</p></div>
      {working&&['fix_checks','resolve_conflicts','address_comments','review','review_and_fix','fix_issue','auto-fix'].includes(working)&&<p className="gh-working" role="status"><Icon name="ring" spin/><T>Setting up a worktree for this</T> {pull?'pull request':'issue'}…</p>}
      {error&&<p className="gh-problem" role="alert">{error}</p>}{notice&&!error&&<p className="gh-notice" role="status">{notice}</p>}
      {pull&&open&&(needs.length>0||canFix)&&<div className="gh-needs">{needs.map(need=><div key={need.key}><Icon name={need.icon} size={14} className={'gh-'+need.tone}/><span>{need.text}</span><span className="gh-grow"/>{canFix&&<button type="button" className="gh-button" disabled={busy} onClick={need.run}>{need.action}</button>}</div>)}
        {!needs.length&&summary&&<div><CheckIcon state={summary.state}/><span>{summary.text}</span></div>}
        {canFix&&<div className="gh-auto"><Switch on={!!link?.auto_fix} label={window.VellumI18n.t("Auto-fix")} disabled={busy} onChange={setAutoFix}/><span className="gh-quiet">{link?.paused||'Vellum fixes failing checks, conflicts and review comments while it’s open.'}</span></div>}</div>}
      <nav className="gh-tabs" role="tablist" aria-label={pull?'Pull request':'Issue'}>{tabs.map(([id,name,count])=><button type="button" role="tab" key={id} aria-selected={tab===id} onClick={()=>setTab(id)}>{name}{count>0&&<span>{count}</span>}</button>)}</nav>
      <div className={'gh-tab-body gh-tab-'+tab} role="tabpanel">
        {tab==='summary'&&<div className="gh-summary"><div className="gh-body">{plain(detail.body)?<Markdown text={detail.body}/>:<p className="gh-quiet"><T>No description.</T></p>}</div>
          {(detail.labels.length>0||detail.reviewers.length>0||detail.assignees.length>0||detail.review)&&<dl className="gh-facts">{detail.review&&<><dt><T>Review</T></dt><dd>{{approved:'Approved',changes_requested:'Changes requested',review_required:'Review required'}[detail.review]||detail.review}</dd></>}{detail.reviewers.length>0&&<><dt><T>Waiting on</T></dt><dd>{detail.reviewers.join(', ')}</dd></>}{detail.assignees.length>0&&<><dt><T>Assigned to</T></dt><dd>{detail.assignees.join(', ')}</dd></>}{detail.labels.length>0&&<><dt><T>Labels</T></dt><dd>{detail.labels.map(entry=>entry.name).join(', ')}</dd></>}</dl>}
          {waiting.length>0&&<section className="gh-open-threads"><h3><T>Open review comments</T></h3>{waiting.map((thread,index)=><div className="gh-remark-box" key={index}><p className="gh-remark-place">{thread.path}{thread.line?':'+thread.line:''}</p>{thread.comments.map(said=><div key={said.id} className="gh-remark"><header><b>{said.author}</b><time>{ago(said.at)}</time></header><Markdown text={said.body}/></div>)}</div>)}</section>}</div>}
        {tab==='code'&&<Diff data={files} error={fileError} threads={detail.threads} viewKey={key+'@'+detail.head_sha.slice(0,10)}/>}
        {tab==='checks'&&<Checks pull={detail}/>}
        {tab==='timeline'&&<><Timeline detail={detail}/><Comment busy={busy} onPost={text=>update('comment',text)}/></>}
      </div>
    </article>;
  }

  // ---- small panels that open from a button ----
  const useOverlay=()=>React.useLayoutEffect(()=>{const tell=()=>window.dispatchEvent(new Event('vellum:shell-overlay'));tell();return()=>requestAnimationFrame(tell);},[]);
  function PopoverPanel({anchor,width,align,label,onClose,children,panelClass=''}){
    const ref=useRef(null),[place,setPlace]=useState({visibility:'hidden'});
    useOverlay();
    React.useLayoutEffect(()=>{
      const put=()=>{
        const box=anchor.current?.getBoundingClientRect();if(!box)return;
        const below=innerHeight-box.bottom-14,above=box.top-14,up=below<240&&above>below,wide=Math.min(width,innerWidth-16);
        setPlace({width:wide,left:Math.max(8,Math.min(align==='start'?box.left:box.right-wide,innerWidth-wide-8)),maxHeight:Math.min(480,up?above:below),...(up?{bottom:innerHeight-box.top+5}:{top:box.bottom+5})});
      };
      put();window.addEventListener('resize',put);return()=>window.removeEventListener('resize',put);
    },[]);
    useEffect(()=>{
      (ref.current?.querySelector('input')||ref.current?.querySelector('button:not(:disabled)'))?.focus({preventScroll:true});
      const key=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose();anchor.current?.focus({preventScroll:true});}};
      const outside=event=>{if(!ref.current?.contains(event.target)&&!anchor.current?.contains(event.target)&&!event.target.closest?.('.gh-scrim'))onClose();};
      document.addEventListener('keydown',key,true);document.addEventListener('pointerdown',outside,true);
      return()=>{document.removeEventListener('keydown',key,true);document.removeEventListener('pointerdown',outside,true);};
    },[]);
    const move=event=>{
      if(!['ArrowDown','ArrowUp'].includes(event.key))return;event.preventDefault();
      const rows=[...ref.current.querySelectorAll('input,button:not(:disabled)')],index=rows.indexOf(document.activeElement);
      rows[(index+(event.key==='ArrowDown'?1:rows.length-1))%rows.length]?.focus();
    };
    return ReactDOM.createPortal(<div ref={ref} className={'gh-pop '+panelClass} role="dialog" aria-label={label} data-card-popup="" data-shell-overlay="true" style={place} onKeyDown={move}>{children(onClose)}</div>,document.body);
  }
  function Popover({label,name,width=250,align='end',className='gh-tool',title,disabled,panelClass,children}){
    const [open,setOpen]=useState(false),button=useRef(null),close=useCallback(()=>setOpen(false),[]);
    return <><button type="button" ref={button} className={className} aria-haspopup="dialog" aria-expanded={open} aria-label={name} title={title} disabled={disabled} onClick={()=>setOpen(!open)}>{label}</button>
      {open&&<PopoverPanel anchor={button} width={width} align={align} label={name} panelClass={panelClass} onClose={close}>{children}</PopoverPanel>}</>;
  }
  const Option=({icon,label,hint,on,onClick,disabled,end,title})=><div className="gh-option-row"><button type="button" className="gh-option" aria-pressed={on} disabled={disabled} title={title} onClick={onClick}>{icon&&<Icon name={icon} size={15}/>}<span>{label}{hint&&<small>{hint}</small>}</span>{on&&<Icon name="check" size={14}/>}</button>{end}</div>;

  // ---- Threads settings (T3 Code's): kept on this device ----
  const THREAD_DEFAULTS={settleOnMerge:true,settleAfterDays:0,keepPulls:true,baseDirectory:'',hostFolders:false,resumeAfterLimits:false,titleWriter:'model',titleInstructions:'',streaming:'live',checkout:'current',effort:'',fallbackModel:'',snoozeAtLimits:false,
    snoozeOptions:[{kind:'in',n:1,unit:'hour'},{kind:'in',n:3,unit:'hour'},{kind:'today',at:'18:00'},{kind:'tomorrow',at:'09:00'},{kind:'day',day:1,at:'09:00'}]};
  const threadWatchers=new Set();
  const threadPrefs=()=>{try{return {...THREAD_DEFAULTS,...JSON.parse(localStorage.getItem('vellum-thread-settings')||'{}')};}catch{return {...THREAD_DEFAULTS};}};
  let threadSnapshot=JSON.stringify(threadPrefs());
  const setThreadPrefs=patch=>{const next={...threadPrefs(),...patch};try{localStorage.setItem('vellum-thread-settings',JSON.stringify(next));}catch{}threadSnapshot=JSON.stringify(next);threadWatchers.forEach(tell=>tell());};
  const useThreadPrefs=()=>JSON.parse(React.useSyncExternalStore(tell=>{threadWatchers.add(tell);return()=>threadWatchers.delete(tell);},()=>threadSnapshot));
  // A sidebar chat settles (moves to Settled) when its pull request is done, or after a quiet spell.
  // Any new activity brings it back, because this is worked out from the chat each time.
  function settledChat(chat,prefs,pull,now=Date.now()){
    if(chat.pinned||chat.messages?.some(message=>message.streaming))return false;
    const state=pull?.state;
    if(state==='closed'||state==='merged'&&prefs.settleOnMerge)return true;
    if(!prefs.settleAfterDays)return false;
    if(prefs.keepPulls&&(state==='open'||state==='draft'))return false;
    const at=Date.parse(chat.updated_at||chat.created_at||'');
    return !!at&&now-at>prefs.settleAfterDays*86400000;
  }

  // ---- projects: the folders the user added ----
  let projectData=null;const projectWatchers=new Set();
  async function loadProjects(){
    const next=await api().projects();
    if(JSON.stringify(next)!==JSON.stringify(projectData)){projectData=next;projectWatchers.forEach(tell=>tell());window.dispatchEvent(new Event('vellum:github-projects'));}
    return next;
  }
  // One list of folders (ADR 0012): the sidebar's Folders and this list are the same, so a change on either side
  // reloads both. The sidebar listens for the same event.
  const FOLDER_ACTIONS=new Set(['github.repository.add','github.repository.forget','github.repository.publish','github.worktree.create']);
  const foldersChanged=()=>window.dispatchEvent(new Event('vellum:folders-changed'));
  window.addEventListener('vellum:folders-changed',()=>{loadProjects().catch(()=>{});});
  function useProjects(){
    const data=React.useSyncExternalStore(tell=>{projectWatchers.add(tell);return()=>projectWatchers.delete(tell);},()=>projectData);
    const [error,setError]=useState('');
    const load=useCallback(()=>loadProjects().then(()=>setError(''),failure=>setError(problem(failure))),[]);
    useEffect(()=>{load();},[load]);
    return{data,error,load};
  }
  const WAYS=[['name','plus','New folder','Start a new folder with Git, from a name'],['folder','folder','Local folder','Browse a folder on disk'],['url','globe','Git URL','Clone from a remote URL'],['repo','mark','GitHub repository','Clone GitHub owner/repo']];
  const STEPS={menu:'Add a folder',name:'Folder name',folder:'Folder on this computer',url:'https://github.com/owner/repo.git',repo:'Search repositories, or owner/repo',branch:'Branch to check out',destination:'Folder to put it in'};
  // The user's GitHub repositories, kept between openings (and across restarts) so the list shows at once.
  let repoCache=(()=>{try{return JSON.parse(localStorage.getItem('vellum-gh-repos')||'null');}catch{return null;}})(),repoLoading=null;
  function loadRepos(){
    repoLoading||=api().repositories().then(value=>{repoCache=value.repositories;try{localStorage.setItem('vellum-gh-repos',JSON.stringify(repoCache));}catch{}return repoCache;}).finally(()=>{setTimeout(()=>{repoLoading=null;},60000);});
    return repoLoading;
  }
  setTimeout(()=>{if(window.VellumApi?.github)loadRepos().catch(()=>{});},5000);
  // T3 Code's "Add project": four ways in, then one line to fill in.
  function AddProject({host,onClose,onBack,start='menu'}){
    const {data}=useProjects(),{run}=useActions();
    const [step,setStep]=useState(start),[text,setText]=useState(''),[at,setAt]=useState(0),[source,setSource]=useState({}),[busy,setBusy]=useState(''),[error,setError]=useState('');
    const [repos,setRepos]=useState(repoCache),[listing,setListing]=useState(null),[found,setFound]=useState([]),[hits,setHits]=useState(null),[branches,setBranches]=useState(null);
    const prefs=threadPrefs(),input=useRef(null),panel=useRef(null),root=prefs.baseDirectory.trim()||data?.new_root||'',slash=root.includes('\\')?'\\':'/';
    // Threads settings: clones go under github.com/owner, like ghq.
    const hostFolder=(url,repo)=>{
      if(!prefs.hostFolders)return root+slash;
      const parts=repo?['github.com',repo.split('/')[0]]:(/^(?:https?:\/\/|ssh:\/\/)?(?:[^@\/]+@)?([^\/:]+)[\/:]([^\/]+)\//.exec(url)||[]).slice(1);
      return parts.length===2?[root,...parts].join(slash)+slash:root+slash;
    };
    const inFolder=step==='folder'||step==='destination';
    useOverlay();
    useEffect(()=>{loadRepos().then(setRepos,failure=>{if(!repoCache)setRepos({error:problem(failure)});});},[]);
    // Typing searches GitHub too, for repositories that aren't the user's own.
    useEffect(()=>{
      if(step!=='repo'||text.trim().length<2){setHits(null);return;}let on=true;
      const timer=setTimeout(()=>api().repositories(text.trim()).then(value=>on&&setHits(value.repositories),()=>{}),280);
      return()=>{on=false;clearTimeout(timer);};
    },[step,text]);
    useEffect(()=>{if(step!=='branch'||!source.repo)return;let on=true;setBranches(null);api().repoBranches(source.repo).then(value=>on&&setBranches(value),failure=>on&&setBranches({error:problem(failure),branches:[]}));return()=>{on=false;};},[step,source.repo]);
    useEffect(()=>{input.current?.focus();},[step]);
    useEffect(()=>{if(step==='folder'&&!found.length)api().found().then(value=>setFound(value.found),()=>{});},[step]);
    useEffect(()=>{
      if(!inFolder)return;let on=true;
      const timer=setTimeout(()=>api().folders(text).then(value=>{if(!on)return;setListing(value);if(!text&&step==='folder')setText(value.path+slash);},failure=>on&&setListing({error:problem(failure),folders:[]})),text?120:0);
      return()=>{on=false;clearTimeout(timer);};
    },[inFolder,text]);
    useEffect(()=>{panel.current?.querySelector('[data-at=true]')?.scrollIntoView({block:'nearest'});},[at]);
    // Back: from a branch to its repositories, from the first step to where this was opened from (Ctrl+K's Add project).
    const goBack=()=>{if(step==='branch')return go('repo');if(step==='destination'&&source.repo)return go('branch');if(onBack&&(step===start||step==='menu')){onClose();return onBack();}go('menu');};
    const go=(next,value='')=>{setStep(next);setText(value);setAt(['folder','destination'].includes(next)?-1:0);setListing(null);setError('');};
    const enter=path=>{setText(path.replace(/[\\/]+$/,'')+slash);setAt(-1);input.current?.focus();};
    const query=text.trim().toLowerCase(),list=Array.isArray(repos)?repos:[];
    const rows=step==='menu'?WAYS.filter(([,,label,hint])=>(label+hint).toLowerCase().includes(query)).map(([id,icon,label,hint])=>({key:id,icon,label,hint,badge:id==='repo'&&repos?.error?'Set up':'',run:()=>id==='repo'&&repos?.error?(onClose(),host.openPlugins()):go(id)}))
      :step==='repo'?[...new Set([...(/^[\w-]+\/[\w.-]+$/.test(text.trim())?[text.trim()]:[]),...list.filter(name=>name.toLowerCase().includes(query)),...(hits||[])])].slice(0,60).map(name=>({key:name,icon:'mark',label:name,hint:list.includes(name)?'':'On GitHub',run:()=>{setSource({repo:name});go('branch');}}))
      :step==='branch'?(branches?.branches||[]).filter(name=>!query||name.toLowerCase().includes(query)).slice(0,80).map(name=>({key:'branch:'+name,icon:'branch',label:name,hint:name===branches.default?'Default branch':'',run:()=>{setSource({...source,branch:name===branches.default?'':name});go('destination',hostFolder('',source.repo));}}))
      :inFolder?[...(listing?.parent?[{key:'..',icon:'back',label:'..',run:()=>enter(listing.parent)}]:[]),...(listing?.folders||[]).map(entry=>({key:entry.path,icon:'folder',label:entry.name,badge:entry.git?'Git':'',run:()=>enter(entry.path)})),
        ...(step==='folder'?found.filter(path=>!query||path.toLowerCase().startsWith(query)).map(path=>({key:'found:'+path,icon:'branch',label:path.split(/[\\/]/).at(-1),hint:path,group:'Git repositories on this computer',run:()=>add({path},'Adding it')})):[])]:[];
    const add=async(args,doing)=>{
      setBusy(doing);setError('');
      try{
        // A folder, not a Vellum Project (ADR 0012): it joins the sidebar's Folders; a project links it only when asked.
        const made=await run('github.repository.add',args);
        await loadProjects().catch(()=>{});
        onClose(made.path);
      }catch(failure){setError(problem(failure));}finally{setBusy('');}
    };
    const place=text.trim().replace(/[\\/]+$/,''),leaf=place.split(/[\\/]/).at(-1),parent=place.slice(0,-leaf.length).replace(/[\\/]+$/,'')+slash;
    const tooBroad=step==='folder'&&!!listing?.broad&&!listing.git;
    const finish=()=>{
      if(busy)return;
      if(step==='name'&&text.trim())return add({name:text.trim(),...(prefs.baseDirectory.trim()?{parent:prefs.baseDirectory.trim()}:{})},'Making it');
      if(step==='url'&&text.trim()){setSource({url:text.trim()});return go('destination',hostFolder(text.trim()));}
      if(step==='folder'&&listing&&!listing.error&&!tooBroad)return listing.exists?add({path:place||text.trim(),init:true},'Adding it'):add({name:leaf,parent},'Making it');
      if(step==='destination'&&place)return add({...source,parent:place},'Copying it to this computer');
    };
    const hint=busy?'':step==='name'?(text.trim()?'Press Enter to make '+root+slash+text.trim():'Press Enter to make the folder.')
      :step==='url'?'Enter a Git clone URL and press Enter to continue.':step==='repo'?(repos?'Choose a repository, or enter its path and press Enter.':'Looking up your repositories…')
      :step==='branch'?(branches?.error||(branches?'Choose the branch '+source.repo+' checks out.':'Looking up the branches of '+source.repo+'…'))
      :step==='destination'?'Choose a destination and press Enter to clone '+(source.repo||source.url)+(source.branch?' on '+source.branch:'')+'.'
      :step==='folder'?(!listing||listing.error?'':tooBroad?'Choose a folder, or type its path.':!listing.exists?'Press Enter to create this folder and add it.':listing.git?'Press Enter to add this folder.':'Press Enter to add this folder. Vellum sets up Git in it.'):'';
    const key=event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(busy)return;step==='menu'?onClose():goBack();}
      else if(event.key==='Backspace'&&!text&&(step!=='menu'||onBack)){event.preventDefault();goBack();}
      else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const low=inFolder?-1:0,count=rows.length-low;setAt(value=>low+((value-low+(event.key==='ArrowDown'?1:count-1))%count+count)%count);}
      else if(event.key==='Enter'&&event.target===input.current){event.preventDefault();const row=rows[at];if(row&&!busy&&(step!=='url'&&step!=='name'))row.run();else finish();}
    };
    return ReactDOM.createPortal(<div className="gh-scrim gh-scrim-top" data-card-popup="" data-shell-overlay="true" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)onClose();}}>
      <section className="gh-palette" role="dialog" aria-modal="true" aria-label={window.VellumI18n.t("Add a folder")} onKeyDown={key}>
        <div className="gh-palette-line">{step==='menu'&&!onBack?<Icon name="search"/>:<button type="button" className="gh-ghost" aria-label={window.VellumI18n.t("Back")} disabled={!!busy} onClick={goBack}><Icon name="back"/></button>}
          <input ref={input} value={text} disabled={!!busy} placeholder={STEPS[step]} aria-label={STEPS[step]} spellCheck={false} onChange={event=>{setText(event.target.value);setAt(inFolder?-1:0);setError('');}}/>
          {['name','folder','destination'].includes(step)&&<button type="button" className="gh-button primary" disabled={!!busy||!text.trim()||tooBroad} onClick={finish}>{step==='name'?'Create':step==='destination'?'Clone':'Use folder'}</button>}</div>
        {rows.length>0&&!busy&&<div className="gh-palette-rows" ref={panel} role="listbox" aria-label={window.VellumI18n.t("Choices")}>{rows.map((row,index)=><React.Fragment key={row.key}>{row.group&&rows[index-1]?.group!==row.group&&<p className="gh-palette-group">{row.group}</p>}
          <button type="button" role="option" tabIndex={-1} aria-selected={index===at} data-at={index===at} onPointerMove={()=>{if(!inFolder)setAt(index);}} onClick={row.run}><Icon name={row.icon}/><span>{row.label}{row.hint&&<small>{row.hint}</small>}</span>{row.badge&&<em>{row.badge}</em>}</button></React.Fragment>)}</div>}
        {busy&&<p className="gh-working" role="status"><Icon name="ring" spin/>{busy}…</p>}
        {(error||listing?.error&&inFolder)&&<p className="gh-problem" role="alert">{error||listing.error}</p>}
        {hint&&<footer>{hint}</footer>}
      </section></div>,document.body);
  }

  // ---- lists ----
  const Avatar=({login,url,size=16})=>url?<img className="gh-avatar" src={url} width={size} height={size} alt="" loading="lazy" referrerPolicy="no-referrer" title={login}/>:<span className="gh-avatar" style={{width:size,height:size}} title={login} aria-hidden="true">{(login||'?')[0].toUpperCase()}</span>;
  const Label=({label})=><span className="gh-label" style={/^[0-9a-f]{6}$/i.test(label.color)?{'--label':'#'+label.color}:undefined}>{label.name}</span>;
  function ItemRow({item,active,onSelect}){
    const [icon,label,tone]=stateOf(item),pull=item.kind==='pull';
    return <li><button type="button" className="gh-item" aria-current={active?'true':undefined} onClick={onSelect}>
      <span className={'gh-item-state gh-'+tone}><Icon name={icon}/><span className="gh-sr">{label}</span>{item.conflict&&<span className="gh-item-warn" title={window.VellumI18n.t("Conflicts with its base branch")}><Icon name="alert" size={10}/></span>}</span>
      <span className="gh-item-main"><span className="gh-item-title"><code>#{item.number}</code><span>{item.title}</span>{item.checks==='failing'&&<span title={window.VellumI18n.t("Checks failing")}><Icon name="bad" size={14} className="gh-red"/></span>}{item.checks==='running'&&<span title={window.VellumI18n.t("Checks running")}><Icon name="ring" size={13} className="gh-amber" spin/></span>}</span>
        <span className="gh-item-meta"><Avatar login={item.author} url={item.avatar}/><span>{item.author}</span>{pull&&<span className="gh-item-repo">{item.repo}</span>}{item.labels.slice(0,4).map(entry=><Label key={entry.name} label={entry}/>)}</span></span>
      <span className="gh-item-end">{pull?<><Size additions={item.additions} deletions={item.deletions}/><time>{ago(item.updated_at)}</time></>
        :<span className="gh-item-side">{item.people.slice(0,3).map(person=><Avatar key={person.login} login={person.login} url={person.avatar} size={18}/>)}{item.comments>0&&<span className="gh-item-talk" title={plural(item.comments,'comment')}><Icon name="chat" size={13}/>{item.comments}</span>}<time>{ago(item.updated_at)}</time></span>}</span></button></li>;
  }
  const ANY={sort:'updated',state:'open',scope:'all',repo:'',review:'',checks:'',draft:'',author:'',label:''};
  const SORTS={pull:[['updated','Recently updated'],['created','Newest'],['oldest','Oldest'],['largest','Largest shown'],['smallest','Smallest shown']],issue:[['updated','Recently updated'],['created','Newest'],['oldest','Oldest']]};
  // T3 Code's Filters: one row per filter, its choices open beside it. Author and
  // Labels list what the loaded items carry; options null means "fill in from the list".
  const FILTERS={pull:[['state','State','pull',[['all','All','stack'],['open','Open','pull'],['closed','Closed','closed'],['merged','Merged','merged']]],
      ['scope','Involvement','stack',[['all','All'],['mine','Authored'],['review','Review requested'],['assigned','Assigned'],['mentioned','Mentioned']]],
      ['author','Author','person',null],['label','Labels','tag',null],
      ['draft','Draft','stack',[['','All'],['hide','Ready'],['only','Draft']]],
      ['review','Review','stack',[['','All'],['approved','Approved'],['changes','Changes requested'],['required','Review required'],['none','No reviews']]],
      ['checks','Checks','stack',[['','All'],['passing','Passing'],['failing','Failing'],['pending','Pending']]]],
    issue:[['state','State','issue',[['all','All','stack'],['open','Open','issue'],['closed','Closed','done']]],
      ['scope','Involvement','stack',[['all','All'],['mine','Authored'],['assigned','Assigned'],['mentioned','Mentioned']]],
      ['author','Author','person',null],['label','Labels','tag',null]]};
  const filterRows=(kind,seen,projects)=>[...FILTERS[kind].map(([key,label,icon,options])=>[key,label,icon,options||(key==='author'?[['','Anyone'],['@me','Me'],...seen.authors.map(name=>[name,name])]:[['','Any'],...seen.labels.map(name=>[name,name])])]),
    ['repo','Repository','stack',[['','All repositories'],...projects.filter(entry=>entry.repo).map(entry=>[entry.repo,entry.name])]]];
  // Search words for the filters GitHub only takes as text.
  const filterWords=filters=>[filters.author&&'author:'+filters.author,filters.label&&'label:"'+filters.label.replace(/"/g,'')+'"'].filter(Boolean).join(' ');
  function FilterMenu({kind,filters,set,seen,projects,onClear}){
    const [open,setOpen]=useState(''),[top,setTop]=useState(0),root=useRef(null);
    const rows=filterRows(kind,seen,projects),current=rows.find(row=>row[0]===open);
    const shown=([key,,,options])=>(options.find(([id])=>id===(filters[key]||''))||[0,filters[key]])[1];
    const changed=FILTERS[kind].some(([key])=>(filters[key]||'')!==ANY[key]);
    const show=(key,event)=>{setOpen(key);setTop(event.currentTarget.offsetTop);};
    const into=event=>{event.preventDefault();requestAnimationFrame(()=>root.current?.querySelector('.gh-cascade-sub [aria-checked="true"],.gh-cascade-sub button')?.focus());};
    return <div className="gh-cascade" ref={root}>
      <div className="gh-cascade-main">{rows.map(row=><React.Fragment key={row[0]}>{row[0]==='repo'&&<hr/>}<button type="button" className="gh-cascade-row" aria-haspopup="menu" aria-expanded={open===row[0]}
        onPointerEnter={event=>show(row[0],event)} onFocus={event=>show(row[0],event)} onClick={event=>show(row[0],event)} onKeyDown={event=>{if(event.key==='ArrowRight'||event.key==='Enter')into(event);}}>
        <Icon name={row[2]} size={15}/><span>{row[1]}</span><small>{shown(row)}</small><Icon name="next" size={12}/></button></React.Fragment>)}
        {changed&&<><hr/><button type="button" className="gh-cascade-row gh-cascade-clear" onPointerEnter={()=>setOpen('')} onClick={onClear}><Icon name="cross" size={13}/><span><T>Clear filters</T></span></button></>}</div>
      {current&&<div className="gh-cascade-sub" role="menu" aria-label={current[1]} style={{top:Math.max(0,top-5),...((root.current?.getBoundingClientRect().right||0)+214>innerWidth?{left:'auto',right:'calc(100% + 11px)'}:{})}} onKeyDown={event=>{if(event.key==='ArrowLeft'||event.key==='Backspace'){event.preventDefault();root.current?.querySelector('[aria-expanded="true"]')?.focus();}}}>
        <h4>{current[1]}</h4>{current[0]==='label'&&!seen.labels.length&&<p className="gh-cascade-note"><T>No labels on these items yet.</T></p>}
        {current[3].map(([id,name,icon])=><button type="button" role="menuitemradio" key={id} aria-checked={(filters[current[0]]||'')===id} className="gh-cascade-row" onClick={()=>set(current[0],id)}>
          {icon?<Icon name={icon} size={15}/>:current[0]==='author'&&id&&id!=='@me'?<Avatar login={id} size={15}/>:null}<span>{name}</span>{(filters[current[0]]||'')===id&&<Icon name="check" size={14}/>}</button>)}</div>}
    </div>;
  }
  const GROUPS=[['reviewing','Reviewing','eye'],['authored','Authored','pencil'],['others','Others','pull']];
  function useStored(key,fallback){
    const [value,setValue]=useState(()=>{try{return JSON.parse(localStorage.getItem('vellum-github-'+key))||fallback;}catch{return fallback;}});
    return[value,next=>{setValue(next);try{localStorage.setItem('vellum-github-'+key,JSON.stringify(next));}catch{}}];
  }
  function SaveView({onSave}){
    const [name,setName]=useState('');
    return <form className="gh-pop-form" onSubmit={event=>{event.preventDefault();if(name.trim())onSave(name.trim());}}><input value={name} maxLength={40} placeholder={window.VellumI18n.t("Name this view")} aria-label={window.VellumI18n.t("Name this view")} onChange={event=>setName(event.target.value)}/><button type="submit" className="gh-button" disabled={!name.trim()}><T>Save</T></button></form>;
  }
  // The row of tools above a list: search, Sort, Filters, Views, projects, refresh.
  function Tools({kind,text,setText,filters,setFilters,projects,seen,onAdd,onForget,onRefresh,loading}){
    const [views,setViews]=useStored('views-'+kind,[]),[naming,setNaming]=useState(false);
    const set=(key,value)=>setFilters({...filters,[key]:value});
    const changed=FILTERS[kind].filter(([key])=>(filters[key]||'')!==ANY[key]).length;
    const project=projects.find(entry=>entry.repo&&entry.repo===filters.repo);
    return <div className="gh-tools"><label className="gh-search"><Icon name="search" size={15}/><input value={text} type="search" placeholder={kind==='pull'?'Search pull requests, or label:bug':'Search issues'} aria-label={kind==='pull'?'Search pull requests':'Search issues'} onChange={event=>setText(event.target.value)}/></label>
      <Popover name="Sort" align="start" width={200} label={<><Icon name="sort" size={15}/><span><T>Sort</T></span></>}>{close=>SORTS[kind].map(([id,label])=><Option key={id} label={label} on={filters.sort===id} onClick={()=>{set('sort',id);close();}}/>)}</Popover>
      <Popover name="Filters" align="end" width={232} panelClass="gh-pop-cascade" label={<><Icon name="filter" size={15}/><span><T>Filters</T></span>{changed>0&&<b className="gh-count">{changed}</b>}</>}>{()=><FilterMenu kind={kind} filters={filters} set={set} seen={seen} projects={projects} onClear={()=>setFilters({...ANY,repo:filters.repo,sort:filters.sort})}/>}</Popover>
      <Popover name="Views" align="start" width={270} label={<><Icon name="bookmark" size={14}/><span><T>Views</T></span><Icon name="down" size={13}/></>}>{close=><>{views.map(view=><Option key={view.name} label={view.name} onClick={()=>{setText(view.q||'');setFilters({...ANY,...view.filters});close();}} end={<button type="button" className="gh-ghost" aria-label={'Delete '+view.name} onClick={()=>setViews(views.filter(entry=>entry!==view))}><Icon name="cross" size={12}/></button>}/>)}
        {naming?<SaveView onSave={name=>{setViews([...views.filter(view=>view.name!==name),{name,q:text,filters}]);setNaming(false);}}/>:<Option icon="plus" label={window.VellumI18n.t("Save current view…")} hint="Keeps your search, filters and sort order on this device." onClick={()=>setNaming(true)}/>}</>}</Popover>
      <Popover name="Repositories" width={290} label={<><Icon name="plug" size={15}/><span>{project?project.name:'All'}</span></>}>{close=><><Option label={window.VellumI18n.t("All repositories")} on={!project} onClick={()=>{set('repo','');close();}}/>
        {projects.map(entry=><Option key={entry.path} icon={entry.repo?'mark':'folder'} label={entry.name} hint={entry.error||entry.repo||'Not on GitHub yet'} title={entry.path} on={!!project&&project===entry} disabled={!entry.repo} onClick={()=>{set('repo',entry.repo);close();}} end={<button type="button" className="gh-ghost" aria-label={'Take '+entry.name+' off this list'} title={window.VellumI18n.t("Take off this list. Its files stay.")} onClick={()=>onForget(entry)}><Icon name="cross" size={12}/></button>}/>)}
        <hr/><Option icon="plus" label={window.VellumI18n.t("Add folder")} onClick={()=>{close();onAdd();}}/></>}</Popover>
      <button type="button" className="gh-tool gh-tool-icon" aria-label={window.VellumI18n.t("Refresh")} onClick={onRefresh}><Icon name="refresh" size={15} spin={loading}/></button></div>;
  }
  function Items({kind,selected,onSelect,revision,projects,onAdd,onForget}){
    const [filters,setFilters]=useStored('filters-'+kind,ANY),[text,setText]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
    const turn=useRef(0),repos=[...new Set(projects.map(entry=>entry.repo).filter(Boolean))],repo=repos.includes(filters.repo)?filters.repo:'',rest=Object.fromEntries(Object.entries({...ANY,...filters}).filter(([key])=>key!=='author'&&key!=='label')),words=filterWords({...ANY,...filters}),wanted=JSON.stringify({...rest,repo,sort:['largest','smallest'].includes(filters.sort)?'updated':filters.sort}),seenRef=useRef({authors:new Set(),labels:new Set()});
    useEffect(()=>{const timer=setTimeout(()=>setQuery(text.trim()),350);return()=>clearTimeout(timer);},[text]);
    const load=useCallback(async(cursor='',quiet=false)=>{
      const mine=++turn.current;setLoading(!quiet);
      try{const value=await api().items({kind,...JSON.parse(wanted),q:[query,words].filter(Boolean).join(' '),cursor});if(mine!==turn.current)return;setPage(current=>cursor&&current?{...value,items:[...current.items,...value.items]}:value);setError('');}
      catch(failure){if(mine===turn.current&&!quiet){setError(problem(failure));setPage(null);}}
      finally{if(mine===turn.current)setLoading(false);}
    },[kind,wanted,words,query,repos.join()]);
    useEffect(()=>{setPage(null);load();},[load]);
    useEffect(()=>{if(revision)load('',true);},[revision]);
    useEffect(()=>{const timer=setInterval(()=>{if(!document.hidden&&!(page?.items.length>40))load('',true);},90000);return()=>clearInterval(timer);},[load,page?.items.length]);
    const size=item=>item.additions+item.deletions,items=(page?.items||[]).slice();
    items.forEach(item=>{if(item.author)seenRef.current.authors.add(item.author);item.labels.forEach(entry=>seenRef.current.labels.add(entry.name));});
    const seen={authors:[...seenRef.current.authors].sort((a,b)=>a.localeCompare(b)),labels:[...seenRef.current.labels].sort((a,b)=>a.localeCompare(b))};
    if(filters.sort==='largest')items.sort((a,b)=>size(b)-size(a));if(filters.sort==='smallest')items.sort((a,b)=>size(a)-size(b));
    const row=item=><ItemRow key={item.repo+item.number} item={item} active={selected?.repo===item.repo&&selected?.number===item.number} onSelect={()=>onSelect({kind,repo:item.repo,number:item.number})}/>;
    const narrowed=query||FILTERS[kind].some(([key])=>(filters[key]||'')!==ANY[key])||repo;
    return <><Tools kind={kind} text={text} setText={setText} filters={{...ANY,...filters,repo}} setFilters={setFilters} projects={projects} seen={seen} loading={loading} onAdd={onAdd} onForget={onForget} onRefresh={()=>load()}/>
      <div className="gh-items">{error?<div className="gh-problem" role="alert">{error} <button type="button" className="gh-link" onClick={()=>load()}><T>Try again</T></button></div>
        :!repos.length?<Empty icon={kind} title={window.VellumI18n.t("Nothing on GitHub yet")} text={'Publish a folder to GitHub and its '+(kind==='pull'?'pull requests':'issues')+' appear here.'}/>
        :!page?<Loading/>
        :!items.length?<Empty icon={kind} title={narrowed?'Nothing under these filters':kind==='pull'?'No pull requests':'No issues'} text={narrowed?'Widen the filters or the search to see more.':kind==='pull'?'Open pull requests from your repositories appear here.':'Open issues from your repositories appear here.'}/>
        :<>{kind==='pull'?GROUPS.map(([id,label,icon])=>{const list=items.filter(item=>item.group===id);return list.length>0&&<section key={id} className="gh-group"><h2><Icon name={icon} size={13}/>{label}<span>{list.length}</span></h2><ul>{list.map(row)}</ul></section>;})
          :<section className="gh-group"><h2><Icon name="mark" size={13}/><T>GitHub</T><span><T>github.com ·</T> {plural(repo?1:repos.length,'repository','repositories')}</span></h2><ul>{items.map(row)}</ul></section>}
          {page.next_cursor&&<button type="button" className="gh-more" disabled={loading} onClick={()=>load(page.next_cursor)}>{loading?'Loading…':'Show more of '+page.total}</button>}</>}</div></>;
  }
  const Empty=({icon,title,text,children})=><div className="gh-empty-page"><Icon name={icon} size={34}/><h2>{title}</h2><p>{text}</p>{children}</div>;

  // What a chat's folder has changed, beside the chat.
  function Changes({target,onBack}){
    const [diff,setDiff]=useState(null),[error,setError]=useState('');
    const load=useCallback(()=>api().diff(target.path,target.uncommitted).then(value=>{setDiff(value);setError('');},failure=>setError(problem(failure))),[target.path,target.uncommitted]);
    useEffect(()=>{setDiff(null);load();const timer=setInterval(()=>{if(!document.hidden)load();},10000);return()=>clearInterval(timer);},[load]);
    return <article className="gh-detail"><header className="gh-detail-head">{onBack&&<button type="button" className="gh-ghost gh-back" aria-label={window.VellumI18n.t("Back to the list")} onClick={onBack}><Icon name="back"/></button>}<Icon name="branch" size={15}/><b className="gh-changes-name" title={target.path}>{target.branch}</b><span className="gh-quiet">{target.uncommitted?'Uncommitted changes':'Compared with '+target.base}</span><span className="gh-grow"/><button type="button" className="gh-ghost" aria-label={window.VellumI18n.t("Refresh")} onClick={load}><Icon name="refresh"/></button></header>
      <div className="gh-tab-body gh-tab-code"><Diff data={diff} error={error} viewKey=""/></div></article>;
  }

  // What a chat changed, as T3 Code's Diff panel shows it: each reply's own changes (recorded as the coding app made
  // them, so they stay after a commit and push, and need no project), the folder's uncommitted work, and its commits.
  function ChatChanges({chatId,card,start}){
    const [turns,setTurns]=useState(null),[scope,setScope]=useState(start?(start.turn?{kind:'turn',number:start.turn}:{kind:'folder'}):null),[open,setOpen]=useState(false),ref=useRef(null);
    const [diff,setDiff]=useState(null),[error,setError]=useState(''),[commits,setCommits]=useState(null);
    const folder=card?.folder,uncommitted=!card?.compared;
    const loadTurns=useCallback(()=>api().chatTurns(chatId).then(value=>setTurns(value.turns),()=>setTurns(current=>current||[])),[chatId]);
    useEffect(()=>{setTurns(null);loadTurns();const timer=setInterval(()=>{if(!document.hidden)loadTurns();},10000);return()=>clearInterval(timer);},[loadTurns]);
    useEffect(()=>{if(start)setScope(start.turn?{kind:'turn',number:start.turn}:{kind:'folder'});},[start]);
    // Until one is chosen: the latest turn, else the folder's own changes.
    const shown=scope||(turns?.length?{kind:'turn',number:turns[0].number,latest:true}:folder?{kind:'folder'}:null);
    const key=shown?shown.kind+(shown.number||'')+(shown.sha||''):'';
    const load=useCallback(()=>{
      if(!shown)return;
      const ask=shown.kind==='turn'?api().chatTurn(chatId,shown.number):shown.kind==='commit'?api().commit(folder,shown.sha):shown.kind==='commits'?api().commits(folder):api().diff(folder,uncommitted);
      ask.then(value=>{if(shown.kind==='commits')setCommits(value);else setDiff(value);setError('');},failure=>setError(problem(failure)));
    },[key,chatId,folder,uncommitted]);
    useEffect(()=>{setDiff(null);setCommits(null);setError('');load();if(shown?.kind!=='folder')return;const timer=setInterval(()=>{if(!document.hidden)load();},10000);return()=>clearInterval(timer);},[load]);
    useEffect(()=>{if(!open)return;const close=event=>{if(event.type==='keydown'?event.key==='Escape':!ref.current?.contains(event.target))setOpen(false);};document.addEventListener('pointerdown',close);document.addEventListener('keydown',close);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',close);};},[open]);
    if(!turns&&!folder)return <Loading/>;
    if(!shown)return <Empty icon="file" title={window.VellumI18n.t("No changes yet")} text="Files a coding app changes in this chat appear here, one reply at a time."/>;
    const latest=turns?.[0]?.number,turn=shown.kind==='turn'&&turns?.find(item=>item.number===shown.number);
    const folderLabel=uncommitted?'Uncommitted changes':'Compared with '+card.compared;
    const label=shown.kind==='turn'?(shown.number===latest?'Latest turn':'Turn '+shown.number):shown.kind==='folder'?folderLabel:shown.kind==='commits'?'Commits':'Commit '+shown.sha.slice(0,7);
    const pick=next=>{setOpen(false);setScope(next);};
    const choices=[
      ...(turns||[]).slice(0,20).map(item=>({id:'t'+item.number,label:item.number===latest?'Latest turn':'Turn '+item.number,hint:item.prompt||plural(item.files,'file'),on:shown.kind==='turn'&&shown.number===item.number,run:()=>pick({kind:'turn',number:item.number})})),
      ...(folder?[{id:'folder',label:folderLabel,hint:card.branch,on:shown.kind==='folder',run:()=>pick({kind:'folder'})},{id:'commits',label:'Commits',hint:card.branch,on:shown.kind==='commits'||shown.kind==='commit',run:()=>pick({kind:'commits'})}]:[]),
    ];
    const note=shown.kind==='turn'?(turn?.prompt||''):shown.kind==='commit'?shown.subject:shown.kind==='commits'?(commits?.since?'On '+card.branch+' since '+commits.since:card.branch?'Latest on '+card.branch:''):card.branch;
    return <article className="gh-detail"><header className="gh-detail-head">
        {shown.kind==='commit'&&<button type="button" className="gh-ghost gh-back" aria-label={window.VellumI18n.t("Back to the commits")} onClick={()=>pick({kind:'commits'})}><Icon name="back"/></button>}
        <div className="gh-menu" ref={ref}><button type="button" className="gh-button gh-scope" aria-haspopup="menu" aria-expanded={open} aria-label={'Diff scope: '+label} onClick={()=>setOpen(!open)}><Icon name={shown.kind==='turn'?'chat':shown.kind==='folder'?'branch':'commit'} size={13}/>{label}<Icon name="down" size={12}/></button>
          {open&&<div className="gh-menu-list gh-menu-left" role="menu">{choices.map(item=><button type="button" role="menuitemradio" aria-checked={item.on} key={item.id} onClick={item.run}><span className="gh-scope-row">{item.label}{item.on&&<Icon name="check" size={13}/>}</span>{item.hint&&<small>{item.hint}</small>}</button>)}</div>}</div>
        <span className="gh-quiet gh-changes-name gh-scope-note" title={note}>{note}</span><span className="gh-grow"/>
        {shown.kind==='turn'&&turn&&<time className="gh-quiet">{ago(turn.at)}</time>}
        <button type="button" className="gh-ghost" aria-label={window.VellumI18n.t("Refresh")} onClick={()=>{loadTurns();load();}}><Icon name="refresh"/></button></header>
      <div className="gh-tab-body gh-tab-code">{shown.kind==='commits'
        ?(error?<p className="gh-problem" role="alert">{error}</p>:!commits?<Loading label={window.VellumI18n.t("Loading commits")}/>:!commits.commits.length?<p className="gh-empty"><T>No commits on this branch.</T></p>
          :<ul className="gh-commits">{commits.commits.map(item=><li key={item.sha}><button type="button" onClick={()=>pick({kind:'commit',sha:item.sha,subject:item.subject})}><Icon name="commit" size={13} className="gh-dim"/><span className="gh-commit-subject">{item.subject}</span><code>{item.sha.slice(0,7)}</code><time>{ago(item.at)}</time></button></li>)}</ul>)
        :<Diff data={diff} error={error} viewKey=""/>}</div></article>;
  }

  // ---- the pages ----
  const PAGES={pull:'Pull requests',issue:'Issues'};
  function GitHubPage({host,kind:only,compact=false}){
    const [picked,setPicked]=useState('pull'),kind=only||picked,[selected,setSelected]=useState({}),[panel,setPanel]=useState(false),[revision,setRevision]=useState(0),[adding,setAdding]=useState(false);
    const {data,error,load}=useProjects(),{run}=useActions();
    const choose=useCallback(target=>{setSelected(current=>({...current,[target.kind]:target}));setPanel(true);},[]);
    useEffect(()=>{
      const open=target=>{
        if(!target||!!target.panel!==compact)return;
        const next={...target,kind:target.kind||'pull'},page=next.kind==='issue'?'issue':'pull';
        if(only&&page!==only)return;
        setPicked(page);choose({...next,kind:page,changes:next.kind==='changes'});window.VellumUI.githubTarget=null;
      };
      open(window.VellumUI.githubTarget);
      const tell=event=>open(event.detail);
      window.addEventListener('vellum:github-open',tell);return()=>window.removeEventListener('vellum:github-open',tell);
    },[only,compact]);
    const target=selected[kind],shown=!!target&&panel,close=()=>setPanel(false);
    const forget=entry=>run('github.repository.forget',{path:entry.path}).then(load,failure=>host.toast(problem(failure)));
    const noun=kind==='pull'?'a pull request':'an issue';
    return <section className={'gh-page gh-home'+(compact?' gh-compact':'')} aria-label={PAGES[kind]}>{adding&&<AddProject host={host} onClose={()=>setAdding(false)}/>}
      {!(compact&&shown)&&<header className="gh-home-head">{only?<h1>{PAGES[kind]}</h1>:<div className="gh-segment" role="group" aria-label={window.VellumI18n.t("Show")}>{Object.entries(PAGES).map(([id,label])=><button type="button" key={id} aria-pressed={kind===id} onClick={()=>{setPicked(id);setPanel(false);}}>{label}</button>)}</div>}<span className="gh-grow"/>
        {!compact&&data?.projects.length>0&&<button type="button" className="gh-ghost" aria-label={shown?'Hide '+noun:'Show '+noun} aria-pressed={shown} disabled={!target} title={target?'Toggle panel':'Select '+noun+' first'} onClick={()=>setPanel(!panel)}><window.VellumUI.AppIcon name="SidebarRight" size={17}/></button>}</header>}
      <div className="gh-columns" data-open={shown}>
        <div className="gh-list">{!data?(error?<p className="gh-problem" role="alert">{error} <button type="button" className="gh-link" onClick={load}><T>Try again</T></button></p>:<Loading/>)
          :!data.projects.length?<Empty icon={kind} title={window.VellumI18n.t("No repositories yet")} text={'Add a folder, and the '+(kind==='pull'?'pull requests':'issues')+' from its repository appear here.'}><button type="button" className="gh-button primary" onClick={()=>setAdding(true)}><Icon name="plus" size={14}/><T>Add folder</T></button></Empty>
          :<Items key={kind} kind={kind} selected={shown?target:null} revision={revision} projects={data.projects} onSelect={choose} onAdd={()=>setAdding(true)} onForget={forget}/>}</div>
        {shown&&<div className="gh-pane">{target.changes?<Changes key={target.path} target={target} onBack={close}/>:<Detail key={kind+target.repo+target.number} target={target} host={host} onBack={close} onChanged={()=>setRevision(value=>value+1)}/>}</div>}
      </div>
    </section>;
  }

  // ---- the right panel's Diff and Pull request, for the chat beside them (T3 Code's surfaces) ----
  function GitHubSurface({host,which,chatId}){
    const card=(window.VellumUI.useChatCard||(()=>null))(chatId);
    const fits=target=>target?.panel&&(target.kind==='changes')===(which==='diff');
    const [picked,setPicked]=useState(()=>fits(window.VellumUI.githubTarget)?{...window.VellumUI.githubTarget,chat:chatId}:null);
    const chat=useRef(chatId);chat.current=chatId;
    useEffect(()=>{
      const open=target=>{if(fits(target)){setPicked({...target,chat:chat.current});window.VellumUI.githubTarget=null;}};
      open(window.VellumUI.githubTarget);
      const tell=event=>open(event.detail);
      window.addEventListener('vellum:github-open',tell);return()=>window.removeEventListener('vellum:github-open',tell);
    },[which]);
    const own=card?.folder&&which!=='diff'&&card.pull&&{kind:'pull',repo:card.pull.repo,number:card.pull.number};
    const target=picked?.chat===chatId?picked:own;
    const body=which==='diff'&&chatId?(card?<ChatChanges key={chatId} chatId={chatId} card={card} start={target}/>:<Loading/>)
      :target?(which==='diff'?<Changes key={target.path+target.uncommitted} target={target}/>:<Detail key={target.repo+target.number} target={target} host={host} onChanged={refreshPulls}/>)
      :!chatId?<Empty icon={which==='diff'?'file':'pull'} title={window.VellumI18n.t("No chat open")} text={'Open a chat to see its '+(which==='diff'?'changes':'pull request')+'.'}/>
      :!card?<Loading/>
      :!card.folder?<Empty icon="folder" title={window.VellumI18n.t("No folder")} text={'This chat has no folder. Choose one in its details to see its '+(which==='diff'?'changes':'pull request')+'.'}/>
      :<Empty icon="pull" title={window.VellumI18n.t("No pull request")} text={'Nothing open for '+(card.branch||'this branch')+' yet. Use Commit, push & PR in this chat’s details.'}/>;
    return <section className="gh-page gh-compact gh-surface" aria-label={which==='diff'?'Diff':'Pull request'}>{body}</section>;
  }

  // ---- in the sidebar: each chat's pull request ----
  let chatPulls={};const pullWatchers=new Set();
  async function loadChatPulls(){
    const {pulls}=await api().chatPulls();
    const next=Object.fromEntries(pulls.map(pull=>[pull.conversation_id,{...pull,kind:'pull'}]));
    if(JSON.stringify(next)===JSON.stringify(chatPulls))return;
    chatPulls=next;pullWatchers.forEach(tell=>tell());
  }
  const watchPulls=tell=>{pullWatchers.add(tell);return()=>pullWatchers.delete(tell);};
  const useChatPullMap=()=>React.useSyncExternalStore(watchPulls,()=>chatPulls);
  function useChatPull(chat){const all=React.useSyncExternalStore(watchPulls,()=>chatPulls);return all[chat.thread_id]||all[chat.id]||null;}
  const refreshPulls=()=>window.dispatchEvent(new Event('vellum:github-pulls'));
  function PullLine({pull}){
    const [icon,label,tone]=stateOf(pull);
    return <span className="gh-pull-line"><span className={'gh-state gh-'+tone}><Icon name={icon} size={14}/>{label}</span><span aria-hidden="true">·</span><span className="gh-pull-repo">{pull.repo}</span><span>#{pull.number}</span><Size additions={pull.additions} deletions={pull.deletions}/></span>;
  }
  const showPull=pull=>window.dispatchEvent(new CustomEvent('vellum:github-show',{detail:{kind:'pull',repo:pull.repo,number:pull.number}}));
  // What hovering such a chat shows.
  function ChatPullCard({pull,onOpen}){
    return <button type="button" className="gh-pull-open" onClick={()=>{onOpen?.();showPull(pull);}}><span className="gh-pull-title">{pull.title}</span><PullLine pull={pull}/></button>;
  }
  function ChatPullBadge({chat}){
    const pull=useChatPull(chat);
    if(!pull)return null;
    const [icon,label,tone]=stateOf(pull);
    return <button type="button" className={'gh-badge gh-'+tone} aria-label={label+' pull request #'+pull.number+': '+pull.title} onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();showPull(pull);}}><Icon name={icon} size={15}/></button>;
  }

  // ---- above a chat's message box ----
  function GitHubChatBar({chat,host,onOpen}){
    const messages=chat?.messages,busy=!!messages?.some(message=>message.streaming);
    const said=useMemo(()=>window.VellumUI.githubDiff.mentionedPull(messages),[messages]);
    const [status,setStatus]=useState(null),[hidden,setHidden]=useState(''),[error,setError]=useState('');
    const {run,working,dialog}=useActions(),turn=useRef(0);
    const mention=said?said.repo+'#'+said.number:'';
    const load=useCallback(async()=>{
      if(!chat?.id)return;const mine=++turn.current;
      try{const value=await api().chat(chat.thread_id||chat.id,said?.repo||'',said?.number||0);if(mine===turn.current){setStatus(value);if(value.pull&&value.link)refreshPulls();}}catch{if(mine===turn.current)setStatus(null);}
    },[chat?.id,mention]);
    useEffect(()=>{setStatus(null);setError('');load();},[load]);
    const waiting=status?.pull?.check_list?.some(check=>check.state==='running');
    const watching=!!(status?.link||status?.pull);
    useEffect(()=>{if(!watching)return;const timer=setInterval(()=>{if(!document.hidden)load();},busy||waiting?20000:60000);return()=>clearInterval(timer);},[load,busy,waiting,watching]);
    const was=useRef(busy);
    useEffect(()=>{if(was.current&&!busy)load();was.current=busy;},[busy,load]);
    // A pull request this chat itself opened becomes the chat's own.
    const asked=useRef('');
    useEffect(()=>{
      const linked=status?.link,started=Date.parse(chat?.created_at||messages?.[0]?.sent_at||'');
      if(!status||busy||said?.role!=='assistant'||!started||asked.current===mention||linked?.path||linked?.repo===said.repo&&linked?.number===said.number)return;
      asked.current=mention;
      (async()=>{
        const pull=status.pull?.repo===said.repo&&status.pull.number===said.number?status.pull:await api().pull(said.repo,said.number);
        if(pull.author!==pull.viewer||!(Date.parse(pull.created_at)>=started))return;
        await window.VellumApi.appActions.dispatch({request_id:'github_'+crypto.randomUUID(),action_id:'github.chat.link',arguments:{conversation_id:chat.thread_id||chat.id,repo:said.repo,number:said.number}},{source:'ui'});
        await load();
      })().catch(()=>{});
    },[status,busy,mention]);
    if(!status||!(status.pull||status.worktree))return null;
    const {pull,worktree,link}=status,name=pull?pull.repo+'#'+pull.number:'';
    // Someone else's pull request that came up in conversation is not this chat's work.
    if(!pull||hidden===name||!link&&!(pull.can_merge||pull.author===pull.viewer))return null;
    const summary=checkSummary(pull),open=pull&&['open','draft'].includes(pull.state),canFix=open&&!pull.fork&&pull.can_merge;
    const id=chat.thread_id||chat.id,threads=openThreads(pull);
    const attempt=async work=>{setError('');try{await work();await load();}catch(failure){setError(problem(failure));}};
    const ask=kind=>attempt(async()=>{
      if((!worktree||worktree.main&&link?.branch!==worktree.branch)&&!await run('github.worktree.create',{repo:pull.repo,pull:pull.number,conversation_id:id},kind))return;
      await host.send((await api().prompt({kind,repo:pull?.repo,number:pull?.number,conversation_id:id})).prompt,chat.id,{show:false});
    });
    const autoFix=on=>attempt(async()=>{
      if(on&&(!worktree||worktree.main&&link?.branch!==worktree.branch)&&!await run('github.worktree.create',{repo:pull.repo,pull:pull.number,conversation_id:id},'auto-fix'))return;
      await run('github.chat.link',{conversation_id:id,repo:pull.repo,number:pull.number,auto_fix:on},'auto-fix');
      if(on)host.checkNow();
    });
    const next=!canFix?null:summary?.state==='failing'?['Fix checks','fix_checks']:pull.conflict?['Resolve conflicts','resolve_conflicts']:threads.length?['Address '+plural(threads.length,'comment'),'address_comments']:null;
    // Auto-fix is already on it, unless it has stopped.
    if(!error&&!working&&(!next||busy||link?.auto_fix&&!link.paused))return dialog||null;
    const [icon,,tone]=stateOf(pull);
    return <div className="gh-bar" role="group" aria-label={window.VellumI18n.t("Pull request")}>{dialog}
      <button type="button" className="gh-bar-name" title={pull.title} onClick={()=>onOpen({kind:'pull',repo:pull.repo,number:pull.number})}><Icon name={icon} size={15} className={'gh-'+tone}/><b>#{pull.number}</b><span>{pull.title}</span></button>
      {summary&&open&&<button type="button" className={'gh-bar-ci gh-'+CHECK[summary.state][1]} onClick={()=>onOpen({kind:'pull',repo:pull.repo,number:pull.number})}><CheckIcon state={summary.state}/>{summary.text}</button>}
      {pull?.conflict&&<span className="gh-bar-ci gh-amber"><Icon name="warn" size={14}/><T>Conflicts</T></span>}
      {error&&<span className="gh-red gh-bar-error" role="alert">{error}</span>}
      <span className="gh-grow"/>
      {next&&!busy&&<button type="button" className="gh-button" disabled={!!working} onClick={()=>ask(next[1])}>{next[0]}</button>}
      {canFix&&<Switch on={!!link?.auto_fix} label={window.VellumI18n.t("Auto-fix")} disabled={!!working} onChange={autoFix} title={link?.paused||'Fixes failing checks, conflicts and review comments in this chat'}/>}
      <button type="button" className="gh-ghost" aria-label={window.VellumI18n.t("Hide this bar")} onClick={()=>setHidden(name)}><Icon name="cross" size={13}/></button>
    </div>;
  }

  // While Vellum is open: ask once a minute whether an auto-fixed pull request needs its chat.
  function useGitHubAutoFix(host){
    const latest=useRef(host);latest.current=host;
    useEffect(()=>{
      let stopped=false,running=false;
      const check=async()=>{
        if(running||stopped)return;running=true;
        try{
          const {links}=await api().links();
          if(links.some(link=>link.auto_fix)){
            const {events}=await api().claim(latest.current.busyChats());
            for(const event of events)if(!stopped)await latest.current.autoFix(event);
          }
        }catch{/* the backend is starting, or offline: the next check tries again */}
        finally{running=false;}
      };
      const timer=setInterval(check,60000),first=setTimeout(check,15000);
      const now=()=>check();
      window.addEventListener('vellum:github-check',now);
      return()=>{stopped=true;clearInterval(timer);clearTimeout(first);window.removeEventListener('vellum:github-check',now);};
    },[]);
  }
  // Keeps the sidebar's pull-request icons current.
  function useChatPulls(){
    useEffect(()=>{
      let running=false;
      const check=async()=>{if(running||document.hidden)return;running=true;try{await loadChatPulls();}catch{/* the next check tries again */}finally{running=false;}};
      const timer=setInterval(check,60000),first=setTimeout(check,2500),events=['vellum:github-pulls','vellum:github-check'];
      events.forEach(name=>window.addEventListener(name,check));document.addEventListener('visibilitychange',check);
      return()=>{clearInterval(timer);clearTimeout(first);events.forEach(name=>window.removeEventListener(name,check));document.removeEventListener('visibilitychange',check);};
    },[]);
  }
  // panel: beside the chat; otherwise the full page.
  const openGitHub=target=>{window.VellumUI.githubTarget=target;window.dispatchEvent(new CustomEvent('vellum:github-open',{detail:target}));};
  window.VellumUI=Object.assign(window.VellumUI||{},{useGitProjects:useProjects,loadGitRepos:loadRepos,GitHubPage,GitHubSurface,GitHubChatBar,useChatPullMap,threadPrefs,threadDefaults:THREAD_DEFAULTS,useThreadPrefs,setThreadPrefs,settledChat,ChatPullBadge,ChatPullCard,useChatPull,useChatPulls,useGitHubAutoFix,openGitHub,githubNewId:uid,GitHubIcon:Icon,
    githubParts:{projectFolders:()=>projectData?.projects||[],Icon,Popover,PopoverPanel,Option,Size,AddProject,useActions,useOverlay,useProjects,stateOf,problem,plural,ago,refreshPulls}});
})();
