import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createOvernight, nextStart, reviewFrom } from '../src/overnight.js';
import { MemoryStore } from '../test-support/memory-store.js';

const zone = 'America/Chicago';

test('tonight is 22:00, or at once when it is already night', () => {
  assert.equal(nextStart(Date.parse('2026-12-31T18:00:00Z'), zone).toISOString(), '2027-01-01T04:00:00.000Z');
  assert.equal(nextStart(Date.parse('2027-01-01T05:00:00Z'), zone).toISOString(), '2027-01-01T05:00:00.000Z');
  assert.equal(nextStart(Date.parse('2027-01-01T09:00:00Z'), zone).toISOString(), '2027-01-01T09:00:00.000Z');
});

test('a review packet is read without its pictures, and says whether screens changed', () => {
  assert.equal(reviewFrom('All done.'), null);
  assert.deepEqual(reviewFrom('Done.\n\n## Review\nScreens changed: yes\nChanged:\n- The button\n\n![After](/tmp/a.png)'), { text: 'Changed:\n- The button', screens: true });
});

async function setup({ source = 'clickup' } = {}) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', repos: ['/repos/site'], auto_pr: true, auto_merge: true });
  const task = await store.upsertTask({ client_id: client.id, project_id: 1, source, scope: 's', external_id: 'abc', kind: 'task', title: 'Move appointments', state: 'open', status: 'to do', due_date: '2027-02-01', seen_at: 'z' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, demo: { comments: () => [] }, fetch: async () => { throw new Error('must not call out'); } });
  const call = async (method, path, payload, status) => {
    const reply = await inject(app, { method, url: `/v1${path}`, headers: { authorization: 'Bearer t' }, ...(payload && { payload }) });
    if (status) assert.equal(reply.statusCode, status, reply.body);
    return reply.json();
  };
  await call('POST', '/launches/claim', {});
  const claim = async () => (await call('POST', '/launches/claim', {})).launch;
  // Queued for tonight, then started now so the test need not wait.
  const queue = async (body) => {
    const run = await call('POST', '/overnight', { task_id: task.id, zone, ...body }, 201);
    return run.status === 'queued' ? call('POST', `/overnight/${run.id}/start`, {}, 200) : run;
  };
  const untouched = async () => {
    const now = await store.getTask(task.id);
    assert.deepEqual([now.status, now.state, now.due_date, now.hold ?? null], ['to do', 'open', '2027-02-01', null]);
  };
  return { app, store, task, call, claim, queue, untouched };
}

test('overnight code on an outside task changes nothing there, and is told not to push', async () => {
  const { store, task, call, claim, queue, untouched } = await setup();
  const run = await queue({ action: 'coding', note: 'Finish it' });
  assert.equal(run.held, true);
  const launch = await claim();
  assert.equal(launch.action, 't3');
  assert.match(launch.options.prompt, /do not push it, do not open a pull request/);
  assert.match(launch.options.prompt, /Screens changed: yes/);
  assert.match(launch.options.prompt, /Finish it/);
  assert.doesNotMatch(launch.options.prompt, /merge the pull request/);
  await call('POST', `/launches/${launch.id}/finish`, { ok: true }, 200);
  await untouched();
  const end = (extra) => call('POST', '/threads/report', { threads: [{ task_id: task.id, thread_id: 'one', link: 'https://t3.example.com/one', status: 'idle', status_since: new Date(Date.now() + 60_000).toISOString(), ...extra }] }, 200);
  // Screens changed with no picture: asked once, through the thread.
  await end({ review: '## Review\nScreens changed: yes\nChanged:\n- A button' });
  let [kept] = await store.listOvernight();
  assert.equal(kept.status, 'running');
  const asked = await claim();
  assert.equal(asked.action, 'message');
  assert.match(asked.options.text, /no screenshots/);
  await call('POST', `/launches/${asked.id}/finish`, { ok: true }, 200);
  await call('POST', '/threads/report', { threads: [{ task_id: task.id, thread_id: 'one', status: 'idle', status_since: new Date(Date.now() + 120_000).toISOString(), images: [{ url: 'https://example.com/a.png', alt: 'After' }] }] }, 200);
  [kept] = await store.listOvernight();
  assert.equal(kept.status, 'ready');
  assert.equal(kept.report.missing, null);
  assert.equal(kept.report.images.length, 1);
  assert.match(kept.report.text, /A button/);
  await untouched();
  const attention = await call('GET', '/attention?today=2027-01-01');
  assert.equal(attention.sections[0].key, 'overnight');
  assert.equal(attention.sections[0].items[0].overnight.id, kept.id);
  await call('POST', `/overnight/${kept.id}/pull-request`, {}, 200);
  assert.match((await claim()).options.text, /open a pull request/);
  await untouched();
});

