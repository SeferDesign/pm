import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

function linearIssues(issues) {
  return async (url, options) => {
    const { query } = JSON.parse(options.body);
    const ok = (data) => ({ ok: true, json: async () => ({ data }) });
    if (query.includes('viewer {')) return ok({ viewer: { id: 'me' }, teams: { nodes: [{ key: 'ENG', name: 'Engineering' }] }, projects: { nodes: [] } });
    return ok({ issues: { nodes: issues, pageInfo: { hasNextPage: false } } });
  };
}
const issue = (identifier, name, type = 'unstarted') => ({ id: identifier, identifier, title: identifier, state: { name, type } });

test('a project\'s first read is quiet; later changes at the source are noted; what leaves the list is kept as done', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', linear_targets: [{ kind: 'team', id: 'ENG' }], assigned_only: false });
  const settings = { linearToken: 'lin_api_1' };
  const read = async (issues, minute) => runSync(store, { sources: ['linear'], settings, fetch: linearIssues(issues), now: new Date(`2026-12-09T10:0${minute}:00Z`) });

  await read([issue('ENG-1', 'Todo'), issue('ENG-2', 'Todo')], 0);
  assert.equal(store.events.length, 0);

  await read([issue('ENG-1', 'In Progress', 'started'), issue('ENG-2', 'Todo'), issue('ENG-3', 'Todo')], 1);
  assert.deepEqual(store.events.map((event) => [event.title, event.kind]), [['ENG-1', 'started'], ['ENG-3', 'new']]);

  await read([issue('ENG-1', 'In Progress', 'started'), issue('ENG-3', 'Todo')], 2);
  const cleared = store.tasks.find((task) => task.external_id === 'ENG-2');
  assert.deepEqual([cleared.state, cleared.vanished, Boolean(cleared.completed_at)], ['done', true, true]);
  assert.equal(store.events.at(-1).kind, 'cleared');

  // It comes back if it is assigned to you again.
  await read([issue('ENG-1', 'In Progress', 'started'), issue('ENG-2', 'Todo'), issue('ENG-3', 'Todo')], 3);
  assert.deepEqual([cleared.state, cleared.vanished, cleared.completed_at], ['open', false, null]);
  assert.equal(store.events.at(-1).kind, 'reopened');
});

test('finished tasks can be listed by when they finished', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, project_id: null, source: 'github', scope: 'github:acme/app', seen_at: 'a' };
  await store.upsertTask({ ...base, external_id: 'acme/app#1', title: 'Mine', state: 'open', status: 'open' }, { quiet: true });
  await store.upsertTask({ ...base, external_id: 'acme/app#1', title: 'Mine', state: 'done', status: 'done' });
  assert.deepEqual(store.events.map((event) => event.kind), ['finished']);
  assert.ok(store.tasks[0].completed_at);
  const old = await store.listTasks({ state: 'done', finishedSince: '2999-01-01T00:00:00Z' });
  const recent = await store.listTasks({ state: 'done', finishedSince: '2000-01-01T00:00:00Z' });
  assert.deepEqual([old.length, recent.length], [0, 1]);
});

test('planning a task is pm\'s own and survives syncs', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', linear_targets: [{ kind: 'team', id: 'ENG' }], assigned_only: false });
  const settings = { linearToken: 'lin_api_1' };
  const app = createApp({ store, apiAccessToken: 't', settings, sync: (options) => runSync(store, { settings, fetch: linearIssues([issue('ENG-1', 'Todo'), issue('ENG-2', 'Todo')]), ...options }) });
  await runSync(store, { sources: ['linear'], settings, fetch: linearIssues([issue('ENG-1', 'Todo')]) });
  const planned = await inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { planned_for: '2026-12-12' } });
  assert.equal(planned.json().planned_for, '2026-12-12');
  assert.equal((await inject(app, { method: 'PATCH', url: '/v1/tasks/1', headers: auth, payload: { planned_for: 'tomorrow' } })).statusCode, 400);
  await runSync(store, { sources: ['linear'], settings, fetch: linearIssues([issue('ENG-1', 'Todo'), issue('ENG-2', 'Todo')]) });
  assert.equal(store.tasks[0].planned_for, '2026-12-12');

  const scheduled = (await inject(app, { url: '/v1/tasks?scheduled=true', headers: auth })).json();
  assert.deepEqual(scheduled.map((task) => task.external_id), ['ENG-1']);
});

