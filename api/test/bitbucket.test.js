import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { runSync } from '../src/sync.js';
import { fetchBitbucketRepo, bitbucketCredential, mapIssue, mapPullRequest, normalizeBitbucketRepo } from '../src/sources/bitbucket.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const credential = bitbucketCredential({ email: 'rob@example.com', token: 'tok' });
const reply = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });
const me = { account_id: '5b10ac', display_name: 'Rob Sefer', nickname: 'rob' };
const sam = { account_id: '99', display_name: 'Sam', nickname: 'sam' };
const pull = (id, extra = {}) => ({ id, title: `PR ${id}`, description: 'Fixes **it**', state: 'OPEN', author: sam, reviewers: [], participants: [], created_on: '2026-12-01T00:00:00Z', updated_on: '2026-12-02T00:00:00Z',
  source: { branch: { name: `feature/${id}` } }, links: { html: { href: `https://bitbucket.org/acme/site/pull-requests/${id}` } }, ...extra });
const issue = (id, extra = {}) => ({ id, title: `Issue ${id}`, state: 'open', kind: 'bug', priority: 'major', content: { raw: 'It breaks' }, links: { html: { href: `https://bitbucket.org/acme/site/issues/${id}` } }, ...extra });

test('Bitbucket repositories can be given as workspace/repo or a link, in any case', () => {
  for (const value of ['acme/site', 'Acme/Site', 'https://bitbucket.org/acme/site', 'https://bitbucket.org/acme/site/pull-requests/4', 'https://rob@bitbucket.org/acme/site.git', 'git@bitbucket.org:acme/site.git']) {
    assert.equal(normalizeBitbucketRepo(value), 'acme/site', value);
  }
  for (const value of ['site', 'https://github.com/acme/site', '', null]) assert.equal(normalizeBitbucketRepo(value), null, String(value));
});

test('a pull request and an issue become tasks with their own numbers, so #5 and !5 never collide', () => {
  const task = mapPullRequest('acme/site', pull(5, { draft: true, reviewers: [me], participants: [{ role: 'REVIEWER', approved: true, user: me }] }));
  assert.deepEqual([task.external_id, task.kind, task.status, task.state, task.pr_review, task.pr_head_ref, task.number, task.assignees, task.url],
    ['acme/site!5', 'pr', 'draft', 'active', 'approved', 'feature/5', 5, ['Rob Sefer'], 'https://bitbucket.org/acme/site/pull-requests/5']);
  assert.equal(mapPullRequest('acme/site', pull(6, { participants: [{ role: 'REVIEWER', approved: true }, { role: 'REVIEWER', state: 'changes_requested' }] })).pr_review, 'changes_requested');
  assert.equal(mapPullRequest('acme/site', pull(7, { participants: [{ role: 'REVIEWER', approved: true }, { role: 'REVIEWER', approved: false }] })).pr_review, null);
  const bug = mapIssue('acme/site', issue(5, { assignee: me, component: { name: 'web' }, priority: 'blocker' }));
  assert.deepEqual([bug.external_id, bug.kind, bug.state, bug.status, bug.priority, bug.labels, bug.body], ['acme/site#5', 'issue', 'open', 'open', 'Urgent', ['bug', 'web'], 'It breaks']);
  assert.equal(mapIssue('acme/site', issue(6, { state: 'on hold' })).state, 'open');
  assert.equal(mapIssue('acme/site', issue(7, { state: 'resolved' })).state, 'done');
});

