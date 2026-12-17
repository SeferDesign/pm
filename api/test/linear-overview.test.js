import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { clearDirectoryCache } from '../src/directory.js';

const auth = { authorization: 'Bearer t' };

const initiatives = [
  { id: 'i1', name: 'Acme 2026', url: 'u1', status: 'Active', projects: { nodes: [{ slugId: 'aaaaaaaa1111' }, { slugId: 'bbbbbbbb2222' }] } },
  { id: 'i2', name: 'Globex', url: 'u2', status: 'Planned', projects: { nodes: [] } }
];
const projects = [
  { id: 'p1', slugId: 'aaaaaaaa1111', name: 'Website', url: 'pu1', status: { name: 'In Progress', type: 'started' }, teams: { nodes: [{ key: 'WEB', name: 'Web' }] }, initiatives: { nodes: [{ id: 'i1', name: 'Acme 2026' }] } },
  { id: 'p2', slugId: 'bbbbbbbb2222', name: 'Mobile', url: 'pu2', status: { name: 'Planned', type: 'planned' }, teams: { nodes: [{ key: 'MOB', name: 'Mobile' }] }, initiatives: { nodes: [{ id: 'i1', name: 'Acme 2026' }] } },
  { id: 'p3', slugId: 'cccccccc3333', name: 'Archive', url: 'pu3', status: { name: 'Completed', type: 'completed' }, teams: { nodes: [{ key: 'WEB', name: 'Web' }] }, initiatives: { nodes: [] } },
  { id: 'p4', slugId: 'dddddddd4444', name: 'Billing', url: 'pu4', status: { name: 'In Progress', type: 'started' }, teams: { nodes: [{ key: 'FIN', name: 'Finance' }] }, initiatives: { nodes: [] } }
];

const quotas = [
  { key: 'max-teams', name: 'Teams', description: 'Maximum number of active teams in the workspace.', limit: 1000, scope: 'workspace' },
  { key: 'max-issues-per-team', name: 'Issues per team', description: 'Maximum number of active issues in a team.', limit: 60000, scope: 'team' }
];

/** Answers Linear's projects, initiatives and limits queries. */
const linear = async (url, options) => {
  const { query } = JSON.parse(options.body);
  if (query.includes('quotas(')) return { ok: true, status: 200, json: async () => ({ data: { quotas: { nodes: quotas } } }) };
  if (query.includes('createdIssueCount')) {
    const data = { viewer: { organization: { id: 'o1', name: 'Sefer', urlKey: 'sefer', createdIssueCount: 251, userCount: 1, trialEndsAt: null, subscription: null } }, teams: { nodes: [{ issueCount: 150 }, { issueCount: 52 }] } };
    return { ok: true, status: 200, json: async () => ({ data }) };
  }
  const data = query.includes('initiatives(first: 50') ? { initiatives: { nodes: initiatives } }
    : { viewer: { organization: { name: 'Sefer' } }, projects: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: projects } };
  return { ok: true, status: 200, json: async () => ({ data }) };
};

async function setup() {
  clearDirectoryCache();
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme', linear_initiative: { id: 'i1', name: 'Acme 2026', url: 'u1' } });
  await store.createClient({ slug: 'globex', name: 'Globex' });
  await store.createProject({ client_id: acme.id, slug: 'site', name: 'Site', linear_targets: [{ kind: 'project', id: 'aaaaaaaa1111', name: 'Website' }] });
  await store.createProject({ client_id: acme.id, slug: 'web-team', name: 'Web team', linear_targets: [{ kind: 'team', id: 'WEB' }] });
  const app = createApp({ store, apiAccessToken: 't', settings: { linearToken: 'lin_api_1' }, sync: async () => ({}), fetch: linear });
  return { store, app };
}

test('every Linear project says which pm projects follow it, and an unfollowed one suggests its initiative\'s client', async () => {
  const { app } = await setup();
  const found = (await inject(app, { method: 'GET', url: '/v1/linear/overview', headers: auth })).json();
  assert.equal(found.connected, true);
  // Finished projects last.
  assert.deepEqual(found.projects.map((project) => project.name), ['Billing', 'Mobile', 'Website', 'Archive']);
  const byName = Object.fromEntries(found.projects.map((project) => [project.name, project]));
  assert.deepEqual(byName.Website.pm_projects.map((project) => project.name), ['Site']);
  assert.equal(byName.Website.suggested_client, null);
  assert.deepEqual(byName.Website.via_team, []);
  // Followed only through its team.
  assert.deepEqual(byName.Archive.pm_projects, []);
  assert.deepEqual(byName.Archive.via_team.map((project) => project.name), ['Web team']);
  // Not followed: its initiative is tied to Acme.
  assert.deepEqual(byName.Mobile.pm_projects, []);
  assert.equal(byName.Mobile.suggested_client.slug, 'acme');
  assert.equal(byName.Billing.suggested_client, null);
  assert.deepEqual(byName.Mobile.initiatives, [{ id: 'i1', name: 'Acme 2026' }]);
  assert.equal(byName.Website.status, 'In Progress');
});

test('every Linear initiative says which pm client it is tied to', async () => {
  const { app } = await setup();
  const found = (await inject(app, { method: 'GET', url: '/v1/linear/overview', headers: auth })).json();
  assert.deepEqual(found.initiatives.map((item) => [item.name, item.client?.slug ?? null, item.project_count]), [['Acme 2026', 'acme', 2], ['Globex', null, 0]]);
});

test('without a Linear account the overview says it is not connected', async () => {
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}), fetch: linear });
  const found = (await inject(app, { method: 'GET', url: '/v1/linear/overview', headers: auth })).json();
  assert.deepEqual(found, { connected: false, projects: [], initiatives: [], limits: [], problems: [] });
});

test('a workspace with no subscription is on the Free plan, whose limit is 250 open issues', async () => {
  const { app } = await setup();
  const found = (await inject(app, { method: 'GET', url: '/v1/linear/overview', headers: auth })).json();
  assert.equal(found.limits.length, 1);
  const [workspace] = found.limits;
  assert.deepEqual([workspace.workspace, workspace.plan, workspace.issue_count, workspace.issue_limit, workspace.issues_created], ['Sefer', 'free', 202, 250, 251]);
  assert.deepEqual(workspace.quotas.map((quota) => [quota.key, quota.limit, quota.scope]), [['max-teams', 1000, 'workspace'], ['max-issues-per-team', 60000, 'team']]);
  assert.equal(workspace.note, null);
});

test('a paid workspace has no issue limit, and one whose quotas cannot be read still shows its plan', async () => {
  const paid = async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.includes('quotas(')) return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Cannot query field "quotas"', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] }) };
    if (query.includes('createdIssueCount')) {
      const data = { viewer: { organization: { id: 'o1', name: 'Sefer', urlKey: 'sefer', createdIssueCount: 900, userCount: 4, trialEndsAt: null, subscription: { type: 'business', seats: 4 } } }, teams: { nodes: [{ issueCount: 600 }] } };
      return { ok: true, status: 200, json: async () => ({ data }) };
    }
    return linear(url, options);
  };
  clearDirectoryCache();
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: { linearToken: 'lin_api_1' }, sync: async () => ({}), fetch: paid });
  const found = (await inject(app, { method: 'GET', url: '/v1/linear/overview', headers: auth })).json();
  const [workspace] = found.limits;
  assert.deepEqual([workspace.plan, workspace.seats, workspace.issue_count, workspace.issue_limit], ['business', 4, 600, null]);
  assert.deepEqual(workspace.quotas, []);
  assert.match(workspace.note, /quotas/);
});
