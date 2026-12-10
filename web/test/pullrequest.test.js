import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followUps, standing } from '../lib/pullrequest.js';

test('a pull request standing shows everything known on the task page and only the problems in a list', () => {
  const status = { checks: 'failing', review: 'approved', mergeable: 'conflicting', threads: 2, head_ref: 'x' };
  assert.deepEqual(standing(status).all.map((item) => item.text), ['Checks failing', 'Approved', '2 open comments', 'Merge conflict']);
  assert.deepEqual(standing(status).problems.map((item) => item.key), ['checks', 'threads', 'conflict']);
  assert.deepEqual(standing({ checks: 'passing', review: null, mergeable: 'mergeable', threads: 0 }).problems, []);
  assert.deepEqual(standing(null), { all: [], problems: [] });
  assert.equal(standing({ threads: 1 }).all[0].text, '1 open comment');
});

test('only what is wrong offers a follow-up: failing checks re-run and get an agent; a review that asks for changes, or open comments, get one', () => {
  assert.deepEqual(followUps({ checks: 'failing', review: 'approved', threads: 0 }), { rerun: true, fixCi: true, review: false });
  assert.deepEqual(followUps({ checks: 'passing', review: 'changes_requested', threads: 0 }), { rerun: false, fixCi: false, review: true });
  assert.deepEqual(followUps({ checks: 'pending', review: null, threads: 3 }), { rerun: false, fixCi: false, review: true });
  assert.deepEqual(followUps(null), { rerun: false, fixCi: false, review: false });
});