test('a repository is read page by page (following next), with each pull request\'s build status', async () => {
  const calls = [];
  const fetch = async (url, options) => {
    const text = String(url);
    calls.push(text);
    assert.equal(options.headers.Authorization, `Basic ${Buffer.from('rob@example.com:tok').toString('base64')}`);
    if (text.includes('/pullrequests/1/statuses')) return reply({ values: [{ state: 'SUCCESSFUL' }, { state: 'FAILED' }] });
    if (text.includes('/pullrequests/2/statuses')) return reply({ values: [{ state: 'INPROGRESS' }, { state: 'SUCCESSFUL' }] });
    if (text.includes('/pullrequests/3/statuses')) return reply({ message: 'nope' }, 403);
    if (text.includes('/pullrequests?page=2')) return reply({ values: [pull(3)] });
    if (text.includes('/pullrequests')) return reply({ values: [pull(1), pull(2)], next: 'https://api.bitbucket.org/2.0/repositories/acme/site/pullrequests?page=2' });
    if (text.includes('/issues')) return reply({ values: [issue(4), issue(9, { state: 'closed' })] });
    throw new Error(`unexpected ${text}`);
  };
  const tasks = await fetchBitbucketRepo('acme/site', { token: credential, fetch });
  assert.deepEqual(tasks.map((task) => task.external_id), ['acme/site!1', 'acme/site!2', 'acme/site!3', 'acme/site#4']);
  assert.deepEqual(tasks.filter((task) => task.kind === 'pr').map((task) => task.pr_checks), ['failing', 'pending', null]);
  assert.ok(tasks.every((task) => !('mine' in task)));
  const first = new URL(calls[0]);
  assert.deepEqual([first.pathname, first.searchParams.get('state'), first.searchParams.get('pagelen')], ['/2.0/repositories/acme/site/pullrequests', 'OPEN', '50']);
  assert.match(new URL(calls.find((url) => url.includes('/issues'))).searchParams.get('q'), /state="new" OR state="open" OR state="on hold"/);
});

test('only what is yours when asked: pull requests you wrote or review, issues assigned to you', async () => {
  const fetch = async (url) => {
    const text = String(url);
    if (text.includes('/statuses')) return reply({ values: [] });
    if (text.includes('/pullrequests')) return reply({ values: [pull(1, { author: me }), pull(2, { reviewers: [me] }), pull(3)] });
    return reply({ values: [issue(4, { assignee: me }), issue(5, { assignee: sam }), issue(6)] });
  };
  const mine = await fetchBitbucketRepo('acme/site', { token: credential, fetch, me: { id: '5b10ac', login: 'rob' } });
  assert.deepEqual(mine.map((task) => task.external_id), ['acme/site!1', 'acme/site!2', 'acme/site#4']);
  assert.equal((await fetchBitbucketRepo('acme/site', { token: credential, fetch })).length, 6);
});

test('a repository with its issue tracker off still gives its pull requests, and says nothing about it', async () => {
  const fetch = async (url) => {
    if (String(url).includes('/statuses')) return reply({ values: [] });
    if (String(url).includes('/issues')) return reply({ error: { message: 'Repository has no issue tracker.' } }, 404);
    return reply({ values: [pull(1)] });
  };
  assert.deepEqual((await fetchBitbucketRepo('acme/site', { token: credential, fetch })).map((task) => task.external_id), ['acme/site!1']);
  // A repository that is not there at all (or that the token cannot see) is still a 404, so the next account gets a turn.
  const missing = async () => reply({ error: { message: 'Repository acme/nope not found' } }, 404);
  await assert.rejects(fetchBitbucketRepo('acme/nope', { token: credential, fetch: missing }), (error) => error.status === 404 && /not found/.test(error.message));
});

test('a token without a scope fails with the name of the scope, and a read cut short by the page limit fails', async () => {
  const lacking = async (url) => (String(url).includes('/issues')
    ? reply({ error: { message: 'Your credentials lack one or more required privilege scopes.', detail: { granted: ['read:pullrequest:bitbucket'], required: ['issue'] } } }, 403)
    : reply({ values: [pull(1)] }));
  await assert.rejects(fetchBitbucketRepo('acme/site', { token: credential, fetch: lacking }),
    (error) => error.status === 403 && /acme\/site: the API token lacks the read:issue:bitbucket scope/.test(error.message));
  const endless = async () => reply({ values: [pull(1)], next: 'https://api.bitbucket.org/2.0/repositories/acme/site/pullrequests?page=2' });
  await assert.rejects(fetchBitbucketRepo('acme/site', { token: credential, fetch: endless, maxPages: 2 }), /more than 100 open items/);
});

async function stack(fetch, { projectBody = {}, accounts = 1 } = {}) {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  for (let index = 1; index <= accounts; index += 1) {
    await store.saveAccount({ provider: 'bitbucket', external_id: index === 2 ? '5b10ac' : `acct-${index}`, login: `rob${index}@example.com`, token_encrypted: encryptToken(bitbucketCredential({ email: `rob${index}@example.com`, token: `tok${index}` }), key) });
  }
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth: { appUrl: 'https://pm.localhost', tokenKey: key }, fetch });
  const made = await inject(app, { method: 'POST', url: '/v1/projects', headers: auth, payload: { client: 'acme', name: 'Site', ...projectBody } });
  return { store, app, made };
}

