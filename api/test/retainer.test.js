import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { periodOf, retainerPace } from '../src/retainer.js';
import { retainerWarning, sortRetainers } from '../src/retainers.js';
import { createNotifier } from '../src/notifications/service.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { encryptToken } from '../src/accounts.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const oauth = { github: {}, clickup: {}, linear: {}, tokenKey: key, appUrl: 'https://pm.localhost', biz: { webUrl: 'https://biz.localhost', apiUrl: 'http://biz.test' } };

test('a period is the week, month or quarter that holds the day', () => {
  assert.deepEqual(periodOf('weekly', '2026-12-09'), { start: '2026-12-07', end: '2026-12-13' });
  assert.deepEqual(periodOf('monthly', '2026-12-09'), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(periodOf('monthly', '2028-02-10'), { start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(periodOf('quarterly', '2026-11-30'), { start: '2026-10-01', end: '2026-12-31' });
  assert.deepEqual(periodOf('quarterly', '2026-01-01'), { start: '2026-01-01', end: '2026-03-31' });
});

test('pace compares the share of the retainer used with the share of the working days gone', () => {
  // Weekly, Wednesday evening: 3 of 5 working days gone, so 60% of 20h (12h) is where it should be.
  const week = (usedMinutes) => retainerPace({ retainerHours: 20, period: 'weekly', usedMinutes, today: '2026-12-09' });
  const onTrack = week(12 * 60);
  assert.deepEqual([onTrack.pace, onTrack.percent, onTrack.elapsed_percent, onTrack.expected_minutes, onTrack.projected_minutes], ['on_track', 60, 60, 720, 1200]);
  assert.equal(week(15 * 60).pace, 'ahead');
  assert.equal(week(8 * 60).pace, 'behind');
  // Within 10 points of the retainer either way is on track.
  assert.equal(week(13.9 * 60).pace, 'on_track');
  const ahead = week(18 * 60);
  assert.equal(ahead.projected_minutes, 1800);
  assert.match(ahead.message, /^Ahead of pace: 18h used of 20h \(90%\) with 60% of the week gone, heading for 30h, 10h over the 20h retainer\.$/);
  assert.equal(week(25 * 60).over, true);
  // On Saturday the week's working days are all gone; time counts in working days, not calendar days.
  assert.equal(retainerPace({ retainerHours: 10, period: 'weekly', usedMinutes: 600, today: '2026-12-12' }).elapsed_percent, 100);
  // A month's first day is one working day of 23; nothing used yet is behind, but only just.
  const first = retainerPace({ retainerHours: 23, period: 'monthly', usedMinutes: 0, today: '2026-12-01' });
  assert.deepEqual([first.elapsed_percent, first.pace, first.projected_minutes], [4, 'on_track', 0]);
});

function fakeBiz(entries) {
  const calls = [];
  const fetch = async (url) => {
    const parsed = new URL(url);
    calls.push(parsed.pathname + parsed.search);
    if (parsed.pathname !== '/v1/time-entries') throw new Error(`unexpected ${parsed.pathname}`);
    const query = parsed.searchParams;
    const found = entries.filter((entry) => String(entry.client_id) === query.get('client_id') && !entry.invoice_id && entry.date >= query.get('from') && entry.date <= query.get('to') && (query.get('billable') !== 'true' || entry.billable));
    return { ok: true, status: 200, json: async () => ({ items: found.slice(0, 1), total: found.length, total_minutes: found.reduce((sum, entry) => sum + entry.minutes, 0), page: 1, pageSize: 1 }) };
  };
  return { fetch, calls };
}

async function setup({ connect = true, tie = true, entries = [] } = {}) {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme Co', retainer_hours: 20, retainer_period: 'weekly', ...(tie ? { biz_client_id: '7' } : {}) });
  if (connect) await store.saveAccount({ provider: 'biz', external_id: '42', login: 'me@example.com', token_encrypted: encryptToken('sbo_1', key), refresh_token_encrypted: encryptToken('sbr_1', key), token_expires_at: '2099-01-01 00:00:00' });
  const biz = fakeBiz(entries);
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch: biz.fetch });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  await call('PATCH', '/planning/settings', { timezone: 'UTC', workdays: [0, 1, 2, 3, 4, 5, 6] });
  return { store, call, biz };
}

test('a client takes retainer hours and a period, validated, and clears the hours with null', async () => {
  const { call } = await setup();
  assert.deepEqual([(await call('PATCH', '/clients/acme', { retainer_hours: '12.5', retainer_period: 'quarterly' })).json()].map((client) => [client.retainer_hours, client.retainer_period])[0], [12.5, 'quarterly']);
  for (const bad of [{ retainer_hours: 0 }, { retainer_hours: -3 }, { retainer_hours: 'lots' }, { retainer_period: 'daily' }]) assert.equal((await call('PATCH', '/clients/acme', bad)).statusCode, 400, JSON.stringify(bad));
  assert.equal((await call('PATCH', '/clients/acme', { retainer_hours: null })).json().retainer_hours, null);
  assert.equal((await call('PATCH', '/clients/acme', { retainer_hours: '' })).json().retainer_hours, null);
});

test('the retainer reads the unarchived time this period from Biz and says how it stands', async () => {
  const today = dayOf(Date.now(), 'UTC');
  const monday = periodOf('weekly', today).start;
  const { call, biz } = await setup({ entries: [
    { client_id: 7, date: monday, minutes: 300, billable: true },
    { client_id: 7, date: monday, minutes: 60, billable: false },
    { client_id: 7, date: today, minutes: 120, billable: true },
    // Archived on an invoice, last week, and another client's: none of them count.
    { client_id: 7, date: monday, minutes: 600, billable: true, invoice_id: 3 },
    { client_id: 7, date: addDays(monday, -7), minutes: 500, billable: true },
    { client_id: 8, date: monday, minutes: 900, billable: true }
  ] });
  const found = (await call('GET', '/clients/acme/retainer')).json();
  assert.deepEqual([found.configured, found.available, found.hours, found.period], [true, true, 20, 'weekly']);
  assert.deepEqual([found.used_minutes, found.billable_minutes, found.entries], [480, 420, 3]);
  assert.deepEqual([found.period_start, found.period_end, found.retainer_minutes, found.percent], [monday, addDays(monday, 6), 1200, 40]);
  assert.ok(['ahead', 'on_track', 'behind'].includes(found.pace) && found.message.includes('8h used of 20h (40%)'));
  // What Biz was asked: this client's open entries in the period, a page of one for its totals, nothing written.
  assert.ok(biz.calls.every((path) => path.includes('client_id=7') && path.includes('archived=false') && path.includes(`from=${monday}`)), biz.calls.join('\n'));
});

test('the client summary carries the retainer line when Biz can be read, and goes without it when not', async () => {
  const today = dayOf(Date.now(), 'UTC');
  const monday = periodOf('weekly', today).start;
  const { call } = await setup({ entries: [{ client_id: 7, date: monday, minutes: 300, billable: true }] });
  const read = (await call('GET', '/clients/acme/summary')).json();
  assert.match(read.markdown, /\nHours: 5h of 20h used this week, (on track|ahead of pace|behind pace)\n/);
  assert.deepEqual([read.retainer.used_minutes, read.waiting], [300, []]);
  const unconnected = (await (await setup({ connect: false })).call('GET', '/clients/acme/summary')).json();
  assert.deepEqual([unconnected.retainer, /Hours:/.test(unconnected.markdown)], [null, false]);
});

test('without a retainer, a tie to Biz or a connection, it says what is missing instead of guessing', async () => {
  const none = await setup();
  await none.call('PATCH', '/clients/acme', { retainer_hours: null });
  assert.deepEqual(await none.call('GET', '/clients/acme/retainer').then((response) => [response.json().configured, response.json().available]), [false, false]);
  const untied = (await (await setup({ tie: false })).call('GET', '/clients/acme/retainer')).json();
  assert.deepEqual([untied.configured, untied.available, untied.reason], [true, false, 'Tie this client to a Biz client to read its time']);
  const unconnected = (await (await setup({ connect: false })).call('GET', '/clients/acme/retainer')).json();
  assert.match(unconnected.reason, /Connect Biz under Accounts/);
  assert.equal(unconnected.used_minutes, undefined);
});

test('a warning is for an overrun, or for far less than the retainer, once enough of the period is gone', () => {
  const pace = (used, today) => retainerPace({ retainerHours: 20, period: 'weekly', usedMinutes: used * 60, today, workdays: [1, 2, 3, 4, 5] });
  // Wednesday: 60% of the week gone. 18h used heads for 30h (over by half); 12h is on pace; 4h heads for under 7h.
  assert.equal(retainerWarning(pace(18, '2026-12-09')), 'overrun');
  assert.equal(retainerWarning(pace(12, '2026-12-09')), null);
  assert.equal(retainerWarning(pace(4, '2026-12-09')), 'under');
  // Monday: 20% gone, too soon to forecast either way, but over is over.
  assert.equal(retainerWarning(pace(10, '2026-12-07')), null);
  assert.equal(retainerWarning(pace(0, '2026-12-07')), null);
  assert.equal(retainerWarning(pace(21, '2026-12-07')), 'overrun');
  // Tuesday: 40% gone, still too early for under-use.
  assert.equal(retainerWarning(pace(1, '2026-12-08')), null);
  assert.equal(retainerWarning(null), null);
});

test('the overview lists every retainer, behind pace first, with the clients Biz cannot read last', () => {
  const item = (client_name, extra) => ({ client_name, available: true, retainer_minutes: 600, projected_minutes: 600, used_minutes: 0, expected_minutes: 0, pace: 'on_track', over: false, ...extra });
  const order = sortRetainers([
    item('On track'), item('Unread', { available: false }), item('Over', { pace: 'ahead', over: true, projected_minutes: 900 }),
    item('Behind a little', { pace: 'behind', expected_minutes: 300, used_minutes: 200 }), item('Behind a lot', { pace: 'behind', expected_minutes: 300, used_minutes: 10 }),
    item('Ahead', { pace: 'ahead', projected_minutes: 700 })
  ]).map((entry) => entry.client_name);
  assert.deepEqual(order, ['Behind a lot', 'Behind a little', 'Over', 'Ahead', 'On track', 'Unread']);
});

test('GET /retainers reads each client with a retainer from Biz together and puts the ones behind pace first', async () => {
  const today = dayOf(Date.now(), 'UTC');
  const monday = periodOf('weekly', today).start;
  const onPace = retainerPace({ retainerHours: 10, period: 'weekly', usedMinutes: 0, today, workdays: [0, 1, 2, 3, 4, 5, 6] }).expected_minutes;
  const { store, call } = await setup({ entries: [{ client_id: 8, date: monday, minutes: onPace, billable: true }, { client_id: 9, date: monday, minutes: 3000, billable: true }] });
  await store.createClient({ slug: 'beta', name: 'Beta', retainer_hours: 10, retainer_period: 'weekly', biz_client_id: '8' });
  await store.createClient({ slug: 'gamma', name: 'Gamma', retainer_hours: 10, retainer_period: 'weekly', biz_client_id: '9' });
  await store.createClient({ slug: 'delta', name: 'Delta', retainer_hours: 10, retainer_period: 'weekly' });
  await store.createClient({ slug: 'epsilon', name: 'Epsilon' });
  const { items } = (await call('GET', '/retainers')).json();
  // Acme has no time logged (behind, and under-use late in the week), Beta is on pace, Gamma is far over, Delta is not tied to Biz, Epsilon has no retainer.
  assert.deepEqual(items.map((entry) => [entry.client, entry.pace ?? 'unread']), [['acme', 'behind'], ['gamma', 'ahead'], ['beta', 'on_track'], ['delta', 'unread']]);
  assert.deepEqual(items.map((entry) => entry.warning), [items[0].warning, 'overrun', null, null]);
  assert.deepEqual([items[0].client_name, items[0].used_minutes, items[3].available, items[3].reason], ['Acme Co', 0, false, 'Tie this client to a Biz client to read its time']);
});

test('a retainer heading for an overrun is told once for the period, and what was already so the first time is not', async () => {
  // A fixed Wednesday: with the real clock the test crossed into the next week (and so a new period) when it ran in the last hour of a Sunday.
  const clock = { now: new Date('2026-12-09T12:00:00Z') };
  const monday = periodOf('weekly', dayOf(clock.now, 'UTC')).start;
  const entries = [];
  const { store, biz } = await setup({ entries });
  const notifier = createNotifier({ store, fetch: biz.fetch, settings: { tokenKey: key }, oauth, now: () => clock.now, log: { log() {}, error() {}, warn() {}, info() {} } });
  assert.equal((await notifier.tick()).recorded, 0);
  entries.push({ client_id: 7, date: monday, minutes: 25 * 60, billable: true });
  clock.now = new Date(clock.now.getTime() + 31 * 60_000);
  assert.equal((await notifier.tick()).recorded, 1);
  const [told] = await store.listNotifications();
  assert.deepEqual([told.kind, told.title, told.url], ['retainer', "Acme Co's retainer is heading for an overrun", '/clients']);
  assert.match(told.body, /^25h of 20h used with \d+% of the week gone, heading for \d+h?(?:\.\d)?h?, \S+ over$/);
  clock.now = new Date(clock.now.getTime() + 31 * 60_000);
  assert.equal((await notifier.tick()).recorded, 0);
  assert.equal((await store.listNotifications()).length, 1);
});
