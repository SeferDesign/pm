// The contract between the API and the clients that read it (the `pm` CLI and the Apple app; the web app shares the code).
// Each endpoint is called against seeded data and its answer is compared with a file in contracts/ at the repository root.
// Those files are what the clients' own tests decode (cli/src/contract_tests.rs, apple/PMTests/ContractTests.swift), so
// changing what the API says fails here until the files are made again, and then fails in the clients that no longer
// understand it. Make them again after a deliberate change:  UPDATE_CONTRACTS=1 npm test --workspace api
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { runSync } from '../src/sync.js';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore, sqlTime as nowSql } from '../src/db/store.js';

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../contracts');
const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };
const update = process.env.UPDATE_CONTRACTS === '1';
const serverUrl = process.env.TEST_DATABASE_URL;

const isoTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const sqlTime = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

/** Times and the pulse's version change on every run; everything else must be the same each time. */
function steady(value, key = '') {
  if (Array.isArray(value)) return value.map((item) => steady(item, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, steady(item, name)]));
  if (typeof value === 'string' && isoTime.test(value)) return '2026-01-01T00:00:00.000Z';
  if (typeof value === 'string' && sqlTime.test(value)) return '2026-01-01 00:00:00';
  // The day it is now, in answers that say so.
  if ((key === 'today' || key === 'start_date') && /^\d{4}-\d{2}-\d{2}$/.test(value)) return '2026-01-01';
  if (key === 'version' && typeof value === 'string' && /^[0-9a-f]+\.\d+$/.test(value)) return 'run.0';
  return value;
}

/** A MySQL store on a throwaway database. */
async function mysqlStore(t) {
  const name = `pm_contract_${randomBytes(4).toString('hex')}`;
  const admin = createPool(`${serverUrl.replace(/\/$/, '')}/`.replace(/\/\/([^/]*)\/$/, '//$1/mysql'));
  await admin.query(`CREATE DATABASE \`${name}\``);
  const pool = createPool(`${serverUrl.replace(/\/$/, '')}/${name}`);
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  });
  await initializeSchema(pool);
  return new MySqlStore(pool);
}

async function seeded(store) {
  const settings = {};
  const app = createApp({ store, apiAccessToken: token, settings, sync: (options) => runSync(store, { settings, ...options }) });
  await store.createClient({ slug: 'acme', name: 'Acme' });
  // One finished read of a source, for the sync status.
  await store.syncStarted('github');
  await store.syncFinished('github', { ok: true, count: 0, message: '0 projects' });
  const project = await store.createProject({ client_id: 1, slug: 'site', name: 'Site', github_repo: 'acme/site' });
  await store.upsertTask({
    client_id: 1, project_id: project.id, source: 'github', scope: 'github:acme/site', external_id: 'acme/site#7',
    title: 'Move DNS', body: 'Point the records at the new host.', state: 'open', status: 'open', kind: 'issue',
    due_date: '2026-12-20', url: 'https://github.com/acme/site/issues/7', seen_at: '2026-12-01 00:00:00'
  });
  await store.upsertTask({
    client_id: 1, project_id: project.id, source: 'linear', scope: 'linear:site', external_id: 'SDC-5', title: 'Hero image',
    state: 'in_progress', status: 'In Progress', kind: 'issue', seen_at: '2026-12-01 00:00:00'
  });
  await inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { focus: true } });
  // An agent run that ended in a merged pull request, and one that failed.
  const run = await store.createLaunch({ taskId: 1, projectId: project.id, action: 't3', title: 'Move DNS', options: { model: 'gpt-5.5', provider: 'codex' } });
  await store.finishLaunch(run.id, { ok: true, message: 'Started', url: 'https://t3.example.com/thread/abc' });
  await store.saveThreads([{ task_id: 1, thread_id: 'abc', link: 'https://t3.example.com/thread/abc', status: 'settled', pr_url: 'https://github.com/acme/site/pull/9', pr_state: 'merged',
    pulls: [{ url: 'https://github.com/acme/site/pull/14', state: 'open' }, { url: 'https://github.com/acme/site/pull/9', state: 'merged' }], merged_at: nowSql() }]);
  // Screenshots the agent of the Linear task sent in its thread.
  await store.saveThreads([{ task_id: 2, thread_id: 'def', link: 'https://t3.example.com/thread/def', status: 'idle', reason: 'question', question: { title: 'Keep the wide hero?', body: 'It opens with one picture.', options: [{ label: 'Keep it', detail: 'What visitors came to see.', recommended: true }], images: [{ url: 'https://cdn.example.com/images/a.png', alt: 'Desktop' }] }, images: [{ url: 'https://cdn.example.com/images/a.png', alt: 'Desktop' }], links: [{ url: 'https://figma.example.com/design/abc', title: 'Design' }] }]);
  const failed = await store.createLaunch({ taskId: 1, projectId: project.id, action: 'claude', title: 'Move DNS' });
  await store.finishLaunch(failed.id, { ok: false, message: 'pm agent could not start it' });
  await store.pruneLaunches();
  await store.saveAccount({ provider: 'github', external_id: '501', login: 'octo', name: 'Octo Cat', avatar_url: 'https://example.com/octo.png', scopes: 'repo', token_encrypted: 'x' });
  // Notifications: one for everyone, and a person to hold their choices.
  await store.recordNotification({ kind: 'review_requested', key: 'review:acme/site#12:octo', title: 'Review requested: Add search', body: 'acme/site#12 by sam', url: 'https://github.com/acme/site/pull/12', client_id: 1, project_id: project.id });
  await store.pool.query("INSERT INTO users (email, encrypted_password) VALUES ('me@example.com', 'x')");
  await store.createApiKey(1, { label: 'contract', key: 'contract-user-key' });
  return { app, store };
}

