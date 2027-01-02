import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { decryptToken, encryptToken, loadCredentials } from '../src/accounts.js';
import { clearDirectoryCache, listLinearLocations } from '../src/directory.js';
import { branchFor, promptFor } from '../src/launch.js';
import { fetchLinearIssues, issueFilter, mapIssue, normalizeLinearTarget } from '../src/sources/linear.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };

test('Linear teams and projects can be given as keys, ids or URLs', () => {
  const cases = {
    ENG: { kind: 'team', id: 'ENG' },
    'team:des': { kind: 'team', id: 'DES' },
    'project:8f3a2b1c4d5e': { kind: 'project', id: '8f3a2b1c4d5e' },
    'https://linear.app/acme/team/ENG/active': { kind: 'team', id: 'ENG' },
    'https://linear.app/acme/project/website-redesign-8f3a2b1c4d5e/overview': { kind: 'project', id: '8f3a2b1c4d5e' }
  };
  for (const [value, expected] of Object.entries(cases)) assert.deepEqual(normalizeLinearTarget(value), expected, value);
  assert.equal(normalizeLinearTarget('https://example.com/x'), null);
  assert.equal(normalizeLinearTarget({ kind: 'cycle', id: '1' }), null);
});

test('Linear issues map to tasks, and get branches and prompts that Linear links back', () => {
  const task = mapIssue({
    id: 'u1', identifier: 'ENG-123', title: 'Fix login', url: 'https://linear.app/acme/issue/ENG-123', priority: 2, priorityLabel: 'High',
    dueDate: '2026-12-20', createdAt: '2026-12-01T10:00:00Z', startedAt: '2026-12-03T15:00:00Z', state: { name: 'In Progress', type: 'started' },
    labels: { nodes: [{ name: 'bug' }] }, assignee: { displayName: 'rob' }, team: { name: 'Engineering' }, project: { name: 'Website' }
  });
  assert.deepEqual([task.external_id, task.state, task.status, task.priority, task.due_date, task.section, task.labels], ['ENG-123', 'active', 'In Progress', 'High', '2026-12-20', 'Website', ['bug']]);
  assert.equal(task.start_date.length, 10);
  assert.equal(mapIssue({ identifier: 'ENG-1', state: { type: 'backlog' } }).state, 'open');
  const linear = { ...task, id: 9, source: 'linear' };
  assert.equal(branchFor(linear), 'eng-123-fix-login');
  assert.match(promptFor(linear).prompt, /include `ENG-123`/);
  assert.deepEqual(issueFilter([{ kind: 'team', id: 'ENG' }, { kind: 'project', id: 'p1' }], { assignee: 'me' }), {
    state: { type: { nin: ['completed', 'canceled'] } },
    or: [{ team: { key: { in: ['ENG'] } } }, { project: { slugId: { in: ['p1'] } } }],
    assignee: { id: { eq: 'me' } }
  });
});

function fakeLinear({ teams = [{ key: 'ENG', name: 'Engineering' }], pages = 1 } = {}) {
  const requests = [];
  const fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({ url, auth: options.headers.Authorization, body });
    const ok = (data) => ({ ok: true, json: async () => ({ data }) });
    if (body.query.includes('viewer {')) return ok({ viewer: { id: 'me-1', organization: { urlKey: 'acme' } }, teams: { nodes: teams }, projects: { nodes: [{ slugId: 'p1', name: 'Website', url: 'https://linear.app/acme/project/website-p1' }] } });
    const page = body.variables.after ? 2 : 1;
    return ok({ issues: {
      nodes: [{ id: `i${page}`, identifier: `ENG-${page}`, title: `Issue ${page}`, state: { name: 'Todo', type: 'unstarted' } }],
      pageInfo: { hasNextPage: page < pages, endCursor: 'c1' }
    } });
  };
  return { fetch, requests };
}

test('a project reads its Linear issues page by page, only those assigned to the reader unless told otherwise', async () => {
  const { fetch, requests } = fakeLinear({ pages: 2 });
  const result = await fetchLinearIssues([{ kind: 'team', id: 'ENG' }], { token: 'lin_api_key', fetch, assignedToMe: true });
  assert.deepEqual(result.targets, [{ kind: 'team', id: 'ENG', name: 'Engineering', url: 'https://linear.app/acme/team/ENG/active' }]);
  const withProject = await fetchLinearIssues([{ kind: 'project', id: 'p1' }], { token: 'x', fetch: fakeLinear().fetch });
  assert.equal(withProject.targets[0].url, 'https://linear.app/acme/project/website-p1');
  assert.deepEqual(result.tasks.map((task) => task.external_id), ['ENG-1', 'ENG-2']);
  assert.equal(requests[0].auth, 'lin_api_key');
  assert.deepEqual(requests[1].body.variables.filter.assignee, { id: { eq: 'me-1' } });
  const everyone = fakeLinear();
  await fetchLinearIssues([{ kind: 'team', id: 'ENG' }], { token: 'oauth', fetch: everyone.fetch });
  assert.equal(everyone.requests[0].auth, 'Bearer oauth');
  assert.equal(everyone.requests[1].body.variables.filter.assignee, undefined);
  // A team this token can't see: 404, so the next account is tried.
  await assert.rejects(fetchLinearIssues([{ kind: 'team', id: 'OPS' }], { token: 'x', fetch: fakeLinear().fetch }), (error) => error.status === 404);
});

