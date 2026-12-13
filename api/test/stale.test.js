import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open' };
  const add = async (external_id, extra = {}) => (await store.upsertTask({ ...base, external_id, title: external_id, ...extra })).id;
  const ids = {
    old: await add('OLD', { source_updated_at: daysAgo(90) }),
    older: await add('OLDER', { source_updated_at: daysAgo(200) }),
    fresh: await add('FRESH', { source_updated_at: daysAgo(3) }),
    borderline: await add('BORDERLINE', { source_updated_at: daysAgo(20) }),
    starred: await add('STARRED', { source_updated_at: daysAgo(120) }),
    planned: await add('PLANNED', { source_updated_at: daysAgo(120) }),
    done: await add('DONE', { source_updated_at: daysAgo(120), state: 'done' })
  };
  await store.updateTask(ids.starred, { focus: true });
  await store.updateTask(ids.planned, { planned_for: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10) });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  return { store, call, ids };
}

test('stale tasks are open ones nobody has touched for the setting\'s days, unless you starred or planned them, stalest first', async () => {
  const { call, ids } = await setup();
  const stale = (await call('GET', '/tasks?stale=true')).json();
  assert.deepEqual(stale.map((task) => task.external_id), ['OLDER', 'OLD']);
  assert.deepEqual(stale.map((task) => task.idle_days), [200, 90]);
  // Not asked for stale: the usual list, with no idle_days on it.
  assert.equal((await call('GET', '/tasks')).json().some((task) => 'idle_days' in task), false);
  // A number of days says its own; the setting changes the default.
  assert.deepEqual((await call('GET', '/tasks?stale=10')).json().map((task) => task.external_id), ['OLDER', 'OLD', 'BORDERLINE']);
  assert.equal((await call('GET', '/settings')).json().stale_days, 30);
  assert.equal((await call('PATCH', '/settings', { stale_days: 15 })).json().stale_days, 15);
  assert.deepEqual((await call('GET', '/tasks?stale=true')).json().map((task) => task.external_id), ['OLDER', 'OLD', 'BORDERLINE']);
  assert.equal((await call('PATCH', '/settings', { stale_days: 0 })).statusCode, 400);
  assert.equal((await call('GET', '/tasks?stale=soon')).statusCode, 400);
  assert.ok(ids.done);
});

test('starting a task, or putting an agent on it, lately makes it not stale', async () => {
  const { call, store, ids } = await setup();
  store.event({ id: ids.old, client_id: 1, source: 'linear', title: 'OLD' }, 'started');
  await store.saveThreads([{ task_id: ids.older, thread_id: 't1', link: 'https://t3.example.com/thread/t1', status: 'idle', created_at: daysAgo(2) }]);
  assert.deepEqual((await call('GET', '/tasks?stale=true')).json().map((task) => task.external_id), []);
});
