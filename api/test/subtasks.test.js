import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { addParents } from '../src/sources/github.js';
import { fetchTargetTasks } from '../src/sources/clickup.js';
import { mapIssue } from '../src/sources/linear.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('ClickUp: subtasks name their parent, and parents pm did not read are looked up for their title', async () => {
  const fetch = async (url) => {
    const ok = (body) => ({ ok: true, json: async () => body });
    if (url.endsWith('/list/5')) return ok({ id: '5', name: 'Build' });
    if (url.endsWith('/task/elsewhere')) return ok({ id: 'elsewhere', name: 'Big epic' });
    return ok({ last_page: true, tasks: [
      { id: 'p', name: 'Parent', status: { type: 'open' } },
      { id: 'c', name: 'Child', parent: 'p', status: { type: 'open' } },
      { id: 'o', name: 'Orphan', parent: 'elsewhere', status: { type: 'open' } }
    ] });
  };
  const { tasks } = await fetchTargetTasks([{ kind: 'list', id: '5' }], { token: 'pk', fetch });
  assert.deepEqual(tasks.map((task) => [task.title, task.parent_external_id, task.parent_title]), [
    ['Parent', null, undefined], ['Child', 'p', 'Parent'], ['Orphan', 'elsewhere', 'Big epic']
  ]);
});

test('Linear and GitHub: parents come from the issue, including from another repository', async () => {
  const linear = mapIssue({ identifier: 'ENG-2', title: 'x', state: { type: 'unstarted' }, parent: { identifier: 'ENG-1', title: 'Epic' } });
  assert.deepEqual([linear.parent_external_id, linear.parent_title], ['ENG-1', 'Epic']);
  const tasks = [{ kind: 'issue', number: 3 }, { kind: 'issue', number: 4 }, { kind: 'pr', number: 5 }];
  let sent;
  const fetch = async (url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, json: async () => ({ data: { repository: {
      i3: { parent: { number: 1, title: 'Epic', repository: { nameWithOwner: 'Acme/App' } } },
      i4: { parent: { number: 9, title: 'Roadmap', repository: { nameWithOwner: 'acme/planning' } } }
    } } }) };
  };
  await addParents('acme/app', tasks, { token: 't', fetch });
  assert.doesNotMatch(sent.query, /i5:/);
  assert.deepEqual(tasks.map((task) => [task.parent_external_id, task.parent_title]), [['acme/app#1', 'Epic'], ['acme/planning#9', 'Roadmap'], [undefined, undefined]]);
  // A failing lookup leaves parents out rather than failing the sync.
  await addParents('acme/app', [{ kind: 'issue', number: 3 }], { token: 't', fetch: async () => { throw new Error('offline'); } });
});

test('a task carries its parent and subtasks, and the prompt lists the subtasks', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, project_id: null, source: 'linear', scope: 'linear:project:1', seen_at: 'z' };
  await store.upsertTask({ ...base, external_id: 'ENG-2', title: 'Child', state: 'open', parent_external_id: 'ENG-1', parent_title: 'Epic' });
  await store.upsertTask({ ...base, external_id: 'ENG-1', title: 'Epic', state: 'open' });
  await store.upsertTask({ ...base, external_id: 'ENG-3', title: 'Done child', state: 'done', parent_external_id: 'ENG-1' });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const parent = (await inject(app, { url: '/v1/tasks/2', headers: { authorization: 'Bearer t' } })).json();
  assert.equal(parent.subtask_count, 1);
  assert.deepEqual(parent.subtasks.map((task) => task.title), ['Child', 'Done child']);
  assert.match(parent.prompt, /## Subtasks\n\n- \[ \] Child\n- \[x\] Done child/);
  const child = (await inject(app, { url: '/v1/tasks/1', headers: { authorization: 'Bearer t' } })).json();
  assert.deepEqual([child.parent_id, child.parent_title], [2, 'Epic']);
  assert.match(child.prompt, /Part of: Epic \(ENG-1\)/);
});

test('Linear: an issue made by a recurring template is marked recurring, with the template name', () => {
  const made = mapIssue({ identifier: 'ENG-3', title: 'Monthly report', state: { type: 'unstarted' }, recurringIssueTemplate: { name: 'Monthly report' } });
  assert.deepEqual([made.recurring, made.recurring_label], [true, 'Monthly report']);
  const plain = mapIssue({ identifier: 'ENG-4', title: 'One-off', state: { type: 'unstarted' }, recurringIssueTemplate: null });
  assert.deepEqual([plain.recurring, plain.recurring_label], [false, null]);
});

test('Linear: an issue says which open issues block it', () => {
  const blocked = mapIssue({
    identifier: 'ENG-5', title: 'Ship it', state: { type: 'unstarted' },
    inverseRelations: { nodes: [
      { type: 'blocks', issue: { identifier: 'ENG-1', title: 'Build it', state: { type: 'started' } } },
      { type: 'blocks', issue: { identifier: 'ENG-2', title: 'Already done', state: { type: 'completed' } } },
      { type: 'related', issue: { identifier: 'ENG-3', title: 'Nearby', state: { type: 'started' } } }
    ] }
  });
  assert.deepEqual(blocked.blocked_by, [{ id: 'ENG-1', title: 'Build it' }]);
  assert.deepEqual(mapIssue({ identifier: 'ENG-6', title: 'Free', state: { type: 'unstarted' } }).blocked_by, []);
});

