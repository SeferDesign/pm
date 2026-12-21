import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { readScope, scopeRequest, scopeSchema, scopeSizes } from '../src/scope.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { fakeGithub } from '../test-support/github-fake.js';

const auth = { authorization: 'Bearer t' };
const tied = { id: 'init-5', name: 'Initech', url: 'https://linear.app/x/initiative/initech', status: 'Active' };

/** A small fake Linear for the one thing Scope a project does there: a project in a team, inside the client's initiative. */
function linear() {
  const asked = [];
  const fetch = async (url, options) => {
    const { query, variables } = JSON.parse(options.body);
    const op = ['initiativeToProjectCreate', 'projectCreate', 'initiative(', 'initiatives(', 'teams('].find((name) => query.includes(name));
    asked.push({ op, variables });
    const reply = (data) => ({ ok: true, status: 200, json: async () => ({ data }) });
    if (op === 'teams(') return reply({ teams: { nodes: [{ id: 'team-1', key: 'WEB', name: 'Web' }].filter((team) => team.key === variables.key) } });
    if (op === 'initiatives(') return reply({ initiatives: { nodes: [{ ...tied, projects: { nodes: [] } }] } });
    if (op === 'initiative(') return reply({ initiative: { ...tied, projects: { nodes: [] } } });
    if (op === 'projectCreate') return reply({ projectCreate: { success: true, project: { id: 'proj-1', slugId: 'abc123def456', name: variables.input.name, url: 'https://linear.app/x/project/portal-abc123def456' } } });
    return reply({ initiativeToProjectCreate: { success: true } });
  };
  return { asked, fetch };
}

async function setup({ online = true, githubOptions = {} } = {}) {
  const store = new MemoryStore();
  const fake = linear();
  const github = fakeGithub(githubOptions);
  const synced = [];
  const fetch = (url, request) => (String(url).startsWith('https://api.github.com') ? github.fetch(url, request) : fake.fetch(url, request));
  const client = await store.createClient({ slug: 'initech', name: 'Initech', linear_initiative: { id: 'init-5', name: 'Initech', url: tied.url } });
  if (online) await store.setSetting('agent_seen_at', new Date().toISOString());
  const app = createApp({ store, apiAccessToken: 't', settings: { linearToken: 'lin_api_1', githubToken: 'ghp_env' }, sync: async (call) => { synced.push(call); return {}; }, fetch });
  const call = (method, url, payload) => inject(app, { method, url, headers: auth, ...(payload !== undefined && { payload }) });
  return { store, client, fake, github, synced, call };
}

const today = '2026-12-17';

test('the request carries the day, the context and the text, and asks for a strict answer', () => {
  const request = scopeRequest({ text: 'Build a portal.', today, client: { name: 'Initech' }, project: { name: 'Portal', description: 'Customer portal' }, openTitles: ['Set up hosting'], milestones: [{ name: 'Beta', date: '2026-12-30' }], model: 'sonnet' });
  assert.match(request.prompt, /^Today is 2026-12-17\.\nClient: Initech\nAdding to the existing project: Portal\nWhat it is: Customer portal/);
  assert.match(request.prompt, /Beta \(2026-12-30\)/);
  assert.match(request.prompt, /do not propose these again\):\n- Set up hosting/);
  assert.match(request.prompt, /"""\nBuild a portal\.\n"""$/);
  assert.equal(request.model, 'sonnet');
  assert.equal(request.schema, scopeSchema);
  assert.match(scopeRequest({ text: 'x', today }).prompt, /This is a new project\./);
});

