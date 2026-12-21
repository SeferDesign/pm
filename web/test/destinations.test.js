import { test } from 'node:test';
import assert from 'node:assert/strict';
import { destinationKey, destinationParts, supportsDueDate } from '../lib/destinations.js';

test('a destination is shown by its place and kind, without the source the logo already gives', () => {
  assert.deepEqual(destinationParts({ source: 'linear', kind: 'team', label: 'Linear · Engineering (team)' }), { text: 'Engineering', kind: 'Team' });
  assert.deepEqual(destinationParts({ source: 'linear', kind: 'project', label: 'Linear · Site relaunch' }), { text: 'Site relaunch', kind: 'Project' });
  assert.deepEqual(destinationParts({ source: 'clickup', kind: 'list', label: 'ClickUp · Web › Backlog' }), { text: 'Web › Backlog', kind: 'List' });
  assert.deepEqual(destinationParts({ source: 'pm', kind: 'project', label: 'pm' }), { text: 'pm', kind: null });
  assert.deepEqual(destinationParts({ source: 'github', kind: 'repo', label: 'GitHub · acme/app' }), { text: 'acme/app', kind: 'Repository' });
  assert.equal(destinationKey({ source: 'clickup', kind: 'list', id: '101' }), 'clickup:list:101');
});

test('only ClickUp and Linear tasks can have a due date', () => {
  assert.deepEqual(['linear', 'clickup', 'github'].map((source) => supportsDueDate({ source })), [true, true, false]);
  assert.equal(supportsDueDate(undefined), false);
});
