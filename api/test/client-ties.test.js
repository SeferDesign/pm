import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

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

test('a client is not tied to a Linear initiative any more: the field is ignored and the color is the client\'s own', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme', color: '#112233' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const patched = (await inject(app, { method: 'PATCH', url: '/v1/clients/acme', headers: auth, payload: { linear_initiative: { id: 'i1' }, name: 'Acme Co' } })).json();
  assert.equal(patched.name, 'Acme Co');
  assert.equal(patched.color, '#112233');
  assert.ok(!('linear_initiative' in patched) && !('own_color' in patched) && !('linear_color' in patched));
});
