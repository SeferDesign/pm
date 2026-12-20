import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { jiraCredential } from '../src/sources/jira.js';
import { clickupStatusFor, jiraPriorityFor, linearStateFor, priorityInput } from '../src/writes.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup(source, task, settings) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source, scope: `${source}:project:1`, state: 'open', seen_at: 'z', ...task });
  const calls = [];
  const app = (fetch) => createApp({ store, apiAccessToken: 't', settings, sync: async () => ({}), fetch: async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? (options.body.startsWith('{') ? JSON.parse(options.body) : options.body) : null });
    return fetch(url, options);
  } });
  return { store, calls, app };
}
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const patch = (app, status) => inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { status } });

test('the right status is picked from a ClickUp list or a Linear team', () => {
  const statuses = [
    { status: 'complete', type: 'closed', orderindex: 4 }, { status: 'to do', type: 'open', orderindex: 0 },
    { status: 'review', type: 'custom', orderindex: 2 }, { status: 'in progress', type: 'custom', orderindex: 1 }, { status: 'shipped', type: 'done', orderindex: 3 }
  ];
  assert.deepEqual(['open', 'in_progress', 'done', 'dropped'].map((status) => clickupStatusFor(statuses, status)), ['to do', 'in progress', 'complete', 'complete']);
  // With no closed status, done falls back to the done-type one.
  assert.equal(clickupStatusFor(statuses.filter((item) => item.type !== 'closed'), 'done'), 'shipped');
  assert.equal(clickupStatusFor([{ status: 'open', type: 'open' }], 'in_progress'), null);
  const states = [{ id: 'b', type: 'started', position: 2 }, { id: 'a', type: 'started', position: 1 }, { id: 'c', type: 'completed', position: 3 }];
  assert.equal(linearStateFor(states, 'in_progress').id, 'a');
  assert.equal(linearStateFor(states, 'dropped'), null);
});

test('GitHub: starting assigns the issue to you, done closes it, and pull requests are left alone', async () => {
  const { store, calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = app(async (url) => ok(url.endsWith('/user') ? { id: 1, login: 'rob' } : {}));
  const started = await patch(server, 'in_progress');
  assert.equal(started.statusCode, 200);
  assert.deepEqual([started.json().state, started.json().message], ['active', 'Assigned acme/app#7 to rob']);
  assert.deepEqual(calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/7/assignees', method: 'POST', body: { assignees: ['rob'] } });
  await patch(server, 'done');
  assert.deepEqual(calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/7', method: 'PATCH', body: { state: 'closed', state_reason: 'completed' } });
  assert.equal(store.tasks[0].state, 'done');
  store.tasks[0].kind = 'pr';
  const pull = await patch(server, 'done');
  assert.deepEqual([pull.statusCode, pull.json().error], [409, 'Merge or close pull requests on GitHub']);
});

test('ClickUp: starting moves the task to the list\'s first working status and assigns it to you', async () => {
  const { calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy' }, { clickupToken: 'pk_1' });
  const server = app(async (url, options = {}) => {
    if (url.endsWith('/user')) return ok({ user: { id: 77, username: 'rob' } });
    if (url.endsWith('/task/abc') && (options.method || 'GET') === 'GET') return ok({ id: 'abc', name: 'Copy', list: { id: '55' } });
    if (url.endsWith('/list/55')) return ok({ name: 'Website', statuses: [{ status: 'to do', type: 'open', orderindex: 0 }, { status: 'doing', type: 'custom', orderindex: 1 }, { status: 'complete', type: 'closed', orderindex: 2 }] });
    return ok({});
  });
  const started = await patch(server, 'in_progress');
  assert.equal(started.json().message, 'Moved Copy to "doing" and assigned it to you');
  assert.deepEqual(calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { status: 'doing', assignees: { add: [77] } } });
  assert.equal(started.json().status, 'doing');
  await patch(server, 'done');
  assert.deepEqual(calls.at(-1).body, { status: 'complete' });
});

test('Linear: done moves the issue to the team\'s completed state; a read-only account is told to reconnect', async () => {
  const { calls, app } = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  let allowWrites = true;
  const server = app(async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.startsWith('mutation')) {
      return allowWrites ? ok({ data: { issueUpdate: { success: true } } }) : ok({ errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }] });
    }
    return ok({ data: { viewer: { id: 'me' }, issue: { id: 'uuid-5', team: { name: 'Engineering', states: { nodes: [
      { id: 'u1', name: 'Todo', type: 'unstarted', position: 0 }, { id: 's1', name: 'In Progress', type: 'started', position: 1 },
      { id: 'c1', name: 'Done', type: 'completed', position: 2 }
    ] } } } } });
  });
  const started = await patch(server, 'in_progress');
  assert.equal(started.json().message, 'Moved ENG-5 to In Progress and assigned it to you');
  assert.deepEqual(calls.at(-1).body.variables, { id: 'uuid-5', input: { stateId: 's1', assigneeId: 'me' } });
  const done = await patch(server, 'done');
  assert.deepEqual([done.json().status, done.json().state], ['Done', 'done']);
  allowWrites = false;
  const refused = await patch(server, 'open');
  assert.equal(refused.statusCode, 502);
  assert.match(refused.json().error, /only allows reading\. Connect it again under Accounts/);
});

