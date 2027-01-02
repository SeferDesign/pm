import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createState, decryptToken, encryptToken, loadCredentials, readState } from '../src/accounts.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const oauth = {
  github: { clientId: 'gh-id', clientSecret: 'gh-secret' },
  clickup: { clientId: 'cu-id', clientSecret: 'cu-secret' },
  appUrl: 'https://pm.localhost',
  tokenKey: key
};

test('tokens are encrypted and only open with the same key', () => {
  const sealed = encryptToken('gho_secret', key);
  assert.doesNotMatch(sealed, /gho_secret/);
  assert.equal(decryptToken(sealed, key), 'gho_secret');
  assert.throws(() => decryptToken(sealed, 'other-key'));
});

test('a sign-in state is signed, for one provider, and expires', () => {
  const state = createState('github', key, { returnTo: '/projects/1', now: 1000 });
  assert.deepEqual(readState(state, 'github', key, 2000), { returnTo: '/projects/1', extra: null });
  assert.throws(() => readState(state, 'clickup', key, 2000), /different service/);
  assert.throws(() => readState(state, 'github', 'other-key', 2000), /not from pm/);
  assert.throws(() => readState(state, 'github', key, 1000 + 16 * 60 * 1000), /too long/);
  assert.deepEqual(readState(createState('github', key, { returnTo: '//evil.example' }), 'github', key), { returnTo: null, extra: null });
});

function fakeProviders() {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, options });
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === 'https://github.com/login/oauth/access_token') return ok({ access_token: 'gho_new', scope: 'repo' });
    if (url === 'https://api.github.com/user') return ok({ id: 42, login: 'octo', name: 'Octo Cat', avatar_url: 'https://a/x.png' });
    if (url === 'https://api.clickup.com/api/v2/oauth/token') return ok({ access_token: 'cu_new' });
    if (url === 'https://api.clickup.com/api/v2/user') return ok({ user: { id: 7, username: 'rob' } });
    if (url === 'https://api.clickup.com/api/v2/team') return ok({ teams: [{ id: '1', name: 'Acme Workspace' }] });
    throw new Error(`unexpected ${url}`);
  };
  return { fetch, calls };
}

test('connecting accounts: authorize, callback, list without tokens, and disconnect', async () => {
  const store = new MemoryStore();
  const { fetch, calls } = fakeProviders();
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), oauth, fetch });

  const started = (await inject(app, { method: 'POST', url: '/v1/accounts/github/authorize', headers: auth, payload: { return_to: '/accounts' } })).json();
  const url = new URL(started.url);
  assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://pm.localhost/connect/github/callback');

  const forged = await inject(app, { method: 'POST', url: '/v1/accounts/github/callback', headers: auth, payload: { code: 'c', state: 'nope.nope' } });
  assert.equal(forged.statusCode, 400);

  const done = await inject(app, { method: 'POST', url: '/v1/accounts/github/callback', headers: auth, payload: { code: 'c1', state: url.searchParams.get('state') } });
  assert.equal(done.statusCode, 201);
  assert.deepEqual([done.json().account.login, done.json().return_to], ['octo', '/accounts']);
  assert.equal(JSON.parse(calls[0].options.body).code, 'c1');

  const clickupState = new URL((await inject(app, { method: 'POST', url: '/v1/accounts/clickup/authorize', headers: auth })).json().url).searchParams.get('state');
  await inject(app, { method: 'POST', url: '/v1/accounts/clickup/callback', headers: auth, payload: { code: 'c2', state: clickupState } });
  assert.equal(calls.find((call) => call.url.endsWith('/v2/user')).options.headers.Authorization, 'Bearer cu_new');

  const listed = (await inject(app, { url: '/v1/accounts', headers: auth })).json();
  assert.deepEqual(listed.accounts.map((account) => [account.provider, account.login, account.name]), [['github', 'octo', 'Octo Cat'], ['clickup', 'rob', 'Acme Workspace']]);
  assert.ok(listed.accounts.every((account) => !('token_encrypted' in account)));
  assert.equal(decryptToken(store.accounts[0].token_encrypted, key), 'gho_new');
  assert.equal(listed.providers.github.oauth, true);

  assert.equal((await inject(app, { method: 'DELETE', url: '/v1/accounts/1', headers: auth })).statusCode, 204);
  assert.equal(store.accounts.length, 1);
});

