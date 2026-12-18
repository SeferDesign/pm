import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { branchFor } from '../src/launch.js';
import { taskForBranch } from '../src/thread-adopt.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const today = '2026-12-17';

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const site = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', repos: ['/Users/dana/sites/site'] });
  const other = await store.createProject({ client_id: client.id, slug: 'app', name: 'App', repos: ['/Users/dana/sites/app'] });
  const base = { client_id: client.id, scope: 's', seen_at: 'z', state: 'open', status: 'x', kind: 'issue' };
  const make = async (fields) => (await store.upsertTask({ ...base, ...fields })).id;
  const ids = {
    linear: await make({ source: 'linear', external_id: 'ENG-12', title: 'Fix the login redirect', project_id: site.id }),
    clickup: await make({ source: 'clickup', external_id: '86bd8kfy4', title: 'Add a footer', project_id: site.id }),
    issue: await make({ source: 'github', external_id: 'acme/site#42', title: 'Broken logo', project_id: site.id }),
    sameNumber: await make({ source: 'github', external_id: 'acme/app#42', title: 'Slow start', project_id: other.id }),
    done: await make({ source: 'linear', external_id: 'ENG-99', title: 'Old', state: 'done', project_id: site.id })
  };
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const call = (method, url, payload) => inject(app, { method, url, headers: auth, payload });
  return { app, call, store, ids, site, other };
}

test('a branch is matched to the task whose name pm gives branches, even after the task was renamed', async () => {
  const { store, ids, site, other } = await setup();
  const tasks = await store.tasksForBranches();
  const linear = tasks.find((task) => task.id === ids.linear);
  const projectIds = [site.id];
  // Exactly the branch pm would make.
  assert.equal(taskForBranch(branchFor(linear), tasks, { projectIds })?.id, ids.linear);
  // The task was renamed since: its identifier still says which it is.
  assert.equal(taskForBranch('eng-12-something-else', tasks, { projectIds })?.id, ids.linear);
  assert.equal(taskForBranch('CU-86bd8kfy4_Whatever', tasks, { projectIds })?.id, ids.clickup);
  // ENG-1 is not ENG-12, and a finished task is not worked on.
  assert.equal(taskForBranch('eng-1-x', tasks, { projectIds }), null);
  assert.equal(taskForBranch('eng-99-old', tasks, { projectIds }), null);
  // A GitHub issue's number is every repository's: only the project whose folder the thread is in can claim it.
  assert.equal(taskForBranch('42-broken-logo', tasks, { projectIds: [site.id] })?.id, ids.issue);
  assert.equal(taskForBranch('42-slow-start', tasks, { projectIds: [other.id] })?.id, ids.sameNumber);
  assert.equal(taskForBranch('42-anything', tasks, { projectIds: [] }), null);
  assert.equal(taskForBranch('42-anything', tasks, { projectIds: [site.id, other.id] }), null);
  // A branch that names nothing.
  for (const name of ['', null, 'main', 'feature/footer', 'fix-login']) assert.equal(taskForBranch(name, tasks, { projectIds }), null);
});

test('the agent is told where to look and what pm already follows', async () => {
  const { call } = await setup();
  const scan = (await call('GET', '/v1/threads/adopt')).json();
  assert.deepEqual(scan.folders.sort(), ['/Users/dana/sites/app', '/Users/dana/sites/site']);
  assert.deepEqual(scan.followed, []);
});

test('a thread on a branch that names a task is connected to it, once, and followed from then on', async () => {
  const { call, ids } = await setup();
  const candidates = [
    { thread_id: 'th-1', link: 'https://app.t3.codes/threads/env/th-1', title: 'Fix login', branch: 'eng-12-fix-the-login-redirect', folder: '/Users/dana/sites/site' },
    { thread_id: 'th-2', link: 'https://app.t3.codes/threads/env/th-2', title: 'Notes', branch: 'feature/notes', folder: '/Users/dana/sites/site' },
    { thread_id: 'th-3', link: 'https://app.t3.codes/threads/env/th-3', title: 'Slow start', branch: '42-slow-start', folder: '/Users/dana/sites/app' },
    { thread_id: 'th-4', title: 'No branch', branch: '' }
  ];
  const first = (await call('POST', '/v1/threads/adopt', { threads: candidates })).json();
  assert.deepEqual(first.adopted.map((item) => [item.task_id, item.thread_id]), [[ids.linear, 'th-1'], [ids.sameNumber, 'th-3']]);
  // Said again, nothing is connected twice.
  assert.deepEqual((await call('POST', '/v1/threads/adopt', { threads: candidates })).json().adopted, []);
  const task = (await call('GET', `/v1/tasks/${ids.linear}`)).json();
  assert.deepEqual(task.thread_states.map((thread) => [thread.thread_id, thread.title, thread.manual, thread.adopted]), [['th-1', 'Fix login', true, true]]);
  // The agent watches it like one added by hand, and no longer lists it as untracked.
  assert.deepEqual((await call('GET', '/v1/threads/watch')).json().map((item) => item.thread_id).sort(), ['th-1', 'th-3']);
  assert.deepEqual((await call('GET', '/v1/threads/adopt')).json().followed.sort(), ['th-1', 'th-3']);
});

