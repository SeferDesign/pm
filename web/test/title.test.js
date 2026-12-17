import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canEditTitle, cleanTitle } from '../lib/format.js';

test('a typed title is one line with single spaces', () => {
  assert.equal(cleanTitle('  Fix the\n  bug   now '), 'Fix the bug now');
  assert.equal(cleanTitle('   '), '');
  assert.equal(cleanTitle(null), '');
});

test('the title can be changed where the task has a source that takes it', () => {
  assert.deepEqual(['github', 'clickup', 'linear', 'jira', 'other'].map((source) => canEditTitle({ source })), [true, true, true, true, false]);
});