test('sign-in without app credentials says what to set', async () => {
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, oauth: { ...oauth, clickup: {} } });
  const response = await inject(app, { method: 'POST', url: '/v1/accounts/clickup/authorize', headers: auth });
  assert.equal(response.statusCode, 409);
  assert.match(response.json().error, /CLICKUP_CLIENT_ID/);
});

test('projects use their pinned account, or whichever connected account can read them', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.saveAccount({ provider: 'github', external_id: '1', login: 'work', token_encrypted: encryptToken('tok-work', key) });
  await store.saveAccount({ provider: 'github', external_id: '2', login: 'personal', token_encrypted: encryptToken('tok-personal', key) });
  await store.createProject({ client_id: client.id, slug: 'a', name: 'A', github_repos: ['acme/a'] });
  await store.createProject({ client_id: client.id, slug: 'b', name: 'B', github_repos: ['mine/b'], github_account_id: 1, assigned_only: false });
  const used = [];
  const fetch = async (url, { headers }) => {
    used.push([url.split('/repos/')[1].split(/\/(?:issues|pulls)/)[0], headers.Authorization, new URL(url).searchParams.get('assignee')]);
    // Only the personal account can see acme/a; mine/b is visible to nobody but is pinned to "work".
    if (url.includes('acme/a/pulls') && headers.Authorization === 'Bearer tok-personal') return { ok: true, json: async () => [] };
    if (url.includes('acme/a') && headers.Authorization === 'Bearer tok-personal') return { ok: true, json: async () => [{ number: 1, title: 'Bug', state: 'open' }] };
    return { ok: false, status: 404, json: async () => ({ message: 'Not Found' }) };
  };
  const results = await runSync(store, { sources: ['github'], settings: { tokenKey: key }, fetch });
  // Each account filters by its own login (no lookup needed), and also reads the pull requests that login wrote or is asked to review; project b pulls everything.
  // Projects and a repository's lists are read at the same time, so what was asked matters here, not the order.
  assert.deepEqual(used.map((line) => line.join(' ')).sort(), [
    ['acme/a', 'Bearer tok-personal', null], ['acme/a', 'Bearer tok-personal', 'personal'], ['acme/a', 'Bearer tok-work', null], ['acme/a', 'Bearer tok-work', 'work'], ['mine/b', 'Bearer tok-work', null]
  ].map((line) => line.join(' ')).sort());
  assert.equal(store.tasks.length, 1);
  assert.equal(results.github.ok, false);
  assert.match(results.github.message, /work: GitHub mine\/b: Not Found/);
  // Only the project that failed is named as a problem.
  assert.deepEqual((await store.listSyncRuns()).find((run) => run.source === 'github').problems.map((problem) => problem.name), ['B']);
});

test('a project can be pinned to an account by login, and unpinned', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.saveAccount({ provider: 'clickup', external_id: '9', login: 'rob', token_encrypted: 'x' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), oauth });
  const made = await inject(app, { method: 'POST', url: '/v1/projects', headers: auth, payload: { client: 'acme', name: 'Site', clickup_targets: ['5'], clickup_account: 'rob' } });
  assert.deepEqual([made.json().clickup_account_id, made.json().assigned_only], [1, true]);
  const everyone = await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { assigned_only: false } });
  assert.equal(everyone.json().assigned_only, false);
  const bad = await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { github_account: 'ghost' } });
  assert.equal(bad.statusCode, 400);
  const cleared = await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { clickup_account: '' } });
  assert.equal(cleared.json().clickup_account_id, null);
});