test('an answer is cleaned: sizes become minutes, past and bad days go, the same work is listed once, a stray milestone is dropped', () => {
  const read = readScope({
    project: { name: '  Customer   portal ', description: ' A portal. ', target_date: '2026-12-01' },
    milestones: [{ name: 'Launch', date: '2027-02-01' }, { name: 'Design signed off', date: '2027-01-10' }, { name: 'Old', date: '2026-01-01' }, { name: 'No day', date: 'soon' }, { name: 'launch', date: '2027-03-01' }],
    tasks: [
      { title: ' Draft the layout. ', body: ' Two options ', estimate: 'm', due_date: '2027-01-20', milestone: 'design signed off' },
      { title: 'Draft the  layout', estimate: 'L' },
      { title: 'Build it', estimate: 'XL', due_date: '2026-11-01', milestone: 'Nowhere' },
      { title: 'Ship it', estimate: 'huge', due_date: '2027-02-05', milestone: 'Launch' },
      { title: '  ' }
    ]
  }, { today });
  assert.deepEqual(read.project, { name: 'Customer portal', description: 'A portal.', target_date: null });
  assert.deepEqual(read.milestones, [{ name: 'Design signed off', date: '2027-01-10' }, { name: 'Launch', date: '2027-02-01' }]);
  assert.deepEqual(read.tasks, [
    // Its due date is cut back to its milestone's.
    { title: 'Draft the layout.', body: 'Two options', estimate_minutes: scopeSizes.M, due_date: '2027-01-10', milestone: 'Design signed off' },
    { title: 'Build it', body: '', estimate_minutes: scopeSizes.XL, due_date: null, milestone: null },
    { title: 'Ship it', body: '', estimate_minutes: null, due_date: '2027-02-01', milestone: 'Launch' }
  ]);
  assert.deepEqual(readScope(null, { today }), { project: { name: '', description: '', target_date: null }, milestones: [], tasks: [] });
});

test('asking AI needs text, an agent and not too much, and makes nothing in pm', async () => {
  const { store, client, call } = await setup({ online: false });
  assert.equal((await call('POST', '/v1/workflows/scope', { text: '  ' })).statusCode, 400);
  assert.equal((await call('POST', '/v1/workflows/scope', { text: 'x'.repeat(100001) })).statusCode, 400);
  const offline = await call('POST', '/v1/workflows/scope', { text: 'A brief' });
  assert.equal(offline.statusCode, 409);
  assert.match(offline.json().error, /pm agent/);
  await store.setSetting('agent_seen_at', new Date().toISOString());
  assert.equal((await call('POST', '/v1/workflows/scope', { text: 'A brief', client: 'nobody' })).statusCode, 404);
  assert.equal((await call('POST', '/v1/workflows/scope', { note_id: 99 })).statusCode, 404);
  const asked = await call('POST', '/v1/workflows/scope', { text: 'Build a portal for Initech', client: 'initech' });
  assert.equal(asked.statusCode, 202, asked.body);
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.equal(claim.launch.action, 'ai');
  assert.match(claim.ai.prompt, /Client: Initech\nThis is a new project\./);
  assert.match(claim.ai.prompt, /Build a portal for Initech/);
  assert.ok(claim.ai.schema.properties.milestones);
  assert.equal((await call('GET', `/v1/workflows/scope/${asked.json().id}`)).json().status, 'running');
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'ok', output: { project: { name: 'Portal' }, milestones: [], tasks: [{ title: 'Kick off', estimate: 'S' }] } });
  const answer = (await call('GET', `/v1/workflows/scope/${asked.json().id}`)).json();
  assert.equal(answer.status, 'done');
  assert.deepEqual(answer.proposal.tasks.map((task) => [task.title, task.estimate_minutes]), [['Kick off', 45]]);
  assert.equal(answer.client_id, client.id);
  // Asking and reading created no project, milestone or task.
  assert.deepEqual([store.projects.length, store.tasks?.length ?? 0], [0, 0]);
});

test('a note is read for you, and an existing project brings its open tasks and milestones as context', async () => {
  const { store, client, call } = await setup();
  const project = await store.createProject({ client_id: client.id, slug: 'portal', name: 'Portal', description: 'Customer portal' });
  await store.addProjectMilestone(project.id, { name: 'Beta', due_date: '2027-01-15' });
  await store.upsertTask({ source: 'github', external_id: 'a/b#1', kind: 'issue', title: 'Set up hosting', state: 'open', client_id: client.id, project_id: project.id, scope: 'github:a/b', url: 'https://x' });
  const note = (await call('POST', '/v1/notes/pm', { title: 'Call', content: 'They want search and a login page.' })).json();
  const asked = await call('POST', '/v1/workflows/scope', { note_id: note.id, project: project.id });
  assert.equal(asked.statusCode, 202, asked.body);
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.prompt, /Client: Initech\nAdding to the existing project: Portal\nWhat it is: Customer portal/);
  assert.match(claim.ai.prompt, /Beta \(2027-01-15\)/);
  assert.match(claim.ai.prompt, /- Set up hosting/);
  assert.match(claim.ai.prompt, /They want search and a login page\./);
});