/** Compares what `url` answers with contracts/<name>.json, or writes that file when asked to. */
async function contract(app, name, url, headers = auth) {
  const response = await inject(app, { url, headers });
  assert.equal(response.statusCode, 200, `${url} answered ${response.statusCode}: ${response.body}`);
  const actual = steady(response.json());
  const file = path.join(folder, `${name}.json`);
  if (update) {
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(file, `${JSON.stringify(actual, null, 2)}\n`);
    return actual;
  }
  const expected = JSON.parse(await fs.readFile(file, 'utf8').catch(() => assert.fail(`contracts/${name}.json is missing; make it with UPDATE_CONTRACTS=1`)));
  assert.deepEqual(actual, expected, `${url} no longer matches contracts/${name}.json. If that was meant, run UPDATE_CONTRACTS=1 npm test --workspace api, then run the CLI and Apple tests.`);
  return actual;
}

const endpoints = [
  ['overview', '/v1/overview'],
  ['tasks', '/v1/tasks?state=all'],
  ['task', '/v1/tasks/1'],
  ['projects', '/v1/projects'],
  ['project', '/v1/projects/1'],
  ['clients', '/v1/clients'],
  ['client', '/v1/clients/acme'],
  ['sync', '/v1/sync'],
  ['accounts', '/v1/accounts'],
  ['search', '/v1/search?q=dns'],
  ['pulse', '/v1/pulse'],
  ['runs', '/v1/tasks/1/runs'],
  ['pictures', '/v1/tasks/2/pictures'],
  ['artifacts', '/v1/tasks/2/artifacts'],
  ['task-asked', '/v1/tasks/2'],
  ['agent-runs', '/v1/agent-runs'],
  // The Wrap up workflow: the merged tasks waiting for it, and one task's wrap-up (its pull request cannot be read from here, which it says).
  ['wrap-ups', '/v1/wrap-ups'],
  ['wrap-up', '/v1/tasks/1/wrap-up'],
  ['notifications', '/v1/notifications'],
  // Choices are a person's own, so this one is asked for with a person's key rather than the shared token.
  ['notification-settings', '/v1/notifications/settings', { authorization: 'Bearer contract-user-key' }]
];

// MySQL is what production runs on, and the in-memory store the other tests use answers some of these differently (the
// overview's counts, for one), so the files are made from MySQL only. CI has one; locally `npm run contracts` starts a
// throwaway one in Docker (never the stack's own).
const skip = !serverUrl && 'TEST_DATABASE_URL is not set (npm run contracts starts a throwaway MySQL)';
for (const [name, url, headers] of endpoints) {
  test(`the ${name} answer is the one the clients are tested against`, { skip }, async (t) => {
    const { app } = await seeded(await mysqlStore(t));
    await contract(app, name, url, headers);
  });
}

