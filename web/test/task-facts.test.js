import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assigneesText, commentChip, estimateText, priorityLabel, priorityLevel } from '../lib/task-facts.js';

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
