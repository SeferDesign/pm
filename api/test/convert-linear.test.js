import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { externalKey } from '../src/db/store.js';
import { clearDestinationCache } from '../src/create.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

/** A project that follows Linear team ENG with three of its issues held, a pull request that closes one, and Linear's own numbers. */
async function setup({ highest = 57, linearDown = false } = {}) {
  clearDestinationCache();
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', linear_targets: [{ kind: 'team', id: 'ENG', name: 'Eng' }] });
  const linear = (number, state, extra = {}) => store.upsertTask({ source: 'linear', scope: 'linear:project:1', external_id: `ENG-${number}`, title: `Issue ${number}`, status: state === 'done' ? 'Done' : 'Todo', state, kind: 'task', url: `https://linear.app/acme/issue/ENG-${number}`, client_id: client.id, project_id: 1, ...extra });
  await linear(3, 'open', { body: 'See ![](https://uploads.linear.app/x/y.png)', last_comment_at: '2026-12-01T00:00:00Z' });
  await linear(9, 'done');
  await linear(12, 'open', { parent_external_id: 'ENG-3' });
  await store.upsertTask({ source: 'github', scope: 'github:acme/site', external_id: 'acme/site#7', title: 'Fix', status: 'open', state: 'open', kind: 'pr', url: 'https://github.com/acme/site/pull/7', client_id: client.id, project_id: 1, closes_key: externalKey('linear', 'ENG-3') });
  const calls = [];
  const app = createApp({ store, apiAccessToken: 't', settings: { linearToken: 'lin_api_1' }, sync: async () => ({}), fetch: async (url, options = {}) => {
    calls.push(JSON.parse(options.body ?? '{}'));
    if (linearDown) throw new Error('offline');
    return ok({ data: { teams: { nodes: [{ key: 'ENG', issues: { nodes: [{ number: highest }] } }] } } });
  } });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, ...(payload && { payload }) });
  return { store, call, calls };
}

test('the dry run says what would move and the number to carry on from, and changes nothing', async () => {
  const { store, call } = await setup();
  const plan = (await call('GET', '/projects/1/convert-linear')).json();
  assert.deepEqual(plan.tasks, { total: 3, open: 2, done: 1, with_comments: 1, with_pictures: 1 });
  assert.deepEqual(plan.teams, [{ key: 'ENG', highest: 57, linear: 57, held: 12 }]);
  assert.deepEqual([plan.task_key, plan.relinked, plan.ready, plan.problems], [{ current: null, next: 'ENG' }, { subtasks: 1, pull_requests: 1 }, true, []]);
  assert.ok(store.tasks.every((task) => task.source !== 'pm'));
  assert.equal((await call('GET', '/projects/1')).json().linear_targets.length, 1);
});

test('converting needs the go-ahead, then keeps each task, its id and its links, and the project stops following Linear', async () => {
  const { store, call } = await setup();
  assert.equal((await call('POST', '/projects/1/convert-linear', {})).statusCode, 400);
  const done = await call('POST', '/projects/1/convert-linear', { confirm: true });
  assert.equal(done.statusCode, 201, done.body);
  assert.deepEqual([done.json().status, done.json().tasks, done.json().relinked], ['converted', 3, 1]);

  const moved = store.tasks.filter((task) => task.source === 'pm');
  assert.deepEqual(moved.map((task) => [task.id, task.external_id, task.scope, task.url, task.legacy_url]).sort(),
    [[1, 'ENG-3', 'pm:project:1', null, 'https://linear.app/acme/issue/ENG-3'], [2, 'ENG-9', 'pm:project:1', null, 'https://linear.app/acme/issue/ENG-9'], [3, 'ENG-12', 'pm:project:1', null, 'https://linear.app/acme/issue/ENG-12']].sort());
  // The pull request now closes the same task under its new key.
  assert.equal(store.tasks.find((task) => task.kind === 'pr').closes_key, externalKey('pm', 'ENG-3'));
  const project = store.projects[0];
  assert.deepEqual([project.linear_targets, project.task_key], [[], 'ENG']);

  // The next task made in pm carries on above Linear's highest number, not pm's.
  const next = await call('POST', '/tasks', { project: 1, title: 'New', destination: { source: 'pm', kind: 'project', id: '1' } });
  assert.equal(next.json().external_id, 'ENG-58');
  // An old link to the Linear issue finds the task.
  const { taskForLink } = await import('../src/task-links.js');
  assert.equal((await taskForLink(store, 'https://linear.app/acme/issue/ENG-9/some-title')).id, 2);
});

test('a project that no longer follows Linear has nothing to convert, so a second try is refused', async () => {
  const { call } = await setup();
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  assert.equal((await call('GET', '/projects/1/convert-linear')).statusCode, 409);
  assert.equal((await call('POST', '/projects/1/convert-linear', { confirm: true })).statusCode, 409);
});

test('undo puts the tasks, the links and the project back, and only the newest conversion can be undone once', async () => {
  const { store, call } = await setup();
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  const undone = await call('POST', '/projects/1/convert-linear/undo');
  assert.equal(undone.statusCode, 200, undone.body);
  assert.equal(undone.json().status, 'undone');
  assert.ok(store.tasks.every((task) => task.source !== 'pm'));
  assert.deepEqual(store.tasks.filter((task) => task.source === 'linear').map((task) => [task.scope, task.url, task.legacy_url]).sort(),
    [['linear:project:1', 'https://linear.app/acme/issue/ENG-12', null], ['linear:project:1', 'https://linear.app/acme/issue/ENG-3', null], ['linear:project:1', 'https://linear.app/acme/issue/ENG-9', null]]);
  assert.equal(store.tasks.find((task) => task.kind === 'pr').closes_key, externalKey('linear', 'ENG-3'));
  assert.deepEqual([store.projects[0].linear_targets, store.projects[0].task_key], [[{ kind: 'team', id: 'ENG', name: 'Eng' }], null]);
  assert.equal((await call('POST', '/projects/1/convert-linear/undo')).statusCode, 409);
  assert.equal((await call('GET', '/projects/1/conversion')).json().status, 'undone');
});

test('nothing moves while Linear cannot say which numbers it has used, nor when pm already has one of the identifiers', async () => {
  const down = await setup({ linearDown: true });
  const plan = (await down.call('GET', '/projects/1/convert-linear')).json();
  assert.equal(plan.ready, false);
  assert.match(plan.problems[0], /Numbers could repeat/);
  assert.equal((await down.call('POST', '/projects/1/convert-linear', { confirm: true })).statusCode, 409);
  assert.ok(down.store.tasks.every((task) => task.source !== 'pm'));

  const clash = await setup();
  await clash.store.upsertTask({ source: 'pm', scope: 'pm:project:9', external_id: 'ENG-9', title: 'Taken', status: 'Open', state: 'open', kind: 'task' });
  const blocked = (await clash.call('GET', '/projects/1/convert-linear')).json();
  assert.equal(blocked.ready, false);
  assert.match(blocked.problems[0], /ENG-9/);
});
