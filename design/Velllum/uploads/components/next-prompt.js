// Suggest next prompt (Settings > Threads > Text generation): one prediction per finished turn, kept in memory only.
const FAILED=new Set(['cancelled','interrupted','error','failed']);
const textOf=message=>typeof message?.text==='string'?message.text.trim():'';
const clip=(text,limit)=>text.length<=limit?text:text.slice(0,Math.floor(limit/3))+' … '+text.slice(-Math.floor(limit*2/3));

// The finished exchange at the end of a thread, or null while there is nothing to follow up on.
export function finishedTurn(chat,{writer='model',modelOf=message=>message.model||''}={}){
  const messages=chat?.messages||[],reply=messages.at(-1);
  if(!chat?.id||reply?.role!=='assistant'||messages.some(message=>message.streaming))return null;
  if(reply.error||FAILED.has(reply.responseStatus||reply.trace?.status)||!textOf(reply)||textOf(reply)==='No response.')return null;
  let at=messages.length-2;
  while(at>=0&&messages[at].role!=='user')at--;
  const message=textOf(messages[at]);
  if(!message||writer==='words')return null;
  const model=String(modelOf(reply)||chat.model||'');
  const local=id=>/^(ollama|local)\//i.test(id);
  // Earlier replies from a local model stay out of a cloud prediction.
  const earlier=messages.slice(Math.max(0,at-4),at).filter((item,index,list)=>{
    const owner=item.role==='assistant'?item:list[index+1];
    return textOf(item)&&(local(model)||!local(String((owner&&modelOf(owner))||'')));
  }).map(item=>(item.role==='user'?'User: ':'Assistant: ')+clip(textOf(item),400)).join('\n');
  return {key:chat.id+':'+(reply.id||messages.length)+':'+textOf(reply).length,
    request:{message:clip(message,3000),reply:clip(textOf(reply),6000),earlier,writer,model:model.slice(0,300)}};
}

export function createNextPromptStore(ask,limit=40){
  const entries=new Map(),running=new Map();
  return {
    // Only turns seen running in this window earn a prediction; browsing old threads costs nothing.
    watch(chat){if(chat?.id&&chat.messages?.some(message=>message.streaming))running.set(chat.id,chat.messages.length);},
    fresh(chat,turn){return !!turn&&(entries.has(turn.key)||(running.has(chat.id)&&chat.messages.length>=running.get(chat.id)));},
    settle(chat){running.delete(chat?.id);},
    peek:key=>entries.get(key)?.value||'',
    request(turn){
      if(!turn)return Promise.resolve('');
      const known=entries.get(turn.key);
      if(known)return known.pending;
      const entry={value:'',pending:null};
      entry.pending=Promise.resolve().then(()=>ask(turn.request)).then(result=>{
        entry.value=result?.status==='ready'?String(result.suggestion||'').trim():'';
        return entry.value;
      },()=>'');
      entries.set(turn.key,entry);
      while(entries.size>limit)entries.delete(entries.keys().next().value);
      return entry.pending;
    },
    dismiss(key){const entry=entries.get(key);if(entry){entry.value='';entry.pending=Promise.resolve('');}},
  };
}

// Tab accepts on web and desktop; Space accepts on touch-first devices.
export const touchFirst=()=>!!window.matchMedia?.('(hover: none) and (pointer: coarse)').matches;
export function acceptsNextPrompt(event,touch=touchFirst()){
  if(event.shiftKey||event.ctrlKey||event.metaKey||event.altKey)return false;
  return event.key==='Tab'||(touch&&(event.key===' '||event.key==='Spacebar'));
}
