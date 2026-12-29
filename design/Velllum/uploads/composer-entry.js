import {composerComponent} from './components/composer-editor.js';
import {referenceProviders,referenceAttachments,componentsForPlugin,commandReference} from './components/composer-providers.js';
import {finishedTurn,createNextPromptStore,touchFirst} from './components/next-prompt.js';
import {voiceInput} from './components/glyph-mound-entry.jsx';
import './components/composer-editor.css';

const nextPrompt={...createNextPromptStore(turn=>window.VellumApi.conversations.suggestNextPrompt(turn)),finishedTurn,touchFirst};
window.VellumComposer={component:composerComponent,referenceProviders,referenceAttachments,componentsForPlugin,commandReference,nextPrompt,voiceInput};
window.dispatchEvent(new Event('vellum:composer-ready'));
