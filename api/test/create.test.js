import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { clearDestinationCache } from '../src/create.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });
beforeEach(() => clearDestinationCache());

async function setup(project, settings, answer) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', ...project });
  const calls = [];
  const synced = [];
  const app = createApp({ store, apiAccessToken: 't', settings, sync: async (options) => { synced.push(options); return {}; }, fetch: async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    return answer(url, options);
  } });
  const raw = (payload) => inject(app, { method: 'POST', url: '/v1/tasks', headers: auth, payload: { project: 1, ...payload } });
  // New tasks go to pm unless a destination is named, so these tests, which are about making tasks at a source, name the project's first source.
  const post = async (payload) => {
    if (payload.destination || payload.parent) return raw(payload);
    const listed = await inject(app, { method: 'GET', url: `/v1/projects/${payload.project ?? 1}/destinations`, headers: auth });
    const place = listed.json().destinations?.find((item) => item.source !== 'pm');
    return raw(place ? { ...payload, destination: { source: place.source, kind: place.kind, id: place.id } } : payload);
  };
  return { store, calls, synced, app, post, raw };
}

test('GitHub: a new issue is assigned to you and added to pm at once', async () => {
  const { store, calls, synced, post } = await setup({ github_repos: ['acme/app'] }, { githubToken: 'gh' }, async (url) => {
    if (url.endsWith('/user')) return ok({ id: 1, login: 'rob' });
    return ok({ number: 12, title: 'Fix nav', body: 'Details', state: 'open', html_url: 'https://github.com/acme/app/issues/12', assignees: [{ login: 'rob' }], labels: [] }, 201);
  });
  const made = await post({ title: ' Fix nav ', body: 'Details' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues', method: 'POST', body: { title: 'Fix nav', body: 'Details', assignees: ['rob'] } });
  assert.deepEqual([made.json().external_id, made.json().title, made.json().project_id, made.json().message], ['acme/app#12', 'Fix nav', 1, 'Created acme/app#12 in acme/app']);
  assert.equal(store.tasks[0].scope, 'github:acme/app');
  assert.deepEqual(synced, [{ sources: ['github'], projectIds: [1] }]);
  const loose = await post({ title: 'Unassigned', assign_to_me: false });
  assert.equal(loose.statusCode, 201);
  assert.equal(calls.at(-1).body.assignees, undefined);
});

test('ClickUp: a followed space is opened into its lists, and the task goes into the one you pick', async () => {
  const { calls, app } = await setup({ clickup_targets: [{ kind: 'space', id: '9', name: 'Web' }] }, { clickupToken: 'pk_1' }, async (url, options = {}) => {
    if (url.endsWith('/user')) return ok({ user: { id: 77, username: 'rob' } });
    if (url.endsWith('/space/9')) return ok({ name: 'Web' });
    if (url.includes('/space/9/folder')) return ok({ folders: [{ id: 'f', name: 'Site', lists: [{ id: '101', name: 'Backlog' }] }] });
    if (url.includes('/space/9/list')) return ok({ lists: [{ id: '102', name: 'Inbox' }] });
    if (options.method === 'POST') return ok({ id: 'abc', name: 'Copy', status: { status: 'to do', type: 'open' }, url: 'https://app.clickup.com/t/abc', assignees: [{ username: 'rob' }], list: { id: '102' } });
    return ok({});
  });
  const listed = await inject(app, { method: 'GET', url: '/v1/projects/1/destinations', headers: auth });
  assert.deepEqual(listed.json().destinations.map((item) => [item.id, item.label]), [['1', 'pm'], ['101', 'ClickUp · Web › Backlog'], ['102', 'ClickUp · Web › Inbox']]);
  const made = await inject(app, { method: 'POST', url: '/v1/tasks', headers: auth, payload: { project: 1, title: 'Copy', destination: { source: 'clickup', kind: 'list', id: '102' } } });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(calls.at(-1), { url: 'https://api.clickup.com/api/v2/list/102/task', method: 'POST', body: { name: 'Copy', assignees: [77] } });
  assert.deepEqual([made.json().external_id, made.json().section], ['abc', 'Inbox']);
  const elsewhere = await inject(app, { method: 'POST', url: '/v1/tasks', headers: auth, payload: { project: 1, title: 'x', destination: { source: 'clickup', kind: 'list', id: '999' } } });
  assert.equal(elsewhere.statusCode, 400);
});

test('Linear: a project target makes the issue in that project, assigned to you', async () => {
  const issue = { id: 'i1', identifier: 'ENG-5', title: 'Search', url: 'https://linear.app/x/issue/ENG-5', state: { name: 'Todo', type: 'unstarted' }, labels: { nodes: [] }, assignee: { name: 'Rob' }, team: { key: 'ENG', name: 'Eng' }, project: { name: 'Site' } };
  const { calls, post } = await setup({ linear_targets: [{ kind: 'project', id: 'abc123', name: 'Site' }] }, { linearToken: 'lin_api_1' }, async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.includes('issueCreate')) return ok({ data: { issueCreate: { success: true, issue } } });
    return ok({ data: { viewer: { id: 'me' }, projects: { nodes: [{ id: 'p1', teams: { nodes: [{ id: 't1' }] } }] } } });
  });
  const made = await post({ title: 'Search' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(JSON.parse(calls.at(-1).body ? JSON.stringify(calls.at(-1).body) : '{}').variables.input, { teamId: 't1', title: 'Search', projectId: 'p1', assigneeId: 'me' });
  assert.deepEqual([made.json().external_id, made.json().message], ['ENG-5', 'Created ENG-5 in Site']);
});

test('one trailing period is dropped from a new task\'s title, so a dictated sentence reads as a title', async () => {
  const { calls, post } = await setup({ github_repos: ['acme/app'] }, { githubToken: 'gh' }, async (url) => {
    if (url.endsWith('/user')) return ok({ id: 1, login: 'rob' });
    return ok({ number: 12, title: 'x', state: 'open', html_url: 'https://github.com/acme/app/issues/12', assignees: [], labels: [] }, 201);
  });
  for (const [typed, sent] of [['This is a test.', 'This is a test'], ['  Fix v1.2.  ', 'Fix v1.2'], ['Wait for it...', 'Wait for it...'], ['No period', 'No period'], ['Mid. sentence', 'Mid. sentence']]) {
    assert.equal((await post({ title: typed })).statusCode, 201);
    assert.equal(calls.at(-1).body.title, sent);
  }
  // A title of nothing but a period is no title.
  assert.equal((await post({ title: ' . ' })).statusCode, 400);
});

test('a task needs a title and a project; a project that follows no source keeps its tasks in pm', async () => {
  const { post } = await setup({}, {}, async () => ok({}));
  assert.equal((await post({ title: '  ' })).statusCode, 400);
  const made = await post({ title: 'Hi' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual([made.json().source, made.json().external_id], ['pm', 'APP-1']);
  assert.equal((await post({ project: 99, title: 'Hi' })).statusCode, 404);
});

const linearIssue = { id: 'i1', identifier: 'ENG-6', title: 'Copy', url: 'https://linear.app/x/issue/ENG-6', state: { name: 'Todo', type: 'unstarted' }, labels: { nodes: [] }, team: { key: 'ENG', name: 'Eng' } };
const everywhere = { github_repos: ['acme/app'], clickup_targets: [{ kind: 'list', id: '101', name: 'Backlog' }], linear_targets: [{ kind: 'team', id: 'ENG', name: 'Eng' }] };
const allTokens = { githubToken: 'gh', clickupToken: 'pk_1', linearToken: 'lin_api_1' };

async function answerEverywhere(url, options = {}) {
  if (url === 'https://api.linear.app/graphql') {
    const { query } = JSON.parse(options.body);
    return query.includes('issueCreate') ? ok({ data: { issueCreate: { success: true, issue: linearIssue } } }) : ok({ data: { viewer: { id: 'me', displayName: 'rob-linear' }, teams: { nodes: [{ id: 't1' }] } } });
  }
  if (url.endsWith('/user')) return ok({ user: { id: 77, username: 'rob' }, id: 1, login: 'rob' });
  if (url.includes('/list/101/task')) return ok({ id: 'abc', name: 'Copy', status: { status: 'to do', type: 'open' }, url: 'https://app.clickup.com/t/abc', assignees: [], list: { id: '101', name: 'Backlog' } }, 201);
  return ok({ number: 12, title: 'Copy', state: 'open', html_url: 'https://github.com/acme/app/issues/12', assignees: [], labels: [] }, 201);
}

test('a project that follows several places lists pm, Linear, ClickUp, then GitHub, and pm is the default', async () => {
  const { calls, app, raw, post } = await setup(everywhere, allTokens, answerEverywhere);
  const listed = await inject(app, { method: 'GET', url: '/v1/projects/1/destinations', headers: auth });
  assert.deepEqual(listed.json().destinations.map((item) => item.source), ['pm', 'linear', 'clickup', 'github']);
  assert.deepEqual(listed.json().assignees, { linear: 'rob-linear', clickup: 'rob', github: 'rob' });
  const inPm = await raw({ title: 'Copy' });
  assert.equal(inPm.statusCode, 201);
  assert.equal(inPm.json().source, 'pm');
  assert.ok(!calls.some((call) => /issueCreate|\/task|\/issues/.test(`${call.url} ${JSON.stringify(call.body)}`)), 'the default makes nothing at a source');
  // Another place is one choice away, and the first of the sources is Linear.
  const made = await post({ title: 'Copy' });
  assert.equal(made.statusCode, 201);
  assert.equal(calls.at(-1).url, 'https://api.linear.app/graphql');
  assert.equal(made.json().external_id, 'ENG-6');
});

test('a source named on its own is the project\'s first place there, and one it does not follow is refused', async () => {
  const { calls, raw } = await setup(everywhere, allTokens, answerEverywhere);
  const clickup = await raw({ title: 'Copy', source: 'clickup' });
  assert.equal(clickup.statusCode, 201, clickup.body);
  assert.equal(clickup.json().source, 'clickup');
  assert.match(calls.at(-1).url, /clickup\.com\/api\/v2\/list\/101\/task/);
  const inPm = await raw({ title: 'Copy', source: 'pm' });
  assert.equal(inPm.json().source, 'pm');
  const bare = await setup({ github_repos: ['acme/app'] }, { githubToken: 'gh' }, async () => ok({}));
  assert.equal((await bare.raw({ title: 'Copy', source: 'linear' })).statusCode, 400);
});

test('a due date goes to Linear as a day and to ClickUp as noon that day, and GitHub has none', async () => {
  const { calls, post } = await setup(everywhere, allTokens, answerEverywhere);
  const linear = await post({ title: 'Copy', due_date: '2026-12-31', destination: { source: 'linear', kind: 'team', id: 'ENG' } });
  assert.equal(linear.statusCode, 201);
  assert.equal(JSON.parse(JSON.stringify(calls.at(-1).body)).variables.input.dueDate, '2026-12-31');
  const clickup = await post({ title: 'Copy', due_date: '2026-12-31', destination: { source: 'clickup', kind: 'list', id: '101' } });
  assert.equal(clickup.statusCode, 201);
  const sent = calls.at(-1).body;
  assert.equal(sent.due_date_time, false);
  assert.equal(new Date(sent.due_date).toLocaleDateString('en-CA'), '2026-12-31');
  const before = calls.length;
  const github = await post({ title: 'Copy', due_date: '2026-12-31', destination: { source: 'github', kind: 'repo', id: 'acme/app' } });
  assert.equal(github.statusCode, 400);
  assert.match(github.json().error, /no due date/);
  assert.equal(calls.length, before);
});

test('a due date has to be a real day, and none is fine', async () => {
  const { calls, raw } = await setup(everywhere, allTokens, answerEverywhere);
  const destination = { source: 'linear', kind: 'team', id: 'ENG' };
  for (const due_date of ['31/12/2026', '2026-02-30', 'soon']) assert.equal((await raw({ title: 'Copy', due_date, destination })).statusCode, 400);
  assert.equal(calls.length, 0);
  assert.equal((await raw({ title: 'Copy', due_date: '', destination })).statusCode, 201);
  assert.equal(JSON.parse(JSON.stringify(calls.at(-1).body)).variables.input.dueDate, undefined);
});

test('the pull request and merge boxes are kept for the task only when they differ from the project\'s', async () => {
  let number = 11;
  const { store, post, app } = await setup({ github_repos: ['acme/app'], auto_merge: true }, { githubToken: 'gh' }, async (url) => {
    if (url.endsWith('/user')) return ok({ id: 1, login: 'rob' });
    number += 1;
    return ok({ number, title: 'x', state: 'open', html_url: `https://github.com/acme/app/issues/${number}`, assignees: [], labels: [] }, 201);
  });
  // As the project does (no pull request, merge on): nothing is kept, so the task follows the project.
  const same = await post({ title: 'Same', open_pr: false, auto_merge: true });
  assert.equal(same.statusCode, 201);
  assert.deepEqual([same.json().open_pr, same.json().auto_merge], [false, true]);
  assert.equal(store.tasks[0].open_pr_override, undefined);
  assert.equal(store.tasks[0].auto_merge_override, undefined);
  // Different: kept for this task.
  const other = await post({ title: 'Other', open_pr: true, auto_merge: false });
  assert.deepEqual([other.json().open_pr, other.json().auto_merge], [true, false]);
  // The boxes decide what the agent is told for that task.
  const promptOf = async (made) => (await inject(app, { url: `/v1/tasks/${made.json().id}`, headers: auth })).json().prompt;
  assert.match(await promptOf(same), /Do not open a pull request\. When the work is done, on success, if you don't need further input from me, merge the branch into the default branch/);
  assert.match(await promptOf(other), /open a pull request/);
  assert.doesNotMatch(await promptOf(other), /merge/);
  const both = await post({ title: 'Both', open_pr: true, auto_merge: true });
  assert.match(await promptOf(both), /open a pull request.* Then, on success, if you don't need further input from me, wait for its checks to pass and merge the pull request\./);
  assert.equal((await post({ title: 'Bad', open_pr: 'yes' })).statusCode, 400);
});

test('a size estimate is kept in pm only: made with the task, changed or cleared later, and never sent to the source', async () => {
  const { calls, store, app, post } = await setup(everywhere, allTokens, answerEverywhere);
  assert.equal((await post({ title: 'Copy', estimate_minutes: 'long' })).statusCode, 400);
  assert.equal((await post({ title: 'Copy', estimate_minutes: 0 })).statusCode, 400);
  assert.equal((await post({ title: 'Copy', estimate_minutes: 90.5 })).statusCode, 400);
  // Without one, the task has none, as before.
  assert.ok(!(await post({ title: 'Copy' })).json().estimate_minutes);
  const sized = await post({ title: 'Copy', estimate_minutes: 120 });
  assert.equal(sized.statusCode, 201);
  assert.equal(sized.json().estimate_minutes, 120);
  assert.equal(JSON.stringify(calls.at(-1).body).includes('120'), false);
  const id = sized.json().id;
  const patch = (payload) => inject(app, { method: 'PATCH', url: `/v1/tasks/${id}`, headers: auth, payload });
  const before = calls.length;
  assert.equal((await patch({ estimate_minutes: 45 })).json().estimate_minutes, 45);
  assert.equal((await patch({ estimate_minutes: 2000 })).statusCode, 400);
  assert.equal((await patch({ estimate_minutes: '45' })).json().estimate_minutes, 45);
  assert.equal((await patch({ estimate_minutes: null })).json().estimate_minutes, null);
  assert.equal(store.tasks.find((task) => task.id === id).estimate_minutes, null);
  assert.equal(calls.length, before);
});

test('a priority is set at the source once the task is made (ClickUp and Linear), and GitHub has none', async () => {
  const issue = { id: 'i1', identifier: 'ENG-5', title: 'Search', url: 'https://linear.app/x/issue/ENG-5', state: { name: 'Todo', type: 'unstarted' }, labels: { nodes: [] }, assignee: { name: 'Rob' }, team: { key: 'ENG', name: 'Eng' }, project: { name: 'Site' } };
  const { calls, post, store } = await setup({ linear_targets: [{ kind: 'project', id: 'abc123', name: 'Site' }] }, { linearToken: 'lin_api_1' }, async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.includes('issueCreate')) return ok({ data: { issueCreate: { success: true, issue } } });
    if (query.includes('issueUpdate')) return ok({ data: { issueUpdate: { success: true } } });
    if (query.includes('issue(id')) return ok({ data: { issue: { id: 'i1' } } });
    return ok({ data: { viewer: { id: 'me' }, projects: { nodes: [{ id: 'p1', teams: { nodes: [{ id: 't1' }] } }] } } });
  });
  assert.equal((await post({ title: 'Search', priority: 'urgent!' })).statusCode, 400);
  const made = await post({ title: 'Search', priority: 'high' });
  assert.equal(made.statusCode, 201);
  assert.equal(made.json().message, 'Created ENG-5 in Site');
  assert.deepEqual(calls.at(-1).body.variables.input, { priority: 2 });
  assert.equal(store.tasks.find((task) => task.external_id === 'ENG-5').priority, 'High');
  // None (or nothing) leaves the priority alone.
  const before = calls.length;
  assert.equal((await post({ title: 'Search', priority: 'none' })).statusCode, 201);
  assert.ok(!calls.slice(before).some((call) => JSON.stringify(call.body).includes('issueUpdate')));
});
