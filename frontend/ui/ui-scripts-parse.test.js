import {readFileSync, readdirSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Script} from 'node:vm';
import {expect, test} from 'vitest';

// A syntax error in one plain script (an unescaped apostrophe in api/chat.js)
// left window.VellumApi.chat undefined: Enter reloaded the page and the music
// Play button stopped working. Every plain script the app loads must parse.
const uploads = resolve(dirname(fileURLToPath(import.meta.url)), '../../design/Velllum/uploads');

test.each(['api', 'components'])('every plain script in %s parses', folder => {
  const broken = readdirSync(resolve(uploads, folder))
    .filter(name => name.endsWith('.js'))
    .filter(name => {
      try { new Script(readFileSync(resolve(uploads, folder, name), 'utf8'), {filename: name}); return false; }
      catch (error) { return error instanceof SyntaxError && !/import|export/.test(error.message); }
    });
  expect(broken).toEqual([]);
});