const patchDue = (app, due_date) => inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { due_date } });

test('due date: ClickUp is set to noon of the day, and cleared with null', async () => {
  const { store, calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy', due_date: '2026-12-01' }, { clickupToken: 'pk_1' });
  const server = app(async () => ok({}));
  const set = await patchDue(server, '2026-12-24');
  assert.equal(set.statusCode, 200);
  assert.deepEqual([set.json().due_date, set.json().message], ['2026-12-24', 'Due abc on 2026-12-24']);
  assert.deepEqual(calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { due_date: new Date('2026-12-24T12:00:00').getTime(), due_date_time: false } });
  const cleared = await patchDue(server, null);
  assert.deepEqual(calls.at(-1).body, { due_date: null });
  assert.equal(cleared.json().due_date, null);
  assert.equal(store.tasks[0].due_date, null);
});

test('due date: Linear updates the issue\'s dueDate; Jira updates duedate', async () => {
  const linear = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  const lserver = linear.app(async (url, options) => ok({ data: JSON.parse(options.body).query.startsWith('mutation') ? { issueUpdate: { success: true } } : { issue: { id: 'uuid-5' } } }));
  const set = await patchDue(lserver, '2026-12-24');
  assert.equal(set.json().due_date, '2026-12-24');
  assert.deepEqual(linear.calls.at(-1).body.variables, { id: 'uuid-5', input: { dueDate: '2026-12-24' } });
  await patchDue(lserver, null);
  assert.deepEqual(linear.calls.at(-1).body.variables.input, { dueDate: null });

  const jira = await setup('jira', { external_id: 'APP-9', title: 'Ship' }, { tokenKey: 'test-key' });
  await jira.store.saveAccount({ provider: 'jira', external_id: 'abc', login: 'a@example.com', token_encrypted: encryptToken(jiraCredential({ site: 'acme.atlassian.net', email: 'a@example.com', token: 't' }), 'test-key') });
  const jserver = jira.app(async () => ok({}));
  const done = await patchDue(jserver, '2026-12-24');
  assert.equal(done.statusCode, 200);
  assert.deepEqual(jira.calls.at(-1), { url: 'https://acme.atlassian.net/rest/api/3/issue/APP-9', method: 'PUT', body: { fields: { duedate: '2026-12-24' } } });
});

test('due date: a bad day is refused, and GitHub issues and pull requests have none to change', async () => {
  const { calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = app(async () => ok({}));
  const bad = await patchDue(server, 'tomorrow');
  assert.deepEqual([bad.statusCode, bad.json().error], [400, 'The due date must be a day like 2026-12-31']);
  const github = await patchDue(server, '2026-12-24');
  assert.equal(github.statusCode, 409);
  assert.match(github.json().error, /GitHub issues have no due date/);
  assert.equal(calls.length, 0);
});

const patchPriority = (app, priority) => inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { priority } });

test('priority: words are read as pm\'s levels, and a Jira site\'s own names are matched', () => {
  assert.deepEqual(['Urgent', ' high ', 'normal', 'LOW', 'none', null, 'soon'].map(priorityInput), ['urgent', 'high', 'medium', 'low', 'none', 'none', null]);
  const allowed = [{ id: '1', name: 'Highest' }, { id: '2', name: 'High' }, { id: '3', name: 'Medium' }, { id: '4', name: 'Low' }, { id: '5', name: 'Lowest' }];
  assert.deepEqual(['urgent', 'high', 'medium', 'low'].map((level) => jiraPriorityFor(allowed, level).id), ['1', '2', '3', '4']);
  assert.equal(jiraPriorityFor([{ id: '9', name: 'Blocker' }, { id: '8', name: 'Minor' }], 'urgent').id, '9');
  assert.equal(jiraPriorityFor([{ id: '9', name: 'Blocker' }], 'medium'), null);
});

