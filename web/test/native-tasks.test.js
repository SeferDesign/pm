import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canChangeDueDate, canComment, canDeleteTask, canEditDescription, canEditDetails, canEditTitle, canMoveProject, deleteWarning, labelsOf, sourceLabels } from '../lib/format.js';

const task = { source: 'pm', kind: 'task', external_id: 'APP-1', title: 'Write copy' };

test('a task made in pm can be edited, moved, commented on and deleted in pm', () => {
  for (const can of [canChangeDueDate, canComment, canDeleteTask, canEditDescription, canEditTitle, canMoveProject, canEditDetails]) assert.equal(can(task), true);
  assert.equal(sourceLabels.pm, 'pm');
});

test('labels, assignees and blockers are pm\'s to change only on tasks that live in pm', () => {
  assert.equal(canEditDetails({ ...task, source: 'linear' }), false);
  assert.equal(canEditDetails({ ...task, kind: 'pr' }), false);
});

test('deleting a task in pm warns that its comments go with it', () => {
  assert.match(deleteWarning(task), /comments go with it/);
});

test('labels typed in a box become a trimmed list without blanks or repeats', () => {
  assert.deepEqual(labelsOf(' design, Urgent ,, design,URGENT '), ['design', 'Urgent']);
  assert.deepEqual(labelsOf(''), []);
  assert.deepEqual(labelsOf(null), []);
});
