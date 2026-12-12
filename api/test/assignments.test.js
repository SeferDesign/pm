import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findAssigner, rememberClickupAssignment } from '../src/assignments.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const reply = (data) => ({ ok: true, status: 200, headers: new Map(), json: async () => data });
const project = { id: 1, assigned_only: true };

test('GitHub names who assigned you: the last `assigned` event for you, and not one for someone else', async () => {
  const credentials = { github: [{ token: 'gh', label: 'me', user: { id: '1', login: 'Octo' } }] };
  const events = [
    { event: 'assigned', assignee: { login: 'octo' }, actor: { login: 'old-boss' }, created_at: '2026-12-01T00:00:00Z' },
    { event: 'unassigned', assignee: { login: 'octo' }, actor: { login: 'old-boss' }, created_at: '2026-12-02T00:00:00Z' },
    { event: 'assigned', assignee: { login: 'someone' }, actor: { login: 'x' }, created_at: '2026-12-03T00:00:00Z' },
    { event: 'assigned', assignee: { login: 'octo' }, actor: { login: 'alice' }, created_at: '2026-12-04T00:00:00Z' }
  ];
  const urls = [];
  const fetch = async (url) => { urls.push(String(url)); return reply(events); };
  const found = await findAssigner({ source: 'github', external_id: 'acme/app#7' }, project, credentials, { fetch });
  assert.deepEqual(found, { by: 'alice', at: '2026-12-04T00:00:00Z', self: false });
  assert.match(urls[0], /repos\/acme\/app\/issues\/7\/events/);
  const mine = await findAssigner({ source: 'github', external_id: 'acme/app#7' }, project, credentials, { fetch: async () => reply([{ event: 'assigned', assignee: { login: 'octo' }, actor: { login: 'OCTO' }, created_at: 'x' }]) });
  assert.equal(mine.self, true);
});

test('Linear names who changed the assignee to you, else who made the issue', async () => {
  const credentials = { linear: [{ token: 'lin_api_1', label: 'me', user: { id: 'me', login: 'Rob' } }] };
  const history = (nodes, creator = { id: 'boss', displayName: 'Boss' }) => async () => reply({ data: { issue: { creator, createdAt: '2026-12-01T00:00:00Z', history: { nodes } } } });
  const task = { source: 'linear', external_id: 'ENG-4' };
  assert.deepEqual(await findAssigner(task, project, credentials, { fetch: history([
    { createdAt: '2026-12-02T00:00:00Z', actor: { id: 'a', displayName: 'Ann' }, toAssignee: { id: 'me' } },
    { createdAt: '2026-12-03T00:00:00Z', actor: { id: 'b', displayName: 'Bo' }, toAssignee: { id: 'other' } }
  ]) }), { by: 'Ann', at: '2026-12-02T00:00:00Z', self: false });
  assert.equal((await findAssigner(task, project, credentials, { fetch: history([]) })).by, 'Boss');
  assert.equal((await findAssigner(task, project, credentials, { fetch: history([], { id: 'me', displayName: 'Rob' }) })).self, true);
});

test('Jira names who changed the assignee to you, else the reporter', async () => {
  const token = JSON.stringify({ site: 'acme.atlassian.net', email: 'rob@example.com', token: 'x' });
  const credentials = { jira: [{ token, label: 'me', user: { id: 'acc-1', login: 'rob@example.com' } }] };
  const issue = (histories) => async () => reply({ fields: { reporter: { accountId: 'acc-9', displayName: 'Reporter' }, created: '2026-12-01T00:00:00.000+0000' }, changelog: { histories } });
  const task = { source: 'jira', external_id: 'WEB-3' };
  const found = await findAssigner(task, project, credentials, { fetch: issue([
    { created: '2026-12-02T00:00:00.000+0000', author: { accountId: 'acc-2', displayName: 'Dana' }, items: [{ field: 'assignee', to: 'acc-1' }] },
    { created: '2026-12-03T00:00:00.000+0000', author: { accountId: 'acc-3', displayName: 'Eli' }, items: [{ field: 'status', to: '3' }] }
  ]) });
  assert.deepEqual([found.by, found.self], ['Dana', false]);
  assert.equal((await findAssigner(task, project, credentials, { fetch: issue([]) })).by, 'Reporter');
});

test('ClickUp only says who in a webhook, which a later sync can use', async () => {
  const credentials = { clickup: [{ token: 'pk_1', label: 'me', user: { id: '42', login: 'rob' } }] };
  const task = { source: 'clickup', external_id: 'abc123' };
  assert.equal(await findAssigner(task, project, credentials, { fetch: async () => { throw new Error('no network'); } }), null);
  assert.equal(rememberClickupAssignment({ event: 'taskAssigneeUpdated', task_id: 'abc123', history_items: [{ field: 'assignee_add', user: { id: 7, username: 'Dana' }, after: { id: 42, username: 'rob' } }] }), 1);
  const found = await findAssigner(task, project, credentials, { fetch: async () => { throw new Error('no network'); } });
  assert.deepEqual([found.by, found.self], ['Dana', false]);
});

async function githubSetup(events) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const created = await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: true });
  let issues = [{ number: 1, title: 'First', state: 'open', html_url: 'https://github.com/acme/app/issues/1' }];
  const fetch = async (url) => {
    if (String(url).includes('/user')) return reply({ login: 'octo', id: 1 });
    if (String(url).includes('/events')) return reply(events);
    return reply(issues);
  };
  const settings = { githubToken: 'gh' };
  const sync = () => runSync(store, { sources: ['github'], settings, fetch, projectIds: [created.id] });
  await sync();
  issues = [...issues, { number: 2, title: 'Second', state: 'open', html_url: 'https://github.com/acme/app/issues/2' }];
  await sync();
  return { store };
}

test('a task someone else assigned to you is flagged with who, until you say you have seen it', async () => {
  const { store } = await githubSetup([{ event: 'assigned', assignee: { login: 'octo' }, actor: { login: 'alice' }, created_at: '2026-12-04T00:00:00Z' }]);
  const [task] = await store.listTasks({ assigned: true });
  assert.deepEqual([task.title, task.assigned_by], ['Second', 'alice']);
  assert.deepEqual((await store.listNotifications()).map((item) => item.title), ['Assigned to you by alice: Second']);
  await store.acknowledgeAssignment(task.id);
  assert.deepEqual(await store.listTasks({ assigned: true }), []);
});

test('what you assigned to yourself is not flagged, and a source that cannot say still flags it, without a name', async () => {
  const mine = await githubSetup([{ event: 'assigned', assignee: { login: 'octo' }, actor: { login: 'octo' }, created_at: '2026-12-04T00:00:00Z' }]);
  assert.deepEqual(await mine.store.listTasks({ assigned: true }), []);
  assert.deepEqual(await mine.store.listNotifications(), []);
  const unknown = await githubSetup([]);
  const [task] = await unknown.store.listTasks({ assigned: true });
  assert.deepEqual([task.title, task.assigned_by ?? null], ['Second', null]);
  assert.deepEqual((await unknown.store.listNotifications()).map((item) => item.title), ['Assigned to you: Second']);
});