test('overnight research keeps its answer in pm until you post it', async () => {
  const { store, call, claim, queue, untouched } = await setup();
  await queue({ action: 'research' });
  const launch = await claim();
  assert.equal(launch.action, 'research');
  await call('POST', `/launches/${launch.id}/finish`, { ok: true, output: { reply: 'Use the wide hero.' } }, 200);
  const [run] = await store.listOvernight();
  assert.deepEqual([run.status, run.report.text], ['ready', 'Use the wide hero.']);
  await untouched();
  const listed = await call('GET', '/overnight');
  assert.equal(listed.runs.length, 1);
  await call('DELETE', `/overnight/${run.id}`, undefined, 200);
  assert.equal((await call('GET', '/overnight')).runs.length, 0);
});

test('a snoozed task\'s run leaves Needs Me until the snooze ends', async () => {
  const { task, call, claim, queue } = await setup();
  await queue({ action: 'research' });
  await call('POST', `/launches/${(await claim()).id}/finish`, { ok: true, output: { reply: 'Use the wide hero.' } }, 200);
  const listed = async (today) => (await call('GET', `/attention?today=${today}`)).sections.map((section) => section.key);
  await call('PATCH', `/tasks/${task.id}`, { snooze: '2099-01-02' }, 200);
  assert.deepEqual(await listed('2099-01-01'), []);
  assert.deepEqual(await listed('2099-01-02'), ['overnight']);
});

test('a task made in pm works as usual overnight, without merging', async () => {
  const { store, queue, claim } = await setup({ source: 'pm' });
  const run = await queue({ action: 'coding' });
  assert.equal(run.held, false);
  const { options } = await claim();
  assert.match(options.prompt, /open a pull request/);
  assert.match(options.prompt, /Do not merge/);
  assert.equal((await store.getTask(run.task_id)).state, 'active');
});

const report = (call, task, extra) => call('POST', '/threads/report', { threads: [{ task_id: task.id, thread_id: 'one', link: 'https://t3.example.com/one', status: 'idle', status_since: new Date(Date.now() + 60_000).toISOString(), ...extra }] }, 200);

test('a run whose agent left a command running is ready in the morning', async (t) => {
  const { store, task, call, claim, queue } = await setup();
  await queue({ action: 'coding' });
  await call('POST', `/launches/${(await claim()).id}/finish`, { ok: true, url: 'https://t3.example.com/threads/env/one' }, 200);
  await report(call, task, { status: 'working', reason: 'process', review: '## Review\nScreens changed: no\nChanged:\n- The query' });
  let [run] = await store.listOvernight();
  assert.deepEqual([run.status, run.report.text.includes('The query')], ['running', true]);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 36 * 3_600_000 });
  await claim();
  await call('POST', '/overnight', { task_id: task.id, action: 'coding', zone }, 409);
  await store.updateOvernight(run.id, { run_at: new Date().toISOString() });
  const overnight = createOvernight({ store, start: async () => assert.fail('nothing is queued'), message: async () => {}, agentOnline: async () => true, now: () => Date.now() });
  await overnight.tick();
  [run] = await store.listOvernight();
  assert.deepEqual([run.status, run.report.missing], ['ready', null]);
});

test('a held follow-up on an open pull request warns only of a new one, and pushes to it', async () => {
  const { store, task, call, claim, queue } = await setup();
  const pr = 'https://github.com/acme/site/pull/1';
  await store.saveThreads([{ task_id: task.id, thread_id: 'one', link: 'https://t3.example.com/one', status: 'idle', pr_url: pr, pr_state: 'open' }]);
  await queue({ action: 'coding' });
  await call('POST', `/launches/${(await claim()).id}/finish`, { ok: true }, 200);
  await report(call, task, { pr_url: pr, pr_state: 'open', review: '## Review\nScreens changed: no\nChanged:\n- A fix' });
  const [run] = await store.listOvernight();
  assert.deepEqual([run.status, run.report.pushed, run.report.pr], ['ready', undefined, pr]);
  await call('POST', `/overnight/${run.id}/pull-request`, {}, 200);
  assert.match((await claim()).options.text, /Push the branch to its pull request/);
});

test('cancelling a run the Mac has not taken yet does not start it', async () => {
  const { call, claim, queue } = await setup();
  const run = await queue({ action: 'coding' });
  await call('DELETE', `/overnight/${run.id}`, undefined, 200);
  assert.equal(await claim(), null);
});
