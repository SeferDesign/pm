import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMergeRetries } from '../src/merge-retries.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('a task that could not be finished after its merge is tried again until it is, and says so once', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.upsertTask({ client_id: 1, source: 'github', scope: 'github:acme/site', external_id: 'acme/site#7', title: 'Fix', state: 'open', status: 'open', kind: 'issue', seen_at: 'a' });
  let time = 0;
  let down = true;
  const runs = [];
  const merges = createMergeRetries({ store, now: () => time, log: { error() {} }, run: async (kind, task) => { runs.push(kind); if (down) throw new Error('GitHub is down'); await store.updateTask(task.id, { state: 'done' }); } });
  await merges.failed('finish', await store.getTask(1), new Error('GitHub is down'));
  await merges.retry();
  assert.equal(runs.length, 0, 'not at once');
  time += 11 * 60 * 1000;
  await merges.retry();
  down = false;
  time += 11 * 60 * 1000;
  await merges.retry();
  time += 11 * 60 * 1000;
  await merges.retry();
  assert.deepEqual(runs, ['finish', 'finish']);
  assert.equal(store.notifications.length, 1);
});
