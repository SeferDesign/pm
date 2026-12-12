import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { outcomeOf, presentRun, statistics } from '../src/agent-runs.js';
import { MemoryStore } from '../test-support/memory-store.js';

const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };

const launch = (extra) => presentRun({ id: 1, task_id: 1, action: 't3', status: 'done', created_at: '2026-12-01T00:00:00.000Z', result_url: 'https://t3/thread/a', options: null, ...extra });

test('a run ends as its pull request did, or as its thread stands, and says when it is not known', () => {
  assert.equal(launch({ thread_row_status: 'settled', pr_url: 'u', pr_state: 'merged' }).outcome, 'merged');
  assert.equal(launch({ thread_row_status: 'settled', pr_url: 'u', pr_state: 'closed' }).outcome, 'closed');
  assert.equal(launch({ thread_row_status: 'idle', pr_url: 'u', pr_state: 'open' }).outcome, 'pr_open');
  assert.equal(launch({ thread_row_status: 'needs_you' }).outcome, 'needs_you');
  assert.equal(launch({ thread_row_status: 'working' }).outcome, 'working');
  assert.equal(launch({ thread_row_status: 'settled' }).outcome, 'no_pr');
  assert.equal(launch({ thread_row_status: null }).outcome, 'unknown');
  assert.equal(launch({ action: 'claude' }).outcome, 'unknown');
  assert.equal(launch({ status: 'failed' }).outcome, 'failed');
  assert.equal(launch({ status: 'expired' }).outcome, 'failed');
  assert.equal(launch({ status: 'queued', created_at: new Date().toISOString() }).outcome, 'starting');
  assert.equal(launch({ status: 'queued', created_at: new Date(Date.now() - 3_600_000).toISOString() }).outcome, 'failed');
  assert.equal(outcomeOf({ status: 'done', thread: { status: 'idle', pr_url: null, pr_state: null } }), 'open');
});

test('a run says which app and model, and what kind it was', () => {
  const run = launch({ options: { model: 'gpt-5', provider: 'codex', followup: 'fix_ci' } });
  assert.deepEqual([run.app, run.model, run.provider, run.kind], ['t3', 'gpt-5', 'codex', 'fix_ci']);
  assert.equal(launch({ options: { new_thread: true } }).kind, 'new_thread');
  assert.equal(launch({}).kind, 'start');
  assert.equal(launch({ message: 'Opened the T3 thread already working on this (Fix footer, eng-1)' }).kind, 'reopened');
});

test('statistics count runs by app, model and kind and how many were merged', () => {
  const runs = [
    launch({ id: 1, thread_row_status: 'settled', pr_url: 'u', pr_state: 'merged', options: { model: 'a' } }),
    launch({ id: 2, thread_row_status: 'settled', pr_url: 'u', pr_state: 'closed', options: { model: 'a' } }),
    launch({ id: 3, action: 'claude' }),
    launch({ id: 4, status: 'failed', options: { model: 'b' } })
  ];
  const stats = statistics(runs, { days: 30 });
  assert.deepEqual([stats.days, stats.runs, stats.followed, stats.merged], [30, 4, 3, 1]);
  assert.deepEqual(stats.by_app.map((row) => [row.app, row.runs, row.merged]), [['t3', 3, 1], ['claude', 1, 0]]);
  assert.deepEqual(stats.by_model.map((row) => [row.id, row.runs]), [['t3/a', 2], ['claude/default', 1], ['t3/b', 1]]);
});

test('GET /tasks/:id/runs and /agent-runs give the history and the numbers', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: token, sync: async () => ({}) });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 's', external_id: 'a/b#1', title: 'Fix', state: 'open', status: 'open', kind: 'issue', seen_at: 'a' });
  const one = await store.createLaunch({ taskId: 1, projectId: project.id, action: 't3', title: 'Fix', options: { model: 'm' } });
  one.status = 'done';
  one.result_url = 'https://t3/thread/abc';
  await store.saveThreads([{ task_id: 1, thread_id: 'abc', link: 'https://t3/thread/abc', status: 'settled', pr_url: 'https://github.com/a/b/pull/2', pr_state: 'merged' }]);
  await store.createLaunch({ taskId: 1, projectId: project.id, action: 'rex', title: 'Fix' });
  assert.equal((await inject(app, { url: '/v1/tasks/1/runs' })).statusCode, 401);
  const runs = (await inject(app, { url: '/v1/tasks/1/runs', headers: auth })).json();
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0].app, runs[0].model, runs[0].outcome, runs[0].thread.pr_url], ['t3', 'm', 'merged', 'https://github.com/a/b/pull/2']);
  assert.equal((await inject(app, { url: '/v1/tasks/99/runs', headers: auth })).statusCode, 404);
  const stats = (await inject(app, { url: '/v1/agent-runs?days=7', headers: auth })).json();
  assert.deepEqual([stats.days, stats.runs, stats.merged, stats.recent.length], [7, 1, 1, 1]);
  assert.equal((await inject(app, { url: '/v1/agent-runs?days=9999', headers: auth })).json().days, 365);
});