test('syncing Linear fills in target names and keeps a project\'s issues in its own scope', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', linear_targets: [{ kind: 'team', id: 'ENG' }], assigned_only: false });
  const result = await runSync(store, { sources: ['linear'], settings: { linearToken: 'lin_api_key' }, fetch: fakeLinear().fetch });
  assert.deepEqual([result.linear.ok, result.linear.count], [true, 1]);
  assert.deepEqual(store.tasks.map((task) => [task.source, task.scope, task.external_id]), [['linear', 'linear:project:1', 'ENG-1']]);
  assert.deepEqual(store.projects[0].linear_targets, [{ kind: 'team', id: 'ENG', name: 'Engineering', url: 'https://linear.app/acme/team/ENG/active' }]);
});

test('connecting Linear stores the refresh token, and an expiring token is renewed before use', async () => {
  const store = new MemoryStore();
  const oauth = { github: {}, clickup: {}, linear: { clientId: 'lin-id', clientSecret: 'lin-secret' }, appUrl: 'https://pm.localhost', tokenKey: key };
  const tokenRequests = [];
  const fetch = async (url, options) => {
    if (url === 'https://api.linear.app/oauth/token') {
      const form = new URLSearchParams(options.body);
      tokenRequests.push(Object.fromEntries(form));
      const round = tokenRequests.length;
      return { ok: true, json: async () => ({ access_token: `access-${round}`, refresh_token: `refresh-${round}`, expires_in: round === 1 ? 60 : 86399 }) };
    }
    return { ok: true, json: async () => ({ data: { viewer: { id: 'user-1', name: 'Rob', displayName: 'rob', organization: { name: 'Acme' } } } }) };
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const started = (await inject(app, { method: 'POST', url: '/v1/accounts/linear/authorize', headers: auth })).json();
  const url = new URL(started.url);
  assert.deepEqual([url.origin + url.pathname, url.searchParams.get('scope'), url.searchParams.get('response_type')], ['https://linear.app/oauth/authorize', 'read,write,admin', 'code']);
  const done = await inject(app, { method: 'POST', url: '/v1/accounts/linear/callback', headers: auth, payload: { code: 'c1', state: url.searchParams.get('state') } });
  assert.equal(done.statusCode, 201);
  assert.deepEqual([done.json().account.login, done.json().account.name], ['rob', 'Acme']);
  assert.deepEqual([tokenRequests[0].grant_type, tokenRequests[0].code, tokenRequests[0].redirect_uri], ['authorization_code', 'c1', 'https://pm.localhost/connect/linear/callback']);
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'refresh-1');

  // The first token expires within the renewal margin, so loading credentials swaps it (and the refresh token) for new ones.
  const credentials = await loadCredentials(store, { tokenKey: key }, { oauth, fetch });
  assert.equal(credentials.linear[0].token, 'access-2');
  assert.deepEqual([tokenRequests[1].grant_type, tokenRequests[1].refresh_token], ['refresh_token', 'refresh-1']);
  assert.equal(decryptToken(store.accounts[0].token_encrypted, key), 'access-2');
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'refresh-2');
  // Fresh now: no more renewals.
  await loadCredentials(store, { tokenKey: key }, { oauth, fetch });
  assert.equal(tokenRequests.length, 2);
});

test('a Linear token that can\'t be renewed asks to be connected again instead of failing the sync', async () => {
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'linear', external_id: 'u', login: 'rob', token_encrypted: encryptToken('old', key), refresh_token_encrypted: encryptToken('gone', key), token_expires_at: '2020-01-01 00:00:00' });
  const fetch = async () => ({ ok: false, status: 400, json: async () => ({ error: 'invalid_grant', error_description: 'refresh token expired' }) });
  const oauth = { linear: { clientId: 'a', clientSecret: 'b' } };
  const [credential] = (await loadCredentials(store, { tokenKey: key }, { oauth, fetch })).linear;
  assert.equal(credential.token, null);
  assert.match(credential.problem, /Linear rob needs connecting again \(Linear: refresh token expired\)/);
});

test('Linear teams and unfinished projects are listed for the picker', async () => {
  clearDirectoryCache();
  const fetch = async () => ({ ok: true, json: async () => ({ data: {
    viewer: { organization: { name: 'Acme' } },
    teams: { nodes: [{ key: 'ENG', name: 'Engineering' }] },
    projects: { nodes: [
      { slugId: 'p1', name: 'Website', teams: { nodes: [{ key: 'ENG', name: 'Engineering' }] } },
      { slugId: 'p2', name: 'Old', completedAt: '2026-01-01', teams: { nodes: [] } }
    ] }
  } }) });
  const { locations } = await listLinearLocations([{ accountId: 1, label: 'rob', token: 'x' }], { fetch });
  assert.deepEqual(locations.map((item) => [item.kind, item.id, item.name, item.path]), [
    ['team', 'ENG', 'Engineering', 'Acme › ENG'], ['project', 'p1', 'Website', 'Acme › Engineering']
  ]);
});

test('projects take Linear teams and projects, and reject anything else', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const made = await inject(app, { method: 'POST', url: '/v1/projects', headers: auth, payload: { client: 'acme', name: 'App', linear_targets: ['ENG', 'https://linear.app/acme/team/ENG/all', 'project:abc123def456'] } });
  assert.deepEqual(made.json().linear_targets, [{ kind: 'team', id: 'ENG' }, { kind: 'project', id: 'abc123def456' }]);
  const bad = await inject(app, { method: 'PATCH', url: '/v1/projects/1', headers: auth, payload: { linear_targets: ['https://example.com'] } });
  assert.equal(bad.statusCode, 400);
});
