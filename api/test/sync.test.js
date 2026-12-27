import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('a failing repository keeps its tasks and is reported, while the others refresh', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: false });
  await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', github_repos: ['acme/web'], clickup_targets: [{ kind: 'list', id: '55' }], assigned_only: false });
  let broken = false;
  const fetch = async (url) => {
    if (url.endsWith('/list/55')) return { ok: true, json: async () => ({ id: '55', name: 'Website' }) };
    if (url.includes('clickup')) return { ok: true, json: async () => ({ last_page: true, tasks: [{ id: 'cu1', name: 'Copy', status: { status: 'to do', type: 'open' } }] }) };
    if (broken && url.includes('acme/web')) return { ok: false, status: 500, json: async () => ({ message: 'boom' }) };
    const repo = url.includes('acme/web') ? 'web' : 'app';
    return { ok: true, json: async () => [{ number: 1, title: `${repo} issue`, state: 'open' }] };
  };
  const settings = { githubToken: 'gh', clickupToken: 'pk' };
  const first = await runSync(store, { sources: ['github', 'clickup'], settings, fetch, now: new Date('2026-12-08T10:00:00Z') });
  assert.equal(first.github.ok, true);
  assert.equal(first.clickup.count, 1);
  assert.deepEqual(store.projects[1].clickup_targets, [{ kind: 'list', id: '55', name: 'Website', url: null }]);
  assert.deepEqual(store.tasks.map((task) => [task.source, task.scope, task.title]).sort(), [
    ['clickup', 'clickup:project:2', 'Copy'], ['github', 'github:acme/app', 'app issue'], ['github', 'github:acme/web', 'web issue']
  ]);

  broken = true;
  const second = await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:05:00Z') });
  assert.deepEqual([second.github.ok, second.github.count], [false, 1]);
  assert.match(second.github.message, /GitHub acme\/web: boom/);
  assert.equal(store.tasks.filter((task) => task.source === 'github').length, 2);

  // Detaching a repository removes its tasks on the next sync.
  await store.updateProject(1, { github_repos: [] });
  broken = false;
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:10:00Z') });
  assert.deepEqual(store.tasks.filter((task) => task.source === 'github').map((task) => task.scope), ['github:acme/web']);
});

test('by default a project pulls only what is assigned to the account reading it; it can pull everything', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', github_repos: ['acme/web'], clickup_targets: [{ kind: 'list', id: '55' }] });
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    const ok = (body) => ({ ok: true, json: async () => body });
    if (url === 'https://api.github.com/user') return ok({ id: 1, login: 'rob-gh' });
    if (url.endsWith('/v2/user')) return ok({ user: { id: 777, username: 'rob' } });
    if (url.endsWith('/list/55')) return ok({ id: '55', name: 'Website' });
    if (url.includes('clickup')) return ok({ last_page: true, tasks: [] });
    return ok([]);
  };
  // Environment tokens: pm asks once who they belong to.
  await runSync(store, { sources: ['github', 'clickup'], settings: { githubToken: 'gh', clickupToken: 'pk_1' }, fetch });
  assert.ok(urls.some((url) => url.includes('/repos/acme/web/issues?') && url.includes('assignee=rob-gh')));
  assert.ok(urls.some((url) => url.includes('/list/55/task?') && url.includes('assignees%5B%5D=777')));

  urls.length = 0;
  await store.updateProject(1, { assigned_only: false });
  await runSync(store, { sources: ['github', 'clickup'], settings: { githubToken: 'gh', clickupToken: 'pk_1' }, fetch });
  assert.ok(!urls.some((url) => url.includes('assignee')));
  assert.ok(!urls.some((url) => url.endsWith('/user')));
});

test('a project with several GitHub repositories reads each, and dropping one removes only its tasks', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'combo', name: 'Combo', github_repos: ['acme/web', 'acme/api'], assigned_only: false });
  const fetch = async (url) => ({ ok: true, json: async () => [{ number: 1, title: `${url.includes('acme/web') ? 'web' : 'api'} issue`, state: 'open' }] });
  const settings = { githubToken: 'gh' };
  const first = await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:00:00Z') });
  assert.equal(first.github.count, 2);
  assert.deepEqual(store.tasks.map((task) => [task.project_id, task.scope, task.external_id]).sort(), [[1, 'github:acme/api', 'acme/api#1'], [1, 'github:acme/web', 'acme/web#1']]);
  await store.updateProject(1, { github_repos: ['acme/api'] });
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:10:00Z') });
  assert.deepEqual(store.tasks.map((task) => task.scope), ['github:acme/api']);
});

