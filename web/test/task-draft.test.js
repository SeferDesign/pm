import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearDraft, draftKey, hasText, readDraft, saveDraft } from '../lib/task-draft.js';

function memory() {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key), items };
}

test('only a title or description counts as something to keep', () => {
  assert.equal(hasText({ title: 'Fix the cache', body: '' }), true);
  assert.equal(hasText({ title: '  ', body: '\n- one' }), true);
  assert.equal(hasText({ title: ' ', body: '', estimate: 60, dueDate: '2026-12-24' }), false);
  assert.equal(hasText(null), false);
});

test('an abandoned form is kept as it was and read back', () => {
  const storage = memory();
  const draft = { title: 'Fix the cache', body: 'It is stale after a sync.', client: 'acme', project: 7, destination: 'github:repo:1', assignToMe: false, dueDate: '2026-12-24', estimate: 45, openPr: true, autoMerge: false };
  saveDraft(storage, draft);
  assert.deepEqual(readDraft(storage), draft);
});

test('a draft with no text is forgotten, and so is one that was made into a task', () => {
  const storage = memory();
  saveDraft(storage, { title: 'Fix', body: '' });
  saveDraft(storage, { title: '', body: '  ', estimate: 15 });
  assert.equal(readDraft(storage), null);
  assert.equal(storage.items.has(draftKey), false);
  saveDraft(storage, { title: 'Fix', body: '' });
  clearDraft(storage);
  assert.equal(readDraft(storage), null);
});

test('an unreadable draft is ignored', () => {
  const storage = memory();
  storage.setItem(draftKey, '{not json');
  assert.equal(readDraft(storage), null);
  storage.setItem(draftKey, JSON.stringify({ title: '', body: '' }));
  assert.equal(readDraft(storage), null);
});
