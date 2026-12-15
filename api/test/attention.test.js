import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { needsAttention } from '../src/holds.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open' };
  const add = async (external_id, extra = {}) => (await store.upsertTask({ ...base, external_id, title: external_id, ...extra })).id;
  await add('LATE', { due_date: '2026-12-10' });
  await add('LATEST', { due_date: '2026-12-01' });
  await add('PLANNED-LATE', { due_date: '2026-12-20', planned_for: '2026-12-12' });
  await add('TODAY', { due_date: '2026-12-14' });
  await add('SOON', { due_date: '2026-12-20' });
  await add('NO-DATE');
  await add('REVIEW', { status: 'In Review' });
  await add('MARKED', { hold: 'in_review', hold_status: 'Todo' });
  await add('REVIEW-AND-LATE', { status: 'In Review', due_date: '2026-12-05' });
  await add('WAITING-LATE', { hold: 'waiting', hold_status: 'Todo', due_date: '2026-12-01', follow_up_on: '2026-12-20' });
  await add('DONE-LATE', { state: 'done', due_date: '2026-12-01' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  return (url) => inject(app, { method: 'GET', url: `/v1${url}`, headers: auth });
}

test('what needs attention is open tasks that are overdue or in review, the longest overdue first', async () => {
  const get = await setup();
  const found = (await get('/tasks?attention=true&today=2026-12-14')).json();
  assert.deepEqual(found.map((task) => task.external_id), ['LATEST', 'REVIEW-AND-LATE', 'LATE', 'PLANNED-LATE', 'REVIEW', 'MARKED']);
  assert.equal((await get('/tasks?attention=true&today=2026-12-14&limit=1')).json().length, 1);
  // A day later, what was due today is overdue.
  assert.ok((await get('/tasks?attention=true&today=2026-12-15')).json().some((task) => task.external_id === 'TODAY'));
  // Nothing is overdue or in review: an empty list, which is what hides the sidebar's item.
  assert.equal((await get('/tasks?attention=true&today=2026-11-01&state=all')).json().filter((task) => task.hold !== 'in_review').length, 0);
});

test('attention needs the day it is today', async () => {
  const get = await setup();
  assert.equal((await get('/tasks?attention=true')).statusCode, 400);
  assert.equal((await get('/tasks?attention=true&today=soon')).statusCode, 400);
});

test('a waiting task is never overdue, and a finished one needs nothing', () => {
  assert.equal(needsAttention({ state: 'open', hold: 'waiting', due_date: '2026-12-01', follow_up_on: '2026-12-20' }, '2026-12-14'), false);
  assert.equal(needsAttention({ state: 'open', hold: 'waiting', follow_up_on: '2026-12-10' }, '2026-12-14'), false);
  assert.equal(needsAttention({ state: 'done', hold: null, due_date: '2026-12-01' }, '2026-12-14'), false);
  assert.equal(needsAttention({ state: 'active', hold: 'in_review' }, '2026-12-14'), true);
});
