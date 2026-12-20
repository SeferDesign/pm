import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guestNames, meetingNoteHref, wantsMeetingNote } from '../lib/meeting-events.js';

const now = Date.parse('2030-06-12T12:00:00Z');
const event = (extra = {}) => ({ title: 'Acme sync', all_day: false, start: '2030-06-12T15:00:00.000Z', end: '2030-06-12T15:30:00.000Z', attendees: [{ email: 'dana@acme.example', name: 'Dana Lee' }, { email: 'sam@example.com', name: null }], place: null, ...extra });

test('an event with guests, on now or within two days either way, wants a meeting note', () => {
  assert.equal(wantsMeetingNote(event(), now), true);
  assert.equal(wantsMeetingNote(event({ start: '2030-06-14T11:00:00.000Z', end: '2030-06-14T12:00:00.000Z' }), now), true);
  assert.equal(wantsMeetingNote(event({ start: '2030-06-14T13:00:00.000Z', end: '2030-06-14T14:00:00.000Z' }), now), false);
  assert.equal(wantsMeetingNote(event({ start: '2030-06-10T08:00:00.000Z', end: '2030-06-10T09:00:00.000Z' }), now), false);
  assert.equal(wantsMeetingNote(event({ start: '2030-06-10T11:00:00.000Z', end: '2030-06-10T13:00:00.000Z' }), now), true);
  // Nobody else on it, or an all-day event: no.
  assert.equal(wantsMeetingNote(event({ attendees: [] }), now), false);
  assert.equal(wantsMeetingNote(event({ all_day: true }), now), false);
});

test('the note starts from the event: its client and project, title, day and guests', () => {
  assert.deepEqual(guestNames(event()), ['Dana Lee', 'sam@example.com']);
  const href = meetingNoteHref(event({ place: { client: 'acme-co', project: 7, reason: 'A guest\'s email is at acme.example' } }), '2030-06-12');
  const query = new URL(href, 'https://pm.example').searchParams;
  assert.equal(href.startsWith('/workflows/meeting?'), true);
  assert.deepEqual(Object.fromEntries(query), { client: 'acme-co', project: '7', why: 'A guest\'s email is at acme.example', title: 'Acme sync', date: '2030-06-12', attendees: 'Dana Lee, sam@example.com' });
  assert.equal(new URL(meetingNoteHref(event(), '2030-06-12'), 'https://pm.example').searchParams.has('client'), false);
});
