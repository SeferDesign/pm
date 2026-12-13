import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { freeSlotsByDay } from '../src/planning/availability.js';
import { planningRequest } from '../src/planning/claude.js';
import { describeRhythm, normalizeRhythm } from '../src/planning/rhythm.js';
import { proposeBlocks } from '../src/planning/rules.js';
import { normalizePlanning } from '../src/planning/settings.js';
import { formatLocal } from '../src/planning/time.js';
import { MemoryStore } from '../test-support/memory-store.js';

const tz = 'America/Chicago';
const settings = normalizePlanning({ lunch_minutes: 0 });
// 2026-12-07 is a Monday: Tuesday the 8th and Thursday the 10th are the rhythm days.
const week = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
const candidate = (props) => ({ id: 1, title: 'Acme - site', estimate: 60, due: null, planned: null, why: ['planned'], rhythm: null, ...props });
const daysOf = (blocks) => blocks.map((block) => formatLocal(block.start, tz).slice(0, 16));
const plan = (candidates) => proposeBlocks({ days: freeSlotsByDay(week, settings, [], tz), candidates, settings, zone: tz });

test('a rhythm is a list of weekdays, one entry each, with an optional half of the day', () => {
  assert.deepEqual(normalizeRhythm([4, { day: 2 }, { day: 4, part: 'morning' }, { day: 4, part: 'afternoon' }]), [{ day: 2 }, { day: 4 }]);
  assert.deepEqual(normalizeRhythm([{ day: 4, part: 'morning' }, { day: 2 }]), [{ day: 2 }, { day: 4, part: 'morning' }]);
  assert.equal(normalizeRhythm([]), null);
  assert.equal(normalizeRhythm(null), null);
  for (const bad of ['tuesday', [7], [{ day: 2, part: 'evening' }], [{ day: 'x' }]]) assert.throws(() => normalizeRhythm(bad), (error) => error.status === 400, JSON.stringify(bad));
  assert.equal(describeRhythm([{ day: 2 }, { day: 4, part: 'morning' }]), 'Tuesdays and Thursday mornings');
  assert.equal(describeRhythm(null), '');
});

test('the rule-based plan keeps a client\'s work to its days, and to the half of the day it names', () => {
  const rhythm = [{ day: 2 }, { day: 4, part: 'afternoon' }];
  const found = plan([candidate({ id: 1, rhythm }), candidate({ id: 2, rhythm, estimate: 120 }), candidate({ id: 3, rhythm, estimate: 120 }), candidate({ id: 4, rhythm, estimate: 120 }), candidate({ id: 5, rhythm, estimate: 120 })]);
  // Tuesday takes what fits in its day cap (6 hours); the rest goes to Thursday afternoon, never before noon, and nothing is on any other day.
  assert.ok(found.blocks.every((block) => ['2026-12-08', '2026-12-10'].includes(formatLocal(block.start, tz).slice(0, 10))), daysOf(found.blocks).join());
  const thursday = found.blocks.filter((block) => formatLocal(block.start, tz).startsWith('2026-12-10'));
  assert.ok(thursday.length > 0 && thursday.every((block) => formatLocal(block.start, tz).slice(11) >= '12:00'), daysOf(thursday).join());
  // Another client with no rhythm still starts on the first day.
  assert.equal(daysOf(plan([candidate({ id: 9 })]).blocks)[0].slice(0, 10), '2026-12-07');
});

test('a rhythm is a suggestion: what does not fit on the client\'s days goes on the others, after everything that does', () => {
  const rhythm = [{ day: 2 }];
  // Four tasks of 4 hours each do not all fit on a Tuesday (a 6 hour day): the rest goes on Monday and Wednesday rather than staying unplanned.
  const found = plan([1, 2, 3, 4].map((id) => candidate({ id, rhythm, estimate: 240 })));
  assert.equal(found.deferred.length, 0, JSON.stringify(found.deferred));
  const days = new Set(found.blocks.map((block) => formatLocal(block.start, tz).slice(0, 10)));
  assert.ok(days.has('2026-12-08'), [...days].join());
  assert.ok([...days].some((day) => day !== '2026-12-08'), [...days].join());
  // The first task is on the client's day; the others only spill over after it is full.
  assert.equal(daysOf(found.blocks.filter((block) => block.task_id === 1))[0].slice(0, 10), '2026-12-08');
  // A day plan for a day outside the rhythm still plans that client's work, but only in what other work leaves free.
  const wednesday = proposeBlocks({ days: freeSlotsByDay(['2026-12-09'], settings, [], tz), candidates: [candidate({ id: 1, rhythm, estimate: 120 })], settings, zone: tz });
  assert.equal(wednesday.blocks.length, 1);
});

