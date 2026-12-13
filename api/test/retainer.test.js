import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { periodOf, retainerPace } from '../src/retainer.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { encryptToken } from '../src/accounts.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const oauth = { github: {}, clickup: {}, linear: {}, tokenKey: key, appUrl: 'https://pm.loc:9543', biz: { webUrl: 'https://biz.loc:9443', apiUrl: 'http://biz.test' } };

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
