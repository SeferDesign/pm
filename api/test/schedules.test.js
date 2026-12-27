import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { nextDue, repeatLabel, untick } from '../src/schedules.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { MemoryStore } from '../test-support/memory-store.js';

const today = dayOf(Date.now(), 'UTC');

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', task_key: 'SITE', repos: ['/repos/site'] });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, fetch: async () => { throw new Error('a task in pm must not call out'); } });
  const call = async (method, url, payload, status) => {
    const reply = await inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t' }, ...(payload && { payload }) });
    if (status) assert.equal(reply.statusCode, status, reply.body);
    return reply.json();
  };
  const make = (extra, status = 201) => call('POST', '/tasks', { project: 'site', title: 'Report', destination: { source: 'pm', kind: 'project', id: '1' }, ...extra }, status);
  const online = () => store.setSetting('agent_seen_at', new Date().toISOString());
  return { store, app, call, make, online };
}

const weekly = { every: 1, unit: 'week' };

test('the next date of a series: after today on a fixed calendar, from the day it was finished otherwise, and a month keeps its day', () => {
  assert.equal(nextDue({ every: 1, unit: 'week', from: 'due' }, '2026-12-07', '2026-12-07'), '2026-12-14');
  // Finished two and a half weeks late: the missed Mondays are skipped.
  assert.equal(nextDue({ every: 1, unit: 'week', from: 'due' }, '2026-12-07', '2026-12-24'), '2026-12-28');
  assert.equal(nextDue({ every: 3, unit: 'week', from: 'done' }, '2026-12-07', '2026-12-24'), '2027-01-14');
  assert.equal(nextDue({ every: 1, unit: 'month', from: 'due', day: 31 }, '2027-01-31', '2027-01-31'), '2027-02-28');
  assert.equal(nextDue({ every: 1, unit: 'month', from: 'due', day: 31 }, '2027-02-28', '2027-02-28'), '2027-03-31');
  assert.equal(nextDue({ every: 1, unit: 'weekday', from: 'due' }, '2026-12-25', '2026-12-25'), '2026-12-28');
  assert.equal(repeatLabel({ every: 2, unit: 'week', from: 'due' }, '2026-12-28'), 'Every 2 weeks on Monday');
  assert.equal(repeatLabel({ every: 1, unit: 'month', from: 'due', day: 22 }, '2026-12-22'), 'Monthly on the 22nd');
  assert.equal(repeatLabel({ every: 1, unit: 'week', from: 'done' }, '2026-12-22'), "1 week after it's done");
  assert.equal(untick('- [x] one\n- [ ] two\n1. [X] three'), '- [ ] one\n- [ ] two\n1. [ ] three');
});

test('finishing or dropping a repeating task makes the next one, once, and it stays out of the lists until its day', async () => {
  const { store, app, call, make } = await setup();
  const first = await make({ due_date: today, body: '- [x] send', priority: 'high', schedule: { repeat: weekly, zone: 'UTC' } });
  assert.deepEqual([first.recurring, first.show_on], [true, null]);
  await store.updateTask(first.id, { labels: ['ops'], estimate_minutes: 30 });
  const done = await call('PATCH', `/tasks/${first.id}`, { status: 'done' }, 200);
  assert.match(done.message, /Next: SITE-2/);
  const next = await store.getTaskByExternalId('pm', 'SITE-2');
  assert.deepEqual([next.due_date, next.show_on, next.state, next.body, next.priority, next.estimate_minutes, next.recurring], [addDays(today, 7), addDays(today, 7), 'open', '- [ ] send', 'High', 30, true]);
  assert.deepEqual(next.labels, ['ops']);
  // Reopened and finished again, the first makes nothing more.
  await call('PATCH', `/tasks/${first.id}`, { status: 'open' }, 200);
  await call('PATCH', `/tasks/${first.id}`, { status: 'done' }, 200);
  await app.scheduler.tick();
  assert.equal(store.tasks.length, 2);
  assert.deepEqual(await call('GET', '/tasks'), []);
  assert.equal((await call('GET', '/tasks?q=Report')).length, 1);
  assert.equal((await call('GET', '/tasks?scheduled=true')).length, 1);
  // Dropped, it skips to the one after.
  await call('PATCH', `/tasks/${next.id}`, { status: 'dropped' }, 200);
  assert.equal((await store.getTaskByExternalId('pm', 'SITE-3')).due_date, addDays(today, 14));
});

