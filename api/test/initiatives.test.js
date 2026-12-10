import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { clientColors } from '../src/db/store.js';
import { runSync } from '../src/sync.js';
import { clearDirectoryCache } from '../src/directory.js';

const auth = { authorization: 'Bearer t' };

test('a client can be tied to a Linear initiative, and untied again', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const patch = (payload) => inject(app, { method: 'PATCH', url: '/v1/clients/acme', headers: auth, payload });
  const tied = await patch({ linear_initiative: { id: 'init-1', name: 'Acme 2026', url: 'https://linear.app/x/initiative/acme' } });
  assert.deepEqual(tied.json().linear_initiative, { id: 'init-1', name: 'Acme 2026', url: 'https://linear.app/x/initiative/acme' });
  assert.equal((await patch({ linear_initiative: { name: 'no id' } })).statusCode, 400);
  assert.equal((await patch({ name: 'Acme Co' })).json().linear_initiative.id, 'init-1');
  assert.equal((await patch({ linear_initiative: null })).json().linear_initiative, null);
});

test('the initiatives your Linear accounts can see come with their projects, unfinished ones first', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', settings: { linearToken: 'lin_api_1' }, sync: async () => ({}), fetch: async () => ({
    ok: true, status: 200, json: async () => ({ data: { initiatives: { nodes: [
      { id: 'b', name: 'Old', url: 'u1', status: 'Completed', projects: { nodes: [{ slugId: 'p0' }] } },
      { id: 'a', name: 'Acme 2026', url: 'u2', status: 'Active', projects: { nodes: [{ slugId: 'p1' }, { slugId: 'p2' }] } }
    ] } } })
  }) });
  const found = await inject(app, { method: 'GET', url: '/v1/accounts/linear/initiatives', headers: auth });
  assert.deepEqual(found.json().initiatives.map((item) => [item.name, item.project_ids]), [['Acme 2026', ['p1', 'p2']], ['Old', ['p0']]]);
});

test('a client can be tied to a ClickUp workspace, and the workspaces come from the connected accounts', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const app = createApp({ store, apiAccessToken: 't', settings: { clickupToken: 'pk_1' }, sync: async () => ({}), fetch: async () => ({
    ok: true, status: 200, json: async () => ({ teams: [{ id: 9001, name: 'Zed Co' }, { id: 42, name: 'Acme HQ' }] })
  }) });
  const found = await inject(app, { method: 'GET', url: '/v1/accounts/clickup/workspaces', headers: auth });
  assert.deepEqual(found.json().workspaces.map((item) => [item.id, item.name]), [['42', 'Acme HQ'], ['9001', 'Zed Co']]);
  const patch = (payload) => inject(app, { method: 'PATCH', url: '/v1/clients/acme', headers: auth, payload });
  assert.deepEqual((await patch({ clickup_workspace: { id: '42', name: 'Acme HQ' } })).json().clickup_workspace, { id: '42', name: 'Acme HQ', url: null });
  assert.equal((await patch({ clickup_workspace: {} })).statusCode, 400);
  assert.equal((await patch({ clickup_workspace: '' })).json().clickup_workspace, null);
});

const initiativesReply = (nodes) => { clearDirectoryCache(); return async () => ({ ok: true, status: 200, json: async () => ({ data: { initiatives: { nodes } } }) }); };
const initiative = (id, color) => ({ id, name: 'Acme 2026', url: 'u', status: 'Active', color, projects: { nodes: [] } });

test('the initiatives come with Linear\'s color, and anything that is not a hex color is dropped', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', settings: { linearToken: 'lin_api_1' }, sync: async () => ({}),
    fetch: initiativesReply([initiative('a', '#BEC2C8'), initiative('b', 'red'), initiative('c', null)]) });
  const found = await inject(app, { method: 'GET', url: '/v1/accounts/linear/initiatives', headers: auth });
  assert.deepEqual(found.json().initiatives.map((item) => item.color), ['#bec2c8', null, null]);
});

test('a client tied to an initiative keeps its color, and picking one without it (the CLI, the apps) gets Linear\'s', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const app = createApp({ store, apiAccessToken: 't', settings: { linearToken: 'lin_api_1' }, sync: async () => ({}), fetch: initiativesReply([initiative('init-1', '#f2994a')]) });
  const patch = (payload) => inject(app, { method: 'PATCH', url: '/v1/clients/acme', headers: auth, payload });
  assert.deepEqual((await patch({ linear_initiative: { id: 'init-1', name: 'Acme 2026', url: 'u' } })).json().linear_initiative, { id: 'init-1', name: 'Acme 2026', url: 'u', color: '#f2994a' });
  // A color sent with the tie is kept as it is (the web app sends the one it showed); a bad one is ignored.
  assert.equal((await patch({ linear_initiative: { id: 'init-1', color: '#112233' } })).json().linear_initiative.color, '#112233');
  assert.equal((await patch({ linear_initiative: { id: 'init-1', color: 'nope' } })).json().linear_initiative.color, '#f2994a');
  // Other edits leave the tie, and its color, alone.
  assert.equal((await patch({ name: 'Acme Co' })).json().linear_initiative.color, '#f2994a');
  // ClickUp ties carry no color.
  assert.deepEqual((await patch({ clickup_workspace: { id: '42', name: 'HQ', color: '#112233' } })).json().clickup_workspace, { id: '42', name: 'HQ', url: null });
});

test('a client shows its own color, else the color of its Linear initiative', () => {
  const tied = { color: null, linear_initiative: JSON.stringify({ id: 'a', color: '#f2994a' }) };
  assert.deepEqual(clientColors(tied), { color: '#f2994a', own_color: null, linear_color: '#f2994a' });
  assert.deepEqual(clientColors({ ...tied, color: '#112233' }), { color: '#112233', own_color: '#112233', linear_color: '#f2994a' });
  assert.deepEqual(clientColors({ color: null, linear_initiative: null }), { color: null, own_color: null, linear_color: null });
  assert.deepEqual(clientColors({ color: '#112233', linear_initiative: { id: 'a' } }), { color: '#112233', own_color: '#112233', linear_color: null });
});

test('each sync re-reads the Linear color of the tied initiatives and leaves a color picked here alone', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme', color: '#112233', linear_initiative: { id: 'a', name: 'Acme 2026', url: 'u', color: '#000000' } });
  await store.createClient({ slug: 'globex', name: 'Globex', linear_initiative: { id: 'b', name: 'Globex', url: 'u', color: '#000000' } });
  await store.createClient({ slug: 'initech', name: 'Initech', linear_initiative: { id: 'c', name: 'Initech', url: 'u', color: '#abcdef' } });
  await store.createClient({ slug: 'hooli', name: 'Hooli' });
  const fetch = initiativesReply([initiative('a', '#f2994a'), initiative('b', '#4cb782'), initiative('c', null)]);
  await runSync(store, { sources: ['linear'], settings: { linearToken: 'lin_api_1' }, fetch });
  assert.deepEqual(store.clients.map((client) => [client.color, client.linear_initiative?.color]), [['#112233', '#f2994a'], [null, '#4cb782'], [null, undefined], [null, undefined]]);
  // Linear being unreachable changes nothing, and does not fail the sync.
  const down = await runSync(store, { sources: ['linear'], settings: { linearToken: 'lin_api_1' }, fetch: async () => { throw new Error('offline'); } });
  assert.equal(down.linear.ok, true);
  assert.equal(store.clients[1].linear_initiative.color, '#4cb782');
});
