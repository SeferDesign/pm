import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptStatus, outcomeOf } from '../src/outcome.js';

test('a finished task ended as completed unless its status says it was not planned', () => {
  assert.equal(outcomeOf('open', 'open'), null);
  assert.equal(outcomeOf('active', 'In Progress'), null);
  for (const status of ['closed', 'Done', 'complete', 'Shipped', null]) assert.equal(outcomeOf('done', status), 'completed', String(status));
  for (const status of ['not_planned', 'Canceled', 'Cancelled', "Won't Do", 'Wont fix', 'Duplicate', 'Rejected', 'Declined', 'Invalid']) assert.equal(outcomeOf('done', status), 'not_planned', status);
});

test('dropping a task keeps a status that says so, unless the source already does', () => {
  assert.equal(keptStatus('dropped', 'complete'), 'not_planned');
  assert.equal(keptStatus('dropped', 'Canceled'), 'Canceled');
  assert.equal(keptStatus('done', 'complete'), 'complete');
  assert.equal(keptStatus('in_progress', 'x'.repeat(100)).length, 64);
});
