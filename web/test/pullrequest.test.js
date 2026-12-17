import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSummary, checksByNeed, followUps, pullRequestsOf, pullState, readsLive, reviewerState, standing } from '../lib/pullrequest.js';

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

test('a task lists each of its pull requests once, whether an agent opened it, it names the task, or it is the task', () => {
  const status = { checks: 'passing', review: 'approved', mergeable: 'mergeable', threads: 0 };
  const task = {
    kind: 'issue', pr_url: 'https://github.com/acme/site/pull/9', pr_status: status,
    thread_states: [{ pr_url: 'https://github.com/acme/site/pull/9', pr_state: 'open', checked_at: '2026-01-02T00:00:00Z' }, { pr_url: 'https://github.com/acme/site/pull/5', pr_state: 'merged', checked_at: '2026-01-01T00:00:00Z' }, { pr_url: null }],
    pull_requests: [{ url: 'https://github.com/acme/site/pull/9', pr_status: status, updated_at: '2026-01-03T00:00:00Z' }, { url: 'https://github.com/acme/site/pull/12', pr_status: null, updated_at: '2026-01-03T00:00:00Z' }]
  };
  assert.deepEqual(pullRequestsOf(task).map((pull) => [pull.url.split('/').pop(), pull.state, pull.checked_at]),
    [['9', 'open', '2026-01-02T00:00:00Z'], ['5', 'merged', '2026-01-01T00:00:00Z'], ['12', 'open', '2026-01-03T00:00:00Z']]);
  assert.equal(pullRequestsOf(task)[0].status, status);
  assert.deepEqual(pullRequestsOf({ kind: 'issue', thread_states: [], pull_requests: [] }), []);
  // Follow-ups made in a thread after its first pull request merged: all of them, newest first, each once.
  const pulls = [{ url: 'https://github.com/acme/site/pull/14', state: 'open' }, { url: 'https://github.com/acme/site/pull/9', state: 'merged' }];
  assert.deepEqual(pullRequestsOf({ kind: 'issue', thread_states: [{ pr_url: 'https://github.com/acme/site/pull/9', pr_state: 'merged', pulls, checked_at: '2026-01-02T00:00:00Z' }] }).map((pull) => [pull.url.split('/').pop(), pull.state]),
    [['14', 'open'], ['9', 'merged']]);
  const own = pullRequestsOf({ kind: 'pr', url: 'https://github.com/acme/site/pull/3', state: 'done', status: 'merged', pr_status: null, updated_at: '2026-01-04T00:00:00Z' });
  assert.deepEqual(own.map((pull) => [pull.state, pull.checked_at]), [['merged', '2026-01-04T00:00:00Z']]);
});
