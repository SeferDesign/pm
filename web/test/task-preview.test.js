import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewOf, taskPreviewItems } from '../lib/task-preview.js';

test('everything a task row can show is on until it is turned off', () => {
  assert.deepEqual(taskPreviewItems.map(([key]) => key), ['agent', 'pull_request', 'client', 'project', 'source', 'source_logo', 'assigned', 'dates']);
  assert.ok(Object.values(previewOf(undefined)).every((shown) => shown === true));
  assert.ok(Object.values(previewOf({ agent: 'nope', unknown: false })).every((shown) => shown === true));
  const some = previewOf({ agent: false, dates: false });
  assert.deepEqual(Object.entries(some).filter(([, shown]) => !shown).map(([key]) => key), ['agent', 'dates']);
});
