import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendAhead, taskRecommendation } from '../lib/decision-recommendation.js';

const task = { id: 7, source: 'pm', kind: 'issue', state: 'open', title: 'Send the logo', project_repos: [] };
const item = (id) => ({ kind: 'task', key: `task-${id}`, section: 'overdue', reason: 'Overdue', task: { ...task, id } });

/** A fetcher that answers as the API does, counting what it was asked for. `ai` off answers that nothing was asked. */
function fake({ ai = true } = {}) {
  const calls = [];
  const fetcher = async (path, options) => {
    calls.push(options?.method === 'POST' ? `POST ${options.body.task_id}` : path);
    if (path === '/recommendations') return ai ? { id: 1, status: 'done', choice: 'Snooze', reason: 'Later.' } : { id: null, status: 'done', choice: null };
    return { thread_states: [] };
  };
  return { calls, fetcher };
}

test('a card with no question asks about its actions, once the task is read', () => {
  assert.equal(taskRecommendation(item(1), task, null).request, null);
  assert.deepEqual(taskRecommendation(item(1), task, { asking: [] }).request.choices, ['Mark done', 'Snooze', 'Waiting…']);
});

test('everything in the queue is asked about ahead, and only once while it does not change', async () => {
  const { calls, fetcher } = fake();
  const items = [item(1), { kind: 'mention', key: 'm' }, item(2)];
  await recommendAhead(fetcher, items);
  assert.deepEqual(calls, ['/tasks/1', 'POST 1', '/tasks/2', 'POST 2']);
  await recommendAhead(fetcher, items);
  assert.equal(calls.length, 4);
});

test('it stops while the AI cannot be asked, and asks again later', async () => {
  const off = fake({ ai: false });
  await recommendAhead(off.fetcher, [item(3), item(4)]);
  assert.deepEqual(off.calls, ['/tasks/3', 'POST 3']);
  const on = fake();
  await recommendAhead(on.fetcher, [item(3)]);
  assert.deepEqual(on.calls, ['/tasks/3', 'POST 3']);
});
