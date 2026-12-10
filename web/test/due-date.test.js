import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canChangeDueDate } from '../lib/format.js';

test('the due date can be changed on ClickUp, Linear and Jira tasks, not GitHub issues, pull requests or notes', () => {
  for (const source of ['clickup', 'linear', 'jira']) assert.equal(canChangeDueDate({ source, kind: 'task' }), true);
  assert.equal(canChangeDueDate({ source: 'github', kind: 'issue' }), false);
  assert.equal(canChangeDueDate({ source: 'clickup', kind: 'pr' }), false);
  assert.equal(canChangeDueDate({ source: 'notes', kind: 'task' }), false);
});
