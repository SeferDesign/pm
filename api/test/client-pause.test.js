import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { mayInvolve, pausePrompt, readDecisions } from '../src/workflows/client-pause.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const github = { source: 'github', scope: 'github:acme/app', seen_at: 'z', status: 'open', kind: 'issue', state: 'open' };

async function setup() {
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const globex = await store.createClient({ slug: 'globex', name: 'Globex' });
  await store.createProject({ client_id: acme.id, slug: 'app', name: 'Site Rebuild' });
  const calls = [];
  const app = createApp({
    store, apiAccessToken: 't', settings: { githubToken: 'gh' }, sync: async () => ({}),
    fetch: async (url, options = {}) => { calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null }); return ok(url.endsWith('/user') ? { id: 1, login: 'rob' } : {}); }
  });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  await call('PATCH', '/planning/settings', { timezone: 'UTC', workdays: [0, 1, 2, 3, 4, 5, 6] });
  const task = (id, title, extra = {}) => store.upsertTask({ ...github, client_id: acme.id, external_id: `acme/app#${id}`, title, ...extra });
  return { store, acme, globex, call, calls, task };
}

const today = () => dayOf(Date.now(), 'UTC');

test('the checklist lists a client\'s open work by group, and the events that may involve it', async () => {
  const { call, task, store } = await setup();
  await task(1, 'Open one');
  await task(2, 'Waiting one', { hold: 'waiting', hold_note: 'Dana', follow_up_on: addDays(today(), 3) });
  await task(3, 'Done one', { state: 'done' });
  const answer = (await call('GET', `/workflows/client-pause/acme?from=${today()}&to=${addDays(today(), 10)}`)).json();
  assert.deepEqual([answer.tasks.open.map((item) => item.title), answer.tasks.waiting.map((item) => item.title), answer.tasks.total], [['Open one'], ['Waiting one'], 2]);
  assert.deepEqual([answer.client.slug, answer.pause, answer.events], ['acme', null, []]);
  assert.equal((await call('GET', '/workflows/client-pause/acme?from=soon')).statusCode, 400);
  assert.equal((await call('GET', '/workflows/client-pause/nobody')).statusCode, 404);
  assert.equal(await store.getClientPause(1), null);
});

test('events are matched to a client by its name, or its project\'s, and only as a guess', () => {
  const client = { name: 'Acme Co' };
  const projects = [{ name: 'Site Rebuild' }];
  assert.equal(mayInvolve({ title: 'Acme Co weekly', description: '' }, client, projects), true);
  assert.equal(mayInvolve({ title: 'Sync', description: 'about the site rebuild' }, client, projects), true);
  assert.equal(mayInvolve({ title: 'Dentist', description: '' }, client, projects), false);
  assert.equal(mayInvolve({ title: 'Anything', attendees: [{ name: 'Dana', email: 'dana@acme co.example' }] }, client, projects), true);
});

