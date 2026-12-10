import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { startSyncWorker } from '../src/jobs/sync-worker.js';
import { MemoryStore } from '../test-support/memory-store.js';

const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };
const key = 'a'.repeat(32);
const sign = (secret, body) => createHmac('sha256', secret).update(body).digest('hex');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const site = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repo: 'Acme/Site' });
  await store.createProject({ client_id: client.id, slug: 'other', name: 'Other', github_repo: 'acme/other' });
  const refreshed = [];
  const app = createApp({ store, apiAccessToken: token, settings: { tokenKey: key }, sync: async (options) => { refreshed.push(options); return {}; }, webhookDebounceMs: 10, publicApiUrl: 'https://api.example.com' });
  const secretFor = async (source, secret) => (await inject(app, { method: 'POST', url: `/v1/webhooks/${source}/secret`, headers: auth, payload: secret ? { secret } : {} })).json().secret;
  const post = (source, body, headers) => inject(app, { method: 'POST', url: `/v1/webhooks/${source}`, headers: { 'content-type': 'application/json', ...headers }, payload: body });
  return { app, store, site, refreshed, secretFor, post };
}

test('a GitHub webhook signed with the secret refreshes just that repository, and a bad one does nothing', async () => {
  const { site, refreshed, secretFor, post, store } = await setup();
  const body = JSON.stringify({ action: 'opened', repository: { full_name: 'acme/site' } });
  // Nothing is believed before a secret is set.
  assert.equal((await post('github', body, { 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${sign('guess', body)}` })).statusCode, 401);
  const secret = await secretFor('github');
  assert.equal((await post('github', body, { 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${sign('wrong', body)}` })).statusCode, 401);
  assert.equal((await post('github', body, { 'x-github-event': 'issues' })).statusCode, 401);
  assert.equal(refreshed.length, 0);

  const signed = { 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${sign(secret, body)}` };
  assert.equal((await post('github', body, signed)).statusCode, 202);
  // Two events close together are read once.
  assert.equal((await post('github', body, signed)).statusCode, 202);
  await wait(60);
  assert.deepEqual(refreshed, [{ sources: ['github'], projectIds: [site.id] }]);

  // A repository pm does not follow, and an event that changes no task, are acknowledged and ignored.
  const elsewhere = JSON.stringify({ repository: { full_name: 'acme/unknown' } });
  assert.equal((await post('github', elsewhere, { 'x-github-event': 'issues', 'x-hub-signature-256': `sha256=${sign(secret, elsewhere)}` })).json().refreshing, false);
  assert.equal((await post('github', body, { 'x-github-event': 'star', 'x-hub-signature-256': `sha256=${sign(secret, body)}` })).json().refreshing, false);
  await wait(40);
  assert.equal(refreshed.length, 1);
  assert.ok(await store.getSetting('webhook_seen_at_github'));
});

test('Linear and ClickUp webhooks are checked with their own headers, and Linear replays are refused', async () => {
  const { refreshed, secretFor, post } = await setup();
  const linearSecret = await secretFor('linear', 'secret-from-linear');
  const fresh = JSON.stringify({ type: 'Issue', action: 'update', webhookTimestamp: Date.now(), data: {} });
  assert.equal((await post('linear', fresh, { 'linear-signature': sign(linearSecret, fresh) })).statusCode, 202);
  const old = JSON.stringify({ type: 'Issue', webhookTimestamp: Date.now() - 3_600_000 });
  assert.equal((await post('linear', old, { 'linear-signature': sign(linearSecret, old) })).statusCode, 401);

  const clickupSecret = await secretFor('clickup');
  const task = JSON.stringify({ event: 'taskUpdated', task_id: 'abc' });
  assert.equal((await post('clickup', task, { 'x-signature': sign(clickupSecret, task) })).statusCode, 202);
  assert.equal((await post('clickup', task, { 'x-signature': sign(linearSecret, task) })).statusCode, 401);
  await wait(60);
  assert.deepEqual(refreshed.map((item) => [item.sources[0], item.projectIds]).sort(), [['clickup', null], ['linear', null]]);
});

test('the webhook list says where to send them and which sources are live; secrets are never listed', async () => {
  const { app, secretFor, post } = await setup();
  const before = (await inject(app, { url: '/v1/webhooks', headers: auth })).json();
  assert.deepEqual(before.webhooks.map((item) => [item.source, item.secret_set, item.live]), [['github', false, false], ['clickup', false, false], ['linear', false, false], ['jira', false, false]]);
  assert.equal(before.webhooks[0].url, 'https://api.example.com/v1/webhooks/github');
  const secret = await secretFor('github');
  const body = JSON.stringify({ repository: { full_name: 'acme/site' } });
  await post('github', body, { 'x-github-event': 'ping', 'x-hub-signature-256': `sha256=${sign(secret, body)}` });
  const after = await inject(app, { url: '/v1/webhooks', headers: auth });
  assert.equal(after.body.includes(secret), false);
  assert.deepEqual([after.json().webhooks[0].secret_set, after.json().webhooks[0].live, after.json().webhooks[0].count], [true, true, 1]);
  // Setting a secret needs a signed-in user.
  assert.equal((await inject(app, { method: 'POST', url: '/v1/webhooks/github/secret' })).statusCode, 401);
});

test('the timed sync backs off for a source that is live, and still covers the rest', async () => {
  const store = new MemoryStore();
  await store.setSetting('webhook_seen_at_github', new Date().toISOString());
  const runs = [];
  const stop = startSyncWorker(store, { minutes: 0.001, fallbackMinutes: 60, log: { warn() {}, error() {} }, sync: async (_store, options) => { runs.push(options.sources); return {}; } });
  await wait(3300);
  stop();
  // The first tick refreshes everything; the later ones skip GitHub, which is live.
  assert.deepEqual(runs[0], ['markdown', 'github', 'clickup', 'linear', 'jira']);
  assert.ok(runs.length > 1 && runs.slice(1).every((sources) => !sources.includes('github') && sources.includes('linear')));
});
