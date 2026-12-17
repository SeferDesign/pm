import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { kickoffMarkdown, kickoffWeek } from '../src/planning/kickoff.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const base = { source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open' };
// 2030-06-10 is a Monday; the week is 10 to 16 June.
const MONDAY = '2030-06-10';

async function setup() {
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  await call('PATCH', '/planning/settings', { timezone: 'UTC' });
  return { store, acme, call };
}

test('the week looked at is this one on a weekday and the next on a weekend, or the one asked for', () => {
  assert.equal(kickoffWeek('2030-06-12'), MONDAY);
  assert.equal(kickoffWeek('2030-06-15'), '2030-06-17');
  assert.equal(kickoffWeek('2030-06-16'), '2030-06-17');
  assert.equal(kickoffWeek('2030-06-12', '2030-06-26'), '2030-06-24');
});

test('the week is laid out in what it holds, what is behind and what needs a decision', async () => {
  const { store, acme, call } = await setup();
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Due Wednesday', due_date: '2030-06-12' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-2', title: 'Late', due_date: '2030-06-03' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-3', title: 'Chase Dana', hold: 'waiting', hold_note: 'Dana', follow_up_on: '2030-06-11' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-4', title: 'Later chase', hold: 'waiting', hold_note: 'Sam', follow_up_on: '2030-06-30' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-5', title: 'Planned, no due date', planned_for: '2030-06-13' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-6', title: 'Backlog' });
  await store.upsertTask({ ...base, client_id: acme.id, source: 'github', external_id: 'a/b#1', title: 'GitHub issue, in progress', state: 'active' });
  const kickoff = (await call('GET', `/workflows/start-of-week?week=${MONDAY}`)).json();
  assert.deepEqual(kickoff.week, { start: MONDAY, end: '2030-06-16' });
  assert.equal(kickoff.days.length, 7);
  assert.deepEqual(kickoff.days.map((day) => day.working), [true, true, true, true, true, false, false]);
  assert.deepEqual(kickoff.due.map((task) => task.title), ['Due Wednesday']);
  assert.deepEqual(kickoff.days.find((day) => day.day === '2030-06-12').due, 1);
  assert.deepEqual(kickoff.follow_ups.map((task) => [task.title, task.why]), [['Chase Dana', 'follow_up']]);
  assert.deepEqual(kickoff.waiting.map((task) => task.title), ['Later chase']);
  // A plan says it matters this week; a GitHub issue has no due date to give.
  assert.deepEqual(kickoff.no_due_date.map((task) => task.title), ['Planned, no due date']);
  assert.equal(kickoff.plan, null);
  assert.match(kickoff.markdown, /^# Week of Mon, Jun 10\n/);
  assert.match(kickoff.markdown, /## Needs a due date\n\n- Planned, no due date \(Acme Co\)/);
  assert.equal((await call('GET', '/workflows/start-of-week?week=soon')).statusCode, 400);
});

test('a week that has begun is looked at from today, so what is past is overdue and only the days ahead are due', async () => {
  const { store, acme } = await setup();
  // Looked at from Wednesday: Monday's due task is behind, Thursday's is ahead.
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Monday', due_date: '2030-06-10' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-2', title: 'Thursday', due_date: '2030-06-13' });
  const { weekKickoff } = await import('../src/planning/kickoff.js');
  const deps = { store, userId: null, credentials: {}, fetch: async () => { throw new Error('no network'); }, google: undefined, agentOnline: async () => false, locale: 'en-US' };
  const kickoff = await weekKickoff(deps, { week: MONDAY, now: Date.parse('2030-06-12T09:00:00Z') });
  assert.deepEqual(kickoff.overdue.map((task) => task.title), ['Monday']);
  assert.deepEqual(kickoff.due.map((task) => task.title), ['Thursday']);
});

test('a paused client\'s tasks are not in the week, and a booked week plan is told', async () => {
  const { store, acme, call } = await setup();
  const globex = await store.createClient({ slug: 'globex', name: 'Globex', status: 'paused' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Acme', due_date: '2030-06-12' });
  await store.upsertTask({ ...base, client_id: globex.id, external_id: 'G-1', title: 'Globex', due_date: '2030-06-12' });
  await store.createPlan({ kind: 'week', start_date: MONDAY, end_date: '2030-06-16', status: 'locked', blocks: [], user_id: null });
  const kickoff = (await call('GET', `/workflows/start-of-week?week=${MONDAY}`)).json();
  assert.deepEqual(kickoff.due.map((task) => task.title), ['Acme']);
  assert.deepEqual(kickoff.plan && kickoff.plan.status, 'locked');
});

test('the markdown says what there is and leaves out what there is not', () => {
  const text = kickoffMarkdown({ start: MONDAY, end: '2030-06-16', days: [], events: [], due: [], overdue: [], follow_ups: [], no_due_date: [], capacity: { warnings: [{ message: 'Thursday has 8h planned in a 6h day.' }] } });
  assert.equal(text, '# Week of Mon, Jun 10\n\n## Overbooked\n\n- Thursday has 8h planned in a 6h day.\n');
});
