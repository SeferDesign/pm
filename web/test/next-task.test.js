import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextLine, dueText, firstPlainLine, hasFeaturedTask, pickNextTask } from '../lib/next-task.js';

const task = (id, extra = {}) => ({ id, state: 'open', kind: 'task', ...extra });

test('the next task is the first that is free to start: overdue, then today, then tomorrow', () => {
  const overdue = [task(1, { kind: 'pr' }), task(2, { thread_status: 'working' }), task(3, { thread_status: 'needs_you' })];
  assert.equal(pickNextTask(overdue, [task(4, { state: 'done' }), task(5, { thread_status: 'idle' })], [task(6)]).id, 5);
  assert.equal(pickNextTask(overdue, [], [task(6)]).id, 6);
  assert.equal(pickNextTask(overdue, [], []), null);
});

test('the due words say the day, late once it has come', () => {
  assert.deepEqual(dueText({ due_date: '2026-12-10' }, '2026-12-10'), { text: 'Due today', late: true });
  assert.deepEqual(dueText({ due_date: '2026-12-11' }, '2026-12-10'), { text: 'Due tomorrow', late: false });
  assert.deepEqual(dueText({ due_date: '2026-12-09' }, '2026-12-10'), { text: 'Due yesterday', late: true });
  assert.equal(dueText({}, '2026-12-10'), null);
});

test("the context line is someone else's reply, else the description's first line", () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const replied = { last_comment_at: '2026-12-10T11:40:00Z', last_comment_by: 'Dana' };
  assert.equal(contextLine(replied, 'Body', now), 'Dana replied 20 minutes ago');
  assert.equal(contextLine({ ...replied, last_comment_mine: true }, '## The [job](https://example.com) reads **UTC**', now), 'The job reads UTC');
  assert.equal(contextLine({}, '', now), null);
  assert.equal(firstPlainLine('\n```\ncode\n```\n- [ ] Trim the code'), 'Trim the code');
});

test('a task is featured only when something is due soon', () => {
  const monday = '2026-12-14';
  const sunday = '2026-12-13';
  const due = (day, extra = {}) => [{ due_date: day, state: 'open', ...extra }];
  assert.equal(hasFeaturedTask(due(monday), { today: monday }), true);
  assert.equal(hasFeaturedTask(due('2026-12-15'), { today: monday }), true);
  assert.equal(hasFeaturedTask(due('2026-12-16'), { today: monday }), false);
  assert.equal(hasFeaturedTask(due(sunday), { today: monday }), false);
  assert.equal(hasFeaturedTask(due(sunday), { today: monday, lateBefore: sunday }), true);
  assert.equal(hasFeaturedTask(due(monday), { today: sunday }), false);
  assert.equal(hasFeaturedTask(due(sunday), { today: sunday }), true);
  assert.equal(hasFeaturedTask(due(monday), { today: sunday, workdays: [0, 1] }), true);
  assert.equal(hasFeaturedTask(due(monday, { state: 'done' }), { today: monday }), false);
});