test('an account can be checked, disabled, enabled again only if it still works, and reconnected', async () => {
  const store = new MemoryStore();
  const github = await store.saveAccount({ provider: 'github', external_id: '42', login: 'octo', token_encrypted: encryptToken('gho_old', key) });
  assert.deepEqual([github.status, github.disabled], ['ok', false]);
  let alive = true;
  const fetch = async (url, { headers } = {}) => {
    if (url === 'https://api.github.com/user') {
      return alive && headers.Authorization === 'Bearer gho_old'
        ? { ok: true, status: 200, json: async () => ({ id: 42, login: 'octo' }) }
        : { ok: false, status: 401, json: async () => ({ message: 'Bad credentials' }) };
    }
    throw new Error(`unexpected ${url}`);
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const post = (path) => inject(app, { method: 'POST', url: `/v1/accounts/${path}`, headers: auth });
  const credentials = () => loadCredentials(store, { tokenKey: key }, { fetch });

  // A working account checks out; one the provider turns down is marked as needing a new sign-in.
  assert.deepEqual([(await post('1/check')).json().status, (await store.getAccount(1)).status], ['ok', 'ok']);
  alive = false;
  const failed = (await post('1/check')).json();
  assert.equal(failed.status, 'needs_reconnect');
  assert.match(failed.account.status_message, /needs connecting again/);
  alive = true;
  assert.equal((await post('1/check')).json().account.status, 'ok');

  // Disabled: kept, but no sync or pinned project reads with it.
  assert.equal((await credentials()).github.length, 1);
  assert.equal((await post('1/disable')).json().account.disabled, true);
  assert.equal((await credentials()).github.length, 0);

  // Enabling tests it first. While it fails it stays off and the client is told to reconnect.
  alive = false;
  const refused = (await post('1/enable')).json();
  assert.deepEqual([refused.working, refused.account.disabled, refused.account.status], [false, true, 'needs_reconnect']);
  alive = true;
  const enabled = (await post('1/enable')).json();
  assert.deepEqual([enabled.working, enabled.account.disabled, enabled.account.status], [true, false, 'ok']);
  assert.equal((await credentials()).github.length, 1);

  // Reconnecting is signing in again: the same person gets the new token, and a disabled or broken account is back on.
  await store.setAccountDisabled(1, true);
  await store.setAccountStatus(1, 'needs_reconnect', 'gone');
  const state = new URL((await inject(app, { method: 'POST', url: '/v1/accounts/github/authorize', headers: auth })).json().url).searchParams.get('state');
  const again = async (url) => (url === 'https://github.com/login/oauth/access_token'
    ? { ok: true, status: 200, json: async () => ({ access_token: 'gho_new' }) }
    : { ok: true, status: 200, json: async () => ({ id: 42, login: 'octo' }) });
  const reconnecting = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch: again });
  assert.equal((await inject(reconnecting, { method: 'POST', url: '/v1/accounts/github/callback', headers: auth, payload: { code: 'c', state } })).statusCode, 201);
  assert.equal(store.accounts.length, 1);
  assert.deepEqual([(await store.getAccount(1)).disabled, (await store.getAccount(1)).status], [false, 'ok']);
  assert.equal(decryptToken(store.accounts[0].token_encrypted, key), 'gho_new');

  // A provider that cannot be reached says nothing about the account: it is not marked, and cannot be enabled.
  await store.setAccountDisabled(1, true);
  const down = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch: async () => { throw new Error('offline'); } });
  const unreachable = await inject(down, { method: 'POST', url: '/v1/accounts/1/enable', headers: auth });
  assert.equal(unreachable.statusCode, 502);
  assert.deepEqual([(await store.getAccount(1)).disabled, (await store.getAccount(1)).status], [true, 'ok']);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/accounts/99/check', headers: auth })).statusCode, 404);
});
