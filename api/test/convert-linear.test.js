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
async function setup({ highest = 57, linearDown = false, answer = null } = {}) {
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
    if (answer) {
      const found = await answer(url, options);
      if (found) return found;
    }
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

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const picture = { ok: true, status: 200, headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'image/png' : null) }, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.length) };
const linearComment = (id, body, at) => ({ id, body, createdAt: at, updatedAt: at, url: `https://linear.app/c/${id}`, user: { name: 'Dana Lee', displayName: 'dana' } });

test('copying brings over each task\'s comments and pictures, a few tasks at a time, and a retry never doubles a comment', async () => {
  let failing = true;
  const { store, call } = await setup({ answer: async (url, options) => {
    if (String(url).includes('uploads.linear.app')) return picture;
    const { query, variables } = JSON.parse(options.body ?? '{}');
    if (!query?.includes('comments(first')) return null;
    if (variables.id === 'ENG-3') return ok({ data: { issue: { id: 'i3', comments: { nodes: [linearComment('c2', 'Seen: ![x](https://uploads.linear.app/o/two.png)', '2026-12-02T00:00:00Z'), linearComment('c1', 'First', '2026-12-01T00:00:00Z')] } } } });
    if (variables.id === 'ENG-12' && failing) throw Object.assign(new Error('Linear is busy'), { status: 500 });
    return ok({ data: { issue: { id: 'i', comments: { nodes: [] } } } });
  } });
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  const first = (await call('POST', '/projects/1/convert-linear/content', { limit: 2 })).json();
  assert.deepEqual([first.done, first.remaining, first.failed], [2, 1, []]);
  const three = store.tasks.find((task) => task.external_id === 'ENG-3');
  const comments = await store.listTaskComments(three.id);
  assert.deepEqual(comments.map((comment) => [comment.author, comment.body.startsWith('Seen') ? 'seen' : comment.body]), [['dana', 'First'], ['dana', 'seen']]);
  assert.match(comments[1].body, /\/v1\/images\/[0-9a-f]{32}\.png/);
  assert.doesNotMatch(three.body, /uploads\.linear\.app/);
  assert.match(three.body, /\/v1\/images\/[0-9a-f]{32}\.png/);
  assert.deepEqual([three.comment_count, three.last_comment_by, three.last_comment_mine], [2, 'dana', false]);

  // The task whose comments could not be read is listed with why, and the rest is not done again.
  const second = (await call('POST', '/projects/1/convert-linear/content', {})).json();
  assert.deepEqual([second.done, second.remaining, second.failed.map((item) => item.external_id)], [1, 0, ['ENG-12']]);
  assert.match(second.failed[0].problems[0], /Linear is busy/);
  assert.deepEqual(second.conversion.content, { done: 2, problems: 1, pending: 0 });
  assert.equal((await call('POST', '/projects/1/convert-linear/content', {})).json().done, 0);

  failing = false;
  const retried = (await call('POST', '/projects/1/convert-linear/content', { retry: true })).json();
  assert.deepEqual([retried.done, retried.failed], [1, []]);
  assert.equal((await store.listTaskComments(three.id)).length, 2);
});

test('undoing takes the copied comments back with it', async () => {
  const { store, call } = await setup({ answer: async (url, options) => {
    const { query } = JSON.parse(options.body ?? '{}');
    return query?.includes('comments(first') ? ok({ data: { issue: { id: 'i', comments: { nodes: [linearComment('c1', 'Hello', '2026-12-01T00:00:00Z')] } } } }) : null;
  } });
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  await call('POST', '/projects/1/convert-linear/content', { limit: 50 });
  assert.equal(store.taskComments.length, 3);
  await call('POST', '/projects/1/convert-linear/undo');
  assert.equal(store.taskComments.length, 0);
});

