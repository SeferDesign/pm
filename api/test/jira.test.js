import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { decryptToken } from '../src/accounts.js';
import { runSync } from '../src/sync.js';
import { branchFor } from '../src/launch.js';
import { matchPullRequests } from '../src/links.js';
import { adfToText, fetchJiraIssues, jiraCredential, mapIssue, normalizeJiraTarget, parseJiraToken } from '../src/sources/jira.js';
import { jiraTransitionFor } from '../src/writes.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const credential = jiraCredential({ site: 'Acme', email: 'rob@example.com', token: 'tok' });
const reply = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body });

test('Jira projects can be given as a key or a link, and sites in any spelling', () => {
  for (const value of ['web', 'project:WEB', 'https://acme.atlassian.net/browse/WEB-12', 'https://acme.atlassian.net/browse/WEB', 'https://acme.atlassian.net/jira/software/projects/WEB/boards/3']) {
    assert.deepEqual(normalizeJiraTarget(value), { kind: 'project', id: 'WEB' }, value);
  }
  assert.equal(normalizeJiraTarget('not a project'), null);
  assert.equal(parseJiraToken(credential).site, 'acme.atlassian.net');
  assert.throws(() => parseJiraToken('plain-token'), /Connect it again/);
});

test('a Jira issue becomes a task: status category, estimate, priority, subtask parent and its description as text', () => {
  const description = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fix the redirect' }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'login' }] }] }] }] };
  assert.equal(adfToText(description).trim(), 'Fix the redirect\n\n- login');
  const task = mapIssue({ key: 'WEB-12', fields: { summary: 'Fix login', description, status: { name: 'In Review', statusCategory: { key: 'indeterminate' } }, priority: { name: 'Highest' },
    duedate: '2026-12-31', timeoriginalestimate: 5400, assignee: { displayName: 'Rob' }, parent: { key: 'WEB-1', fields: { summary: 'Epic' } }, project: { name: 'Website' } } }, 'acme.atlassian.net');
  assert.deepEqual([task.external_id, task.state, task.status, task.priority, task.source_estimate_minutes, task.parent_external_id, task.url, task.section],
    ['WEB-12', 'active', 'In Review', 'Urgent', 90, 'WEB-1', 'https://acme.atlassian.net/browse/WEB-12', 'Website']);
  assert.equal(mapIssue({ key: 'WEB-2', fields: { summary: 'x', status: { name: 'Done', statusCategory: { key: 'done' } } } }).state, 'done');
});

test('Jira is read page by page, only your issues when asked, and a project you cannot see is a 404 for the next account', async () => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(String(url));
    if (String(url).includes('/project/WEB')) return reply({ name: 'Website' });
    if (String(url).includes('/project/NOPE')) return reply({ errorMessages: ['No project could be found'] }, 404);
    const page = new URL(url).searchParams.get('nextPageToken');
    return reply(page ? { issues: [{ key: 'WEB-2', fields: { summary: 'Two', status: { statusCategory: { key: 'new' } } } }], isLast: true }
      : { issues: [{ key: 'WEB-1', fields: { summary: 'One', status: { statusCategory: { key: 'new' } } } }], nextPageToken: 'p2' });
  };
  const found = await fetchJiraIssues([{ kind: 'project', id: 'WEB' }], { token: credential, fetch, assignedToMe: true });
  assert.deepEqual(found.tasks.map((task) => task.external_id), ['WEB-1', 'WEB-2']);
  assert.equal(found.targets[0].name, 'Website');
  const jql = new URL(calls.find((url) => url.includes('/search/jql'))).searchParams.get('jql');
  assert.match(jql, /project in \("WEB"\) AND statusCategory != Done AND assignee = currentUser\(\)/);
  assert.ok(calls.every((url) => url.startsWith('https://acme.atlassian.net/rest/api/3/')));
  await assert.rejects(fetchJiraIssues([{ kind: 'project', id: 'NOPE' }], { token: credential, fetch }), (error) => error.status === 404);
});

test('moving a Jira issue picks the workflow transition by where it leads', () => {
  const transitions = [
    { id: '11', name: 'Start', to: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } },
    { id: '21', name: 'Reject', to: { name: "Won't do", statusCategory: { key: 'done' } } },
    { id: '31', name: 'Finish', to: { name: 'Done', statusCategory: { key: 'done' } } },
    { id: '41', name: 'Back to backlog', to: { name: 'To Do', statusCategory: { key: 'new' } } }
  ];
  assert.deepEqual(['open', 'in_progress', 'done', 'dropped'].map((status) => jiraTransitionFor(transitions, status).id), ['41', '11', '31', '21']);
  assert.equal(jiraTransitionFor(transitions.slice(0, 1), 'done'), null);
});

