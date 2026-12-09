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
    const shown=window.React.useRef(visible), target=window.React.useRef(text), timer=window.React.useRef(null), rate=window.React.useRef(speed);
    target.current=text;
    rate.current=speed;
    const finish=()=>{clearTimeout(timer.current);timer.current=null;shown.current=target.current;setVisible(target.current);};
    window.React.useEffect(()=>()=>clearTimeout(timer.current),[]);
    window.React.useEffect(()=>{
      if(reduced || !everLive.current || !streaming){finish();return;}
      if(!text.startsWith(shown.current)){
        let same=0;while(same<Math.min(text.length,shown.current.length) && text[same]===shown.current[same])same++;
        shown.current=text.slice(0,same);setVisible(shown.current);
      }
      if(shown.current.length>=text.length)return;
      if(timer.current!==null)return;
      const step=()=>{
        timer.current=null;
        const current=shown.current.length, tail=target.current.slice(current);
        if(!tail)return;
        const words=tail.match(/\s*\S+\s*/gu) || [tail];
        const take=Math.min(8,Math.max(1,Math.ceil(words.length/12)));
        const end=current+words.slice(0,take).join('').length;
        shown.current=target.current.slice(0,end);setVisible(shown.current);
        if(end<target.current.length)timer.current=setTimeout(step,1000/Math.max(2,Math.min(24,rate.current)));
      };
      timer.current=setTimeout(step,shown.current?1000/Math.max(2,Math.min(24,speed)):0);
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
