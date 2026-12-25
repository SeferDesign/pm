import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { branchFor } from '../src/launch.js';
import { presentLimits, presentReading, periodKey, totalsOf } from '../src/usage.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const row = (day, extra = {}) => ({ day, model: 'claude-sonnet-5-5', branch: '', input_tokens: 100, output_tokens: 50, cache_read_tokens: 1000, cache_creation_tokens: 200, messages: 4, sessions: 1, cost_usd: 0.01, ...extra });

test('totals add every kind of token, count only priced rows in the cost, and say how many tokens had no price', () => {
  const totals = totalsOf([row('2026-12-09'), row('2026-12-10', { model: 'claude-sonnet-5', cost_usd: null })]);
  assert.deepEqual([totals.total_tokens, totals.cost_usd, totals.unpriced_tokens, totals.messages], [2700, 0.01, 1350, 8]);
  assert.deepEqual(['2026-12-09', '2026-12-10', '2026-12-13'].map((day) => periodKey(day, 'week')), ['2026-12-07', '2026-12-07', '2026-12-07']);
  assert.equal(periodKey('2026-12-10', 'month'), '2026-12');
});

test('a reading of the limits is shown with its age, and a window that reset since says so instead of an old percentage', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  const asOf = '2026-12-12T11:30:00Z';
  const limits = presentLimits({ claude: { as_of: asOf, five_hour: { utilization: 0.32, resets_at: now / 1000 + 3600 }, seven_day: { utilization: 0.19, resets_at: now / 1000 - 60 }, source: 'T3 Code provider log' } }, now);
  assert.deepEqual([limits.claude.available, limits.claude.age_minutes, limits.claude.five_hour.percent, limits.claude.seven_day.percent, limits.claude.seven_day.reset_since], [true, 30, 32, null, true]);
  // Pace: the 5-hour window resets in 1h, so it was 70% gone at the reading; 32% used is behind it, and the weekly one has no pace once it has reset.
  assert.deepEqual([limits.claude.five_hour.elapsed_percent, limits.claude.five_hour.pace, limits.claude.five_hour.projected_percent, limits.claude.five_hour.over], [70, 'behind', 46, false]);
  assert.equal(limits.claude.seven_day.pace, undefined);
  const hot = presentLimits({ claude: { as_of: asOf, five_hour: { utilization: 0.9, resets_at: now / 1000 + 3 * 3600 }, seven_day: { utilization: 0.5, resets_at: now / 1000 + 3.5 * 86400 } } }, now).claude;
  assert.deepEqual([hot.five_hour.elapsed_percent, hot.five_hour.pace, hot.five_hour.projected_percent], [30, 'ahead', 300]);
  assert.match(hot.five_hour.message, /^Ahead of pace: 90% used with 30% of the 5-hour window gone, heading for 300%, so it would run out before it resets\.$/);
  assert.deepEqual([hot.seven_day.elapsed_percent, hot.seven_day.pace, hot.seven_day.projected_percent], [50, 'on_track', 101]);
  // Right at the start of a window there is no projection to make.
  assert.equal(presentLimits({ claude: { as_of: asOf, five_hour: { utilization: 0.1, resets_at: now / 1000 + 5 * 3600 - 60 } } }, now).claude.five_hour.projected_percent, null);
  const none = presentLimits({}, now);
  assert.equal(none.claude.available, false);
  assert.match(none.claude.reason, /^Limit not available/);
  assert.equal(none.codex, undefined);
});

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const base = { client_id: client.id, project_id: 1, source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open' };
  const first = (await store.upsertTask({ ...base, external_id: 'A-1', title: 'Fix the footer' })).id;
  const second = (await store.upsertTask({ ...base, external_id: 'A-2', title: 'Write the copy' })).id;
  for (const taskId of [first, second]) await store.createLaunch({ taskId, projectId: 1, action: 't3', title: 'x', options: {} });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  await call('PATCH', '/planning/settings', { timezone: 'UTC' });
  return { store, call, first: await store.getTask(first), second: await store.getTask(second) };
}

test('what the agent sends is kept per day, model and branch, replaced (not added to) when it is sent again, and joined to tasks, clients and the account', async () => {
  const { call, first, second } = await setup();
  const today = dayOf(Date.now(), 'UTC');
  const yesterday = addDays(today, -1);
  const send = (rows, extra = {}) => call('POST', '/usage', { host: 'mac', provider: 'claude', from: addDays(today, -10), to: today, rows, ...extra });
  const rows = [
    row(today, { branch: branchFor(first), cost_usd: 1.5 }), row(yesterday, { branch: branchFor(first), cost_usd: 0.5, model: 'claude-opus-5-5' }),
    row(today, { branch: branchFor(second), cost_usd: 0.25 }), row(today, { branch: 'some-other-branch', cost_usd: 4 })
  ];
  assert.equal((await send(rows)).statusCode, 201);
  // Sending the same window again changes nothing; a smaller reading for the window replaces it.
  assert.equal((await send(rows)).statusCode, 201);
  const account = (await call('GET', '/usage?by=day&days=7')).json();
  assert.deepEqual([account.estimated, account.cost_label, account.totals.cost_usd, account.totals.total_tokens], [true, 'Estimated cost', 6.25, 4 * 1350]);
  assert.deepEqual(account.series.map((item) => [item.period, item.cost_usd]), [[yesterday, 0.5], [today, 5.75]]);
  assert.deepEqual(account.by_model.map((item) => item.model), ['claude-sonnet-5-5', 'claude-opus-5-5']);
  assert.deepEqual(account.by_client.map((item) => [item.client_name, item.cost_usd]), [['Acme Co', 2.25]]);
  assert.deepEqual(account.top_tasks.map((item) => [item.title, item.cost_usd]), [['Fix the footer', 2], ['Write the copy', 0.25]]);
  assert.equal(account.not_tied_to_a_task.cost_usd, 4);
  assert.equal(account.limits.claude.available, false);

  const task = (await call('GET', `/tasks/${first.id}/usage`)).json();
  assert.deepEqual([task.branch, task.totals.cost_usd, task.by_day.map((item) => item.day), task.estimated], [branchFor(first), 2, [yesterday, today], true]);
  assert.equal((await call('GET', '/tasks/999/usage')).statusCode, 404);
  const client = (await call('GET', '/clients/acme/usage?days=30')).json();
  assert.deepEqual([client.totals.cost_usd, client.top_tasks.length, client.by_model.length], [2.25, 2, 2]);

  // A later reading of the same window with less in it wins.
  await send([row(today, { branch: branchFor(first), cost_usd: 0.1 })]);
  assert.equal((await call('GET', '/usage?by=week')).json().totals.cost_usd, 0.1);
});

