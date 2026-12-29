import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { attentionOf, setAside } from '../src/holds.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const today = '2026-12-14';
const review = { repo: 'acme/site', number: 12, title: 'Add the footer', url: 'https://github.com/acme/site/pull/12', author: 'dana', draft: false };

async function setup({ reviews = [review] } = {}) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open' };
  const add = async (external_id, extra = {}) => (await store.upsertTask({ ...base, external_id, title: external_id, ...extra })).id;
  const ids = {
    agent: await add('AGENT', { due_date: '2026-12-01' }),
    broken: await add('BROKEN-PR', { source: 'github', kind: 'pr', pr_checks: 'failing' }),
    fine: await add('FINE-PR', { source: 'github', kind: 'pr', pr_checks: 'passing', pr_review: 'approved' }),
    assigned: await add('ASSIGNED', { assigned_at: '2026-12-13T10:00:00Z', assigned_by: 'Dana' }),
    seen: await add('SEEN', { assigned_at: '2026-12-13T10:00:00Z', assigned_ack_at: '2026-12-13T11:00:00Z' }),
    idle: await add('IDLE-AGENT'),
    asked: await add('ASKED-AGENT'),
    busy: await add('BUSY-AGENT'),
    done: await add('DONE-AGENT', { state: 'done' }),
    settled: await add('SETTLED-AGENT'),
    both: await add('ASKED-AND-BUSY')
  };
  await add('FOLLOW-UP', { hold: 'waiting', hold_status: 'Todo', follow_up_on: '2026-12-14', due_date: '2026-12-01' });
  await add('WAITING', { hold: 'waiting', hold_status: 'Todo', follow_up_on: '2026-12-20', due_date: '2026-12-01' });
  await add('LATE', { due_date: '2026-12-10' });
  await add('LATEST', { due_date: '2026-12-01' });
  await add('PLANNED-LATE', { due_date: '2026-12-20', planned_for: '2026-12-12' });
  await add('TODAY', { due_date: today });
  await add('REVIEW', { status: 'In Review' });
  await add('MARKED', { hold: 'in_review', hold_status: 'Todo' });
  await add('REVIEW-AND-LATE', { status: 'In Review', due_date: '2026-12-05' });
  await add('DONE-LATE', { state: 'done', due_date: '2026-12-01' });
  await store.saveThreads([{ task_id: ids.agent, thread_id: 't1', link: 'https://t3.example.com/thread/t1', status: 'needs_you' },
    { task_id: ids.idle, thread_id: 't2', link: 'https://t3.example.com/thread/t2', status: 'idle' },
    { task_id: ids.asked, thread_id: 't6', link: 'https://t3.example.com/thread/t6', status: 'idle', reason: 'question', status_since: '2026-12-14 08:00:00' },
    { task_id: ids.busy, thread_id: 't3', link: 'https://t3.example.com/thread/t3', status: 'working' },
    { task_id: ids.done, thread_id: 't4', link: 'https://t3.example.com/thread/t4', status: 'idle' },
    { task_id: ids.settled, thread_id: 't5', link: 'https://t3.example.com/thread/t5', status: 'settled' },
    { task_id: ids.both, thread_id: 't7', link: 'https://t3.example.com/thread/t7', status: 'working' },
    { task_id: ids.both, thread_id: 't8', link: 'https://t3.example.com/thread/t8', status: 'idle', reason: 'question', question: { title: 'Keep it?', body: '', options: [], images: [] } }]);
  const notifier = { reviewRequests: async () => reviews, delivery: {} };
  const app = createApp({ store, notifier, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  return (url) => inject(app, { method: 'GET', url: `/v1${url}`, headers: auth });
}

const names = (section) => section.items.map((item) => (item.task ? item.task.external_id : `${item.request.repo}#${item.request.number}`));

test('what needs attention is grouped by why, most blocking first, each task once (an idle agent waits on you as a question does, after it; one whose turn ended on a question comes first)', async () => {
  const get = await setup();
  const found = (await get(`/attention?today=${today}`)).json();
  assert.deepEqual(found.sections.map((section) => [section.key, names(section)]), [
    ['agents', ['AGENT', 'ASKED-AGENT', 'ASKED-AND-BUSY', 'IDLE-AGENT']],
    ['pull_requests', ['BROKEN-PR']],
    ['reviews', ['acme/site#12']],
    ['assigned', ['ASSIGNED']],
    ['follow_up', ['FOLLOW-UP']],
    ['overdue', ['LATEST', 'REVIEW-AND-LATE', 'LATE', 'PLANNED-LATE']],
    ['in_review', ['REVIEW', 'MARKED']]
  ]);
  assert.equal(found.count, 14);
  assert.equal(found.sections[0].title, 'Agents waiting on you');
  // A day later, what was due today is overdue.
  const later = (await get('/attention?today=2026-12-15')).json();
  assert.ok(later.sections.find((section) => section.key === 'overdue').items.some((item) => item.task.external_id === 'TODAY'));
});

test('the count alone is what the sidebar asks for, and drafts are not asked of you', async () => {
  const get = await setup({ reviews: [{ ...review, draft: true }] });
  const summary = (await get(`/attention?today=${today}&summary=true`)).json();
  assert.deepEqual(Object.keys(summary), ['count', 'projects']);
  assert.equal(summary.count, 13);
});

test('nothing needing attention is an empty list, and the day is required', async () => {
  const get = await setup({ reviews: [] });
  assert.equal((await get('/attention?today=2020-01-01')).json().sections.some((section) => section.key === 'overdue'), false);
  assert.equal((await get('/attention')).statusCode, 400);
  assert.equal((await get('/attention?today=soon')).statusCode, 400);
});

test('a waiting task is never overdue, a finished one needs nothing, and late comes before in review', () => {
  assert.equal(attentionOf({ state: 'open', hold: 'waiting', due_date: '2026-12-01', follow_up_on: '2026-12-20' }, today), null);
  assert.equal(attentionOf({ state: 'open', hold: 'waiting', follow_up_on: '2026-12-14' }, today), 'follow_up');
  assert.equal(attentionOf({ state: 'done', hold: null, due_date: '2026-12-01' }, today), null);
  assert.equal(attentionOf({ state: 'active', hold: 'in_review', due_date: '2026-12-01' }, today), 'overdue');
  assert.equal(attentionOf({ state: 'active', hold: 'in_review' }, today), 'in_review');
});

test('a task waiting until a later day is set aside from every section, and comes back on the day or with a reply', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open', hold: 'waiting', hold_status: 'Todo' };
  const add = async (external_id, extra = {}) => (await store.upsertTask({ ...base, external_id, title: external_id, ...extra })).id;
  const later = await add('ASSIGNED-LATER', { assigned_at: '2026-12-13T10:00:00Z', follow_up_on: '2026-12-20' });
  const broken = await add('PR-LATER', { source: 'github', kind: 'pr', pr_checks: 'failing', follow_up_on: '2026-12-20' });
  const agent = await add('AGENT-LATER', { follow_up_on: '2026-12-20' });
  await add('ASSIGNED-TODAY', { assigned_at: '2026-12-13T10:00:00Z', follow_up_on: today });
  await add('ASSIGNED-NO-DAY', { assigned_at: '2026-12-13T10:00:00Z' });
  await store.saveThreads([{ task_id: agent, thread_id: 't1', link: 'https://t3.example.com/thread/t1', status: 'needs_you' }]);
  const notifier = { reviewRequests: async () => [], delivery: {} };
  const app = createApp({ store, notifier, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const found = (await inject(app, { method: 'GET', url: `/v1/attention?today=${today}`, headers: auth })).json();
  assert.deepEqual(found.sections.map((section) => [section.key, names(section)]), [['assigned', ['ASSIGNED-TODAY', 'ASSIGNED-NO-DAY']]]);
  assert.equal(found.count, 2);
  assert.ok(![later, broken, agent].some((id) => found.sections.some((section) => section.items.some((item) => item.task.id === id))));
  assert.equal(setAside({ state: 'open', hold: 'waiting', follow_up_on: '2026-12-20' }, today), true);
  assert.equal(setAside({ state: 'open', hold: 'waiting', follow_up_on: '2026-12-20', new_reply: true }, today), false);
  assert.equal(setAside({ state: 'open', hold: 'waiting', follow_up_on: today }, today), false);
  assert.equal(setAside({ state: 'open', hold: 'waiting' }, today), false);
  assert.equal(setAside({ state: 'open', hold: null, follow_up_on: '2026-12-20' }, today), false);
});

test('wait again keeps a replied-to task waiting: the reply stops being new and the follow-up moves out', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const { id } = await store.upsertTask({
    client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open', external_id: 'W-1', title: 'Quote',
    hold: 'waiting', hold_status: 'Todo', hold_since: '2026-12-10T09:00:00Z', follow_up_on: '2026-12-13', last_comment_at: '2026-12-12T09:00:00Z', last_comment_by: 'Dana', last_comment_mine: false
  });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const send = (payload) => inject(app, { method: 'PATCH', url: `/v1/tasks/${id}`, headers: auth, payload });
  assert.equal((await inject(app, { method: 'GET', url: `/v1/tasks/${id}`, headers: auth })).json().new_reply, true);
  // Both halves are needed: it says it is waiting again, and until when.
  assert.equal((await send({ wait_again: true })).statusCode, 400);
  assert.equal((await send({ wait_again: false, follow_up_on: '2026-12-17' })).statusCode, 400);
  const again = (await send({ wait_again: true, follow_up_on: '2026-12-17' })).json();
  assert.deepEqual([again.hold, again.follow_up_on, again.new_reply], ['waiting', '2026-12-17', false]);
  assert.ok(again.hold_since > '2026-12-12T09:00:00Z');
  // A newer comment afterwards is a new reply again.
  await store.recordComment('linear', 'W-1', { at: new Date(Date.now() + 60_000).toISOString(), by: 'Dana', mine: false });
  assert.equal((await inject(app, { method: 'GET', url: `/v1/tasks/${id}`, headers: auth })).json().new_reply, true);
});

test('snoozing sets a task aside in pm only, a comment does not wake it, and its day says so', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const { id } = await store.upsertTask({
    client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open', external_id: 'S-1', title: 'Renew the domain', assigned_at: '2026-12-13T10:00:00Z'
  });
  // Nothing may be written at the source: a fetch would be a failure.
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), fetch: async () => { throw new Error('snooze reached the source'); } });
  const send = (payload) => inject(app, { method: 'PATCH', url: `/v1/tasks/${id}`, headers: auth, payload });
  const read = async () => (await inject(app, { method: 'GET', url: `/v1/tasks/${id}`, headers: auth })).json();
  const needs = async (day) => (await inject(app, { method: 'GET', url: `/v1/attention?today=${day}`, headers: auth })).json();

  assert.equal((await send({ snooze: 'next week' })).statusCode, 400);
  assert.equal((await send({ snooze: null })).statusCode, 409);
  const snoozedTask = (await send({ snooze: '2026-12-20' })).json();
  assert.deepEqual([snoozedTask.snoozed, snoozedTask.hold, snoozedTask.hold_note, snoozedTask.follow_up_on, snoozedTask.status], [true, 'waiting', null, '2026-12-20', 'Todo']);
  // It is set aside from Needs Me, even though it was assigned to you, and a comment from someone else does not make it a reply.
  assert.equal((await needs('2026-12-14')).count, 0);
  await store.recordComment('linear', 'S-1', { at: new Date(Date.now() + 60_000).toISOString(), by: 'Dana', mine: false });
  assert.equal((await read()).new_reply, false);
  // It is not "waiting" on anyone, so the waiting list leaves it out and its own list has it.
  const listed = async (hold) => (await inject(app, { method: 'GET', url: `/v1/tasks?hold=${hold}`, headers: auth })).json().map((task) => task.id);
  assert.deepEqual([await listed('waiting'), await listed('snoozed')], [[], [id]]);
  // On its day it comes back (here as assigned to you, the first heading it fits), and with nothing else to say, under its own.
  assert.equal((await needs('2026-12-20')).count, 1);
  await store.updateTask(id, { assigned_ack_at: '2026-12-13T11:00:00Z' });
  assert.deepEqual((await needs('2026-12-20')).sections.map((section) => [section.key, section.items.length]), [['woke', 1]]);
  // Waking it, or any other change to the task, ends the snooze.
  const awake = (await send({ snooze: null })).json();
  assert.deepEqual([awake.snoozed, awake.hold, awake.follow_up_on], [false, null, null]);
});

