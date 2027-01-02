import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { checkAccount, decryptToken, loadCredentials } from '../src/accounts.js';
import { bitbucketCredential, parseBitbucketToken } from '../src/sources/bitbucket.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const reply = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
const makeApp = (store, fetch) => createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth: { appUrl: 'https://pm.localhost', tokenKey: key }, fetch });
const post = (app, url, payload) => inject(app, { method: 'POST', url, headers: auth, payload });

// GitHub answers /user for the tokens it knows.
const github = (tokens) => async (url, options) => {
  const token = String(options.headers.Authorization).replace('Bearer ', '');
  return tokens[token] ? reply(tokens[token]) : reply({ message: 'Bad credentials' }, 401);
};

test('a GitHub personal access token connects as its own account, so one person can have a token for each organisation', async () => {
  const store = new MemoryStore();
  const me = { id: 7, login: 'rob', name: 'Rob', avatar_url: null };
  const app = makeApp(store, github({ github_pat_acme: me, github_pat_globex: me, github_pat_new: me, github_pat_other: { id: 9, login: 'sam' } }));

  const bad = await post(app, '/v1/accounts/github/token', { token: 'nope' });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error, /did not accept that token/);

  const acme = await post(app, '/v1/accounts/github/token', { token: 'github_pat_acme', name: 'Acme Corp' });
  const globex = await post(app, '/v1/accounts/github/token', { token: 'github_pat_globex', name: 'Globex' });
  assert.equal(acme.statusCode, 201);
  assert.deepEqual([acme.json().account.login, acme.json().account.name, acme.json().account.token], ['rob', 'Acme Corp', true]);
  assert.notEqual(acme.json().account.id, globex.json().account.id);
  assert.equal(decryptToken(store.accounts[0].token_encrypted, key), 'github_pat_acme');
  assert.equal(acme.body.includes('github_pat_acme'), false);

  // The same token again is the same account; a new token for an account keeps its id and name.
  assert.equal((await post(app, '/v1/accounts/github/token', { token: 'github_pat_acme' })).json().account.id, acme.json().account.id);
  const renewed = await post(app, '/v1/accounts/github/token', { token: 'github_pat_new', account: acme.json().account.id });
  assert.deepEqual([renewed.json().account.id, renewed.json().account.name], [acme.json().account.id, 'Acme Corp']);
  assert.equal(decryptToken(store.accounts.find((account) => account.id === acme.json().account.id).token_encrypted, key), 'github_pat_new');
  assert.equal(store.accounts.length, 2);

  // A token of someone else cannot replace this account's, and only token accounts can be given one.
  const wrong = await post(app, '/v1/accounts/github/token', { token: 'github_pat_other', account: acme.json().account.id });
  assert.equal(wrong.statusCode, 400);
  assert.match(wrong.json().error, /belongs to sam, not rob/);
  await store.saveAccount({ provider: 'github', external_id: '7', login: 'rob', token_encrypted: 'x' });
  const oauthId = store.accounts.find((account) => account.external_id === '7').id;
  assert.equal((await post(app, '/v1/accounts/github/token', { token: 'github_pat_new', account: oauthId })).statusCode, 404);

  // The list says which accounts hold a pasted token, so a client knows to ask for a new one when reconnecting.
  const listed = (await inject(app, { method: 'GET', url: '/v1/accounts', headers: auth })).json();
  assert.deepEqual(listed.accounts.map((account) => account.token), [true, true, false]);
  assert.equal(listed.providers.github.token_option, true);
});

test('a GitHub token account is read with its token, and is checked like any other', async () => {
  const store = new MemoryStore();
  const app = makeApp(store, github({ github_pat_acme: { id: 7, login: 'rob' } }));
  const { account } = (await post(app, '/v1/accounts/github/token', { token: 'github_pat_acme' })).json();
  const credentials = await loadCredentials(store, { tokenKey: key });
  assert.deepEqual(credentials.github.map((item) => [item.accountId, item.token, item.renew]), [[account.id, 'github_pat_acme', undefined]]);
  assert.equal((await checkAccount(store, account.id, { tokenKey: key, fetch: github({ github_pat_acme: { id: 7, login: 'rob' } }) })).status, 'ok');
  // Revoked at GitHub: the account says it needs connecting again.
  const revoked = await checkAccount(store, account.id, { tokenKey: key, fetch: github({}) });
  assert.equal(revoked.status, 'needs_reconnect');
  assert.equal((await store.getAccount(account.id)).status, 'needs_reconnect');
});

const bitbucketUser = { account_id: '5b10ac', display_name: 'Rob Sefer', nickname: 'rob', links: { avatar: { href: 'https://example.com/a.png' } } };
const bitbucket = async (url, options) => {
  const expected = `Basic ${Buffer.from('rob@example.com:good').toString('base64')}`;
  if (options.headers.Authorization !== expected) return reply({ type: 'error', error: { message: 'Invalid credentials' } }, 401);
  if (String(url).endsWith('/2.0/user')) return reply(bitbucketUser);
  if (String(url).includes('page=2')) return reply({ values: [{ full_name: 'acme/api', is_private: false, updated_on: '2026-01-01T00:00:00Z' }] });
  return reply({ values: [{ full_name: 'acme/site', description: 'Marketing site', is_private: true, updated_on: '2026-03-01T00:00:00Z' }], next: 'https://api.bitbucket.org/2.0/repositories?page=2' });
};

test('a Bitbucket account connects with an email and API token, is kept encrypted, and lists its repositories', async () => {
  const store = new MemoryStore();
  const app = makeApp(store, bitbucket);
  const bad = await post(app, '/v1/accounts/bitbucket/token', { email: 'rob@example.com', token: 'wrong' });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error, /did not accept that email and API token/);
  assert.equal((await post(app, '/v1/accounts/bitbucket/token', { email: 'rob@example.com' })).statusCode, 400);

  const good = await post(app, '/v1/accounts/bitbucket/token', { email: 'rob@example.com', token: 'good' });
  assert.equal(good.statusCode, 201);
  assert.deepEqual([good.json().account.provider, good.json().account.login, good.json().account.name], ['bitbucket', 'rob@example.com', 'Rob Sefer']);
  assert.deepEqual(parseBitbucketToken(decryptToken(store.accounts[0].token_encrypted, key)), { email: 'rob@example.com', token: 'good' });
  assert.equal(good.body.includes('good'), false);
  // Connecting again as the same person replaces the token instead of adding an account.
  await post(app, '/v1/accounts/bitbucket/token', { email: 'rob@example.com', token: 'good' });
  assert.equal(store.accounts.length, 1);
  // There is no sign-in page for Bitbucket.
  assert.equal((await post(app, '/v1/accounts/bitbucket/authorize')).statusCode, 400);

  const repos = (await inject(app, { method: 'GET', url: '/v1/accounts/bitbucket/repos', headers: auth })).json();
  assert.deepEqual(repos.repos.map((repo) => [repo.full_name, repo.private, repo.account]), [['acme/site', true, 'rob@example.com'], ['acme/api', false, 'rob@example.com']]);
  assert.deepEqual(repos.problems, []);

  assert.equal((await checkAccount(store, 1, { tokenKey: key, fetch: bitbucket })).status, 'ok');
  assert.equal((await loadCredentials(store, { tokenKey: key })).bitbucket.length, 1);
});

test('a Bitbucket credential needs both its email and token', () => {
  assert.deepEqual(parseBitbucketToken(bitbucketCredential({ email: ' a@b.c ', token: ' t ' })), { email: 'a@b.c', token: 't' });
  assert.throws(() => parseBitbucketToken('plain'), /Connect it again/);
});
