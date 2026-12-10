import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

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

/** Answers Linear's projects and initiatives queries. */
const linear = async (url, options) => {
  const { query } = JSON.parse(options.body);
  const data = query.includes('initiatives(first: 50') ? { initiatives: { nodes: initiatives } }
    : { viewer: { organization: { name: 'Sefer' } }, projects: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: projects } };
  return { ok: true, status: 200, json: async () => ({ data }) };
};

async function setup() {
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
  assert.deepEqual(found, { connected: false, projects: [], initiatives: [], problems: [] });
});
