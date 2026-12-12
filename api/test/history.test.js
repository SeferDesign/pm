import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

function linearIssues(issues) {
  return async (url, options) => {
    const { query } = JSON.parse(options.body);
    const ok = (data) => ({ ok: true, json: async () => ({ data }) });
    if (query.includes('viewer {')) return ok({ viewer: { id: 'me' }, teams: { nodes: [{ key: 'ENG', name: 'Engineering' }] }, projects: { nodes: [] } });
    return ok({ issues: { nodes: issues, pageInfo: { hasNextPage: false } } });
  };
}
const issue = (identifier, name, type = 'unstarted') => ({ id: identifier, identifier, title: identifier, state: { name, type } });

test('a project\'s first read is quiet; later changes at the source are noted; what leaves the list is kept as done', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', linear_targets: [{ kind: 'team', id: 'ENG' }], assigned_only: false });
  const settings = { linearToken: 'lin_api_1' };
  const read = async (issues, minute) => runSync(store, { sources: ['linear'], settings, fetch: linearIssues(issues), now: new Date(`2026-12-09T10:0${minute}:00Z`) });

  await read([issue('ENG-1', 'Todo'), issue('ENG-2', 'Todo')], 0);
  assert.equal(store.events.length, 0);

  await read([issue('ENG-1', 'In Progress', 'started'), issue('ENG-2', 'Todo'), issue('ENG-3', 'Todo')], 1);
  assert.deepEqual(store.events.map((event) => [event.title, event.kind]), [['ENG-1', 'started'], ['ENG-3', 'new']]);

  await read([issue('ENG-1', 'In Progress', 'started'), issue('ENG-3', 'Todo')], 2);
  const cleared = store.tasks.find((task) => task.external_id === 'ENG-2');
  assert.deepEqual([cleared.state, cleared.vanished, Boolean(cleared.completed_at)], ['done', true, true]);
  assert.equal(store.events.at(-1).kind, 'cleared');

  // It comes back if it is assigned to you again.
  await read([issue('ENG-1', 'In Progress', 'started'), issue('ENG-2', 'Todo'), issue('ENG-3', 'Todo')], 3);
  assert.deepEqual([cleared.state, cleared.vanished, cleared.completed_at], ['open', false, null]);
  assert.equal(store.events.at(-1).kind, 'reopened');
});

test('finished tasks can be listed by when they finished', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, project_id: null, source: 'github', scope: 'github:acme/app', seen_at: 'a' };
  await store.upsertTask({ ...base, external_id: 'acme/app#1', title: 'Mine', state: 'open', status: 'open' }, { quiet: true });
  await store.upsertTask({ ...base, external_id: 'acme/app#1', title: 'Mine', state: 'done', status: 'done' });
  assert.deepEqual(store.events.map((event) => event.kind), ['finished']);
  assert.ok(store.tasks[0].completed_at);
  const old = await store.listTasks({ state: 'done', finishedSince: '2999-01-01T00:00:00Z' });
  const recent = await store.listTasks({ state: 'done', finishedSince: '2000-01-01T00:00:00Z' });
  assert.deepEqual([old.length, recent.length], [0, 1]);
});

test('planning a task is pm\'s own, survives syncs, and the changes feed counts what is new since you looked', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', linear_targets: [{ kind: 'team', id: 'ENG' }], assigned_only: false });
  const settings = { linearToken: 'lin_api_1' };
  const app = createApp({ store, apiAccessToken: 't', settings, sync: (options) => runSync(store, { settings, fetch: linearIssues([issue('ENG-1', 'Todo'), issue('ENG-2', 'Todo')]), ...options }) });
  await runSync(store, { sources: ['linear'], settings, fetch: linearIssues([issue('ENG-1', 'Todo')]) });
  const planned = await inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { planned_for: '2026-12-12' } });
  assert.equal(planned.json().planned_for, '2026-12-12');
  assert.equal((await inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { planned_for: 'tomorrow' } })).statusCode, 400);
  await runSync(store, { sources: ['linear'], settings, fetch: linearIssues([issue('ENG-1', 'Todo'), issue('ENG-2', 'Todo')]) });
  assert.equal(store.tasks[0].planned_for, '2026-12-12');

  const scheduled = (await inject(app, { url: '/v1/tasks?scheduled=true', headers: auth })).json();
  assert.deepEqual(scheduled.map((task) => task.external_id), ['ENG-1']);

  const changes = (await inject(app, { url: '/v1/changes', headers: auth })).json();
  assert.deepEqual([changes.unseen, changes.events.map((event) => event.title)], [1, ['ENG-2']]);
  await inject(app, { method: 'POST', url: '/v1/changes/seen', headers: auth });
  assert.equal((await inject(app, { url: '/v1/changes', headers: auth })).json().unseen, 0);
});