test('a Jira account connects with a site, email and token, checked against Jira, and is kept encrypted', async () => {
  const store = new MemoryStore();
  let seen;
  const fetch = async (url, options) => {
    seen = { url: String(url), authorization: options.headers.Authorization };
    return String(options.headers.Authorization).includes(Buffer.from('rob@example.com:good').toString('base64'))
      ? reply({ accountId: 'abc123', emailAddress: 'rob@example.com', avatarUrls: {} }) : reply({ errorMessages: ['Unauthorized'] }, 401);
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth: { appUrl: 'https://pm.localhost', tokenKey: key }, fetch });
  const bad = await inject(app, { method: 'POST', url: '/v1/accounts/jira/token', headers: auth, payload: { site: 'acme', email: 'rob@example.com', token: 'wrong' } });
  assert.equal(bad.statusCode, 400);
  assert.match(bad.json().error, /did not accept that email and API token for acme.atlassian.net/);
  const good = await inject(app, { method: 'POST', url: '/v1/accounts/jira/token', headers: auth, payload: { site: 'https://Acme.atlassian.net/jira', email: 'rob@example.com', token: 'good' } });
  assert.equal(good.statusCode, 201);
  assert.equal(seen.url, 'https://acme.atlassian.net/rest/api/3/myself');
  assert.deepEqual([good.json().account.provider, good.json().account.login, good.json().account.name], ['jira', 'rob@example.com', 'acme.atlassian.net']);
  assert.equal(parseJiraToken(decryptToken(store.accounts[0].token_encrypted, key)).token, 'good');
  assert.equal(good.body.includes('good'), false);
  // There is no sign-in page for Jira.
  assert.equal((await inject(app, { method: 'POST', url: '/v1/accounts/jira/authorize', headers: auth })).statusCode, 400);
});

test('a project follows Jira projects, syncs their issues, and a Jira key in a pull request ties it to the issue', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const { encryptToken } = await import('../src/accounts.js');
  await store.saveAccount({ provider: 'jira', external_id: 'abc', login: 'rob@example.com', token_encrypted: encryptToken(credential, key) });
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth: { appUrl: 'https://pm.localhost', tokenKey: key } });
  const made = await inject(app, { method: 'POST', url: '/v1/projects', headers: auth, payload: { client: 'acme', name: 'Site', jira_targets: ['web', 'https://acme.atlassian.net/browse/API-3'] } });
  assert.deepEqual(made.json().jira_targets, [{ kind: 'project', id: 'WEB' }, { kind: 'project', id: 'API' }]);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/projects', headers: auth, payload: { client: 'acme', name: 'Bad', jira_targets: ['??'] } })).statusCode, 400);

  const fetch = async (url) => (String(url).includes('/search/jql')
    ? reply({ issues: [{ key: 'WEB-7', fields: { summary: 'Move DNS', status: { name: 'To Do', statusCategory: { key: 'new' } } } }], isLast: true })
    : reply({ name: String(url).includes('/API') ? 'API' : 'Website' }));
  const results = await runSync(store, { sources: ['jira'], settings: { tokenKey: key }, fetch });
  assert.equal(results.jira.ok, true);
  assert.deepEqual(store.tasks.map((task) => [task.source, task.external_id, task.url]), [['jira', 'WEB-7', 'https://acme.atlassian.net/browse/WEB-7']]);
  const task = store.tasks[0];
  assert.equal(branchFor({ ...task, id: 1 }), 'web-7-move-dns');
  const matched = matchPullRequests([{ ...task, client_id: client.id, state: 'open', external_key: 'k1' }, { id: 9, kind: 'pr', client_id: client.id, state: 'open', external_id: 'a/b#2', title: 'WEB-7 move the DNS', body: '' }]);
  assert.equal(matched.get(9), 'k1');
});

test('a Jira webhook is believed only when signed with the secret in X-Hub-Signature', async () => {
  const store = new MemoryStore();
  const refreshed = [];
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async (options) => { refreshed.push(options); return {}; }, webhookDebounceMs: 5 });
  const { secret } = (await inject(app, { method: 'POST', url: '/v1/webhooks/jira/secret', headers: auth, payload: {} })).json();
  const body = JSON.stringify({ webhookEvent: 'jira:issue_updated', issue: { key: 'WEB-1' } });
  const post = (signature) => inject(app, { method: 'POST', url: '/v1/webhooks/jira', headers: { 'content-type': 'application/json', 'x-hub-signature': signature }, payload: body });
  assert.equal((await post(`sha256=${createHmac('sha256', 'nope').update(body).digest('hex')}`)).statusCode, 401);
  assert.equal((await post(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)).statusCode, 202);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(refreshed, [{ sources: ['jira'], projectIds: null }]);
});
