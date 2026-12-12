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
  assert.equal(runs[0].sources.includes('markdown'), false);
  assert.deepEqual(runs[1].projectIds.sort(), [site.id, shop.id].sort());
  assert.equal(runs[2].projectIds, undefined);
  assert.equal(runs[2].sources.includes('markdown'), true);
  assert.equal((await post({ project: 'nope' })).statusCode, 404);
});
