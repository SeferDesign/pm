import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { ruled } from '../src/routing/access.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('write alone does not reach email or the Mac', async () => {
  const store = new MemoryStore();
  store.users.push({ id: 1, email: 'owner@example.test' });
  await store.createApiKey(1, { label: 'writer', key: 'writer', scope: 'read write' });
  await store.createApiKey(1, { label: 'full', key: 'full' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const as = (key) => async (method, url, payload) => (await inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${key}` }, payload })).statusCode;
  const refused = [['GET', '/email/1/t1'], ['GET', '/Email/1/t1/'], ['POST', '/launches', {}], ['POST', '/launches/recover', {}], ['POST', '/overnight', {}], ['POST', '/overnight/1/start'], ['POST', '/overnight/1/pull-request'], ['POST', '/overnight/1/comment'], ['DELETE', '/overnight/1'], ['POST', '/Launches/', {}], ['POST', '/updates', {}], ['POST', '/picks', {}],
    ['PATCH', '/settings', { pm_repo: '/tmp/x' }], ['PATCH', '/settings', { agent_app: 't3' }], ['PATCH', '/settings', { research_app: 'claude' }],
    ['POST', '/projects', { repos: ['/tmp/x'] }], ['PATCH', '/projects/site', { repo_path: '/tmp/x' }],
    ['PUT', '/tasks/1/schedule', { agent: { type: 'coding' } }], ['POST', '/tasks', { schedule: { agent: { type: 'coding' } } }]];
  for (const [method, url, payload] of refused) {
    assert.equal(await as('writer')(method, url, payload), 403, `${method} ${url}`);
    assert.notEqual(await as('full')(method, url, payload), 403, `${method} ${url}`);
  }
  assert.equal(await as('writer')('PATCH', '/settings', { stale_days: 40 }), 200);
  // Giving up Run in a header is honored too, as the Mac app's chat does.
  const gaveUp = await inject(app, { method: 'POST', url: '/v1/launches', headers: { authorization: 'Bearer full', 'x-pm-no-run': '1' }, payload: {} });
  assert.equal(gaveUp.statusCode, 403);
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

// What changes something and is fine with `write` alone. A new route goes here or gets a rule in access.js, on purpose.
// (The AI questions among them, such as plans, drafts and recommendations, are asked with no tools.)
const fineWithWrite = new Set(`
DELETE /notes/pm/:id
DELETE /notifications/devices/:token
DELETE /plans/:id
DELETE /projects/:ref
DELETE /projects/:ref/milestones/:id
DELETE /tasks/:id
DELETE /tasks/:id/comments/:comment
DELETE /tasks/:id/threads/:thread
DELETE /tasks/:id/wrap-up
PATCH /calendars/:id
PATCH /notifications/settings
PATCH /planning/settings
PATCH /plans/:id
PATCH /preferences
PATCH /projects/:ref/milestones/:id
PATCH /tasks/:id
PATCH /tasks/:id/comments/:comment
POST /attention/mentions/dismiss
POST /calendars/sync
POST /capacity/relieve
POST /clients/:ref/update-sent
POST /images
POST /onboarding
POST /projects/:ref/milestones
POST /release/check
POST /sync
POST /webhooks/:source
POST /wrapup/carry
POST /notes/pm
POST /notes/pm/:id/call-summary
POST /notes/pm/:id/resolve-conflict
POST /notes/pm/:id/restore
POST /notes/pm/:id/speaker-names
POST /notes/pm/:id/tasks
POST /notes/sync
POST /notes/sync/report
PUT /notes/pm/:id
POST /notifications/build
POST /notifications/devices
POST /notifications/digest
POST /notifications/local/claim
POST /notifications/seen
POST /notifications/test
POST /plans
POST /plans/:id/lock
POST /plans/:id/proposal
POST /plans/:id/rerun
POST /plans/:id/revise
POST /plans/:id/tasks
POST /plans/:id/unlock
PUT /plans/:id/ignored
POST /recommendations
POST /tasks/:id/nudge
POST /tasks/:id/pull-request/rerun
POST /tasks/:id/threads
POST /tasks/:id/wrap-up
POST /tasks/:id/wrap-up/draft
POST /tasks/batch
POST /tasks/from-text
POST /workflows/client-pause/:client/apply
POST /workflows/client-pause/:client/draft
POST /workflows/client-pause/:client/resume
POST /workflows/meeting
POST /workflows/meeting-followup/:note/finish
POST /workflows/meeting-followup/:note/recap
POST /workflows/meeting-followup/:note/tasks
POST /workflows/scope
POST /workflows/scope/project
`.trim().split('\n'));

test('every route that changes something has a rule, or is named as fine with write', () => {
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const routes = (stack) => stack.flatMap((layer) => (layer.route
    ? Object.keys(layer.route.methods).map((method) => [method.toUpperCase(), layer.route.path])
    : layer.handle?.stack ? routes(layer.handle.stack) : []));
  const v1 = app.router.stack.map((layer) => layer.handle?.stack).find((stack) => stack && routes(stack).some(([, path]) => path === '/overnight'));
  const unruled = routes(v1).filter(([method, path]) => !['GET', 'HEAD'].includes(method) && !ruled(method, path.replace(/:\w+/g, '1')))
    .map(([method, path]) => `${method} ${path}`);
  assert.deepEqual([...new Set(unruled)].sort(), [...fineWithWrite].sort());
});