test('a rhythm gives way to work that is late, planned for another day, or due before its next day', () => {
  const rhythm = [{ day: 4 }];
  const first = (props) => daysOf(plan([candidate({ rhythm, ...props })]).blocks)[0].slice(0, 10);
  assert.equal(first({}), '2026-12-10');
  assert.equal(first({ due: '2026-12-05' }), '2026-12-07'); // late
  assert.equal(first({ planned: '2026-12-09' }), '2026-12-09'); // you planned it for Wednesday
  // Due Tuesday, the rhythm day is Thursday: it cannot wait, so it goes on Monday or Tuesday. A later due date keeps the rhythm.
  assert.ok(['2026-12-07', '2026-12-08'].includes(first({ due: '2026-12-08' })));
  assert.equal(first({ due: '2026-12-11' }), '2026-12-10');
});

test('the AI is told each client\'s rhythm', () => {
  const request = planningRequest({ days: [{ day: '2026-12-08', events: [], slots: [] }], candidates: [{ id: 1, title: 'Acme - site', state: 'open', why: ['planned'], rhythm: [{ day: 2 }, { day: 4, part: 'morning' }] }, { id: 2, title: 'Other', state: 'open', why: [] }], settings, zone: tz, now: Date.UTC(2026, 11, 7), by: 'project' });
  assert.match(request.system, /client rhythm/);
  assert.match(request.prompt, /1 \| Acme - site \|.*rhythm: Tuesdays and Thursday mornings/);
  assert.doesNotMatch(request.prompt.split('\n').find((line) => line.startsWith('- 2 |')), /rhythm/);
});

test('a client takes a rhythm from the API, validated, and clears it with null', async () => {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t' }, payload });
  const set = await call('PATCH', '/clients/acme', { rhythm: [{ day: 4, part: 'morning' }, 2] });
  assert.deepEqual(set.json().rhythm, [{ day: 2 }, { day: 4, part: 'morning' }]);
  assert.equal((await call('PATCH', '/clients/acme', { rhythm: [9] })).statusCode, 400);
  assert.equal((await call('PATCH', '/clients/acme', { rhythm: null })).json().rhythm, null);
});

test('a plan made from the store carries each client\'s rhythm onto its tasks', async () => {
  const { buildContext } = await import('../src/planning/service.js');
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co', rhythm: [{ day: 2 }] });
  const globex = await store.createClient({ slug: 'globex', name: 'Globex' });
  const base = { project_id: null, source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'active' };
  await store.upsertTask({ ...base, client_id: acme.id, external_id: 'A-1', title: 'Acme work' });
  await store.upsertTask({ ...base, client_id: globex.id, external_id: 'G-1', title: 'Globex work' });
  const context = await buildContext({ store, userId: null, credentials: {}, fetch: async () => ({}), google: {}, agentOnline: async () => false }, { kind: 'day', date: '2030-06-12', by: 'task', now: Date.parse('2030-06-10T12:00:00Z') });
  assert.deepEqual(context.candidates.map((item) => [item.title, item.rhythm]), [['Acme work', [{ day: 2 }]], ['Globex work', null]]);
  // By project, the project's item has its client's rhythm too.
  assert.deepEqual((await buildContext({ store, userId: null, credentials: {}, fetch: async () => ({}), google: {}, agentOnline: async () => false }, { kind: 'day', date: '2030-06-12', by: 'project', now: Date.parse('2030-06-10T12:00:00Z') })).candidates.map((item) => item.rhythm), [[{ day: 2 }], null]);
});
