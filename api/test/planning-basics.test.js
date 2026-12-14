import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, dayOf, formatLocal, instantAt, mondayOf, parseLocal, toMinutes } from '../src/planning/time.js';
import { defaultPlanning, normalizePlanning, planningZone } from '../src/planning/settings.js';
import { dayTime, freeSlots, freeSlotsByDay, isLunch, mergeIntervals } from '../src/planning/availability.js';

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
  assert.deepEqual([changed.work_start, changed.work_end, changed.workdays, changed.breaks[0].label, changed.buffer_minutes], ['09:00', '17:30', [1, 2, 3, 4], 'Lunch', 5]);
  for (const bad of [{ work_start: '25:00' }, { work_end: '08:00' }, { workdays: [] }, { breaks: [{ start: '13:00', end: '12:00' }] }, { buffer_minutes: -1 }, { min_block_minutes: 200, max_block_minutes: 100 }, { timezone: 'Mars/Base' }]) {
    assert.throws(() => normalizePlanning(bad), (error) => error.status === 400, JSON.stringify(bad));
  }
  assert.equal(planningZone({ timezone: null }, { TZ: 'Europe/London' }), 'Europe/London');
  assert.equal(planningZone({ timezone: 'Asia/Tokyo' }, { TZ: 'Europe/London' }), 'Asia/Tokyo');
});

test('showing free time on Today is on unless turned off', () => {
  assert.equal(defaultPlanning.show_free_time, true);
  assert.equal(normalizePlanning({}).show_free_time, true);
  assert.equal(normalizePlanning({ show_free_time: false }).show_free_time, false);
  assert.equal(normalizePlanning({ show_free_time: undefined }).show_free_time, true);
});

test('free time is the working day minus breaks and meetings, with room around the meetings', () => {
  const settings = normalizePlanning({ breaks: [{ label: 'Lunch', start: '12:00', end: '12:30' }], buffer_minutes: 10, min_block_minutes: 25, lunch_minutes: 0 });
  const meeting = { start: at('2026-12-09', '10:00'), end: at('2026-12-09', '11:00') };
  assert.deepEqual(range(freeSlots('2026-12-09', settings, [meeting], tz)), ['08:30-09:50', '11:10-12:00', '12:30-16:30']);
  // Overlapping and touching events act as one, and a gap too short to use is not offered.
  const back = [{ start: at('2026-12-09', '09:00'), end: at('2026-12-09', '10:00') }, { start: at('2026-12-09', '10:00'), end: at('2026-12-09', '11:30') }, { start: at('2026-12-09', '11:45'), end: at('2026-12-09', '16:00') }];
  // The two 20-minute gaps left (before 8:50 and after 4:10) are shorter than the shortest block, so none is offered.
  assert.deepEqual(freeSlots('2026-12-09', settings, back, tz), []);
  assert.deepEqual(range(freeSlots('2026-12-09', normalizePlanning({ breaks: settings.breaks, min_block_minutes: 15, lunch_minutes: 0 }), back, tz)), ['08:30-08:50', '16:10-16:30']);
  assert.deepEqual(mergeIntervals([{ start: 5, end: 9 }, { start: 1, end: 3 }, { start: 3, end: 4 }, { start: 8, end: 12 }]), [{ start: 1, end: 4 }, { start: 5, end: 12 }]);
});

test('weekends have no time unless they are working days, and today starts after now', () => {
  const settings = normalizePlanning({ lunch_minutes: 0 });
  assert.deepEqual(freeSlots('2026-12-12', settings, [], tz), []); // a Saturday
  assert.equal(freeSlots('2026-12-12', normalizePlanning({ workdays: [1, 2, 3, 4, 5, 6], lunch_minutes: 0 }), [], tz).length, 1);
  const now = at('2026-12-09', '10:07');
  assert.deepEqual(range(freeSlots('2026-12-09', settings, [], tz, { now })), ['10:15-16:30']);
  assert.deepEqual(freeSlots('2026-12-09', settings, [], tz, { now: at('2026-12-09', '16:20') }), []);
  const week = freeSlotsByDay(['2026-12-09', '2026-12-10'], settings, [{ start: at('2026-12-10', '08:00'), end: at('2026-12-10', '16:30') }], tz);
  assert.deepEqual(week.map((item) => [item.day, item.slots.length]), [['2026-12-09', 1], ['2026-12-10', 0]]);
});