test('priority: ClickUp takes its number (1 urgent to 4 low) and null for none', async () => {
  const { store, calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy', priority: 'low' }, { clickupToken: 'pk_1' });
  const server = app(async () => ok({}));
  const set = await patchPriority(server, 'urgent');
  assert.equal(set.statusCode, 200);
  assert.deepEqual([set.json().priority, set.json().message], ['Urgent', 'Set the priority of abc to Urgent']);
  assert.deepEqual(calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { priority: 1 } });
  await patchPriority(server, 'medium');
  assert.equal(calls.at(-1).body.priority, 3);
  const cleared = await patchPriority(server, 'none');
  assert.deepEqual(calls.at(-1).body, { priority: null });
  assert.deepEqual([cleared.json().priority, cleared.json().message], [null, 'Cleared the priority of abc']);
  assert.equal(store.tasks[0].priority, null);
});

test('priority: Linear takes its number (1 urgent to 4 low, 0 none)', async () => {
  const { calls, app } = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  const server = app(async (url, options) => ok({ data: JSON.parse(options.body).query.startsWith('mutation') ? { issueUpdate: { success: true } } : { issue: { id: 'uuid-5' } } }));
  const set = await patchPriority(server, 'High');
  assert.equal(set.json().priority, 'High');
  assert.deepEqual(calls.at(-1).body.variables, { id: 'uuid-5', input: { priority: 2 } });
  await patchPriority(server, 'low');
  assert.equal(calls.at(-1).body.variables.input.priority, 4);
  await patchPriority(server, null);
  assert.equal(calls.at(-1).body.variables.input.priority, 0);
});

test('priority: Jira is set to the site\'s own priority, and cannot be cleared', async () => {
  const { calls, app, store } = await setup('jira', { external_id: 'APP-9', title: 'Ship' }, { tokenKey: 'test-key' });
  await store.saveAccount({ provider: 'jira', external_id: 'abc', login: 'a@example.com', token_encrypted: encryptToken(jiraCredential({ site: 'acme.atlassian.net', email: 'a@example.com', token: 't' }), 'test-key') });
  const server = app(async (url) => ok(url.endsWith('/editmeta') ? { fields: { priority: { allowedValues: [{ id: '1', name: 'Highest' }, { id: '2', name: 'High' }, { id: '3', name: 'Medium' }, { id: '4', name: 'Low' }] } } } : {}));
  const set = await patchPriority(server, 'urgent');
  assert.equal(set.statusCode, 200);
  assert.deepEqual(calls.at(-1), { url: 'https://acme.atlassian.net/rest/api/3/issue/APP-9', method: 'PUT', body: { fields: { priority: { id: '1' } } } });
  const calling = calls.length;
  const none = await patchPriority(server, 'none');
  assert.deepEqual([none.statusCode, calls.length], [409, calling]);
  assert.match(none.json().error, /always have a priority/);
});

test('priority: an unknown level is refused, and GitHub issues have none to change', async () => {
  const { calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = app(async () => ok({}));
  const bad = await patchPriority(server, 'soon');
  assert.deepEqual([bad.statusCode, bad.json().error], [400, 'priority must be one of urgent, high, medium, low, none']);
  const github = await patchPriority(server, 'high');
  assert.equal(github.statusCode, 409);
  assert.match(github.json().error, /GitHub issues have no priority/);
  assert.equal(calls.length, 0);
});

const patchWith = (app, payload) => inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload });

test('description: written to the source as Markdown (GitHub, ClickUp, Linear), cleared with null, and left alone for Jira', async () => {
  const github = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug', body: 'old' }, { githubToken: 'gh' });
  const gserver = github.app(async () => ok({}));
  const written = await patchWith(gserver, { body: '## Steps\n\n- one\r\n- two' });
  assert.equal(written.statusCode, 200);
  assert.deepEqual(github.calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/7', method: 'PATCH', body: { body: '## Steps\n\n- one\n- two' } });
  assert.deepEqual([written.json().body, written.json().message], ['## Steps\n\n- one\n- two', 'Changed the description of acme/app#7']);
  const cleared = await patchWith(gserver, { body: null });
  assert.deepEqual([github.calls.at(-1).body, cleared.json().body], [{ body: '' }, null]);

  const clickup = await setup('clickup', { external_id: 'abc', title: 'Copy' }, { clickupToken: 'pk_1' });
  await patchWith(clickup.app(async () => ok({})), { body: 'New **copy**' });
  assert.deepEqual(clickup.calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { markdown_description: 'New **copy**' } });

  const linear = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  await patchWith(linear.app(async (url, options) => ok({ data: JSON.parse(options.body).query.startsWith('mutation') ? { issueUpdate: { success: true } } : { issue: { id: 'uuid-5' } } })), { body: 'Do it' });
  assert.deepEqual(linear.calls.at(-1).body.variables, { id: 'uuid-5', input: { description: 'Do it' } });

  const jira = await setup('jira', { external_id: 'APP-9', title: 'Ship' }, { tokenKey: 'test-key' });
  const refused = await patchWith(jira.app(async () => ok({})), { body: 'text' });
  assert.deepEqual([refused.statusCode, jira.calls.length], [409, 0]);
  assert.match(refused.json().error, /can't change the description of Jira/);
  const bad = await patchWith(gserver, { body: 5 });
  assert.equal(bad.statusCode, 400);
});

test('title: written to the source (GitHub, ClickUp, Linear, Jira), refused when empty, and not written when unchanged', async () => {
  const github = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const gserver = github.app(async () => ok({}));
  const renamed = await patchWith(gserver, { title: '  Fix the\n  bug  ' });
  assert.equal(renamed.statusCode, 200);
  assert.deepEqual(github.calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/7', method: 'PATCH', body: { title: 'Fix the bug' } });
  assert.deepEqual([renamed.json().title, renamed.json().message], ['Fix the bug', 'Renamed acme/app#7']);
  const before = github.calls.length;
  await patchWith(gserver, { title: 'Fix the bug' });
  assert.equal(github.calls.length, before);
  for (const title of ['   ', '', 5, null]) assert.equal((await patchWith(gserver, { title })).statusCode, 400);
  assert.equal((await patchWith(gserver, { title: 'x'.repeat(1025) })).statusCode, 400);

  const clickup = await setup('clickup', { external_id: 'abc', title: 'Copy' }, { clickupToken: 'pk_1' });
  await patchWith(clickup.app(async () => ok({})), { title: 'New copy' });
  assert.deepEqual(clickup.calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { name: 'New copy' } });

  const linear = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  await patchWith(linear.app(async (url, options) => ok({ data: JSON.parse(options.body).query.startsWith('mutation') ? { issueUpdate: { success: true } } : { issue: { id: 'uuid-5' } } })), { title: 'Fix it' });
  assert.deepEqual(linear.calls.at(-1).body.variables, { id: 'uuid-5', input: { title: 'Fix it' } });

  const jira = await setup('jira', { external_id: 'APP-9', title: 'Ship' }, { tokenKey: 'test-key' });
  await jira.store.saveAccount({ provider: 'jira', external_id: 'abc', login: 'a@example.com', token_encrypted: encryptToken(jiraCredential({ site: 'acme.atlassian.net', email: 'a@example.com', token: 't' }), 'test-key') });
  await patchWith(jira.app(async () => ok({})), { title: 'Ship it' });
  assert.deepEqual(jira.calls.at(-1), { url: 'https://acme.atlassian.net/rest/api/3/issue/APP-9', method: 'PUT', body: { fields: { summary: 'Ship it' } } });
});

/** A second project that follows a Linear project, to move the task into. */
async function withTarget(task, targets) {
  const setupResult = await setup('linear', { external_id: 'ENG-5', title: 'Fix', ...task }, { linearToken: 'lin_api_1' });
  await setupResult.store.createProject({ client_id: 1, slug: 'site', name: 'Site', linear_targets: targets });
  return setupResult;
}

test('moving a task: a Linear issue goes into the other project\'s Linear project, and pm files it there', async () => {
  const { store, calls, app } = await withTarget({}, [{ kind: 'project', id: 'abc123', name: 'Site' }]);
  const server = app(async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.startsWith('mutation')) return ok({ data: { issueUpdate: { success: true, issue: { identifier: 'WEB-12', url: 'https://linear.app/x/issue/WEB-12' } } } });
    return ok({ data: { issue: { id: 'uuid-5', team: { id: 'team-eng' } }, projects: { nodes: [{ id: 'proj-1', teams: { nodes: [{ id: 'team-web' }] } }] } } });
  });
  const moved = await patchWith(server, { project: 2 });
  assert.equal(moved.statusCode, 200);
  // The project's team is not the issue's team, so the issue changes team too (and so its identifier).
  assert.deepEqual(calls.at(-1).body.variables, { id: 'uuid-5', input: { projectId: 'proj-1', teamId: 'team-web' } });
  assert.deepEqual([moved.json().project_name, moved.json().external_id, moved.json().message], ['Site', 'WEB-12', 'Moved WEB-12 to Site']);
  assert.deepEqual([store.tasks[0].project_id, store.tasks[0].scope, store.tasks[0].url], [2, 'linear:project:2', 'https://linear.app/x/issue/WEB-12']);
});