test('a client\'s week reads as an update: what finished, what is under way, what is coming up', async () => {
  const { clientSummary } = await import('../src/summary.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const now = new Date('2026-12-09T12:00:00Z');
  store.clock = () => '2026-12-08T10:00:00Z';
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'x' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Shipped it', project_id: 1, state: 'done' });
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Shipped it', project_id: 1, state: 'open' });
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Shipped it', project_id: 1, state: 'done' });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Reassigned', project_id: 1, state: 'open' });
  await store.retireStaleTasks('s', 'zz');
  store.tasks.find((task) => task.external_id === 'A-1').vanished = false;
  store.tasks.find((task) => task.external_id === 'A-1').state = 'done';
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Working on it', project_id: null, state: 'active', seen_at: 'zzz' });
  await store.upsertTask({ ...base, external_id: 'A-4', title: 'Later', project_id: 1, state: 'open', due_date: '2026-12-12', seen_at: 'zzz' });
  await store.upsertTask({ ...base, external_id: 'A-5', title: 'Far off', project_id: 1, state: 'open', due_date: '2027-02-01', seen_at: 'zzz' });
  const summary = await clientSummary(store, client, { now });
  assert.deepEqual(summary.finished.map((task) => task.title), ['Shipped it']);
  assert.equal(summary.markdown, [
    '# Acme Co: Dec 2 to Dec 9', '', '## Done', '', '- Shipped it (Site)', '', '## In progress', '', '- Working on it', '',
    '## Waiting', '', '- Nothing', '', '## Coming up', '', '- Later (Site) (due Dec 12)', ''
  ].join('\n'));
});

test('a client\'s summary lists what is waiting (on whom, since when, follow-up day) and one retainer line when Biz was read', async () => {
  const { clientSummary, summaryMarkdown, retainerLine } = await import('../src/summary.js');
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const now = new Date('2026-12-09T12:00:00Z');
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'zzz', status: 'Todo', state: 'open' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Quote sent', project_id: 1, due_date: '2026-12-10' });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Working on it', project_id: null, state: 'active' });
  await store.updateTask(1, { hold: 'waiting', hold_status: 'Todo', hold_note: 'Dana', hold_since: '2026-12-08T10:00:00Z', follow_up_on: '2026-12-14' });
  const pace = { available: true, period: 'monthly', used_minutes: 22 * 60, retainer_minutes: 30 * 60, pace: 'on_track', over: false };
  const summary = await clientSummary(store, client, { now, retainer: pace });
  assert.deepEqual(summary.waiting.map((task) => task.title), ['Quote sent']);
  assert.deepEqual(summary.active.map((task) => task.title), ['Working on it']);
  assert.deepEqual(summary.upcoming, []);
  assert.equal(summary.retainer, pace);
  assert.equal(summary.markdown, [
    '# Acme Co: Dec 2 to Dec 9', '', 'Hours: 22h of 30h used this month, on track', '', '## Done', '', '- Nothing', '', '## In progress', '', '- Working on it', '',
    '## Waiting', '', '- Quote sent (Site) (on Dana, since Dec 8, follow up Dec 14)', '', '## Coming up', '', '- Nothing', ''
  ].join('\n'));
  // No line when Biz could not be read, nothing waiting prints "Nothing", and the pace reads in words.
  const unread = await clientSummary(store, client, { now, retainer: { available: false, reason: 'Connect Biz' } });
  assert.equal(unread.retainer, null);
  assert.doesNotMatch(unread.markdown, /Hours:/);
  assert.equal(retainerLine({ ...pace, period: 'weekly', pace: 'behind', used_minutes: 90, retainer_minutes: 1200 }), 'Hours: 1.5h of 20h used this week, behind pace');
  assert.equal(retainerLine({ ...pace, used_minutes: 36 * 60, over: true }), 'Hours: 36h of 30h used this month, over the retainer');
  assert.equal(retainerLine(null), null);
  assert.match(summaryMarkdown({ client, since: '2026-12-02', until: '2026-12-09', finished: [], active: [], upcoming: [] }), /## Waiting\n\n- Nothing\n/);
});

test('pull requests can be listed on their own', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, project_id: null, source: 'github', scope: 'github:acme/app', seen_at: 'a', state: 'open', status: 'open' };
  await store.upsertTask({ ...base, external_id: 'acme/app#1', title: 'An issue', kind: 'issue', external_key: 'issue-1' }, { quiet: true });
  await store.upsertTask({ ...base, external_id: 'acme/app#2', title: 'Fixes it', kind: 'pr' }, { quiet: true });
  await store.upsertTask({ ...base, external_id: 'acme/app#3', title: 'Stands alone', kind: 'pr' }, { quiet: true });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const titles = async (query) => (await inject(app, { url: `/v1/tasks${query}`, headers: auth })).json().map((task) => task.title).sort();
  assert.deepEqual(await titles('?kind=pr'), ['Fixes it', 'Stands alone']);
  assert.deepEqual(await titles('?kind=issue'), ['An issue']);
  assert.equal((await titles('?kind=nonsense')).length, 3);
});