test('the limits reading kept is the newest one, and a bad request is turned away', async () => {
  const { call } = await setup();
  const today = dayOf(Date.now(), 'UTC');
  const body = (asOf, utilization) => ({ host: 'mac', provider: 'claude', from: today, to: today, rows: [], limits: { claude: { as_of: asOf, five_hour: { utilization, resets_at: Date.now() / 1000 + 3600 }, seven_day: { utilization: 0.2, resets_at: Date.now() / 1000 + 86400 }, source: 'T3 Code provider log' } } });
  await call('POST', '/usage', body(new Date().toISOString(), 0.4));
  await call('POST', '/usage', body(new Date(Date.now() - 3600_000).toISOString(), 0.9));
  const limits = (await call('GET', '/usage/limits')).json();
  assert.deepEqual([limits.claude.available, limits.claude.five_hour.percent, limits.claude.seven_day.percent], [true, 40, 20]);
  for (const bad of [{ provider: 'gemini' }, { host: '' }, { from: 'yesterday' }, { rows: 'lots' }, { rows: [{ day: '2020-01-01', model: 'm' }] }, { rows: [{ day: today, model: '' }] }]) {
    assert.equal((await call('POST', '/usage', { host: 'mac', provider: 'claude', from: today, to: today, rows: [], ...bad })).statusCode, 400, JSON.stringify(bad));
  }
  assert.equal((await call('GET', '/usage?by=year')).statusCode, 400);
});

test('a task renamed after an agent started on it keeps its usage, under the branch the run kept', async () => {
  const { store, call, first } = await setup();
  const today = dayOf(Date.now(), 'UTC');
  const oldBranch = branchFor(first);
  // The run that started before the rename kept the branch it was started on.
  await store.createLaunch({ taskId: first.id, projectId: 1, action: 'claude', title: first.title, options: { branch: oldBranch } });
  await store.updateTask(first.id, { title: 'Fix the footer, properly' });
  assert.notEqual(branchFor(await store.getTask(first.id)), oldBranch);
  await call('POST', '/usage', { host: 'mac', provider: 'claude', from: today, to: today, rows: [row(today, { branch: oldBranch, cost_usd: 2 })] });
  assert.equal((await call('GET', `/tasks/${first.id}/usage`)).json().totals.cost_usd, 2);
  assert.deepEqual((await call('GET', '/usage?days=7')).json().top_tasks.map((item) => [item.title, item.cost_usd]), [['Fix the footer, properly', 2]]);
  assert.equal((await call('GET', '/clients/acme/usage')).json().totals.cost_usd, 2);
  // The agent that claims the run is handed that branch, not one worked out from the new title.
  let claimed;
  do claimed = (await call('POST', '/launches/claim', { host: 'mac' })).json(); while (claimed.launch && !claimed.launch.options?.branch);
  assert.deepEqual([claimed.launch.task_id, claimed.task.branch], [first.id, oldBranch]);
});

test('how the last reading of the logs went is kept and says what is wrong with it', async () => {
  const { call } = await setup();
  const today = dayOf(Date.now(), 'UTC');
  assert.deepEqual((await call('GET', '/usage')).json().reading, { available: false, warnings: [] });
  const send = (reading) => call('POST', '/usage', { host: 'mac', provider: 'claude', from: today, to: today, rows: [], reading });
  await send({ files: 12, messages: 340, skipped_lines: 0, rates_found: true, limits_found: true });
  const good = (await call('GET', '/usage')).json().reading;
  assert.deepEqual([good.available, good.files, good.messages, good.skipped_lines, good.warnings], [true, 12, 340, 0, []]);
  await send({ files: 12, messages: 340, skipped_lines: 3, rates_found: false });
  const bad = (await call('GET', '/usage')).json().reading;
  assert.equal(bad.warnings.length, 2);
  assert.match(bad.warnings[0], /^3 lines of Claude Code's logs could not be read/);
  assert.match(bad.warnings[1], /price list/);
  // Nothing sent for hours says the agent may not be running.
  const stale = presentReading({ as_of: new Date(Date.now() - 5 * 3600_000).toISOString(), files: 1, messages: 1, skipped_lines: 0 });
  assert.match(stale.warnings[0], /5 hours.*Mac helper/);
});