test('a day with no lunch keeps 30 minutes clear in the middle of 10 to 2, wherever the calendar leaves room', () => {
  const settings = normalizePlanning({});
  assert.deepEqual([settings.lunch_minutes, settings.lunch_start, settings.lunch_end], [30, '10:00', '14:00']);
  const empty = dayTime('2026-12-09', settings, [], tz);
  assert.equal(range([empty.lunch])[0], '12:00-12:30');
  assert.deepEqual(range(empty.slots), ['08:30-12:00', '12:30-16:30']);
  // A meeting over noon moves lunch to the nearest gap in the window; the time is kept clear, not given to work.
  const noon = [{ start: at('2026-12-09', '11:30'), end: at('2026-12-09', '12:30') }];
  assert.equal(range([dayTime('2026-12-09', settings, noon, tz).lunch])[0], '12:40-13:10');
  // A day that already has lunch, or has no 30 minutes free between 10 and 2, keeps nothing clear.
  assert.equal(dayTime('2026-12-09', settings, [], tz, { hasLunch: true }).lunch, null);
  assert.deepEqual(range(dayTime('2026-12-09', settings, [], tz, { hasLunch: true }).slots), ['08:30-16:30']);
  const packed = [{ start: at('2026-12-09', '09:50'), end: at('2026-12-09', '14:10') }];
  assert.equal(dayTime('2026-12-09', settings, packed, tz).lunch, null);
  // After lunch time has passed there is nothing to keep clear; it can be turned off or moved.
  assert.equal(dayTime('2026-12-09', settings, [], tz, { now: at('2026-12-09', '13:50') }).lunch, null);
  assert.equal(dayTime('2026-12-09', normalizePlanning({ lunch_minutes: 0 }), [], tz).lunch, null);
  assert.equal(range([dayTime('2026-12-09', normalizePlanning({ lunch_minutes: 45, lunch_start: '11:00', lunch_end: '13:00' }), [], tz).lunch])[0], '12:00-12:45');
  assert.deepEqual(freeSlotsByDay(['2026-12-09', '2026-12-10'], settings, [], tz, { hasLunch: (day) => day === '2026-12-10' }).map((item) => Boolean(item.lunch)), [true, false]);
  for (const bad of [{ lunch_minutes: -1 }, { lunch_minutes: 90, lunch_start: '12:00', lunch_end: '13:00' }, { lunch_start: 'noon' }]) {
    assert.throws(() => normalizePlanning(bad), (error) => error.status === 400, JSON.stringify(bad));
  }
  assert.deepEqual(['Lunch with Sam', 'team LUNCH', 'Brunch'].map(isLunch), [true, true, false]);
});

test('times are read however they are written, and stored as HH:MM', async () => {
  const { canonicalTime, clockLabel, localeOf } = await import('../src/planning/time.js');
  assert.deepEqual(['8:50pm', '8:50 PM', '20:50', '8pm', '12am', '12:15 pm'].map(canonicalTime), ['20:50', '20:50', '20:50', '20:00', '00:00', '12:15']);
  assert.deepEqual(['8', '25:00', '13pm', 'noon', ''].map(canonicalTime), [null, null, null, null, null]);
  const settings = normalizePlanning({ work_start: '8:30am', work_end: '4:30pm', breaks: [{ label: 'Lunch', start: '12pm', end: '12:45pm' }], lunch_start: '10am', lunch_end: '2pm' });
  assert.deepEqual([settings.work_start, settings.work_end, settings.breaks[0].start, settings.breaks[0].end, settings.lunch_start, settings.lunch_end], ['08:30', '16:30', '12:00', '12:45', '10:00', '14:00']);
  assert.equal(clockLabel('20:50', 'en-US'), '8:50 PM');
  assert.equal(clockLabel('09:00', 'en-US'), '9 AM');
  assert.equal(clockLabel('20:50', 'en-GB'), '20:50');
  assert.equal(localeOf('en-AU,en;q=0.9'), 'en-AU');
  assert.equal(localeOf(undefined), 'en-US');
});

test('times the AI wrote into a sentence are shown in the reader\'s own format, and dates are left alone', async () => {
  const { localizeTimes } = await import('../src/planning/time.js');
  assert.equal(localizeTimes("It's already 21:47, so only 1 hour 13 minutes are left before 23:00.", 'en-US'), "It's already 9:47 PM, so only 1 hour 13 minutes are left before 11 PM.");
  assert.equal(localizeTimes('Free from 08:30 to 12:00', 'en-GB'), 'Free from 8:30 to 12:00');
  assert.equal(localizeTimes('Planned for 2026-12-09T09:30 and 10:15:30, ratio 3:1', 'en-US'), 'Planned for 2026-12-09T09:30 and 10:15:30, ratio 3:1');
  assert.equal(localizeTimes("It's already 9:47 PM, then 11 PM", 'en-US'), "It's already 9:47 PM, then 11 PM");
  assert.equal(localizeTimes(null), null);
});
