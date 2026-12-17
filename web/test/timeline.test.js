import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTimeline, monthTicks, positionOf, progressText, projectLine, targetSourceText, targetSummary, timelineSpan } from '../lib/timeline.js';

const project = {
  start_date: '2026-10-01', target_date: '2026-12-31', target_date_source: 'pm',
  milestones: [{ name: 'Alpha', date: '2026-11-01', source: 'pm' }, { name: 'Beta', date: '2026-11-03', source: 'github' }, { name: 'Launch prep', date: '2026-12-15', source: 'linear' }]
};

test('a project has a timeline when it has a target date or a milestone', () => {
  assert.equal(hasTimeline(project), true);
  assert.equal(hasTimeline({ milestones: [{ name: 'x', date: '2026-12-01' }] }), true);
  assert.equal(hasTimeline({ milestones: [] }), false);
});

test('projects share a span from the earliest day to the latest, with today in it, and days map to places on the line', () => {
  const span = timelineSpan([project, { start_date: '2026-09-01', milestones: [], target_date: null }, { start_date: '2026-08-01', target_date: '2026-09-30', milestones: [] }], '2026-11-20');
  // The second has no dates to draw, so August is the earliest; the last is the end of December.
  assert.deepEqual([span.start, span.end], ['2026-08-01', '2026-12-31']);
  assert.ok(positionOf('2026-08-01', span) > 0 && positionOf('2026-12-31', span) < 100);
  assert.ok(positionOf('2026-10-01', span) < positionOf('2026-11-20', span));
  // Today outside every project still widens the span, so a late project shows where we are.
  assert.equal(timelineSpan([project], '2027-02-01').end, '2027-02-01');
  // One day is still a line.
  assert.ok(timelineSpan([{ target_date: '2026-12-01', milestones: [] }], '2026-12-01').days >= 7);
});

test('a line puts the target last, and keeps close labels on different rows', () => {
  const span = timelineSpan([project], '2026-11-20');
  const line = projectLine(project, span, '2026-11-20');
  assert.deepEqual(line.marks.map((mark) => mark.name), ['Alpha', 'Beta', 'Launch prep', 'Target']);
  assert.notEqual(line.marks[0].row, line.marks[1].row, 'Alpha and Beta are two days apart');
  assert.ok(line.rows >= 2);
  assert.ok(line.from < line.marks[0].position && line.to === line.marks.at(-1).position);
  assert.equal(line.passed, Math.round((50 / 91) * 100));
  assert.equal(projectLine(project, span, '2027-01-05').passed, 100);
  assert.equal(projectLine(project, span, '2026-09-01').passed, 0);
});

test('months are marked along a long span and not along a short one', () => {
  const ticks = monthTicks(timelineSpan([project], '2026-11-20'));
  assert.deepEqual(ticks.map((tick) => tick.label), ['Nov', 'Dec']);
  assert.deepEqual(monthTicks(timelineSpan([{ start_date: '2026-12-01', target_date: '2026-12-10', milestones: [] }], '2026-12-05')), []);
});

test('the words say when it is due, how far along it is, and where a date came from', () => {
  assert.equal(targetSummary({ target_date: null }, '2026-12-17'), null);
  assert.equal(targetSummary({ target_date: '2026-12-17' }, '2026-12-17'), 'Due today');
  assert.equal(targetSummary({ target_date: '2026-12-20' }, '2026-12-17'), 'Due Dec 20 (in 3 days)');
  assert.equal(targetSummary({ target_date: '2026-12-16' }, '2026-12-17'), 'Was due yesterday (1 day ago)');
  assert.equal(progressText({ done: 7, total: 12 }), '7 of 12 done');
  assert.equal(progressText({ done: 0, total: 0 }), null);
  assert.equal(targetSourceText({ target_date: '2026-12-01', target_date_source: 'linear' }, { linear: 'Linear' }), 'from Linear');
  assert.equal(targetSourceText({ target_date: '2026-12-01', target_date_source: 'pm' }, {}), null);
});
