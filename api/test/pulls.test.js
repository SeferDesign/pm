import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { addPullRequestStatus, followUpPrompt, pullRequestDetails, rerunFailedChecks, statusFields } from '../src/pulls.js';
import { externalKey } from '../src/db/store.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const pullNode = {
  title: 'Fix the footer', url: 'https://github.com/acme/site/pull/9', isDraft: false, headRefName: 'ENG-1-fix-footer', baseRefName: 'main', reviewDecision: 'CHANGES_REQUESTED', mergeable: 'CONFLICTING',
  reviewThreads: { nodes: [
    { isResolved: false, isOutdated: false, path: 'src/footer.js', line: 12, comments: { nodes: [{ author: { login: 'sam' }, body: 'This breaks on mobile.' }] } },
    { isResolved: true, path: 'a.js', comments: { nodes: [] } }
  ] },
  reviews: { nodes: [{ state: 'CHANGES_REQUESTED', body: 'Please add a test.', author: { login: 'sam' } }, { state: 'APPROVED', body: '', author: { login: 'kim' } }] },
  commits: { nodes: [{ commit: { oid: 'abc123', statusCheckRollup: { state: 'FAILURE', contexts: { nodes: [
    { __typename: 'CheckRun', name: 'lint', conclusion: 'SUCCESS', status: 'COMPLETED', detailsUrl: 'https://ci/lint', checkSuite: { databaseId: 11 } },
    { __typename: 'CheckRun', name: 'test', conclusion: 'FAILURE', status: 'COMPLETED', detailsUrl: 'https://ci/test', checkSuite: { databaseId: 22 } },
    { __typename: 'CheckRun', name: 'e2e', conclusion: null, status: 'IN_PROGRESS', detailsUrl: null, checkSuite: { databaseId: 33 } },
    { __typename: 'StatusContext', context: 'deploy', state: 'ERROR', targetUrl: 'https://ci/deploy' }
  ] } } } }] }
};
const graphqlFetch = (calls = []) => async (url, options) => {
  calls.push({ url: String(url), method: options?.method, body: options?.body });
  if (String(url).endsWith('/graphql')) return { ok: true, status: 200, json: async () => ({ data: { repository: { pullRequest: pullNode, p9: pullNode } } }) };
  return { ok: true, status: 201, json: async () => ({}) };
};

test('a pull request standing is read into short fields: checks, review, merge and open threads', () => {
  assert.deepEqual(statusFields(pullNode), { pr_checks: 'failing', pr_review: 'changes_requested', pr_mergeable: 'conflicting', pr_threads: 1, pr_head_ref: 'ENG-1-fix-footer' });
  assert.deepEqual(statusFields(undefined), { pr_checks: null, pr_review: null, pr_mergeable: null, pr_threads: 0, pr_head_ref: null });
});

test('the sync adds status to open pull requests only, and leaves them bare if GitHub will not say', async () => {
  const tasks = [{ kind: 'pr', number: 9 }, { kind: 'issue', number: 1 }];
  const calls = [];
  await addPullRequestStatus('acme/site', tasks, { token: 't', fetch: graphqlFetch(calls) });
  assert.equal(tasks[0].pr_checks, 'failing');
  assert.equal(tasks[1].pr_checks, undefined);
  assert.match(JSON.parse(calls[0].body).query, /p9: pullRequest\(number: 9\)/);
  const broken = [{ kind: 'pr', number: 9 }];
  await addPullRequestStatus('acme/site', broken, { token: 't', fetch: async () => { throw new Error('offline'); } });
  assert.equal(broken[0].pr_checks, undefined);
});

