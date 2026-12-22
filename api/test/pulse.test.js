import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createPulse, viewingWindowMs } from '../src/pulse.js';
import { startSyncWorker } from '../src/jobs/sync-worker.js';
import { MemoryStore } from '../test-support/memory-store.js';

const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup() {
  const store = new MemoryStore();
  const pulse = createPulse();
  const app = createApp({ store, apiAccessToken: token, pulse, sync: async () => ({}) });
  const get = async (query = '') => (await inject(app, { url: `/v1/pulse${query}`, headers: auth })).json();
  return { app, store, pulse, get };
}

test('the pulse needs a sign-in, and its version moves only when something was written or synced', async () => {
  const { app, get } = await setup();
  assert.equal((await inject(app, { url: '/v1/pulse' })).statusCode, 401);
  const first = (await get()).version;
  // Reading, the agent's poll and the pulse itself are not changes.
  await inject(app, { url: '/v1/tasks', headers: auth });
  await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } });
  assert.equal((await get()).version, first);
  // A write that fails is not one either.
  assert.equal((await inject(app, { method: 'POST', url: '/v1/clients', headers: auth, payload: {} })).statusCode >= 400, true);
  assert.equal((await get()).version, first);
  // A write is.
  assert.equal((await inject(app, { method: 'POST', url: '/v1/clients', headers: auth, payload: { name: 'Acme' } })).statusCode < 400, true);
  const second = (await get()).version;
  assert.notEqual(second, first);
  // So is a sync, and it is noted when it finished.
  assert.equal((await get()).synced_at, null);
  await inject(app, { method: 'POST', url: '/v1/sync', headers: auth, payload: {} });
  const after = await get();
  assert.notEqual(after.version, second);
  assert.ok(after.synced_at);
});

test('an app that says it is viewing makes the pulse (and the agent) say someone is looking, for a little while', async () => {
  let now = 1_000_000;
  const pulse = createPulse({ now: () => now });
  const app = createApp({ store: new MemoryStore(), apiAccessToken: token, pulse, sync: async () => ({}) });
  const ask = async (url, method = 'GET') => (await inject(app, { url, method, headers: auth, payload: method === 'POST' ? {} : undefined })).json();
  assert.equal((await ask('/v1/pulse')).viewing, false);
  assert.equal((await ask('/v1/pulse?viewing=1')).viewing, true);
  // The agent's poll carries it, so it can speed up.
  assert.equal((await ask('/v1/launches/claim', 'POST')).viewing, true);
  now += viewingWindowMs + 1;
  assert.equal((await ask('/v1/launches/claim', 'POST')).viewing, false);
});

test('the timed sync runs more often while someone is looking, and not otherwise', async () => {
  const store = new MemoryStore();
  const pulse = createPulse();
  const runs = [];
  const stop = startSyncWorker(store, { minutes: 10, viewingMinutes: 0.002, pulse, log: { warn() {}, error() {} }, sync: async (_store, options) => { runs.push(options.sources); return {}; } });
  await wait(500);
  // Once at the start, then nothing for ten minutes.
  assert.equal(runs.length, 1);
  await wait(300);
  assert.equal(runs.length, 1);
  pulse.view();
  await wait(600);
  stop();
  assert.ok(runs.length >= 2, `expected more syncs while viewing, saw ${runs.length}`);
  assert.ok(pulse.syncedAt());
});

test('a sync can be limited to one project, or to a client\'s projects', async () => {
  const store = new MemoryStore();
  const runs = [];
  const app = createApp({ store, apiAccessToken: token, sync: async (options) => { runs.push(options); return {}; } });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const site = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const shop = await store.createProject({ client_id: client.id, slug: 'shop', name: 'Shop' });
  const post = (payload) => inject(app, { method: 'POST', url: '/v1/sync', headers: auth, payload });
  await post({ project: String(site.id) });
  await post({ client: 'acme' });
  await post({});
  assert.deepEqual(runs[0].projectIds, [site.id]);
  assert.deepEqual(runs[1].projectIds.sort(), [site.id, shop.id].sort());
  assert.equal(runs[2].projectIds, undefined);
  assert.deepEqual(runs[2].sources, ['github', 'clickup', 'linear', 'jira', 'bitbucket']);
  assert.equal((await post({ project: 'nope' })).statusCode, 404);
});