test('moving a task: a followed team takes the issue out of its project; same project, other sources and unfollowed projects are refused', async () => {
  const team = await withTarget({}, [{ kind: 'team', id: 'WEB' }]);
  const server = team.app(async (url, options) => ok({ data: JSON.parse(options.body).query.startsWith('mutation')
    ? { issueUpdate: { success: true, issue: { identifier: 'ENG-5' } } }
    : { issue: { id: 'uuid-5', team: { id: 'team-eng' } }, teams: { nodes: [{ id: 'team-web' }] } } }));
  assert.equal((await patchWith(server, { project: 'site' })).statusCode, 200);
  assert.deepEqual(team.calls.at(-1).body.variables.input, { teamId: 'team-web', projectId: null });

  assert.equal((await patchWith(server, { project: 2 })).statusCode, 409);
  const nowhere = await withTarget({}, []);
  const unfollowed = await patchWith(nowhere.app(async () => ok({})), { project: 2 });
  assert.deepEqual([unfollowed.statusCode, nowhere.calls.length], [409, 0]);
  assert.match(unfollowed.json().error, /does not follow a Linear project or team/);

  const github = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  await github.store.createProject({ client_id: 1, slug: 'site', name: 'Site', linear_targets: [{ kind: 'team', id: 'WEB' }] });
  const other = await patchWith(github.app(async () => ok({})), { project: 2 });
  assert.deepEqual([other.statusCode, github.calls.length], [409, 0]);
  assert.match(other.json().error, /only move Linear tasks/);
});

const remove = (app) => inject(app, { method: 'DELETE', url: '/v1/tasks/1', headers: auth });

test('deleting: Linear deletes the issue and pm forgets it; a read-only account is told to reconnect and keeps it', async () => {
  const { store, calls, app } = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  let allowWrites = false;
  const server = app(async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.startsWith('mutation')) return allowWrites ? ok({ data: { issueDelete: { success: true } } }) : ok({ errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }] });
    return ok({ data: { issue: { id: 'uuid-5' } } });
  });
  const refused = await remove(server);
  assert.equal(refused.statusCode, 502);
  assert.match(refused.json().error, /only allows reading/);
  assert.equal(store.tasks.length, 1);
  allowWrites = true;
  const deleted = await remove(server);
  assert.deepEqual([deleted.statusCode, deleted.json().deleted, deleted.json().message], [200, true, 'Deleted ENG-5 in Linear']);
  assert.deepEqual(calls.at(-1).body.variables, { id: 'uuid-5' });
  assert.match(calls.at(-1).body.query, /issueDelete/);
  assert.equal(store.tasks.length, 0);
  assert.equal((await remove(server)).statusCode, 404);
});

test('deleting: ClickUp and Jira delete at the source, and an issue already gone there is still removed from pm', async () => {
  const clickup = await setup('clickup', { external_id: 'abc', title: 'Copy' }, { clickupToken: 'pk_1' });
  const cserver = clickup.app(async () => ({ ok: false, status: 404, json: async () => ({ err: 'Task not found' }) }));
  const gone = await remove(cserver);
  assert.deepEqual([gone.statusCode, gone.json().deleted, gone.json().message], [200, true, 'Deleted abc in ClickUp']);
  assert.deepEqual(clickup.calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'DELETE', body: null });
  assert.equal(clickup.store.tasks.length, 0);

  const jira = await setup('jira', { external_id: 'APP-9', title: 'Ship' }, { tokenKey: 'test-key' });
  await jira.store.saveAccount({ provider: 'jira', external_id: 'abc', login: 'a@example.com', token_encrypted: encryptToken(jiraCredential({ site: 'acme.atlassian.net', email: 'a@example.com', token: 't' }), 'test-key') });
  const jserver = jira.app(async () => ({ ok: true, status: 204, json: async () => { throw new Error('no body'); } }));
  assert.equal((await remove(jserver)).json().message, 'Deleted APP-9 in Jira');
  assert.deepEqual(jira.calls.at(-1), { url: 'https://acme.atlassian.net/rest/api/3/issue/APP-9?deleteSubtasks=true', method: 'DELETE', body: null });
  assert.equal(jira.store.tasks.length, 0);
});

