import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, project_id: null, source: 'linear', scope: 's', seen_at: 'z', state: 'open', status: 'x', external_id: 'ENG-1', title: 'Fix', kind: 'issue' });
  return { app: createApp({ store, apiAccessToken: 't', settings: {} }), store };
}

const connect = (app, thread) => inject(app, { method: 'POST', url: '/v1/tasks/1/threads', headers: auth, payload: { thread } });

test('an existing thread is connected by its id, and the agent is asked to watch it like one pm started', async () => {
  const { app } = await setup();
  const added = await connect(app, '  thread-abc  ');
  assert.equal(added.statusCode, 201);
  assert.deepEqual([added.json().thread_id, added.json().link, added.json().status, added.json().manual], ['thread-abc', '', 'idle', true]);
  const watch = (await inject(app, { method: 'GET', url: '/v1/threads/watch', headers: auth })).json();
  assert.deepEqual(watch, [{ task_id: 1, link: '', thread_id: 'thread-abc', settled: false }]);
  // The task's page lists it, flagged as added by hand.
  const task = (await inject(app, { method: 'GET', url: '/v1/tasks/1', headers: auth })).json();
  assert.deepEqual(task.thread_states.map((thread) => [thread.thread_id, thread.manual]), [['thread-abc', true]]);
});

test('a link names its thread by the end of it, colon and all, and is kept for opening it', async () => {
  const { app } = await setup();
  const link = 'https://app.t3.codes/threads/env/mcp%3Aabc';
  const added = (await connect(app, link)).json();
  assert.deepEqual([added.thread_id, added.link], ['mcp:abc', link]);
  const task = (await inject(app, { method: 'GET', url: '/v1/tasks/1', headers: auth })).json();
  // A launch can then reopen it, as it does a thread pm started.
  assert.deepEqual(task.threads, [link]);
});

test('what the agent reports about a connected thread fills it in, and a done one is only looked at again now and then', async () => {
  const { app } = await setup();
  await connect(app, 'thread-abc');
  const report = (thread) => inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'thread-abc', ...thread }] } });
  await report({ link: 'https://app.t3.codes/threads/env/thread-abc', title: 'Fix', status: 'working' });
  const states = (await inject(app, { method: 'GET', url: '/v1/tasks/1', headers: auth })).json().thread_states;
  assert.deepEqual(states.map((thread) => [thread.link, thread.title, thread.status, thread.manual]), [['https://app.t3.codes/threads/env/thread-abc', 'Fix', 'working', true]]);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/threads/watch', headers: auth })).json().length, 1);
  // Done, but still listed (flagged), so the agent notices when the thread is used again; not flagged while a pull request of it is open.
  const watched = async () => (await inject(app, { method: 'GET', url: '/v1/threads/watch', headers: auth })).json().map((item) => [item.thread_id, item.settled]);
  await report({ status: 'settled', pr_url: 'https://github.com/a/b/pull/7', pr_state: 'merged', pulls: [{ url: 'https://github.com/a/b/pull/8', state: 'open' }, { url: 'https://github.com/a/b/pull/7', state: 'merged' }] });
  assert.deepEqual(await watched(), [['thread-abc', false]]);
  await report({ status: 'settled', pr_url: 'https://github.com/a/b/pull/7', pr_state: 'merged', pulls: [{ url: 'https://github.com/a/b/pull/8', state: 'merged' }, { url: 'https://github.com/a/b/pull/7', state: 'merged' }] });
  assert.deepEqual(await watched(), [['thread-abc', true]]);
  // Used again: working, no longer flagged.
  await report({ status: 'working' });
  assert.deepEqual(await watched(), [['thread-abc', false]]);
});

test('a thread needs an id or a link, and is connected once', async () => {
  const { app, store } = await setup();
  assert.equal((await connect(app, '   ')).statusCode, 400);
  assert.equal((await connect(app, 'not a thread!')).statusCode, 400);
  assert.equal((await connect(app, 'https://app.t3.codes/threads/env/')).statusCode, 400);
  assert.equal((await connect(app, 'x'.repeat(65))).statusCode, 400);
  assert.equal((await connect(app, 'thread-abc')).statusCode, 201);
  assert.equal((await connect(app, 'thread-abc')).statusCode, 409);
  assert.equal((await connect(app, 'https://app.t3.codes/threads/env/thread-abc')).statusCode, 409);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/tasks/99/threads', headers: auth, payload: { thread: 'a' } })).statusCode, 404);
  assert.equal((await store.listThreads(1)).length, 1);
});

test('a thread connected by hand can be disconnected, one pm started cannot', async () => {
  const { app, store } = await setup();
  await store.saveThreads([{ task_id: 1, thread_id: 'started', link: 'https://app.t3.codes/threads/env/started', status: 'idle' }]);
  const added = (await connect(app, 'thread-abc')).json();
  const remove = (id) => inject(app, { method: 'DELETE', url: `/v1/tasks/1/threads/${id}`, headers: auth });
  assert.equal((await remove(1)).statusCode, 404);
  assert.equal((await remove(added.id)).statusCode, 200);
  assert.deepEqual((await store.listThreads(1)).map((thread) => thread.thread_id), ['started']);
  assert.equal((await remove(added.id)).statusCode, 404);
});
