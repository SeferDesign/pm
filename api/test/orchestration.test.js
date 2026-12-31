import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { reviewStatistics } from '../src/agent-runs.js';
import { MemoryStore } from '../test-support/memory-store.js';

const url = 'https://github.com/acme/site/pull/9';

async function setup({ project = {} } = {}) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', repos: ['/repos/site'], auto_pr: true, ...project });
  const make = (external, title) => store.upsertTask({ client_id: client.id, project_id: 1, source: 'pm', scope: 'pm:project:1', external_id: external, kind: 'task', title, state: 'open', status: 'open', seen_at: 'z' });
  const task = await make('SITE-1', 'Move appointments');
  const head = { sha: 'aaa', checks: 'failing' };
  const demo = { pullDetails: () => ({ url, state: 'open', head_sha: head.sha, head_ref: 'site-1', base_ref: 'main', pr_checks: head.checks, checks: [{ name: 'test', state: head.checks, url: null }], threads: [], requested_changes: [] }), comments: () => [] };
  const app = createApp({ store, apiAccessToken: 't', settings: {}, demo, fetch: async () => { throw new Error('must not call out'); } });
  const call = async (method, path, payload, status) => {
    const reply = await inject(app, { method, url: `/v1${path}`, headers: { authorization: 'Bearer t' }, ...(payload && { payload }) });
    if (status) assert.equal(reply.statusCode, status, reply.body);
    return reply.json();
  };
  let turn = 0;
  // The agent's turn ends, a little after whatever pm sent it before.
  const report = async (extra = {}) => {
    turn += 1;
    await call('POST', '/threads/report', { threads: [{ task_id: task.id, thread_id: 'author', status: 'idle', pr_url: url, pr_state: 'open', status_since: new Date(Date.now() + turn * 60_000).toISOString(), ...extra }] }, 200);
    await new Promise((resolve) => setTimeout(resolve, 20));
  };
  const messages = () => store.launches.filter((launch) => launch.action === 'message');
  return { app, store, task, make, head, call, report, messages };
}

test('failing checks go back to the author once a commit, twice at most, and then are left to you', async () => {
  const { store, head, report, messages } = await setup({ project: { auto_fix: true } });
  await report({ status: 'working' });
  assert.equal(messages().length, 0);
  await report();
  await report();
  assert.equal(messages().length, 1);
  assert.match(messages()[0].options.text, /Fix the failing checks/);
  head.sha = 'bbb';
  await report();
  head.sha = 'ccc';
  await report();
  await report();
  assert.equal(messages().length, 2);
  assert.equal(store.notifications.filter((item) => item.title.startsWith('Checks still failing')).length, 1);
});

test('nothing is sent unless the project turns it on, or to a thread that is done or watching its own pull request', async () => {
  const off = await setup();
  await off.report();
  assert.equal(off.messages().length, 0);
  const on = await setup({ project: { auto_fix: true } });
  await on.report({ status: 'settled' });
  await on.report({ reason: 'watch' });
  assert.equal(on.messages().length, 0);
});

test('must-fix findings are sent to the author by themselves', async () => {
  const { store, task, head, call, report, messages } = await setup({ project: { auto_fix: true } });
  head.checks = 'passing';
  await report();
  const { review } = await call('POST', `/tasks/${task.id}/reviews`, {}, 201);
  await call('POST', `/launches/${review.launch_id}/finish`, { ok: true, output: { output: { meets_task: 'Mostly.', findings: [
    { level: 'must_fix', title: 'Double booking', file: 'a.js', line: 1, why: 'x' }, { level: 'consider', title: 'Past dates', file: 'a.js', line: 2, why: 'y' }] } } }, 200);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(messages().length, 1);
  assert.match(messages()[0].options.text, /Double booking/);
  assert.doesNotMatch(messages()[0].options.text, /Past dates/);
  assert.deepEqual((await store.getReview(review.id)).sent, [0]);
  const shown = await call('GET', `/tasks/${task.id}`);
  assert.ok(shown.activity.some((event) => event.text === 'Sent review findings to the agent'));
});

test('a restarted agent queues the AI again, takes T3 runs back and fails the rest', async () => {
  const { store, task, call } = await setup();
  const claim = async (action, options = {}) => {
    await store.createLaunch({ taskId: task.id, action, title: 'x', options });
    return (await call('POST', '/launches/claim', { host: 'mac' }, 200)).launch;
  };
  const research = await claim('research', { prompt: 'p' });
  const waiting = await claim('message', { thread_id: 'author', wait: true, text: 'hi' });
  const sent = await claim('message', { thread_id: 'author', text: 'hi' });
  const answer = await call('POST', '/launches/recover', { host: 'mac' }, 200);
  assert.deepEqual([answer.requeued, answer.resume.map((item) => [item.id, item.thread_id])], [1, [[waiting.id, 'author']]]);
  assert.equal((await store.getLaunch(research.id)).status, 'queued');
  assert.equal((await store.getLaunch(sent.id)).status, 'failed');
  assert.deepEqual((await call('POST', '/launches/recover', { host: 'another' }, 200)).resume, []);
  for (let restart = 0; restart < 2; restart += 1) {
    await call('POST', '/launches/claim', { host: 'mac' }, 200);
    await call('POST', '/launches/recover', { host: 'mac' }, 200);
  }
  assert.equal((await store.getLaunch(research.id)).status, 'failed');
});

test('an agent can start after another task merges, and tasks cannot wait for each other', async () => {
  const { app, store, task, make, call, report } = await setup();
  const next = await make('SITE-2', 'Email a reminder');
  const after = (id, prior, status) => call('PUT', `/tasks/${id}/schedule`, { agent: { type: 'coding', after: prior } }, status);
  const saved = await after(next.id, task.id, 200);
  assert.deepEqual(saved.schedule.after, { id: task.id, title: 'Move appointments' });
  await after(task.id, next.id, 409);
  await after(task.id, task.id, 409);
  await store.setSetting('agent_seen_at', new Date().toISOString());
  const agents = () => store.launches.filter((launch) => launch.action === 't3' && launch.task_id === next.id);
  await app.scheduler.tick();
  assert.equal(agents().length, 0);
  await report({ pr_state: 'merged' });
  await app.scheduler.tick();
  await app.scheduler.tick();
  assert.equal(agents().length, 1);
});

test('review numbers are by who reviewed and who wrote', () => {
  const review = (id, over) => ({ id, pr_url: url, model: 'r', status: 'changes', findings: [{ level: 'must_fix' }], sent_at: null, dismissed_at: null, ...over });
  const found = reviewStatistics([review(2, { status: 'passed', findings: [] }), review(1, { dismissed_at: 'x' }), review(3, { status: 'running' })], [{ url, app: 't3', model: 'w' }]);
  assert.deepEqual(found.by_reviewer, [{ id: 'r', model: 'r', reviews: 2, passed: 1, must_fix: 1, sent: 0, dismissed: 1 }]);
  assert.deepEqual(found.by_author, [{ id: 't3/w', app: 't3', model: 'w', pulls: 1, passed_first: 0, reviews: 2 }]);
});
