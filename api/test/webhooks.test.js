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
  const site = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['Acme/Site'] });
  await store.createProject({ client_id: client.id, slug: 'other', name: 'Other', github_repos: ['acme/other'] });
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
  const { app, refreshed, secretFor, post } = await setup();
  const linearSecret = await secretFor('linear', 'secret-from-linear');
  const fresh = JSON.stringify({ type: 'Issue', action: 'update', webhookTimestamp: Date.now(), data: {} });
  assert.equal((await post('linear', fresh, { 'linear-signature': sign(linearSecret, fresh) })).statusCode, 202);
  const old = JSON.stringify({ type: 'Issue', webhookTimestamp: Date.now() - 3_600_000 });
  assert.equal((await post('linear', old, { 'linear-signature': sign(linearSecret, old) })).statusCode, 401);

  // pm cannot choose Linear's or ClickUp's secret, so asking it to make one is refused (and keeps the secret that is there).
  assert.equal((await inject(app, { method: 'POST', url: '/v1/webhooks/linear/secret', headers: auth, payload: {} })).statusCode, 400);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/webhooks/clickup/secret', headers: auth, payload: {} })).statusCode, 400);
  assert.equal((await post('linear', fresh, { 'linear-signature': sign(linearSecret, fresh) })).statusCode, 202);

  const clickupSecret = await secretFor('clickup', 'secret-from-clickup');
  const task = JSON.stringify({ event: 'taskUpdated', task_id: 'abc' });
  assert.equal((await post('clickup', task, { 'x-signature': sign(clickupSecret, task) })).statusCode, 202);
  assert.equal((await post('clickup', task, { 'x-signature': sign(linearSecret, task) })).statusCode, 401);
  await wait(60);
  // The two Linear events are one refresh when they land inside the debounce, and two when a slow machine spreads them out; either is right.
  assert.deepEqual([...new Set(refreshed.map((item) => `${item.sources[0]}:${item.projectIds}`))].sort(), ['clickup:null', 'linear:null']);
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
  assert.deepEqual(runs[0], ['github', 'clickup', 'linear', 'jira', 'bitbucket']);
  assert.ok(runs.length > 1 && runs.slice(1).every((sources) => !sources.includes('github') && sources.includes('linear')));
});

test('pm makes the Linear webhook with a secret it chooses, once, and says when Linear refuses', async () => {
  const calls = [];
  let existing = [];
  let refuse = false;
  const fetch = async (_url, init) => {
    const { query, variables } = JSON.parse(init.body);
    calls.push({ query, variables });
    const reply = (data, errors) => ({ ok: true, status: 200, json: async () => ({ data, errors }) });
    if (query.includes('organization')) return reply({ organization: { id: 'org1', name: 'Acme' } });
    if (query.includes('webhooks(')) return reply({ webhooks: { nodes: existing } });
    if (refuse) return reply(null, [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }]);
    existing = [{ id: 'w1', url: variables.input.url, secret: variables.input.secret, enabled: true }];
    return reply({ webhookCreate: { success: true } });
  };
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: token, settings: { tokenKey: key, linearToken: 'lin_api_test' }, sync: async () => ({}), fetch, webhookDebounceMs: 10, publicApiUrl: 'https://api.example.com' });
  const create = async () => (await inject(app, { method: 'POST', url: '/v1/webhooks/linear/create', headers: auth, payload: {} })).json();

  const first = await create();
  assert.deepEqual([first.made, first.problems], [['Acme'], []]);
  const input = calls.find((call) => call.variables?.input).variables.input;
  assert.equal(input.url, 'https://api.example.com/v1/webhooks/linear');
  assert.equal(input.allPublicTeams, true);
  // What Linear then sends is believed, because it is signed with the secret pm gave.
  const body = JSON.stringify({ type: 'Issue', webhookTimestamp: Date.now() });
  assert.equal((await inject(app, { method: 'POST', url: '/v1/webhooks/linear', headers: { 'content-type': 'application/json', 'linear-signature': sign(input.secret, body) }, payload: body })).statusCode, 202);

  // Pressing it again finds the webhook that is there and makes no second one.
  const second = await create();
  assert.deepEqual(second.made, ['Acme (already there)']);
  assert.equal(calls.filter((call) => call.variables?.input).length, 1);

  // A connection that is not allowed to make webhooks gets a plain explanation, not a stack trace.
  existing = [];
  refuse = true;
  const refused = await create();
  assert.deepEqual(refused.made, []);
  assert.match(refused.problems[0], /workspace admins.*Forbidden/);
});

test('connecting Linear makes its webhook straight away when pm has a public address, and not on a local one', async () => {
  const created = [];
  const fetch = async (url, init) => {
    const reply = (data) => ({ ok: true, status: 200, json: async () => data });
    if (url === 'https://api.linear.app/oauth/token') return reply({ access_token: 'access', refresh_token: 'refresh', expires_in: 86399 });
    const { query, variables } = JSON.parse(init.body);
    if (query.includes('viewer')) return reply({ data: { viewer: { id: 'user-1', name: 'Rob', displayName: 'rob', organization: { name: 'Acme' } } } });
    if (query.includes('organization')) return reply({ data: { organization: { id: 'org1', name: 'Acme' } } });
    if (query.includes('webhooks(')) return reply({ data: { webhooks: { nodes: [] } } });
    created.push(variables.input);
    return reply({ data: { webhookCreate: { success: true } } });
  };
  const connect = async (publicApiUrl) => {
    const oauth = { github: {}, clickup: {}, linear: { clientId: 'id', clientSecret: 'secret' }, appUrl: 'https://pm.example.com', tokenKey: key };
    const store = new MemoryStore();
    const app = createApp({ store, apiAccessToken: token, settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch, publicApiUrl });
    const started = (await inject(app, { method: 'POST', url: '/v1/accounts/linear/authorize', headers: auth })).json();
    const state = new URL(started.url).searchParams.get('state');
    assert.equal((await inject(app, { method: 'POST', url: '/v1/accounts/linear/callback', headers: auth, payload: { code: 'c', state } })).statusCode, 201);
    await wait(50);
    return store;
  };
  await connect('https://localhost:9543');
  assert.equal(created.length, 0);
  const store = await connect('https://api.example.com');
  assert.equal(created.length, 1);
  assert.equal(created[0].url, 'https://api.example.com/v1/webhooks/linear');
  assert.ok(await store.getSetting('webhook_secrets_linear'));
});
