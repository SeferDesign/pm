import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignedLabel } from '../lib/format.js';

test('a task someone else put on your list says who, or just that it was assigned, until it is done', () => {
  assert.equal(assignedLabel({ state: 'open', assigned_at: '2026-12-10T04:00:00.000Z', assigned_by: 'Dana' }), 'Assigned by Dana');
  assert.equal(assignedLabel({ state: 'active', assigned_at: '2026-12-10T04:00:00.000Z', assigned_by: null }), 'Assigned to you');
  assert.equal(assignedLabel({ state: 'done', assigned_at: '2026-12-10T04:00:00.000Z', assigned_by: 'Dana' }), null);
  assert.equal(assignedLabel({ state: 'open', assigned_by: null }), null);
});
