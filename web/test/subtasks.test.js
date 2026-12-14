import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canHaveSubtasks } from '../lib/format.js';

test('subtasks can be made under, and tasks moved under, GitHub, ClickUp and Linear tasks of a project', () => {
  assert.equal(canHaveSubtasks({ source: 'github', kind: 'issue', project_id: 1 }), true);
  assert.equal(canHaveSubtasks({ source: 'clickup', kind: 'task', project_id: 1 }), true);
  assert.equal(canHaveSubtasks({ source: 'linear', kind: 'issue', project_id: 1 }), true);
  assert.equal(canHaveSubtasks({ source: 'jira', kind: 'issue', project_id: 1 }), false);
  assert.equal(canHaveSubtasks({ source: 'github', kind: 'pr', project_id: 1 }), false);
  assert.equal(canHaveSubtasks({ source: 'linear', kind: 'issue', project_id: null }), false);
});
