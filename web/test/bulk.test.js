import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchSummary, changedIds, eligible, undoBatches } from '../lib/bulk.js';
import { bulkWrapSummary } from '../lib/wrap-up.js';

const task = (id, fields = {}) => ({ id, title: `Task ${id}`, state: 'open', source: 'linear', kind: 'issue', ...fields });

test('an action is only offered the tasks it can work on', () => {
  const tasks = [task(1), task(2, { state: 'done' }), task(3, { kind: 'pr', source: 'github' }), task(4, { source: 'bitbucket' }), task(5, { source: 'github' })];
  assert.deepEqual(eligible('plan', tasks).map((item) => item.id), [1, 3, 4, 5]);
  assert.deepEqual(eligible('done', tasks).map((item) => item.id), [1, 5]);
  assert.deepEqual(eligible('waiting', tasks).map((item) => item.id), [1, 5]);
  assert.deepEqual(eligible('move', tasks).map((item) => item.id), [1]);
  assert.deepEqual(eligible('priority', tasks).map((item) => item.id), [1]);
});

test('a batch says how much went through, and which tasks did not and why', () => {
  const tasks = [task(1), task(2), task(3), task(4), task(5)];
  const result = (id, ok, error) => ({ id, ok, ...(ok ? {} : { error }) });
  assert.deepEqual(batchSummary('plan', { total: 2, succeeded: 2, failed: 0, results: [result(1, true), result(2, true)] }, tasks, { plan: '2026-12-21' }), { ok: true, text: 'Planned 2 tasks' });
  assert.equal(batchSummary('plan', { total: 1, succeeded: 1, failed: 0, results: [result(1, true)] }, tasks, { plan: null }).text, 'Cleared the plan of 1 task');
  assert.equal(batchSummary('focus', { total: 1, succeeded: 1, failed: 0, results: [result(1, true)] }, tasks, { focus: false }).text, 'Removed focus from 1 task');
  const mixed = { total: 5, succeeded: 1, failed: 4, results: [result(1, true), result(2, false, 'a'), result(3, false, 'b'), result(4, false, 'c'), result(5, false, 'd')] };
  assert.deepEqual(batchSummary('done', mixed, tasks), { ok: false, text: 'Marked done 1 of 5 tasks', detail: 'Task 2: a\nTask 3: b\nTask 4: c\nand 1 more' });
  assert.equal(batchSummary('done', { total: 1, succeeded: 0, failed: 1, results: [result(1, false, 'no')] }, tasks).text, 'Could not change 1 task');
  assert.deepEqual(changedIds(mixed), [1]);
});

test('what a batch changed can be taken back, group by group', () => {
  const tasks = [task(1, { planned_for: '2026-12-18' }), task(2), task(3, { planned_for: '2026-12-18' })];
  assert.deepEqual(undoBatches('plan', tasks), [{ ids: [1, 3], action: 'plan', planned_for: '2026-12-18' }, { ids: [2], action: 'plan', planned_for: null }]);
  assert.deepEqual(undoBatches('focus', [task(1, { focus: true }), task(2)]), [{ ids: [1], action: 'focus', focus: true }, { ids: [2], action: 'focus', focus: false }]);
  assert.deepEqual(undoBatches('snooze', [task(1), task(2, { snoozed: true, hold: 'waiting', follow_up_on: '2026-12-30' }), task(3, { hold: 'waiting' })]),
    [{ ids: [1], action: 'snooze', snooze: null }, { ids: [2], action: 'snooze', snooze: '2026-12-30' }]);
  // A snooze to a time that is still ahead goes back to that time; one whose time has passed goes back to its day.
  const ahead = new Date(Date.now() + 3_600_000).toISOString();
  assert.deepEqual(undoBatches('snooze', [task(1, { snoozed: true, hold: 'waiting', follow_up_on: '2026-12-30', snoozed_until: ahead }), task(2, { snoozed: true, hold: 'waiting', follow_up_on: '2026-12-30', snoozed_until: '2020-01-01T00:00:00.000Z' })]),
    [{ ids: [1], action: 'snooze', snooze: '2026-12-30', snooze_at: ahead }, { ids: [2], action: 'snooze', snooze: '2026-12-30' }]);
  assert.deepEqual(undoBatches('done', [task(1), task(2, { state: 'active' })]), [{ ids: [1], action: 'status', status: 'open' }, { ids: [2], action: 'status', status: 'in_progress' }]);
  assert.equal(undoBatches('move', tasks), null);
  assert.equal(undoBatches('waiting', tasks), null);
  assert.equal(undoBatches('priority', tasks), null);
});

test('a bulk wrap-up says how many tasks were wrapped up or skipped, and which were not', () => {
  const one = (id, fields = {}) => ({ task: { id, title: `Task ${id}` }, ...fields });
  assert.deepEqual(bulkWrapSummary([one(1), one(2)], false), { level: 'success', text: 'Wrapped up 2 tasks', detail: undefined });
  assert.equal(bulkWrapSummary([one(1)], true).text, 'Skipped 1 task');
  const notDone = bulkWrapSummary([one(1), one(2, { notDone: 'no access' })], false);
  assert.deepEqual(notDone, { level: 'warning', text: 'Wrapped up 2 tasks, but 1 is not done', detail: 'Task 2 is not done: no access' });
  assert.deepEqual(bulkWrapSummary([one(1), one(2, { error: 'gone' })], false), { level: 'warning', text: 'Wrapped up 1 of 2 tasks', detail: 'Task 2: gone' });
  assert.deepEqual(bulkWrapSummary([one(1, { error: 'x' }), one(2, { error: 'y' })], true), { level: 'error', text: 'Could not skip 2 tasks', detail: 'Task 1: x\nTask 2: y' });
});