test('deleting: GitHub cannot delete issues, so it closes them as not planned; pull requests and other sources are refused', async () => {
  const { store, calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = app(async () => ok({}));
  const closed = await remove(server);
  assert.deepEqual([closed.statusCode, closed.json().deleted, closed.json().dropped], [200, false, true]);
  assert.match(closed.json().message, /GitHub cannot delete issues, so acme\/app#7 was closed as not planned/);
  assert.deepEqual(calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/7', method: 'PATCH', body: { state: 'closed', state_reason: 'not_planned' } });
  assert.deepEqual([store.tasks.length, store.tasks[0].state], [1, 'done']);
  store.tasks[0].kind = 'pr';
  const pull = await remove(server);
  assert.deepEqual([pull.statusCode, pull.json().error], [409, 'Pull requests are closed or merged on GitHub, not deleted']);
  store.tasks[0].kind = 'issue';
  store.tasks[0].source = 'manual';
  assert.equal((await remove(server)).statusCode, 409);
  assert.equal(store.tasks.length, 1);
});

test('in review and waiting go to the source\'s own status where there is one', () => {
  const statuses = [
    { status: 'to do', type: 'open', orderindex: 0 }, { status: 'in progress', type: 'custom', orderindex: 1 }, { status: 'client review', type: 'custom', orderindex: 2 },
    { status: 'waiting on client', type: 'custom', orderindex: 3 }, { status: 'complete', type: 'closed', orderindex: 4 }
  ];
  // "Client review" reads as review (it is not waiting on the client, it is the client's review of it: matched as waiting first)
  assert.deepEqual(['waiting', 'in_review'].map((status) => clickupStatusFor(statuses, status)), ['client review', null]);
  assert.equal(clickupStatusFor([...statuses.slice(0, 2), { status: 'qa', type: 'custom' }], 'in_review'), 'qa');
  assert.equal(clickupStatusFor(statuses.slice(0, 2), 'waiting'), null);
  const states = [{ id: 'u', name: 'Todo', type: 'unstarted', position: 0 }, { id: 'r', name: 'In Review', type: 'started', position: 2 }, { id: 'b', name: 'Blocked', type: 'started', position: 3 }, { id: 'c', name: 'Done', type: 'completed', position: 4 }];
  assert.deepEqual(['in_review', 'waiting'].map((status) => linearStateFor(states, status).id), ['r', 'b']);
  assert.equal(linearStateFor(states.slice(0, 1), 'in_review'), null);
});

test('a bad waiting day is refused before anything is written at the source', async () => {
  const { calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = app(async () => ok({}));
  const refused = await inject(server, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { status: 'waiting', follow_up_on: 'next week' } });
  assert.equal(refused.statusCode, 400);
  const batch = await inject(server, { method: 'POST', url: '/v1/tasks/batch', headers: auth, payload: { ids: [1], action: 'waiting', follow_up_on: 'next week' } });
  assert.equal(batch.statusCode, 400);
  assert.deepEqual(calls, []);
});

test('GitHub has no statuses, so waiting is pm\'s mark only, with who and the follow-up day; starting the task clears it', async () => {
  const { store, calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug', status: 'open' }, { githubToken: 'gh' });
  const server = app(async (url) => ok(url.endsWith('/user') ? { id: 1, login: 'rob' } : {}));
  const waiting = await inject(server, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { status: 'waiting', waiting_on: ' Dana at Acme ', follow_up_on: '2026-12-18' } });
  assert.equal(waiting.statusCode, 200, waiting.body);
  assert.equal(waiting.json().message, 'Marked acme/app#7 waiting in pm only (GitHub issues have no statuses)');
  assert.deepEqual([waiting.json().hold, waiting.json().hold_note, waiting.json().follow_up_on, waiting.json().state], ['waiting', 'Dana at Acme', '2026-12-18', 'open']);
  assert.ok(waiting.json().hold_since);
  assert.equal(calls.length, 0);
  // The follow-up day and who can be changed on their own; only for a waiting task.
  const later = await inject(server, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { follow_up_on: '2026-12-21', waiting_on: null } });
  assert.deepEqual([later.json().follow_up_on, later.json().hold_note, later.json().hold], ['2026-12-21', null, 'waiting']);
  assert.equal((await inject(server, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { follow_up_on: 'next week' } })).statusCode, 400);
  assert.equal((await inject(server, { method: 'GET', url: '/v1/tasks?hold=waiting', headers: auth })).json().length, 1);
  assert.equal((await inject(server, { method: 'GET', url: '/v1/tasks?hold=in_review', headers: auth })).json().length, 0);
  const started = await patch(server, 'in_progress');
  assert.deepEqual([started.json().hold, started.json().follow_up_on, started.json().hold_note, started.json().state], [null, null, null, 'active']);
  assert.equal(store.tasks[0].hold, null);
  const stranger = await inject(server, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { follow_up_on: '2026-12-21' } });
  assert.equal(stranger.statusCode, 409);
});

test('ClickUp: waiting moves the task to the list\'s waiting status, and marks it in pm only when the list has none', async () => {
  const { calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy', status: 'doing', state: 'active' }, { clickupToken: 'pk_1' });
  let statuses = [{ status: 'to do', type: 'open', orderindex: 0 }, { status: 'doing', type: 'custom', orderindex: 1 }, { status: 'with client', type: 'custom', orderindex: 2 }, { status: 'complete', type: 'closed', orderindex: 3 }];
  const server = app(async (url, options = {}) => {
    if (url.endsWith('/task/abc') && (options.method || 'GET') === 'GET') return ok({ id: 'abc', name: 'Copy', status: { status: 'doing' }, list: { id: '55' } });
    if (url.endsWith('/list/55')) return ok({ name: 'Website', statuses });
    return ok({});
  });
  const waiting = await patch(server, 'waiting');
  assert.equal(waiting.json().message, 'Moved Copy to "with client"');
  assert.deepEqual(calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { status: 'with client' } });
  assert.deepEqual([waiting.json().hold, waiting.json().status], ['waiting', 'with client']);
  statuses = statuses.filter((item) => item.status !== 'with client');
  const review = await patch(server, 'in_review');
  assert.equal(review.json().message, 'Marked abc in review in pm only (Website has no in review status)');
  assert.deepEqual([review.json().hold, review.json().status, calls.at(-1).method], ['in_review', 'with client', 'GET']);
});

