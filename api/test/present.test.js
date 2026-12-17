// MySQL hands back 0 and 1 for BOOLEAN columns; the clients decode true and false (the Apple app fails the whole page on a 1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presentClient, presentProject } from '../src/db/store/shared.js';

test('a project says auto_pr and client_auto_pr as booleans (or null to follow the client)', () => {
  const project = presentProject({ id: 1, auto_pr: 1, client_auto_pr: 0, assigned_only: 1 });
  assert.equal(project.auto_pr, true);
  assert.equal(project.client_auto_pr, false);
  assert.equal(project.assigned_only, true);
  assert.equal(presentProject({ id: 1, auto_pr: null, client_auto_pr: 1 }).auto_pr, null);
  assert.equal(presentProject({ id: 1, auto_merge: 1 }).auto_merge, true);
  assert.equal(presentProject({ id: 1, auto_merge: 0 }).auto_merge, false);
  assert.equal(presentProject({ id: 1, review_on_merge: 1 }).review_on_merge, true);
  assert.equal(presentProject({ id: 1, finish_on_merge: 1 }).finish_on_merge, true);
});

test('a client says auto_pr as a boolean and keeps its status', () => {
  const client = presentClient({ id: 1, auto_pr: 1, status: 'paused' });
  assert.equal(client.auto_pr, true);
  assert.equal(client.status, 'paused');
});
