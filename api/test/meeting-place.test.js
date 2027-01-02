// The client an event is probably for, and who was there, prefilled when a note or recording is started from a calendar event.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { clearEventCache } from '../src/planning/service.js';
import { placeFor } from '../src/meeting-place.js';
import { attendeeNames, meetingNote } from '../src/pm-notes.js';
import { MemoryStore } from '../test-support/memory-store.js';

const clients = [{ slug: 'acme-co', name: 'Acme Co', status: 'active' }, { slug: 'harbor-pine', name: 'Harbor & Pine Co.', status: 'active' }, { slug: 'old', name: 'Old Client', status: 'done' }];
const projects = [{ id: 7, name: 'Online shop', client_slug: 'harbor-pine' }, { id: 8, name: 'Brand site', client_slug: 'harbor-pine' }];

test('an event is matched to the client named in its title, its invitation or its guests\' email domains', () => {
  assert.deepEqual(placeFor({ title: 'Acme Co weekly sync' }, clients, projects), { client: 'acme-co', project: null, reason: '“Acme Co” is in the title' });
  // The invitation's text alone is too weak a sign; with a guest at the client's domain it is the domain that counts.
  assert.equal(placeFor({ title: 'Sync', description: 'Notes for Harbor & Pine Co.' }, clients, projects), null);
  assert.equal(placeFor({ title: 'Sync', description: 'Notes for Harbor & Pine Co.', attendees: [{ email: 'jo@harbor.example' }] }, clients, projects).client, 'harbor-pine');
  assert.equal(placeFor({ title: 'Call', attendees: [{ email: 'dana@acme.example' }] }, clients, projects).client, 'acme-co');
  assert.equal(placeFor({ title: 'Call', attendees: [{ email: 'dana@gmail.com' }] }, clients, projects), null);
  // A project named in the title is picked with its client; two projects named is no project.
  assert.deepEqual(placeFor({ title: 'Harbor & Pine Co.: online shop launch' }, clients, projects), { client: 'harbor-pine', project: 7, reason: '“Harbor & Pine Co.” is in the title; “Online shop” is in the title' });
  assert.equal(placeFor({ title: 'Harbor & Pine Co.: online shop and brand site' }, clients, projects).project, null);
  // Two clients as likely as each other, a client that is done, and a name too short to mean anything say nothing.
  assert.equal(placeFor({ title: 'Acme Co and Harbor & Pine Co.' }, clients, projects), null);
  assert.equal(placeFor({ title: 'Old Client review' }, clients, projects), null);
  assert.equal(placeFor({ title: 'Lunch' }, clients, projects), null);
});

test('the attendees line has each person once, by name or else address, on one line', () => {
  assert.deepEqual(attendeeNames([{ name: 'Dana Lee', email: 'dana@acme.example' }, { email: 'sam@example.com' }, 'dana lee', '  ', { name: 'Roe, Pat\n**x**' }, null]), ['Dana Lee', 'sam@example.com', 'Roe Pat x']);
  assert.equal(attendeeNames('nope').length, 0);
  const note = meetingNote({ date: '2030-06-10', client: { name: 'Acme Co' }, attendees: [{ name: 'Dana Lee' }, { email: 'sam@example.com' }] });
  assert.match(note.content, /^\*\*Attendees:\*\* Dana Lee, sam@example\.com$/m);
  assert.match(meetingNote({ date: '2030-06-10', client: { name: 'Acme Co' } }).content, /^\*\*Attendees:\*\* $/m);
});

test('a meeting note is started with the people who were on the event, and the events say which client they are probably for', async () => {
  clearEventCache();
  const store = new MemoryStore();
  const key = 'test-key';
  const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
  await store.createClient({ slug: 'acme-co', name: 'Acme Co' });
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const make = (id, title, extra = {}) => ({ id, ical_uid: id, title, start: Date.parse('2030-06-12T15:00:00Z'), end: Date.parse('2030-06-12T15:30:00Z'), all_day: false, busy: true, free: false, calendar_id: 'work', calendar_name: 'Work', color: null, pm: false, declined: false, video: null, attendees: [], description: null, location: null, ...extra });
  const events = [make('a', 'Acme Co sync', { attendees: [{ email: 'dana@acme.example', name: 'Dana Lee' }] }), make('b', 'Acme Co alone')];
  const google = { ...realGoogle, listCalendarList: async () => [{ google_id: 'work', name: 'Work', color: '#0b8043', access_role: 'owner', is_primary: true, include_busy: true }], listEvents: async () => events };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t' }, payload });
  await call('POST', '/calendars/sync');
  const found = (await call('GET', '/calendar/events?from=2030-06-12&to=2030-06-12')).json().events;
  assert.deepEqual(found.map((event) => [event.title, event.place?.client ?? null]), [['Acme Co sync', 'acme-co'], ['Acme Co alone', null]]);

  const made = await call('POST', '/workflows/meeting', { client: 'acme-co', title: 'Acme Co sync', date: '2030-06-12', attendees: found[0].attendees });
  assert.equal(made.statusCode, 201);
  assert.match(made.json().content, /^\*\*Attendees:\*\* Dana Lee$/m);
});
