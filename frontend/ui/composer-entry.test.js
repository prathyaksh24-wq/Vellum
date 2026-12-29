import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect,it} from 'vitest';

it('keeps the OpenAI API key provider out of the model picker',()=>{
  const source=readFileSync(resolve(process.cwd(),'..','design','Velllum','uploads','Vellum Default Re-designed.html'),'utf8');
  expect(source).toContain(".filter(source=>source.value!=='openai')");
  expect(source).not.toContain("composerProvider==='openai'");
});

it('gives the page the reference builder that Create plugin and Try plugin call',async()=>{
  await import('../../design/Velllum/uploads/composer-entry.js');
  expect(window.VellumComposer.commandReference({kind:'skill',raw:{id:'plugin-creator'},plugin:{id:'openai-system-skills'},label:'Plugin Creator'}))
    .toMatchObject({kind:'skill',id:'plugin-creator',owner_plugin_id:'openai-system-skills'});
});
