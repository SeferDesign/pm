import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assigneesText, commentChip, estimateSizeOf, estimateSizes, estimateText, priorityLabel, priorityLevel, progressChip } from '../lib/task-facts.js';

const now = Date.parse('2026-12-08T12:00:00Z');

test('priority has the levels the Apple app draws, and none for a task without one', () => {
  assert.deepEqual(['Urgent', 'high', 'Medium', 'normal', 'Low', null, 'whatever'].map(priorityLevel), [4, 3, 2, 2, 1, 0, 0]);
  assert.deepEqual([priorityLabel('urgent'), priorityLabel('High'), priorityLabel('low'), priorityLabel(null)], ['Urgent', 'High priority', 'Low priority', null]);
});

test('an estimate is yours before the source\'s, in hours and minutes', () => {
  assert.equal(estimateText({ estimate_minutes: 90, source_estimate_minutes: 30 }), '1h 30m');
  assert.equal(estimateText({ estimate_minutes: null, source_estimate_minutes: 45 }), '45m');
  assert.equal(estimateText({ source_estimate_minutes: 120 }), '2h');
  assert.equal(estimateText({}), null);
});

test('the sizes are XS 15, S 45, M 60, L 120 and XL 240 minutes, and any other length is no size', () => {
  assert.deepEqual(estimateSizes.map((item) => [item.size, item.minutes]), [['XS', 15], ['S', 45], ['M', 60], ['L', 120], ['XL', 240]]);
  assert.deepEqual([15, 45, 60, 120, 240, 90, null, undefined].map(estimateSizeOf), ['XS', 'S', 'M', 'L', 'XL', null, null, null]);
});

test('assignees are listed where they tell something: on projects that read everyone, or when there are several', () => {
  assert.equal(assigneesText({ assignees: ['Dana'], project_assigned_only: true }), null);
  assert.equal(assigneesText({ assignees: ['Dana'], project_assigned_only: null }), null);
  assert.equal(assigneesText({ assignees: ['Dana'], project_assigned_only: false }), 'Dana');
  assert.equal(assigneesText({ assignees: ['Dana', 'Sam'], project_assigned_only: true }), 'Dana, Sam');
  assert.equal(assigneesText({ assignees: ['Dana', 'Sam', 'Lee', 'Kim'] }), 'Dana, Sam +2');
  assert.equal(assigneesText({ assignees: ['Dana'], project_assigned_only: true }, { always: true }), 'Dana');
  assert.equal(assigneesText({ assignees: [] }, { always: true }), null);
});

test('a comment chip says who spoke last and when, and a waiting task that was answered says so in words', () => {
  const task = { state: 'open', last_comment_at: '2026-12-08T10:00:00Z', last_comment_by: 'dana', last_comment_mine: false, comment_count: 3 };
  assert.deepEqual(commentChip(task, now), { count: 3, reply: false, text: '3', title: 'Last comment by dana, 2 hours ago (3 comments)' });
  assert.equal(commentChip({ ...task, comment_count: null }, now).text, null);
  assert.equal(commentChip({ ...task, comment_count: 1 }, now).title, 'Last comment by dana, 2 hours ago (1 comment)');
  assert.equal(commentChip({ ...task, last_comment_mine: true }, now).title, 'Last comment by you, 2 hours ago (3 comments)');
  const reply = commentChip({ ...task, new_reply: true }, now);
  assert.deepEqual([reply.reply, reply.text, reply.title], [true, 'Reply from dana', 'New reply by dana, 2 hours ago (3 comments)']);
  assert.equal(commentChip({ ...task, state: 'done' }, now), null);
  assert.equal(commentChip({ state: 'open', last_comment_at: null }, now), null);
});

test('a parent says how far along it is by the count its source keeps, in its source words', () => {
  const task = { state: 'open', source: 'github', children_done: 3, children_total: 5 };
  assert.deepEqual(progressChip(task), { text: '3 of 5', title: '3 of 5 sub-issues done', done: 3, total: 5, complete: false });
  assert.equal(progressChip({ ...task, source: 'clickup' }).title, '3 of 5 checklist items done');
  assert.equal(progressChip({ ...task, source: 'jira' }).title, '3 of 5 subtasks done');
  assert.equal(progressChip({ ...task, children_done: 5 }).complete, true);
  assert.equal(progressChip({ ...task, children_done: 9 }).text, '5 of 5');
  assert.equal(progressChip({ ...task, state: 'done' }), null);
  assert.equal(progressChip({ ...task, children_total: null }), null);
  assert.equal(progressChip({ state: 'open', source: 'github' }), null);
});
