import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMonths, bucketTasks, eventEnded, monthWeeks, nextMonday, scheduledDay, tasksByDay, upcomingGroups } from '../lib/schedule.js';
import { lateBefore } from '../lib/format.js';

test('days add and roll over months, and the next Monday is always ahead', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(nextMonday('2026-12-09'), '2026-12-14'); // a Wednesday
  assert.equal(nextMonday('2026-12-14'), '2026-12-21'); // a Monday goes to the following one
  assert.equal(nextMonday('2026-12-13'), '2026-12-14'); // a Sunday
});

test('a planned day wins over the due date', () => {
  assert.equal(scheduledDay({ planned_for: '2026-12-10', due_date: '2026-12-01' }), '2026-12-10');
  assert.equal(scheduledDay({ due_date: '2026-12-01' }), '2026-12-01');
  assert.equal(scheduledDay({}), null);
});

test('scheduled tasks fall into overdue, today, tomorrow, this week, next week and later', () => {
  const task = (id, due_date, planned_for) => ({ id, due_date, planned_for });
  // Wednesday 9 December 2026: the week runs to Sunday the 13th, next week to the 20th.
  const buckets = bucketTasks([
    task(1, '2026-12-08'), task(2, '2026-12-09'), task(3, '2026-12-10'), task(4, '2026-12-13'), task(5, '2026-12-14'),
    task(6, '2026-12-20'), task(7, '2026-12-21'), task(8, '2026-12-01', '2026-12-11'), task(9)
  ], '2026-12-09');
  const ids = Object.fromEntries(Object.entries(buckets).map(([name, list]) => [name, list.map((item) => item.id)]));
  assert.deepEqual(ids, { overdue: [1], today: [2], tomorrow: [3], week: [8, 4], nextWeek: [5, 6], later: [7] });
});

test('months step across years and lay out as whole Sunday-first weeks', () => {
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(addMonths('2026-12', -12), '2025-12');
  const weeks = monthWeeks('2026-12'); // 1 Dec is a Tuesday, 31 Dec a Thursday
  assert.equal(weeks.length, 5);
  assert.deepEqual([weeks[0][0], weeks[0][2], weeks[4][6]], ['2026-11-29', '2026-12-01', '2027-01-02']);
  assert.ok(weeks.every((week) => week.length === 7));
  assert.equal(monthWeeks('2027-02').length, 5); // 1 Feb 2027 is a Monday, so the first week starts on Sunday 31 Jan
});

test('tasks are filed under the day they are scheduled for', () => {
  const days = tasksByDay([{ id: 1, due_date: '2026-12-08' }, { id: 2, due_date: '2026-12-01', planned_for: '2026-12-08' }, { id: 3 }]);
  assert.deepEqual(Object.keys(days), ['2026-12-08']);
  assert.deepEqual(days['2026-12-08'].map((task) => task.id), [1, 2]);
});

test('a waiting task is scheduled for its follow-up day, and for none when it has none', () => {
  const waiting = { hold: 'waiting', planned_for: '2026-12-10', due_date: '2026-12-01' };
  assert.equal(scheduledDay({ ...waiting, follow_up_on: '2026-12-18' }), '2026-12-18');
  assert.equal(scheduledDay(waiting), null);
  assert.equal(scheduledDay({ hold: 'in_review', planned_for: '2026-12-10' }), '2026-12-10');
  const buckets = bucketTasks([{ id: 1, ...waiting }, { id: 2, hold: 'waiting', follow_up_on: '2026-12-12' }], '2026-12-12');
  assert.deepEqual([buckets.today.map((task) => task.id), buckets.overdue.length], [[2], 0]);
});

test('an event is over only on today, once its end has passed', () => {
  const meeting = { all_day: false, start_local: '2026-12-14T09:00', end_local: '2026-12-14T09:30' };
  const now = '2026-12-14T09:30';
  assert.equal(eventEnded(meeting, '2026-12-14', '2026-12-14T09:29'), false);
  assert.equal(eventEnded(meeting, '2026-12-14', now), true);
  assert.equal(eventEnded(meeting, '2026-12-14', null), false); // before the browser knows the time
  assert.equal(eventEnded(meeting, '2026-12-15', now), false); // tomorrow's list is not today
  assert.equal(eventEnded({ ...meeting, all_day: true }, '2026-12-14', '2026-12-14T23:59'), false);
  // From 11 PM into tomorrow: listed under today, but not over until it ends.
  assert.equal(eventEnded({ all_day: false, start_local: '2026-12-14T23:00', end_local: '2026-12-15T01:00' }, '2026-12-14', '2026-12-14T23:30'), false);
});

test('a day is not overdue until 6am, and is listed with today until then', () => {
  process.env.NEXT_PUBLIC_TIMEZONE = 'UTC';
  assert.equal(lateBefore(new Date('2026-12-09T05:59:00Z')), '2026-12-08');
  assert.equal(lateBefore(new Date('2026-12-09T06:00:00Z')), '2026-12-09');
  const tasks = [{ id: 1, due_date: '2026-12-07' }, { id: 2, due_date: '2026-12-08' }, { id: 3, due_date: '2026-12-09' }];
  const buckets = bucketTasks(tasks, '2026-12-09', undefined, '2026-12-08');
  assert.deepEqual([buckets.overdue.map((task) => task.id), buckets.today.map((task) => task.id)], [[1], [2, 3]]);
  const groups = upcomingGroups(tasks, '2026-12-09', undefined, '2026-12-08');
  assert.deepEqual(groups.slice(0, 2).map((group) => group.items.map((task) => task.id)), [[1], [2, 3]]);
});
