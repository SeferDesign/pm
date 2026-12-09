import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayOf, formatLocal, instantAt, mondayOf, parseLocal, toMinutes } from '../src/planning/time.js';
import { defaultPlanning, normalizePlanning, planningZone } from '../src/planning/settings.js';
import { freeSlots, freeSlotsByDay, mergeIntervals } from '../src/planning/availability.js';

const tz = 'America/Chicago';
const at = (day, time) => instantAt(day, toMinutes(time), tz).getTime();
const range = (slots) => slots.map((slot) => `${formatLocal(slot.start, tz).slice(11)}-${formatLocal(slot.end, tz).slice(11)}`);

test('times in a zone: working hours are the same local time all year', () => {
  assert.equal(instantAt('2026-12-09', 510, tz).toISOString(), '2026-12-09T14:30:00.000Z'); // CST
  assert.equal(instantAt('2026-06-09', 510, tz).toISOString(), '2026-06-09T13:30:00.000Z'); // CDT
  assert.equal(dayOf('2026-12-10T02:00:00Z', tz), '2026-12-09');
  assert.equal(formatLocal(parseLocal('2026-12-09T09:15', tz), tz), '2026-12-09T09:15');
  assert.equal(parseLocal('tomorrow', tz), null);
  assert.deepEqual([mondayOf('2026-12-09'), mondayOf('2026-12-13'), addDays('2026-12-31', 1)], ['2026-12-07', '2026-12-07', '2027-01-01']);
});

test('settings start at 8:30 to 4:30 and every part can be changed, with sensible limits', () => {
  assert.deepEqual([defaultPlanning.work_start, defaultPlanning.work_end], ['08:30', '16:30']);
  const changed = normalizePlanning({ work_start: '9:00', work_end: '17:30', workdays: [1, 2, 3, 4], breaks: [{ label: 'Lunch', start: '12:00', end: '12:45' }], buffer_minutes: 5 });
  assert.deepEqual([changed.work_start, changed.work_end, changed.workdays, changed.breaks[0].label, changed.buffer_minutes], ['9:00', '17:30', [1, 2, 3, 4], 'Lunch', 5]);
  for (const bad of [{ work_start: '25:00' }, { work_end: '08:00' }, { workdays: [] }, { breaks: [{ start: '13:00', end: '12:00' }] }, { buffer_minutes: -1 }, { min_block_minutes: 200, max_block_minutes: 100 }, { timezone: 'Mars/Base' }]) {
    assert.throws(() => normalizePlanning(bad), (error) => error.status === 400, JSON.stringify(bad));
  }
  assert.equal(planningZone({ timezone: null }, { TZ: 'Europe/London' }), 'Europe/London');
  assert.equal(planningZone({ timezone: 'Asia/Tokyo' }, { TZ: 'Europe/London' }), 'Asia/Tokyo');
});

test('free time is the working day minus breaks and meetings, with room around the meetings', () => {
  const settings = normalizePlanning({ breaks: [{ label: 'Lunch', start: '12:00', end: '12:30' }], buffer_minutes: 10, min_block_minutes: 25 });
  const meeting = { start: at('2026-12-09', '10:00'), end: at('2026-12-09', '11:00') };
  assert.deepEqual(range(freeSlots('2026-12-09', settings, [meeting], tz)), ['08:30-09:50', '11:10-12:00', '12:30-16:30']);
  // Overlapping and touching events act as one, and a gap too short to use is not offered.
  const back = [{ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '10:00') }, { start: at('2026-12-09', '10:00'), end: at('2026-12-09', '11:30') }, { start: at('2026-12-09', '11:45'), end: at('2026-12-09', '16:00') }];
  // The two 20-minute gaps left (before 8:50 and after 4:10) are shorter than the shortest block, so none is offered.
  assert.deepEqual(freeSlots('2026-12-09', settings, back, tz), []);
  assert.deepEqual(range(freeSlots('2026-12-09', normalizePlanning({ breaks: settings.breaks, min_block_minutes: 15 }), back, tz)), ['08:30-08:50', '16:10-16:30']);
  assert.deepEqual(mergeIntervals([{ start: 5, end: 9 }, { start: 1, end: 3 }, { start: 3, end: 4 }, { start: 8, end: 12 }]), [{ start: 1, end: 4 }, { start: 5, end: 12 }]);
});

test('weekends have no time unless they are working days, and today starts after now', () => {
  const settings = normalizePlanning({});
  assert.deepEqual(freeSlots('2026-12-12', settings, [], tz), []); // a Saturday
  assert.equal(freeSlots('2026-12-12', normalizePlanning({ workdays: [1, 2, 3, 4, 5, 6] }), [], tz).length, 1);
  const now = at('2026-12-09', '10:07');
  assert.deepEqual(range(freeSlots('2026-12-09', settings, [], tz, { now })), ['10:15-16:30']);
  assert.deepEqual(freeSlots('2026-12-09', settings, [], tz, { now: at('2026-12-09', '16:20') }), []);
  const week = freeSlotsByDay(['2026-12-09', '2026-12-10'], settings, [{ start: at('2026-12-10', '08:00'), end: at('2026-12-10', '16:30') }], tz);
  assert.deepEqual(week.map((item) => [item.day, item.slots.length]), [['2026-12-09', 1], ['2026-12-10', 0]]);
});
