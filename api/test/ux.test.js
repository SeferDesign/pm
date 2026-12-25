// The additive fields and routes behind the web and Apple UX work: days off, recent plan notes, pinned projects, client pauses,
// undoing a wrap-up, and the filters on agent runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { clearEventCache } from '../src/planning/service.js';
import { capacityReport } from '../src/planning/capacity.js';
import { nextWorkday } from '../src/planning/wrapup.js';
import { loadPlanning, savePlanning } from '../src/planning/settings.js';
import { firstLine } from '../src/attention.js';
import { updateLine, withUpdate, withoutUpdate } from '../src/wrap-up.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost/connect' }, biz: {}, tokenKey: key, appUrl: 'https://pm.example.com' };
const api = (app) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t' }, ...(payload && { payload }) });

test('a holiday calendar\'s public holidays are days off, observances are not', async () => {
  clearEventCache();
  const holiday = { google_id: 'en.usa#holiday@group.v.calendar.google.com', name: 'Holidays', color: null, access_role: 'reader', is_primary: false, include_busy: false };
  const event = (title, day, next, description) => realGoogle.normalizeEvent({ id: title, summary: title, start: { date: day }, end: { date: next }, description }, holiday);
  const events = [event('Christmas Day', '2030-12-25', '2030-12-26', 'Public holiday'), event('Christmas Eve', '2030-12-24', '2030-12-25', 'Observance\nTo hide observances, ...')];
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'dana@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const google = { ...realGoogle, listCalendarList: async () => [holiday], listEvents: async () => events };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const call = api(app);
  await call('POST', '/calendars/sync');
  assert.deepEqual((await call('GET', '/calendar/days-off?from=2030-12-23&to=2030-12-27')).json().days, { '2030-12-25': 'Christmas Day' });
});

test('a holiday holds no work, and the next working day is after it', async () => {
  const settings = await loadPlanning(new MemoryStore(), null);
  const off = { '2030-12-25': 'Christmas Day' };
  const [day] = capacityReport({ tasks: [], settings, today: '2030-12-25', from: '2030-12-25', to: '2030-12-25', off }).days;
  assert.deepEqual([day.working, day.capacity_minutes, day.holiday], [false, 0, 'Christmas Day']);
  assert.equal(nextWorkday('2030-12-24', [1, 2, 3, 4, 5], off), '2030-12-26');
});

test('the recent plan notes are distinct, newest first', async () => {
  const store = new MemoryStore();
  for (const instruction of ['Invoices first', 'Short day', 'Invoices first', null]) await store.createPlan({ user_id: null, kind: 'day', start_date: '2030-01-01', end_date: '2030-01-01', instruction });
  const call = api(createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) }));
  assert.deepEqual((await call('GET', '/plans/notes')).json(), { notes: ['Invoices first', 'Short day'] });
});

test('pinned projects are a list of ids, replaced whole', async () => {
  const call = api(createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}) }));
  assert.deepEqual((await call('GET', '/preferences')).json().pinned_projects, []);
  assert.deepEqual((await call('PATCH', '/preferences', { pinned_projects: [3, 9, 3] })).json().pinned_projects, [3, 9]);
  assert.equal((await call('PATCH', '/preferences', { pinned_projects: ['3'] })).statusCode, 400);
});

test('a client\'s row says its open pause', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createClientPause({ client_id: client.id, kind: 'away', starts_on: '2030-01-01', ends_on: '2030-01-05', decisions: [] });
  const call = api(createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) }));
  assert.equal((await call('GET', '/clients?status=all')).json()[0].pause.ends_on, '2030-01-05');
});

test('undoing a skip puts the task back on the wrap-up list', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, source: 'github', scope: 'github:acme/site', external_id: 'acme/site#1', title: 'Fix', state: 'open', status: 'open', kind: 'issue', seen_at: 'a' });
  const call = api(createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) }));
  const [task] = (await call('GET', '/tasks')).json();
  assert.equal((await call('DELETE', `/tasks/${task.id}/wrap-up`)).statusCode, 404);
  await call('POST', `/tasks/${task.id}/wrap-up`, { skip: true });
  assert.deepEqual((await call('DELETE', `/tasks/${task.id}/wrap-up`)).json().wrap_up, null);
  assert.equal(await store.getWrapUp(task.id), null);
});

test('an undone wrap-up takes its line back out of the client\'s note', () => {
  const content = withUpdate(withUpdate('', updateLine('2030-01-01', 'Checkout is live')), updateLine('2030-01-02', 'Search is faster'));
  assert.equal(withoutUpdate(content, 'Search is faster').includes('Search'), false);
  assert.equal(withoutUpdate(content, 'Search is faster').includes('Checkout is live'), true);
  assert.equal(withoutUpdate(content, 'Nothing like it'), content);
});

test('a result line is the first words, without Markdown', () => {
  assert.equal(firstLine('\n## **Done**\nmore'), 'Done');
  assert.equal(firstLine('- See [the page](https://example.com)'), 'See the page');
  assert.equal(firstLine(''), null);
});

test('a timed out of office covering the working hours is a day off, a shorter one is not', async () => {
  clearEventCache();
  const own = { google_id: 'dana@example.com', name: 'Dana', color: null, access_role: 'owner', is_primary: true, include_busy: true };
  const away = (id, start, end) => realGoogle.normalizeEvent({ id, summary: 'Away', eventType: 'outOfOffice', start: { dateTime: start }, end: { dateTime: end } }, own);
  const events = [away('whole', '2030-06-10T00:00:00Z', '2030-06-11T23:59:00Z'), away('morning', '2030-06-12T00:00:00Z', '2030-06-12T11:00:00Z')];
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'dana@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const google = { ...realGoogle, listCalendarList: async () => [own], listEvents: async () => events };
  const call = api(createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google }));
  await call('POST', '/calendars/sync');
  await savePlanning(store, { timezone: 'UTC', work_start: '09:00', work_end: '17:00' }, null);
  assert.deepEqual(Object.keys((await call('GET', '/calendar/days-off?from=2030-06-10&to=2030-06-13')).json().days), ['2030-06-10', '2030-06-11']);
});

test('marking a finished task waiting reopens it first, and an undone wrap-up puts the wait back', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, source: 'pm', scope: 'pm:1', external_id: 'PM-1', title: 'Fix', state: 'open', status: 'To do', kind: 'issue', seen_at: 'a' });
  const call = api(createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) }));
  const [task] = (await call('GET', '/tasks')).json();
  await call('PATCH', `/tasks/${task.id}`, { status: 'done' });
  const marked = (await call('PATCH', `/tasks/${task.id}`, { status: 'waiting' })).json();
  assert.deepEqual([marked.state, marked.hold], ['open', 'waiting']);

  await call('POST', `/tasks/${task.id}/wrap-up`, { mark_done: true });
  const wait = { status: 'waiting', waiting_on: 'Sam', follow_up_on: '2030-01-05', waiting_since: '2020-01-01T00:00:00.000Z' };
  assert.equal((await call('DELETE', `/tasks/${task.id}/wrap-up`, { ...wait, follow_up_on: 'soon' })).statusCode, 400);
  const { task: back } = (await call('DELETE', `/tasks/${task.id}/wrap-up`, wait)).json();
  assert.deepEqual([back.state, back.hold, back.hold_note, back.follow_up_on, back.hold_since], ['open', 'waiting', 'Sam', '2030-01-05', wait.waiting_since]);
});
