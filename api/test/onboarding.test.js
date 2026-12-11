import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

/** A fake Linear: answers by the operation in the query and keeps what was asked, as { op, variables }. */
function linear({ initiatives = [], teams = [{ id: 'team-1', key: 'WEB', name: 'Web' }], fail = {} } = {}) {
  const asked = [];
  const fetch = async (url, options) => {
    const { query, variables } = JSON.parse(options.body);
    const op = ['initiativeToProjectCreate', 'initiativeCreate', 'projectCreate', 'initiative(', 'initiatives(', 'teams('].find((name) => query.includes(name));
    asked.push({ op, variables });
    const reply = (data) => ({ ok: true, status: 200, json: async () => ({ data }) });
    if (fail[op]) return { ok: true, status: 200, json: async () => ({ errors: [{ message: fail[op], extensions: { code: 'FORBIDDEN' } }] }) };
    if (op === 'teams(') return reply({ teams: { nodes: teams.filter((team) => team.key === variables.key) } });
    if (op === 'initiatives(') return reply({ initiatives: { nodes: initiatives.map((item) => ({ projects: { nodes: [] }, ...item })) } });
    if (op === 'initiative(') return reply({ initiative: initiatives.find((item) => item.id === variables.id) || null });
    if (op === 'initiativeCreate') return reply({ initiativeCreate: { success: true, initiative: { id: 'init-1', name: variables.input.name, url: 'https://linear.app/x/initiative/acme', status: 'Planned' } } });
    if (op === 'projectCreate') return reply({ projectCreate: { success: true, project: { id: 'proj-1', slugId: 'abc123def456', name: variables.input.name, url: 'https://linear.app/x/project/site-abc123def456' } } });
    return reply({ initiativeToProjectCreate: { success: true } });
  };
  return { asked, fetch };
}

async function setup(options, settings = { linearToken: 'lin_api_1' }) {
  const store = new MemoryStore();
  const fake = linear(options);
  const synced = [];
  const app = createApp({ store, apiAccessToken: 't', settings, sync: async (call) => { synced.push(call); return {}; }, fetch: fake.fetch });
  const post = (payload) => inject(app, { method: 'POST', url: '/v1/onboarding', headers: auth, payload });
  return { store, fake, synced, post };
}

