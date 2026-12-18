import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkPullRequests, matchPullRequests, referencesIn } from '../src/links.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('references are found in titles and descriptions', () => {
  const found = referencesIn('Fix login\n\nCU-86bd8kgme and SDC-2, also fixes #12 (not acme/other#9)');
  assert.deepEqual([[...found.clickup], [...found.linear], [...found.github]], [['86bd8kgme'], ['SDC-2'], ['12']]);
});

test('a pull request goes with the task it names; unclear ones stay on their own', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const other = await store.createClient({ slug: 'other', name: 'Other' });
  const base = { project_id: null, scope: 's', seen_at: 'z', status: 'x', state: 'open' };
  await store.upsertTask({ ...base, client_id: client.id, source: 'clickup', external_id: '86bd8kgme', title: 'Copy changes', kind: 'task' });
  await store.upsertTask({ ...base, client_id: client.id, source: 'linear', external_id: 'SDC-2', title: 'Search', kind: 'issue' });
  await store.upsertTask({ ...base, client_id: client.id, source: 'github', external_id: 'acme/app#12', title: 'Bug', kind: 'issue' });
  await store.upsertTask({ ...base, client_id: other.id, source: 'linear', external_id: 'SDC-9', title: 'Elsewhere', kind: 'issue' });
  const pr = (number, title, body = '') => store.upsertTask({ ...base, client_id: client.id, source: 'github', external_id: `acme/app#${number}`, title, body, kind: 'pr', state: 'active' });
  await pr(20, 'CU-86bd8kgme: new copy');
  await pr(21, 'Search work', 'Closes SDC-2');
  await pr(22, 'Fix the bug', 'Fixes #12');
  await pr(23, 'Unrelated cleanup');
  await pr(24, 'Mentions another client\'s issue SDC-9');
  const changed = await linkPullRequests(store);
  const keyOf = (number) => store.tasks.find((task) => task.external_id === `acme/app#${number}`).closes_key ?? null;
  const titleOf = (key) => (key ? [...store.tasks].find((task) => store.decorate(task).external_key === key).title : null);
  assert.deepEqual([20, 21, 22, 23, 24].map((number) => titleOf(keyOf(number))), ['Copy changes', 'Search', 'Bug', null, null]);
  assert.equal(changed, 3);
  assert.equal(await linkPullRequests(store), 0);

  // The task shows it, and the pull request is not listed as a second task.
  const search = store.decorate(store.tasks.find((task) => task.external_id === 'SDC-2'));
  assert.deepEqual([search.pr_count, search.pr_url], [1, null]);
  const listed = (await store.listTasks({})).map((task) => task.external_id);
  assert.deepEqual(listed.filter((id) => id.startsWith('acme/app#2')), ['acme/app#23', 'acme/app#24']);
  assert.equal((await store.listTasks({ linkedPullRequests: true })).length, 9);
});

test('matching ignores closed tasks and prefers ClickUp and Linear references to an issue number', () => {
  const task = (id, props) => ({ id, client_id: 1, state: 'open', kind: 'task', body: '', ...props });
  const tasks = [
    task(1, { source: 'github', external_id: 'a/b#5', external_key: 'issue5', kind: 'issue', title: 'Issue' }),
    task(2, { source: 'linear', external_id: 'ENG-1', external_key: 'eng1', kind: 'issue', title: 'Linear' }),
    task(3, { source: 'linear', external_id: 'ENG-2', external_key: 'eng2', kind: 'issue', title: 'Done', state: 'done' }),
    task(10, { source: 'github', external_id: 'a/b#9', external_key: 'pr9', kind: 'pr', title: 'ENG-1 and #5' }),
    task(11, { source: 'github', external_id: 'a/b#10', external_key: 'pr10', kind: 'pr', title: 'ENG-2' })
  ];
  const matches = matchPullRequests(tasks);
  assert.deepEqual([matches.get(10), matches.get(11)], ['eng1', null]);
});

