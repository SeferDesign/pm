import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlanOutput, planSchema, planningRequest } from '../src/planning/claude.js';
import { freeSlotsByDay } from '../src/planning/availability.js';
import { normalizePlanning } from '../src/planning/settings.js';
import { instantAt, toMinutes } from '../src/planning/time.js';

const tz = 'America/Chicago';
const at = (day, time) => instantAt(day, toMinutes(time), tz).getTime();

test('the request carries the calendar with titles, the free slots, the tasks, the preferences and the change asked for', () => {
  const settings = normalizePlanning({ preferences: 'No client calls before 10.' });
  const events = [{ start: at('2026-12-09', '10:00'), end: at('2026-12-09', '11:00'), title: 'Call with Globex', calendar_name: 'Work', busy: true }, { start: at('2026-12-09', '09:00'), end: at('2026-12-09', '09:30'), title: 'Birthday', busy: false }];
  const slots = freeSlotsByDay(['2026-12-09'], settings, events.filter((event) => event.busy), tz)[0].slots;
  const request = planningRequest({
    days: [{ day: '2026-12-09', events, slots }], zone: tz, now: at('2026-12-09', '08:00'), settings,
    candidates: [{ id: 7, title: 'Fix the footer', client: 'Acme', project: 'Site', state: 'active', due: '2026-12-08', planned: null, estimate: null, why: ['1 day overdue', 'in progress'] }],
    instruction: 'Move the footer fix to the afternoon', previous: { blocks: [{ task_id: 7, title: 'Fix the footer', start: at('2026-12-09', '08:30'), end: at('2026-12-09', '09:15') }] }
  });
  assert.match(request.prompt, /- 10:00-11:00 Call with Globex \[Work\]/);
  assert.doesNotMatch(request.prompt, /Birthday/); // not busy, so not part of the calendar it plans around
  assert.match(request.prompt, /- 2026-12-09T08:30 to 09:50/);
  assert.match(request.prompt, /- 7 \| Fix the footer \| Acme \/ Site \| active \| 2026-12-08 \| - \| none \| 1 day overdue, in progress/);
  assert.match(request.prompt, /No client calls before 10\./);
  assert.match(request.prompt, /## Change asked for\nMove the footer fix to the afternoon/);
  assert.match(request.prompt, /## The plan so far\n- 2026-12-09T08:30 to 09:15: task 7/);
  assert.deepEqual(planSchema.required, ['summary', 'blocks', 'deferred']);
  assert.equal(request.model, null);
});

test('Claude\'s answer is read strictly: odd blocks and unknown tasks are dropped, not guessed at', () => {
  const titles = new Map([[7, 'Fix the footer'], [8, 'Write copy']]);
  const parsed = parsePlanOutput({
    summary: 'A light day.',
    blocks: [
      { task_id: 7, start: '2026-12-09T08:30', end: '2026-12-09T09:15', reason: 'overdue' },
      { task_id: 99, start: '2026-12-09T09:30', end: '2026-12-09T10:00', reason: 'invented' },
      { task_id: 8, start: 'soon', end: 'later', reason: 'bad times' }
    ],
    deferred: [{ task_id: 8, reason: 'no room' }, { task_id: 99, reason: 'ghost' }]
  }, { zone: tz, titles });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.blocks.map((block) => [block.task_id, block.title, block.start === at('2026-12-09', '08:30')]), [[7, 'Fix the footer', true]]);
  assert.deepEqual(parsed.deferred, [{ task_id: 8, title: 'Write copy', reason: 'no room' }]);
  // Dropped blocks are named by what a person knows (the task's title), never by an id or raw JSON.
  assert.deepEqual(parsed.dropped, ['a block for something that is not one of the tasks pm offered', 'Write copy was dropped: the AI gave it no usable start or end']);
  // Text with the JSON inside it still works; nonsense does not.
  assert.equal(parsePlanOutput('Here you go: {"summary":"x","blocks":[],"deferred":[]}', { zone: tz, titles }).ok, true);
  assert.equal(parsePlanOutput('no plan', { zone: tz, titles }).ok, false);
  assert.equal(parsePlanOutput({ summary: 'x' }, { zone: tz, titles }).ok, false);
});