test('a thread that was disconnected is not found again, and one pm started is left alone', async () => {
  const { call, store, ids } = await setup();
  const thread = { thread_id: 'th-1', link: 'https://app.t3.codes/threads/env/th-1', title: 'Fix login', branch: 'eng-12-x', folder: '/Users/dana/sites/site' };
  await call('POST', '/v1/threads/adopt', { threads: [thread] });
  const [row] = (await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_states;
  assert.equal((await call('DELETE', `/v1/tasks/${ids.linear}/threads/${row.id}`)).statusCode, 200);
  assert.deepEqual((await call('POST', '/v1/threads/adopt', { threads: [thread] })).json().adopted, []);
  assert.deepEqual((await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_states, []);
  // A thread pm started for a task is already placed, so a branch that names another task does not take it.
  const launch = await store.createLaunch({ taskId: ids.clickup, projectId: null, action: 't3', title: 'Add a footer', options: {} });
  await store.finishLaunch(launch.id, { ok: true, message: 'Started', url: 'https://app.t3.codes/threads/env/th-9' });
  const answer = (await call('POST', '/v1/threads/adopt', { threads: [{ thread_id: 'th-9', branch: 'eng-12-x', folder: '/Users/dana/sites/site' }] })).json();
  assert.deepEqual(answer.adopted, []);
});

const report = (call, ids, thread) => call('POST', '/v1/threads/report', { threads: [{ task_id: ids.linear, thread_id: 'th-1', link: 'https://app.t3.codes/threads/env/th-1', ...thread }] });
const attention = async (call) => (await call('GET', `/v1/attention?today=${today}`)).json();

test('work a thread left in its worktree shows on the task and, once it has stopped, on Needs Me', async () => {
  const { call, ids } = await setup();
  await report(call, ids, { status: 'settled', work: { dirty: 3, unpushed: 2 } });
  const task = (await call('GET', `/v1/tasks/${ids.linear}`)).json();
  assert.deepEqual([task.thread_dirty, task.thread_unpushed], [3, 2]);
  const section = (await attention(call)).sections.find((item) => item.key === 'work_left');
  assert.equal(section.title, 'Agent work not saved');
  assert.deepEqual(section.items.map((item) => item.task.id), [ids.linear]);
  // A report that did not look leaves what was kept; one that looked and found nothing clears it.
  await report(call, ids, { status: 'settled' });
  assert.equal((await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_dirty, 3);
  await report(call, ids, { status: 'settled', work: { dirty: 0, unpushed: 0 } });
  const clean = (await call('GET', `/v1/tasks/${ids.linear}`)).json();
  assert.deepEqual([clean.thread_dirty, clean.thread_unpushed], [null, null]);
  assert.equal((await attention(call)).sections.some((item) => item.key === 'work_left'), false);
});

test('an agent that is working has nothing left behind, and an idle one is listed once, under the agents waiting on you', async () => {
  const { call, ids } = await setup();
  await report(call, ids, { status: 'idle', work: { dirty: 1, unpushed: 0 } });
  const sections = (await attention(call)).sections;
  assert.deepEqual(sections.filter((item) => item.items.some((entry) => entry.task?.id === ids.linear)).map((item) => item.key), ['agents']);
  // It marks the task all the same.
  assert.equal((await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_dirty, 1);
  await report(call, ids, { status: 'working' });
  assert.equal((await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_dirty, null);
});

test('a finished task is not listed for the work its agent left, and the counts are whole numbers', async () => {
  const { call, store, ids } = await setup();
  await report(call, ids, { status: 'settled', work: { dirty: -4, unpushed: 'many' } });
  assert.equal((await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_dirty, null);
  await report(call, ids, { status: 'settled', work: { dirty: 2.9, unpushed: 1 } });
  assert.equal((await call('GET', `/v1/tasks/${ids.linear}`)).json().thread_dirty, 2);
  await store.updateTask(ids.linear, { state: 'done', status: 'Done' });
  assert.equal((await attention(call)).sections.some((item) => item.key === 'work_left'), false);
});