test('nothing is written before apply, and apply sets tasks aside, hands them over, drops with a tick, saves the note and pauses the client', async () => {
  const { store, acme, call, task } = await setup();
  const a = await task(1, 'Snooze me');
  const b = await task(2, 'Hand me over');
  const c = await task(3, 'Drop me');
  const d = await task(4, 'Leave me');
  const from = today();
  const to = addDays(from, 14);
  const decisions = [
    { task_id: a.id, action: 'snooze', until: addDays(to, 1) }, { task_id: b.id, action: 'hand_over' },
    { task_id: c.id, action: 'drop' }, { task_id: d.id, action: 'leave' }
  ];
  // Looking, and drafting nothing, changes nothing.
  await call('GET', `/workflows/client-pause/acme?from=${from}&to=${to}`);
  assert.deepEqual([(await store.getClient(acme.id)).status, (await store.getTask(a.id)).snoozed ?? false], ['active', false]);

  const body = { kind: 'handoff', from, to, handed_to: 'Priya', decisions, note: { title: 'Acme: while I am away', content: 'Two things are open.' } };
  assert.equal((await call('POST', '/workflows/client-pause/acme/apply', body)).statusCode, 400, 'a drop needs its tick');
  assert.equal((await call('POST', '/workflows/client-pause/acme/apply', { ...body, handed_to: '', confirm_drops: true })).statusCode, 400, 'a hand-over needs who');
  assert.equal((await store.getTask(c.id)).state, 'open');

  const applied = await call('POST', '/workflows/client-pause/acme/apply', { ...body, confirm_drops: true });
  assert.equal(applied.statusCode, 201, applied.body);
  const result = applied.json();
  assert.deepEqual([result.failed, result.results.map((item) => item.ok)], [0, [true, true, true, true]]);
  const [snoozed, handed, dropped, left] = await Promise.all([a, b, c, d].map((item) => store.getTask(item.id)));
  assert.deepEqual([snoozed.snoozed, snoozed.follow_up_on], [true, addDays(to, 1)]);
  assert.deepEqual([handed.hold, handed.hold_note, handed.follow_up_on], ['waiting', 'Priya', to]);
  assert.equal(dropped.state, 'done');
  assert.deepEqual([left.state, left.hold ?? null], ['open', null]);
  assert.equal((await store.getClient(acme.id)).status, 'paused');
  const notes = await store.listPmNotes({ clientId: acme.id });
  assert.equal(notes.length, 1);
  assert.match(notes[0].content, /Two things are open/);
  assert.deepEqual([result.pause.status, result.pause.handed_to, result.pause.decisions.length], ['open', 'Priya', 3]);
  // It shows on the overview until resumed, and a second pause is refused.
  assert.equal((await call('GET', '/overview')).json().workflows.paused[0].client.slug, 'acme');
  assert.equal((await call('POST', '/workflows/client-pause/acme/apply', { ...body, confirm_drops: true })).statusCode, 409);
});

test('a task the source refuses is reported and the rest still go through; the record keeps only what worked', async () => {
  const { store, call, task, globex } = await setup();
  const mine = await task(1, 'Mine');
  const theirs = await store.upsertTask({ ...github, client_id: globex.id, external_id: 'g/x#1', title: 'Globex task' });
  const from = today();
  const answer = (await call('POST', '/workflows/client-pause/acme/apply', { kind: 'pause', from, to: addDays(from, 7), decisions: [
    { task_id: theirs.id, action: 'snooze' }, { task_id: mine.id, action: 'snooze' }, { task_id: 999, action: 'snooze' }
  ] })).json();
  assert.deepEqual(answer.results.map((item) => item.ok), [false, true, false]);
  assert.match(answer.results[0].error, /not one of this client/);
  assert.equal(answer.failed, 2);
  assert.deepEqual(answer.pause.decisions.map((item) => item.task_id), [mine.id]);
  assert.equal((await store.getTask(theirs.id)).snoozed ?? false, false);
});

test('resuming puts back exactly what the pause changed: a snooze is woken with its hold, a hand-over stays, what changed since is left', async () => {
  const { store, acme, call, task } = await setup();
  const waiting = await task(1, 'Was waiting', { hold: 'waiting', hold_note: 'Sam', follow_up_on: '2031-01-02', hold_status: 'open' });
  const plain = await task(2, 'Plain');
  const moved = await task(3, 'Woken by me meanwhile');
  const handed = await task(4, 'Handed');
  const dropped = await task(5, 'Dropped');
  const from = today();
  const to = addDays(from, 7);
  await call('POST', '/workflows/client-pause/acme/apply', { kind: 'handoff', from, to, handed_to: 'Priya', confirm_drops: true, decisions: [
    { task_id: waiting.id, action: 'snooze' }, { task_id: plain.id, action: 'snooze' }, { task_id: moved.id, action: 'snooze' },
    { task_id: handed.id, action: 'hand_over' }, { task_id: dropped.id, action: 'drop' }
  ] });
  assert.equal((await store.getClient(acme.id)).status, 'paused');
  // You woke one yourself in the meantime.
  await call('PATCH', `/tasks/${moved.id}`, { snooze: null });

  const resumed = await call('POST', '/workflows/client-pause/acme/resume', { reopen: [dropped.id] });
  assert.equal(resumed.statusCode, 200, resumed.body);
  const answer = resumed.json();
  assert.deepEqual(answer.woke.map((item) => item.title).sort(), ['Plain', 'Was waiting']);
  assert.deepEqual(answer.skipped.map((item) => item.title), ['Woken by me meanwhile']);
  assert.deepEqual(answer.handed_over.map((item) => [item.title, item.handed_to]), [['Handed', 'Priya']]);
  assert.deepEqual(answer.reopened.map((item) => item.title), ['Dropped']);
  const [again, calm, kept, reopened] = await Promise.all([waiting, plain, handed, dropped].map((item) => store.getTask(item.id)));
  // The snooze replaced the hold it had; it is given back exactly.
  assert.deepEqual([again.snoozed, again.hold, again.hold_note, again.follow_up_on], [false, 'waiting', 'Sam', '2031-01-02']);
  assert.deepEqual([calm.snoozed, calm.hold ?? null], [false, null]);
  assert.deepEqual([kept.hold, kept.hold_note], ['waiting', 'Priya']);
  assert.equal(reopened.state, 'open');
  assert.deepEqual([(await store.getClient(acme.id)).status, answer.pause.status], ['active', 'resumed']);
  assert.equal((await call('POST', '/workflows/client-pause/acme/resume')).statusCode, 404);
  assert.deepEqual((await call('GET', '/overview')).json().workflows.paused, []);
});

