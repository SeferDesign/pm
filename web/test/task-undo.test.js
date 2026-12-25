import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayChange, snoozeBack, statusBack } from '../lib/task-undo.js';

const now = Date.parse('2030-01-01T12:00:00Z');
const waiting = { state: 'active', hold: 'waiting', hold_note: 'Sam', follow_up_on: '2030-01-05', hold_since: '2029-12-20T00:00:00.000Z', planned_for: null };
const snoozed = { state: 'open', hold: 'waiting', snoozed: true, follow_up_on: '2030-01-03', snoozed_until: '2030-01-03T09:00:00.000Z' };

test('a status is given back as it was, with its mark', () => {
  assert.deepEqual(statusBack({ state: 'active' }, now), [{ status: 'in_progress' }]);
  assert.deepEqual(statusBack({ state: 'open' }, now), [{ status: 'open' }]);
  assert.deepEqual(statusBack({ state: 'done', outcome: 'not_planned' }, now), [{ status: 'dropped' }]);
  assert.deepEqual(statusBack({ state: 'active', hold: 'in_review' }, now), [{ status: 'in_review' }]);
  assert.deepEqual(statusBack(waiting, now), [{ status: 'waiting', waiting_on: 'Sam', follow_up_on: '2030-01-05', waiting_since: waiting.hold_since }]);
  assert.deepEqual(statusBack(snoozed, now), [{ status: 'open' }, { snooze: '2030-01-03', snooze_at: snoozed.snoozed_until }]);
});

test('an undone snooze restores the wait or the snooze it replaced', () => {
  assert.deepEqual(snoozeBack({ state: 'open' }, now), [{ snooze: null }]);
  assert.equal(snoozeBack(waiting, now)[0].waiting_on, 'Sam');
  assert.deepEqual(snoozeBack({ ...snoozed, snoozed_until: '2029-12-31T00:00:00.000Z' }, now), [{ snooze: '2030-01-03' }]);
});

test('planning a waiting task moves its follow-up day, a snoozed one its snooze', () => {
  assert.deepEqual(dayChange({ planned_for: null }, '2030-01-02', now), { body: { planned_for: '2030-01-02' }, back: { planned_for: null } });
  assert.deepEqual(dayChange(waiting, '2030-01-02', now), { body: { follow_up_on: '2030-01-02' }, back: { follow_up_on: '2030-01-05' } });
  assert.deepEqual(dayChange(snoozed, '2030-01-02', now).body, { snooze: '2030-01-02' });
  assert.equal(dayChange(waiting, '2030-01-05', now), null);
});