test('finished tasks can be listed by how they ended, the latest first', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  const finished = (external_id, status) => ({ client_id: 1, source: 'linear', scope: 'linear:site', external_id, title: external_id, state: 'done', status, kind: 'issue', seen_at: '2026-12-01 00:00:00' });
  await store.upsertTask(finished('SDC-8', 'Done'));
  await store.upsertTask(finished('SDC-9', 'Canceled'));
  await store.upsertTask(finished('SDC-10', 'not_planned'));
  const ids = async (state) => (await inject(app, { url: `/v1/tasks?state=${state}`, headers: auth })).json().map((task) => `${task.external_id}:${task.outcome}`);
  assert.deepEqual(await ids('done'), ['SDC-10:not_planned', 'SDC-9:not_planned', 'SDC-8:completed']);
  assert.deepEqual(await ids('completed'), ['SDC-8:completed']);
  assert.deepEqual(await ids('not_planned'), ['SDC-10:not_planned', 'SDC-9:not_planned']);
  assert.ok((await ids('open')).every((entry) => entry.endsWith(':null')), 'a task that is not finished has no outcome');
});

// Overbooking is asked about days far enough ahead that it does not depend on the day the test runs: a Thursday with 8 hours planned in a 6-hour day.
test('the capacity answer is the one the clients are tested against', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  const base = { client_id: 1, project_id: 1, source: 'linear', scope: 'linear:site', kind: 'issue', state: 'open', status: 'Todo', seen_at: '2026-12-01 00:00:00' };
  // A task's own planned day is pm's, so it is set after the sync made the task.
  const plan = async (task, day) => store.updateTask((await store.upsertTask({ ...base, ...task })).id, { planned_for: day });
  await plan({ external_id: 'SDC-20', title: 'Write the launch copy', source_estimate_minutes: 300 }, '2030-06-13');
  await plan({ external_id: 'SDC-21', title: 'Review the footer' }, '2030-06-13');
  await plan({ external_id: 'SDC-22', title: 'Send the invoice', due_date: '2030-06-14' }, '2030-06-13');
  await plan({ external_id: 'SDC-23', title: 'Update the sitemap', due_date: '2030-06-14' }, null);
  const actual = await contract(app, 'capacity', '/v1/capacity?from=2030-06-10&to=2030-06-16');
  assert.equal(actual.warnings.length, 1);
  assert.match(actual.warnings[0].message, /^Jun 13 has 7h planned in a 6h day, and 2 tasks are due that week\.$/);
});

// A client with a retainer and no Biz tie: what every client reads when Biz cannot say.
test('the retainer answer is the one the clients are tested against', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  await store.updateClient(1, { retainer_hours: 20, retainer_period: 'monthly' });
  const actual = await contract(app, 'retainer', '/v1/clients/acme/retainer');
  assert.deepEqual([actual.configured, actual.available], [true, false]);
});

test('agent usage is kept and replaced per day, model and branch in the database too', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  const today = new Date().toISOString().slice(0, 10);
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const row = (extra = {}) => ({ day: today, model: 'claude-sonnet-5-5', branch: '7-move-dns', input_tokens: 10, output_tokens: 20, cache_read_tokens: 3_000_000_000, cache_creation_tokens: 40, messages: 2, sessions: 1, cost_usd: 1.25, ...extra });
  const send = (rows) => inject(app, { method: 'POST', url: '/v1/usage', headers: auth, payload: { host: 'mac', provider: 'claude', from: day(-5), to: today, rows } });
  assert.equal((await send([row(), row({ day: day(-1), model: 'unknown-model', cost_usd: null })])).statusCode, 201);
  assert.equal((await send([row(), row({ day: day(-1), model: 'unknown-model', cost_usd: null })])).statusCode, 201);
  const task = (await inject(app, { url: '/v1/tasks/1/usage', headers: auth })).json();
  assert.deepEqual([task.branch, task.totals.cache_read_tokens, task.totals.cost_usd, task.totals.unpriced_tokens > 0, task.by_day.length], ['7-move-dns', 6_000_000_000, 1.25, true, 2]);
  assert.equal((await store.listUsage({ from: day(-5), to: today })).length, 2);
  await send([]);
  assert.equal((await store.listUsage({ from: day(-5), to: today })).length, 0);
});

