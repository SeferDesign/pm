import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayAgenda, importance, isImportant, plannedTimes, urgencyOf } from '../lib/agenda.js';

const task = (id, fields = {}) => ({ id, state: 'open', title: `Task ${id}`, ...fields });
const event = (key, start, end, fields = {}) => ({ key, title: key, all_day: false, start_local: `2026-12-14T${start}`, end_local: `2026-12-14T${end}`, days: ['2026-12-14'], ...fields });

test('focus, urgent and high priority tasks are important; the rest are not', () => {
  assert.equal(isImportant(task(1, { focus: true })), true);
  assert.equal(isImportant(task(2, { priority: 'Urgent' })), true);
  assert.equal(isImportant(task(3, { priority: 'high' })), true);
  assert.equal(isImportant(task(4, { priority: 'Low' })), false);
  assert.equal(isImportant(task(5)), false);
  assert.equal(importance(task(1, { focus: true, priority: 'Urgent' })), 'Focus');
  assert.equal(importance(task(2, { priority: 'Urgent' })), 'Urgent');
  assert.equal(importance(task(3, { priority: 'High' })), 'High priority');
  assert.equal(importance(task(4)), null);
});

test('a task is overdue when its day has passed and it is still open and not waiting; otherwise important or nothing', () => {
  const now = '2026-12-14';
  assert.equal(urgencyOf(task(1, { due_date: '2026-12-10' }), now), 'overdue');
  assert.equal(urgencyOf(task(2, { planned_for: '2026-12-13', focus: true }), now), 'overdue');
  assert.equal(urgencyOf(task(3, { due_date: '2026-12-10', hold: 'waiting' }), now), null);
  assert.equal(urgencyOf(task(4, { due_date: '2026-12-10', state: 'done' }), now), null);
  assert.equal(urgencyOf(task(5, { due_date: '2026-12-14', priority: 'Urgent' }), now), 'important');
  assert.equal(urgencyOf(task(6, { due_date: '2026-12-14' }), now), null);
});

test('a plan gives each of its tasks the time of its earliest block', () => {
  const plan = { blocks: [
    { task_id: 1, tasks: [], start_local: '2026-12-14T14:00' },
    { task_id: 2, tasks: [{ id: 2 }, { id: 3 }], start_local: '2026-12-14T09:30' },
    { task_id: 1, tasks: [], start_local: '2026-12-14T10:00' }
  ] };
  assert.deepEqual(plannedTimes(plan), { 1: '2026-12-14T10:00', 2: '2026-12-14T09:30', 3: '2026-12-14T09:30' });
  assert.deepEqual(plannedTimes(null), {});
});

test('a day lists all-day events, then tasks with no time (late and important first), then the timed events and planned tasks by the clock', () => {
  const day = '2026-12-14';
  const rows = dayAgenda({
    day,
    tasks: [task(1), task(2, { focus: true }), task(3, { due_date: '2026-12-01' }), task(4), task(5)],
    events: [event('lunch', '12:00', '13:00'), event('standup', '09:00', '09:15'), event('offsite', '00:00', '23:59', { all_day: true })],
    times: { 4: '2026-12-14T10:00', 5: '2026-12-14T12:00' }
  });
  assert.deepEqual(rows.map((row) => (row.kind === 'event' ? row.event.key : `task${row.task.id}`)), ['offsite', 'task3', 'task2', 'task1', 'standup', 'task4', 'lunch', 'task5']);
  assert.equal(rows.find((row) => row.task?.id === 4).at, '2026-12-14T10:00');
  assert.equal(rows.find((row) => row.task?.id === 1).at, null);
});

test('a plan time from another day is ignored, and an event that began earlier is first in the timed part', () => {
  const rows = dayAgenda({
    day: '2026-12-14',
    tasks: [task(1)],
    events: [event('late', '09:00', '10:00'), { ...event('overnight', '22:00', '06:00'), start_local: '2026-12-13T22:00', end_local: '2026-12-14T06:00', days: ['2026-12-13', '2026-12-14'] }],
    times: { 1: '2026-12-15T09:00' }
  });
  assert.deepEqual(rows.map((row) => (row.kind === 'event' ? row.event.key : `task${row.task.id}`)), ['task1', 'overnight', 'late']);
});