test('the agent reports what it sees of a task\'s threads, and tasks show it', async () => {
  const { default: inject } = await import('light-my-request');
  const { createApp } = await import('../src/app.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, project_id: null, source: 'linear', scope: 's', seen_at: 'z', state: 'open', status: 'x', external_id: 'ENG-1', title: 'Fix', kind: 'issue' });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const auth = { authorization: 'Bearer t' };
  await store.createLaunch({ taskId: 1, action: 't3', title: 'Fix' });
  store.launches[0].status = 'done';
  store.launches[0].result_url = 'https://app.t3.codes/threads/env/mcp%3Athread-1';
  const watch = (await inject(app, { url: '/v1/threads/watch', headers: auth })).json();
  assert.deepEqual(watch, [{ task_id: 1, link: 'https://app.t3.codes/threads/env/mcp%3Athread-1', thread_id: 'mcp:thread-1', settled: false }]);
  const saved = await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [
    { task_id: 1, thread_id: 'mcp:thread-1', link: watch[0].link, status: 'needs_you', pending_requests: 1, pr_url: 'https://github.com/a/b/pull/3' },
    { task_id: 99, thread_id: 'ghost', status: 'working' }
  ] } });
  assert.equal(saved.json().saved, 1);
  // Since when a thread is as it is, and why, are kept; anything else is dropped.
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'mcp:thread-1', link: watch[0].link, status: 'working', reason: 'process', status_since: '2026-12-15T14:56:56.276Z' }] } });
  const busy = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  assert.deepEqual([busy.thread_status, busy.thread_reason, busy.thread_since], ['working', 'process', '2026-12-15T14:56:56Z']);
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'mcp:thread-1', link: watch[0].link, status: 'working', reason: 'watch', status_since: '2026-12-15T14:56:56.276Z' }] } });
  assert.equal((await inject(app, { url: '/v1/tasks/1', headers: auth })).json().thread_reason, 'watch');
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'mcp:thread-1', link: watch[0].link, status: 'idle', reason: 'bogus', status_since: 'yesterday' }] } });
  const odd = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  assert.deepEqual([odd.thread_reason, odd.thread_since], [null, null]);
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'mcp:thread-1', link: watch[0].link, status: 'needs_you', pending_requests: 1, pr_url: 'https://github.com/a/b/pull/3' }] } });
  const task = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  assert.deepEqual([task.thread_status, task.thread_link, task.thread_states.length], ['needs_you', watch[0].link, 1]);
  const overview = (await inject(app, { url: '/v1/overview', headers: auth })).json();
  assert.deepEqual(overview.agents.map((item) => item.external_id), ['ENG-1']);
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'mcp:thread-1', link: watch[0].link, status: 'settled' }] } });
  assert.equal((await inject(app, { url: '/v1/tasks/1', headers: auth })).json().thread_status, null);
});

test('every pull request a thread opened is kept and offered with the task, a report without any leaving them as they were', async () => {
  const { default: inject } = await import('light-my-request');
  const { createApp } = await import('../src/app.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, project_id: null, source: 'linear', scope: 's', seen_at: 'z', state: 'open', status: 'x', external_id: 'ENG-1', title: 'Fix', kind: 'issue' });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const auth = { authorization: 'Bearer t' };
  const report = (extra) => inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'th', link: 'https://app.t3.codes/threads/env/th', status: 'idle', pr_url: 'https://github.com/acme/site/pull/14', pr_state: 'open', ...extra }] } });
  const pulls = async () => (await inject(app, { url: '/v1/tasks/1', headers: auth })).json().thread_states[0].pulls;
  await report({ pulls: [{ url: 'https://github.com/acme/site/pull/14', state: 'OPEN' }, { url: 'https://github.com/acme/site/pull/9', state: 'merged' }, { url: 'https://github.com/acme/site/pull/9', state: 'closed' }, { url: 'javascript:alert(1)', state: 'open' }, { url: 'https://github.com/acme/site/pull/2', state: 'odd' }] });
  assert.deepEqual(await pulls(), [{ url: 'https://github.com/acme/site/pull/14', state: 'open' }, { url: 'https://github.com/acme/site/pull/9', state: 'merged' }, { url: 'https://github.com/acme/site/pull/2', state: 'open' }]);
  await report({});
  assert.equal((await pulls()).length, 3);
});

