import {expect, test} from 'vitest';
import {numberedListBreak} from '../../design/Velllum/uploads/components/composer-editor.js';

test('Shift+Enter continues a numbered point and leaves an empty marker', () => {
  expect(numberedListBreak('1. first')).toEqual({marker: '2. '});
  expect(numberedListBreak('notes\n2) second')).toEqual({marker: '3) '});
  expect(numberedListBreak('  9. nested')).toEqual({marker: '  10. '});
  expect(numberedListBreak('3. ')).toEqual({exit: true, clear: 3});
  expect(numberedListBreak('plain line')).toBe(null);
});
