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
  await store.saveThreads([
    { task_id: 1, thread_id: 'live', link: 'https://app.t3.codes/threads/env/live', status: 'idle' },
    { task_id: 1, thread_id: 'done', link: 'https://app.t3.codes/threads/env/done', status: 'settled' }
  ]);
  return { app: createApp({ store, apiAccessToken: 't', settings: {} }), store };
}

const send = (app, payload) => inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { action: 'message', task_id: 1, ...payload } });

test('a message for an open thread is queued for the agent as typed, /skill lines and all', async () => {
  const { app, store } = await setup();
  const queued = await send(app, { thread_id: 'live', text: '  /simplify the diff\nthen push  ' });
  assert.equal(queued.statusCode, 201);
  assert.deepEqual([queued.json().launch.action, queued.json().launch.options], ['message', { thread_id: 'live', text: '/simplify the diff\nthen push', link: 'https://app.t3.codes/threads/env/live' }]);
  // It needs neither a project nor a folder, and the agent is handed the task with it.
  const claim = (await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } })).json();
  assert.deepEqual([claim.launch.id, claim.launch.options.thread_id, claim.task.id], [1, 'live', 1]);
  assert.equal(store.launches.length, 1);
});

test('a message needs a task, text and a thread pm follows that is not done', async () => {
  const { app, store } = await setup();
  assert.equal((await send(app, { thread_id: 'live', text: '   ' })).statusCode, 400);
  assert.equal((await send(app, { text: 'hi' })).statusCode, 400);
  assert.equal((await send(app, { thread_id: 'live', text: 'x'.repeat(20_001) })).statusCode, 400);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { action: 'message', thread_id: 'live', text: 'hi' } })).statusCode, 400);
  assert.equal((await send(app, { thread_id: 'elsewhere', text: 'hi' })).statusCode, 404);
  assert.equal((await send(app, { thread_id: 'done', text: 'hi' })).statusCode, 409);
  assert.equal(store.launches.length, 0);
});

test('the agent keeps the Mac\'s skills for message boxes to suggest', async () => {
  const { app } = await setup();
  assert.deepEqual((await inject(app, { url: '/v1/agent/skills', headers: auth })).json(), { skills: [], recent: [] });
  const saved = await inject(app, { method: 'PUT', url: '/v1/agent/skills', headers: auth, payload: { skills: [
    { name: 'simplify', description: 'Review   changed code\nfor reuse' },
    { name: 'figma:figma-use', description: 'Figma' },
    { name: 'simplify', description: 'a duplicate' },
    { name: 'has space', description: 'not a skill name' },
    { description: 'no name' }
  ] } });
  assert.equal(saved.statusCode, 200);
  const expected = { skills: [{ name: 'figma:figma-use', description: 'Figma' }, { name: 'simplify', description: 'Review changed code for reuse' }] };
  assert.deepEqual(saved.json(), expected);
  assert.deepEqual((await inject(app, { url: '/v1/agent/skills', headers: auth })).json(), { ...expected, recent: [] });
  assert.equal((await inject(app, { method: 'PUT', url: '/v1/agent/skills', headers: auth, payload: { skills: 'all' } })).statusCode, 400);
});

test('the skills you ran lately come first, newest first, once each, and only while they are still listed', async () => {
  const { app } = await setup();
  await inject(app, { method: 'PUT', url: '/v1/agent/skills', headers: auth, payload: { skills: ['simplify', 'pm', 'loop'].map((name) => ({ name })) } });
  for (const text of ['/simplify', 'looks good, thanks', '/pm list my tasks', '/gone', '/simplify the diff', 'see /loop']) {
    assert.equal((await send(app, { thread_id: 'live', text })).statusCode, 201);
  }
  assert.deepEqual((await inject(app, { url: '/v1/agent/skills', headers: auth })).json().recent, ['simplify', 'pm']);
});

