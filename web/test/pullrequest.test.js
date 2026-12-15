import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSummary, checksByNeed, followUps, pullState, readsLive, reviewerState, standing } from '../lib/pullrequest.js';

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

test('only a GitHub pull request opens in the sidebar; any other address stays a link', () => {
  assert.equal(readsLive('https://github.com/acme/site/pull/9'), true);
  assert.equal(readsLive('https://github.com/acme/site/issues/9'), false);
  assert.equal(readsLive('https://bitbucket.org/acme/site/pull-requests/4'), false);
  assert.equal(readsLive(null), false);
});

test('checks are summed up and listed worst first, and a pull request says where it is', () => {
  const checks = [{ name: 'lint', state: 'passing' }, { name: 'test', state: 'failing' }, { name: 'e2e', state: 'pending' }, { name: 'build', state: 'passing' }];
  assert.equal(checkSummary(checks), '1 failing, 1 running, 2 passing');
  assert.equal(checkSummary([]), '');
  assert.deepEqual(checksByNeed(checks).map((check) => check.name), ['test', 'e2e', 'lint', 'build']);
  assert.deepEqual([{ state: 'merged' }, { state: 'closed' }, { state: 'open', draft: true }, { state: 'open' }].map(pullState), ['Merged', 'Closed', 'Draft', 'Open']);
  assert.equal(reviewerState({ state: 'changes_requested' }), 'Requested changes');
});
