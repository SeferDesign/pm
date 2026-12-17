import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftsFrom, groupTasks, keptMilestones, summaryText, taskBody } from '../lib/scope.js';

const proposal = {
  project: { name: 'Portal', description: 'A portal', target_date: '2027-03-01' },
  milestones: [{ name: 'Beta', date: '2027-01-15' }, { name: 'Launch', date: '2027-03-01' }],
  tasks: [
    { title: 'Ship it', body: '', estimate_minutes: 120, due_date: '2027-03-01', milestone: 'Launch' },
    { title: 'Build it', body: 'Details', estimate_minutes: 240, due_date: null, milestone: 'Beta' },
    { title: 'Talk to Dana', body: '', estimate_minutes: null, due_date: null, milestone: null }
  ]
};

test('the proposal becomes drafts, each task pointing at its milestone by id', () => {
  const drafts = draftsFrom(proposal);
  assert.deepEqual([drafts.name, drafts.targetDate, drafts.milestones.map((mark) => mark.id)], ['Portal', '2027-03-01', ['m0', 'm1']]);
  assert.deepEqual(drafts.tasks.map((task) => [task.title, task.milestone, task.keep]), [['Ship it', 'm1', true], ['Build it', 'm0', true], ['Talk to Dana', '', true]]);
});

test('tasks are grouped under their milestones by day, the rest last; a removed milestone puts its tasks under none', () => {
  const drafts = draftsFrom(proposal);
  const groups = groupTasks(drafts.tasks, drafts.milestones);
  assert.deepEqual(groups.map((group) => [group.milestone?.name ?? null, group.items.map((item) => item.task.title)]), [['Beta', ['Build it']], ['Launch', ['Ship it']], [null, ['Talk to Dana']]]);
  assert.deepEqual(groups[1].items.map((item) => item.index), [0]);
  drafts.milestones[0].keep = false;
  assert.deepEqual(groupTasks(drafts.tasks, drafts.milestones).map((group) => group.items.length), [1, 2]);
  assert.deepEqual(keptMilestones(drafts.milestones).map((mark) => mark.name), ['Launch']);
});

test('the summary counts the tasks that will be made and their estimates', () => {
  const drafts = draftsFrom(proposal);
  assert.equal(summaryText(drafts.tasks), '3 tasks · 6h estimated');
  drafts.tasks[0].keep = false;
  drafts.tasks[1].title = '  ';
  assert.equal(summaryText(drafts.tasks), '1 task');
});

test('a task is sent with its estimate, and its due date only where the place has due dates', () => {
  const task = { title: ' Ship it ', body: ' ', minutes: 120, due: '2027-03-01' };
  assert.deepEqual(taskBody(task, { dueAllowed: true }), { title: 'Ship it', estimate_minutes: 120, due_date: '2027-03-01' });
  assert.deepEqual(taskBody({ ...task, body: 'Notes', minutes: null }, { dueAllowed: false }), { title: 'Ship it', body: 'Notes' });
});
