import {expect,it} from 'vitest';

it('gives the page the reference builder that Create plugin and Try plugin call',async()=>{
  await import('../../design/Velllum/uploads/composer-entry.js');
  expect(window.VellumComposer.commandReference({kind:'skill',raw:{id:'plugin-creator'},plugin:{id:'openai-system-skills'},label:'Plugin Creator'}))
    .toMatchObject({kind:'skill',id:'plugin-creator',owner_plugin_id:'openai-system-skills'});
});
