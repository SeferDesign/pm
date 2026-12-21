import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { runSync } from '../src/sync.js';
import { createNativeTask, deriveTaskKey, normalizeTaskKey, numberOfIdentifier } from '../src/native.js';
import { outcomeOf } from '../src/outcome.js';
import { clearDestinationCache } from '../src/create.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup(projects = [{ slug: 'site', name: 'Site Rebuild' }]) {
  clearDestinationCache();
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  for (const project of projects) await store.createProject({ client_id: client.id, ...project });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, fetch: async () => { throw new Error('a task in pm must not call out'); } });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, ...(payload && { payload }) });
  return { store, app, call };
}

test('task keys: typed ones are tidied, and a project without one gets a key from its name', () => {
  assert.equal(normalizeTaskKey(' sdc '), 'SDC');
  assert.equal(normalizeTaskKey('1ab'), null);
  assert.equal(normalizeTaskKey('a'), null);
  assert.equal(normalizeTaskKey('toolongkey123'), null);
  assert.equal(deriveTaskKey('Site Rebuild'), 'SR');
  assert.equal(deriveTaskKey('Acme'), 'ACM');
  assert.equal(deriveTaskKey('42 Things'), 'T4T');
  assert.match(deriveTaskKey('???'), /^[A-Z][A-Z0-9]+$/);
  assert.equal(numberOfIdentifier('SDC', 'sdc-12'), 12);
  assert.equal(numberOfIdentifier('SDC', 'WEB-12'), null);
});

test('a task made in pm gets the next identifier of its project key, is saved in its own scope and is nothing a sync touches', async () => {
  const { store, call } = await setup([{ slug: 'site', name: 'Site Rebuild', task_key: 'SITE' }, { slug: 'blog', name: 'Blog', task_key: 'SITE' }]);
  const first = await call('POST', '/tasks', { project: 'site', title: ' Fix the nav. ', body: 'Details', destination: { source: 'pm', kind: 'project', id: '1' }, due_date: '2026-12-31', priority: 'high', estimate_minutes: 60 });
  assert.equal(first.statusCode, 201, first.body);
  const made = first.json();
  assert.deepEqual([made.source, made.external_id, made.scope, made.title, made.status, made.state, made.kind], ['pm', 'SITE-1', 'pm:project:1', 'Fix the nav', 'Open', 'open', 'task']);
  assert.deepEqual([made.due_date, made.priority, made.estimate_minutes, made.body], ['2026-12-31', 'High', 60, 'Details']);
  // Another project with the same key carries on the count.
  const second = await call('POST', '/tasks', { project: 'blog', title: 'Second', destination: { source: 'pm', kind: 'project', id: '2' } });
  assert.equal(second.json().external_id, 'SITE-2');
  // A number that is taken (a conversion put it there) is skipped, not overwritten.
  await store.raiseTaskCounter('SITE', 40);
  assert.equal((await call('POST', '/tasks', { project: 'site', title: 'Third', destination: { source: 'pm', kind: 'project', id: '1' } })).json().external_id, 'SITE-41');
  // A full sync reads nothing for them and retires nothing.
  const results = await runSync(store, { settings: {}, fetch: async () => { throw new Error('offline'); } });
  assert.deepEqual(Object.values(results).map((result) => result.ok), [true, true, true, true, true]);
  assert.equal(store.tasks.filter((task) => task.source === 'pm' && task.state !== 'done').length, 3);
  assert.deepEqual(await runSync(store, { sources: ['pm'] }), {});
});

test('a project with no key is given one from its name, and with no other destination pm is the one', async () => {
  const { store, call } = await setup();
  const listed = await call('GET', '/projects/1/destinations');
  assert.deepEqual(listed.json().destinations.map((item) => [item.source, item.label]), [['pm', 'pm · Site Rebuild']]);
  const made = await call('POST', '/tasks', { project: 1, title: 'First' });
  assert.equal(made.json().external_id, 'SR-1');
  assert.equal(store.projects[0].task_key, 'SR');
  assert.equal(made.json().message, 'Created SR-1 in Site Rebuild');
});

