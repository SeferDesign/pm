import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, bucketTasks, nextMonday, scheduledDay } from '../lib/schedule.js';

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
