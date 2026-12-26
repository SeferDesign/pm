import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, dayCapacity, unplanned, placement, resizedBlock, draggedStart, clock, localizeTimes, parseClock, dayLabel, following, layoutLanes, minutesOfLocal, planningDay, previous, toClock } from '../lib/plan.js';
import { durationText } from '../lib/format.js';
import { mondayOf } from '../lib/schedule.js';

test('times and days read the way a person says them', () => {
  assert.deepEqual([clock('09:30', 'en-US'), clock('2026-12-09T13:00', 'en-US'), clock('00:15', 'en-US'), clock('12:00', 'en-US')], ['9:30 AM', '1 PM', '12:15 AM', '12 PM']);
  assert.equal(clock('20:50', 'en-GB'), '20:50');
  assert.deepEqual(['8:50pm', '8:50 PM', '20:50', '8pm', '12am', '25:00', 'noon'].map(parseClock), ['20:50', '20:50', '20:50', '20:00', '00:00', null, null]);
  assert.equal(dayLabel('2026-12-09'), 'Wed, Dec 9');
  assert.deepEqual([durationText(45), durationText(60), durationText(90), durationText(125)], ['45m', '1h', '1h 30m', '2h 5m']);
  assert.deepEqual([minutesOfLocal('2026-12-09T09:30'), toClock(570)], [570, '09:30']);
  assert.deepEqual([previous('2026-12-09', 'day'), following('2026-12-09', 'week'), mondayOf('2026-12-09')], ['2026-12-08', '2026-12-16', '2026-12-07']);
});

test('edits move and resize blocks, and removed ones disappear', () => {
  const blocks = [
    { id: 'a', start_local: '2026-12-09T09:00', end_local: '2026-12-09T09:45', minutes: 45 },
    { id: 'b', start_local: '2026-12-09T10:00', end_local: '2026-12-09T11:00', minutes: 60 },
    { id: 'c', start_local: '2026-12-09T13:00', end_local: '2026-12-09T14:00', minutes: 60 }
  ];
  const edited = applyEdits(blocks, { a: { start: '09:30', minutes: 30 }, b: { removed: true } });
  assert.deepEqual(edited.map((block) => [block.id, block.start_local.slice(11), block.end_local.slice(11), block.minutes]), [['a', '09:30', '10:00', 30], ['c', '13:00', '14:00', 60]]);
  assert.equal(applyEdits(blocks, {}).length, 3);
});

test('a lock is an edit like any other, and a block left alone keeps the one it has', () => {
  const blocks = [{ id: 'a', start_local: '2026-12-09T09:00', end_local: '2026-12-09T10:00', minutes: 60, pinned: false }, { id: 'b', start_local: '2026-12-09T11:00', end_local: '2026-12-09T12:00', minutes: 60, pinned: true }];
  assert.deepEqual(applyEdits(blocks, { a: { pinned: true }, b: { start: '11:30' } }).map((block) => [block.id, block.pinned, block.start_local.slice(11)]), [['a', true, '09:00'], ['b', true, '11:30']]);
  assert.deepEqual(applyEdits(blocks, { b: { pinned: false } }).map((block) => block.pinned), [false, false]);
});

test('a dragged block snaps to five minutes and stays in the day on view', () => {
  assert.equal(draggedStart(540, 17, 60), 555);
  assert.equal(draggedStart(540, -1000, 60, { from: 480, to: 1080 }), 480);
  assert.equal(draggedStart(540, 1000, 60, { from: 480, to: 1080 }), 1020);
});

test('dragging a block\'s top or bottom edge changes when it starts or how long it is, keeping the other edge', () => {
  // A block 09:00 to 10:00 (540 for 60), in a day on view from 08:00 to 17:00.
  const edge = (side, delta) => resizedBlock(540, 60, side, delta, { from: 480, to: 1020 });
  assert.deepEqual([edge('top', -22), edge('top', 20), edge('bottom', 17), edge('bottom', -20)], [{ start: 520, minutes: 80 }, { start: 560, minutes: 40 }, { start: 540, minutes: 75 }, { start: 540, minutes: 40 }]);
  // Never shorter than five minutes (the other edge stays), longer than eight hours, or out of the day on view.
  assert.deepEqual([edge('top', 500), edge('bottom', -500), edge('top', -500), edge('bottom', 900)], [{ start: 595, minutes: 5 }, { start: 540, minutes: 5 }, { start: 480, minutes: 120 }, { start: 540, minutes: 480 }]);
});

test('a block can go anywhere, but is flagged outside free time or on another block, and refused past midnight', () => {
  const day = '2026-12-09';
  const free = [{ start_local: `${day}T08:30`, end_local: `${day}T10:00` }, { start_local: `${day}T11:00`, end_local: `${day}T16:30` }];
  const mine = { id: 'a', start_local: `${day}T09:00`, end_local: `${day}T10:00`, minutes: 60 };
  const other = { id: 'b', start_local: `${day}T13:00`, end_local: `${day}T14:00`, minutes: 60 };
  const place = (start) => placement(mine, start, { blocks: [mine, other], free });
  assert.deepEqual([510, 540, 660, 840, 930].map(place), ['ok', 'ok', 'ok', 'ok', 'ok']);
  // Over the meeting, or past the end of free time: allowed, and flagged. On another block: allowed, and flagged. Past midnight: blocked.
  assert.deepEqual([570, 600, 931, 300].map(place), ['busy', 'busy', 'busy', 'busy']);
  assert.deepEqual([780, 750].map(place), ['overlap', 'overlap']);
  assert.deepEqual([1400].map(place), ['blocked']);
});

