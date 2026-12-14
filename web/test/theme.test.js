import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themeOf, themeOptions } from '../lib/theme.js';

test('the system is the default theme; only light and dark are forced', () => {
  assert.equal(themeOf(undefined), 'system');
  assert.equal(themeOf(''), 'system');
  assert.equal(themeOf('purple'), 'system');
  assert.equal(themeOf('light'), 'light');
  assert.equal(themeOf('dark'), 'dark');
  assert.deepEqual(themeOptions.map(([value]) => value), ['light', 'dark', 'system']);
});