test('a task in pm starts, finishes, is dropped and reopened with no source behind it, and holds are pm marks', async () => {
  const { store, call } = await setup();
  const task = (await call('POST', '/tasks', { project: 1, title: 'Work' })).json();
  const patch = (payload) => call('PATCH', `/tasks/${task.id}`, payload);
  const started = (await patch({ status: 'in_progress' })).json();
  assert.deepEqual([started.status, started.state], ['In progress', 'active']);
  const review = (await patch({ status: 'in_review' })).json();
  assert.deepEqual([review.hold, review.state], ['in_review', 'active']);
  const waiting = (await patch({ status: 'waiting', waiting_on: 'the client', follow_up_on: '2027-01-05' })).json();
  assert.deepEqual([waiting.hold, waiting.hold_note, waiting.follow_up_on], ['waiting', 'the client', '2027-01-05']);
  const done = (await patch({ status: 'done' })).json();
  assert.deepEqual([done.status, done.state, done.hold], ['Done', 'done', null]);
  const reopened = (await patch({ status: 'open' })).json();
  assert.deepEqual([reopened.status, reopened.state], ['Open', 'open']);
  const dropped = (await patch({ status: 'dropped' })).json();
  assert.deepEqual([dropped.status, dropped.state], ['Not planned', 'done']);
  assert.equal(outcomeOf(dropped.state, dropped.status), 'not_planned');
  assert.equal(store.tasks[0].source_updated_at !== undefined, true);
});

test('a task in pm changes its title, description, due date and priority, is moved and deleted in pm alone', async () => {
  const { call } = await setup([{ slug: 'site', name: 'Site' }, { slug: 'blog', name: 'Blog' }]);
  const task = (await call('POST', '/tasks', { project: 'site', title: 'Work' })).json();
  const patch = async (payload) => { const reply = await call('PATCH', `/tasks/${task.id}`, payload); assert.equal(reply.statusCode, 200, reply.body); return reply.json(); };
  assert.equal((await patch({ title: 'Better title' })).title, 'Better title');
  assert.equal((await patch({ body: '## Notes\n\nSome' })).body, '## Notes\n\nSome');
  assert.equal((await patch({ due_date: '2027-02-01' })).due_date, '2027-02-01');
  assert.equal((await patch({ due_date: null })).due_date, null);
  assert.equal((await patch({ priority: 'urgent' })).priority, 'Urgent');
  assert.equal((await patch({ priority: 'none' })).priority, null);
  const moved = await patch({ project: 'blog' });
  assert.deepEqual([moved.project_id, moved.scope, moved.external_id], [2, 'pm:project:2', task.external_id]);
  const gone = await call('DELETE', `/tasks/${task.id}`);
  assert.equal(gone.statusCode, 200);
  assert.deepEqual([gone.json().deleted, gone.json().message], [true, `Deleted ${task.external_id}`]);
  assert.equal((await call('GET', `/tasks/${task.id}`)).statusCode, 404);
});

test('a subtask of a task in pm is made in the same project and joins its parent', async () => {
  const { call } = await setup();
  const parent = (await call('POST', '/tasks', { project: 1, title: 'Parent' })).json();
  const child = await call('POST', '/tasks', { parent_id: parent.id, title: 'Child' });
  assert.equal(child.statusCode, 201, child.body);
  assert.deepEqual([child.json().source, child.json().parent_external_id, child.json().project_id], ['pm', parent.external_id, 1]);
  const loose = (await call('POST', '/tasks', { project: 1, title: 'Loose' })).json();
  const joined = await call('PATCH', `/tasks/${loose.id}`, { parent_id: parent.id });
  assert.equal(joined.json().parent_id, parent.id);
  assert.equal((await call('GET', `/tasks/${parent.id}`)).json().subtask_count, 2);
  assert.equal((await call('GET', '/tasks?source=pm')).json().length, 3);
});

test('the author and the first assignee of a task made in pm is whoever made it', async () => {
  const { store } = await setup();
  const project = await store.getProject(1);
  const made = await createNativeTask(store, project, { title: 'Mine', assignToMe: true }, { actor: 'Dana Lee' });
  assert.deepEqual([made.author, made.assignees], ['Dana Lee', ['Dana Lee']]);
  const loose = await createNativeTask(store, project, { title: 'Not mine', assignToMe: false }, { actor: 'Dana Lee' });
  assert.deepEqual(loose.assignees, []);
});