test('the weekly review gathers every client: done, slipped, in progress and coming up', async () => {
  const { weeklyReview } = await import('../src/review.js');
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const zed = await store.createClient({ slug: 'zed', name: 'Zed' });
  await store.createProject({ client_id: acme.id, slug: 'site', name: 'Site' });
  store.clock = () => '2026-12-08T10:00:00Z';
  const base = { source: 'linear', scope: 's', seen_at: 'zzz', status: 'x', project_id: null };
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Shipped it', state: 'open', seen_at: 'a' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Shipped it', state: 'done', seen_at: 'a' });
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-2', title: 'Late one', state: 'open', due_date: '2026-12-10' });
  await store.upsertTask({ ...base, client_id: zed.id, external_id: 'Z-1', title: 'Working', state: 'active' });
  await store.upsertTask({ ...base, client_id: zed.id, external_id: 'Z-2', title: 'Next week', state: 'open', due_date: '2026-12-14' });
  await store.upsertTask({ ...base, client_id: zed.id, external_id: 'Z-3', title: 'Far off', state: 'open', due_date: '2027-03-01' });
  const review = await weeklyReview(store, { today: '2026-12-12' });
  assert.deepEqual(review.totals, { finished: 1, slipped: 1, active: 1, waiting: 0, upcoming: 1 });
  assert.deepEqual(review.clients.map((client) => client.name), ['Acme Co', 'Zed']);
  assert.deepEqual(review.clients[0].slipped.map((task) => task.title), ['Late one']);
  assert.equal(review.markdown, [
    '# Weekly review: Dec 5 to Dec 12', '', '1 done, 1 slipped, 1 in progress, 1 coming up by Dec 19.', '',
    '## Acme Co', '', '### Done', '', '- Shipped it', '', '### Slipped', '', '- Late one (due Dec 10)', '',
    '## Zed', '', '### In progress', '', '- Working', '', '### Coming up', '', '- Next week (due Dec 14)', ''
  ].join('\n'));
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const answer = (await inject(app, { url: '/v1/review?days=7&today=2026-12-12', headers: auth })).json();
  assert.deepEqual(answer.totals, review.totals);
});

test('the review of one week depends on where the week is: a past one looks back, the current one is so far, a future one is its plan', async () => {
  const { weeklyReview } = await import('../src/review.js');
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const base = { source: 'linear', scope: 's', seen_at: 'zzz', status: 'x', project_id: null, client_id: acme.id };
  const finish = async (id, at) => {
    store.clock = () => at;
    await store.upsertTask({ ...base, external_id: id, title: id, state: 'open', seen_at: 'a' });
    await store.upsertTask({ ...base, external_id: id, title: id, state: 'done', seen_at: 'a' });
  };
  await finish('Last week', '2026-12-09T10:00:00Z');
  await finish('This week', '2026-12-15T10:00:00Z');
  await store.upsertTask({ ...base, external_id: 'Missed', title: 'Missed', state: 'open', due_date: '2026-12-10' });
  await store.upsertTask({ ...base, external_id: 'Working', title: 'Working', state: 'active' });
  await store.upsertTask({ ...base, external_id: 'Later', title: 'Later', state: 'open', due_date: '2026-12-22' });
  const titles = (review, key) => review.clients.flatMap((client) => client[key].map((task) => task.title));
  const today = '2026-12-16';
  const past = await weeklyReview(store, { today, week: '2026-12-07' });
  assert.deepEqual([past.mode, past.week], ['past', { start: '2026-12-07', end: '2026-12-13' }]);
  assert.deepEqual([titles(past, 'finished'), titles(past, 'slipped'), past.totals.active, past.totals.upcoming], [['Last week'], ['Missed'], 0, 0]);
  const current = await weeklyReview(store, { today, week: '2026-12-14' });
  assert.equal(current.mode, 'current');
  assert.deepEqual([titles(current, 'finished'), titles(current, 'slipped'), titles(current, 'active'), titles(current, 'upcoming')], [['This week'], ['Missed'], ['Working'], []]);
  const future = await weeklyReview(store, { today, week: '2026-12-21' });
  assert.equal(future.mode, 'future');
  assert.deepEqual([titles(future, 'upcoming'), future.totals.finished, future.totals.slipped], [['Later'], 0, 0]);
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const answer = (await inject(app, { url: '/v1/review?week=2026-12-07&today=2026-12-16', headers: auth })).json();
  assert.equal(answer.mode, 'past');
});

