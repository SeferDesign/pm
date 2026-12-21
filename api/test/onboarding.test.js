import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { fakeGithub } from '../test-support/github-fake.js';

const auth = { authorization: 'Bearer t' };

// Onboarding makes everything in pm; GitHub is the one place it writes to, for a new repository.
async function setup(githubOptions = null) {
  const store = new MemoryStore();
  const github = fakeGithub(githubOptions || {});
  const synced = [];
  const fetch = async (url, request) => {
    if (String(url).startsWith('https://api.github.com')) return github.fetch(url, request);
    throw new Error(`Onboarding must not call ${url}`);
  };
  const app = createApp({ store, apiAccessToken: 't', settings: githubOptions ? { githubToken: 'ghp_env' } : {}, sync: async (call) => { synced.push(call); return {}; }, fetch });
  const post = (payload) => inject(app, { method: 'POST', url: '/v1/onboarding', headers: auth, payload });
  return { store, github, synced, post };
}

test('a client and its first project are made in pm, with nothing written anywhere else', async () => {
  const { store, synced, post } = await setup();
  const made = await post({ name: 'Globex', project_name: 'Portal' });
  assert.equal(made.statusCode, 201, made.body);
  const body = made.json();
  assert.deepEqual([body.client.slug, body.project.slug, body.project.client_id], ['globex', 'portal', body.client.id]);
  assert.deepEqual([body.project.github_repos, body.project.clickup_targets, body.project.linear_targets], [[], [], []]);
  assert.ok(!('linear' in body) && !('linear_initiative' in body.client));
  assert.equal(body.github, null);
  assert.equal(body.message, 'Added Globex with Portal');
  assert.deepEqual([store.clients.length, store.projects.length, synced], [1, 1, []]);
});

test('a client can be made without a project', async () => {
  const { store, post } = await setup();
  const made = await post({ name: 'Globex' });
  assert.equal(made.statusCode, 201);
  assert.equal(made.json().project, null);
  assert.equal(made.json().message, 'Added Globex');
  assert.equal(store.projects.length, 0);
});

test('it refuses before making anything: no name, a taken client, an unknown kind', async () => {
  const { store, post } = await setup();
  await store.createClient({ slug: 'globex', name: 'Globex' });
  assert.equal((await post({ name: '  ' })).statusCode, 400);
  assert.equal((await post({ name: 'Globex' })).statusCode, 409);
  assert.equal((await post({ kind: 'initiative', name: 'Acme' })).statusCode, 400);
  assert.deepEqual([store.clients.length, store.projects.length], [1, 0]);
});

test('project: a project is added to any client, and a taken name or a missing client is refused', async () => {
  const { store, post } = await setup();
  await store.createClient({ slug: 'initech', name: 'Initech' });
  const made = await post({ kind: 'project', client: 'initech', project_name: 'Portal' });
  assert.equal(made.statusCode, 201, made.body);
  assert.deepEqual([made.json().client.slug, made.json().project.slug, made.json().message], ['initech', 'portal', 'Added Portal to Initech']);
  assert.equal((await post({ kind: 'project', client: 'initech', project_name: 'Portal' })).statusCode, 409);
  assert.equal((await post({ kind: 'project', client: 'initech' })).statusCode, 400);
  assert.equal((await post({ kind: 'project', project_name: 'Other' })).statusCode, 400);
  assert.equal((await post({ kind: 'project', client: 'nobody', project_name: 'Other' })).statusCode, 404);
  assert.equal(store.projects.length, 1);
});

test('a GitHub repository is made for the first project, private, named like it, and the project follows it', async () => {
  const { store, github, synced, post } = await setup({});
  const made = await post({ name: 'Acme', project_name: 'Website Redesign', new_github_repo: { owner: 'acme' } });
  assert.equal(made.statusCode, 201, made.body);
  assert.deepEqual(github.created().map((call) => [call.path, call.body]), [['/orgs/acme/repos', { name: 'website-redesign', private: true }]]);
  assert.deepEqual(made.json().project.github_repos, ['acme/website-redesign']);
  assert.equal(made.json().github.repo.url, 'https://github.com/acme/website-redesign');
  assert.match(made.json().message, /Added Acme with Website Redesign; at GitHub made private repository acme\/website-redesign/);
  assert.equal(store.projects[0].github_repos[0], 'acme/website-redesign');
  assert.deepEqual(synced, [{ sources: ['github'] }]);
});

test('the repository can take the name you chose and be public', async () => {
  const { github, post } = await setup({});
  const made = await post({ name: 'Globex', project_name: 'Portal', new_github_repo: { name: 'globex-portal', private: false } });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(github.created()[0].body, { name: 'globex-portal', private: false });
  assert.deepEqual(made.json().project.github_repos, ['octo/globex-portal']);
});

test('a repository needs a project, and a bad one or no GitHub account stops everything before pm is touched', async () => {
  const { store, github, post } = await setup({});
  assert.equal((await post({ name: 'Acme', new_github_repo: {} })).statusCode, 400);
  assert.equal((await post({ name: 'Acme', project_name: 'Site', new_github_repo: { name: 'no spaces' } })).statusCode, 400);
  assert.deepEqual([store.clients.length, github.created().length], [0, 0]);
  const bare = await setup();
  const none = await bare.post({ name: 'Acme', project_name: 'Site', new_github_repo: {} });
  assert.equal(none.statusCode, 409);
  assert.match(none.json().error, /Connect a GitHub account/);
  assert.equal(bare.store.clients.length, 0);
});

test('a name taken at GitHub is reported, and no client is made', async () => {
  const { store, post } = await setup({ taken: ['octo/site'] });
  const clash = await post({ name: 'Acme', project_name: 'Site', new_github_repo: {} });
  assert.equal(clash.statusCode, 409);
  assert.equal(store.clients.length, 0);
});

test('project: a repository is made for the new project and the project follows it', async () => {
  const { store, github, synced, post } = await setup({});
  await store.createClient({ slug: 'initech', name: 'Initech' });
  const made = await post({ kind: 'project', client: 'initech', project_name: 'Portal', new_github_repo: { owner: 'acme', private: true } });
  assert.equal(made.statusCode, 201, made.body);
  assert.deepEqual(github.created().map((call) => call.path), ['/orgs/acme/repos']);
  assert.deepEqual(made.json().project.github_repos, ['acme/portal']);
  assert.match(made.json().message, /at GitHub made private repository acme\/portal/);
  assert.deepEqual(synced, [{ sources: ['github'] }]);
  const refused = await post({ kind: 'project', client: 'initech', project_name: 'Other', new_github_repo: { name: '..' } });
  assert.equal(refused.statusCode, 400);
  assert.equal(store.projects.length, 1);
});