test('a client\'s week reads as an update: what finished, what is under way, what is coming up', async () => {
  const { clientSummary } = await import('../src/summary.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const now = new Date('2026-12-09T12:00:00Z');
  store.clock = () => '2026-12-08T10:00:00Z';
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'x' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Shipped it', project_id: 1, state: 'done' });
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Shipped it', project_id: 1, state: 'open' });
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Shipped it', project_id: 1, state: 'done' });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Reassigned', project_id: 1, state: 'open' });
  await store.retireStaleTasks('s', 'zz');
  store.tasks.find((task) => task.external_id === 'A-1').vanished = false;
  store.tasks.find((task) => task.external_id === 'A-1').state = 'done';
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Working on it', project_id: null, state: 'active', seen_at: 'zzz' });
  await store.upsertTask({ ...base, external_id: 'A-4', title: 'Later', project_id: 1, state: 'open', due_date: '2026-12-12', seen_at: 'zzz' });
  await store.upsertTask({ ...base, external_id: 'A-5', title: 'Far off', project_id: 1, state: 'open', due_date: '2027-02-01', seen_at: 'zzz' });
  const summary = await clientSummary(store, client, { now });
  assert.deepEqual(summary.finished.map((task) => task.title), ['Shipped it']);
  assert.equal(summary.markdown, [
    '# Acme Co: Dec 2 to Dec 9', '', '## Done', '', '- Shipped it (Site)', '', '## In progress', '', '- Working on it', '',
    '## Coming up', '', '- Later (Site) (due Dec 12)', ''
  ].join('\n'));
});

test('pull requests can be listed on their own', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, project_id: null, source: 'github', scope: 'github:acme/app', seen_at: 'a', state: 'open', status: 'open' };
  await store.upsertTask({ ...base, external_id: 'acme/app#1', title: 'An issue', kind: 'issue', external_key: 'issue-1' }, { quiet: true });
  await store.upsertTask({ ...base, external_id: 'acme/app#2', title: 'Fixes it', kind: 'pr' }, { quiet: true });
  await store.upsertTask({ ...base, external_id: 'acme/app#3', title: 'Stands alone', kind: 'pr' }, { quiet: true });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const titles = async (query) => (await inject(app, { url: `/v1/tasks${query}`, headers: auth })).json().map((task) => task.title).sort();
  assert.deepEqual(await titles('?kind=pr'), ['Fixes it', 'Stands alone']);
  assert.deepEqual(await titles('?kind=issue'), ['An issue']);
  assert.equal((await titles('?kind=nonsense')).length, 3);
});

test('the weekly review gathers every client: done, slipped, in progress and coming up', async () => {
  const { weeklyReview } = await import('../src/review.js');
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const zed = await store.createClient({ slug: 'zed', name: 'Zed' });
  await store.createProject({ client_id: acme.id, slug: 'site', name: 'Site' });
  store.clock = () => '2026-12-08T10:00:00Z';
  const base = { source: 'linear', scope: 's', seen_at: 'zzz', status: 'x', project_id: null };
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Shipped it', state: 'open', seen_at: 'a' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Shipped it', state: 'done', seen_at: 'a' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-2', title: 'Late one', state: 'open', due_date: '2026-12-10' });
  await store.upsertTask({ ...base, client_id: zed.id, external_id: 'Z-1', title: 'Working', state: 'active' });
  await store.upsertTask({ ...base, client_id: zed.id, external_id: 'Z-2', title: 'Next week', state: 'open', due_date: '2026-12-14' });
  await store.upsertTask({ ...base, client_id: zed.id, external_id: 'Z-3', title: 'Far off', state: 'open', due_date: '2027-03-01' });
  const review = await weeklyReview(store, { today: '2026-12-12' });
  assert.deepEqual(review.totals, { finished: 1, slipped: 1, active: 1, upcoming: 1 });
  assert.deepEqual(review.clients.map((client) => client.name), ['Acme Co', 'Zed']);
  assert.deepEqual(review.clients[0].slipped.map((task) => task.title), ['Late one']);
  assert.equal(review.markdown, [
    '# Weekly review: Dec 5 to Dec 12', '', '1 done, 1 slipped, 1 in progress, 1 coming up by Dec 19.', '',
    '## Acme Co', '', '### Done', '', '- Shipped it', '', '### Slipped', '', '- Late one (due Dec 10)', '',
    '## Zed', '', '### In progress', '', '- Working', '', '### Coming up', '', '- Next week (due Dec 14)', ''
  ].join('\n'));
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const answer = (await inject(app, { url: '/v1/review?days=7&today=2026-12-12', headers: auth })).json();
  assert.deepEqual(answer.totals, review.totals);
});
