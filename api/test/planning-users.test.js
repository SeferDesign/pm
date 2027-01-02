// SDC-51: every signed-in person has their own planner settings (work hours, calendars, AI instructions, the rest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { clearEventCache } from '../src/planning/service.js';
import { planningRequest } from '../src/planning/claude.js';
import { instantAt, toMinutes } from '../src/planning/time.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const tz = 'America/Chicago';
const DAY = '2030-06-12';
const at = (time) => instantAt(DAY, toMinutes(time), tz).getTime();
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
const event = (id, title, from, to, calendar_id) => ({ id, ical_uid: id, title, start: at(from), end: at(to), all_day: false, busy: true, calendar_id, calendar_name: calendar_id, color: null, pm: false });
const events = [event('e1', 'Work call', '10:00', '11:00', 'work'), event('e2', 'Family dinner prep', '15:00', '16:00', 'home')];

async function setup() {
  clearEventCache();
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', external_id: 'A-1', title: 'Fix the footer', state: 'active', estimate_minutes: 60 });
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  const google = {
    ...realGoogle,
    listCalendarList: async () => [
      { google_id: 'work', name: 'Work', color: '#0b8043', access_role: 'owner', is_primary: true, include_busy: true },
      { google_id: 'home', name: 'Home', color: '#aaa', access_role: 'owner', is_primary: false, include_busy: true }
    ],
    listEvents: async (token, calendar) => events.filter((item) => item.calendar_id === calendar.google_id)
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  const [shared, one, two] = [as('t'), as('user-key-1'), as('user-key-2')];
  await shared('PATCH', '/planning/settings', { timezone: tz });
  await shared('POST', '/calendars/sync');
  return { store, shared, one, two };
}

test('each person saves their own work hours and AI instructions; the others keep theirs', async () => {
  const { one, two, shared } = await setup();
  const first = (await one('PATCH', '/planning/settings', { work_start: '9:00', work_end: '5:30pm', preferences: 'Mornings are for deep work.' })).json();
  assert.deepEqual([first.work_start, first.work_end, first.preferences, first.personal], ['09:00', '17:30', 'Mornings are for deep work.', true]);
  assert.match(first.rules[0].text, /from 9 AM to 5:30 PM/);
  // The second person starts from the shared values and is not changed by the first.
  const second = (await two('GET', '/planning/settings')).json();
  assert.deepEqual([second.work_start, second.work_end, second.preferences, second.timezone], ['08:30', '16:30', '', tz]);
  await two('PATCH', '/planning/settings', { work_start: '7:00' });
  assert.equal((await one('GET', '/planning/settings')).json().work_start, '09:00');
  assert.equal((await two('GET', '/planning/settings')).json().work_start, '07:00');
  // A credential with no person behind it reads and writes the shared settings, which a person copies only until they save their own.
  const sharedSettings = (await shared('GET', '/planning/settings')).json();
  assert.deepEqual([sharedSettings.work_start, sharedSettings.personal], ['08:30', false]);
});

test('a person who has not saved settings follows the shared ones as they change', async () => {
  const { one, shared } = await setup();
  await shared('PATCH', '/planning/settings', { buffer_minutes: 20 });
  assert.equal((await one('GET', '/planning/settings')).json().buffer_minutes, 20);
  await one('PATCH', '/planning/settings', { buffer_minutes: 5 });
  await shared('PATCH', '/planning/settings', { buffer_minutes: 30 });
  assert.equal((await one('GET', '/planning/settings')).json().buffer_minutes, 5);
});

test('each person chooses which calendars count, and their plan uses their own choice', async () => {
  const { one, two, shared } = await setup();
  const titles = async (call) => (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json().days[0].events.map((item) => item.title);
  assert.deepEqual(await titles(one), ['Work call', 'Family dinner prep']);
  const home = (await one('GET', '/calendars')).json().calendars.find((calendar) => calendar.name === 'Home');
  assert.equal((await one('PATCH', `/calendars/${home.id}`, { include_busy: false })).json().include_busy, false);
  assert.deepEqual(await titles(one), ['Work call']);
  // Nobody else is affected, and the shared flag on the calendar itself is untouched.
  assert.deepEqual(await titles(two), ['Work call', 'Family dinner prep']);
  assert.equal((await two('GET', '/calendars')).json().calendars.find((calendar) => calendar.id === home.id).include_busy, true);
  assert.equal((await shared('GET', '/calendars')).json().calendars.find((calendar) => calendar.id === home.id).include_busy, true);
  assert.equal((await one('PATCH', '/calendars/999', { include_busy: false })).statusCode, 404);
  // Several calendars changed at once (the picker does this) are all kept.
  const all = (await one('GET', '/calendars')).json().calendars;
  await Promise.all(all.map((calendar) => one('PATCH', `/calendars/${calendar.id}`, { include_busy: false })));
  assert.ok((await one('GET', '/calendars')).json().calendars.every((calendar) => !calendar.include_busy));
});

test('a plan is made, shown and booked with its owner\'s settings, and kept to its owner', async () => {
  const { one, two, store } = await setup();
  await one('PATCH', '/planning/settings', { work_start: '9:00', work_end: '12:00', lunch_minutes: 0 });
  const plan = (await one('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(plan.settings.work_start, '09:00');
  assert.equal((await store.getPlan(plan.id)).user_id, 1);
  assert.equal((await one('GET', '/plans', undefined)).json().length, 1);
  // The other person plans the same day on their own hours, and does not replace the first person's proposal.
  const other = (await two('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(other.settings.work_start, '08:30');
  assert.deepEqual([(await one('GET', `/plans?date=${DAY}`)).json().length, (await two('GET', `/plans?date=${DAY}`)).json().length], [1, 1]);
  // Someone else reading it still sees it with its owner's hours.
  assert.equal((await two('GET', `/plans/${plan.id}`)).json().settings.work_start, '09:00');
});

test('the AI is told the person\'s own hours and instructions', async () => {
  const settings = { work_start: '09:00', work_end: '17:30', buffer_minutes: 10, min_block_minutes: 25, max_block_minutes: 120, max_focus_minutes: 360, default_task_minutes: 60, task_minutes_min: 30, task_minutes_max: 90, preferences: 'No meetings on Fridays.' };
  const request = planningRequest({ days: [{ day: DAY, events: [], slots: [] }], candidates: [], settings, zone: tz, now: at('08:00') });
  assert.match(request.prompt, /Working hours: 09:00 to 17:30/);
  assert.match(request.prompt, /own preferences: No meetings on Fridays\./);
});
