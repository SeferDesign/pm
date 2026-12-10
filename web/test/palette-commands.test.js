import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paletteCommands } from '../lib/palette-commands.js';

test('New task is offered as soon as the palette opens, without the pages', () => {
  const found = paletteCommands('');
  assert.deepEqual(found.Create.map((item) => item.label), ['New task']);
  assert.deepEqual(found['Go to'], []);
});

test('typing finds the action and the pages by name', () => {
  assert.deepEqual(paletteCommands('new').Create.map((item) => item.label), ['New task']);
  assert.deepEqual(paletteCommands('github').Create.map((item) => item.label), ['New task']);
  assert.deepEqual(paletteCommands('NOTE')['Go to'].map((item) => item.href), ['/notes']);
  assert.deepEqual(paletteCommands('zzz'), { Create: [], 'Go to': [] });
});