/** A Linear that holds the three issues in these states, a team that has (or has not) the state "Moved to pm", and records what it was asked to change. */
function linearStub({ hasState = false, adminOnly = false } = {}) {
  const issues = { 'ENG-3': { id: 'u3', state: { id: 's-todo', name: 'Todo', type: 'unstarted' } }, 'ENG-9': { id: 'u9', state: { id: 's-done', name: 'Done', type: 'completed' } }, 'ENG-12': { id: 'u12', state: { id: 's-doing', name: 'In Progress', type: 'started' } } };
  const log = { created: 0, moves: [], comments: [] };
  const answer = async (url, options) => {
    const { query, variables } = JSON.parse(options.body ?? '{}');
    if (query?.includes('issue(id: $id) { id identifier')) return ok({ data: { issue: { ...issues[variables.id], identifier: variables.id, team: { id: 't-eng', key: 'ENG' } } } });
    if (query?.includes('workflowStates(')) return ok({ data: { workflowStates: { nodes: hasState ? [{ id: 's-moved', name: 'Moved to pm', type: 'canceled' }] : [] } } });
    if (query?.includes('workflowStateCreate')) {
      if (adminOnly) return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'You need to be an admin', extensions: { code: 'FORBIDDEN' } }] }) };
      log.created += 1;
      hasState = true;
      return ok({ data: { workflowStateCreate: { success: true, workflowState: { id: 's-moved', name: 'Moved to pm', type: 'canceled' } } } });
    }
    if (query?.includes('issueUpdate')) {
      const issue = Object.values(issues).find((item) => item.id === variables.id);
      log.moves.push([variables.id, variables.input.stateId]);
      issue.state = { id: variables.input.stateId, name: variables.input.stateId === 's-moved' ? 'Moved to pm' : 'Back', type: 'unstarted' };
      return ok({ data: { issueUpdate: { success: true } } });
    }
    if (query?.includes('commentCreate')) {
      log.comments.push(variables.input.body);
      return ok({ data: { commentCreate: { success: true } } });
    }
    return null;
  };
  return { answer, log };
}

test('the issues are moved to "Moved to pm" in Linear once the conversion is saved, the state is made once, and closed issues are left alone', async () => {
  const stub = linearStub();
  const { call, store } = await setup({ answer: stub.answer });
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  const moved = (await call('POST', '/projects/1/convert-linear/linear', { comment: true })).json();
  assert.deepEqual([moved.done, moved.remaining, moved.failed], [3, 0, []]);
  assert.deepEqual(moved.conversion.linear, { moved: 2, skipped: 1, failed: 0, pending: 0 });
  assert.equal(stub.log.created, 1);
  assert.deepEqual(stub.log.moves, [['u3', 's-moved'], ['u12', 's-moved']]);
  assert.deepEqual(stub.log.comments, ['Moved to pm as ENG-3. This issue is no longer followed here.', 'Moved to pm as ENG-12. This issue is no longer followed here.']);
  assert.ok(store.tasks.filter((task) => task.kind === 'task').every((task) => task.source === 'pm'));
  // Nothing is touched twice.
  assert.equal((await call('POST', '/projects/1/convert-linear/linear', {})).json().done, 0);

  // Undo puts each issue back in the state it was in, and the tasks back too.
  const undone = (await call('POST', '/projects/1/convert-linear/undo')).json();
  assert.deepEqual([undone.status, undone.restore_failed], ['undone', []]);
  assert.deepEqual(stub.log.moves.slice(2), [['u3', 's-todo'], ['u12', 's-doing']]);
  assert.ok(store.tasks.filter((task) => task.kind === 'task').every((task) => task.source === 'linear'));
});

test('an account that cannot make the state is told so with what to do by hand, the conversion stands, and trying again works once it exists', async () => {
  const refusing = linearStub({ adminOnly: true });
  let current = refusing;
  const { call, store } = await setup({ answer: (url, options) => current.answer(url, options) });
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  const first = (await call('POST', '/projects/1/convert-linear/linear', {})).json();
  assert.deepEqual([first.done, first.failed.map((item) => item.external_id)], [3, ['ENG-3', 'ENG-12']]);
  assert.match(first.failed[0].error, /workspace admin can add it/);
  assert.deepEqual(refusing.log.moves, []);
  assert.ok(store.tasks.filter((task) => task.kind === 'task').every((task) => task.source === 'pm'));
  assert.equal(first.conversion.status, 'converted');

  // A person makes the state by hand; the failed ones are taken up again and nothing else.
  current = linearStub({ hasState: true });
  const second = (await call('POST', '/projects/1/convert-linear/linear', { retry: true })).json();
  assert.deepEqual([second.done, second.failed, second.conversion.linear], [2, [], { moved: 2, skipped: 1, failed: 0, pending: 0 }]);
  assert.deepEqual(current.log.moves, [['u3', 's-moved'], ['u12', 's-moved']]);
});

test('Linear refusing a change (read-only mode) is listed per issue and never stops the conversion', async () => {
  const stub = linearStub({ hasState: true });
  const { call } = await setup({ answer: async (url, options) => {
    if (JSON.parse(options.body ?? '{}').query?.includes('issueUpdate')) throw Object.assign(new Error('Read-only mode: nothing is sent to Linear'), { status: 403 });
    return stub.answer(url, options);
  } });
  await call('POST', '/projects/1/convert-linear', { confirm: true });
  const result = (await call('POST', '/projects/1/convert-linear/linear', {})).json();
  assert.deepEqual(result.failed.map((item) => item.external_id), ['ENG-3', 'ENG-12']);
  assert.match(result.failed[0].error, /Read-only mode/);
  assert.equal(result.conversion.status, 'converted');
});
