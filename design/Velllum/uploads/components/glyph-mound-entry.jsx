import React from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import GlyphMoundVoiceInput from './glyph-mound-voice-input';
import './glyph-mound-voice-input.css';

// The dev shell runs its own React, so the supplied module gets a separate root.
export const voiceInput={
  mount(host,props){
    const root=createRoot(host);
    const render=next=>root.render(<GlyphMoundVoiceInput autoPlay={false} className="gmv-embedded" {...next}/>);
    render(props);
    // Words must be hidden before the frame that first paints them in the editor.
    return {update:next=>queueMicrotask(()=>flushSync(()=>render(next))),unmount:()=>queueMicrotask(()=>root.unmount())};
  },
};
