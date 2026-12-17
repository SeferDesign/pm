import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysOver, defaultFollowUp, dueFollowUps, nextFollowUp, sweepRecap } from '../lib/sweep.js';

const today = '2026-12-17';
const waiting = (id, follow_up_on, extra = {}) => ({ id, hold: 'waiting', state: 'open', follow_up_on, ...extra });

test('what is due is waiting, with a follow-up day of today or earlier, the longest overdue first', () => {
  const tasks = [
    waiting(1, '2026-12-17'), waiting(2, '2026-12-10'), waiting(3, '2026-12-18'), waiting(4, null), waiting(5, '2026-12-10'),
    waiting(6, '2026-12-01', { snoozed: true }), waiting(7, '2026-12-01', { state: 'done' }), { id: 8, hold: 'in_review', state: 'open', follow_up_on: '2026-12-01' }
  ];
  assert.deepEqual(dueFollowUps(tasks, today).map((task) => task.id), [2, 5, 1]);
  assert.deepEqual(dueFollowUps(undefined, today), []);
});

test('the next follow-up is the earliest day still ahead', () => {
  assert.equal(nextFollowUp([waiting(1, '2026-12-20'), waiting(2, '2026-12-18'), waiting(3, '2026-12-10'), waiting(4, '2026-12-25', { snoozed: true })], today), '2026-12-18');
  assert.equal(nextFollowUp([waiting(1, '2026-12-10')], today), null);
});

test('how late a follow-up is, and the day a nudge waits until', () => {
  assert.equal(daysOver(waiting(1, '2026-12-10'), today), 7);
  assert.equal(daysOver(waiting(1, '2026-12-17'), today), 0);
  assert.equal(defaultFollowUp('2026-12-30'), '2027-01-02');
});

test('the recap is one line, in the order things were done, leaving out what did not happen', () => {
  assert.equal(sweepRecap({ nudged: 2, snoozed: 1, resolved: 1, dropped: 0, skipped: 1 }), 'Swept 5 follow-ups: 2 nudged, 1 snoozed, 1 resolved, 1 skipped.');
  assert.equal(sweepRecap({ dropped: 1 }), 'Swept 1 follow-up: 1 dropped.');
  assert.equal(sweepRecap({}), 'No follow-ups were due.');
  assert.equal(sweepRecap({ nudged: 0 }), 'No follow-ups were due.');
});
