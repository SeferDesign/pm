// SDC-84: which sidebar sections are folded away is saved per person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

async function setup() {
  const store = new MemoryStore();
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), oauth: { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: 'k', appUrl: 'https://pm.loc:9543' } });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  return { one: as('user-key-1'), two: as('user-key-2') };
}

test('each person folds away their own sidebar sections', async () => {
  const { one, two } = await setup();
  assert.deepEqual((await one('GET', '/preferences')).json().collapsed_sections, []);
  const saved = (await one('PATCH', '/preferences', { collapsed_sections: ['system', 'library', 'library'] })).json();
  assert.deepEqual(saved.collapsed_sections, ['library', 'system']);
  assert.deepEqual((await one('GET', '/preferences')).json().collapsed_sections, ['library', 'system']);
  assert.deepEqual((await two('GET', '/preferences')).json().collapsed_sections, []);
  assert.deepEqual((await one('PATCH', '/preferences', { collapsed_sections: [] })).json().collapsed_sections, []);
});

test('only the sidebar sections can be folded away', async () => {
  const { one } = await setup();
  assert.equal((await one('PATCH', '/preferences', { collapsed_sections: ['nope'] })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { collapsed_sections: 'library' })).statusCode, 400);
});
