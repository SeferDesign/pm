import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { capacityReport, dayCapacityMinutes, durationLabel } from '../src/planning/capacity.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { normalizePlanning } from '../src/planning/settings.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
// A Monday, so "this week" is the week of 2030-06-10 and Thursday is 2030-06-13.
const TODAY = '2030-06-10';
const THURSDAY = '2030-06-13';
const settings = normalizePlanning({});
const task = (id, extra = {}) => ({ id, title: `Task ${id}`, state: 'open', kind: 'issue', estimate_minutes: 60, ...extra });

test('a day holds its working hours minus lunch and breaks, never more than the planner puts in a day, and nothing on a day off', () => {
  // 8:30 to 4:30 is 8h, minus 30 minutes of lunch, but the planner stops at 6h of tasks a day.
  assert.equal(dayCapacityMinutes(settings, THURSDAY), 360);
  assert.equal(dayCapacityMinutes(normalizePlanning({ max_focus_minutes: 720, breaks: [{ label: 'Gym', start: '12:00', end: '13:00' }] }), THURSDAY), 6 * 60 + 30);
  assert.equal(dayCapacityMinutes(settings, '2030-06-15'), 0); // a Saturday
  assert.deepEqual([durationLabel(540), durationLabel(390), durationLabel(45), durationLabel(0)], ['9h', '6h 30m', '45m', '0m']);
});

test('a day with more planned than it holds warns, naming the hours and how many tasks are due that week', () => {
  const tasks = [
    task(1, { planned_for: THURSDAY, estimate_minutes: 240 }),
    task(2, { planned_for: THURSDAY, estimate_minutes: 180 }),
    // No estimate: the usual 60 minutes. Due Friday, so it counts that week but cannot move past Friday.
    task(3, { planned_for: THURSDAY, due_date: '2030-06-14' }),
    task(4, { due_date: '2030-06-14', estimate_minutes: 60 }),
    task(5, { due_date: '2030-06-15', estimate_minutes: 30 })
  ];
  const report = capacityReport({ tasks, settings, today: TODAY, from: TODAY, to: addDays(TODAY, 6) });
  const thursday = report.days.find((day) => day.day === THURSDAY);
  assert.deepEqual([thursday.planned_minutes, thursday.capacity_minutes, thursday.over_minutes], [480, 360, 120]);
  assert.equal(thursday.message, 'Thursday has 8h planned in a 6h day, and 3 tasks are due that week.');
  const warning = report.warnings.find((item) => item.kind === 'day');
  assert.equal(warning.day, THURSDAY);
  // The lowest-ranked planned task goes first, to the next day with room, and one due that day or later stays unless it still fits.
  assert.deepEqual(thursday.moves.map((move) => [move.task_id, move.to]), [[2, '2030-06-14']]);
  assert.equal(thursday.suggestion, 'Push 1 task (3h) to Friday.');
  // Friday itself is not over, and a Saturday is a day off, so no warning for its due task.
  assert.equal(report.days.find((day) => day.day === '2030-06-14').overbooked, false);
  assert.equal(report.days.find((day) => day.day === '2030-06-15').capacity_minutes, 0);
});

test('late work counts against today, and a week over its hours warns even when no day is', () => {
  const late = [task(1, { due_date: '2030-06-03', estimate_minutes: 300 }), task(2, { planned_for: TODAY, estimate_minutes: 120 })];
  const today = capacityReport({ tasks: late, settings, today: TODAY, from: TODAY, to: TODAY });
  assert.equal(today.days[0].planned_minutes, 420);
  assert.equal(today.days[0].message, 'Today has 7h planned in a 6h day.');
  // The late task cannot move; the planned one can.
  assert.deepEqual(today.days[0].moves.map((move) => move.task_id), [2]);

  // Five days of 6 hours are within their limit; a sixth hour due on a day off makes the week 31h in 30h.
  const spread = ['2030-06-10', '2030-06-11', '2030-06-12', '2030-06-13', '2030-06-14'].map((day, index) => task(10 + index, { planned_for: day, estimate_minutes: 360 }));
  assert.equal(capacityReport({ tasks: spread, settings, today: TODAY, from: TODAY, to: addDays(TODAY, 6) }).warnings.length, 0);
  const crowded = capacityReport({ tasks: [...spread, task(50, { due_date: '2030-06-16', estimate_minutes: 60 })], settings, today: TODAY, from: TODAY, to: addDays(TODAY, 6) });
  // The only day over is a Sunday (a day off, which holds nothing), so the week is what warns.
  assert.deepEqual(crowded.warnings.map((item) => [item.kind, item.week_start]), [['week', TODAY]]);
  assert.match(crowded.warnings[0].message, /^This week has 31h planned in 30h of working time/);
});

test('the report is available to clients and one click moves the lowest-ranked work to the next day with room', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  await call('PATCH', '/planning/settings', { timezone: 'UTC', workdays: [0, 1, 2, 3, 4, 5, 6] });
  const today = dayOf(Date.now(), 'UTC');
  const tomorrow = addDays(today, 1);
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Big', planned_for: tomorrow, estimate_minutes: 240, focus: true });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Small', planned_for: tomorrow, estimate_minutes: 180 });
  const report = (await call('GET', `/capacity?from=${today}&to=${addDays(today, 5)}`)).json();
  assert.equal(report.warnings.length, 1);
  assert.equal(report.warnings[0].day, tomorrow);
  assert.match(report.warnings[0].message, /^Tomorrow has 7h planned in a 6h day/);
  assert.equal((await call('GET', '/capacity?from=nope')).statusCode, 400);
  assert.equal((await call('POST', '/capacity/relieve', {})).statusCode, 400);

  const moved = (await call('POST', '/capacity/relieve', { day: tomorrow })).json();
  assert.equal(moved.moved.length, 1);
  assert.equal(moved.moved[0].to, addDays(tomorrow, 1));
  assert.match(moved.message, /^Moved 1 task \(\d+h\)/);
  // Planned for the day after now, and nothing at a source was touched.
  const [first, second] = await Promise.all([store.getTask(1), store.getTask(2)]);
  assert.deepEqual([first.planned_for, second.planned_for].sort(), [addDays(tomorrow, 1), tomorrow].sort());
  assert.equal((await call('GET', `/capacity?from=${today}&to=${addDays(today, 5)}`)).json().warnings.length, 0);
  const again = (await call('POST', '/capacity/relieve', { day: tomorrow })).json();
  assert.deepEqual(again.moved, []);
});
