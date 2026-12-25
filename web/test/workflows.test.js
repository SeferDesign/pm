import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowByKey, workflowItems, workflows } from '../lib/workflows.js';
import { paletteCommands } from '../lib/palette-commands.js';

test('every workflow has a name, a page and a place in the palette', () => {
  const keys = new Set();
  for (const item of workflows) {
    assert.match(item.href, /^\/(workflows\/[a-z-]+(\/[a-z-]+)?|clients\/new)$/);
    assert.ok(item.label, `${item.key} has a name`);
    assert.ok(item.group === 'Actions', `${item.key} is in a palette group`);
    assert.ok(!keys.has(item.key), `${item.key} is listed once`);
    keys.add(item.key);
  }
});

test('the palette lists the workflows, and finds them by what they do', () => {
  assert.deepEqual(workflowItems('Actions').map((item) => item.key), ['new-meeting', 'scope-project', 'meeting-followup', 'client-pause', 'add-client', 'wrap-up', 'sweep-follow-ups']);
  assert.deepEqual(paletteCommands('monday').Actions.map((item) => item.href), ['/week']);
  assert.equal(workflowByKey('add-client').href, '/clients/new');
  assert.equal(workflowByKey('nope'), null);
  const everything = paletteCommands('');
  for (const item of workflows) assert.ok(everything.Actions.some((found) => found.key === item.key), `${item.key} is offered`);
  assert.deepEqual(paletteCommands('setup').Actions.map((item) => item.key), ['add-client']);
});