test('a merged pull request moves a merge-when-done task to In Review, only when the project asks and the source has such a status', async () => {
  const { store, calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy', status: 'doing', state: 'active', kind: 'task' }, { clickupToken: 'pk_1' });
  let statuses = [{ status: 'to do', type: 'open', orderindex: 0 }, { status: 'doing', type: 'custom', orderindex: 1 }, { status: 'in review', type: 'custom', orderindex: 2 }, { status: 'complete', type: 'closed', orderindex: 3 }];
  const server = app(async (url, options = {}) => {
    if (url.endsWith('/task/abc') && (options.method || 'GET') === 'GET') return ok({ id: 'abc', name: 'Copy', status: { status: 'doing' }, list: { id: '55' } });
    if (url.endsWith('/list/55')) return ok({ name: 'Website', statuses });
    return ok({});
  });
  const report = (pr_state) => inject(server, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'th-1', link: 't3://thread/th-1', status: 'settled', pr_url: 'https://github.com/acme/app/pull/3', pr_state }] } });
  const puts = () => calls.filter((call) => call.method === 'PUT');
  const reset = () => Object.assign(store.tasks[0], { status: 'doing', state: 'active', hold: null, hold_status: null });
  // Off by default, even when the pull request is merged and the task merges when done.
  await store.updateProject(1, { auto_merge: true });
  await report('open');
  await report('merged');
  assert.equal(puts().length, 0);
  // On, but the task does not merge when done.
  reset();
  store.threads.length = 0;
  await store.updateProject(1, { auto_merge: false, review_on_merge: true });
  await report('open');
  await report('merged');
  assert.equal(puts().length, 0);
  // On, and merging when done: the first report of a merge moves it; later reports leave it alone.
  reset();
  store.threads.length = 0;
  await store.updateProject(1, { auto_merge: true });
  await report('open');
  assert.equal(puts().length, 0);
  await report('merged');
  assert.deepEqual(puts().at(-1), { url: 'https://api.clickup.com/api/v2/task/abc', method: 'PUT', body: { status: 'in review' } });
  assert.deepEqual([store.tasks[0].hold, store.tasks[0].status, store.tasks[0].state], ['in_review', 'in review', 'active']);
  await report('merged');
  assert.equal(puts().length, 1);
  // A list with no review status: nothing changes, and no mark is made in pm.
  reset();
  store.threads.length = 0;
  statuses = statuses.filter((item) => item.status !== 'in review');
  await report('merged');
  assert.equal(puts().length, 1);
  assert.deepEqual([store.tasks[0].hold ?? null, store.tasks[0].status], [null, 'doing']);
  // A task already finished is left alone.
  statuses = [...statuses, { status: 'in review', type: 'custom', orderindex: 2 }];
  Object.assign(store.tasks[0], { state: 'done', status: 'complete' });
  store.threads.length = 0;
  await report('merged');
  assert.equal(puts().length, 1);
});