test('a pause that has ended is said to have, so the launcher can offer to resume it', async () => {
  const { call } = await setup();
  const from = addDays(today(), -10);
  await call('POST', '/workflows/client-pause/acme/apply', { kind: 'away', from, to: addDays(today(), -1), decisions: [] });
  const [pause] = (await call('GET', '/overview')).json().workflows.paused;
  assert.deepEqual([pause.client.name, pause.ended, pause.kind], ['Acme Co', true, 'away']);
});

test('the drafts are asked for through pm agent and read from the shared drafts route', async () => {
  const { store, call, task } = await setup();
  const mine = await task(1, 'Send the quote');
  await store.setSetting('agent_seen_at', new Date().toISOString());
  const from = today();
  const asked = await call('POST', '/workflows/client-pause/acme/draft', { purpose: 'handoff-note', kind: 'handoff', from, to: addDays(from, 7), handed_to: 'Priya', decisions: [{ task_id: mine.id, action: 'hand_over' }] });
  assert.equal(asked.statusCode, 202, asked.body);
  const launch = await store.getLaunch(asked.json().id);
  assert.deepEqual([launch.options.purpose, launch.options.draft, launch.options.ref], ['handoff-note', true, 'acme']);
  assert.match(launch.options.request.prompt, /Handed over:\n- Send the quote/);
  assert.match(launch.options.request.prompt, /Covered by: Priya/);
  assert.equal((await call('POST', '/workflows/client-pause/acme/draft', { purpose: 'tweet', from, decisions: [] })).statusCode, 400);
  await store.finishLaunch(launch.id, { ok: true, output: { subject: '', body: 'Status.' } });
  assert.equal((await call('GET', `/workflows/drafts/${launch.id}`)).json().draft.body, 'Status.');
});

test('the decisions are checked: days, actions and the tick for a drop', () => {
  assert.throws(() => readDecisions({ decisions: [{ task_id: 1, action: 'burn' }] }, { to: '2030-01-10' }), /action must be/);
  assert.throws(() => readDecisions({ decisions: [{ task_id: 1, action: 'snooze', until: 'later' }] }, { to: '2030-01-10' }), /until must be a day/);
  assert.throws(() => readDecisions({ decisions: [{ task_id: 1, action: 'snooze' }, { task_id: 1, action: 'leave' }] }, { to: '2030-01-10' }), /decided twice/);
  assert.throws(() => readDecisions({ decisions: [{ task_id: 1, action: 'snooze' }] }, { to: null }), /Set a day/);
  assert.deepEqual(readDecisions({ decisions: [{ task_id: 1, action: 'snooze' }, { task_id: 2, action: 'hand_over' }] }, { to: '2030-01-10', handedTo: 'Priya' }),
    [{ task_id: 1, action: 'snooze', until: '2030-01-11' }, { task_id: 2, action: 'hand_over', until: '2030-01-10' }]);
  assert.match(pausePrompt({ client: { name: 'Acme' }, kind: 'away', from: '2030-01-01', to: null, items: [] }), /Back: not set/);
});
