import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, clock12, dayLabel, duration, following, minutesOfLocal, previous, toClock } from '../lib/plan.js';
import { mondayOf } from '../lib/schedule.js';

test('times and days read the way a person says them', () => {
  assert.deepEqual([clock12('09:30'), clock12('2026-12-09T13:00'), clock12('00:15'), clock12('12:00')], ['9:30 AM', '1 PM', '12:15 AM', '12 PM']);
  assert.equal(dayLabel('2026-12-09'), 'Wed, Dec 9');
  assert.deepEqual([duration(45), duration(60), duration(90), duration(125)], ['45m', '1h', '1h 30m', '2h 5m']);
  assert.deepEqual([minutesOfLocal('2026-12-09T09:30'), toClock(570)], [570, '09:30']);
  assert.deepEqual([previous('2026-12-09', 'day'), following('2026-12-09', 'week'), mondayOf('2026-12-09')], ['2026-12-08', '2026-12-16', '2026-12-07']);
});

test('edits move and resize blocks, and removed ones disappear', () => {
  const blocks = [
    { id: 'a', start_local: '2026-12-09T09:00', end_local: '2026-12-09T09:45', minutes: 45 },
    { id: 'b', start_local: '2026-12-09T10:00', end_local: '2026-12-09T11:00', minutes: 60 },
    { id: 'c', start_local: '2026-12-09T13:00', end_local: '2026-12-09T14:00', minutes: 60 }
  ];
  const edited = applyEdits(blocks, { a: { start: '09:30', minutes: 30 }, b: { removed: true } });
  assert.deepEqual(edited.map((block) => [block.id, block.start_local.slice(11), block.end_local.slice(11), block.minutes]), [['a', '09:30', '10:00', 30], ['c', '13:00', '14:00', 60]]);
  assert.equal(applyEdits(blocks, {}).length, 3);
});
