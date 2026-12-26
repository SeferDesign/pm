import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { seedDemo } from '../src/demo-data.js';
import { MemoryStore } from '../test-support/memory-store.js';

const token = 'test-token';
const auth = { authorization: `Bearer ${token}` };

test('the demo data fills an empty pm with clients, projects, tasks and notes, once', async () => {
  const store = new MemoryStore();
  const made = await seedDemo(store, { today: '2026-12-18' });
  assert.deepEqual(made, { clients: 3, projects: 7, tasks: 30, notes: 3 });
  assert.equal(await seedDemo(store), null, 'a pm that has clients is left alone');
  assert.equal((await store.listClients({ status: 'all' })).length, 3);
  assert.equal((await store.listAccounts()).filter((account) => account.status === 'needs_reconnect').length, 1, 'one account to reconnect');
  assert.equal((await store.listSyncRuns()).length, 4);
});

test('its days count from today, and it reaches the screens that matter', async () => {
  const store = new MemoryStore();
  await seedDemo(store, { today: '2026-12-18' });
  const app = createApp({ store, apiAccessToken: token, sync: async () => ({}) });
  const get = async (url) => (await inject(app, { url, headers: auth })).json();
  const tasks = await get('/v1/tasks?state=open&limit=200');
  const due = (task) => task.due_date;
  assert.ok(tasks.some((task) => due(task) < '2026-12-18'), 'something is overdue');
  assert.ok(tasks.some((task) => due(task) === '2026-12-18'), 'something is due today');
  assert.ok(tasks.some((task) => due(task) > '2026-12-18'), 'something is coming up');
  assert.deepEqual([...new Set(tasks.map((task) => task.source))].sort(), ['clickup', 'github', 'linear', 'pm']);
  const sleeping = (await get('/v1/overview')).active.filter((task) => task.snoozed);
  assert.equal(sleeping.length, 3, 'a few tasks in progress are snoozed, for the In Progress page\'s Sleeping group');
  const needsMe = await get('/v1/attention?today=2026-12-18');
  const answered = needsMe.sections.find((section) => section.key === 'responses');
  assert.deepEqual(answered?.items.map((item) => item.task.external_id), ['INT-1'], 'an answer from the AI waits to be read');
  assert.ok(JSON.stringify(needsMe).includes('Checkout fails when a discount code has a space'), 'a task assigned to you shows under Needs Me');
});