test('internal: makes the Linear initiative and project, then a client and project tied to them', async () => {
  const { store, fake, synced, post } = await setup();
  const made = await post({ name: ' Acme Co ', management: 'internal', project_name: 'Website', linear_team: 'WEB' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(fake.asked.map((call) => call.op), ['teams(', 'initiatives(', 'initiativeCreate', 'projectCreate', 'initiativeToProjectCreate']);
  assert.deepEqual(fake.asked[2].variables, { input: { name: 'Acme Co' } });
  assert.deepEqual(fake.asked[3].variables, { input: { name: 'Website', teamIds: ['team-1'] } });
  assert.deepEqual(fake.asked[4].variables, { input: { initiativeId: 'init-1', projectId: 'proj-1' } });
  const { client, project } = made.json();
  assert.deepEqual([client.slug, client.name, client.linear_initiative.id], ['acme-co', 'Acme Co', 'init-1']);
  assert.deepEqual([project.slug, project.name, project.client_id], ['website', 'Website', client.id]);
  assert.deepEqual(project.linear_targets.map((target) => [target.kind, target.id]), [['project', 'abc123def456']]);
  assert.equal(store.projects.length, 1);
  assert.deepEqual(synced, [{ sources: ['linear'] }]);
  assert.match(made.json().message, /made initiative Acme Co and made project Website/);
});

test('internal without a project makes only the initiative', async () => {
  const { fake, post } = await setup();
  const made = await post({ name: 'Acme', management: 'internal' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(fake.asked.map((call) => call.op), ['initiatives(', 'initiativeCreate']);
  assert.equal(made.json().project, null);
  assert.equal(made.json().client.linear_initiative.name, 'Acme');
});

test('internal: an unfinished initiative with that name is used again, with its project', async () => {
  const { fake, post } = await setup({ initiatives: [
    { id: 'old', name: 'acme', url: 'u0', status: 'Completed', projects: { nodes: [] } },
    { id: 'init-9', name: 'acme', url: 'u9', status: 'Active', projects: { nodes: [{ id: 'p9', slugId: 'aaaabbbbcccc', name: 'WEBSITE', url: 'pu' }] } }
  ] });
  const made = await post({ name: 'Acme', management: 'internal', project_name: 'Website', linear_team: 'WEB' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(fake.asked.map((call) => call.op), ['teams(', 'initiatives(']);
  assert.deepEqual(made.json().linear.reused, ['initiative', 'project']);
  assert.equal(made.json().client.linear_initiative.id, 'init-9');
  assert.equal(made.json().project.linear_targets[0].id, 'aaaabbbbcccc');
});

test('external: makes the client and project in pm and touches nothing at Linear', async () => {
  const { fake, store, post } = await setup({}, {});
  const made = await post({ name: 'Globex', management: 'external', project_name: 'Portal', linear_team: 'WEB' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(fake.asked, []);
  assert.ok(!made.json().client.linear_initiative);
  assert.deepEqual(made.json().project.linear_targets, []);
  assert.equal(store.projects.length, 1);
  assert.equal(made.json().linear, null);
});

test('it refuses before making anything: no management, a taken client, no team, an unknown team, no Linear account', async () => {
  const { fake, store, post } = await setup();
  await store.createClient({ slug: 'taken', name: 'Taken' });
  assert.equal((await post({ name: 'Acme' })).statusCode, 400);
  assert.equal((await post({ management: 'internal' })).statusCode, 400);
  assert.equal((await post({ name: 'Taken', management: 'internal' })).statusCode, 409);
  assert.equal((await post({ name: 'Acme', management: 'internal', project_name: 'Site' })).statusCode, 400);
  const unknown = await post({ name: 'Acme', management: 'internal', project_name: 'Site', linear_team: 'NOPE' });
  assert.equal(unknown.statusCode, 502);
  assert.match(unknown.json().error, /NOPE not found/);
  assert.ok(fake.asked.every((call) => call.op === 'teams('));
  assert.equal(store.clients.length, 1);
  const bare = await setup({}, {});
  const none = await bare.post({ name: 'Acme', management: 'internal' });
  assert.equal(none.statusCode, 409);
  assert.equal(bare.store.clients.length, 0);
});

test('a Linear account that can only read says so, and no client is made', async () => {
  const { store, post } = await setup({ fail: { initiativeCreate: 'Forbidden' } });
  const made = await post({ name: 'Acme', management: 'internal' });
  assert.equal(made.statusCode, 502);
  assert.match(made.json().error, /only allows reading/);
  assert.equal(store.clients.length, 0);
});

const tied = { id: 'init-5', name: 'Initech', url: 'https://linear.app/x/initiative/initech', status: 'Active' };

test('project: makes the project in Linear, inside the client\'s initiative, and a pm project that follows it', async () => {
  const { store, fake, synced, post } = await setup({ initiatives: [{ ...tied, projects: { nodes: [] } }] });
  const client = await store.createClient({ slug: 'initech', name: 'Initech', linear_initiative: { id: 'init-5', name: 'Initech', url: tied.url } });
  const made = await post({ kind: 'project', client: 'initech', project_name: 'Portal', linear_team: 'WEB' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(fake.asked.map((call) => call.op), ['initiatives(', 'teams(', 'initiative(', 'projectCreate', 'initiativeToProjectCreate']);
  assert.deepEqual(fake.asked[3].variables, { input: { name: 'Portal', teamIds: ['team-1'] } });
  assert.deepEqual(fake.asked[4].variables, { input: { initiativeId: 'init-5', projectId: 'proj-1' } });
  const { project } = made.json();
  assert.deepEqual([project.slug, project.name, project.client_id], ['portal', 'Portal', client.id]);
  assert.deepEqual(project.linear_targets.map((target) => [target.kind, target.id]), [['project', 'abc123def456']]);
  assert.equal(store.clients.length, 1);
  assert.deepEqual(synced, [{ sources: ['linear'] }]);
  assert.match(made.json().message, /Added Portal to Initech; at Linear made project Portal in Initech/);
});

test('project: a project of that name already in the initiative is followed rather than made again', async () => {
  const { store, fake, post } = await setup({ initiatives: [{ ...tied, projects: { nodes: [{ id: 'p9', slugId: 'aaaabbbbcccc', name: 'PORTAL', url: 'pu' }] } }] });
  await store.createClient({ slug: 'initech', name: 'Initech', linear_initiative: { id: 'init-5', name: 'Initech' } });
  const made = await post({ kind: 'project', client: 'initech', project_name: 'Portal', linear_team: 'WEB' });
  assert.equal(made.statusCode, 201);
  assert.ok(!fake.asked.some((call) => call.op === 'projectCreate'));
  assert.deepEqual(made.json().linear.reused, ['project']);
  assert.equal(made.json().project.linear_targets[0].id, 'aaaabbbbcccc');
});

test('project: it refuses before making anything: unknown or untied client, no name, no team, a taken name, a vanished initiative', async () => {
  const { store, fake, post } = await setup({ initiatives: [{ ...tied, projects: { nodes: [] } }] });
  const initech = await store.createClient({ slug: 'initech', name: 'Initech', linear_initiative: { id: 'init-5', name: 'Initech' } });
  await store.createClient({ slug: 'plain', name: 'Plain' });
  await store.createClient({ slug: 'gone', name: 'Gone', linear_initiative: { id: 'init-0', name: 'Gone' } });
  await store.createProject({ slug: 'portal', name: 'Portal', client_id: initech.id });
  assert.equal((await post({ kind: 'project', project_name: 'X', linear_team: 'WEB' })).statusCode, 400);
  assert.equal((await post({ kind: 'project', client: 'nope', project_name: 'X', linear_team: 'WEB' })).statusCode, 404);
  assert.equal((await post({ kind: 'project', client: 'plain', project_name: 'X', linear_team: 'WEB' })).statusCode, 409);
  assert.equal((await post({ kind: 'project', client: 'initech', linear_team: 'WEB' })).statusCode, 400);
  assert.equal((await post({ kind: 'project', client: 'initech', project_name: 'X' })).statusCode, 400);
  assert.equal((await post({ kind: 'project', client: 'initech', project_name: 'Portal', linear_team: 'WEB' })).statusCode, 409);
  assert.equal((await post({ kind: 'project', client: 'gone', project_name: 'X', linear_team: 'WEB' })).statusCode, 502);
  const wrongTeam = await post({ kind: 'project', client: 'initech', project_name: 'X', linear_team: 'NOPE' });
  assert.equal(wrongTeam.statusCode, 502);
  assert.equal(fake.asked.filter((call) => ['projectCreate', 'initiativeToProjectCreate'].includes(call.op)).length, 0);
  assert.equal((await post({ kind: 'bogus' })).statusCode, 400);
  const bare = await setup({}, {});
  await bare.store.createClient({ slug: 'initech', name: 'Initech', linear_initiative: { id: 'init-5', name: 'Initech' } });
  assert.equal((await bare.post({ kind: 'project', client: 'initech', project_name: 'X', linear_team: 'WEB' })).statusCode, 409);
  assert.equal(bare.store.projects.length, 0);
});
