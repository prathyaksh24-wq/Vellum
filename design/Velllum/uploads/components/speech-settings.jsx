// Voice settings. Layout and behavior follow T3 Code's voice settings
// (MIT License, Copyright (c) 2026 T3 Tools Inc.).
(function () {
  const {useEffect,useMemo,useRef,useState}=React;
  const speech=()=>window.VellumApi?.speech;
  const voice=()=>window.VellumApi?.voice;
  const PREFS_EVENT='vellum:dictation-preferences';
  const DEFAULTS={language:'auto',dictionary:[],dictionary_aliases:{},shared_dictionary:[],hold_shortcut:'',toggle_shortcut:'',
    provider:'local',model_id:'',cloud_model:'',translate_to_english:false,silence_filtering:true,remove_filler_words:true,
    streaming:true,acceleration:'auto',unload_timeout:'min_15',shortcut_mode:'auto',microphones:[],
    cleanup_enabled:false,cleanup_mode:'default',cleanup_instructions:'',cleanup_model:'',correction_cue:'',
    read_aloud_provider:'off',read_aloud_model:'',read_aloud_voice:'',read_aloud_speed:1,read_aloud_skip_code:true};
  const UNLOAD=[['never','Never'],['immediately','Immediately'],['min_2','After 2 minutes'],['min_5','After 5 minutes'],
    ['min_10','After 10 minutes'],['min_15','After 15 minutes'],['hour_1','After 1 hour']];
  const MODES={auto:['Auto','Tap to start or stop, or hold to talk.'],hold:['Hold','Records only while you hold the shortcut.'],
    toggle:['Toggle','Press once to start and again to stop.']};
  const SORTS=[['recommended','Recommended'],['size','Smallest'],['accuracy','Most accurate'],['speed','Fastest']];
  const ROLES={recommended:['Recommended','A good balance of accuracy and speed for this language.'],
    faster:['Faster','Quicker than the recommended model, with useful accuracy.'],
    accurate:['More accurate','More accurate than the recommended model, but slower.']};
  const SIGN_IN_ERRORS={rejected:'OpenRouter did not accept this sign-in. Try again.',expired:'This sign-in expired. Sign in again.',
    unavailable:'OpenRouter sign-in is unavailable right now. Try again or paste a key.'};
  const MAX_TERMS=100,MAX_ALIASES=8,MAX_CHARS=50,MIC_SECONDS=10;

  // speech.dispatch bypasses the app's action runtime, which needs the original
  // request to confirm. Kept in memory only while a confirmation is open.
  const requests=new WeakMap();

  const icons={up:'M12 19V5 M6 11l6-6 6 6',down:'M12 5v14 M6 13l6 6 6-6',x:'M6 6l12 12 M18 6 6 18',plus:'M12 5v14 M5 12h14',
    edit:'m15 4 5 5 M4 20l5-1L21 7l-5-5L4 14z',
    mic:'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z M19 10v2a7 7 0 0 1-14 0v-2 M12 19v3',
    micOff:'M2 2l20 20 M18.89 13.23A7 7 0 0 0 19 12v-2 M5 10v2a7 7 0 0 0 12 5 M15 9.34V5a3 3 0 0 0-5.68-1.33 M9 9v3a3 3 0 0 0 5.12 2.12 M12 19v3',
    laptop:'M4 16V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10 M2.5 16h19l.5 3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z',
    monitor:'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M8 21h8 M12 17v4',
    volume:'M11 5 6 9H2v6h4l5 4z M15.54 8.46a5 5 0 0 1 0 7.07 M19.07 4.93a10 10 0 0 1 0 14.14',
    mute:'M11 5 6 9H2v6h4l5 4z M22 9l-6 6 M16 9l6 6',
    stop:'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    play:'M7 4l13 8-13 8z',pause:'M7 5h3v14H7z M14 5h3v14h-3z',again:'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8 M3 3v5h5'};
  const Icon=({name,size=14})=><svg className="speech-glyph" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>;
  const logos={openai:['0 0 24 24','M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z'],openrouter:['0 0 1024 730','M795.893 0C915.776 0 1012.95 97.9963 1012.95 218.88C1012.95 339.764 915.776 437.76 795.893 437.76L1011.2 654.869C1038.55 682.447 1019.18 729.6 980.504 729.6H361.77C161.97 729.6 0 566.273 0 364.8C0 163.327 161.97 0 361.77 0L795.893 0ZM361.77 145.92C241.89 145.92 144.708 243.916 144.708 364.8C144.708 485.684 241.89 583.68 361.77 583.68C481.649 583.68 578.831 485.684 578.831 364.8C578.831 243.916 481.649 145.92 361.77 145.92Z'],elevenlabs:['0 0 24 24','M7 3h3.5v18H7zM13.5 3H17v18h-3.5z'],xai:['0 0 24 24','M9.26905 15.284L17.2479 9.36086C17.6391 9.07047 18.1981 9.18374 18.3845 9.63478C19.3655 12.0135 18.9272 14.8721 16.9755 16.8349C15.0238 18.7976 12.3082 19.228 9.8261 18.2477L7.1146 19.5102C11.0037 22.1834 15.7263 21.5223 18.6774 18.5525C21.0182 16.1985 21.7432 12.9897 21.0653 10.0961L21.0714 10.1023C20.0884 5.85143 21.3131 4.15233 23.8218 0.677913C23.8812 0.595532 23.9406 0.513151 24 0.428711L20.6987 3.74866V3.73836L9.267 15.2861','M7.62249 16.7237C4.83113 14.0422 5.3124 9.89222 7.69417 7.49905C9.45541 5.72786 12.341 5.00497 14.86 6.06768L17.5653 4.81138C17.0779 4.45714 16.4533 4.07613 15.7365 3.80839C12.4966 2.46764 8.6178 3.13492 5.98413 5.78141C3.45081 8.32904 2.65415 12.2463 4.02219 15.5889C5.04412 18.0871 3.36889 19.8541 1.68137 21.6377C1.08337 22.2699 0.483318 22.9022 0 23.5716L7.62045 16.7257']};
  const Logo=({id})=>{const [box,...paths]=logos[id] || [];return box?<svg className="speech-glyph" data-logo={id} viewBox={box} width="16" height="16" fill="currentColor" fillRule="evenodd" aria-hidden="true">{paths.map(d=><path key={d} d={d}/>)}</svg>:null;};

  const names=new Map();
  function languageName(code) {
    if(code==='auto')return 'Auto detect';
    if(!names.has(code)){
      let name=code;
      try{name=voice()?.languageName?.(code) || new Intl.DisplayNames(['en'],{type:'language'}).of(code) || code;}catch(_){}
      names.set(code,name);
    }
    return names.get(code);
  }
  const byName=(a,b)=>languageName(a).localeCompare(languageName(b));
  const clean=value=>String(value || '').replace(/\s+/g,' ').trim().normalize('NFC');
  const fold=value=>clean(value).toLowerCase();
  const busyState=state=>state==='downloading' || state==='verifying';
  const size=bytes=>bytes>0?speech().formatSize(bytes):'';
  const round=value=>String(Math.round(value*100)/100);
  const message=(err,fallback)=>(err && err.message) || fallback;

  function Row({title,note,control,children,className=''}) {
    const body=React.Children.toArray(children);
    return <div className={'set-row speech-row '+className}>
      <div className="speech-row-main">
        <div className="speech-row-text"><h4>{title}</h4>{note && <span className="sr-sub">{note}</span>}</div>
        {control?<div className="sr-end">{control}</div>:null}
      </div>
      {body.length>0 && <div className="speech-row-body">{body}</div>}
    </div>;
  }
  const Toggle=({label,on,disabled,onToggle})=><button type="button" className={'sw'+(on?' on':'')} role="switch" aria-label={label} aria-checked={!!on} disabled={!!disabled} onClick={()=>onToggle(!on)}/>;
  // Menus float above the page so controls in lower rows cannot cover them.
  const canFloat=typeof HTMLElement!=='undefined' && typeof HTMLElement.prototype.showPopover==='function';
  function Pick({label,value,options,disabled,onPick,width=230,shown}) {
    const list=options.map(option=>Array.isArray(option)?{value:option[0],label:option[1],sub:option[2]}:option);
    return <window.VellumUI.VSelect className="pdrop-select speech-select" floating={canFloat} alignEnd displayValue={shown} ariaLabel={label} value={value} options={list} disabled={!!disabled} menuWidth={width} onValueChange={next=>{if(next!==value)onPick(next);}}/>;
  }
  const Button=({children,kind='',...rest})=><button type="button" className={'speech-btn '+kind} {...rest}>{children}</button>;
  const IconButton=({icon,label,...rest})=><button type="button" className="speech-icon" aria-label={label} title={label} {...rest}><Icon name={icon}/></button>;
  const Group=({title,children})=><section className="speech-group" aria-label={title}><h3 className="speech-group-title">{title}</h3><div className="dictation-group speech-card">{children}</div></section>;
  const withCurrent=(options,value,label)=>value && !options.some(option=>option.value===value)?[...options,{value,label:label || value}]:options;

  function useCatalog(enabled,load) {
    const [data,setData]=useState(null),[failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
    useEffect(()=>{
      if(!enabled)return;
      let live=true;setFailed(false);
      Promise.resolve().then(load).then(value=>{if(live)setData(value || {models:[]});},()=>{if(live)setFailed(true);});
      return ()=>{live=false;};
    },[enabled,attempt]);
    return {data,failed,retry:()=>setAttempt(n=>n+1)};
  }

  function Dictionary({label,entries,disabled,onCommit}) {
    const [draft,setDraft]=useState(''),[alias,setAlias]=useState(null),[error,setError]=useState('');
    const taken=new Set(entries.flatMap(entry=>[entry.term,...entry.aliases]).map(fold));
    const addTerms=async()=>{
      if(disabled || !draft.trim())return;
      const seen=new Set(taken),fresh=[];
      draft.split(/[,\n]/).map(clean).forEach(term=>{const key=fold(term);if(key && !seen.has(key)){seen.add(key);fresh.push(term);}});
      if(!fresh.length)return setError('That is already in the dictionary.');
      if(fresh.some(term=>term.length>MAX_CHARS))return setError('Keep each word or phrase to 50 characters.');
      if(entries.length+fresh.length>MAX_TERMS)return setError('A dictionary holds up to 100 entries.');
      setError('');
      if(await onCommit([...entries,...fresh.map(term=>({term,aliases:[]}))]))setDraft('');
    };
    const update=(term,change)=>onCommit(entries.map(entry=>entry.term===term?{term,aliases:change(entry.aliases)}:entry));
    const addAlias=async()=>{
      const value=clean(alias?.value),entry=entries.find(item=>item.term===alias?.term);
      if(disabled || !value || !entry)return;
      if(entry.aliases.length>=MAX_ALIASES)return setError('Each word can have up to 8 aliases.');
      if(value.length>MAX_CHARS)return setError('Keep each alias to 50 characters.');
      if(taken.has(fold(value)))return setError('That is already in the dictionary.');
      setError('');
      if(await update(entry.term,list=>[...list,value]))setAlias(null);
    };
    const enter=action=>event=>{if(event.key==='Enter' && !event.nativeEvent?.isComposing){event.preventDefault();void action();}};
    return <div className="speech-dictionary">
      <div className="speech-inline">
        <input className="speech-input" aria-label={'Add to '+label} placeholder={window.VellumI18n.t("Add words, separated by commas")} value={draft} maxLength={5100} disabled={disabled}
          onChange={event=>{setDraft(event.target.value);setError('');}} onKeyDown={enter(addTerms)}/>
        <Button disabled={disabled || !draft.trim() || entries.length>=MAX_TERMS} onClick={()=>void addTerms()}><Icon name="plus"/><T>Add</T></Button>
      </div>
      {error && <p className="speech-error" role="alert">{error}</p>}
      {entries.length>0 && <ul className="speech-chips" aria-label={label+' entries'}>{entries.map(entry=><li className="speech-chip" key={entry.term}>
        <bdi className="speech-chip-term">{entry.term}</bdi>
        {entry.aliases.map(item=><span className="speech-alias" key={item}><bdi>{item}</bdi>
          <IconButton icon="x" label={'Remove alias '+item} disabled={disabled} onClick={()=>void update(entry.term,list=>list.filter(other=>other!==item))}/></span>)}
        {alias?.term===entry.term
          ? <span className="speech-alias-edit">
              <input className="speech-input" autoFocus aria-label={'Alias for '+entry.term} placeholder={window.VellumI18n.t("Common misspelling")} maxLength={MAX_CHARS} value={alias.value}
                onChange={event=>{setAlias({term:entry.term,value:event.target.value});setError('');}}
                onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setAlias(null);setError('');}else enter(addAlias)(event);}}/>
              <button type="button" className="speech-link" disabled={disabled || !alias.value.trim()} onClick={()=>void addAlias()}><T>Add alias</T></button>
            </span>
          : entry.aliases.length<MAX_ALIASES && <button type="button" className="speech-link" aria-label={'Add an alias for '+entry.term} title={window.VellumI18n.t("Add a common misspelling")} disabled={disabled}
              onClick={()=>{setAlias({term:entry.term,value:''});setError('');}}>+ Alias</button>}
        <IconButton icon="x" label={'Remove '+entry.term} disabled={disabled} onClick={()=>void onCommit(entries.filter(item=>item.term!==entry.term))}/>
      </li>)}</ul>}
    </div>;
  }

  function chordOf(event) {
    const code=event.code || '';
    const key=/^Key[A-Z]$/.test(code)?code.slice(3):/^Digit[0-9]$/.test(code)?code.slice(5):/^(Space|F(?:[1-9]|1[0-2]))$/.test(code)?code:'';
    if(!key || !(event.ctrlKey || event.altKey || event.metaKey))return '';
    return [event.ctrlKey && 'Ctrl',event.altKey && 'Alt',event.shiftKey && 'Shift',event.metaKey && 'Meta',key].filter(Boolean).join('+');
  }
  function ShortcutRow({title,note,value,disabled,onCommit}) {
    const [draft,setDraft]=useState(null),[error,setError]=useState('');
    const close=()=>{setDraft(null);setError('');};
    const capture=event=>{
      event.preventDefault();event.stopPropagation();
      if(event.key==='Escape')return close();
      if(event.key==='Backspace' || event.key==='Delete'){setDraft('');setError('');return;}
      const next=chordOf(event);
      if(next){setDraft(next);setError('');}
      else if(!['Control','Alt','Shift','Meta'].includes(event.key))setError('Include Ctrl, Alt or Meta.');
    };
    return <Row title={title} note={note} control={draft===null
      ? <button type="button" className="dictation-shortcut" aria-label={'Change '+title.toLowerCase()} disabled={disabled} onClick={()=>setDraft(value || '')}><span>{value || 'Off'}</span><Icon name="edit"/></button>
      : <div className="speech-inline speech-wrap">
          <input className="speech-input speech-chord" data-shortcut-capture="true" autoFocus readOnly value={draft || 'Press shortcut'} aria-label={title+' keys'} onKeyDown={capture}/>
          <Button disabled={disabled} onClick={async()=>{if(await onCommit(draft))close();}}><T>Save</T></Button>
          <Button onClick={close}><T>Cancel</T></Button>
        </div>}>
      {error && <p className="speech-error" role="alert">{error}</p>}
    </Row>;
  }

  function signInOutcome(receipt) {
    if(receipt?.status!=='applied')return 'unavailable';
    return receipt.result?.status || 'pending';
  }
  function SignIn({disabled,run,onDone,where}) {
    const [flow,setFlow]=useState(null),[code,setCode]=useState(''),[error,setError]=useState(''),[starting,setStarting]=useState(false);
    const done=useRef(onDone);done.current=onDone;
    const settle=outcome=>{
      setFlow(null);setCode('');
      if(outcome==='signed-in'){setError('');void done.current();}else setError(SIGN_IN_ERRORS[outcome]);
    };
    useEffect(()=>{
      if(!flow)return;
      let live=true,timer;
      const poll=async()=>{
        let outcome='pending';
        try{outcome=signInOutcome(await speech().dispatch('speech.sign_in.status',{state:flow.state}));}catch(_){/* keep waiting through brief failures */}
        if(!live)return;
        if(outcome==='pending')timer=setTimeout(poll,2000);else settle(outcome);
      };
      timer=setTimeout(poll,2000);
      return ()=>{live=false;clearTimeout(timer);};
    },[flow]);
    const start=async()=>{
      setStarting(true);setError('');
      try{
        const {authorization_url,state}=await speech().startSignIn();
        const url=new URL(authorization_url);
        if(url.protocol!=='https:' || !state)throw new Error('OpenRouter sign-in could not start.');
        setFlow({url:url.href,state});
        window.open(url.href,'_blank','noopener,noreferrer');
      }catch(err){setError(message(err,'OpenRouter sign-in could not start.'));}
      finally{setStarting(false);}
    };
    const finish=()=>run('speech.sign_in.finish',{state:flow.state,code:code.trim()},{where,title:'Finish signing in to OpenRouter?',failure:'That sign-in code did not work.',
      then:receipt=>{const outcome=signInOutcome(receipt);settle(outcome==='pending'?'signed-in':outcome);}});
    return <div className="speech-signin">
      {!flow?<Button disabled={disabled || starting} onClick={()=>void start()}><T>Sign in with OpenRouter</T></Button>:<>
        <p className="speech-note" role="status"><T>Finish signing in in your browser.</T> <a href={flow.url} target="_blank" rel="noopener noreferrer"><T>Open the sign-in page again</T></a></p>
        <form className="speech-inline" onSubmit={event=>{event.preventDefault();if(code.trim())void finish();}}>
          <input className="speech-input" aria-label={window.VellumI18n.t("OpenRouter sign-in code")} placeholder={window.VellumI18n.t("Or paste the code OpenRouter shows")} autoComplete="off" spellCheck={false} maxLength={4096} value={code} onChange={event=>setCode(event.target.value)}/>
          <Button type="submit" disabled={disabled || !code.trim()}><T>Finish sign-in</T></Button>
          <Button onClick={()=>{setFlow(null);setCode('');}}><T>Cancel</T></Button>
        </form>
      </>}
      {error && <p className="speech-error" role="alert">{error}</p>}
    </div>;
  }

  function CloudKey({provider,saved,disabled,run,refresh,where='top',purpose='transcribe with'}) {
    const [secret,setSecret]=useState(''),[managing,setManaging]=useState(false);
    const name=provider.name || provider.label;
    const configure=(args,title)=>run('provider.credential.configure',args,{where,title,secret:args.secret,
      note:args.clear?'Anything else in Vellum that uses this '+name+' key will lose access too.':'The key is stored securely on this computer.',
      confirm:args.clear?'Remove key':'Save key',failure:'The '+name+' key could not be updated.',then:()=>setManaging(false)});
    const submit=event=>{
      event.preventDefault();
      const value=secret.trim();
      if(!value || disabled)return;
      setSecret('');
      void configure({provider:provider.id,secret:value,keep_chat_model:true},'Save this '+name+' API key?');
    };
    return <Row title={name+' API key'} note={saved?'A key is saved on this computer.':'Add an API key to '+purpose+' '+name+'.'}
      control={saved && <Button aria-expanded={managing} onClick={()=>{setManaging(!managing);setSecret('');}}>{managing?'Done':'Manage key'}</Button>}>
      {(!saved || managing) && <div className="speech-stack">
        {provider.id==='openrouter' && <SignIn where={where} disabled={disabled} run={run} onDone={async()=>{setManaging(false);await refresh();}}/>}
        <form className="speech-inline" autoComplete="off" onSubmit={submit}>
          <input className="speech-input" type="password" aria-label={name+' API key'} placeholder={saved?'Enter a new API key':'Enter API key'} autoComplete="new-password" spellCheck={false} maxLength={4096}
            value={secret} disabled={disabled} onChange={event=>setSecret(event.target.value)}/>
          <Button type="submit" disabled={disabled || !secret.trim()}><T>Save key</T></Button>
          {saved && <Button kind="danger" disabled={disabled} onClick={()=>{setSecret('');void configure({provider:provider.id,clear:true},'Remove the '+name+' API key?');}}><T>Remove key</T></Button>}
        </form>
      </div>}
    </Row>;
  }

  const clock=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
  function MicPlayback({src,duration}) {
    const audio=useRef(null);
    const [playing,setPlaying]=useState(false),[position,setPosition]=useState(0),[failed,setFailed]=useState(false);
    const toggle=async()=>{
      const player=audio.current;
      if(!player.paused)return player.pause();
      setFailed(false);
      if(player.ended)player.currentTime=0;
      try{await player.play();}catch(_){setFailed(true);}
    };
    const shown=Math.min(position,duration);
    return <>
      <audio ref={audio} src={src} preload="metadata" onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)}
        onTimeUpdate={()=>setPosition(audio.current?.currentTime || 0)} onError={()=>setFailed(true)}/>
      <IconButton icon={playing?'pause':'play'} label={playing?'Pause recording':'Play recording'} onClick={()=>void toggle()}/>
      {failed?<span className="speech-error speech-grow" role="alert"><T>Could not play this recording. Try recording again.</T></span>
        :<input className="speech-seek speech-grow" type="range" aria-label={window.VellumI18n.t("Recording playback position")} min={0} max={duration} step={0.01} value={shown}
          onChange={event=>{const next=Number(event.target.value);audio.current.currentTime=next;setPosition(next);}}/>}
      <span className="speech-note speech-recording">{clock(shown)} / {clock(duration)}</span>
    </>;
  }

  function MicTest({deviceId,onAccess}) {
    const [phase,setPhase]=useState('idle'),[clip,setClip]=useState(null),[elapsed,setElapsed]=useState(0),[error,setError]=useState(''),[levels,setLevels]=useState([]);
    const session=useRef(null),url=useRef('');
    const release=()=>{
      const current=session.current;session.current=null;
      if(!current)return;
      clearTimeout(current.limit);clearInterval(current.tick);clearInterval(current.meter);
      if(current.recorder && current.recorder.state!=='inactive')current.recorder.stop();
      current.stream?.getTracks().forEach(track=>track.stop());
      current.context?.close().catch(()=>{});
    };
    const drop=()=>{if(url.current)URL.revokeObjectURL(url.current);url.current='';};
    useEffect(()=>()=>{release();drop();},[]);
    const reset=()=>{release();drop();setClip(null);setError('');setPhase('idle');};
    const stop=()=>{const recorder=session.current?.recorder;if(recorder && recorder.state!=='inactive')recorder.stop();};
    const measure=(current,stream)=>{
      if(typeof AudioContext==='undefined')return;
      try{
        current.context=new AudioContext();
        const analyser=current.context.createAnalyser(),samples=new Float32Array(analyser.fftSize=1024);
        current.context.createMediaStreamSource(stream).connect(analyser);
        current.meter=setInterval(()=>{
          analyser.getFloatTimeDomainData(samples);
          const level=Math.min(1,Math.sqrt(samples.reduce((sum,v)=>sum+v*v,0)/samples.length)*8);
          setLevels(list=>[...list.slice(-15),level]);
        },60);
      }catch(_){/* recording works without the level meter */}
    };
    const start=async()=>{
      reset();setElapsed(0);setLevels([]);
      if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder==='undefined'){setError('Microphone testing is not available here.');return;}
      const current={};session.current=current;setPhase('starting');
      try{
        const stream=await navigator.mediaDevices.getUserMedia({audio:deviceId?{deviceId:{exact:deviceId}}:true,video:false});
        current.stream=stream;
        if(session.current!==current){stream.getTracks().forEach(track=>track.stop());return;}
        onAccess();
        const recorder=new MediaRecorder(stream),chunks=[],began=Date.now();
        current.recorder=recorder;
        recorder.ondataavailable=event=>{if(event.data?.size)chunks.push(event.data);};
        recorder.onerror=()=>{if(session.current===current){reset();setError('Recording failed. Try again.');}};
        recorder.onstop=()=>{
          if(session.current!==current)return;
          release();
          const blob=new Blob(chunks,{type:recorder.mimeType || 'audio/webm'});
          if(!blob.size){setPhase('idle');setError('No audio was recorded. Try again.');return;}
          url.current=URL.createObjectURL(blob);
          setClip({url:url.current,duration:Math.min(MIC_SECONDS,(Date.now()-began)/1000)});setPhase('ready');
        };
        recorder.start();setPhase('recording');measure(current,stream);
        current.tick=setInterval(()=>setElapsed(Math.min(MIC_SECONDS,(Date.now()-began)/1000)),250);
        current.limit=setTimeout(stop,MIC_SECONDS*1000);
      }catch(err){
        if(session.current!==current)return;
        reset();
        setError(err?.name==='NotAllowedError'?'Allow microphone access to test your microphone.':err?.name==='NotFoundError'?'No microphone was found.':'The microphone could not be opened.');
      }
    };
    const capturing=phase==='recording' || phase==='starting';
    return <Row title={window.VellumI18n.t("Test microphone")} note={window.VellumI18n.t("Record ten seconds and play it back. The audio stays on this device.")}
      control={capturing?<Button aria-label={window.VellumI18n.t("Stop recording")} disabled={phase!=='recording'} onClick={stop}><Icon name="stop"/><T>Stop</T></Button>
        :<Button onClick={()=>void start()}><Icon name={phase==='ready'?'again':'mic'}/>{phase==='ready'?'Record again':'Record'}</Button>}>
      {(phase!=='idle' || error) && <div className="speech-mic-test">
        {phase==='starting' && <span className="speech-note speech-grow" role="status"><T>Opening microphone…</T></span>}
        {phase==='recording' && <>
          <span className="speech-rec-dot" aria-hidden="true"/>
          <span className="speech-levels speech-grow" role="meter" aria-label={window.VellumI18n.t("Microphone input level")} aria-valuemin={0} aria-valuemax={1} aria-valuenow={Math.round((levels[levels.length-1] || 0)*100)/100}>
            {Array.from({length:16},(_,i)=><i key={i} style={{height:Math.max(3,(levels[levels.length-16+i] || 0)*22)+'px'}}/>)}
          </span>
          <span className="speech-note speech-recording" aria-label={window.VellumI18n.t("Recording time")}>{clock(elapsed)} / {clock(MIC_SECONDS)}</span>
        </>}
        {phase==='ready' && clip && <MicPlayback key={clip.url} src={clip.url} duration={clip.duration}/>}
        {error && <span className="speech-error speech-grow" role="alert">{error}</span>}
        <IconButton icon="x" label={phase==='ready'?'Discard recording':'Cancel microphone test'} onClick={reset}/>
      </div>}
    </Row>;
  }

  function Microphones({saved,disabled,onCommit,children}) {
    const api=speech();
    const [devices,setDevices]=useState([]),[forgotten,setForgotten]=useState([]),[error,setError]=useState('');
    const load=async()=>{
      try{setDevices(await api.listMics() || []);setError('');}
      catch(_){setError('Microphones could not be listed.');}
    };
    useEffect(()=>{
      void load();
      const media=navigator.mediaDevices;
      media?.addEventListener?.('devicechange',load);
      return ()=>media?.removeEventListener?.('devicechange',load);
    },[]);
    // Newly seen devices appear in the list but are saved only when the order is edited.
    const order=api.rememberMics(api.micOrder(saved),devices.filter(device=>!forgotten.includes(device.deviceId))).slice(0,32);
    if(!order.some(entry=>entry.kind==='default'))order[31]={kind:'default',device_id:'',label:''};
    const known=devices.some(device=>device.deviceId);
    const inUse=api.preferredMic(order,devices);
    const commit=next=>onCommit(next.map(entry=>({kind:entry.kind,device_id:entry.device_id || '',label:entry.label || ''})));
    const move=(index,step)=>{const next=order.slice();[next[index],next[index+step]]=[next[index+step],next[index]];void commit(next);};
    const forget=async entry=>{if(await commit(order.filter(item=>api.micKey(item)!==api.micKey(entry))))setForgotten(list=>[...list,entry.device_id]);};
    return <>
      <Row title={window.VellumI18n.t("Microphone priority")} note={window.VellumI18n.t("Dictation uses the first connected microphone in this list.")}
        control={<Button aria-label={window.VellumI18n.t("Refresh microphones")} onClick={()=>{setForgotten([]);void load();}}><T>Refresh</T></Button>}>
        <ol className="speech-list" aria-label={window.VellumI18n.t("Microphones, preferred first")}>{order.map((entry,index)=>{
          const isDefault=entry.kind==='default',device=devices.find(item=>item.deviceId===entry.device_id);
          const name=isDefault?'System default':entry.label || device?.label || 'Saved microphone';
          const active=isDefault?!inUse:inUse===entry.device_id;
          return <li className="speech-mic" key={api.micKey(entry)}>
            <span className="speech-mic-rank">{index+1}</span><span className="speech-mic-name">{name}</span>
            {active?<span className="speech-badge"><T>In use</T></span>:!isDefault && known && !device && <span className="speech-note"><T>Not connected</T></span>}
            <IconButton icon="up" label={'Move '+name+' up'} disabled={disabled || index===0} onClick={()=>move(index,-1)}/>
            <IconButton icon="down" label={'Move '+name+' down'} disabled={disabled || index===order.length-1} onClick={()=>move(index,1)}/>
            {isDefault?<span className="speech-icon"/>:<IconButton icon="x" label={'Remove '+name} disabled={disabled} onClick={()=>void forget(entry)}/>}
          </li>;
        })}</ol>
        {!devices.some(device=>device.label) && <p className="speech-note"><T>Test your microphone once to see the names of connected microphones.</T></p>}
        {error && <p className="speech-error" role="alert">{error}</p>}
      </Row>
      <MicTest deviceId={inUse} onAccess={load}/>
      {children}
    </>;
  }

  // Tries the chosen model in place, so the words appear beside the controls.
  function useModelTest() {
    const [take,setTake]=useState(null),controller=useRef(null);
    const patch=next=>setTake(now=>({...(now || {text:''}),...next}));
    const drop=()=>{const old=controller.current;controller.current=null;void old?.cancel();};
    useEffect(()=>drop,[]);
    const start=()=>{
      drop();
      const mine=fn=>value=>{if(controller.current===made)fn(value);};
      const made=controller.current=voice().createDictation({immediate:true,speech:true,
        onChange:mine(value=>patch({state:value.state,error:value.error})),
        onPartial:mine(text=>patch({text})),onTranscript:mine(text=>patch({text})),onEmpty:mine(()=>patch({text:''}))});
      setTake({state:'connecting',text:''});void made.start();
    };
    return {take,start,stop:()=>void controller.current?.done(),close:()=>{drop();setTake(null);}};
  }
  function ModelTest({test}) {
    const {take}=test;
    if(!take)return null;
    const listening=['connecting','recording','paused'].includes(take.state);
    return <div className="speech-test">
      <p className={take.error?'speech-error':take.text?'speech-test-text':'speech-note'} role={take.error?'alert':'status'}>{take.error || take.text || (listening?'Listening…':take.state==='processing'?'Finishing…':'No speech heard.')}</p>
      <div className="speech-actions">
        {listening && <Button kind="primary" onClick={test.stop}><T>Stop</T></Button>}
        <IconButton icon="x" label={listening?'Discard test':'Close test'} onClick={test.close}/>
      </div>
    </div>;
  }

  function Progress({model}) {
    const value=speech().percent(model.downloaded,model.size);
    return <div className="speech-progress" role="progressbar" aria-label={model.name+' download progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}><span style={{width:value+'%'}}/></div>;
  }
  const progressLabel=model=>model.state==='verifying'?'Verifying':speech().percent(model.downloaded,model.size)+'% downloaded';

  function ModelBrowser({models,policy,status,intent,disabled,downloading,actions,onTest,testView,speechModels}) {
    const api=speech();
    const [search,setSearch]=useState(''),[filter,setFilter]=useState(null),[sort,setSort]=useState('recommended');
    const [installedOnly,setInstalledOnly]=useState(false),[removing,setRemoving]=useState(''),[path,setPath]=useState('');
    const preferred=useMemo(()=>api.preferredLanguages() || [],[]);
    const available=useMemo(()=>[...new Set(models.flatMap(model=>model.languages || []))].sort(byName),[models]);
    const language=filter ?? ([intent,...preferred].find(code=>available.includes(code)) || '');
    const tier=status.benchmark_tier || 'cpu',hardware=tier==='cpu'?'CPU':'GPU';
    const scored=language || preferred.find(code=>available.includes(code)) || 'en';
    const roles=useMemo(()=>{
      const found=api.recommend(models,[scored],tier,policy);
      return found instanceof Map?found:new Map(Object.entries(found || {}));
    },[models,scored,tier,policy]);
    const roleOf=model=>roles.get(model.id) || (!roles.size && model.recommended?'recommended':'');
    const accuracy=(model,code)=>model.benchmark?.accuracy?.[code];
    const speed=model=>model.benchmark?.seconds_per_30s?.[tier];
    const rank=model=>(model.active?0:model.state==='installed'?1:busyState(model.state)?2:3)*4+({recommended:0,faster:1,accurate:2}[roleOf(model)] ?? 3);
    const score=model=>sort==='size'?model.size:sort==='accuracy'?accuracy(model,scored)?.error_percent ?? Infinity:sort==='speed'?speed(model) ?? Infinity:rank(model);
    const words=search.toLowerCase().split(/\s+/).filter(Boolean);
    const shown=models.filter(model=>{
      if(language && !(model.languages || []).includes(language))return false;
      if(installedOnly && model.state!=='installed')return false;
      if(!words.length)return true;
      const text=[model.name,model.id,model.description,...(model.languages || []).map(languageName)].join(' ').toLowerCase();
      return words.every(word=>text.includes(word));
    }).sort((a,b)=>(score(a)-score(b)) || rank(a)-rank(b));
    const locked=disabled || downloading;
    const activeShown=shown.some(model=>model.active && model.state==='installed');
    const testButton=onTest?<Button disabled={status.state!=='ready'} onClick={()=>onTest()}><T>Test model</T></Button>:null;
    return <div className="speech-browser">
      {!speechModels && <div className="speech-row-main">
        <p className="speech-note"><T>Grades and speeds come from benchmarks on a reference</T> {hardware}. Results on your computer may differ.</p>
        {!activeShown && testButton}
      </div>}
      {testView}
      <div className="speech-toolbar">
        <input className="speech-input" type="search" aria-label={speechModels?'Search read-aloud models':'Search models'} placeholder={window.VellumI18n.t("Search models")} value={search} onChange={event=>setSearch(event.target.value)}/>
        <Pick label={speechModels?'Filter read-aloud models by language':'Filter models by language'} value={language} onPick={setFilter} options={[['','All languages'],...available.map(code=>[code,languageName(code)])]}/>
        <Pick label={speechModels?'Sort read-aloud models':'Sort models'} value={sort} onPick={setSort} options={speechModels?SORTS.slice(0,2):SORTS} width={180}/>
        <label className="speech-check"><input type="checkbox" checked={installedOnly} onChange={event=>setInstalledOnly(event.target.checked)}/><T>Downloaded only</T></label>
      </div>
      <div className="speech-list speech-models" role="region" aria-label={speechModels?'Read-aloud models':'Transcription models'} tabIndex={0}>
        {!shown.length && <p className="speech-note speech-empty"><T>No models match these filters.</T></p>}
        {shown.map(model=>{
          const langs=model.languages || [],role=ROLES[roleOf(model)],seconds=speed(model);
          const code=language || (accuracy(model,scored)?scored:langs.find(item=>accuracy(model,item)));
          const grade=code && accuracy(model,code);
          const failure=status.download_error?.model_id===model.id?status.download_error.message:'';
          const question=model.linked_from?'Stop using this file? The file stays on disk.':'Delete this model?';
          return <article className="speech-model" key={model.id} aria-label={model.name}>
            <div className="speech-model-main">
              <div className="speech-model-text">
                <div className="speech-model-head"><strong>{model.name}</strong>
                  {role && <span className="speech-badge accent" title={role[1]}>{role[0]}</span>}
                  {model.supports_streaming && <span className="speech-badge" title={window.VellumI18n.t("Transcribes while you record.")}><T>Streaming</T></span>}
                  {model.supports_translation && <span className="speech-badge" title={window.VellumI18n.t("Can translate speech into English.")}><T>Translate</T></span>}
                </div>
                {model.description && <p className="speech-note">{model.description}</p>}
                {model.linked_from && <p className="speech-note speech-path"><T>Using your file at</T> {model.linked_from}</p>}
                <div className="speech-facts">
                  {grade?<span>{languageName(code)}: <b>{grade.grade}</b> ({round(grade.error_percent)}<T>% error)</T></span>:code && model.benchmark && <span>{languageName(code)}: not benchmarked</span>}
                  {seconds!=null && <span><b>{round(seconds)} <T>s</T></b> <T>per 30 s on reference</T> {hardware}</span>}
                  <span>{langs.length===1?languageName(langs[0]):langs.length+' languages'}</span>
                  {model.size>0 && <span>{size(model.size)}</span>}
                  {model.license && <span>{model.license}</span>}
                </div>
                {busyState(model.state) && <><Progress model={model}/><p className="speech-note">{progressLabel(model)}</p></>}
                {failure && <p className="speech-error" role="alert">{failure}</p>}
              </div>
              <div className="speech-actions">
                {busyState(model.state)?<Button disabled={disabled} onClick={()=>void actions.cancel(model.id,'models')}><T>Cancel</T></Button>
                  :model.state==='downloadable'?<Button disabled={locked} onClick={()=>void actions.download(model.id,false,'models')}><T>Download</T></Button>
                  :model.active?<>{testButton}<Button disabled><T>Selected</T></Button></>
                  :<Button disabled={locked} onClick={()=>void actions.select(model.id,'models')}><T>Use model</T></Button>}
                {model.state==='installed' && !model.legacy && <Button kind="quiet" aria-label={(model.linked_from?'Stop using ':'Delete ')+model.name} disabled={locked} onClick={()=>setRemoving(model.id)}>{model.linked_from?'Stop using':'Delete'}</Button>}
              </div>
            </div>
            {removing===model.id && <div className="speech-confirm" role="alertdialog" aria-label={question}>
              <strong>{question}</strong>
              <div className="speech-actions"><Button onClick={()=>setRemoving('')}><T>Keep</T></Button>
                <Button kind="danger" disabled={disabled} onClick={async()=>{await actions.remove(model.id);setRemoving('');}}>{model.linked_from?'Stop using file':'Delete model'}</Button></div>
            </div>}
          </article>;
        })}
      </div>
      {status.supported!==false && <form className="speech-inline" onSubmit={async event=>{event.preventDefault();const target=path.trim().replace(/^"(.*)"$/,'$1');if(target && await actions.link(target))setPath('');}}>
        <input className="speech-input" aria-label={speechModels?'Path to an existing read-aloud model':'Path to an existing model'} placeholder={window.VellumI18n.t("Already have a model? Paste its file or folder path")} spellCheck={false} maxLength={4096} value={path} onChange={event=>setPath(event.target.value)}/>
        <Button type="submit" disabled={locked || !path.trim()}><T>Use existing</T></Button>
      </form>}
    </div>;
  }

  function Cleanup({settings,fallback,disabled,save}) {
    const catalog=useCatalog(true,()=>speech().cleanupModels());
    const [text,setText]=useState(settings.cleanup_instructions || ''),[cue,setCue]=useState(settings.correction_cue || '');
    useEffect(()=>setText(settings.cleanup_instructions || ''),[settings.cleanup_instructions]);
    useEffect(()=>setCue(settings.correction_cue || ''),[settings.correction_cue]);
    const custom=settings.cleanup_mode==='custom';
    const options=withCurrent([{value:'',label:'Same as chat'},...(catalog.data?.models || []).filter(model=>model.id).map(model=>({value:model.id,label:model.name || model.id,sub:model.local?'On this computer':'Cloud'}))],settings.cleanup_model);
    const saveCue=()=>{const next=clean(cue);if(next!==(settings.correction_cue || ''))void save({correction_cue:next},'cleanup');};
    return <>
      <Row title={window.VellumI18n.t("Instructions")} note={custom?'Your own instructions for cleaning up transcripts.':'Fixes punctuation, numbers, lists and spoken corrections.'}
        control={<Pick label={window.VellumI18n.t("Cleanup instructions")} value={custom?'custom':'default'} disabled={disabled} width={160} options={[['default','Built-in'],['custom','Custom']]}
          onPick={mode=>void save(mode==='custom' && !settings.cleanup_instructions?.trim()?{cleanup_mode:mode,cleanup_instructions:fallback || ''}:{cleanup_mode:mode},'cleanup')}/>}>
        {custom && <div className="speech-stack">
          <textarea className="speech-input" rows={8} aria-label={window.VellumI18n.t("Custom cleanup instructions")} maxLength={10000} value={text} onChange={event=>setText(event.target.value)}/>
          <div className="speech-actions"><Button disabled={disabled || !text.trim() || text===settings.cleanup_instructions} onClick={()=>void save({cleanup_instructions:text},'cleanup')}><T>Save instructions</T></Button></div>
        </div>}
      </Row>
      <Row title={window.VellumI18n.t("Cleanup model")} note={catalog.failed?'Cleanup models could not be loaded.':'Choose the model that cleans up transcripts, such as a faster or cheaper one.'}
        control={<>{catalog.failed && <Button onClick={catalog.retry}><T>Retry</T></Button>}<Pick label={window.VellumI18n.t("Cleanup model")} value={settings.cleanup_model || ''} options={options} disabled={disabled} width={280} onPick={cleanup_model=>void save({cleanup_model},'cleanup')}/></>}/>
      <Row title={window.VellumI18n.t("Correction cue")} note={window.VellumI18n.t("The phrase you say to fix a mistake, such as “scratch that”.")}
        control={<input className="speech-input speech-cue" aria-label={window.VellumI18n.t("Correction cue")} placeholder={window.VellumI18n.t("sorry")} maxLength={50} value={cue} disabled={disabled}
          onChange={event=>setCue(event.target.value)} onBlur={saveCue} onKeyDown={event=>{if(event.key==='Enter')saveCue();}}/>}/>
    </>;
  }

  const reader=()=>speech()?.readAloud;
  const PREVIEW='read-aloud-preview';
  const useReader=()=>React.useSyncExternalStore(reader().subscribe,reader().snapshot);

  // Beside Copy on a reply. Hidden while read aloud is off.
  const ReadAloudButton=props=>reader()?<ReplyReader {...props}/>:null;
  function ReplyReader({id,text}) {
    const fallback=useRef(null);
    if(!fallback.current)fallback.current='reply-'+Math.random().toString(36).slice(2);
    const key=String(id ?? fallback.current),api=reader(),now=useReader();
    const state=now.id===key?now.status:'idle',active=['loading','playing','paused'].includes(state);
    useEffect(()=>()=>{if(api.snapshot().id===key)api.stop();},[key]);
    useEffect(()=>{
      if(state!=='error')return;
      const timer=setTimeout(()=>{if(api.snapshot().id===key)api.stop();},8000);
      return ()=>clearTimeout(timer);
    },[state,key]);
    if(!now.enabled)return null;
    const label={loading:'Cancel reading',playing:'Pause reading',paused:'Resume reading'}[state] || 'Read aloud';
    return <>
      <button type="button" className={'act-btn read-aloud-btn'+(active?' on':'')+(state==='loading'?' waiting':'')} title={label} aria-label={label} aria-pressed={active}
        onPointerEnter={()=>void api.warm()} onFocus={()=>void api.warm()} onClick={()=>void api.toggle(key,text)}>
        <Icon name={state==='playing'?'pause':state==='paused'?'play':'volume'}/>
      </button>
      {(state==='playing' || state==='paused') && <button type="button" className="act-btn" title={window.VellumI18n.t("Stop reading")} aria-label={window.VellumI18n.t("Stop reading")} onClick={api.stop}><Icon name="stop"/></button>}
      {state==='error' && <span className="read-aloud-error" role="alert">{now.error}</span>}
    </>;
  }

  function VoiceId({value,disabled,onCommit}) {
    const [draft,setDraft]=useState(value);
    useEffect(()=>setDraft(value),[value]);
    const commit=()=>{const next=draft.trim();if(next!==value)onCommit(next);};
    return <input className="speech-input speech-cue" aria-label={window.VellumI18n.t("Read-aloud voice")} placeholder={window.VellumI18n.t("Default voice")} maxLength={300} value={draft} disabled={disabled}
      onChange={event=>setDraft(event.target.value)} onBlur={commit} onKeyDown={event=>{if(event.key==='Enter')commit();}}/>;
  }

  function ReadAloud({settings,status,device,disabled,save,run,refresh,loadPrefs,notice}) {
    const api=reader(),now=useReader();
    const provider=settings.read_aloud_provider,local=provider==='local',system=provider==='system';
    const cloud=api.PROVIDERS.find(item=>item.id===provider),hasKey=!!(cloud && status?.cloud_keys?.[cloud.id]);
    const blocked=status?.read_aloud_blocked || '';
    const [loaded,setLoaded]=useState(null),[attempt,setAttempt]=useState(0),[voices,setVoices]=useState([]);
    const wanted=local || (!!cloud && hasKey && !blocked);
    const reload=useRef(null),latest=useRef(provider);latest.current=provider;
    reload.current=async quiet=>{
      const mine=provider;
      try{
        const data=await api.models(mine);
        if(latest.current===mine)setLoaded({provider:mine,data});
        return data;
      }catch(_){if(!quiet && latest.current===mine)setLoaded({provider:mine,data:{models:[],error:'Read-aloud models could not be loaded.'}});}
    };
    useEffect(()=>{
      setLoaded(null);
      if(wanted)void reload.current();
    },[provider,wanted,attempt]);
    useEffect(()=>{
      const synth=window.speechSynthesis;
      if(!system || !synth)return;
      const update=()=>setVoices(api.voices().map(v=>({value:v.voiceURI,label:v.name,sub:v.lang})));
      update();synth.addEventListener?.('voiceschanged',update);
      return ()=>synth.removeEventListener?.('voiceschanged',update);
    },[system]);
    useEffect(()=>()=>{if(api.snapshot().id===PREVIEW)api.stop();},[]);

    const catalog=wanted && loaded?.provider===provider?loaded.data:null;
    const list=catalog?.models || [];
    const modelId=settings.read_aloud_model || catalog?.default_model || '';
    const model=list.find(item=>item.id===modelId);
    const downloading=list.some(item=>busyState(item.state));
    const models=useMemo(()=>list.map(item=>({...item,languages:item.languages || [],active:item.id===modelId && item.state==='installed'})),[catalog,modelId]);
    const settle=async()=>{await reload.current();adoptPrefs(await loadPrefs());};
    useEffect(()=>{
      if(!downloading)return;
      let live=true,timer;
      const tick=async()=>{
        const data=await reload.current(true);
        if(!live)return;
        if(data && !data.models.some(item=>busyState(item.state)))adoptPrefs(await loadPrefs());
        else timer=setTimeout(tick,1000);
      };
      timer=setTimeout(tick,1000);
      return ()=>{live=false;clearTimeout(timer);};
    },[downloading]);

    const change=patch=>{api.stop();return save(patch,'reader');};
    const pickModel=read_aloud_model=>change({read_aloud_model,read_aloud_voice:''});
    const choose=next=>{
      api.stop();
      const target=api.PROVIDERS.find(item=>item.id===next);
      if(!target)return void change({read_aloud_provider:next,read_aloud_model:'',read_aloud_voice:''});
      void run('speech.consent',{read_aloud:next},{where:'reader',title:'Send replies to '+target.name+'?',confirm:'Allow '+target.name,
        note:'When you play a reply, Vellum sends its text to '+target.name+' to be read aloud. '+target.name+' bills your API key. You can switch back at any time.',
        failure:target.name+' could not be turned on.'});
    };
    const act=(id,args,failure)=>run(id,args,{where:'reader',title:'Change this model?',failure,then:settle});
    const actions={
      download:model_id=>act('speech.read_aloud.download',{model_id,select:true},'The model could not be downloaded.'),
      select:pickModel,
      cancel:model_id=>act('speech.read_aloud.cancel',{model_id},'The download could not be cancelled.'),
      remove:model_id=>run('speech.read_aloud.remove',{model_id},{where:'reader',answered:true,failure:'The model could not be removed.',then:settle}),
      link:path=>act('speech.read_aloud.link',{path},'No usable model was found at that path.'),
    };
    const options=[{value:'off',label:'Off',icon:<Icon name="mute" size={16}/>},
      {value:'system',label:'System voices',icon:<Icon name="volume" size={16}/>,disabled:!window.speechSynthesis},
      device,...api.PROVIDERS.map(item=>({value:item.id,label:item.label,icon:<Logo id={item.id}/>}))];
    const choices=system?voices:(model?.voices || []).map(v=>({value:v.id,label:v.name || v.id}));
    const speeds=[...new Set([...api.SPEEDS,settings.read_aloud_speed])].sort((a,b)=>a-b);
    const previewing=now.id===PREVIEW && now.status!=='error';
    const problem=(cloud && blocked) || catalog?.error || '';
    const ready=system || (cloud?hasKey && !blocked:model?.state==='installed');
    const note=cloud?'Replies you play are sent to '+cloud.name+' to be read aloud.'
      :system?'Read completed replies with the play button beside Copy, using voices installed on this computer.'
      :local?'Read completed replies with the play button beside Copy. The text stays on this computer.'
      :'Read completed replies with the play button beside Copy. Hosted providers receive the reply text; a local model runs on this computer.';
    return <Group title={window.VellumI18n.t("Read aloud")}>
      <Row title={window.VellumI18n.t("Speech provider")} note={note}
        control={<Pick label={window.VellumI18n.t("Read-aloud provider")} value={provider} disabled={disabled || !status} onPick={choose} width={240} options={options}/>}>
        {problem && <div className="speech-inline speech-wrap"><p className="speech-error" role="alert">{problem}</p>{!(cloud && blocked) && <Button onClick={()=>setAttempt(n=>n+1)}><T>Retry</T></Button>}</div>}
        {notice('reader')}
      </Row>
      {cloud && status && !blocked && <CloudKey key={cloud.id} provider={cloud} saved={hasKey} disabled={disabled} run={run} where="reader" purpose="read aloud with"
        refresh={()=>{speech().changed?.();return refresh();}}/>}
      {local && (models.length>0?<Row title={window.VellumI18n.t("Models")} note={window.VellumI18n.t("Downloaded once to this computer, which reads replies without the text leaving it.")}>
        <ModelBrowser speechModels models={models} policy={{}} status={{download_error:catalog.download_error}} intent="auto" disabled={disabled} downloading={downloading} actions={actions}/>
      </Row>:!catalog && <Row title={window.VellumI18n.t("Models")} note={window.VellumI18n.t("Loading models…")}/>)}
      {cloud && provider!=='xai' && list.length>0 && <Row title={window.VellumI18n.t("Model")} note={'The '+cloud.name+' model that reads replies aloud.'}
        control={<Pick label={window.VellumI18n.t("Read-aloud model")} value={modelId} disabled={disabled} width={300} onPick={id=>void pickModel(id)}
          options={withCurrent(list.map(item=>({value:item.id,label:item.name || item.id})),modelId)}/>}/>}
      {(system || model) && <Row title={window.VellumI18n.t("Voice")} note={window.VellumI18n.t("An empty value uses the provider’s default voice.")}
        control={choices.length || !cloud?<Pick label={window.VellumI18n.t("Read-aloud voice")} value={settings.read_aloud_voice} disabled={disabled} width={280} onPick={read_aloud_voice=>void change({read_aloud_voice})}
          options={withCurrent([{value:'',label:'Default'},...choices],settings.read_aloud_voice)}/>
          :<VoiceId value={settings.read_aloud_voice} disabled={disabled} onCommit={read_aloud_voice=>void change({read_aloud_voice})}/>}/>}
      {provider!=='off' && <>
        <Row title={window.VellumI18n.t("Speed")} note={window.VellumI18n.t("Playback speed.")}
          control={<Pick label={window.VellumI18n.t("Read-aloud speed")} value={String(settings.read_aloud_speed)} disabled={disabled} width={140} options={speeds.map(s=>[String(s),s+'×'])}
            onPick={s=>void change({read_aloud_speed:Number(s)})}/>}/>
        <Row title={window.VellumI18n.t("Skip code blocks")} note={window.VellumI18n.t("Read the prose and inline identifiers without narrating fenced code blocks.")}
          control={<Toggle label={window.VellumI18n.t("Skip code blocks when reading")} on={settings.read_aloud_skip_code} disabled={disabled} onToggle={read_aloud_skip_code=>void change({read_aloud_skip_code})}/>}/>
        <Row title={window.VellumI18n.t("Preview")} note={window.VellumI18n.t("Play a short sample using the selected speech provider.")}
          control={<Button disabled={!previewing && (disabled || !ready)} onPointerEnter={()=>void api.warm()}
            onClick={()=>previewing?api.stop():void api.start(PREVIEW,'This is Vellum. Your reply is ready to read aloud.',settings)}>{previewing?'Stop preview':'Play preview'}</Button>}>
          {now.id===PREVIEW && now.error && <p className="speech-error" role="alert">{now.error}</p>}
        </Row>
      </>}
    </Group>;
  }
  const adoptPrefs=next=>{if(next)window.dispatchEvent(new CustomEvent(PREFS_EVENT,{detail:{settings:next}}));};

  // The earlier page keeps recordings and history; its other controls now live above.
  function History(props) {
    const Legacy=window.VellumUI?.Dictation?.Settings,ref=useRef(null);
    useEffect(()=>{const inner=ref.current?.querySelector('.dictation-advanced');if(inner)inner.open=true;},[]);
    if(!Legacy)return null;
    return <details className="speech-disclosure" ref={ref}><summary><T>Recordings and history</T></summary><div className="speech-history"><Legacy {...props}/></div></details>;
  }

  function Page({onAction,onConfirm,onCancel,onTest}) {
    const api=speech();
    const [view,setView]=useState({settings:{}}),[ready,setReady]=useState(false);
    const [status,setStatus]=useState(null),[catalog,setCatalog]=useState({models:[],recommendation_policy:{}});
    const [loadError,setLoadError]=useState(''),[error,setError]=useState(null),[busy,setBusy]=useState(false),[pending,setPending]=useState(null);
    const [advanced,setAdvanced]=useState(false),[awaiting,setAwaiting]=useState(0),[canRead,setCanRead]=useState(false);
    useEffect(()=>{let live=true;reader()?.supported().then(ok=>{if(live)setCanRead(ok);});return ()=>{live=false;};},[]);
    const alive=useRef(true),lock=useRef(false),statusRev=useRef(0),modelRev=useRef(0),last=useRef(null);
    const settings={...DEFAULTS,...(status?{provider:status.provider || 'local',cleanup_enabled:!!status.cleanup_enabled}:{}),...view.settings};
    const provider=settings.provider,cloud=(api.PROVIDERS || []).find(item=>item.id===provider),local=provider==='local';
    const cloudCatalog=useCatalog(provider==='openrouter',()=>api.cloudModels());

    const fail=(where,text)=>{if(alive.current)setError(text?{where,text}:null);};
    const adopt=next=>{if(next)window.dispatchEvent(new CustomEvent(PREFS_EVENT,{detail:{settings:next}}));};
    const loadPrefs=async()=>{
      try{const value=await voice().dictationPreferences();reader()?.adopt(value?.settings);if(alive.current){setView(value);setReady(true);}return value?.settings;}
      catch(err){if(alive.current)setLoadError(message(err,'Voice settings could not be loaded.'));}
    };
    const loadModels=async()=>{
      const rev=++modelRev.current;
      const value=await api.models(true);
      if(alive.current && rev===modelRev.current)setCatalog({models:(value?.models || []).map(model=>({...model,languages:model.languages || []})),recommendation_policy:value?.recommendation_policy || {}});
    };
    const loadStatus=async()=>{
      const rev=++statusRev.current,next=await api.status();
      if(alive.current && rev===statusRev.current){last.current=next;setStatus(next);}
      return next;
    };
    const refresh=async()=>{
      try{await Promise.all([loadStatus(),loadModels()]);if(alive.current)setLoadError('');}
      catch(err){if(alive.current)setLoadError(message(err,'Voice settings could not be loaded.'));}
    };
    useEffect(()=>{
      alive.current=true;
      const changed=event=>{if(event.detail?.settings){setView(value=>({...value,settings:event.detail.settings}));setReady(true);}};
      window.addEventListener(PREFS_EVENT,changed);
      void Promise.all([refresh(),loadPrefs()]);
      return ()=>{alive.current=false;window.removeEventListener(PREFS_EVENT,changed);};
    },[]);

    const download=status?.download;
    const models=useMemo(()=>catalog.models.map(model=>{
      return download && download.model_id===model.id?{...model,state:download.state,downloaded:download.downloaded,size:download.size || model.size}:model;
    }),[catalog,download]);
    const downloading=!!download || models.some(model=>busyState(model.state));
    const stale=useRef(false);stale.current=downloading;
    const polling=downloading || advanced || awaiting>0;
    useEffect(()=>{
      if(!polling)return;
      let live=true,timer;
      const tick=async()=>{
        const before=last.current;
        try{
          const next=await loadStatus();
          if(live && before && (before.download?.model_id!==next.download?.model_id || before.model_id!==next.model_id || (before.state==='missing-model')!==(next.state==='missing-model'))){
            await Promise.all([loadModels(),loadPrefs()]);
          }else if(live && !next.download && stale.current)await loadModels();
        }catch(_){/* the next poll tries again */}
        if(live){setAwaiting(n=>Math.max(0,n-1));timer=setTimeout(tick,1000);}
      };
      timer=setTimeout(tick,1000);
      return ()=>{live=false;clearTimeout(timer);};
    },[polling]);

    const modelTest=useModelTest();
    const tryModel=onTest || (voice()?.createDictation?modelTest.start:null);
    const hold=async work=>{
      if(lock.current)return false;
      lock.current=true;setBusy(true);setError(null);
      try{return await work();}finally{lock.current=false;if(alive.current)setBusy(false);}
    };
    const commit=async(patch,where)=>{
      try{
        const receipt=await onAction?.('dictation.settings.update',{patch});
        if(receipt?.status!=='applied' || !receipt.result?.dictation_settings)throw new Error(receipt?.message || 'Voice settings could not be saved.');
        adopt(receipt.result.dictation_settings);
        await loadStatus().catch(()=>{});
        return true;
      }catch(err){fail(where,message(err,'Voice settings could not be saved.'));return false;}
    };
    const save=(patch,where='top')=>pending?Promise.resolve(false):hold(()=>commit(patch,where));

    const finish=async(receipt,options)=>{
      if(receipt?.status!=='applied')throw new Error(receipt?.message || options.failure);
      if(receipt.result?.dictation_settings)adopt(receipt.result.dictation_settings);
      api.changed?.();
      await options.then?.(receipt);
      await Promise.all([refresh(),options.reloadPrefs?loadPrefs():null]);
      return true;
    };
    // Credential failures can echo input, so those use fixed wording.
    const report=(err,options)=>fail(options.where || 'top',options.secret?options.failure:message(err,options.failure));
    const run=(id,args,options)=>pending?Promise.resolve(false):hold(async()=>{
      try{
        const receipt=await (args===undefined?api.dispatch(id):api.dispatch(id,args));
        if(receipt?.status==='confirmation_required'){
          requests.set(receipt,{request_id:receipt.request_id,action_id:id,action_version:receipt.action_version || '1',arguments:args || {}});
          // The person already answered this exact question in the page.
          if(options.answered){
            try{return await finish(await onConfirm(receipt),options);}finally{requests.delete(receipt);}
          }
          if(alive.current)setPending({receipt,options});
          return false;
        }
        return await finish(receipt,options);
      }catch(err){report(err,options);return false;}
    });
    const decide=confirmed=>hold(async()=>{
      const {receipt,options}=pending;
      try{
        const result=await (confirmed?onConfirm(receipt):onCancel(receipt));
        if(confirmed && !result)throw new Error(options.failure);
        requests.delete(receipt);
        if(alive.current)setPending(null);
        return confirmed?await finish(result,options):false;
      }catch(err){report(err,options);return false;}
    });

    const actions={
      download:(model_id,select,where)=>run('speech.model.download',{model_id,select},{where,title:'Download this model?',failure:'The model could not be downloaded.',then:()=>setAwaiting(3)}),
      select:(model_id,where)=>run('speech.model.select',{model_id},{where,title:'Use this model?',failure:'The model could not be selected.',reloadPrefs:true}),
      cancel:(model_id,where)=>run('speech.model.cancel',{model_id},{where,title:'Cancel this download?',failure:'The download could not be cancelled.',then:()=>setAwaiting(0)}),
      remove:model_id=>run('speech.model.remove',{model_id},{where:'models',answered:true,failure:'The model could not be removed.',reloadPrefs:true}),
      link:path=>run('speech.model.link',{path},{where:'models',title:'Use the model at this path?',failure:'No usable model was found at that path.',reloadPrefs:true}),
    };
    const choose=next=>{
      const target=(api.PROVIDERS || []).find(item=>item.id===next);
      if(!target)return void save({provider:next});
      const name=target.name || target.label;
      void run('speech.consent',{provider:next},{where:'top',title:'Send your recordings to '+name+'?',confirm:'Allow '+name,
        note:'When you dictate, Vellum sends the audio'+(next==='openrouter'?'':' and your dictionary terms')+' to '+name+' to turn it into text. You can switch back at any time.',
        failure:name+' could not be turned on.',then:receipt=>receipt.result?.dictation_settings?null:commit({provider:next},'top')});
    };
    const setCleanup=cleanup=>run('speech.consent',{cleanup},{where:'top',title:cleanup?'Turn on transcript cleanup?':'Turn off transcript cleanup?',confirm:cleanup?'Turn on':'Turn off',
      note:cleanup?'Each finished transcript and the draft text around it go to your cleanup model. Audio is never sent. If that model runs in the cloud, the text leaves this computer.':'',
      failure:'Transcript cleanup could not be changed.',
      then:async receipt=>{
        if(!receipt.result?.dictation_settings)await loadPrefs();
      }});

    const disabled=!ready || busy || !!pending;
    const notice=where=>(error?.where===where || pending?.options.where===where)?<>
      {error?.where===where && <p className="speech-error speech-notice" role="alert">{error.text}</p>}
      {pending?.options.where===where && <div className="speech-confirm speech-notice" role="alertdialog" aria-label={pending.options.title}>
        <strong>{pending.options.title}</strong>
        {pending.options.note && <p className="speech-note">{pending.options.note}</p>}
        <div className="speech-actions"><Button disabled={busy} onClick={()=>void decide(false)}><T>Cancel</T></Button><Button kind="primary" disabled={busy} onClick={()=>void decide(true)}>{pending.options.confirm || 'Confirm'}</Button></div>
      </div>}
    </>:null;

    // Summary: the active model, or the one first-time setup would pick.
    const intent=settings.language || 'auto';
    const current=status && status.provider===provider?status:null;
    const missing=current?.state==='missing-model';
    const active=models.find(model=>model.active);
    const setup=missing && !active?api.chooseSetupModel(models,{selectedModelId:current.model_id,intent,preferred:api.preferredLanguages(),tier:current.benchmark_tier,policy:catalog.recommendation_policy})?.model:null;
    const listed=active || (download && missing?models.find(model=>model.id===download.model_id):null) || setup || models.find(model=>model.id===(current?.model_id || settings.model_id));
    const summary=listed || (current?.model?{id:current.model_id,name:current.model,size:current.size,active:true,state:missing?'downloadable':'installed'}:null);
    const summaryState=!summary?'':busyState(summary.state)?progressLabel(summary):summary.state==='downloadable'?'Not downloaded':summary.active?'Ready':'';
    const downloadError=status?.download_error;

    // Before the first download, any language can steer which model is suggested.
    const choosing=missing && local && !current.chosen && !download && models.length>0;
    const source=cloud?{languages:status?.cloud_languages || [],supports_language_detection:true}
      :choosing?{languages:[...new Set(models.filter(model=>!model.legacy).flatMap(model=>model.languages))],supports_language_detection:true}
      :current?.languages?.length && (!listed || listed.id===current.model_id)?current:listed || {languages:view.available_languages || [],supports_language_detection:true};
    const languages=source.languages || [];
    const effective=api.effectiveLanguage(source,intent);
    const fixed=languages.length===1;
    const languageNote=choosing?'The suggested model follows this language.':cloud?'The provider detects your language automatically.'
      :fixed?'This model supports only one language.'
      :source.supports_language_detection?'The model detects the language automatically.':'This model cannot detect languages, so choose the one you speak.';
    const unavailable=intent!=='auto' && intent!==effective;
    const heard=effective==='auto'?'Auto-detect':languageName(effective);
    const languageShown=unavailable?heard+' ('+languageName(intent)+' unavailable)':intent==='auto' && effective!=='auto'?'Auto ('+heard+')':heard;
    const languageOptions=[{value:'auto',label:'Auto'},...(unavailable?[{value:intent,label:languageName(intent)+' unavailable',disabled:true}]:[]),
      ...[...new Set(languages)].sort(byName).map(code=>({value:code,label:languageName(code)}))];
    const device={value:'local',label:status?.device_name || 'On this computer',icon:<Icon name={status?.device_kind==='laptop'?'laptop':'monitor'} size={16}/>};

    const personal=(settings.dictionary || []).map(term=>({term,aliases:settings.dictionary_aliases?.[term] || []}));
    const shared=(settings.shared_dictionary || []).map(entry=>({term:entry.term,aliases:entry.aliases || []}));
    const cloudValue=settings.cloud_model || cloudCatalog.data?.default || '';
    const cloudOptions=withCurrent((cloudCatalog.data?.models || []).map(model=>({value:model.id,label:model.name || model.id,sub:model.id})),cloudValue);
    const blocked=typeof status?.cloud_blocked==='string'?status.cloud_blocked:status?.cloud_blocked?'Cloud transcription is blocked by your privacy settings.':'';
    const problem=(cloud && blocked) || (['blocked','off'].includes(current?.state) && provider!=='off' && (current.detail || 'Transcription is unavailable.')) || '';
    const canStream=!!current?.supports_streaming,canPreview=canStream || (!!current && !missing);
    const hardware=withCurrent([{value:'auto',label:'Auto'},{value:'cpu',label:'CPU'},...(status?.gpu_devices || []).map(gpu=>({value:'gpu:'+gpu.id,label:gpu.name || gpu.id}))],settings.acceleration,'Selected GPU (unavailable)');
    const memory={loaded:'A model is in memory. Unloading frees that memory and keeps the download.',busy:'The model is in use right now.',unloaded:'No model is in memory.'}[status?.load_state] || 'Model memory status is unavailable.';

    return <section className="speech-settings" aria-label={window.VellumI18n.t("Voice settings")}>
      <h2 className="set-title"><T>Voice</T></h2>
      {loadError && <div className="speech-inline speech-notice"><p className="speech-error" role="alert">{loadError}</p><Button onClick={()=>{setLoadError('');void refresh().then(loadPrefs);}}><T>Retry</T></Button></div>}
      <Group title={window.VellumI18n.t("Transcription")}>
        <Row title={window.VellumI18n.t("Transcribe with")} note={provider==='off'?'Dictation is turned off.':cloud?'Your recordings are sent to '+(cloud.name || cloud.label)+'.':'Your audio stays on this computer.'}
          control={<Pick label={window.VellumI18n.t("Transcribe with")} value={provider} disabled={disabled || !status} onPick={choose} width={240}
            options={[{value:'off',label:'Off',icon:<Icon name="micOff" size={16}/>},device,...(api.PROVIDERS || []).map(item=>({value:item.id,label:item.label,icon:<Logo id={item.id}/>}))]}/>}>
          {problem && <p className="speech-error" role="alert">{problem}</p>}
          {notice('top')}
        </Row>
        {cloud && status && <CloudKey key={cloud.id} provider={cloud} saved={!!status.cloud_keys?.[cloud.id]} disabled={disabled} run={run} refresh={()=>{api.changed?.();return refresh();}}/>}
        {provider==='openrouter' && <Row title={window.VellumI18n.t("Model")} note={cloudCatalog.failed?'OpenRouter models could not be loaded.':'The OpenRouter model that transcribes your speech.'}
          control={<>{cloudCatalog.failed && <Button onClick={cloudCatalog.retry}><T>Retry</T></Button>}<Pick label={window.VellumI18n.t("OpenRouter model")} value={cloudValue} options={cloudOptions} disabled={disabled || !cloudOptions.length} width={300} onPick={cloud_model=>void save({cloud_model})}/></>}/>}
        {local && status && (status.supported===false && !status.legacy?<Row title={window.VellumI18n.t("Model")} note={status.reason || 'This computer cannot run local transcription.'}/>
          :<Row className="speech-summary" title={window.VellumI18n.t("Model")} note={<span aria-live="polite">{summary?[summary.name,size(summary.size),summaryState].filter(Boolean).join(' · '):'Choose a model under Advanced.'}</span>}
            control={summary?.id && (summary.state==='downloadable'?<Button disabled={disabled || downloading} onClick={()=>void actions.download(summary.id,true,'top')}><T>Download</T></Button>
              :busyState(summary.state)?<Button disabled={disabled} onClick={()=>void actions.cancel(summary.id,'top')}><T>Cancel</T></Button>
              :!summary.active && <Button disabled={disabled || downloading} onClick={()=>void actions.select(summary.id,'top')}><T>Use model</T></Button>)}>
            {summary && busyState(summary.state) && <Progress model={summary}/>}
            {downloadError?.message && <p className="speech-error" role="alert">{downloadError.message}</p>}
          </Row>)}
        {provider!=='off' && <Row title={window.VellumI18n.t("Language")} note={status?languageNote:'Checking available languages…'}
          control={status && <Pick label={window.VellumI18n.t("Transcription language")} value={intent} shown={languageShown} disabled={disabled || !languages.length} onPick={language=>void save({language})} options={languageOptions}/>}/>}
        <Row title={window.VellumI18n.t("Your dictionary")} note={window.VellumI18n.t("Names and terms to spell your way. Add common misspellings as aliases.")}>
          <Dictionary label={window.VellumI18n.t("your dictionary")} entries={personal} disabled={disabled} onCommit={next=>save({dictionary:next.map(entry=>entry.term),
            dictionary_aliases:Object.fromEntries(next.filter(entry=>entry.aliases.length).map(entry=>[entry.term,entry.aliases]))})}/>
        </Row>
        <Row title={window.VellumI18n.t("Clean up transcripts")} note={window.VellumI18n.t("Off by default. Sends each transcript and nearby draft text, never audio, to a cleanup model.")}
          control={<Toggle label={window.VellumI18n.t("Clean up transcripts")} on={settings.cleanup_enabled} disabled={disabled} onToggle={next=>void setCleanup(next)}/>}/>
        <Row title={window.VellumI18n.t("Raw audio")} note={window.VellumI18n.t("Vellum's chat models do not accept audio attachments yet.")} control={<Toggle label={window.VellumI18n.t("Raw audio")} on={false} disabled onToggle={()=>{}}/>}/>
      </Group>

      <details className="speech-disclosure" onToggle={event=>{if(event.target===event.currentTarget)setAdvanced(event.currentTarget.open);}}>
        <summary><T>Advanced</T></summary>
        {advanced && <div className="speech-advanced">
          <Group title={window.VellumI18n.t("Microphone")}>
            {notice('mic')}
            <Microphones saved={settings.microphones?.length?settings.microphones:status?.microphones} disabled={disabled} onCommit={microphones=>save({microphones},'mic')}>
              <Row title={window.VellumI18n.t("Dictation shortcut")} note={(MODES[settings.shortcut_mode] || MODES.auto)[1]+' Shortcuts work while Vellum is focused.'}
                control={<Pick label={window.VellumI18n.t("Dictation shortcut mode")} value={settings.shortcut_mode} disabled={disabled} width={260} options={Object.entries(MODES).map(([id,[label,hint]])=>[id,label,hint])} onPick={shortcut_mode=>void save({shortcut_mode},'mic')}/>}/>
              <ShortcutRow title={window.VellumI18n.t("Shortcut keys")} note={window.VellumI18n.t("Press Backspace while editing to clear a shortcut.")} value={settings.toggle_shortcut} disabled={disabled} onCommit={toggle_shortcut=>save({toggle_shortcut},'mic')}/>
              <ShortcutRow title={window.VellumI18n.t("Second shortcut")} note={window.VellumI18n.t("Optional extra keys that work the same way.")} value={settings.hold_shortcut} disabled={disabled} onCommit={hold_shortcut=>save({hold_shortcut},'mic')}/>
            </Microphones>
          </Group>
          <Group title={window.VellumI18n.t("Recognition")}>
            {notice('recognition')}
            {current?.supports_translation && <Row title={window.VellumI18n.t("Translate to English")} note={window.VellumI18n.t("Speak in another language and get English text.")}
              control={<Toggle label={window.VellumI18n.t("Translate to English")} on={settings.translate_to_english} disabled={disabled} onToggle={translate_to_english=>void save({translate_to_english},'recognition')}/>}/>}
            <Row title={window.VellumI18n.t("Silence filtering")} note={window.VellumI18n.t("Skip silence and background noise before transcribing.")}
              control={<Toggle label={window.VellumI18n.t("Silence filtering")} on={settings.silence_filtering} disabled={disabled} onToggle={silence_filtering=>void save({silence_filtering},'recognition')}/>}/>
            <Row title={window.VellumI18n.t("Remove filler words")} note={window.VellumI18n.t("Leave out sounds like “um” and “uh”.")}
              control={<Toggle label={window.VellumI18n.t("Remove filler words")} on={settings.remove_filler_words} disabled={disabled} onToggle={remove_filler_words=>void save({remove_filler_words},'recognition')}/>}/>
            {local && <>
              <Row title={window.VellumI18n.t("Streaming transcription")} note={canStream?'Transcribe while you record so text is ready sooner. Turn this off if your computer falls behind.':canPreview?'This model cannot stream, so it shows a slower preview while you record. Turn this off if your computer falls behind.':'Download a model to change this.'}
                control={<Toggle label={window.VellumI18n.t("Streaming transcription")} on={canPreview && settings.streaming} disabled={disabled || !canPreview} onToggle={streaming=>void save({streaming},'recognition')}/>}/>
              <Row title={window.VellumI18n.t("Hardware")} note={window.VellumI18n.t("Auto uses a GPU when one is available.")}
                control={<Pick label={window.VellumI18n.t("Hardware")} value={settings.acceleration} options={hardware} disabled={disabled} width={260} onPick={acceleration=>void save({acceleration},'recognition')}/>}/>
              <Row title={window.VellumI18n.t("Unload model")} note={window.VellumI18n.t("Free the model’s memory after it has been idle.")}
                control={<Pick label={window.VellumI18n.t("Unload model")} value={settings.unload_timeout} options={UNLOAD} disabled={disabled} width={190} onPick={unload_timeout=>void save({unload_timeout},'recognition')}/>}/>
              <Row title={window.VellumI18n.t("Model memory")} note={memory}
                control={<Button disabled={disabled || status?.load_state!=='loaded'} onClick={()=>void run('speech.model.unload',undefined,{where:'recognition',title:'Unload the model?',failure:'The model could not be unloaded.'})}><T>Unload now</T></Button>}/>
            </>}
            {cloud && tryModel && <Row title={window.VellumI18n.t("Try transcription")} note={window.VellumI18n.t("Record a short sample and see the result here.")} control={<Button disabled={disabled || current?.state!=='ready'} onClick={()=>tryModel()}><T>Test model</T></Button>}>{modelTest.take && <ModelTest test={modelTest}/>}</Row>}
          </Group>
          {local && status && (status.supported!==false || status.legacy) && <Group title={window.VellumI18n.t("Models")}>
            {notice('models')}
            <ModelBrowser models={models} policy={catalog.recommendation_policy} status={status} intent={intent} disabled={disabled} downloading={downloading} actions={actions} onTest={tryModel} testView={<ModelTest test={modelTest}/>}/>
          </Group>}
          <Group title={window.VellumI18n.t("Dictionary")}>
            {notice('shared')}
            <Row title={window.VellumI18n.t("Shared dictionary")} note={window.VellumI18n.t("Terms that apply across Vellum. These take priority over your dictionary.")}>
              <Dictionary label={window.VellumI18n.t("shared dictionary")} entries={shared} disabled={disabled} onCommit={shared_dictionary=>save({shared_dictionary},'shared')}/>
            </Row>
          </Group>
          {settings.cleanup_enabled && <Group title={window.VellumI18n.t("Cleanup")}>
            {notice('cleanup')}
            <Cleanup settings={settings} fallback={view.default_cleanup_instructions} disabled={disabled} save={save}/>
          </Group>}
        </div>}
      </details>
      {canRead && <ReadAloud settings={settings} status={status} device={device} disabled={disabled} save={save} run={run} refresh={refresh} loadPrefs={loadPrefs} notice={notice}/>}
      <History onAction={onAction} onConfirm={onConfirm} onCancel={onCancel}/>
    </section>;
  }

  // An older backend without speech settings keeps the earlier page.
  function Settings(props) {
    const [supported,setSupported]=useState(speech()?null:false);
    useEffect(()=>{
      if(!speech())return;
      let live=true;
      Promise.resolve().then(()=>speech().supported()).then(value=>{if(live)setSupported(!!value);},()=>{if(live)setSupported(false);});
      return ()=>{live=false;};
    },[]);
    if(supported===null)return <section className="speech-settings" aria-label={window.VellumI18n.t("Voice settings")}><h2 className="set-title"><T>Voice</T></h2><p className="speech-note" role="status"><T>Loading voice settings…</T></p></section>;
    if(supported)return <Page {...props}/>;
    const Legacy=window.VellumUI?.Dictation?.Settings;
    return Legacy?<Legacy onAction={props.onAction} onConfirm={props.onConfirm} onCancel={props.onCancel}/>:null;
  }

  window.VellumUI=window.VellumUI || {};
  window.VellumUI.SpeechSettings={Settings,ReadAloudButton,pendingRequest:receipt=>requests.get(receipt)};
})();