test('a thread T3 spawned off one pm follows is followed for the same task, with the thread it came from', async () => {
  const { default: inject } = await import('light-my-request');
  const { createApp } = await import('../src/app.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: client.id, project_id: null, source: 'linear', scope: 's', seen_at: 'z', state: 'open', status: 'x', external_id: 'ENG-1', title: 'Fix', kind: 'issue' });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const auth = { authorization: 'Bearer t' };
  await store.createLaunch({ taskId: 1, action: 't3', title: 'Fix' });
  store.launches[0].status = 'done';
  store.launches[0].result_url = 'https://app.t3.codes/threads/env/mcp%3Athread-1';
  const report = (threads) => inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads } });
  await report([
    { task_id: 1, thread_id: 'mcp:thread-1', link: 'https://app.t3.codes/threads/env/mcp%3Athread-1', status: 'idle' },
    { task_id: 1, thread_id: 'fork-1', link: 'https://app.t3.codes/threads/env/fork-1', title: 'Fork', status: 'working', pr_url: 'https://github.com/a/b/pull/7', pr_state: 'open', parent_thread_id: 'mcp:thread-1' }
  ]);
  // The spawned thread is watched from then on, and its pull request is the task's.
  const watch = (await inject(app, { url: '/v1/threads/watch', headers: auth })).json();
  assert.deepEqual(watch.map((item) => item.thread_id).sort(), ['fork-1', 'mcp:thread-1']);
  const task = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  assert.deepEqual(task.thread_states.map((thread) => [thread.thread_id, thread.parent_thread_id]).sort(), [['fork-1', 'mcp:thread-1'], ['mcp:thread-1', null]]);
  // A later report that does not say where it came from keeps it.
  await report([{ task_id: 1, thread_id: 'fork-1', link: 'https://app.t3.codes/threads/env/fork-1', status: 'idle', pr_url: 'https://github.com/a/b/pull/7', pr_state: 'open' }]);
  const again = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  assert.equal(again.thread_states.find((thread) => thread.thread_id === 'fork-1').parent_thread_id, 'mcp:thread-1');
});

test('standing instructions go into the prompt, and a launch can carry an edited prompt and a model', async () => {
  const { default: inject } = await import('light-my-request');
  const { createApp } = await import('../src/app.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme', instructions: 'Use pnpm.' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', repos: ['/Users/me/app'], instructions: 'Run the tests first.', agent_provider: 'claudeAgent', agent_model: 'claude-opus-5-5' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source: 'linear', scope: 's', seen_at: 'z', state: 'open', status: 'x', external_id: 'ENG-1', title: 'Fix', kind: 'issue' });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const auth = { authorization: 'Bearer t' };
  const task = (await inject(app, { url: '/v1/tasks/1', headers: auth })).json();
  assert.match(task.prompt, /## Instructions\n\nUse pnpm\.\n\nRun the tests first\./);
  const launched = await inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { task_id: 1, action: 't3', prompt: 'Do exactly this.', model: 'claude-sonnet-5-5', provider: 'claudeAgent' } });
  assert.equal(launched.statusCode, 201);
  await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } });
  assert.deepEqual(store.launches[0].options, { prompt: 'Do exactly this.', provider: 'claudeAgent', model: 'claude-sonnet-5-5', branch: 'eng-1-fix', branch_root: 'eng-1-fix' });
  const bare = await inject(app, { method: 'POST', url: '/v1/launches', headers: auth, payload: { task_id: 1, action: 'editor' } });
  assert.deepEqual(bare.json().launch.options, { editor: 'zed' });
});
