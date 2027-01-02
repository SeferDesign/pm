// The tests that guard what would hurt most if it broke quietly: who may call what, what a refresh may delete, and the database
// migrations numbering that two branches can collide on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { migrations } from '../src/db/schema.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';

test('migrations are numbered once each, in order, with no gaps, so two branches cannot both claim a number unnoticed', () => {
  const versions = migrations.map(([version]) => version);
  assert.deepEqual(versions, versions.map((_, index) => index + 1));
  assert.ok(migrations.every(([, statement]) => typeof statement === 'string' && statement.trim().length > 10));
});

test('every route needs a credential except the ones deliberately public, including the newer ones', async () => {
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 'secret', settings: { tokenKey: key }, sync: async () => ({}), oauth: { appUrl: 'https://pm.localhost', tokenKey: key } });
  const guarded = [
    ['GET', '/v1/tasks'], ['GET', '/v1/tasks/1/pull-request'], ['POST', '/v1/tasks/1/pull-request/rerun'], ['PATCH', '/v1/tasks/1'],
    ['GET', '/v1/webhooks'], ['POST', '/v1/webhooks/github/secret'], ['POST', '/v1/webhooks/clickup/create'],
    ['POST', '/v1/accounts/jira/token'], ['GET', '/v1/accounts'], ['GET', '/v1/sync'], ['POST', '/v1/sync'],
    ['POST', '/v1/launches'], ['POST', '/v1/launches/claim'], ['GET', '/v1/plans'], ['POST', '/v1/plans'], ['POST', '/v1/plans/1/lock'],
    ['GET', '/v1/planning/settings'], ['POST', '/v1/mcp'], ['GET', '/v1/overview'], ['GET', '/v1/search?q=ab']
  ];
  for (const [method, url] of guarded) {
    const response = await inject(app, { method, url, payload: method === 'GET' ? undefined : {} });
    assert.equal(response.statusCode, 401, `${method} ${url} answered ${response.statusCode} without a credential`);
  }
  // A webhook is public, but only believed when signed: without a secret it is refused, not accepted and not hidden.
  const hook = await inject(app, { method: 'POST', url: '/v1/webhooks/github', payload: { zen: 'x' } });
  assert.equal(hook.statusCode, 401);
  assert.match(hook.json().error, /signature/);
  assert.equal((await inject(app, { url: '/v1/health' })).statusCode, 200);
});

test('a refresh of some projects (what a webhook triggers) never removes the tasks of the others', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.saveAccount({ provider: 'github', external_id: '1', login: 'rob', token_encrypted: encryptToken('tok', key) });
  const one = await store.createProject({ client_id: client.id, slug: 'one', name: 'One', github_repos: ['acme/one'], assigned_only: false });
  const two = await store.createProject({ client_id: client.id, slug: 'two', name: 'Two', github_repos: ['acme/two'], assigned_only: false });
  const issue = (repo, number, title) => ({ number, title, state: 'open', html_url: `https://github.com/${repo}/issues/${number}`, labels: [], assignees: [] });
  let current = { 'acme/one': [issue('acme/one', 1, 'First')], 'acme/two': [issue('acme/two', 2, 'Second')] };
  const fetch = async (url) => {
    const repo = String(url).match(/repos\/(acme\/\w+)\/issues/)?.[1];
    return repo ? { ok: true, status: 200, headers: new Headers(), json: async () => current[repo] } : { ok: true, status: 200, headers: new Headers(), json: async () => ({}) };
  };
  await runSync(store, { sources: ['github'], settings: { tokenKey: key }, fetch, now: new Date('2030-01-01T10:00:00Z') });
  assert.deepEqual(store.tasks.map((task) => task.title).sort(), ['First', 'Second']);

  // Only project one is refreshed; project two's task is not in what that read saw, and must stay.
  current = { 'acme/one': [issue('acme/one', 1, 'First, renamed')], 'acme/two': [] };
  await runSync(store, { sources: ['github'], projectIds: [one.id], settings: { tokenKey: key }, fetch, now: new Date('2030-01-01T10:05:00Z') });
  assert.deepEqual(store.tasks.filter((task) => task.state !== 'done').map((task) => task.title).sort(), ['First, renamed', 'Second']);
  assert.equal(two.id !== one.id, true);

  // A full refresh does notice that project two's task is gone.
  await runSync(store, { sources: ['github'], settings: { tokenKey: key }, fetch, now: new Date('2030-01-01T10:10:00Z') });
  assert.equal(store.tasks.some((task) => task.title === 'Second' && task.state !== 'done' && !task.vanished), false);
});
