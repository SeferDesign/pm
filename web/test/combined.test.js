import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageTitle, pageTitleDate } from '../lib/plan.js';
import { blockLabel, blockProjectId, blockTaskIds, combinedRows, freeSpans, isPlanned } from '../lib/combined.js';

const day = '2026-12-14';
const task = (id, fields = {}) => ({ id, state: 'open', title: `Task ${id}`, ...fields });
const event = (key, start, end, fields = {}) => ({ key, title: key, all_day: false, start_local: `${day}T${start}`, end_local: `${day}T${end}`, days: [day], ...fields });
const block = (id, start, end, fields = {}) => ({ id, title: id, start_local: `${day}T${start}`, end_local: `${day}T${end}`, minutes: 60, ...fields });
const names = (rows) => rows.map((row) => (row.kind === 'event' ? `event:${row.event.key}` : row.kind === 'task' ? `task:${row.task.id}` : row.kind === 'lunch' ? 'lunch' : `block:${row.block.id}[${row.tasks.map((item) => item.id)}]`));

test('tasks sit beside their blocks and events fall in time order', () => {
  const rows = combinedRows({
    day, today: day,
    tasks: [task(1), task(2), task(3), task(4, { due_date: '2026-12-10' })],
    events: [event('offsite', '00:00', '23:59', { all_day: true }), event('standup', '09:00', '09:15'), event('sync', '11:30', '12:00')],
    blocks: [block('b2', '10:00', '11:00', { task_id: 2 }), block('b1', '08:30', '09:00', { task_id: 1 }), block('b3', '13:00', '14:00', { tasks: [{ id: 3 }, { id: 1 }] })]
  });
  assert.deepEqual(names(rows), ['event:offsite', 'task:4', 'block:b1[1]', 'event:standup', 'block:b2[2]', 'event:sync', 'block:b3[3]']);
});

test('a block with no task in the list keeps its row, an event at a block\'s time comes first, and other days\' blocks are left out', () => {
  const rows = combinedRows({ day, tasks: [], events: [event('call', '09:00', '09:30')], blocks: [block('b1', '09:00', '10:00', { task_id: 9 }), { ...block('later', '09:00', '10:00'), start_local: '2026-12-15T09:00' }] });
  assert.deepEqual(names(rows), ['event:call', 'block:b1[]']);
});

test('the assumed lunch sits in time order across both columns', () => {
  const rows = combinedRows({ day, tasks: [], events: [], blocks: [block('am', '09:00', '11:30'), block('pm', '13:00', '14:00')], lunch: { start_local: `${day}T12:00`, end_local: `${day}T12:30` } });
  assert.deepEqual(names(rows), ['block:am[]', 'lunch', 'block:pm[]']);
});

test('free time is what the day has left between events, blocks and lunch', () => {
  const at = (span) => [Number(span.start_local.slice(11, 13)) * 60 + Number(span.start_local.slice(14, 16)), Number(span.end_local.slice(11, 13)) * 60 + Number(span.end_local.slice(14, 16))];
  const spans = freeSpans({
    day, workStart: '09:00', workEnd: '17:00',
    events: [event('standup', '09:00', '09:30'), event('offsite', '00:00', '23:59', { all_day: true }), event('hold', '10:00', '11:00', { free: true })],
    blocks: [block('b', '10:00', '12:00'), block('c', '14:00', '15:50')], lunch: { start_local: `${day}T12:00`, end_local: `${day}T12:30` }
  });
  assert.deepEqual(spans.map(at), [[570, 600], [750, 840], [950, 1020]]);
  assert.deepEqual(freeSpans({ day, workStart: '09:00', workEnd: '17:00', after: 900 }).map(at), [[900, 1020]]);
  assert.deepEqual(freeSpans({ day, workStart: '09:00', workEnd: '10:00', blocks: [block('b', '09:00', '09:50')] }), []);
});

test('free time sits in time order with the rest', () => {
  const rows = combinedRows({ day, events: [event('standup', '09:00', '09:30')], blocks: [block('b', '10:00', '11:00')], free: [{ start_local: `${day}T09:30`, end_local: `${day}T10:00` }] });
  assert.deepEqual(rows.map((row) => row.kind), ['event', 'free', 'slot']);
});

test('a block says Client - Project, or its own title when the tasks differ or there are none', () => {
  const plain = block('Code Audit', '09:00', '10:00');
  const of = (id, client, project) => task(id, { client_name: client, project_name: project });
  assert.equal(blockLabel(plain, [of(1, 'Rachel Paul', 'Meal Plans'), of(2, 'Rachel Paul', 'Meal Plans')]), 'Rachel Paul - Meal Plans');
  assert.equal(blockLabel(plain, [of(1, 'Rachel Paul', null)]), 'Rachel Paul');
  assert.equal(blockLabel(plain, [of(1, 'Rachel Paul', 'Meal Plans'), of(2, 'Hooli', 'Promo')]), 'Code Audit');
  assert.equal(blockLabel(plain, [of(1, null, null)]), 'Code Audit');
  assert.equal(blockLabel(plain, []), 'Code Audit');
});

test('a block opens the project its tasks share, and none when they have no project or span several', () => {
  assert.equal(blockProjectId([task(1, { project_id: 7 }), task(2, { project_id: 7 })]), 7);
  assert.equal(blockProjectId([task(1, { project_id: 7 }), task(2, { project_id: 8 })]), null);
  assert.equal(blockProjectId([task(1, { project_id: null })]), null);
  assert.equal(blockProjectId([]), null);
});

test('a plan is combinable once made and with blocks on the day; a block\'s tasks are its own and the project\'s, once each', () => {
  assert.equal(isPlanned(null, day), false);
  assert.equal(isPlanned({ status: 'drafting', blocks: [block('b', '09:00', '10:00')] }, day), false);
  assert.equal(isPlanned({ status: 'proposed', blocks: [] }, day), false);
  assert.equal(isPlanned({ status: 'proposed', blocks: [block('b', '09:00', '10:00')] }, day), true);
  assert.deepEqual(blockTaskIds({ task_id: 1, tasks: [{ id: 1 }, { id: 2 }] }), [1, 2]);
});

test('the page is named for the day when it is near, else by its date', () => {
  assert.equal(pageTitle('2026-12-14', '2026-12-14'), 'Today');
  assert.equal(pageTitle('2026-12-15', '2026-12-14'), 'Tomorrow');
  assert.equal(pageTitle('2026-12-13', '2026-12-14'), 'Yesterday');
  assert.equal(pageTitle('2026-12-16', '2026-12-14'), 'Wed, Dec 16');
  assert.equal(pageTitleDate('2026-12-15', '2026-12-14'), 'Tue, Dec 15');
  assert.equal(pageTitleDate('2026-12-16', '2026-12-14'), null);
});

test('a location that is only a link is not a place', async () => {
  const { eventPlace } = await import('../lib/format.js');
  assert.equal(eventPlace('https://app.clickup.com/90141390162/chat/r/2kydgxaj-16734/syncup'), null);
  assert.equal(eventPlace('https://meet.google.com/abc-defg-hij'), null);
  assert.equal(eventPlace('205 S Hawthorne'), '205 S Hawthorne');
  assert.equal(eventPlace('Room 3, https://meet.google.com/abc'), 'Room 3, https://meet.google.com/abc');
  assert.equal(eventPlace(''), null);
});
