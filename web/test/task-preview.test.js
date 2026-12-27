import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewOf, taskPreviewItems } from '../lib/task-preview.js';

test('a task row shows everything but client and source until told otherwise', () => {
  assert.deepEqual(taskPreviewItems.map(([key]) => key), ['agent', 'pull_request', 'client', 'project', 'source', 'source_logo', 'assigned', 'dates']);
  assert.deepEqual(Object.entries(previewOf(undefined)).filter(([, shown]) => !shown).map(([key]) => key), ['client', 'source']);
  assert.deepEqual(previewOf({ agent: 'nope', unknown: false }), previewOf(undefined));
  const some = previewOf({ agent: false, dates: false });
  assert.deepEqual(Object.entries(some).filter(([, shown]) => !shown).map(([key]) => key), ['agent', 'client', 'source', 'dates']);
});
