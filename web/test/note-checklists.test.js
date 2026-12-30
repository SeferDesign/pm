import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxIn, checkCounts, checkLabel, taskItems, withTaskLinks } from '../lib/checklist.js';
import { changedLines, lineDiff } from '../lib/line-diff.js';
import { blockText, blocks, matchBlocks, mentionAt, mentionLink } from '../lib/editor-blocks.js';

test('a text says how many of its boxes are ticked', () => {
  assert.equal(checkCounts('# Plain'), null);
  assert.deepEqual(checkCounts('- [x] a\n- [ ] b\n  * [X] c\n+ [ ] d\n- [ ] e'), { done: 2, total: 5 });
  assert.equal(checkLabel({ done: 3, total: 5 }), '3 of 5 done');
  assert.equal(checkLabel(null), null);
});

test('the unticked boxes under the caret or selection can become tasks, once', () => {
  const text = '# Plan\n- [ ] Send Dana the quote\n- [x] Book the room\n- [ ] Call Jo → [Task 4](https://pm.example.com/tasks/4)\n- [ ] \n1. [ ] Ship it';
  const from = (line) => text.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
  assert.deepEqual(taskItems(text, from(2)), [{ line: 2, title: 'Send Dana the quote' }]);
  assert.deepEqual(taskItems(text, from(3)), []);
  assert.deepEqual(taskItems(text, from(4)), []);
  assert.deepEqual(taskItems(text, from(5)), []);
  assert.deepEqual(taskItems(text, from(2), text.length).map((item) => item.line), [2, 6]);
  assert.equal(taskItems('', 0).length, 0);
});

test('a line made a task links to it', () => {
  assert.equal(withTaskLinks('- [ ] a  \n- [ ] b', [{ line: 1, id: 7 }], 'https://pm.example.com'), '- [ ] a → [Task 7](https://pm.example.com/tasks/7)\n- [ ] b');
  assert.equal(withTaskLinks('x', [{ line: 9, id: 1 }], 'https://pm.example.com'), 'x');
});

test('a line says where its box is', () => {
  assert.deepEqual(boxIn('  - [x] done'), { from: 4, to: 7, done: true });
  assert.deepEqual(boxIn('1. [ ] first'), { from: 3, to: 6, done: false });
  assert.equal(boxIn('- plain'), null);
});

test('two texts are compared line by line, and only what changed is shown with a little around it', () => {
  assert.deepEqual(lineDiff('a\nb\nc', 'a\nB\nc').map((line) => line.type), ['same', 'del', 'add', 'same']);
  assert.deepEqual(lineDiff('a', 'a'), [{ type: 'same', text: 'a' }]);
  const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n');
  const after = before.replace('line 10', 'line ten');
  assert.deepEqual(changedLines(before, after).map((line) => line.type), ['skip', 'same', 'del', 'add', 'same', 'skip']);
  assert.deepEqual(changedLines(before, before), []);
  assert.equal(changedLines('a\n'.repeat(2000), 'b', { limit: 100 }), null);
});

test('the slash menu finds blocks by name or by what they are also called', () => {
  assert.equal(matchBlocks('').length, blocks.length);
  assert.deepEqual(matchBlocks('he').map((block) => block.id), ['h1', 'h2', 'h3']);
  assert.deepEqual(matchBlocks('todo').map((block) => block.id), ['check']);
  assert.deepEqual(matchBlocks('zzz'), []);
  assert.deepEqual(blockText(blocks.find((block) => block.id === 'code')), { text: '```\n\n```', cursor: 4 });
  assert.deepEqual(blockText(blocks.find((block) => block.id === 'date'), '2026-12-20'), { text: '2026-12-20', cursor: 10 });
});

test('the @ menu writes a link in the page\'s own address', () => {
  assert.equal(mentionLink('task', { id: 51 }, 'Fix [the] login', 'https://pm.example.com'), '[Fix \\[the\\] login](https://pm.example.com/tasks/51)');
  assert.equal(mentionLink('client', { slug: 'acme-co' }, 'Acme Co', 'https://pm.example.com'), '[Acme Co](https://pm.example.com/clients/acme-co)');
  assert.equal(mentionLink('note', { id: 4 }, '', 'https://pm.example.com'), '[Link](https://pm.example.com/notes/4)');
});

test('"@" and "[[" ask for a link; "#" is left to headings', () => {
  assert.deepEqual(mentionAt('(@acme co'), { from: 1, trigger: '@', query: 'acme co' });
  assert.deepEqual(mentionAt('see [[web'), { from: 4, trigger: '[[', query: 'web' });
  for (const other of ['# Plan', '#web', 'see #web', 'a@b']) assert.equal(mentionAt(other), null, other);
});