test('a message can wait for the reply, which comes back with the finish', async () => {
  const { app } = await setup();
  const queued = (await send(app, { thread_id: 'live', text: 'status?', wait: true })).json();
  assert.equal(queued.launch.options.wait, true);
  // Without asking to wait, nothing is held.
  assert.equal((await send(app, { thread_id: 'live', text: 'thanks', wait: 'yes' })).json().launch.options.wait, undefined);
  const claim = (await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } })).json();
  assert.equal(claim.launch.options.wait, true);
  const reply = { status: 'completed', reply: `  Done.\n${'x'.repeat(60_000)}`, error: null };
  await inject(app, { method: 'POST', url: `/v1/launches/${claim.launch.id}/finish`, headers: auth, payload: { ok: true, message: 'The agent replied', url: 'https://app.t3.codes/threads/env/live', output: reply } });
  const finished = (await inject(app, { url: `/v1/launches/${claim.launch.id}`, headers: auth })).json();
  assert.equal(finished.status, 'done');
  assert.deepEqual([finished.output.status, finished.output.reply.length, finished.output.error], ['completed', 50_000, null]);
  assert.equal(finished.output.reply.startsWith('Done.'), true);
});

test('only a message keeps a reply, and only one that says how the run ended', async () => {
  const { app } = await setup();
  await send(app, { thread_id: 'live', text: 'hi' });
  const claim = (await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } })).json();
  await inject(app, { method: 'POST', url: `/v1/launches/${claim.launch.id}/finish`, headers: auth, payload: { ok: true, output: { reply: 'no status' } } });
  assert.equal((await inject(app, { url: `/v1/launches/${claim.launch.id}`, headers: auth })).json().output, null);
});

test('the last message of a thread is read on demand, of any thread pm follows, and comes back with the finish', async () => {
  const { app, store } = await setup();
  const read = (payload) => inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { action: 'read-thread', task_id: 1, ...payload } });
  // A thread that is done can be read, unlike one that is written to.
  const queued = await read({ thread_id: 'done' });
  assert.equal(queued.statusCode, 201);
  assert.deepEqual([queued.json().launch.action, queued.json().launch.options], ['read-thread', { thread_id: 'done', link: 'https://app.t3.codes/threads/env/done' }]);
  assert.equal((await read({ thread_id: 'elsewhere' })).statusCode, 404);
  assert.equal((await read({})).statusCode, 400);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { action: 'read-thread', thread_id: 'live' } })).statusCode, 400);
  assert.equal(store.launches.length, 1);
  const claim = (await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } })).json();
  await inject(app, { method: 'POST', url: `/v1/launches/${claim.launch.id}/finish`, headers: auth, payload: { ok: true, message: 'Read the last message', url: 'https://app.t3.codes/threads/env/done', output: { status: 'read', reply: 'Shipped it.', error: null } } });
  const finished = (await inject(app, { url: `/v1/launches/${claim.launch.id}`, headers: auth })).json();
  assert.deepEqual([finished.status, finished.output.status, finished.output.reply], ['done', 'read', 'Shipped it.']);
});

test('a delivered message answers what the thread asked at once, and a failed one leaves the question', async () => {
  const { app, store } = await setup();
  const question = { title: 'Which?', body: '', options: [], images: [] };
  const ask = () => store.saveThreads([{ task_id: 1, thread_id: 'live', link: 'l', status: 'idle', reason: 'question', question }]);
  const finish = (id, ok) => inject(app, { method: 'POST', url: `/v1/launches/${id}/finish`, headers: auth, payload: { ok } });
  const thread = async () => (await store.listThreads(1)).find((row) => row.thread_id === 'live');
  await ask();
  await finish((await send(app, { thread_id: 'live', text: '1. A' })).json().launch.id, false);
  assert.deepEqual([(await thread()).status, (await thread()).question], ['idle', question]);
  await finish((await send(app, { thread_id: 'live', text: '1. A' })).json().launch.id, true);
  assert.deepEqual([(await thread()).status, (await thread()).question, (await thread()).reason], ['working', null, null]);
});
