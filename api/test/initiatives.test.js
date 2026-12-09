import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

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