test('only a scope launch can be read as a proposal, and a failure says so', async () => {
  const { store, call } = await setup();
  const other = await store.createLaunch({ action: 'ai', title: 'x', options: { purpose: 'note-tasks' } });
  assert.equal((await call('GET', `/v1/workflows/scope/${other.id}`)).statusCode, 404);
  await call('POST', '/v1/launches/claim', { host: 'mac' }); // the other one
  const asked = await call('POST', '/v1/workflows/scope', { text: 'A brief' });
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: false, message: 'claude is not signed in' });
  const failed = (await call('GET', `/v1/workflows/scope/${asked.json().id}`)).json();
  assert.deepEqual([failed.status, failed.proposal, failed.message], ['failed', null, 'claude is not signed in']);
});

test('confirming: a new project in a Linear team of the client\'s initiative, with its milestones, and where its tasks can go', async () => {
  const { store, client, fake, synced, call } = await setup();
  const made = await call('POST', '/v1/workflows/scope/project', {
    client: 'initech', new: { name: 'Portal', description: 'Customer portal', target_date: '2027-03-01', place: { kind: 'linear', team: 'WEB' } },
    milestones: [{ name: 'Beta', date: '2027-01-15' }, { name: 'Launch', date: '2027-03-01' }]
  });
  assert.equal(made.statusCode, 201, made.body);
  const body = made.json();
  assert.deepEqual([body.project.slug, body.project.client_id, body.project.target_date, body.project.description], ['portal', client.id, '2027-03-01', 'Customer portal']);
  assert.deepEqual(body.project.linear_targets.map((target) => [target.kind, target.id]), [['project', 'abc123def456']]);
  assert.deepEqual(body.milestones.map((mark) => [mark.name, mark.date]), [['Beta', '2027-01-15'], ['Launch', '2027-03-01']]);
  assert.deepEqual(body.destinations.map((item) => [item.source, item.kind, item.id]), [['linear', 'project', 'abc123def456'], ['pm', 'project', String(body.project.id)]]);
  assert.equal(body.reused, false);
  assert.deepEqual(fake.asked.map((item) => item.op), ['initiatives(', 'teams(', 'initiative(', 'projectCreate', 'initiativeToProjectCreate']);
  assert.deepEqual(synced, [{ sources: ['linear'], projectIds: [body.project.id] }]);
  assert.equal(store.projects.length, 1);
});

test('confirming again picks up where it stopped: the project is used, no second one, no second milestone', async () => {
  const { store, fake, call } = await setup();
  const request = { client: 'initech', new: { name: 'Portal', place: { kind: 'linear', team: 'WEB' } }, milestones: [{ name: 'Beta', date: '2027-01-15' }] };
  const first = (await call('POST', '/v1/workflows/scope/project', request)).json();
  const asked = fake.asked.length;
  const again = await call('POST', '/v1/workflows/scope/project', { ...request, milestones: [...request.milestones, { name: 'Launch', date: '2027-03-01' }] });
  assert.equal(again.statusCode, 200);
  assert.deepEqual([again.json().project.id, again.json().reused, again.json().milestones.map((mark) => mark.name)], [first.project.id, true, ['Launch']]);
  assert.equal(fake.asked.length, asked); // nothing more was made at Linear
  assert.equal(store.projects.length, 1);
  assert.equal(again.json().project.milestones.length, 2);
});

test('confirming: a new private GitHub repository the project follows', async () => {
  const { github, call } = await setup();
  const made = await call('POST', '/v1/workflows/scope/project', { client: 'initech', new: { name: 'Site Rebuild', place: { kind: 'github', repo: { owner: 'acme' } } } });
  assert.equal(made.statusCode, 201, made.body);
  assert.deepEqual(github.created().map((item) => [item.path, item.body]), [['/orgs/acme/repos', { name: 'site-rebuild', private: true }]]);
  assert.deepEqual(made.json().project.github_repos, ['acme/site-rebuild']);
  assert.deepEqual(made.json().destinations.map((item) => [item.source, item.id]), [['github', 'acme/site-rebuild'], ['pm', String(made.json().project.id)]]);
});

