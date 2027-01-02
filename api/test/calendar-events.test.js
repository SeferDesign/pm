// SDC-85: the events Upcoming shows beside tasks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { clearEventCache } from '../src/planning/service.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };

test('GET /calendar/events lists the events of the calendars that count, by the days they fall on', async () => {
  clearEventCache();
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const make = (id, title, start, end, extra = {}) => ({ id, ical_uid: id, title, start: Date.parse(start), end: Date.parse(end), all_day: false, busy: true, free: false, calendar_id: 'work', calendar_name: 'Work', color: '#0b8043', pm: false, declined: false, video: null, attendees: [], description: null, location: null, ...extra });
  const events = [
    make('sync', 'Acme sync', '2030-06-12T15:00:00Z', '2030-06-12T15:30:00Z', { video: { url: 'https://meet.google.com/x', provider: 'Google Meet' }, description: 'Agenda: roadmap', attendees: [{ email: 'sam@example.com', name: 'Sam' }] }),
    make('page', 'Planning', '2030-06-12T13:00:00Z', '2030-06-12T14:00:00Z', { location: 'https://app.clickup.com/9000/v/dc/abc' }),
    make('holiday', 'Offsite', '2030-06-13T00:00:00Z', '2030-06-15T00:00:00Z', { all_day: true, busy: false }),
    make('night', 'Release', '2030-06-12T23:00:00Z', '2030-06-13T02:00:00Z'),
    make('declined', 'Skipped', '2030-06-12T16:00:00Z', '2030-06-12T17:00:00Z', { declined: true }),
    make('mine', 'Block', '2030-06-12T18:00:00Z', '2030-06-12T19:00:00Z', { pm: true }),
    make('free', 'Heads down', '2030-06-12T20:00:00Z', '2030-06-12T21:00:00Z', { free: true, busy: false })
  ];
  const google = { ...realGoogle, listCalendarList: async () => [{ google_id: 'work', name: 'Work', color: '#0b8043', access_role: 'owner', is_primary: true, include_busy: true }], listEvents: async () => events };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const get = (url) => inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: 'Bearer t' } });
  await inject(app, { method: 'POST', url: '/v1/calendars/sync', headers: { authorization: 'Bearer t' } });

  const found = (await get('/calendar/events?from=2030-06-12&to=2030-06-14')).json();
  assert.deepEqual(found.events.map((event) => [event.title, event.days]), [
    ['Planning', ['2030-06-12']], ['Acme sync', ['2030-06-12']], ['Heads down', ['2030-06-12']], ['Release', ['2030-06-12', '2030-06-13']], ['Offsite', ['2030-06-13', '2030-06-14']]
  ]);
  // A location that is a link but not a video service is still opened by Join; a place is not a link.
  assert.equal(found.events[0].video_url, 'https://app.clickup.com/9000/v/dc/abc');
  const sync = found.events[1];
  assert.deepEqual([sync.video_url, sync.calendar, sync.color, sync.all_day], ['https://meet.google.com/x', 'Work', '#0b8043', false]);
  // The details pane shows the invitation's text and guests.
  assert.deepEqual([sync.description, sync.attendees, found.events[0].description, found.events[0].attendees], ['Agenda: roadmap', [{ email: 'sam@example.com', name: 'Sam' }], null, []]);
  assert.match(sync.start_local, /^2030-06-12T\d\d:\d\d$/);
  assert.deepEqual([found.events[4].all_day, found.events[4].start_local, found.events[4].end_local], [true, '2030-06-13', '2030-06-14']);
  assert.equal(found.events[2].free, true);

  // Days outside the range are left out of an event's days, and an event wholly outside it is not listed.
  assert.deepEqual((await get('/calendar/events?from=2030-06-14&to=2030-06-14')).json().events.map((event) => [event.title, event.days]), [['Offsite', ['2030-06-14']]]);
  assert.equal((await get('/calendar/events?from=2030-06-14')).statusCode, 400);
  assert.equal((await get('/calendar/events?from=2030-06-14&to=2030-06-12')).statusCode, 400);
  assert.equal((await get('/calendar/events?from=2030-01-01&to=2030-12-31')).statusCode, 400);
  // The list asks for 45 days back and 90 ahead: 136 days in all.
  assert.equal((await get('/calendar/events?from=2030-05-01&to=2030-09-13')).statusCode, 200);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/calendar/events?from=2030-06-12&to=2030-06-14' })).statusCode, 401);
});

test('GET /calendar/completed lists the tasks finished on each day, not the ones closed as not planned or pull requests', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const get = (url) => inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: 'Bearer t' } });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const make = (title, extra) => store.upsertTask({ client_id: client.id, source: 'github', scope: 'github:acme/site', external_id: `acme/site#${title}`, title, state: 'done', status: 'closed', kind: 'issue', seen_at: 'a', ...extra });
  await make('a', { completed_at: '2030-06-12T09:00:00.000Z' });
  await make('b', { completed_at: '2030-06-12T15:00:00.000Z' });
  await make('c', { completed_at: '2030-06-13T01:00:00.000Z' });
  await make('d', { completed_at: '2030-06-12T10:00:00.000Z', outcome: 'not_planned' });
  await make('e', { completed_at: '2030-06-12T10:00:00.000Z', kind: 'pr' });
  await make('f', { completed_at: '2030-06-01T10:00:00.000Z' });
  await make('g', { state: 'open', status: 'open', completed_at: null });
  const found = (await get('/calendar/completed?from=2030-06-10&to=2030-06-14')).json();
  assert.deepEqual(Object.fromEntries(Object.entries(found.days).map(([day, tasks]) => [day, tasks.map((task) => task.title).sort()])), { '2030-06-12': ['a', 'b'], '2030-06-13': ['c'] });
  assert.equal((await get('/calendar/completed?from=2030-06-10')).statusCode, 400);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/calendar/completed?from=2030-06-10&to=2030-06-14' })).statusCode, 401);
});