test('a project follows Bitbucket repositories, checked on the way in, pinned to an account, and shown back', async () => {
  const { store, app, made } = await stack(async () => reply({}), { projectBody: { bitbucket_repos: ['Acme/Site', 'https://bitbucket.org/acme/site/pull-requests/2', 'acme/api'], bitbucket_account_id: 2 }, accounts: 2 });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(made.json().bitbucket_repos, ['acme/site', 'acme/api']);
  assert.equal(made.json().bitbucket_account_id, 2);
  for (const bad of [['nope'], 'acme/site', Array.from({ length: 21 }, (_, index) => `acme/r${index}`)]) {
    assert.equal((await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { bitbucket_repos: bad } })).statusCode, 400, JSON.stringify(bad).slice(0, 30));
  }
  assert.equal((await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { bitbucket_account_id: 99 } })).statusCode, 400);
  const cleared = await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { bitbucket_repos: [], bitbucket_account_id: null } });
  assert.deepEqual([cleared.json().bitbucket_repos, cleared.json().bitbucket_account_id], [[], null]);
  assert.equal((await store.projectsWithRemoteSources()).length, 0);
});

test('syncing reads each repository with the pinned account, files its pull requests and issues under the project, and keeps them when a read fails', async () => {
  const seen = [];
  let broken = false;
  const fetch = async (url, options) => {
    const text = String(url);
    seen.push([text, options.headers.Authorization]);
    if (broken) return reply({ error: { message: 'Bad credentials' } }, 401);
    if (text.endsWith('/2.0/user')) return reply(me);
    if (text.includes('/statuses')) return reply({ values: [{ state: 'SUCCESSFUL' }] });
    if (text.includes('/pullrequests')) return reply({ values: [pull(1, { author: me })] });
    return reply({ values: [issue(2, { assignee: me })] });
  };
  const { store } = await stack(fetch, { projectBody: { bitbucket_repos: ['acme/site'], bitbucket_account_id: 2 }, accounts: 2 });
  const results = await runSync(store, { sources: ['bitbucket'], settings: { tokenKey: key }, fetch });
  assert.equal(results.bitbucket.ok, true);
  assert.deepEqual(store.tasks.map((task) => [task.source, task.external_id, task.kind, task.scope, task.project_id, task.pr_checks]),
    [['bitbucket', 'acme/site!1', 'pr', 'bitbucket:acme/site', 1, 'passing'], ['bitbucket', 'acme/site#2', 'issue', 'bitbucket:acme/site', 1, undefined]]);
  // Pinned to the second account: the first one's token is never used.
  assert.ok(seen.every(([, header]) => header === `Basic ${Buffer.from('rob2@example.com:tok2').toString('base64')}`));
  broken = true;
  const failed = await runSync(store, { sources: ['bitbucket'], settings: { tokenKey: key }, fetch });
  assert.equal(failed.bitbucket.ok, false);
  assert.match(failed.bitbucket.message, /Bad credentials/);
  assert.equal(store.tasks.length, 2);
});

test('Bitbucket tasks are read only: changing one says so instead of trying', async () => {
  const { store, app } = await stack(async () => reply({}));
  const task = await store.upsertTask({ source: 'bitbucket', external_id: 'acme/site#2', kind: 'issue', title: 'Broken', state: 'open', client_id: 1, project_id: 1, scope: 'bitbucket:acme/site', seen_at: new Date().toISOString() });
  const id = task?.id ?? store.tasks[0].id;
  const done = await inject(app, { method: 'PATCH', url: `/v1/tasks/${id}`, headers: auth, payload: { status: 'done' } });
  assert.equal(done.statusCode, 409);
  assert.match(done.json().error, /pm only reads Bitbucket tasks/);
  assert.equal((await inject(app, { method: 'DELETE', url: `/v1/tasks/${id}`, headers: auth })).statusCode, 409);
  const follow = await inject(app, { method: 'GET', url: `/v1/tasks/${id}`, headers: auth });
  assert.equal(follow.statusCode, 200);
});
