import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayTimeline } from '../src/day-timeline.js';
import { MemoryStore } from '../test-support/memory-store.js';

const day = '2026-12-14';
const now = Date.parse('2026-12-14T21:00:00Z');

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme', color: '#123456' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const task = await store.upsertTask({ client_id: client.id, project_id: 1, source: 'pm', scope: 's', external_id: 'a', kind: 'task', title: 'Move appointments', state: 'open', status: 'open', seen_at: 'z' });
  return { store, task };
}

test('a thread is a bar from when it started working to when it stopped, and one still working has no end', async () => {
  const { store, task } = await setup();
  const span = (threadId, working, at) => store.recordSpan({ taskId: task.id, threadId, working, at });
  await span('one', true, '2026-12-14T16:00:00.000Z');
  await span('one', true, '2026-12-14T16:05:00.000Z');
  await span('one', false, '2026-12-14T16:30:00.000Z');
  await span('two', true, '2026-12-14T20:00:00.000Z');
  await store.saveThreads([{ task_id: task.id, thread_id: 'one', link: null, status: 'needs_you', pending_requests: 0 }]);
  const found = await dayTimeline({ store }, { day, now });
  assert.deepEqual(found.ai.map((item) => [item.state, item.start.slice(11), item.end?.slice(11) ?? null, item.title]), [
    ['waiting', found.ai[0].start.slice(11), found.ai[0].end.slice(11), 'Move appointments'],
    ['running', found.ai[1].start.slice(11), null, 'Move appointments']
  ]);
  assert.equal(found.ai.length, 2);
  assert.deepEqual((await dayTimeline({ store }, { day: '2026-12-13', now })).ai, []);
});

test('a late follow-up is on today, and the Tonight queue is only there', async () => {
  const { store, task } = await setup();
  await store.updateTask(task.id, { hold: 'waiting', hold_note: 'Jamie', follow_up_on: '2026-12-10' });
  await store.createOvernight({ task_id: task.id, action: 'research', zone: 'UTC', held: false, run_at: '2026-12-15T04:00:00.000Z' });
  const today = await dayTimeline({ store }, { day, now });
  assert.deepEqual(today.others.map((item) => [item.who, item.late]), [['Jamie', true]]);
  assert.equal(today.tonight.length, 1);
  const tomorrow = await dayTimeline({ store }, { day: '2026-12-15', now });
  assert.deepEqual([tomorrow.others.length, tomorrow.tonight.length, tomorrow.now], [0, 0, null]);
});

test('disconnecting a working thread ends its bar', async () => {
  const { store, task } = await setup();
  const thread = await store.addThread(task.id, { thread_id: 'one' });
  await store.recordSpan({ taskId: task.id, threadId: 'one', working: true, at: '2026-12-14T16:00:00.000Z' });
  await store.removeThread(task.id, thread.id);
  assert.notEqual((await store.listSpans({ from: '2026-12-14T00:00:00.000Z', to: '2026-12-15T00:00:00.000Z' }))[0].ended_at, null);
});