test('a series shows when asked: at once, or days before; turning repeat off ends it', async () => {
  const { store, call, make } = await setup();
  const at = addDays(today, 10);
  assert.equal((await make({ due_date: at, schedule: { repeat: weekly, show_days: null, zone: 'UTC' } })).show_on, null);
  const early = await make({ due_date: at, schedule: { repeat: weekly, show_days: 3, zone: 'UTC' } });
  assert.equal(early.show_on, addDays(at, -3));
  await call('PATCH', `/tasks/${early.id}`, { due_date: null }, 409);
  const off = await call('PUT', `/tasks/${early.id}/schedule`, {}, 200);
  assert.deepEqual([off.schedule, off.recurring, off.show_on], [null, false, null]);
  await call('PATCH', `/tasks/${early.id}`, { status: 'done' }, 200);
  assert.equal(store.tasks.length, 2);
});

test('a scheduled agent starts once, when its time has come and pm agent is there, and a repeating one waits for the last to be finished', async () => {
  const { store, app, call, make, online } = await setup();
  const agent = { type: 'coding', time: '00:00', open_pr: true };
  const later = await make({ due_date: addDays(today, 2), schedule: { agent, zone: 'UTC' } });
  const due = await make({ due_date: today, schedule: { repeat: { every: 1, unit: 'day' }, agent, zone: 'UTC' } });
  assert.equal(due.open_pr, true);
  await app.scheduler.tick();
  assert.equal(store.launches.length, 0, 'held while pm agent is away');
  await online();
  await app.scheduler.tick();
  await app.scheduler.tick();
  assert.deepEqual(store.launches.map((launch) => launch.task_id), [due.id]);
  assert.equal((await store.getTask(later.id)).state, 'open');
  // Unfinished, tomorrow brings no second task and no second run.
  assert.equal(store.tasks.length, 2);
  await call('PATCH', `/tasks/${due.id}`, { status: 'done' }, 200);
  await app.scheduler.tick();
  assert.equal(store.tasks.length, 3);
  assert.equal(store.launches.length, 1, 'the next one is not due until tomorrow');
});

test('a scheduled agent does not start for a done project', async () => {
  const { store, app, make, online } = await setup();
  await make({ due_date: today, schedule: { agent: { type: 'coding', time: '00:00' }, zone: 'UTC' } });
  await store.updateProject(1, { status: 'done' });
  online();
  await app.scheduler.tick();
  assert.equal(store.launches.length, 0);
});

test('what cannot be kept is refused before a task is made', async () => {
  const { store, make } = await setup();
  await make({ schedule: { agent: { type: 'coding' } } }, 409);
  await make({ schedule: { repeat: { unit: 'fortnight' } } }, 400);
  await make({ due_date: today, schedule: { agent: { type: 'coding', repo: '/elsewhere' } } }, 400);
  assert.equal(store.tasks.length, 0);
});

test('merging its pull request finishes a repeating agent task and makes the next', async () => {
  const { store, call, make } = await setup();
  const task = await make({ due_date: today, schedule: { repeat: weekly, agent: { type: 'coding', time: '23:59' }, zone: 'UTC' } });
  await call('POST', '/threads/report', { threads: [{ task_id: task.id, thread_id: 'a', status: 'idle', pr_url: 'https://github.com/acme/site/pull/1', pr_state: 'merged' }] }, 200);
  assert.equal((await store.getTask(task.id)).state, 'done');
  assert.equal(store.tasks.length, 2);
});

test('a timed coding agent on a task from another source is not told to merge', async () => {
  const { store, app, call, online } = await setup();
  await store.updateProject(1, { auto_merge: true });
  await store.upsertTask({ client_id: 1, project_id: 1, source: 'github', scope: 'github:acme/site', external_id: 'acme/site#7', title: 'Fix', state: 'open', status: 'open', kind: 'issue', due_date: today, auto_merge: true, seen_at: 'a' });
  await call('PUT', '/tasks/1/schedule', { agent: { type: 'coding', time: '00:00' }, zone: 'UTC' }, 200);
  await online();
  await app.scheduler.tick();
  assert.equal(store.launches.length, 1);
  assert.doesNotMatch(store.launches[0].options.prompt, /merge/i);
});
