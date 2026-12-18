import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputOfMoment, momentAt, momentNote, momentOfInput, snoozeChoices, snoozeUntil, wall } from '../lib/snooze.js';

const zone = 'America/Chicago';
// Thursday, Dec 17, 2026, 10:07 AM in Chicago (16:07 UTC).
const thursday = new Date('2026-12-17T16:07:00Z');
const keys = (now) => snoozeChoices(now, zone).map((choice) => choice.key);

test('a moment is read as the clock in the person\'s zone', () => {
  assert.deepEqual(wall(thursday, zone), { day: '2026-12-17', hour: 10, minute: 7, weekday: 4 });
  assert.equal(momentAt('2026-12-17', 18, 0, zone).toISOString(), '2026-12-18T00:00:00.000Z');
  // After the clocks go forward (March 2027) the offset is different, and the same wall time is found.
  assert.equal(momentAt('2027-03-15', 9, 0, zone).toISOString(), '2027-03-15T14:00:00.000Z');
  assert.equal(momentOfInput('2026-12-20T18:30', zone).toISOString(), '2026-12-21T00:30:00.000Z');
  assert.equal(inputOfMoment(momentOfInput('2026-12-20T18:30', zone), zone), '2026-12-20T18:30');
  assert.equal(momentOfInput('tomorrow', zone), null);
});

test('a snooze offers the next hour, the evening, tomorrow morning, the weekend and next week', () => {
  const choices = snoozeChoices(thursday, zone);
  assert.deepEqual(choices.map((choice) => choice.key), ['hour', 'later', 'evening', 'tomorrow', 'weekend', 'week']);
  const when = Object.fromEntries(choices.map((choice) => [choice.key, choice.at.toISOString()]));
  assert.equal(when.hour, '2026-12-17T17:10:00.000Z'); // 11:10 AM, rounded up to five minutes
  assert.equal(when.later, '2026-12-17T19:10:00.000Z');
  assert.equal(when.evening, '2026-12-18T00:00:00.000Z');
  assert.equal(when.tomorrow, '2026-12-18T15:00:00.000Z');
  assert.equal(when.weekend, '2026-12-19T15:00:00.000Z'); // Saturday 9 AM
  assert.equal(when.week, '2026-12-21T15:00:00.000Z'); // Monday 9 AM
});

test('what cannot be offered is left out', () => {
  // 4:45 PM: the evening is too near. 9:30 PM: three hours leaves the day too.
  assert.deepEqual(keys(new Date('2026-12-17T22:45:00Z')), ['hour', 'later', 'tomorrow', 'weekend', 'week']);
  assert.deepEqual(keys(new Date('2026-12-18T03:30:00Z')), ['hour', 'tomorrow', 'weekend', 'week']);
  // Friday: the weekend is tomorrow, so only tomorrow offers it. Sunday: next week is tomorrow.
  assert.equal(keys(new Date('2026-12-18T16:00:00Z')).includes('weekend'), false);
  assert.equal(keys(new Date('2026-12-20T16:00:00Z')).includes('week'), false);
});

test('a snooze until a moment says its day where the person is', () => {
  assert.deepEqual(snoozeUntil(new Date('2026-12-18T00:00:00Z'), zone), { day: '2026-12-17', at: '2026-12-18T00:00:00.000Z' });
  assert.match(momentNote(new Date('2026-12-18T00:00:00Z'), thursday, zone), /^6:00 PM$/);
  assert.match(momentNote(new Date('2026-12-19T15:00:00Z'), thursday, zone), /^Sat,? 9:00 AM$/);
});
