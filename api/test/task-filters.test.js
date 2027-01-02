// SDC-229: the Tasks page filters by due day, priority, assignee and unplanned, sorts, and keeps filters as saved views per person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { endOfWeek, priorityLevelOf, priorityRank } from '../src/task-filters.js';
import { MemoryStore } from '../test-support/memory-store.js';

async function setup() {
  const store = new MemoryStore();
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: 1, slug: 'site', name: 'Site' });
  const make = (n, extra) => store.upsertTask({ client_id: 1, project_id: project.id, source: 'linear', scope: 'linear:acme', external_id: `ACME-${n}`, title: `Task ${n}`, state: 'open', status: 'open', kind: 'task', seen_at: 'a', ...extra });
  // 2026-12-17 is a Thursday: its week ends on Sunday the 20th.
  await make(1, { title: 'Zebra', due_date: '2026-12-10', priority: 'High', assignees: ['Dana'], source_updated_at: '2026-12-01T00:00:00Z' });
  await make(2, { title: 'Apple', due_date: '2026-12-17', priority: 'Urgent', assignees: ['Dana', 'Sam'], planned_for: '2026-12-17', source_updated_at: '2026-12-05T00:00:00Z' });
  await make(3, { title: 'Mango', due_date: '2026-12-19', priority: 'normal', assignees: [], source_updated_at: '2026-12-03T00:00:00Z' });
  await make(4, { title: 'Berry', due_date: '2026-12-28', priority: 'Low', assignees: ['Sam'], source_updated_at: '2026-12-04T00:00:00Z' });
  await make(5, { title: 'Cherry', due_date: null, priority: null, assignees: ['Dana'], source_updated_at: '2026-12-02T00:00:00Z' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), oauth: { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: 'k', appUrl: 'https://pm.localhost' } });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  return { one: as('user-key-1'), two: as('user-key-2') };
}

const titles = async (call, query) => (await call('GET', `/tasks?${query}&today=2026-12-17`)).json().map((task) => task.title);

test('priorities read the same whichever source says them', () => {
  assert.deepEqual(['Urgent', 'high', 'normal', 'Medium', 'low', null, 'Someday'].map(priorityLevelOf), ['urgent', 'high', 'medium', 'medium', 'low', 'none', 'none']);
  assert.deepEqual(['urgent', 'high', 'medium', 'low', null].map(priorityRank), [0, 1, 2, 3, 4]);
});

test('a week ends on Sunday', () => {
  assert.equal(endOfWeek('2026-12-17'), '2026-12-20');
  assert.equal(endOfWeek('2026-12-20'), '2026-12-20');
  assert.equal(endOfWeek('2026-12-21'), '2026-12-27');
});

test('tasks filter by when they are due', async () => {
  const { one } = await setup();
  assert.deepEqual(await titles(one, 'due=overdue'), ['Zebra']);
  assert.deepEqual(await titles(one, 'due=today'), ['Apple']);
  assert.deepEqual((await titles(one, 'due=week')).sort(), ['Apple', 'Mango']);
  assert.deepEqual(await titles(one, 'due=none'), ['Cherry']);
  assert.equal((await one('GET', '/tasks?due=someday')).statusCode, 400);
});

test('tasks filter by priority, assignee and whether a day is planned', async () => {
  const { one } = await setup();
  assert.deepEqual(await titles(one, 'priority=urgent'), ['Apple']);
  assert.deepEqual(await titles(one, 'priority=medium'), ['Mango']);
  assert.deepEqual(await titles(one, 'priority=none'), ['Cherry']);
  assert.equal((await one('GET', '/tasks?priority=top')).statusCode, 400);
  assert.deepEqual((await titles(one, 'assignee=Dana')).sort(), ['Apple', 'Cherry', 'Zebra']);
  assert.deepEqual(await titles(one, 'assignee=none'), ['Mango']);
  assert.deepEqual((await titles(one, 'unplanned=true')).sort(), ['Berry', 'Cherry', 'Mango', 'Zebra']);
  // Together they narrow each other.
  assert.deepEqual(await titles(one, 'assignee=Dana&unplanned=true&due=overdue'), ['Zebra']);
});

