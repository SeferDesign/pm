import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankCandidates } from '../src/planning/candidates.js';
import { freeSlotsByDay } from '../src/planning/availability.js';
import { proposeBlocks } from '../src/planning/rules.js';
import { validateBlocks } from '../src/planning/validate.js';
import { normalizePlanning } from '../src/planning/settings.js';
import { formatLocal, instantAt, toMinutes } from '../src/planning/time.js';

const tz = 'America/Chicago';
const at = (day, time) => instantAt(day, toMinutes(time), tz).getTime();
const local = (ms) => formatLocal(ms, tz).slice(5).replace('T', ' ');
let id = 0;
const task = (props) => ({ id: (id += 1), title: `Task ${id}`, state: 'open', kind: 'task', focus: false, client_name: 'Acme', ...props });

test('late, in-progress, planned and due-soon tasks are offered, most pressing first; the backlog is not', () => {
  id = 0;
  const tasks = [
    task({ title: 'plain backlog' }), task({ title: 'overdue', due_date: '2026-12-07' }), task({ title: 'working', state: 'active' }),
    task({ title: 'due today', due_date: '2026-12-09' }), task({ title: 'planned', planned_for: '2026-12-09' }), task({ title: 'starred', focus: true }),
    task({ title: 'due Friday', due_date: '2026-12-11' }), task({ title: 'urgent', state: 'active', priority: 'urgent' }), task({ title: 'done', state: 'done', due_date: '2026-12-01' }),
    task({ title: 'a PR', kind: 'pr', state: 'active' })
  ];
  const ranked = rankCandidates(tasks, { days: ['2026-12-09'], today: '2026-12-09' });
  assert.deepEqual(ranked.map((item) => item.title), ['overdue', 'planned', 'urgent', 'due today', 'working', 'starred', 'due Friday']);
  assert.match(ranked[0].why[0], /2 days overdue/);
  assert.equal(ranked.find((item) => item.title === 'due Friday').why[0], 'due 2026-12-11');
  assert.equal(ranked[0].estimated, true);
  // A weekly range reaches further: Friday's task is then due in the range.
  const week = rankCandidates(tasks, { days: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'], today: '2026-12-09' });
  assert.ok(week.find((item) => item.title === 'due Friday').score >= 70);
});

test('a task blocked by an open one ranks lower, and drops out unless it would score well anyway', () => {
  id = 0;
  const blocked = [{ id: 'ENG-1', title: 'Build it' }];
  const ranked = rankCandidates([
    task({ title: 'free', state: 'active' }), task({ title: 'blocked and started', state: 'active', blocked_by: blocked }),
    task({ title: 'blocked and starred', focus: true, blocked_by: blocked }), task({ title: 'blocked and overdue', due_date: '2026-12-07', blocked_by: blocked })
  ], { days: ['2026-12-09'], today: '2026-12-09' });
  assert.deepEqual(ranked.map((item) => item.title), ['free', 'blocked and overdue']);
  assert.match(ranked[1].why.at(-1), /blocked by ENG-1/);
});

test('the rule-based plan puts the most pressing work in the earliest free time and splits what does not fit', () => {
  id = 0;
  const settings = normalizePlanning({ breaks: [{ label: 'Lunch', start: '12:00', end: '12:30' }] });
  const days = freeSlotsByDay(['2026-12-09'], settings, [{ start: at('2026-12-09', '09:30'), end: at('2026-12-09', '10:30') }], tz);
  const candidates = rankCandidates([
    task({ title: 'late one', due_date: '2026-12-08', estimate_minutes: 60 }),
    task({ title: 'big one', state: 'active', estimate_minutes: 200 }),
    task({ title: 'small', focus: true, estimate_minutes: 30 })
  ], { days: ['2026-12-09'], today: '2026-12-09' });
  const { blocks, deferred } = proposeBlocks({ days, candidates, settings });
  // 8:30 to 9:20 before the meeting (9:30 less ten minutes of room), so the late task is split around it.
  assert.deepEqual(blocks.map((block) => [local(block.start), local(block.end), block.title]).slice(0, 2), [['12-09 08:30', '12-09 09:20', 'late one'], ['12-09 10:40', '12-09 10:50', 'late one']]);
  assert.match(blocks[0].reason, /part 1 of 2/);
  assert.equal(blocks.reduce((sum, block) => sum + (block.end - block.start) / 60_000, 0) <= 360, true);
  assert.deepEqual(deferred, []);
  // No block sits in a break, on a meeting, or overlaps another.
  assert.equal(validateBlocks(blocks, { slotsByDay: freeSlotsByDay(['2026-12-09'], settings, [{ start: at('2026-12-09', '09:30'), end: at('2026-12-09', '10:30') }], tz), taskIds: new Set(candidates.map((item) => item.id)) }).problems.length, 0);
});

test('a task with an estimate bigger than the day is deferred in part, and the daily cap is kept', () => {
  id = 0;
  const settings = normalizePlanning({ max_focus_minutes: 120, max_block_minutes: 60 });
  const days = freeSlotsByDay(['2026-12-09'], settings, [], tz);
  const candidates = rankCandidates([task({ title: 'huge', state: 'active', estimate_minutes: 300 }), task({ title: 'also', state: 'active', estimate_minutes: 30 })], { days: ['2026-12-09'], today: '2026-12-09' });
  const { blocks, deferred } = proposeBlocks({ days, candidates, settings });
  assert.equal(blocks.reduce((sum, block) => sum + (block.end - block.start) / 60_000, 0), 120);
  assert.ok(blocks.every((block) => (block.end - block.start) / 60_000 <= 60));
  assert.deepEqual(deferred.map((item) => item.task_id).sort(), [1, 2].filter((value) => value));
  assert.match(deferred[0].reason, /fits|no free time/);
});

test('a week plan keeps a planned day, never schedules after a due day, and spreads the rest', () => {
  id = 0;
  const settings = normalizePlanning({});
  const dayList = ['2026-12-07', '2026-12-08', '2026-12-09'];
  const days = freeSlotsByDay(dayList, settings, [], tz);
  const candidates = rankCandidates([
    task({ title: 'planned Tue', planned_for: '2026-12-08', estimate_minutes: 60 }),
    task({ title: 'due Mon', due_date: '2026-12-07', estimate_minutes: 60 }),
    task({ title: 'whenever', state: 'active', estimate_minutes: 60 })
  ], { days: dayList, today: '2026-12-07' });
  const { blocks } = proposeBlocks({ days, candidates, settings });
  const dayOfBlock = (title) => local(blocks.find((block) => block.title === title).start).slice(0, 5);
  assert.equal(dayOfBlock('planned Tue'), '12-08');
  assert.equal(dayOfBlock('due Mon'), '12-07');
});

test('validation rejects what cannot happen: wrong task, outside free time, overlap, too short', () => {
  const settings = normalizePlanning({});
  const slotsByDay = freeSlotsByDay(['2026-12-09'], settings, [{ start: at('2026-12-09', '10:00'), end: at('2026-12-09', '11:00') }], tz);
  const block = (task_id, from, to) => ({ task_id, start: at('2026-12-09', from), end: at('2026-12-09', to) });
  const { valid, problems } = validateBlocks([
    block(1, '08:30', '09:30'), block(1, '09:00', '09:40'), block(2, '10:15', '10:45'), block(9, '13:00', '14:00'),
    block(1, '07:00', '08:00'), block(1, '13:00', '13:02'), { task_id: 1, start: NaN, end: 5 }
  ], { slotsByDay, taskIds: new Set([1, 2]) });
  assert.deepEqual(valid.map((item) => [item.task_id, local(item.start)]), [[1, '12-09 08:30']]);
  assert.deepEqual(problems.map((item) => item.reason.split(' ').slice(0, 4).join(' ')).sort(), [
    'it does not have', 'it is not inside', 'it is not inside', 'it is not one', 'it is shorter than', 'it overlaps another block'
  ].sort());
});

test('a task with no estimate and no subtasks is 60 minutes, or the whole gap when the gap is 30 to 90', () => {
  const settings = normalizePlanning({});
  const at = (hour, minute = 0) => Date.UTC(2030, 5, 12, hour, minute);
  const run = (slots, candidate) => proposeBlocks({ days: [{ day: '2030-06-12', slots }], candidates: [{ id: 1, title: 'T', why: [], ...candidate }], settings });
  const minutes = (result) => result.blocks.map((block) => (block.end - block.start) / 60_000);
  assert.deepEqual(minutes(run([{ start: at(9), end: at(13) }], { estimate: null, flexible: true })), [60]);
  assert.deepEqual(minutes(run([{ start: at(9), end: at(10, 15) }], { estimate: null, flexible: true })), [75]);
  assert.deepEqual(minutes(run([{ start: at(9), end: at(9, 40) }], { estimate: null, flexible: true })), [40]);
  assert.equal(run([{ start: at(9), end: at(9, 20) }], { estimate: null, flexible: true }).deferred.length, 1);
  // A task with subtasks, or with an estimate, is not stretched.
  assert.deepEqual(minutes(run([{ start: at(9), end: at(10, 15) }], { estimate: null, flexible: false })), [60]);
  assert.deepEqual(minutes(run([{ start: at(9), end: at(10, 15) }], { estimate: 45, flexible: false })), [45]);
});
