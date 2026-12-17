import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowByKey, workflowItems, workflows } from '../lib/workflows.js';
import { paletteCommands } from '../lib/palette-commands.js';

test('every workflow has a name, a hint, a page and a place in the palette', () => {
  const keys = new Set();
  for (const item of workflows) {
    assert.match(item.href, /^\/workflows\/[a-z-]+(\/[a-z-]+)?$/);
    assert.ok(item.label && item.hint, `${item.key} says what it is`);
    assert.ok(['Create', 'Commands'].includes(item.group), `${item.key} is in a palette group`);
    assert.ok(!keys.has(item.key), `${item.key} is listed once`);
    keys.add(item.key);
  }
});

test('the palette lists the workflows of each group, and finds them by what they do', () => {
  assert.deepEqual(workflowItems('Create').map((item) => item.key), ['new-meeting', 'scope-project', 'meeting-followup', 'client-pause', 'onboard-client', 'wrap-up', 'sweep-follow-ups']);
  assert.deepEqual(workflowItems('Commands').map((item) => item.key), ['start-of-week']);
  assert.deepEqual(paletteCommands('monday').Commands.map((item) => item.href), ['/workflows/start-of-week']);
  assert.equal(workflowByKey('onboard-client').href, '/workflows/onboarding');
  assert.equal(workflowByKey('nope'), null);
  const everything = paletteCommands('');
  for (const item of workflows) assert.ok([...everything.Create, ...everything.Commands].some((found) => found.key === item.key), `${item.key} is offered`);
  assert.deepEqual(paletteCommands('setup').Create.map((item) => item.key), ['onboard-client']);
});
