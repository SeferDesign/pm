import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('write alone does not reach email or the Mac', async () => {
  const store = new MemoryStore();
  store.users.push({ id: 1, email: 'owner@example.test' });
  await store.createApiKey(1, { label: 'writer', key: 'writer', scope: 'read write' });
  await store.createApiKey(1, { label: 'full', key: 'full' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const as = (key) => async (method, url, payload) => (await inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${key}` }, payload })).statusCode;
  const refused = [['GET', '/email/1/t1'], ['GET', '/Email/1/t1/'], ['POST', '/launches', {}], ['POST', '/Launches/', {}], ['POST', '/updates', {}], ['POST', '/picks', {}],
    ['PATCH', '/settings', { pm_repo: '/tmp/x' }], ['PATCH', '/settings', { agent_app: 't3' }], ['PATCH', '/settings', { research_app: 'claude' }],
    ['POST', '/projects', { repos: ['/tmp/x'] }], ['PATCH', '/projects/site', { repo_path: '/tmp/x' }],
    ['PUT', '/tasks/1/schedule', { agent: { type: 'coding' } }], ['POST', '/tasks', { schedule: { agent: { type: 'coding' } } }]];
  for (const [method, url, payload] of refused) {
    assert.equal(await as('writer')(method, url, payload), 403, `${method} ${url}`);
    assert.notEqual(await as('full')(method, url, payload), 403, `${method} ${url}`);
  }
  assert.equal(await as('writer')('PATCH', '/settings', { stale_days: 40 }), 200);
});

test('email, accounts, shared settings and agents are the owner’s alone', async () => {
  const store = new MemoryStore();
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test` });
    await store.createApiKey(id, { label: 'full', key: `user-${id}` });
  }
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const as = (key) => async (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${key}` }, payload });
  const ownersOnly = [['GET', '/email/1/t1'], ['PATCH', '/settings', { stale_days: 40 }], ['POST', '/accounts/github/token', {}], ['DELETE', '/accounts/1'],
    ['GET', '/accounts/github/repos'], ['POST', '/github/repos', {}], ['POST', '/biz/import', {}], ['POST', '/webhooks/github/secret', {}],
    ['POST', '/launches', {}], ['POST', '/launches/claim', {}], ['POST', '/launches/1/finish', {}], ['POST', '/threads/report', {}], ['PUT', '/agent/skills', {}]];
  for (const [method, url, payload] of ownersOnly) {
    const refused = await as('user-2')(method, url, payload);
    assert.equal(refused.json().code, 'owner_only', `${method} ${url}`);
    for (const key of ['user-1', 't']) assert.notEqual((await as(key)(method, url, payload)).statusCode, 403, `${key} ${method} ${url}`);
  }
  assert.equal((await as('user-2')('GET', '/accounts')).statusCode, 200);
  assert.equal((await as('user-2')('GET', '/settings')).statusCode, 200);
  assert.equal((await as('user-2')('PATCH', '/preferences', {})).statusCode, 200);
});

test('write alone does not tell agents what to do, start the AI from a comment or act as pm agent', async () => {
  const store = new MemoryStore();
  store.users.push({ id: 1, email: 'owner@example.test' });
  await store.createApiKey(1, { label: 'writer', key: 'writer', scope: 'read write' });
  await store.createApiKey(1, { label: 'full', key: 'full' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const as = (key) => async (method, url, payload) => (await inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${key}` }, payload })).statusCode;
  const fields = ['instructions', 'auto_merge', 'auto_pr', 'base_branch', 'agent_app', 'research_app', 'agent_provider', 'agent_model'];
  const refused = [
    ...fields.flatMap((field) => [['POST', '/projects', { [field]: 'x' }], ['PATCH', '/projects/site', { [field]: 'x' }], ['POST', '/clients', { [field]: 'x' }], ['PATCH', '/clients/acme', { [field]: 'x' }]]),
    ...['/ai go', '  @agent: go', '\\/ai go', '&#47;ai go', '<!-- x -->/bot go', '\u200B/pm go'].map((body) => ['POST', '/tasks/1/comments', { body }]),
    ['POST', '/launches/claim', {}], ['POST', '/launches/1/progress', {}], ['POST', '/launches/1/finish', {}], ['POST', '/threads/adopt', {}], ['POST', '/threads/report', {}], ['PUT', '/agent/skills', {}]
  ];
  for (const [method, url, payload] of refused) {
    assert.equal(await as('writer')(method, url, payload), 403, `${method} ${url} ${JSON.stringify(payload)}`);
    assert.notEqual(await as('full')(method, url, payload), 403, `${method} ${url}`);
  }
  assert.notEqual(await as('writer')('POST', '/tasks/1/comments', { body: 'Ask the AI about /ai later' }), 403);
  assert.notEqual(await as('writer')('PATCH', '/clients/acme', { color: '#000000' }), 403);
});
