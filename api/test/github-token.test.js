import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { credentialsFor, decryptToken, encryptToken, loadCredentials, readWithCredentials, renewToken } from '../src/accounts.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const oauth = { github: { clientId: 'gh-id', clientSecret: 'gh-secret' }, clickup: {}, linear: {}, appUrl: 'https://pm.localhost', tokenKey: key };
const hoursFromNow = (hours) => new Date(Date.now() + hours * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// GitHub's token endpoint: a sign-in code or a refresh token in, a numbered token pair out.
function fakeGithub({ expiring = true } = {}) {
  const requests = [];
  const fetch = async (url, options = {}) => {
    if (url === 'https://github.com/login/oauth/access_token') {
      const body = JSON.parse(options.body);
      requests.push(body);
      if (body.refresh_token === 'revoked') return reply({ error: 'bad_refresh_token', error_description: 'The refresh token passed is incorrect or expired.' });
      const round = requests.length;
      return reply({ access_token: `ghu_${round}`, scope: 'repo', ...(expiring && { refresh_token: `ghr_${round}`, expires_in: 28800, refresh_token_expires_in: 15811200 }) });
    }
    if (url === 'https://api.github.com/user') return reply({ id: 42, login: 'octo', name: 'Octo Cat' });
    throw new Error(`unexpected ${url}`);
  };
  return { fetch, requests };
}

const saveAccount = (store, fields) => store.saveAccount({ provider: 'github', external_id: '42', login: 'octo', token_encrypted: encryptToken('ghu_old', key), ...fields });

test('connecting GitHub keeps the refresh token and expiry when GitHub expires tokens', async () => {
  const store = new MemoryStore();
  const { fetch, requests } = fakeGithub();
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const { url } = (await inject(app, { method: 'POST', url: '/v1/accounts/github/authorize', headers: auth })).json();
  const state = new URL(url).searchParams.get('state');
  const done = await inject(app, { method: 'POST', url: '/v1/accounts/github/callback', headers: auth, payload: { code: 'c1', state } });
  assert.equal(done.statusCode, 201);
  assert.equal(requests[0].code, 'c1');
  assert.equal(decryptToken(store.accounts[0].token_encrypted, key), 'ghu_1');
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'ghr_1');
  assert.ok(Date.parse(`${store.accounts[0].token_expires_at}Z`) - Date.now() > 7 * 3600_000);
  assert.equal(JSON.stringify(done.json()).includes('ghu_1'), false);
});

test('a GitHub token that does not expire is stored as before, with nothing to renew', async () => {
  const store = new MemoryStore();
  const { fetch } = fakeGithub({ expiring: false });
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const { url } = (await inject(app, { method: 'POST', url: '/v1/accounts/github/authorize', headers: auth })).json();
  await inject(app, { method: 'POST', url: '/v1/accounts/github/callback', headers: auth, payload: { code: 'c1', state: new URL(url).searchParams.get('state') } });
  assert.deepEqual([store.accounts[0].refresh_token_encrypted, store.accounts[0].token_expires_at], [null, null]);
  const [credential] = (await loadCredentials(store, { tokenKey: key }, { oauth, fetch })).github;
  assert.equal(credential.token, 'ghu_1');
  assert.equal(credential.renew, undefined);
});

test('an expiring GitHub token is renewed before use, and the new refresh token is kept', async () => {
  const store = new MemoryStore();
  const { fetch, requests } = fakeGithub();
  await saveAccount(store, { refresh_token_encrypted: encryptToken('ghr_old', key), token_expires_at: hoursFromNow(0.05) });
  const [credential] = (await loadCredentials(store, { tokenKey: key }, { oauth, fetch })).github;
  assert.equal(credential.token, 'ghu_1');
  assert.deepEqual([requests[0].grant_type, requests[0].refresh_token, requests[0].client_secret], ['refresh_token', 'ghr_old', 'gh-secret']);
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'ghr_1');
  // Fresh for hours now: nothing more to renew.
  await loadCredentials(store, { tokenKey: key }, { oauth, fetch });
  assert.equal(requests.length, 1);
});

test('two syncs holding the same stale account row spend the refresh token only once', async () => {
  const store = new MemoryStore();
  const { fetch, requests } = fakeGithub();
  await saveAccount(store, { refresh_token_encrypted: encryptToken('ghr_old', key), token_expires_at: hoursFromNow(0.05) });
  const stale = { ...(await store.listAccounts({ withTokens: true }))[0] };
  assert.equal(await renewToken(store, stale, { tokenKey: key, oauth, fetch }), 'ghu_1');
  // The second one read its row before the first finished: it must pick up the saved token, not reuse ghr_old.
  assert.equal(await renewToken(store, stale, { tokenKey: key, oauth, fetch }), 'ghu_1');
  assert.equal(requests.length, 1);
});

test('GitHub turning a token down early renews it and reads again', async () => {
  const store = new MemoryStore();
  const { fetch, requests } = fakeGithub();
  await saveAccount(store, { refresh_token_encrypted: encryptToken('ghr_old', key), token_expires_at: hoursFromNow(6) });
  const credentials = await loadCredentials(store, { tokenKey: key }, { oauth, fetch });
  const tried = [];
  const read = async (token) => {
    tried.push(token);
    if (token === 'ghu_old') throw Object.assign(new Error('Bad credentials'), { status: 401 });
    return ['issue'];
  };
  assert.deepEqual(await readWithCredentials(credentialsFor({}, 'github', credentials), read, { what: 'GitHub acme/site' }), ['issue']);
  assert.deepEqual(tried, ['ghu_old', 'ghu_1']);
  assert.equal(requests.length, 1);
  assert.equal(decryptToken(store.accounts[0].token_encrypted, key), 'ghu_1');
});

test('a token GitHub keeps refusing says to connect again, and a plain 401 does too', async () => {
  const store = new MemoryStore();
  const { fetch } = fakeGithub();
  await saveAccount(store, { refresh_token_encrypted: encryptToken('revoked', key), token_expires_at: hoursFromNow(6) });
  const credentials = await loadCredentials(store, { tokenKey: key }, { oauth, fetch });
  const refused = async () => { throw Object.assign(new Error('Bad credentials'), { status: 401 }); };
  await assert.rejects(readWithCredentials(credentials.github, refused, { what: 'GitHub acme/site' }), /octo: needs connecting again \(GitHub: The refresh token passed is incorrect or expired\.\)/);
  await assert.rejects(readWithCredentials([{ label: 'octo', token: 'x' }], refused, { what: 'GitHub acme/site' }), /Bad credentials \(connect it again under Accounts\)/);
});

test('a hiccup while renewing keeps using a token that still works, and a lapsed one says it will retry', async () => {
  const store = new MemoryStore();
  const down = async () => reply({ message: 'Service unavailable' }, 503);
  await saveAccount(store, { refresh_token_encrypted: encryptToken('ghr_old', key), token_expires_at: hoursFromNow(0.05) });
  assert.equal((await loadCredentials(store, { tokenKey: key }, { oauth, fetch: down })).github[0].token, 'ghu_old');
  store.accounts[0].token_expires_at = hoursFromNow(-1);
  const [lapsed] = (await loadCredentials(store, { tokenKey: key }, { oauth, fetch: down })).github;
  assert.equal(lapsed.token, null);
  assert.match(lapsed.problem, /could not be renewed just now/);
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'ghr_old');
});