test('when GitHub will not give a pull request\'s checks, the sync says why instead of showing nothing', async () => {
  const answer = (body, status = 200) => async () => ({ ok: status < 400, status, json: async () => body });
  // Refused outright (a token without the permission).
  const refused = [{ kind: 'pr', number: 9 }];
  const note = await addPullRequestStatus('acme/site', refused, { token: 't', fetch: answer({ message: 'Resource not accessible by personal access token' }, 403) });
  assert.match(note, /^Checks and reviews of its pull requests could not be read \(Resource not accessible by personal access token\)\. The token needs read access to Pull requests, Commit statuses and Checks/);
  // Part of it refused: the pull request still has what GitHub did give.
  const partial = [{ kind: 'pr', number: 9 }];
  const partialNote = await addPullRequestStatus('acme/site', partial, { token: 't', fetch: answer({ data: { repository: { p9: { ...pullNode, commits: null } } }, errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible by personal access token' }] }) });
  assert.match(partialNote, /Resource not accessible/);
  assert.equal(partial[0].pr_review, 'changes_requested');
  // All good, or nothing to read: no note.
  assert.equal(await addPullRequestStatus('acme/site', [{ kind: 'pr', number: 9 }], { token: 't', fetch: graphqlFetch([]) }), null);
  assert.equal(await addPullRequestStatus('acme/site', [{ kind: 'issue', number: 1 }], { token: 't', fetch: answer({}, 500) }), null);
});

test('the details name each failing check and open thread, and only failing suites are re-run', async () => {
  const calls = [];
  const fetch = graphqlFetch(calls);
  const details = await pullRequestDetails('acme/site', 9, { token: 't', fetch });
  assert.deepEqual(details.checks.map((check) => [check.name, check.state]), [['lint', 'passing'], ['test', 'failing'], ['e2e', 'pending'], ['deploy', 'failing']]);
  assert.deepEqual([details.threads.length, details.threads[0].path, details.requested_changes[0].body], [1, 'src/footer.js', 'Please add a test.']);
  assert.equal(await rerunFailedChecks(details, { token: 't', fetch }), 1);
  const rerun = calls.filter((call) => call.method === 'POST' && call.url.includes('/rerequest'));
  assert.deepEqual(rerun.map((call) => call.url), ['https://api.github.com/repos/acme/site/check-suites/22/rerequest']);
});

test('follow-up prompts send the agent to the pull request own branch with the failures or the comments', async () => {
  const details = await pullRequestDetails('acme/site', 9, { token: 't', fetch: graphqlFetch() });
  const ci = followUpPrompt('fix_ci', details, { ref: 'ENG-1' });
  assert.match(ci, /pull request #9/);
  assert.match(ci, /- test: https:\/\/ci\/test/);
  assert.doesNotMatch(ci, /- lint/);
  assert.match(ci, /Check out `ENG-1-fix-footer`/);
  assert.match(ci, /Do not open a new pull request/);
  const review = followUpPrompt('address_review', details);
  assert.match(review, /`src\/footer.js:12`/);
  assert.match(review, /\*\*sam\*\*: This breaks on mobile\./);
  assert.match(review, /Please add a test\./);
});

async function setup(fetch) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['acme/site'], repos: ['/tmp/site'] });
  await store.saveAccount({ provider: 'github', external_id: '1', login: 'rob', token_encrypted: encryptToken('tok', key) });
  const base = { client_id: client.id, project_id: project.id, source: 'github', scope: 'github:acme/site', state: 'open', status: 'open', seen_at: 'a' };
  await store.upsertTask({ ...base, external_id: 'acme/site#1', kind: 'issue', title: 'Fix footer' });
  await store.upsertTask({ ...base, external_id: 'acme/site#9', kind: 'pr', title: 'Fix the footer (#1)', body: 'Fixes #1', closes_key: externalKey('github', 'acme/site#1') });
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth: { appUrl: 'https://pm.loc:9543', tokenKey: key }, fetch });
  return { app, store };
}

test('a task with an open pull request can re-run its failed checks and start an agent on the follow-up', async () => {
  const calls = [];
  const { app, store } = await setup(graphqlFetch(calls));
  const status = await inject(app, { url: '/v1/tasks/1/pull-request', headers: auth });
  assert.deepEqual([status.statusCode, status.json().head_ref, status.json().pr_checks], [200, 'ENG-1-fix-footer', 'failing']);
  const rerun = await inject(app, { method: 'POST', url: '/v1/tasks/1/pull-request/rerun', headers: auth });
  assert.deepEqual([rerun.statusCode, rerun.json().rerun], [200, 1]);

  const launched = await inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { action: 't3', task_id: 1, followup: 'fix_ci' } });
  assert.equal(launched.statusCode, 201);
  const queued = (await store.getLaunch(launched.json().launch.id)).options;
  assert.equal(queued.followup, 'fix_ci');
  assert.match(queued.prompt, /Fix the failing checks on pull request #9/);
  assert.match(queued.prompt, /keep `#1` in commit messages/);

  assert.equal((await inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { action: 't3', task_id: 1, followup: 'nonsense' } })).statusCode, 400);
  assert.match((await inject(app, { url: '/v1/tasks/1/pull-request/prompt?kind=address_review', headers: auth })).json().prompt, /Address the review/);
  // A task with no pull request has nothing to follow up.
  await store.upsertTask({ client_id: 1, project_id: 1, source: 'github', scope: 's', external_id: 'acme/site#2', kind: 'issue', title: 'Other', state: 'open', status: 'open', seen_at: 'a' });
  assert.equal((await inject(app, { url: '/v1/tasks/3/pull-request', headers: auth })).statusCode, 404);
});

test('a task shows its pull request standing as pr_status, whether it is the pull request or has one', async () => {
  const { app, store } = await setup(graphqlFetch());
  Object.assign(store.tasks[1], { pr_checks: 'failing', pr_review: 'approved', pr_mergeable: 'mergeable', pr_threads: 2, pr_head_ref: 'ENG-1-fix-footer' });
  const issue = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  const pull = (await inject(app, { url: '/v1/tasks/2', headers: auth })).json();
  const expected = { checks: 'failing', review: 'approved', mergeable: 'mergeable', threads: 2, head_ref: 'ENG-1-fix-footer' };
  assert.deepEqual([issue.pr_status, pull.pr_status], [expected, expected]);
  store.tasks.push({ id: 3, client_id: 1, project_id: 1, source: 'github', external_id: 'acme/site#3', kind: 'issue', title: 'No PR', state: 'open', status: 'open' });
  assert.equal((await inject(app, { url: '/v1/tasks/3', headers: auth })).json().pr_status, null);
});