test('the pulse can be held until something changes, so an app hears of it at once instead of asking every few seconds', async () => {
  const { app, get } = await setup();
  const { version } = await get();
  // No `since`, or one that is already behind, answers at once and says the server holds requests.
  const began = Date.now();
  const plain = await get();
  assert.equal(plain.long_poll, true);
  assert.equal((await get('?since=old.0&wait=20')).version, version);
  assert.ok(Date.now() - began < 500);
  // Held, it answers the moment a write is made.
  const held = inject(app, { url: `/v1/pulse?since=${version}&wait=20`, headers: auth });
  await wait(100);
  const wrote = Date.now();
  await inject(app, { method: 'POST', url: '/v1/clients', headers: auth, payload: { name: 'Acme' } });
  const answer = (await held).json();
  assert.notEqual(answer.version, version);
  assert.ok(Date.now() - wrote < 500);
});

test('a held pulse gives up after the wait, counts as someone looking, and a stop releases it', async () => {
  const { app, pulse, get } = await setup();
  const { version } = await get();
  const began = Date.now();
  const quiet = (await inject(app, { url: `/v1/pulse?since=${version}&wait=1&viewing=1`, headers: auth })).json();
  assert.equal(quiet.version, version);
  assert.equal(quiet.viewing, true);
  assert.ok(Date.now() - began >= 900);
  // The longest it is held is bounded, and a stop does not wait for it.
  const held = inject(app, { url: `/v1/pulse?since=${version}&wait=3600`, headers: auth });
  await wait(50);
  pulse.releaseAll();
  assert.equal((await held).statusCode, 200);
});

test('a held pulse stops waiting when the caller leaves', async () => {
  const pulse = createPulse();
  const gone = new AbortController();
  const held = pulse.changedSince(`${pulse.version()}`, { seconds: 3600, signal: gone.signal });
  gone.abort();
  await held;
  await pulse.changedSince('something-else', { seconds: 3600 });
});

test('what the Mac repeats on a timer is a change only when it says something new', async () => {
  const { app, store, get } = await setup();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, project_id: null, source: 'linear', scope: 's', seen_at: 'z', state: 'open', status: 'x', external_id: 'ENG-1', title: 'Fix login', kind: 'issue' });
  const task = await store.getTask(1);
  const send = async (url, payload, method = 'POST') => assert.equal((await inject(app, { method, url, headers: auth, payload })).statusCode, 200);
  const moves = async (run) => { const before = (await get()).version; await run(); return (await get()).version !== before; };
  const thread = { task_id: task.id, thread_id: 't1', link: 'https://t3.example.com/t1', status: 'working', status_since: '2026-12-22T10:00:01Z' };
  assert.equal(await moves(() => send('/v1/threads/report', { threads: [thread] })), true);
  assert.equal(await moves(() => send('/v1/threads/report', { threads: [{ ...thread, status_since: '2026-12-22T10:00:40Z' }] })), false);
  assert.equal(await moves(() => send('/v1/threads/report', { threads: [{ ...thread, status: 'needs_you' }] })), true);
  assert.equal(await moves(() => send('/v1/threads/adopt', { threads: [{ thread_id: 't9', branch: 'no-task-here' }] })), false);
  const report = { ok: true, host: 'mac', summary: 'in step', synced: { 1: 1 } };
  assert.equal(await moves(() => send('/v1/notes/sync/report', report)), true);
  assert.equal(await moves(() => send('/v1/notes/sync/report', report)), false);
  assert.equal(await moves(() => send('/v1/notes/sync/report', { ...report, synced: { 1: 2 } })), true);
  const skills = { skills: [{ name: 'deploy', description: 'Ship it' }] };
  assert.equal(await moves(() => send('/v1/agent/skills', skills, 'PUT')), true);
  assert.equal(await moves(() => send('/v1/agent/skills', skills, 'PUT')), false);
  assert.equal(await moves(() => send('/v1/notifications/local/claim', {})), false);
});
