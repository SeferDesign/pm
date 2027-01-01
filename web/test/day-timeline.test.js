import test from 'node:test';
import assert from 'node:assert/strict';
import { aiItems, axisOf, cutAt, overnightList, ownItems, placed } from '../lib/day-timeline.js';

const date = '2026-12-14';

test('a running agent reaches now, and the axis ends after it', () => {
  const ai = aiItems(date, [{ key: 'a', state: 'running', start: '2026-12-14T07:30', end: null }], '2026-12-14T19:10');
  assert.deepEqual([ai[0].start, ai[0].end], [450, 1150]);
  assert.deepEqual(axisOf([], ai), { from: 540, to: 1200 });
  const [one] = placed(ai, { from: 420, to: 1200 });
  assert.ok(one.offset > 0 && one.size < 1);
});

test('your time is busy events and the plan, and two at once stack', () => {
  const own = ownItems(date, [{ key: 'c1', title: 'Call', days: [date], start_local: `${date}T10:00`, end_local: `${date}T11:00` }], [{ id: 2, title: 'Work', start_local: `${date}T10:30`, end_local: `${date}T11:30` }]);
  assert.deepEqual(placed(own, axisOf(own)).map((item) => item.lanes), [2, 2]);
});

test('the night is listed apart, and only your own time starts the day early', () => {
  const ai = aiItems(date, [
    { key: 'a', task_id: 1, state: 'ran', start: `${date}T01:00`, end: `${date}T03:00` },
    { key: 'b', task_id: 1, state: 'waiting', start: `${date}T04:00`, end: `${date}T05:00` },
    { key: 'c', task_id: 2, state: 'ran', start: `${date}T07:00`, end: `${date}T10:00` },
    { key: 'd', task_id: 3, state: 'scheduled', start: `${date}T09:00`, end: null }
  ]);
  assert.equal(axisOf([], ai).from, 540);
  assert.equal(axisOf([{ start: 450, end: 480 }], ai).from, 420);
  const { earlier, later } = cutAt(ai, 540);
  assert.deepEqual(later.map((item) => [item.key, item.start]), [['c', 540], ['d', 540]]);
  assert.deepEqual(overnightList([], earlier).map((item) => item.key), ['b']);
  assert.deepEqual(overnightList([{ id: 9, task_id: 1, title: 'Queued', status: 'ready' }], earlier).map((item) => item.key), ['r9']);
});
