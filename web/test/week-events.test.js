import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventsOnDay } from '../lib/week-events.js';
import { halfHourText } from '../lib/format.js';

const event = (key, start, days, fields = {}) => ({ key, title: key, all_day: false, start_local: start, days, ...fields });

test('a day of the week calendar lists all-day events first, then what carries over, then the rest by start', () => {
  const events = [
    event('lunch', '2026-12-14T12:00', ['2026-12-14']),
    event('standup', '2026-12-14T09:00', ['2026-12-14']),
    event('offsite', '2026-12-14T00:00', ['2026-12-14', '2026-12-15'], { all_day: true }),
    event('overnight', '2026-12-13T22:00', ['2026-12-13', '2026-12-14']),
    event('elsewhere', '2026-12-15T10:00', ['2026-12-15'])
  ];
  assert.deepEqual(eventsOnDay(events, '2026-12-14').map((item) => [item.key, item.time]),
    [['offsite', 'All day'], ['overnight', 'Continues'], ['standup', '09:00'], ['lunch', '12:00']]);
  assert.deepEqual(eventsOnDay(events, '2026-12-16'), []);
  assert.deepEqual(eventsOnDay(undefined, '2026-12-14'), []);
});

test('the retainer ring rounds time to the nearest half hour', () => {
  assert.deepEqual([0, 10, 14, 15, 44, 45, 257, 600, 615, null].map(halfHourText), ['0h', '0h', '0h', '0.5h', '0.5h', '1h', '4.5h', '10h', '10.5h', '0h']);
});