test('tasks can be put in order by due date, last update, priority or title', async () => {
  const { one } = await setup();
  assert.deepEqual(await titles(one, 'sort=due'), ['Zebra', 'Apple', 'Mango', 'Berry', 'Cherry']);
  assert.deepEqual(await titles(one, 'sort=updated'), ['Apple', 'Berry', 'Mango', 'Cherry', 'Zebra']);
  assert.deepEqual(await titles(one, 'sort=priority'), ['Apple', 'Zebra', 'Mango', 'Berry', 'Cherry']);
  assert.deepEqual(await titles(one, 'sort=title'), ['Apple', 'Berry', 'Cherry', 'Mango', 'Zebra']);
  assert.equal((await one('GET', '/tasks?sort=random')).statusCode, 400);
});

test('the assignee filter offers who has open tasks, the busiest first', async () => {
  const { one } = await setup();
  assert.deepEqual((await one('GET', '/tasks/assignees')).json(), [{ name: 'Dana', count: 3 }, { name: 'Sam', count: 2 }]);
});

test('each person keeps their own saved views, checked and with ids', async () => {
  const { one, two } = await setup();
  assert.deepEqual((await one('GET', '/preferences')).json().saved_views, []);
  const saved = (await one('PATCH', '/preferences', { saved_views: [{ name: ' Overdue   for Dana ', filters: { due: 'overdue', assignee: 'Dana', sort: 'priority', bogus: 'x', client: '' } }] })).json().saved_views;
  assert.equal(saved.length, 1);
  assert.match(saved[0].id, /^[a-z0-9-]{1,40}$/i);
  assert.deepEqual([saved[0].name, saved[0].filters], ['Overdue for Dana', { due: 'overdue', assignee: 'Dana', sort: 'priority' }]);
  // The list is sent whole: an id is kept, and another preference is not lost.
  await one('PATCH', '/preferences', { terminal_app: 'ghostty' });
  const again = (await one('PATCH', '/preferences', { saved_views: [{ id: saved[0].id, name: 'Renamed', filters: saved[0].filters }, { name: 'Focus', filters: { focus: 'true' } }] })).json();
  assert.deepEqual([again.saved_views.map((view) => view.name), again.saved_views[0].id, again.terminal_app], [['Renamed', 'Focus'], saved[0].id, 'ghostty']);
  assert.deepEqual((await two('GET', '/preferences')).json().saved_views, []);
  assert.deepEqual((await one('PATCH', '/preferences', { saved_views: [] })).json().saved_views, []);
});

test('a saved view needs a name, known filters and a name of its own', async () => {
  const { one } = await setup();
  const bad = async (saved_views) => (await one('PATCH', '/preferences', { saved_views })).statusCode;
  assert.equal(await bad('all'), 400);
  assert.equal(await bad([{ name: '', filters: { focus: 'true' } }]), 400);
  assert.equal(await bad([{ name: 'x'.repeat(61), filters: { focus: 'true' } }]), 400);
  assert.equal(await bad([{ name: 'A', filters: 'nope' }]), 400);
  assert.equal(await bad([{ name: 'A', filters: { due: 'someday' } }]), 400);
  assert.equal(await bad([{ name: 'A', filters: { sort: 'random' } }]), 400);
  assert.equal(await bad([{ name: 'A', filters: {} }, { name: 'a', filters: {} }]), 400);
});

test('saved views say how many tasks they list, and which to hide when empty', async () => {
  const { one, two } = await setup();
  const views = (await one('PATCH', '/preferences', { saved_views: [
    { name: 'Overdue', filters: { due: 'overdue' } },
    { name: 'Urgent overdue', filters: { due: 'overdue', priority: 'urgent' }, hide_when_empty: true },
    { name: 'Waiting', filters: { state: 'waiting' }, hide_when_empty: false },
    { name: 'Gone', filters: { client: 'nobody' }, hide_when_empty: true }
  ] })).json().saved_views;
  assert.deepEqual(views.map((view) => view.hide_when_empty), [undefined, true, undefined, true]);
  const counted = (await one('GET', '/tasks/views?today=2026-12-17')).json();
  assert.deepEqual(counted.map((view) => view.count), [1, 0, 0, null]);
  assert.deepEqual((await two('GET', '/tasks/views')).json(), []);
  assert.equal((await one('PATCH', '/preferences', { saved_views: [{ name: 'A', filters: {}, hide_when_empty: 'yes' }] })).statusCode, 400);
});
