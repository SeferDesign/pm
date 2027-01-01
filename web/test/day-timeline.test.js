import test from 'node:test';
import assert from 'node:assert/strict';
import { aiItems, axisOf, ownItems, placed } from '../lib/day-timeline.js';

const date = '2026-12-14';

test('a running agent reaches now, and the axis holds everything', () => {
  const ai = aiItems(date, [{ key: 'a', state: 'running', start: '2026-12-14T07:30', end: null }], '2026-12-14T19:10');
  assert.deepEqual([ai[0].start, ai[0].end], [450, 1150]);
  assert.deepEqual(axisOf(ai), { from: 420, to: 1200 });
  const [one] = placed(ai, { from: 420, to: 1200 });
  assert.ok(one.offset > 0 && one.size < 1);
});

test('your time is busy events and the plan, and two at once stack', () => {
  const own = ownItems(date, [{ key: 'c1', title: 'Call', days: [date], start_local: `${date}T10:00`, end_local: `${date}T11:00` }], [{ id: 2, title: 'Work', start_local: `${date}T10:30`, end_local: `${date}T11:30` }]);
  assert.deepEqual(placed(own, axisOf(own)).map((item) => item.lanes), [2, 2]);
});