// ------------------------------------------------------------------------------------------ making and moving subtasks

const auth = { authorization: 'Bearer t' };
const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });

/** A project with a parent task (id 1) and a loose task of the same source (id 2), and the calls made to the source. */
async function withTasks(source, parent, other, settings) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  const base = { client_id: client.id, project_id: 1, source, scope: `${source}:project:1`, state: 'open', seen_at: 'z' };
  await store.upsertTask({ ...base, title: 'Epic', ...parent });
  await store.upsertTask({ ...base, title: 'Loose', ...other });
  const calls = [];
  const app = (answer) => createApp({ store, apiAccessToken: 't', settings, sync: async () => ({}), fetch: async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    return answer(url, options);
  } });
  return { store, calls, app };
}
const post = (app, payload) => inject(app, { method: 'POST', url: '/v1/tasks', headers: auth, payload });
const patch = (app, id, payload) => inject(app, { method: 'PATCH', url: `/v1/tasks/${id}`, headers: auth, payload });

test('a Linear subtask is made in its parent\'s team and project, and is listed under it at once', async () => {
  const { store, calls, app } = await withTasks('linear', { external_id: 'ENG-1' }, { external_id: 'ENG-2' }, { linearToken: 'lin_api_1' });
  const server = app(async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.startsWith('mutation')) return ok({ data: { issueCreate: { success: true, issue: { identifier: 'ENG-9', title: 'Wire it', state: { type: 'unstarted' }, url: 'https://linear.app/x/issue/ENG-9', parent: { identifier: 'ENG-1', title: 'Epic' } } } } });
    return ok({ data: { viewer: { id: 'me' }, issue: { id: 'uuid-1', team: { id: 'team-eng' }, project: { id: 'proj-1' } } } });
  });
  const made = await post(server, { parent_id: 1, title: ' Wire it ' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(calls.at(-1).body.variables, { input: { teamId: 'team-eng', title: 'Wire it', projectId: 'proj-1', parentId: 'uuid-1', assigneeId: 'me' } });
  assert.deepEqual([made.json().external_id, made.json().parent_id, made.json().project_id, made.json().message], ['ENG-9', 1, 1, 'Created ENG-9 under ENG-1']);
  assert.equal(store.tasks.find((task) => task.external_id === 'ENG-9').scope, 'linear:project:1');
  assert.equal((await inject(server, { url: '/v1/tasks/1', headers: auth })).json().subtask_count, 1);
});

test('a ClickUp subtask is made in its parent\'s list, and a GitHub sub-issue in its parent\'s repository and joined to it', async () => {
  const clickup = await withTasks('clickup', { external_id: 'abc' }, { external_id: 'def' }, { clickupToken: 'pk_1' });
  const server = clickup.app(async (url) => {
    if (url.endsWith('/task/abc')) return ok({ id: 'abc', list: { id: '77', name: 'Build' } });
    if (url.endsWith('/user')) return ok({ user: { id: 5, username: 'rob' } });
    return ok({ id: 'new1', name: 'Child', status: { type: 'open' }, parent: 'abc', url: 'https://app.clickup.com/t/new1' });
  });
  const made = await post(server, { parent_id: 1, title: 'Child', assign_to_me: false });
  assert.equal(made.statusCode, 201);
  const sent = clickup.calls.at(-1);
  assert.deepEqual([sent.url, sent.body.parent, sent.body.name], ['https://api.clickup.com/api/v2/list/77/task', 'abc', 'Child']);
  assert.deepEqual([made.json().parent_id, made.json().section], [1, 'Build']);

  const github = await withTasks('github', { external_id: 'acme/app#1', kind: 'issue' }, { external_id: 'acme/app#2', kind: 'issue' }, { githubToken: 'gh' });
  const hub = github.app(async (url) => {
    if (url.endsWith('/user')) return ok({ id: 1, login: 'rob' });
    if (url.endsWith('/sub_issues')) return ok({});
    return ok({ id: 9001, number: 12, title: 'Child', state: 'open', html_url: 'https://github.com/acme/app/issues/12', assignees: [], labels: [] }, 201);
  });
  const sub = await post(hub, { parent_id: 1, title: 'Child' });
  assert.equal(sub.statusCode, 201);
  assert.deepEqual(github.calls.slice(-2).map((call) => [call.method, call.url]), [['POST', 'https://api.github.com/repos/acme/app/issues'], ['POST', 'https://api.github.com/repos/acme/app/issues/1/sub_issues']]);
  assert.deepEqual(github.calls.at(-1).body, { sub_issue_id: 9001 });
  assert.deepEqual([sub.json().external_id, sub.json().parent_id], ['acme/app#12', 1]);
  // GitHub has no due date, so a subtask cannot be given one.
  assert.equal((await post(hub, { parent_id: 1, title: 'x', due_date: '2026-12-31' })).statusCode, 400);
});