test('a repository whose pull request checks the token cannot read still syncs, and the sources page is told what is missing', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', github_repos: ['acme/web'], assigned_only: false });
  const fetch = async (url) => {
    if (url.endsWith('/graphql')) return { ok: true, status: 200, json: async () => ({ data: { repository: { p3: { reviewDecision: 'APPROVED', headRefName: 'fix' } } }, errors: [{ message: 'Resource not accessible by personal access token' }] }) };
    return { ok: true, json: async () => [{ number: 3, title: 'Fix', state: 'open', pull_request: {} }] };
  };
  const results = await runSync(store, { sources: ['github'], settings: { githubToken: 'gh' }, fetch });
  assert.equal(results.github.ok, true);
  assert.equal(store.tasks[0].pr_review, 'approved');
  const [run] = await store.listSyncRuns();
  assert.deepEqual(run.problems, []);
  assert.match(run.notes[0].message, /Checks and reviews of its pull requests could not be read \(Resource not accessible by personal access token\)/);
  // Once the token can read them, the note goes.
  const fine = async (url) => (url.endsWith('/graphql') ? { ok: true, status: 200, json: async () => ({ data: { repository: { p3: { reviewDecision: 'APPROVED' } } } }) } : fetch(url));
  await runSync(store, { sources: ['github'], settings: { githubToken: 'gh' }, fetch: fine });
  assert.deepEqual((await store.listSyncRuns())[0].notes, []);
});

test('sources and projects are read at the same time, and a slow or failing one does not hold up the rest', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  for (const name of ['a', 'b', 'c', 'd']) {
    await store.createProject({ client_id: client.id, slug: name, name, github_repos: [`acme/${name}`], clickup_targets: name === 'a' ? [{ kind: 'list', id: '55' }] : [], assigned_only: false });
  }
  let inFlight = 0;
  let peak = 0;
  const fetch = async (url) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 40));
    inFlight -= 1;
    if (url.endsWith('/list/55')) return { ok: true, json: async () => ({ id: '55', name: 'Website' }) };
    if (url.includes('clickup')) return { ok: true, json: async () => ({ last_page: true, tasks: [{ id: 'cu1', name: 'Copy', status: { status: 'to do', type: 'open' } }] }) };
    if (url.includes('acme/c')) return { ok: false, status: 500, json: async () => ({ message: 'boom' }) };
    const repo = url.match(/acme\/(\w)/)[1];
    return { ok: true, json: async () => [{ number: 1, title: `${repo} issue`, state: 'open' }] };
  };
  const began = Date.now();
  const results = await runSync(store, { sources: ['github', 'clickup'], settings: { githubToken: 'gh', clickupToken: 'pk' }, fetch });
  const took = Date.now() - began;
  // Four repositories and a ClickUp list read one after the other would take over 6 requests x 40 ms; together they take a few.
  assert.ok(peak >= 4, `at most ${peak} requests at once`);
  assert.ok(took < 200, `took ${took} ms`);
  assert.deepEqual(Object.keys(results), ['github', 'clickup']);
  assert.equal(results.clickup.ok, true);
  // c failed, and a, b and d were still saved, each in its own scope.
  assert.equal(results.github.ok, false);
  assert.match(results.github.message, /^c: GitHub acme\/c: boom$/);
  assert.deepEqual(store.tasks.filter((task) => task.source === 'github').map((task) => task.title).sort(), ['a issue', 'b issue', 'd issue']);
});

test('the limiter runs at most the number of jobs it is given, and starts them in order', async () => {
  const { limiter } = await import('../src/sources/limits.js');
  const gate = limiter(2);
  const started = [];
  let active = 0;
  let peak = 0;
  const jobs = [0, 1, 2, 3, 4].map((id) => gate(async () => {
    started.push(id);
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 10));
    active -= 1;
    return id * 2;
  }));
  assert.deepEqual(await Promise.all(jobs), [0, 2, 4, 6, 8]);
  assert.deepEqual(started, [0, 1, 2, 3, 4]);
  assert.equal(peak, 2);
});