test('confirming: the same place as another project of the client, ClickUp lists included', async () => {
  const { store, client, call } = await setup();
  const sibling = await store.createProject({ client_id: client.id, slug: 'old', name: 'Old site', clickup_targets: [{ kind: 'list', id: '901', name: 'Backlog' }], github_repos: ['acme/old'] });
  const bare = await store.createProject({ client_id: client.id, slug: 'bare', name: 'Bare' });
  const made = await call('POST', '/v1/workflows/scope/project', { client: 'initech', new: { name: 'Next', place: { kind: 'same_as', project: sibling.id } } });
  assert.equal(made.statusCode, 201, made.body);
  assert.deepEqual([made.json().project.clickup_targets.map((item) => item.id), made.json().project.github_repos], [['901'], ['acme/old']]);
  assert.deepEqual(made.json().destinations.map((item) => item.source), ['clickup', 'github', 'pm']);
  // A project with nowhere for tasks to go, or one of another client's, is no place to copy.
  assert.equal((await call('POST', '/v1/workflows/scope/project', { client: 'initech', new: { name: 'Third', place: { kind: 'same_as', project: bare.id } } })).statusCode, 409);
  const other = await store.createClient({ slug: 'globex', name: 'Globex' });
  const foreign = await store.createProject({ client_id: other.id, slug: 'x', name: 'X', github_repos: ['g/x'] });
  assert.equal((await call('POST', '/v1/workflows/scope/project', { client: 'initech', new: { name: 'Fourth', place: { kind: 'same_as', project: foreign.id } } })).statusCode, 400);
});

test('confirming: adding to an existing project only adds the milestones, and says where tasks can go', async () => {
  const { store, client, call } = await setup();
  const project = await store.createProject({ client_id: client.id, slug: 'portal', name: 'Portal', github_repos: ['acme/portal'] });
  const done = await call('POST', '/v1/workflows/scope/project', { project: project.id, milestones: [{ name: 'Beta', date: '2027-01-15' }] });
  assert.equal(done.statusCode, 200, done.body);
  assert.deepEqual([done.json().milestones.map((mark) => mark.name), done.json().destinations.map((item) => item.id), store.projects.length], [['Beta'], ['acme/portal', String(done.json().project.id)], 1]);
  assert.equal((await call('POST', '/v1/workflows/scope/project', { client: 'globex-nope', project: project.id })).statusCode, 400);
});

test('confirming checks everything before it makes anything', async () => {
  const { store, github, fake, call } = await setup();
  const post = (payload) => call('POST', '/v1/workflows/scope/project', payload);
  assert.equal((await post({})).statusCode, 400); // no client
  assert.equal((await post({ client: 'initech' })).statusCode, 400); // nothing to make
  assert.equal((await post({ client: 'initech', new: { name: '  ', place: { kind: 'github' } } })).statusCode, 400);
  assert.equal((await post({ client: 'initech', new: { name: 'Portal' } })).statusCode, 400); // no place
  assert.equal((await post({ client: 'initech', new: { name: 'Portal', place: { kind: 'jira' } } })).statusCode, 400);
  assert.equal((await post({ client: 'initech', new: { name: 'Portal', place: { kind: 'linear' } } })).statusCode, 400); // no team
  assert.equal((await post({ client: 'initech', new: { name: 'Portal', target_date: 'tomorrow', place: { kind: 'github' } } })).statusCode, 400);
  assert.equal((await post({ client: 'initech', new: { name: 'Portal', place: { kind: 'github', repo: { name: 'no spaces' } } } })).statusCode, 400);
  assert.equal((await post({ client: 'initech', new: { name: 'Portal', place: { kind: 'github' } }, milestones: [{ name: 'Beta', date: 'soon' }] })).statusCode, 400);
  await store.createClient({ slug: 'plain', name: 'Plain' });
  assert.equal((await post({ client: 'plain', new: { name: 'Portal', place: { kind: 'linear', team: 'WEB' } } })).statusCode, 409); // not in an initiative
  assert.deepEqual([store.projects.length, github.created().length, fake.asked.length], [0, 0, 0]);
});
