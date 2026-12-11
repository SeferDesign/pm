import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createPulse, changesSearch } from '../src/pulse.js';
import { fold } from '../src/search-index.js';
import { MemoryStore } from '../test-support/memory-store.js';

const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };

async function setup() {
  const store = new MemoryStore();
  const pulse = createPulse();
  const app = createApp({ store, apiAccessToken: token, pulse, sync: async () => ({}) });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const task = (id, title, extra = {}) => store.upsertTask({ client_id: client.id, source: 'linear', external_id: id, title, kind: 'issue', state: 'open', scope: 'linear:x', ...extra });
  const search = async (q) => (await inject(app, { url: `/v1/search?q=${encodeURIComponent(q)}`, headers: auth })).json();
  // Reads of the store each search would make; the index should make them once.
  const reads = { tasks: 0, projects: 0, clients: 0 };
  for (const [name, method] of [['tasks', 'searchableTasks'], ['projects', 'listProjects'], ['clients', 'listClients']]) {
    const original = store[method].bind(store);
    store[method] = (...args) => { reads[name] += 1; return original(...args); };
  }
  return { app, store, pulse, client, task, search, reads };
}

test('folding makes matching ignore case and accents', () => {
  assert.equal(fold('Café Ünïcode'), 'cafe unicode');
});

test('search reads the stored data once, not on every keystroke', async () => {
  const { task, search, reads } = await setup();
  await task('SDC-1', 'Speed up local search');
  assert.deepEqual((await search('spe')).tasks.map((item) => item.external_id), ['SDC-1']);
  await search('speed');
  await search('local');
  assert.deepEqual(reads, { tasks: 1, projects: 1, clients: 1 });
});

test('search finds tasks by title, id and accent-free words, and clients by name', async () => {
  const { task, search } = await setup();
  await task('SDC-7', 'Réunion notes');
  assert.equal((await search('reunion')).tasks.length, 1);
  assert.equal((await search('sdc-7')).tasks.length, 1);
  assert.deepEqual((await search('acm')).clients.map((client) => client.slug), ['acme']);
  assert.equal((await search('zzz')).tasks.length, 0);
});

test('a sync or a write makes the index again, so a new task or client is found', async () => {
  const { app, task, search, reads } = await setup();
  await search('wid');
  await task('SDC-2', 'Widget');
  // Nothing has said anything changed yet, so the index is as it was.
  assert.equal((await search('widget')).tasks.length, 0);
  await inject(app, { method: 'POST', url: '/v1/sync', headers: auth, payload: {} });
  assert.equal((await search('widget')).tasks.length, 1);
  const before = reads.tasks;
  assert.equal((await inject(app, { method: 'POST', url: '/v1/clients', headers: auth, payload: { name: 'Globex' } })).statusCode < 400, true);
  assert.deepEqual((await search('globex')).clients.map((client) => client.name), ['Globex']);
  assert.equal(reads.tasks, before + 1);
});

test('a task done, or one the agent reports on, shows as it is now without making the index again', async () => {
  const { app, store, task, search, reads } = await setup();
  await task('SDC-3', 'Gadget');
  await search('gadget');
  Object.assign(store.tasks.find((item) => item.external_id === 'SDC-3'), { state: 'done' });
  assert.equal((await search('gadget')).tasks[0].state, 'done');
  await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } });
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [] } });
  await search('gadget');
  assert.equal(reads.tasks, 1);
});

test('only writes to what search reads make the index again', () => {
  assert.equal(changesSearch('/tasks/3'), true);
  assert.equal(changesSearch('/clients'), true);
  assert.equal(changesSearch('/sync'), true);
  assert.equal(changesSearch('/threads/report'), false);
  assert.equal(changesSearch('/launches/4/finish'), false);
  assert.equal(changesSearch('/plans/2/tasks'), false);
});