test('a batch changes each task as a PATCH would, answers for each, and carries on past one the source refuses', async () => {
  const { store, calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const other = await store.upsertTask({ client_id: 1, project_id: 1, source: 'github', scope: 'github:project:1', state: 'open', seen_at: 'z', external_id: 'acme/app#8', kind: 'issue', title: 'Chore' });
  const pull = await store.upsertTask({ client_id: 1, project_id: 1, source: 'github', scope: 'github:project:1', state: 'open', seen_at: 'z', external_id: 'acme/app#9', kind: 'pr', title: 'Fix' });
  const server = app(async (url) => ok(url.endsWith('/user') ? { id: 1, login: 'rob' } : {}));
  const batch = (payload) => inject(server, { method: 'POST', url: '/v1/tasks/batch', headers: auth, payload });

  // pm's own changes touch nothing at the source.
  const before = calls.length;
  const planned = (await batch({ ids: [1, other.id, 1], action: 'plan', planned_for: '2026-12-21' })).json();
  assert.deepEqual([planned.total, planned.succeeded, planned.failed], [2, 2, 0]);
  assert.deepEqual(planned.results.map((result) => [result.id, result.ok, result.task.planned_for]), [[1, true, '2026-12-21'], [other.id, true, '2026-12-21']]);
  assert.equal(calls.length, before);
  assert.deepEqual((await batch({ ids: [1], action: 'plan', planned_for: null })).json().results[0].task.planned_for, null);
  const snoozed = (await batch({ ids: [other.id], action: 'snooze', snooze: '2026-12-24' })).json();
  assert.deepEqual([snoozed.results[0].task.snoozed, snoozed.results[0].task.follow_up_on], [true, '2026-12-24']);
  assert.equal((await batch({ ids: [other.id], action: 'snooze', snooze: null })).json().results[0].task.snoozed, false);
  assert.equal((await batch({ ids: [1], action: 'focus' })).json().results[0].task.focus, true);
  assert.equal((await batch({ ids: [1], action: 'focus', focus: false })).json().results[0].task.focus, false);
  const waiting = (await batch({ ids: [1], action: 'waiting', waiting_on: 'Dana' })).json().results[0].task;
  assert.deepEqual([waiting.hold, waiting.hold_note], ['waiting', 'Dana']);

  // Done goes to the source for each; a pull request, a task that is not there and a refusal are shown, and the rest go through.
  const done = (await batch({ ids: [1, pull.id, 404, other.id], action: 'done' })).json();
  assert.deepEqual([done.total, done.succeeded, done.failed], [4, 2, 2]);
  assert.deepEqual(done.results.map((result) => [result.id, result.ok, result.status || 200]), [[1, true, 200], [pull.id, false, 409], [404, false, 404], [other.id, true, 200]]);
  assert.equal(done.results[1].error, 'Merge or close pull requests on GitHub');
  assert.deepEqual([store.tasks[0].state, store.tasks[1].state, store.tasks[2].state], ['done', 'done', 'open']);
  assert.equal((await batch({ ids: [1], action: 'status', status: 'open' })).json().results[0].task.state, 'open');
});

test('a batch sets a priority where the source has one and shows the tasks that cannot take one', async () => {
  const { store, calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy', priority: 'low' }, { clickupToken: 'pk_1' });
  const gh = await store.upsertTask({ client_id: 1, project_id: 1, source: 'github', scope: 'github:project:1', state: 'open', seen_at: 'z', external_id: 'acme/app#8', kind: 'issue', title: 'Chore' });
  const server = app(async () => ok({}));
  const batch = (payload) => inject(server, { method: 'POST', url: '/v1/tasks/batch', headers: auth, payload });
  const answer = (await batch({ ids: [1, gh.id], action: 'priority', priority: 'urgent' })).json();
  assert.deepEqual([answer.succeeded, answer.failed], [1, 1]);
  assert.deepEqual([answer.results[0].task.priority, answer.results[1].status], ['Urgent', 409]);
  assert.deepEqual(calls.at(-1).body, { priority: 1 });
  assert.equal((await batch({ ids: [1], action: 'priority', priority: 'none' })).json().results[0].task.priority, null);
  assert.equal((await batch({ ids: [1], action: 'priority', priority: 'soon' })).json().results[0].status, 400);
});

test('a batch is refused up front when it is not sound', async () => {
  const { app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, {});
  const server = app(async () => { throw new Error('reached the source'); });
  const batch = (payload) => inject(server, { method: 'POST', url: '/v1/tasks/batch', headers: auth, payload });
  const refused = async (payload) => (await batch(payload)).statusCode;
  assert.equal(await refused({ action: 'plan', planned_for: null }), 400);
  assert.equal(await refused({ ids: [], action: 'focus' }), 400);
  assert.equal(await refused({ ids: ['1'], action: 'focus' }), 400);
  assert.equal(await refused({ ids: Array.from({ length: 201 }, (_, index) => index + 1), action: 'focus' }), 400);
  assert.equal(await refused({ ids: [1], action: 'delete' }), 400);
  assert.equal(await refused({ ids: [1], action: 'plan' }), 400);
  assert.equal(await refused({ ids: [1], action: 'plan', planned_for: 'tomorrow' }), 400);
  assert.equal(await refused({ ids: [1], action: 'snooze' }), 400);
  assert.equal(await refused({ ids: [1], action: 'move' }), 400);
  assert.equal(await refused({ ids: [1], action: 'priority' }), 400);
  assert.equal(await refused({ ids: [1], action: 'status', status: 'finished' }), 400);
  // Without a source account the write fails for that task only; the request itself was fine.
  const noAccount = await batch({ ids: [1], action: 'done' });
  assert.equal(noAccount.statusCode, 200);
  assert.deepEqual([noAccount.json().failed, noAccount.json().results[0].ok], [1, false]);
});