// The overview of them: the same client, with Biz unable to say.
test('the retainers overview is the one the clients are tested against', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  await store.updateClient(1, { retainer_hours: 20, retainer_period: 'monthly' });
  const actual = await contract(app, 'retainers', '/v1/retainers');
  assert.deepEqual(actual.items.map((item) => [item.client, item.available]), [['acme', false]]);
});

const contractNames = [...endpoints.map(([name]) => name), 'capacity', 'retainer', 'retainers'];

test('stale tasks are found in the database too: old, not starred, planned, started or given an agent lately, the stalest first', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  const add = async (external_id, extra = {}) => (await store.upsertTask({ client_id: 1, source: 'linear', scope: 'linear:site', external_id, title: external_id, state: 'open', status: 'Todo', kind: 'issue', seen_at: '2026-12-01 00:00:00', ...extra })).id;
  const old = await add('OLD', { source_updated_at: daysAgo(90) });
  await add('OLDER', { source_updated_at: daysAgo(200) });
  await add('FRESH', { source_updated_at: daysAgo(3) });
  await store.updateTask(await add('STARRED', { source_updated_at: daysAgo(120) }), { focus: true });
  await store.updateTask(await add('PLANNED', { source_updated_at: daysAgo(120) }), { planned_for: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) });
  const started = await add('STARTED', { source_updated_at: daysAgo(120) });
  await store.recordEvent({ task_id: started, row: { client_id: 1, source: 'linear', title: 'STARTED' }, kind: 'started' });
  const asked = async (query) => (await inject(app, { url: `/v1/tasks?${query}`, headers: auth })).json();
  assert.deepEqual((await asked('stale=30')).map((task) => [task.external_id, task.idle_days]), [['OLDER', 200], ['OLD', 90]]);
  assert.deepEqual((await asked('stale=true')).map((task) => task.external_id), ['OLDER', 'OLD']);
  await store.saveThreads([{ task_id: old, thread_id: 'abc2', link: 'https://t3.example.com/thread/abc2', status: 'idle' }]);
  assert.deepEqual((await asked('stale=30')).map((task) => task.external_id), ['OLDER']);
});

test('a research run keeps what it has done in the database too, and a task lists the open ones and the latest that ended (SDC-286)', { skip }, async (t) => {
  const { app, store } = await seeded(await mysqlStore(t));
  const runs = async () => (await inject(app, { url: '/v1/tasks/1', headers: auth })).json().background_runs;
  const run = await store.createLaunch({ taskId: 1, projectId: 1, action: 'research', title: 'Move DNS', options: { prompt: 'secret prompt', reply_to: '9' } });
  await store.claimLaunch();
  await store.addLaunchProgress(run.id, ['Searching the web: dns']);
  await store.addLaunchProgress(run.id, ['Reading example.com']);
  const [open] = await runs();
  assert.deepEqual([open.status, open.reply, open.steps.map((step) => step.text)], ['running', true, ['Searching the web: dns', 'Reading example.com']]);
  assert.ok(open.started_at && open.created_at && !open.finished_at);
  assert.equal(JSON.stringify(open).includes('secret prompt'), false);
  await store.finishLaunch(run.id, { ok: false, message: 'Claude took longer than twenty minutes' });
  await store.addLaunchProgress(run.id, ['Late']);
  const [ended] = await runs();
  assert.deepEqual([ended.status, ended.message, ended.steps.length, Boolean(ended.finished_at)], ['failed', 'Claude took longer than twenty minutes', 2, true]);
  // A coding agent's launch is not one of them, and an old finished run is not listed.
  assert.equal((await runs()).length, 1);
  await store.pool.query('UPDATE launches SET finished_at = UTC_TIMESTAMP() - INTERVAL 9 DAY WHERE id = ?', [run.id]);
  assert.equal((await runs()).length, 0);
});

test('every contract file belongs to an endpoint above', { skip }, async () => {
  if (update) return;
  // client-level.json is kept by hand (api/src/client-level.js, checked by client-level.test.js), not made from an endpoint.
  const files = (await fs.readdir(folder)).filter((file) => file.endsWith('.json') && file !== 'client-level.json').map((file) => file.replace(/\.json$/, ''));
  assert.deepEqual(files.sort(), contractNames.sort());
});
