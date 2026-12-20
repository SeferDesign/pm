import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSelection, pasteLink, shiftList, toggleMark, wordCount } from '../lib/markdown-format.js';
import { clearDraft, loadDraft, retryDelay, storeDraft } from '../lib/note-drafts.js';

const apply = (doc, change) => doc.slice(0, change.from) + change.insert + doc.slice(change.to);
const applyAll = (doc, changes) => [...changes].reverse().reduce((text, change) => apply(text, change), doc);

test('bold and italic wrap the selection, take the mark off again, and leave a cursor between an empty pair', () => {
  const wrapped = toggleMark('say hello now', 4, 9, '**');
  assert.equal(apply('say hello now', wrapped), 'say **hello** now');
  assert.deepEqual([wrapped.anchor, wrapped.head], [6, 11]);
  // Selecting the word inside its marks, or with them, takes them off.
  assert.equal(apply('say **hello** now', toggleMark('say **hello** now', 6, 11, '**')), 'say hello now');
  assert.equal(apply('say **hello** now', toggleMark('say **hello** now', 4, 13, '**')), 'say hello now');
  const empty = toggleMark('ab', 1, 1, '_');
  assert.deepEqual([apply('ab', empty), empty.anchor, empty.head], ['a__b', 2, 2]);
  // Italic inside bold is a different mark, not a half of the bold one.
  assert.equal(apply('**hi**', toggleMark('**hi**', 2, 4, '_')), '**_hi_**');
});

test('a link takes the selected words as its text, or a selected address as its target', () => {
  const words = linkSelection('see the docs', 4, 12);
  assert.deepEqual([apply('see the docs', words), words.anchor], ['see [the docs]()', 4 + 1 + 8 + 2]);
  const target = linkSelection('https://example.com/a', 0, 21);
  assert.deepEqual([apply('https://example.com/a', target), target.anchor], ['[](https://example.com/a)', 1]);
  assert.equal(pasteLink('the docs', ' https://example.com/x '), '[the docs](https://example.com/x)');
  for (const [selected, pasted] of [['', 'https://example.com'], ['a\nb', 'https://example.com'], ['x', 'not a link'], ['x', 'https://a.com and more']]) assert.equal(pasteLink(selected, pasted), null);
});

test('Tab indents the list items selected and leaves other text to move focus', () => {
  const doc = 'intro\n- one\n- two\n1. three\nplain';
  const from = doc.indexOf('- one');
  const to = doc.indexOf('three') + 5;
  assert.equal(applyAll(doc, shiftList(doc, from, to, 1)), 'intro\n  - one\n  - two\n   1. three\nplain');
  const indented = 'a\n    - deep\n  - mid';
  assert.equal(applyAll(indented, shiftList(indented, 2, indented.length, -1)), 'a\n  - deep\n- mid');
  assert.equal(shiftList('just words', 0, 4, 1), null);
  assert.equal(shiftList('- top', 0, 0, -1)?.length, 0);
  assert.equal(shiftList('words\n- item', 0, 3, 1), null);
});

test('words are counted by whitespace', () => {
  assert.deepEqual([wordCount(''), wordCount('  one  two\nthree '), wordCount(null)], [0, 3, 0]);
});

test('an unsaved note is kept in the browser, read back, and cleared', () => {
  const kept = new Map();
  const storage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) };
  assert.equal(loadDraft(7, storage), null);
  storeDraft(7, '# Plan\n\nmore', 3, storage);
  assert.deepEqual(loadDraft(7, storage), { text: '# Plan\n\nmore', baseVersion: 3 });
  assert.equal(loadDraft(8, storage), null);
  kept.set('pm-note-draft:9', '{broken');
  assert.equal(loadDraft(9, storage), null);
  clearDraft(7, storage);
  assert.equal(loadDraft(7, storage), null);
  // A storage that refuses is not an error.
  storeDraft(1, 'x', 1, { setItem() { throw new Error('full'); } });
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(retryDelay), [5, 10, 20, 40, 60, 60]);
});
