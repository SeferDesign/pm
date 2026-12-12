import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { fakeGithub } from '../test-support/github-fake.js';

const auth = { authorization: 'Bearer t' };
const key = 'test-key';

function setup(options, settings = { githubToken: 'ghp_env' }) {
  const store = new MemoryStore();
  const github = fakeGithub(options);
  const synced = [];
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key, ...settings }, sync: async (call) => { synced.push(call); return {}; }, fetch: github.fetch });
  const post = (payload) => inject(app, { method: 'POST', url: '/v1/github/repos', headers: auth, payload });
  const get = (url) => inject(app, { method: 'GET', url, headers: auth });
  return { store, github, synced, post, get };
}

test('makes a private repository in your own account by default', async () => {
  const { github, post, get } = setup();
  const made = await post({ name: 'site' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(github.created().map((call) => [call.path, call.body]), [['/user/repos', { name: 'site', private: true }]]);
  assert.deepEqual(made.json().repo, { full_name: 'octo/site', name: 'site', owner: 'octo', url: 'https://github.com/octo/site', private: true, description: null, accountId: null });
  assert.match(made.json().message, /Made private repository octo\/site/);
  assert.equal((await get('/v1/accounts/github/repos')).statusCode, 200);
});

test('an owner that is the account itself is the same as no owner; an organization it belongs to gets /orgs', async () => {
  const { github, post } = setup();
  assert.equal((await post({ name: 'a', owner: 'OCTO' })).statusCode, 201);
  const org = await post({ name: 'b', owner: 'acme', description: 'The site', private: false });
  assert.equal(org.statusCode, 201);
  assert.deepEqual(github.created().map((call) => call.path), ['/user/repos', '/orgs/acme/repos']);
  assert.deepEqual(github.created()[1].body, { name: 'b', private: false, description: 'The site' });
  assert.match(org.json().message, /Made public repository acme\/b/);
});

test('it follows a project when asked: the repository is added to the project and a sync is asked for', async () => {
  const { store, synced, post } = setup();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ slug: 'site', name: 'Site', client_id: client.id, github_repos: ['acme/old'] });
  const made = await post({ name: 'site', owner: 'acme', project: project.id });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(made.json().project.github_repos, ['acme/old', 'acme/site']);
  assert.deepEqual(synced, [{ sources: ['github'] }]);
  assert.equal((await post({ name: 'x', project: 99 })).statusCode, 404);
});

test('it refuses a bad request before calling GitHub', async () => {
  const { github, post } = setup();
  assert.equal((await post({})).statusCode, 400);
  assert.equal((await post({ name: 'two words' })).statusCode, 400);
  assert.equal((await post({ name: '..' })).statusCode, 400);
  assert.equal((await post({ name: 'repo.git' })).statusCode, 400);
  assert.equal((await post({ name: 'ok', owner: 'not/valid' })).statusCode, 400);
  assert.equal((await post({ name: 'ok', private: 'no' })).statusCode, 400);
  assert.equal((await post({ name: 'ok', account: 'nobody' })).statusCode, 400);
  assert.deepEqual(github.asked, []);
  const bare = setup({}, {});
  const none = await bare.post({ name: 'ok' });
  assert.equal(none.statusCode, 409);
  assert.match(none.json().error, /Connect a GitHub account/);
});

test('GitHub\'s own refusals come back as the reason: a name in use, an organization you are not in, no permission', async () => {
  const { post } = setup({ taken: ['octo/site'], deny: ['acme'] });
  const taken = await post({ name: 'site' });
  assert.equal(taken.statusCode, 409);
  assert.match(taken.json().error, /name already exists/);
  const stranger = await post({ name: 'site', owner: 'globex' });
  assert.equal(stranger.statusCode, 502);
  assert.match(stranger.json().error, /globex is not an organization octo belongs to/);
  const denied = await post({ name: 'site', owner: 'acme' });
  assert.equal(denied.statusCode, 502);
  assert.match(denied.json().error, /not allowed to create repositories/);
});

test('the connected account you name is the one that makes it', async () => {
  const store = new MemoryStore();
  const github = fakeGithub({ orgs: [] });
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), fetch: github.fetch });
  const first = await store.saveAccount({ provider: 'github', external_id: '1', login: 'octo', token_encrypted: encryptToken('tok_one', key) });
  await store.saveAccount({ provider: 'github', external_id: '2', login: 'octo', token_encrypted: encryptToken('tok_two', key) });
  const made = await inject(app, { method: 'POST', url: '/v1/github/repos', headers: auth, payload: { name: 'site', account: first.id } });
  assert.equal(made.statusCode, 201);
  assert.equal(made.json().repo.accountId, first.id);
  assert.equal(github.created()[0].token, 'tok_one');
});

test('owners: each account\'s own login, then its organizations', async () => {
  const { get, github } = setup({ orgs: ['acme', 'globex'] });
  const found = (await get('/v1/accounts/github/owners')).json();
  assert.deepEqual(found.owners.map((owner) => [owner.login, owner.kind]), [['octo', 'user'], ['acme', 'org'], ['globex', 'org']]);
  assert.equal(found.owners[0].avatar_url, 'https://avatars.example.com/octo');
  assert.deepEqual(found.problems, []);
  assert.ok(github.asked.length > 0);
});