test('a subtask cannot be made under a pull request or a Jira issue', async () => {
  const jira = await withTasks('jira', { external_id: 'ENG-1' }, { external_id: 'ENG-2' }, {});
  const server = jira.app(async () => ok({}));
  const refused = await post(server, { parent_id: 1, title: 'x' });
  assert.deepEqual([refused.statusCode, jira.calls.length], [409, 0]);
  assert.match(refused.json().error, /can't make subtasks in Jira/);
  const github = await withTasks('github', { external_id: 'acme/app#1', kind: 'pr' }, { external_id: 'acme/app#2', kind: 'issue' }, { githubToken: 'gh' });
  assert.equal((await post(github.app(async () => ok({})), { parent_id: 1, title: 'x' })).statusCode, 409);
});

test('a task becomes a subtask of another at its source (Linear, ClickUp, GitHub), and pm files it there at once', async () => {
  const linear = await withTasks('linear', { external_id: 'ENG-1' }, { external_id: 'ENG-2' }, { linearToken: 'lin_api_1' });
  const server = linear.app(async (url, options) => {
    const { query } = JSON.parse(options.body);
    return ok({ data: query.startsWith('mutation') ? { issueUpdate: { success: true } } : { issue: { id: 'uuid-2' }, parent: { id: 'uuid-1' } } });
  });
  const moved = await patch(server, 2, { parent_id: 1 });
  assert.equal(moved.statusCode, 200);
  assert.deepEqual(linear.calls.at(-1).body.variables, { id: 'uuid-2', input: { parentId: 'uuid-1' } });
  assert.deepEqual([moved.json().parent_id, moved.json().parent_title, moved.json().message], [1, 'Epic', 'Made ENG-2 a subtask of ENG-1']);
  // It is one now, so asking again says so.
  assert.equal((await patch(server, 2, { parent_id: 1 })).statusCode, 200);

  const clickup = await withTasks('clickup', { external_id: 'abc' }, { external_id: 'def' }, { clickupToken: 'pk_1' });
  assert.equal((await patch(clickup.app(async () => ok({})), 2, { parent_id: 1 })).statusCode, 200);
  assert.deepEqual([clickup.calls.at(-1).method, clickup.calls.at(-1).url, clickup.calls.at(-1).body], ['PUT', 'https://api.clickup.com/api/v2/task/def', { parent: 'abc' }]);

  const github = await withTasks('github', { external_id: 'acme/app#1', kind: 'issue' }, { external_id: 'acme/app#2', kind: 'issue' }, { githubToken: 'gh' });
  const hub = github.app(async (url) => ok(url.endsWith('/issues/2') ? { id: 222, number: 2 } : {}));
  assert.equal((await patch(hub, 2, { parent_id: 1 })).statusCode, 200);
  assert.deepEqual(github.calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/1/sub_issues', method: 'POST', body: { sub_issue_id: 222, replace_parent: true } });
});

test('making a subtask is refused for itself, a loop, another source or project, a pull request and Jira', async () => {
  const { store, calls, app } = await withTasks('linear', { external_id: 'ENG-1' }, { external_id: 'ENG-2', parent_external_id: 'ENG-1' }, { linearToken: 'lin_api_1' });
  const server = app(async () => ok({ data: {} }));
  assert.equal((await patch(server, 1, { parent_id: 1 })).statusCode, 409);
  // ENG-2 is under ENG-1, so ENG-1 cannot go under ENG-2.
  const loop = await patch(server, 1, { parent_id: 2 });
  assert.equal(loop.statusCode, 409);
  assert.match(loop.json().error, /cannot be the other way around/);
  assert.equal((await patch(server, 1, { parent_id: null })).statusCode, 400);
  // Another project, another source, a pull request.
  await store.createProject({ client_id: 1, slug: 'site', name: 'Site' });
  const base = { client_id: 1, scope: 'x', state: 'open', seen_at: 'z' };
  await store.upsertTask({ ...base, project_id: 2, source: 'linear', external_id: 'WEB-1', title: 'Elsewhere' });
  await store.upsertTask({ ...base, project_id: 1, source: 'github', external_id: 'acme/app#3', title: 'Other source', kind: 'issue' });
  await store.upsertTask({ ...base, project_id: 1, source: 'linear', external_id: 'ENG-7', title: 'A PR', kind: 'pr' });
  const refusals = await Promise.all([3, 4, 5].map((parent) => patch(server, 1, { parent_id: parent })));
  assert.deepEqual(refusals.map((response) => response.statusCode), [409, 409, 409]);
  assert.match(refusals[0].json().error, /same project/);
  assert.match(refusals[1].json().error, /another Linear task/);
  assert.equal(calls.length, 0);
  const jira = await withTasks('jira', { external_id: 'ENG-1' }, { external_id: 'ENG-2' }, {});
  const noJira = await patch(jira.app(async () => ok({})), 2, { parent_id: 1 });
  assert.deepEqual([noJira.statusCode, jira.calls.length], [409, 0]);
  assert.match(noJira.json().error, /can't make Jira tasks into subtasks/);
});
