import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checklistEnter } from '../lib/checklist-enter.js';

test('Enter at the end of a checklist item starts the next one, with an empty box', () => {
  assert.deepEqual(checklistEnter('- [ ] one', 9), { kind: 'continue', insert: '\n- [ ] ' });
  assert.deepEqual(checklistEnter('- [x] done', 10), { kind: 'continue', insert: '\n- [ ] ' });
  assert.deepEqual(checklistEnter('* [X] done', 10), { kind: 'continue', insert: '\n* [ ] ' });
});

test('the next item keeps the indent, and a numbered one counts on', () => {
  assert.deepEqual(checklistEnter('    - [ ] nested', 16), { kind: 'continue', insert: '\n    - [ ] ' });
  assert.deepEqual(checklistEnter('\t- [ ] tabbed', 13), { kind: 'continue', insert: '\n\t- [ ] ' });
  assert.deepEqual(checklistEnter('2. [ ] second', 13), { kind: 'continue', insert: '\n3. [ ] ' });
  assert.deepEqual(checklistEnter('9) [x] ninth', 12), { kind: 'continue', insert: '\n10) [ ] ' });
});

test('Enter in the middle of an item carries the rest of the line to the new one', () => {
  assert.deepEqual(checklistEnter('- [ ] one two', 9), { kind: 'continue', insert: '\n- [ ] ' });
});

test('Enter on an empty item ends the list', () => {
  assert.deepEqual(checklistEnter('- [ ] ', 6), { kind: 'end' });
  assert.deepEqual(checklistEnter('  - [x]', 7), { kind: 'end' });
  assert.deepEqual(checklistEnter('- [ ]   ', 8), { kind: 'end' });
});

test('anything else is left to the editor', () => {
  assert.equal(checklistEnter('- plain bullet', 14), null);
  assert.equal(checklistEnter('1. numbered', 11), null);
  assert.equal(checklistEnter('[ ] not a list', 14), null);
  assert.equal(checklistEnter('- [ ]text', 9), null);
  assert.equal(checklistEnter('- [ ] one', 3), null);
  assert.equal(checklistEnter('', 0), null);
  assert.equal(checklistEnter(null, 0), null);
});