test('a sync reads a project\'s tasks once and writes only what changed, and what it leaves alone is still seen', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: false });
  const issues = [{ number: 1, title: 'One', state: 'open' }, { number: 2, title: 'Two', state: 'open' }, { number: 3, title: 'Three', state: 'open' }];
  const fetch = async () => ({ ok: true, json: async () => issues });
  const settings = { githubToken: 'gh' };
  const writes = [];
  const upsert = store.upsertTask.bind(store);
  store.upsertTask = async (task, options) => {
    const change = await upsert(task, options);
    if (!change.unchanged) writes.push(task.title);
    return change;
  };
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:00:00Z') });
  assert.deepEqual(writes, ['One', 'Two', 'Three']);
  assert.equal(store.events.length, 0, 'the first read of a project is not news');

  // Nothing changed: nothing is written, but every task was seen, so none is retired as gone.
  writes.length = 0;
  store.reads.scopeTasks = 0;
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:02:00Z') });
  assert.deepEqual(writes, []);
  assert.equal(store.reads.scopeTasks, 1, 'the project is read once, not once per task');
  assert.deepEqual(store.tasks.map((task) => [task.state, task.seen_at]), [['open', '2026-12-08 10:02:00'], ['open', '2026-12-08 10:02:00'], ['open', '2026-12-08 10:02:00']]);

  // One title changed and one issue closed: the first is written, the second is retired, the third is left alone.
  issues[0].title = 'One, renamed';
  issues.splice(1, 1);
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:04:00Z') });
  assert.deepEqual(writes, ['One, renamed']);
  assert.deepEqual(store.tasks.map((task) => [task.title, task.state]), [['One, renamed', 'open'], ['Two', 'done'], ['Three', 'open']]);
  assert.equal(store.tasks[1].vanished, true);

  // A task that comes back is written again, as it was marked gone.
  issues.push({ number: 2, title: 'Two', state: 'open' });
  writes.length = 0;
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:06:00Z') });
  assert.deepEqual(writes, ['Two']);
  assert.deepEqual(store.tasks.map((task) => [task.title, task.state, Boolean(task.vanished)]), [['One, renamed', 'open', false], ['Two', 'open', false], ['Three', 'open', false]]);
});

test('a sync asked for during another is shared only when that one reads everything asked for', async () => {
  const store = new MemoryStore();
  const options = { settings: {}, fetch: async () => { throw new Error('nothing to read'); } };
  const linear = runSync(store, { ...options, sources: ['linear'] });
  const github = runSync(store, { ...options, sources: ['github'] });
  assert.notEqual(github, linear);
  assert.equal(runSync(store, { ...options, sources: ['github'] }), github);
  await Promise.all([linear, github]);
});

test('a done project or client is not read but keeps its tasks', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: false });
  await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', clickup_targets: [{ kind: 'list', id: '55' }], assigned_only: false });
  let reads = 0;
  const fetch = async (url) => {
    reads += 1;
    if (url.endsWith('/list/55')) return { ok: true, json: async () => ({ id: '55', name: 'Website' }) };
    if (url.includes('clickup')) return { ok: true, json: async () => ({ last_page: true, tasks: [{ id: 'cu1', name: 'Copy', status: { status: 'to do', type: 'open' } }] }) };
    return { ok: true, json: async () => [{ number: 1, title: 'app issue', state: 'open' }] };
  };
  const run = () => runSync(store, { sources: ['github', 'clickup'], settings: { githubToken: 'gh', clickupToken: 'pk' }, fetch });
  await run();
  const ids = store.tasks.map((task) => task.id);
  for (const finish of [() => store.updateProject(1, { status: 'done' }), () => store.updateClient(client.id, { status: 'done' })]) {
    await finish();
    reads = 0;
    await run();
    assert.deepEqual(store.tasks.map((task) => task.id), ids);
  }
  assert.equal(reads, 0);
  // Taking the repository off a done project still removes its tasks.
  await store.updateProject(1, { github_repos: [] });
  await run();
  assert.deepEqual(store.tasks.map((task) => task.source), ['clickup']);
});
