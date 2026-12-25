import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attentionLists, paletteCommands } from '../lib/palette-commands.js';

test('New Task and the commands are offered as soon as the palette opens, without the pages', () => {
  const found = paletteCommands('');
  assert.deepEqual(found.Create.map((item) => item.label), ['New Task', 'New Meeting', 'Scope a Project', 'Meeting Follow-up', 'Hand Off or Pause a Client', 'Onboard Client', 'Wrap Up a Merged PR', 'Sweep Follow-ups']);
  assert.deepEqual(found.Commands.map((item) => item.label), ['Sync All Sources', 'Plan My Day', 'Decide What Needs Me', 'Waiting on Others', 'End of Day', 'Week', 'Notes', 'Settings']);
  assert.deepEqual(found['Go to'], []);
});

test('Wrap Up a Merged PR opens its workflow and is found by what it does', () => {
  const [wrapUp] = paletteCommands('shipped').Create;
  assert.deepEqual([wrapUp.label, wrapUp.href], ['Wrap Up a Merged PR', '/workflows/wrap-up']);
  assert.deepEqual(paletteCommands('release').Create.map((item) => item.key), ['wrap-up']);
});

test('a command is found by what it does', () => {
  assert.deepEqual(paletteCommands('calendar').Commands.map((item) => item.label), ['Plan My Day']);
  assert.deepEqual(paletteCommands('refresh').Commands.map((item) => item.action), ['sync']);
  // The sweep is a workflow (with New Meeting and Onboard Client), found by the words for what it does.
  assert.deepEqual(paletteCommands('chase').Create.map((item) => [item.label, item.href]), [['Sweep Follow-ups', '/workflows/waiting-sweep']]);
  assert.deepEqual(paletteCommands('nudge').Create.map((item) => item.key), ['sweep-follow-ups']);
});

test('Scope a Project is found by what you bring to it', () => {
  for (const word of ['scope', 'transcript', 'milestones']) assert.deepEqual(paletteCommands(word).Create.map((item) => item.href), ['/workflows/scope'], word);
});

test('typing finds the action and the pages by name', () => {
  assert.deepEqual(paletteCommands('new').Create.map((item) => item.label), ['New Task', 'New Meeting', 'Scope a Project', 'Onboard Client']);
  assert.deepEqual(paletteCommands('github').Create.map((item) => item.label), ['New Task']);
  assert.deepEqual(paletteCommands('NOTE')['Go to'].map((item) => item.href), ['/notes']);
  assert.deepEqual(paletteCommands('zzz'), { Create: [], Commands: [], 'Go to': [] });
});

test('before you type, what needs you is listed once, most urgent first', () => {
  const task = (id, extra = {}) => ({ id, title: `Task ${id}`, client_name: 'Acme', project_name: 'Site', ...extra });
  const lists = attentionLists({
    overview: {
      agents: [task(1, { thread_status: 'needs_you' }), task(2, { thread_status: 'working' })],
      focus: [task(1), task(3)],
      active: [task(3), task(4), task(5)]
    },
    scheduled: [task(6, { due_date: '2026-12-11' }), task(7, { due_date: '2026-12-12' }), task(8, { due_date: '2026-12-20' })],
    today: '2026-12-12'
  });
  assert.deepEqual(lists.map(([title, items]) => [title, items.map((item) => item.key)]), [
    ['Needs you', ['n1']], ['Focus', ['f3']], ['Due or planned', ['d6', 'd7']], ['In progress', ['a4', 'a5']]
  ]);
  assert.equal(lists[0][1][0].href, '/tasks/1');
  assert.equal(lists[0][1][0].hint, 'Acme · Site');
  assert.deepEqual(lists[0][1][0].agent, { taskId: 1, repos: undefined, hasThread: true });
  assert.deepEqual(attentionLists({ overview: {}, scheduled: [], today: '2026-12-12' }), []);
});

test('saved Tasks views are commands that open the page that way', async () => {
  const { viewCommands } = await import('../lib/palette-commands.js');
  const views = [{ id: 'a1', name: 'Overdue for Dana', filters: { due: 'overdue' } }, { id: 'b2', name: 'Focus', filters: { focus: 'true' } }];
  assert.deepEqual(viewCommands(views, '').map((item) => [item.label, item.href]), [['Overdue for Dana', '/tasks/views/a1'], ['Focus', '/tasks/views/b2']]);
  assert.deepEqual(viewCommands(views, 'dana').map((item) => item.key), ['view-a1']);
  assert.deepEqual(viewCommands(views, 'saved view').length, 2);
  assert.deepEqual(viewCommands(views, 'zzz'), []);
  assert.deepEqual(viewCommands(undefined, ''), []);
});
