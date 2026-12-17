import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canChangePriority } from '../lib/format.js';
import { priorityChoices, priorityName } from '../lib/task-facts.js';

test('the priority can be changed on ClickUp, Linear and Jira tasks, not GitHub, Bitbucket, pull requests or notes', () => {
  for (const source of ['clickup', 'linear', 'jira']) assert.equal(canChangePriority({ source, kind: 'task' }), true);
  for (const source of ['github', 'bitbucket', 'markdown']) assert.equal(canChangePriority({ source, kind: 'issue' }), false);
  assert.equal(canChangePriority({ source: 'clickup', kind: 'pr' }), false);
});

test('each source offers its levels, and Jira has no "None" since an issue always has a priority', () => {
  assert.deepEqual(priorityChoices({ source: 'linear' }).map(([value]) => value), ['urgent', 'high', 'medium', 'low', 'none']);
  assert.deepEqual(priorityChoices({ source: 'clickup' }).map(([, label]) => label), ['Urgent', 'High', 'Medium', 'Low', 'None']);
  assert.deepEqual(priorityChoices({ source: 'jira' }).map(([value]) => value), ['urgent', 'high', 'medium', 'low']);
});

test('a chosen level is kept as the name a row shows, and "none" as no priority', () => {
  assert.deepEqual(['urgent', 'high', 'medium', 'low', 'none', null].map(priorityName), ['Urgent', 'High', 'Medium', 'Low', null, null]);
});
