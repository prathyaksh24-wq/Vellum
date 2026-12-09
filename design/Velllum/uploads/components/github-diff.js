/* Unified patches as rows. Pure; used by the GitHub page's diff view. */
(function(){
  function parsePatch(patch){
    const hunks=[];let hunk=null,before=0,after=0;
    for(const line of String(patch||'').split('\n')){
      const start=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/);
      if(start){before=+start[1];after=+start[2];hunk={label:start[3]||'',start:after,rows:[]};hunks.push(hunk);continue;}
      if(!hunk)continue;
      const text=line.slice(1).replace(/\r$/,'');
      if(line[0]==='+')hunk.rows.push({kind:'add',after:after++,text});
      else if(line[0]==='-')hunk.rows.push({kind:'del',before:before++,text});
      else if(line[0]==='\\')hunk.rows.push({kind:'note',text:text.trim()});
      else if(line[0]===' '||line==='')hunk.rows.push({kind:'same',before:before++,after:after++,text});
    }
    // A patch's trailing newline is not a line of the file.
    const last=hunks.at(-1)?.rows;
    if(last?.length&&last.at(-1).kind==='same'&&last.at(-1).text===''&&String(patch).endsWith('\n'))last.pop();
    return hunks;
  }
  const squeeze=text=>text.replace(/\s+/g,'');
  // Removed lines and the added lines right after them, side by side.
  function pairs(rows){
    const out=[];
    for(let i=0;i<rows.length;){
      if(rows[i].kind!=='del'&&rows[i].kind!=='add'){out.push([rows[i],rows[i]]);i++;continue;}
      const removed=[],added=[];
      while(rows[i]?.kind==='del')removed.push(rows[i++]);
      while(rows[i]?.kind==='add')added.push(rows[i++]);
      for(let n=0;n<Math.max(removed.length,added.length);n++)out.push([removed[n]||null,added[n]||null]);
    }
    return out;
  }
  // Lines that only moved their spaces read as unchanged.
  function ignoreSpaces(rows){
    return pairs(rows).flatMap(([left,right])=>left===right?[left]
      :left&&right&&squeeze(left.text)===squeeze(right.text)?[{kind:'same',before:left.before,after:right.after,text:right.text}]
      :left?.kind==='del'||right?.kind==='add'?[left,right].filter(Boolean):[]);
  }
  // Folders with one child folder read as one row, as file trees do.
  function fileTree(files){
    const root={folders:new Map(),files:[]};
    files.forEach((file,index)=>{
      const parts=file.path.split('/');let at=root;
      for(const part of parts.slice(0,-1)){if(!at.folders.has(part))at.folders.set(part,{folders:new Map(),files:[]});at=at.folders.get(part);}
      at.files.push({name:parts.at(-1),file,index});
    });
    const rows=[];
    const walk=(node,depth)=>{
      for(let [name,folder] of [...node.folders].sort(([a],[b])=>a.localeCompare(b))){
        while(folder.folders.size===1&&!folder.files.length){const [[next,inner]]=folder.folders;name+='/'+next;folder=inner;}
        rows.push({folder:name,depth});walk(folder,depth+1);
      }
      for(const entry of node.files.sort((a,b)=>a.name.localeCompare(b.name)))rows.push({...entry,depth});
    };
    walk(root,0);return rows;
  }
  // The pull request a chat last mentioned.
  function mentionedPull(messages){
    for(const message of [...(messages||[])].reverse()){
      const found=[...String(message?.text||'').matchAll(/https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/pull\/(\d+)/g)].at(-1);
      if(found)return{repo:found[1],number:+found[2],role:message.role};
    }
    return null;
  }
  window.VellumUI=Object.assign(window.VellumUI||{},{githubDiff:{parsePatch,pairs,ignoreSpaces,fileTree,mentionedPull}});
})();
