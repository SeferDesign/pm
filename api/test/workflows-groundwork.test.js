import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { readDraft } from '../src/workflows/drafts.js';
import { clientOpenWork } from '../src/workflows/open-work.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const base = { source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open' };

async function setup() {
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const globex = await store.createClient({ slug: 'globex', name: 'Globex' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  await call('PATCH', '/planning/settings', { timezone: 'UTC', workdays: [0, 1, 2, 3, 4, 5, 6] });
  return { store, acme, globex, call };
}

test('a paused client holds no time: its tasks leave the capacity report and the plan', async () => {
  const { store, acme, globex, call } = await setup();
  const today = dayOf(Date.now(), 'UTC');
  const tomorrow = addDays(today, 1);
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Acme big', planned_for: tomorrow, estimate_minutes: 300 });
  await store.upsertTask({ ...base, client_id: globex.id, external_id: 'G-1', title: 'Globex big', planned_for: tomorrow, estimate_minutes: 300 });
  const range = `from=${today}&to=${addDays(today, 5)}`;
  assert.equal((await call('GET', `/capacity?${range}`)).json().warnings.length, 1);
  await store.updateClient(globex.id, { status: 'paused' });
  assert.equal((await call('GET', `/capacity?${range}`)).json().warnings.length, 0);
  // Still listed everywhere else: pausing hides nothing, it only stops planning the work.
  assert.deepEqual((await store.listTasks({ state: 'open' })).map((task) => task.title).sort(), ['Acme big', 'Globex big']);
  assert.deepEqual((await store.listTasks({ state: 'open', activeClients: true })).map((task) => task.title), ['Acme big']);
});

test('a batch sets or clears a due date, and refuses one that is not a day', async () => {
  const { store, acme, call } = await setup();
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'One' });
  assert.equal((await call('POST', '/tasks/batch', { ids: [1], action: 'due' })).statusCode, 400);
  assert.equal((await call('POST', '/tasks/batch', { ids: [1], action: 'due', due_date: 'soon' })).statusCode, 400);
  // Without a source account the write fails for that task only, as the other batch actions do.
  const answer = (await call('POST', '/tasks/batch', { ids: [1], action: 'due', due_date: '2030-01-04' })).json();
  assert.deepEqual([answer.total, answer.failed], [1, 1]);
});

test('a draft is read back once pm agent has answered, and only drafts can be read this way', async () => {
  const { store, call } = await setup();
  const launch = await store.createLaunch({ action: 'ai', title: 'Recap', options: { purpose: 'meeting-recap', draft: true, ref: 7, request: {} } });
  const waiting = (await call('GET', `/workflows/drafts/${launch.id}`)).json();
  assert.deepEqual([waiting.status, waiting.draft, waiting.ref], ['queued', null, 7]);
  await store.finishLaunch(launch.id, { ok: true, output: { subject: '  Notes from\nour call ', body: 'Thanks all.\r\n- One' } });
  const done = (await call('GET', `/workflows/drafts/${launch.id}`)).json();
  assert.deepEqual(done.draft, { subject: 'Notes from our call', body: 'Thanks all.\n- One' });
  assert.deepEqual(readDraft(null), { subject: '', body: '' });
  const other = await store.createLaunch({ action: 'ai', title: 'Tasks', options: { purpose: 'note-tasks' } });
  assert.equal((await call('GET', `/workflows/drafts/${other.id}`)).statusCode, 404);
  assert.equal((await call('GET', '/workflows/drafts/999')).statusCode, 404);
});

test('a client\'s open work is grouped so a task is in exactly one of open, waiting and in review', async () => {
  const { store, acme } = await setup();
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Plain', due_date: '2030-01-10' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-2', title: 'Waiting', hold: 'waiting', hold_note: 'Dana', follow_up_on: '2030-01-08' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-3', title: 'Review', hold: 'in_review' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-4', title: 'PR', kind: 'pr' });
  const work = await clientOpenWork(store, acme, { from: '2030-01-07', to: '2030-01-13' });
  assert.deepEqual([work.open, work.waiting, work.in_review].map((list) => list.map((task) => task.title)), [['Plain'], ['Waiting'], ['Review']]);
  assert.deepEqual(work.scheduled.map((task) => task.title), ['Waiting', 'Plain']);
  assert.equal(work.total, 3);
});

test('the overview carries what the workflows have to say', async () => {
  const { call } = await setup();
  // Each Workflow adds its own key (meeting follow-ups so far); a quiet account has counts of nothing.
  assert.deepEqual((await call('GET', '/overview')).json().workflows, { follow_ups: { count: 0, notes: [] }, paused: [] });
});
