import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canChangeDueDate, canChangeStatus } from '../lib/format.js';

test('the due date can be changed on ClickUp, Linear and Jira tasks, not GitHub issues, pull requests or notes', () => {
  for (const source of ['clickup', 'linear', 'jira']) assert.equal(canChangeDueDate({ source, kind: 'task' }), true);
  assert.equal(canChangeDueDate({ source: 'github', kind: 'issue' }), false);
  assert.equal(canChangeDueDate({ source: 'clickup', kind: 'pr' }), false);
  assert.equal(canChangeDueDate({ source: 'notes', kind: 'task' }), false);
});

test('a task can be deleted unless it is a pull request or a note, and the warning says where it goes', async () => {
  const { canDeleteTask, deleteWarning } = await import('../lib/format.js');
  for (const source of ['github', 'clickup', 'linear', 'jira']) assert.equal(canDeleteTask({ source, kind: 'task' }), true);
  assert.equal(canDeleteTask({ source: 'linear', kind: 'pr' }), false);
  assert.equal(canDeleteTask({ source: 'markdown', kind: 'task' }), false);
  assert.match(deleteWarning({ source: 'linear', external_id: 'ENG-5', title: 'Fix' }), /^Delete ENG-5 “Fix” in Linear\? .* cannot be undone\.$/);
  assert.match(deleteWarning({ source: 'github', external_id: 'a/b#7', title: 'Bug' }), /cannot delete issues.*closed as not planned/);
});

test('Bitbucket tasks are read only: they cannot be started, finished or deleted from pm', async () => {
  const { canDeleteTask } = await import('../lib/format.js');
  for (const source of ['github', 'clickup', 'linear', 'jira']) assert.equal(canChangeStatus({ source, kind: 'task' }), true);
  for (const kind of ['issue', 'pr']) {
    assert.equal(canChangeStatus({ source: 'bitbucket', kind }), false);
    assert.equal(canDeleteTask({ source: 'bitbucket', kind }), false);
    assert.equal(canChangeDueDate({ source: 'bitbucket', kind }), false);
  }
});

test('a due day is said as a word near today and as a date otherwise', async () => {
  const { dayWord, pullRequestLabel } = await import('../lib/format.js');
  const now = '2026-12-14';
  assert.equal(dayWord('2026-12-14', now), 'today');
  assert.equal(dayWord('2026-12-15', now), 'tomorrow');
  assert.equal(dayWord('2026-12-13', now), 'yesterday');
  assert.equal(dayWord('2026-12-30', now), 'Dec 30');
  assert.match(dayWord('2027-01-02', now), /2027/);
  assert.equal(dayWord(null, now), '');
  assert.equal(pullRequestLabel('https://github.com/acme/site/pull/150'), '#150');
  assert.equal(pullRequestLabel('https://example.com/x'), 'Pull request');
});

test('comments can be read and added on GitHub, ClickUp and Linear tasks, not Jira or notes', async () => {
  const { canComment } = await import('../lib/format.js');
  for (const source of ['github', 'clickup', 'linear']) assert.equal(canComment({ source, kind: 'task', external_id: 'x' }), true);
  assert.equal(canComment({ source: 'github', kind: 'pr', external_id: 'a/b#7' }), true);
  assert.equal(canComment({ source: 'jira', kind: 'issue', external_id: 'APP-9' }), false);
  assert.equal(canComment({ source: 'markdown', kind: 'task', external_id: null }), false);
});
