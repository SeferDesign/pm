import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { isDatabaseUnavailable } from '../src/db/pool.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { fakeGithub } from '../test-support/github-fake.js';

const auth = { authorization: 'Bearer t' };

function appWith(store) {
  const app = createApp({ store, apiAccessToken: 't', sync: async () => ({}), settings: {} });
  return (method, url, payload) => inject(app, { method, url, headers: auth, ...(payload !== undefined && { payload }) });
}

test('a note save that was already applied is not a conflict with itself', async () => {
  const call = appWith(new MemoryStore());
  const note = (await call('POST', '/v1/notes/pm', { title: 'Kickoff' })).json();
  const first = await call('PUT', `/v1/notes/pm/${note.id}`, { content: '# Kickoff\n\nhello', base_version: note.version });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().version, note.version + 1);
  // The answer never reached the app, which sends the same save again against the version it still has.
  const again = await call('PUT', `/v1/notes/pm/${note.id}`, { content: '# Kickoff\n\nhello', base_version: note.version });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().version, note.version + 1);
  // A different text on that old version is still a real conflict.
  const stale = await call('PUT', `/v1/notes/pm/${note.id}`, { content: 'something else', base_version: note.version });
  assert.equal(stale.statusCode, 409);
});

test('a database that is down is a 503 to try again, not a 500', async () => {
  const store = new MemoryStore();
  store.listClients = async () => { throw Object.assign(new Error('connect ECONNREFUSED 10.0.0.2:3306'), { code: 'ECONNREFUSED' }); };
  const call = appWith(store);
  const down = await call('GET', '/v1/clients');
  assert.equal(down.statusCode, 503);
  assert.equal(down.headers['retry-after'], '5');
  assert.match(down.json().error, /try again/i);
  // Any other failure is still a 500 that says nothing about its insides.
  store.listClients = async () => { throw new Error('boom: secret detail'); };
  const broken = await call('GET', '/v1/clients');
  assert.equal(broken.statusCode, 500);
  assert.doesNotMatch(broken.body, /secret/);
});

test('which database errors mean "unavailable"', () => {
  for (const code of ['ECONNREFUSED', 'PROTOCOL_CONNECTION_LOST', 'ETIMEDOUT', 'ER_CON_COUNT_ERROR']) assert.equal(isDatabaseUnavailable({ code }), true, code);
  assert.equal(isDatabaseUnavailable({ code: 'ER_DUP_ENTRY' }), false);
  assert.equal(isDatabaseUnavailable({ fatal: true }), true);
  assert.equal(isDatabaseUnavailable(new Error('x')), false);
  assert.equal(isDatabaseUnavailable(null), false);
});

test('the health check says whether the database answers, and stays 200', async () => {
  const store = new MemoryStore();
  const call = appWith(store);
  assert.equal((await call('GET', '/v1/health')).json().database, undefined);
  store.ping = async () => {};
  assert.equal((await call('GET', '/v1/health')).json().database, 'ok');
  store.ping = async () => { throw new Error('gone'); };
  const down = await call('GET', '/v1/health');
  assert.equal(down.statusCode, 200);
  assert.deepEqual([down.json().status, down.json().database], ['ok', 'unreachable']);
});

// Making a GitHub repository can't be undone, so a failure after (or during) it has to say what exists.

function repoSetup(fetchOverride) {
  const store = new MemoryStore();
  const github = fakeGithub();
  const fetch = fetchOverride ? fetchOverride(github.fetch) : github.fetch;
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: 'test-key', githubToken: 'ghp_env' }, sync: async () => ({}), fetch });
  return { store, github, post: (payload) => inject(app, { method: 'POST', url: '/v1/github/repos', headers: auth, payload }) };
}

test('a repository that GitHub may have made, but never answered about, is not reported as a plain failure', async () => {
  const { post } = repoSetup((real) => async (url, options = {}) => {
    if (options.method === 'POST') throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    return real(url, options);
  });
  const made = await post({ name: 'site' });
  assert.equal(made.statusCode, 502);
  assert.match(made.json().error, /may have been made/);
  assert.match(made.json().error, /octo\/site/);
  assert.match(made.json().error, /before trying again/);
});

test('if the repository is made but cannot be added to its project, the answer says where it is', async () => {
  const { store, post } = repoSetup();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ slug: 'site', name: 'Site', client_id: client.id, github_repos: [] });
  store.updateProject = async () => { throw new Error('lock wait timeout'); };
  const failed = await post({ name: 'site', owner: 'acme', project: project.id });
  assert.equal(failed.statusCode, 500);
  assert.match(failed.json().error, /lock wait timeout/);
  assert.match(failed.json().error, /https:\/\/github\.com\/acme\/site was made/);
});

test('a repository is added to a project once, and to what the project has by then', async () => {
  const { store, post } = repoSetup();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ slug: 'site', name: 'Site', client_id: client.id, github_repos: ['acme/site'] });
  const made = await post({ name: 'site', owner: 'acme', project: project.id });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(made.json().project.github_repos, ['acme/site']);
});