test('a snooze that has ended is told as one, not as a follow-up', async () => {
  const { followUpNotification } = await import('../src/notifications/detect.js');
  const task = { id: 4, title: 'Renew the domain', follow_up_on: '2026-12-20', hold: 'waiting', client_name: 'Acme Co' };
  assert.match(followUpNotification({ ...task, snoozed: true }).title, /^Snooze ended: Renew the domain/);
  assert.match(followUpNotification(task).title, /^Follow up: /);
});

test('a task snoozed to a time of day is set aside until that moment, and says so once it has come', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const { id } = await store.upsertTask({ client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open', external_id: 'S-9', title: 'Call the host' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), fetch: async () => { throw new Error('snooze reached the source'); } });
  const send = (payload) => inject(app, { method: 'PATCH', url: `/v1/tasks/${id}`, headers: auth, payload });
  const day = new Date().toISOString().slice(0, 10);
  assert.equal((await send({ snooze: day, snooze_at: 'this evening' })).statusCode, 400);
  assert.equal((await send({ snooze: day, snooze_at: new Date(Date.now() - 3_600_000).toISOString() })).statusCode, 400);
  assert.equal((await send({ snooze: null, snooze_at: new Date(Date.now() + 3_600_000).toISOString() })).statusCode, 400);
  const at = new Date(Date.now() + 3_600_000).toISOString();
  const snoozed = (await send({ snooze: day, snooze_at: at })).json();
  assert.deepEqual([snoozed.snoozed, snoozed.follow_up_on, snoozed.snoozed_until], [true, day, at]);
  // Its day is today, yet it is still asleep: an hour is left.
  assert.equal(setAside(snoozed, day), true);
  assert.equal(attentionOf(snoozed, day), null);
  // The hour has come: it is awake, and says its snooze ended.
  const later = Date.parse(at) + 1000;
  assert.equal(setAside(snoozed, day, later), false);
  assert.equal(attentionOf(snoozed, day, later), 'woke');
  // A snooze without a time keeps coming back when its day starts.
  const dayOnly = { ...snoozed, snoozed_until: null, follow_up_on: '2026-12-20' };
  assert.deepEqual([setAside(dayOnly, '2026-12-19'), setAside(dayOnly, '2026-12-20'), attentionOf(dayOnly, '2026-12-20')], [true, false, 'woke']);
  // Waking it forgets the moment.
  const awake = (await send({ snooze: null })).json();
  assert.equal(awake.snoozed_until, null);
});