test('a waiting task leaves the schedule (its day is its follow-up day), shows under Waiting, and a follow-up that is due is told once', async () => {
  const { weeklyReview } = await import('../src/review.js');
  const { followUpTasks, followUpNotification, overdueSince } = await import('../src/notifications/detect.js');
  const { rankCandidates } = await import('../src/planning/candidates.js');
  const { holdOf, holdOfStatus, scheduledDay } = await import('../src/holds.js');
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  store.clock = () => '2026-12-08T10:00:00Z';
  const base = { source: 'linear', scope: 's', seen_at: 'zzz', status: 'Todo', project_id: null, client_id: acme.id, state: 'open' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Quote sent', due_date: '2026-12-10' });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Feedback on the logo', due_date: '2026-12-09', status: 'Waiting on client' });
  const marked = await store.getTask(1);
  await store.updateTask(marked.id, { hold: 'waiting', hold_status: 'Todo', hold_note: 'Dana', hold_since: '2026-12-08T10:00:00Z', follow_up_on: '2026-12-14' });

  // The marked task is waiting, so is the one whose source status says so; neither is late.
  assert.deepEqual([holdOf({ state: 'open', status: 'In Review' }), holdOfStatus('Waiting for review'), holdOfStatus('Blocked'), holdOfStatus('Todo'), holdOf({ state: 'done', hold: 'waiting' })], ['in_review', 'waiting', 'waiting', null, null]);
  assert.equal(scheduledDay(await store.getTask(1)), '2026-12-14');
  const review = await weeklyReview(store, { today: '2026-12-12' });
  assert.deepEqual(review.totals, { finished: 0, slipped: 0, active: 0, waiting: 2, upcoming: 0 });
  assert.match(review.markdown, /### Waiting\n\n- Quote sent \(on Dana, since Dec 8, follow up Dec 14\)\n- Feedback on the logo\n/);
  const tasks = await store.listTasks({ scheduled: true });
  assert.equal(tasks.length, 2);
  assert.equal(overdueSince(await store.getTask(1), '2026-12-12'), null);
  assert.deepEqual(rankCandidates(tasks, { days: ['2026-12-12'], today: '2026-12-12' }).map((task) => task.title), []);

  // Once the follow-up day comes: it is a candidate to plan, and a notification (once per task and day).
  assert.deepEqual(followUpTasks(tasks, '2026-12-13'), []);
  const due = followUpTasks(tasks, '2026-12-14');
  assert.deepEqual(due.map((task) => task.title), ['Quote sent']);
  assert.deepEqual(followUpNotification(due[0]), {
    kind: 'overdue', key: 'follow_up:1:2026-12-14', task_id: 1, client_id: acme.id, project_id: null, url: '/tasks/1',
    title: 'Follow up: Quote sent', body: 'Acme Co · waiting on Dana · follow up Dec 14'
  });
  assert.match(rankCandidates(tasks, { days: ['2026-12-14'], today: '2026-12-14' })[0].why.join(), /time to follow up with Dana/);

  // Another sync of the same status keeps the mark; the source moving it on ends it.
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Quote sent', status: 'Todo', due_date: '2026-12-10' });
  assert.equal((await store.getTask(1)).hold, 'waiting');
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Quote sent', status: 'In Progress', state: 'active', due_date: '2026-12-10' });
  const moved = await store.getTask(1);
  assert.deepEqual([moved.hold, moved.follow_up_on, moved.hold_note], [null, null, null]);
});

test('a review or summary that hit the most tasks it reads says it may be missing some', async () => {
  const { reviewMarkdown } = await import('../src/review.js');
  const { summaryMarkdown } = await import('../src/summary.js');
  const totals = { finished: 0, slipped: 0, active: 0, waiting: 0, upcoming: 0 };
  const review = { since: '2026-12-05', today: '2026-12-12', until: '2026-12-19', clients: [], totals };
  assert.doesNotMatch(reviewMarkdown(review), /may be missing/);
  assert.match(reviewMarkdown({ ...review, truncated: true }), /may be missing some/);
  const summary = { client: { name: 'Acme' }, since: '2026-12-05', until: '2026-12-12', finished: [], active: [], upcoming: [] };
  assert.doesNotMatch(summaryMarkdown(summary), /may be missing/);
  assert.match(summaryMarkdown({ ...summary, truncated: true }), /may be missing some/);
});
