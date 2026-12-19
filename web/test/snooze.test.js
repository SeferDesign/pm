import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asleep, byWaking } from '../lib/format.js';

test('a snoozed task is asleep until its day, and not after it, or once finished', () => {
  const task = { snoozed: true, state: 'open', follow_up_on: '2026-12-20' };
  assert.equal(asleep(task, '2026-12-19'), true);
  assert.equal(asleep(task, '2026-12-20'), false);
  assert.equal(asleep({ ...task, state: 'done' }, '2026-12-19'), false);
  assert.equal(asleep({ ...task, snoozed: false }, '2026-12-19'), false);
  assert.equal(asleep({ ...task, follow_up_on: null }, '2026-12-19'), false);
});

test('a task snoozed to a time is asleep until that moment, even on its day', () => {
  const task = { snoozed: true, state: 'open', follow_up_on: '2026-12-20', snoozed_until: '2026-12-20T18:00:00.000Z' };
  assert.equal(asleep(task, '2026-12-20', Date.parse('2026-12-20T17:59:00Z')), true);
  assert.equal(asleep(task, '2026-12-20', Date.parse('2026-12-20T18:00:00Z')), false);
});

test('sleeping tasks sort by the day they wake, then the time, a day without a time first', () => {
  const next = { id: 1, follow_up_on: '2026-12-26' };
  const tomorrow = { id: 2, follow_up_on: '2026-12-20', snoozed_until: '2026-12-20T22:00:00.000Z' };
  const early = { id: 3, follow_up_on: '2026-12-20', snoozed_until: '2026-12-20T14:00:00.000Z' };
  const dayOnly = { id: 4, follow_up_on: '2026-12-20' };
  assert.deepEqual([next, tomorrow, early, dayOnly].sort(byWaking).map((task) => task.id), [4, 3, 2, 1]);
});
