import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createLaunchWaiter } from '../src/launch-wait.js';
import { createPulse } from '../src/pulse.js';
import { MemoryStore } from '../test-support/memory-store.js';

const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setup() {
  const store = new MemoryStore();
  const pulse = createPulse();
  const app = createApp({ store, apiAccessToken: token, pulse, sync: async () => ({}) });
  const claim = (payload) => inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload });
  const queue = () => store.createLaunch({ action: 'notes-sync', title: 'Sync notes' });
  return { app, store, pulse, claim, queue };
}

test('a waiting claim answers when told, when its time is up, when asked to look, and not after its caller left', async () => {
  const waiter = createLaunchWaiter();
  const started = Date.now();
  assert.equal(await waiter.wait({ seconds: 0.05 }), 'timeout');
  assert.ok(Date.now() - started < 1000);

  const queued = waiter.wait({ seconds: 5 });
  waiter.wake();
  assert.equal(await queued, 'queued');

  let looks = 0;
  assert.equal(await waiter.wait({ seconds: 5, every: 5, ready: async () => (looks += 1) >= 3 }), 'ready');
  assert.equal(looks, 3);

  const left = new AbortController();
  const gone = waiter.wait({ seconds: 5, signal: left.signal });
  left.abort();
  assert.equal(await gone, 'gone');
  assert.equal(await waiter.wait({ seconds: 5, signal: left.signal }), 'gone');
  // A waiter that is done is forgotten: waking it later changes nothing.
  waiter.wake();
});

test('a claim with no wait (an older agent) is answered at once, and says the API can hold it', async () => {
  const { claim } = setup();
  const started = Date.now();
  const answer = (await claim({ host: 'mac' })).json();
  assert.deepEqual([answer.launch, answer.long_poll], [null, true]);
  assert.ok(Date.now() - started < 500);
});

test('a claim with a wait is held, and answers the moment a launch is queued', async () => {
  const { claim, queue, store } = setup();
  const held = claim({ host: 'mac', wait: 20 });
  await pause(50);
  const started = Date.now();
  await queue();
  const answer = (await held).json();
  assert.equal(answer.launch.action, 'notes-sync');
  assert.equal(answer.launch.status, 'running');
  assert.ok(Date.now() - started < 500);
  // It was handed out once.
  assert.equal(store.launches.filter((launch) => launch.status === 'running').length, 1);
});

test('a held claim with nothing to do answers null when its time is up, and when an app is opened', async () => {
  const { claim, pulse } = setup();
  const started = Date.now();
  const timedOut = (await claim({ host: 'mac', wait: 0.1, viewing: false })).json();
  assert.equal(timedOut.launch, null);
  assert.ok(Date.now() - started < 1500);

  const held = claim({ host: 'mac', wait: 20, viewing: false });
  await pause(50);
  pulse.view();
  const opened = (await held).json();
  assert.deepEqual([opened.launch, opened.viewing], [null, true]);
});

test('the agent counts as online from a claim, but its time is written only now and then', async () => {
  const { app, store, claim } = setup();
  const writes = [];
  const set = store.setSetting.bind(store);
  store.setSetting = async (key, value) => { writes.push(key); return set(key, value); };
  await claim({ host: 'mac' });
  await claim({ host: 'mac' });
  await claim({ host: 'mac' });
  assert.deepEqual(writes, ['agent_seen_at', 'agent_host']);
  assert.equal((await inject(app, { url: '/v1/agent', headers: auth })).json().online, true);
});

test('the claim says which version pm\'s notes are at, and a held one answers when a note is saved', async () => {
  const { claim, store } = setup();
  const first = (await claim({ host: 'mac' })).json().notes;
  assert.equal(typeof first, 'string');
  assert.equal((await claim({ host: 'mac' })).json().notes, first, 'nothing changed');

  const held = claim({ host: 'mac', wait: 20 });
  await pause(50);
  const started = Date.now();
  const note = await store.createPmNote({ path: 'a.md', content: 'one', hash: 'h1' });
  const answer = (await held).json();
  assert.equal(answer.launch, null);
  assert.notEqual(answer.notes, first);
  assert.ok(Date.now() - started < 500);

  // Saving, and deleting, each change it again.
  const saved = (await claim({ host: 'mac' })).json().notes;
  await store.updatePmNote(note.id, { content: 'two', hash: 'h2' });
  const edited = (await claim({ host: 'mac' })).json().notes;
  await store.deletePmNote(note.id);
  const removed = (await claim({ host: 'mac' })).json().notes;
  assert.equal(new Set([saved, edited, removed]).size, 3);
});

test('once stopping, a later wait is not held', async () => {
  const waiter = createLaunchWaiter();
  const held = waiter.wait({ seconds: 5 });
  waiter.releaseAll();
  assert.equal(await held, 'stopping');
  assert.equal(await waiter.wait({ seconds: 25 }), 'stopping');
});
