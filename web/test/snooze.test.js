import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asleep } from '../lib/format.js';

test('a snoozed task is asleep until its day, and not after it, or once finished', () => {
  const task = { snoozed: true, state: 'open', follow_up_on: '2026-12-20' };
  assert.equal(asleep(task, '2026-12-19'), true);
  assert.equal(asleep(task, '2026-12-20'), false);
  assert.equal(asleep({ ...task, state: 'done' }, '2026-12-19'), false);
  assert.equal(asleep({ ...task, snoozed: false }, '2026-12-19'), false);
  assert.equal(asleep({ ...task, follow_up_on: null }, '2026-12-19'), false);
});
