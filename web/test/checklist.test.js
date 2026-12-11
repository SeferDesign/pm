import { test } from 'node:test';
import assert from 'node:assert/strict';
import { descriptionSaved, toggleCheckbox } from '../lib/checklist.js';

const text = '# Plan\n\n- [ ] one\n  - [x] nested\n1. [ ] numbered\n* plain item\n\n```\n- [ ] in code\n```\n';

test('a checkbox is ticked and unticked on its own line, and nothing else changes', () => {
  assert.equal(toggleCheckbox(text, 3), text.replace('- [ ] one', '- [x] one'));
  assert.equal(toggleCheckbox(text, 4), text.replace('- [x] nested', '- [ ] nested'));
  assert.equal(toggleCheckbox(text, 5), text.replace('1. [ ] numbered', '1. [x] numbered'));
  assert.equal(toggleCheckbox(toggleCheckbox(text, 3), 3), text);
});

test('a line without a checkbox, or a line that is not there, leaves the text as it was', () => {
  for (const line of [1, 6, 0, 99]) assert.equal(toggleCheckbox(text, line), text);
  assert.equal(toggleCheckbox(null, 1), null);
});

test('Windows line endings and capital X are kept', () => {
  assert.equal(toggleCheckbox('- [X] a\r\n- [ ] b\r\n', 1), '- [ ] a\r\n- [ ] b\r\n');
  assert.equal(toggleCheckbox('- [X] a\r\n- [ ] b\r\n', 2), '- [X] a\r\n- [x] b\r\n');
});

test('a description is saved when the server answers with what was sent; an old server that ignores it is noticed', () => {
  assert.ok(descriptionSaved('- [x] a\r\n- [ ] b', '- [x] a\n- [ ] b'));
  assert.ok(descriptionSaved('   ', null));
  assert.ok(descriptionSaved(null, null));
  assert.ok(!descriptionSaved('- [x] a', '- [ ] a'));
  assert.ok(!descriptionSaved('', 'old text'));
});
