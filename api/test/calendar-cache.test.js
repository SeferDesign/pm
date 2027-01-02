// Reading the calendars quickly: every calendar at once, a window of days kept per calendar, and one trip to Google for requests
// that ask at the same moment.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { clearEventCache } from '../src/planning/service.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
const event = (id, calendar, title, start, end) => ({ id, ical_uid: id, title, start: Date.parse(start), end: Date.parse(end), all_day: false, busy: true, free: false, calendar_id: calendar.google_id, calendar_name: calendar.name, color: null, pm: false, declined: false, video: null, attendees: [], description: null, location: null });

async function setup() {
  clearEventCache();
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const calls = [];
  let running = 0;
  let overlapped = false;
  const google = {
    ...realGoogle,
    listCalendarList: async () => ['work', 'home'].map((id) => ({ google_id: id, name: id, color: null, access_role: 'owner', is_primary: id === 'work', include_busy: true })),
    listEvents: async (token, calendar, { from, to }) => {
      calls.push({ calendar: calendar.google_id, from, to });
      running += 1;
      if (running > 1) overlapped = true;
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return [event(`${calendar.google_id}-1`, calendar, `${calendar.name} event`, '2030-06-12T15:00:00Z', '2030-06-12T16:00:00Z'), event(`${calendar.google_id}-2`, calendar, `${calendar.name} later`, '2030-06-20T15:00:00Z', '2030-06-20T16:00:00Z')];
    }
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const get = (url) => inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: 'Bearer t' } });
  await inject(app, { method: 'POST', url: '/v1/calendars/sync', headers: { authorization: 'Bearer t' } });
  return { store, calls, get, overlapped: () => overlapped };
}

test('the calendars are read at once, and a day then its neighbours come from what was already read', async () => {
  const { calls, get, overlapped } = await setup();
  const titles = async (day) => (await get(`/calendar/events?from=${day}&to=${day}`)).json().events.map((item) => item.title).sort();
  assert.deepEqual(await titles('2030-06-12'), ['home event', 'work event']);
  assert.equal(overlapped(), true, 'the two calendars were asked together, not one after the other');
  assert.equal(calls.length, 2);
  // The next days, and the ones before, are in the window already read: no more trips to Google, and each answers with its own events.
  assert.deepEqual(await titles('2030-06-13'), []);
  assert.deepEqual(await titles('2030-06-11'), []);
  assert.deepEqual(await titles('2030-06-20'), ['home later', 'work later']);
  assert.equal(calls.length, 2);
  // A day beyond the window is read again.
  assert.deepEqual(await titles('2030-07-20'), []);
  assert.equal(calls.length, 4);
});

test('requests that come at the same moment share one read, and a sync or a change of calendars starts afresh', async () => {
  const { calls, get } = await setup();
  const [events, again] = await Promise.all([get('/calendar/events?from=2030-06-12&to=2030-06-13'), get('/calendar/events?from=2030-06-12&to=2030-06-12')]);
  assert.equal(events.statusCode, 200);
  assert.equal(again.statusCode, 200);
  assert.equal(calls.length, 2, 'one read for each calendar, not one for each request');
  clearEventCache();
  await get('/calendar/events?from=2030-06-12&to=2030-06-12');
  assert.equal(calls.length, 4);
});

test('the list of plans says when each task is planned for, without reading the plan', async () => {
  const { store, calls, get } = await setup();
  const start = Date.parse('2030-06-12T15:00:00Z');
  await store.createPlan({ kind: 'day', start_date: '2030-06-12', end_date: '2030-06-12', blocks: [
    { id: 'a', task_id: 1, title: 'A', start: start + 3_600_000, end: start + 7_200_000 },
    { id: 'b', task_id: 2, title: 'Project', tasks: [{ id: 2, title: 'B' }, { id: 3, title: 'C' }], start, end: start + 3_600_000 },
    { id: 'c', task_id: 1, title: 'A', start: start + 10_800_000, end: start + 14_400_000 }
  ] });
  const listing = (await get('/plans?date=2030-06-12&kind=day')).json();
  assert.equal(listing.length, 1);
  assert.deepEqual(Object.keys(listing[0].task_times).sort(), ['1', '2', '3']);
  assert.equal(listing[0].task_times[2], listing[0].task_times[3]);
  assert.ok(listing[0].task_times[2] < listing[0].task_times[1], 'a task is at its earliest block');
  assert.match(listing[0].task_times[1], /^2030-06-12T\d\d:\d\d$/);
  assert.equal(calls.length, 0, 'the calendars were not read');
});

test('a page that only shows events gets what was read at once, even after it is no longer fresh, and the next read is fresh', async (context) => {
  context.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2030-06-12T12:00:00Z') });
  const { calls, get } = await setup();
  await get('/calendar/events?from=2030-06-12&to=2030-06-12');
  assert.equal(calls.length, 2);
  // Ten minutes on, it is past the two minutes it is fresh: the answer is still immediate, and Google is asked again behind it.
  mock.timers.tick(10 * 60_000);
  const events = await get('/calendar/events?from=2030-06-12&to=2030-06-12');
  assert.equal(events.json().events.length, 2);
  assert.equal(calls.length, 4, 'read again in the background');
  await new Promise((resolve) => setTimeout(resolve, 60));
  await get('/calendar/events?from=2030-06-12&to=2030-06-12');
  assert.equal(calls.length, 4, 'and the read that followed is what the next page gets');
  // Past an hour it is too old to show: the page waits for Google.
  mock.timers.tick(60 * 60_000);
  await get('/calendar/events?from=2030-06-12&to=2030-06-12');
  assert.equal(calls.length, 6);
});

test('one invitation on calendars of two Google accounts is listed once, under the account that owns the calendar', async () => {
  const { store } = await setup();
  await store.saveAccount({ provider: 'google', external_id: 'g2', login: 'second@example.com', token_encrypted: encryptToken('tok2', key), refresh_token_encrypted: encryptToken('ref2', key), token_expires_at: '2099-01-01 00:00:00' });
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google: {
    ...realGoogle,
    // The first account only reads the shared calendar; the second owns it.
    listCalendarList: async (token) => [{ google_id: 'shared', name: 'Shared', color: null, access_role: token === 'tok' ? 'reader' : 'owner', is_primary: false, include_busy: true }],
    listEvents: async (token, calendar) => [{ ...event('same', calendar, 'Standup', '2030-06-12T15:00:00Z', '2030-06-12T16:00:00Z'), ical_uid: 'one-invitation' }]
  } });
  const authed = { authorization: 'Bearer t' };
  await inject(app, { method: 'POST', url: '/v1/calendars/sync', headers: authed });
  clearEventCache();
  const { events } = (await inject(app, { method: 'GET', url: '/v1/calendar/events?from=2030-06-12&to=2030-06-12', headers: authed })).json();
  const standup = events.filter((item) => item.title === 'Standup');
  assert.equal(standup.length, 1);
  assert.equal(standup[0].account, 'second@example.com');
});
