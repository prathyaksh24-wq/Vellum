/* Presentation over actual received text; never generates answer or reasoning content. */
(function(){
  const DEFAULT={style:'ink',loading:'cascade',speed:12,pencil:true,thinking:true,think_always:false,memory_steps:true,work_steps:true,citations:'auto'};
  let context;
  const h=(...args)=>window.React.createElement(...args);
  const getContext=()=>context || (context=window.React.createContext(DEFAULT));
  function ResponsePreferencesProvider({value,children}){return h(getContext().Provider,{value:{...DEFAULT,...value}},children);}
  function useResponsePreferences(){return window.React.useContext(getContext());}
  function useReducedMotion(){
    const [reduce,setReduce]=window.React.useState(()=>!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    window.React.useEffect(()=>{const media=window.matchMedia?.('(prefers-reduced-motion: reduce)');if(!media)return;const change=()=>setReduce(media.matches);media.addEventListener?.('change',change);return()=>media.removeEventListener?.('change',change);},[]);
    return reduce;
  }
  function useStreamingText(text,streaming,speed=12){
    const reduced=useReducedMotion(), everLive=window.React.useRef(!!streaming);
    if(streaming)everLive.current=true;
    // What is already there shows at once: coming back to a chat, or reopening one whose reply is still
    // running, never types the reply out again from the top. Only text that arrives from now on is typed.
    const [visible,setVisible]=window.React.useState(()=>text);
    const shown=window.React.useRef(visible), target=window.React.useRef(text), frame=window.React.useRef(null), rate=window.React.useRef(speed);
    const lastTime=window.React.useRef(0), budget=window.React.useRef(0);
    target.current=text;
    rate.current=speed;
    const cancel=()=>{
      if(frame.current===null)return;
      if(typeof window.cancelAnimationFrame==='function')window.cancelAnimationFrame(frame.current);
      else clearTimeout(frame.current);
      frame.current=null;
    };
    const schedule=callback=>{
      if(typeof window.requestAnimationFrame==='function')return window.requestAnimationFrame(callback);
      return setTimeout(()=>callback(Date.now()),16);
    };
    const finish=()=>{cancel();lastTime.current=0;budget.current=0;shown.current=target.current;setVisible(target.current);};
    window.React.useEffect(()=>cancel,[]);
    window.React.useEffect(()=>{
      if(reduced || !everLive.current){finish();return;}
      if(!text.startsWith(shown.current)){
        let same=0;while(same<Math.min(text.length,shown.current.length) && text[same]===shown.current[same])same++;
        shown.current=text.slice(0,same);setVisible(shown.current);
      }
      if(shown.current.length>=text.length)return;
      if(frame.current!==null)return;
      lastTime.current=0;
      // Show the first arriving word on the very next frame with zero lag.
      if(!shown.current)budget.current=1;
      const tick=now=>{
        frame.current=null;
        const current=shown.current.length, tail=target.current.slice(current);
        if(!tail){lastTime.current=0;budget.current=0;return;}
        const stamp=typeof now==='number'?now:Date.now();
        const dt=lastTime.current?Math.min(0.05,Math.max(0.004,(stamp-lastTime.current)/1000)):0.016;
        lastTime.current=stamp;
        const words=tail.match(/\s*\S+\s*/gu) || [tail];
        const baseWps=Math.max(6,Math.min(30,Number(rate.current) || 12));
        // Gentle catch-up so fast bursts still glide smoothly instead of dumping all at once.
        const wps=baseWps + Math.min(baseWps * 1.5, words.length * 0.45);
        budget.current += wps * dt;
        const take=Math.min(words.length,Math.floor(budget.current));
        if(take>=1){
          budget.current -= take;
          const end=current+words.slice(0,take).join('').length;
          shown.current=target.current.slice(0,end);
          setVisible(shown.current);
        }
        if(shown.current.length<target.current.length)frame.current=schedule(tick);
        else {lastTime.current=0;budget.current=0;}
      };
      frame.current=schedule(tick);
    },[text,speed,reduced,streaming]);
    return {text:reduced?text:visible,pending:!reduced && visible!==text,animated:everLive.current && !reduced,finish};
  }
  function AnimatedStatus({text,variant='cascade'}){
    const reduced=useReducedMotion(),[scrambled,setScrambled]=window.React.useState(text);
    window.React.useEffect(()=>{
      if(reduced || variant!=='scramble'){setScrambled(text);return;}
      let start=performance.now();const chars='#%&@$?/ABCDEFG';
      const timer=setInterval(()=>{const progress=Math.min(1,(performance.now()-start)/450),count=Math.ceil(text.length*progress);
        setScrambled([...text].map((c,i)=>i<count || /\s/.test(c)?c:chars[(i+count)%chars.length]).join(''));
        if(progress===1)clearInterval(timer);
      },30);
      return()=>clearInterval(timer);
    },[text,variant,reduced]);
    return h('span',{className:'agent-loading-text agent-loading-'+variant,'aria-label':text},
      h('span',{'aria-hidden':true,key:text},variant==='cascade' && !reduced
        ? [...text].map((char,index)=>h('span',{key:index,className:'agent-loading-character',style:{animationDelay:Math.min(index*18,250)+'ms'}},char))
        : variant==='scramble'?scrambled:text));
  }
  window.VellumUI={...window.VellumUI,ResponsePreferencesProvider,useResponsePreferences,useStreamingText,AnimatedStatus};
})();
