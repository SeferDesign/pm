import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapIssue as githubIssue } from '../src/sources/github.js';
import { mapTask as clickupTask } from '../src/sources/clickup.js';
import { mapIssue as jiraIssue } from '../src/sources/jira.js';
import * as linear from '../src/sources/linear.js';
import { MemoryStore } from '../test-support/memory-store.js';

const counts = (task) => [task.children_done ?? null, task.children_total ?? null];

test('each source says how far a task is by its own count of sub-issues, checklist items or subtasks', () => {
  // GitHub counts the sub-issues for the parent (REST `sub_issues_summary`); pull requests have none.
  assert.deepEqual(counts(githubIssue('o/r', { number: 1, title: 'Epic', state: 'open', sub_issues_summary: { total: 5, completed: 3, percent_completed: 60 } })), [3, 5]);
  assert.deepEqual(counts(githubIssue('o/r', { number: 2, title: 'Plain', state: 'open', sub_issues_summary: { total: 0, completed: 0 } })), [null, null]);
  assert.deepEqual(counts(githubIssue('o/r', { number: 3, title: 'Fix', state: 'open', pull_request: {}, sub_issues_summary: { total: 2, completed: 1 } })), [null, null]);
  // ClickUp: the items of every checklist; a task whose answer carries no items says nothing.
  const items = (...resolved) => ({ items: resolved.map((done) => ({ resolved: done })) });
  assert.deepEqual(counts(clickupTask({ id: 'a', name: 'x', status: { type: 'open' }, checklists: [items(true, false), items(true, true, false)] })), [3, 5]);
  assert.deepEqual(counts(clickupTask({ id: 'b', name: 'x', status: { type: 'open' }, checklists: [{ name: 'Launch', resolved: 1, unresolved: 2 }] })), [null, null]);
  assert.deepEqual(counts(clickupTask({ id: 'c', name: 'x', status: { type: 'open' } })), [null, null]);
  // Jira: every subtask, finished ones included.
  const sub = (key) => ({ key: 'S', fields: { status: { statusCategory: { key } } } });
  assert.deepEqual(counts(jiraIssue({ key: 'J-1', fields: { summary: 's', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, subtasks: [sub('done'), sub('done'), sub('new')] } }, 'x.atlassian.net')), [2, 3]);
  assert.deepEqual(counts(jiraIssue({ key: 'J-2', fields: { summary: 's', status: { name: 'To Do', statusCategory: { key: 'new' } }, subtasks: [] } }, 'x.atlassian.net')), [null, null]);
});

test('Linear counts children only when one read held all of them', () => {
  const child = (type) => ({ state: { type } });
  assert.deepEqual(counts(linear.mapIssue({ identifier: 'L-1', title: 't', state: { type: 'started' }, children: { nodes: [child('completed'), child('canceled'), child('started')], pageInfo: { hasNextPage: false } } })), [2, 3]);
  assert.deepEqual(counts(linear.mapIssue({ identifier: 'L-2', title: 't', state: { type: 'started' }, children: { nodes: [child('completed')], pageInfo: { hasNextPage: true } } })), [null, null]);
  assert.deepEqual(counts(linear.mapIssue({ identifier: 'L-3', title: 't', state: { type: 'started' } })), [null, null]);
});

test('the store keeps the count with the task, and drops it when the source stops saying', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, source: 'github', scope: 's', seen_at: 'z', kind: 'issue', state: 'open', external_id: 'o/r#1', title: 'Epic' };
  const { id } = await store.upsertTask({ ...base, children_done: 3, children_total: 5 });
  assert.deepEqual(counts(await store.getTask(id)), [3, 5]);
  await store.upsertTask({ ...base, seen_at: 'y' });
  assert.deepEqual(counts(await store.getTask(id)), [null, null]);
});