test('items that overlap sit side by side, and the rest keep the full width', () => {
  const lane = (items) => layoutLanes(items).map(({ lane: at, lanes }) => `${at}/${lanes}`);
  assert.deepEqual(lane([]), []);
  assert.deepEqual(lane([{ top: 0, bottom: 50 }, { top: 50, bottom: 100 }]), ['0/1', '0/1']);
  assert.deepEqual(lane([{ top: 0, bottom: 60 }, { top: 30, bottom: 90 }]), ['0/2', '1/2']);
  // A third item reuses the first lane once it is free, and the group keeps the widest count.
  assert.deepEqual(lane([{ top: 0, bottom: 40 }, { top: 10, bottom: 100 }, { top: 50, bottom: 80 }, { top: 200, bottom: 230 }]), ['0/2', '1/2', '0/2', '0/1']);
  // Input order does not matter, and the answer follows the input.
  assert.deepEqual(lane([{ top: 30, bottom: 90 }, { top: 0, bottom: 60 }]), ['1/2', '0/2']);
});

test('times inside a sentence are shown in the reader\'s format, once, and dates are left alone', () => {
  assert.equal(localizeTimes("It's already 21:47, free until 23:00.", 'en-US'), "It's already 9:47 PM, free until 11 PM.");
  assert.equal(localizeTimes("It's already 9:47 PM, free until 11 PM.", 'en-US'), "It's already 9:47 PM, free until 11 PM.");
  assert.equal(localizeTimes('Free 08:30 to 16:30', 'en-GB'), 'Free 8:30 to 16:30');
  assert.equal(localizeTimes('Planned 2026-12-09T09:30, ratio 3:1', 'en-US'), 'Planned 2026-12-09T09:30, ratio 3:1');
});

test('the planner opens on tomorrow from 2pm local time', () => {
  const at = (iso, zone) => planningDay(new Date(iso), zone);
  assert.equal(at('2026-12-11T09:00:00Z', 'UTC'), '2026-12-11');
  assert.equal(at('2026-12-11T13:59:00Z', 'UTC'), '2026-12-11');
  assert.equal(at('2026-12-11T14:00:00Z', 'UTC'), '2026-12-12');
  assert.equal(at('2026-12-31T23:30:00Z', 'UTC'), '2027-01-01');
  // 2pm in Sydney (UTC+11 in December) is 03:00 UTC.
  assert.equal(at('2026-12-11T02:59:00Z', 'Australia/Sydney'), '2026-12-11');
  assert.equal(at('2026-12-11T03:00:00Z', 'Australia/Sydney'), '2026-12-12');
});

test("a day's capacity is the working day less meetings and lunch, counted once where they overlap", () => {
  const event = (start, end, extra = {}) => ({ busy: true, start_local: `2026-12-14T${start}`, end_local: `2026-12-14T${end}`, ...extra });
  const day = { day: '2026-12-14', lunch: event('12:00', '13:00'), events: [event('08:00', '10:00'), event('09:30', '10:30'), event('14:00', '15:00', { ignored: true }), event('15:00', '16:00', { free: true })] };
  assert.deepEqual(dayCapacity(day, [{ start_local: '2026-12-14T10:30', minutes: 90 }, { start_local: '2026-12-15T09:00', minutes: 60 }], { work_start: '09:00', work_end: '17:00' }), { planned: 90, capacity: 330, free: 240 });
  assert.equal(dayCapacity({ day: '2026-12-14', events: [] }, [{ start_local: '2026-12-14T09:00', minutes: 600 }], {}).free, -120);
});

test('the unplanned tray lists what did not fit first, then what else can be added', () => {
  const plan = {
    by: 'task',
    candidates: [{ id: 1, title: 'Planned', estimate: 60 }, { id: 2, title: 'Left', estimate: 30 }, { id: 3, title: 'Too long', estimate: 600 }],
    deferred: [{ task_id: 3, reason: 'no room' }]
  };
  const list = unplanned(plan, [{ task_id: 1 }]);
  assert.deepEqual(list.map((item) => [item.title, item.reason, item.body]), [['Too long', 'no room', { task_id: 3 }], ['Left', null, { task_id: 2 }]]);
});

test("a plan by project offers projects, and keeps a deferred task whose project is already in", () => {
  const plan = { by: 'project', projects: [{ key: 'p4', title: 'Shop', client: 'Acme', project: 'Shop' }, { key: 'c2', title: 'Other', client: 'Other', project: null }], candidates: [{ id: 9, title: 'Done elsewhere', client: 'Zed', project: 'Site' }], deferred: [{ task_id: 9, reason: 'no room' }] };
  assert.deepEqual(unplanned(plan, []).map((item) => item.body), [null, { project_id: 4 }, { client_id: 2 }]);
});
