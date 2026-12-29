import { test } from 'node:test';
import { needsLine, needsReason } from '../lib/needs.js';
import assert from 'node:assert/strict';
import { findingPlace, mustFix, reviewOf, reviewState } from '../lib/ai-review.js';

const review = { pr_url: 'u', status: 'changes', head_sha: 'a', sent_at: null, findings: [{ level: 'must_fix', file: 'a.js', line: 2 }, { level: 'consider', file: null }] };

test('a review is stale once commits follow it, and sent once its findings were', () => {
  assert.equal(reviewState(review, 'a'), 'changes');
  assert.equal(reviewState(review, undefined), 'changes');
  assert.equal(reviewState(review, 'b'), 'stale');
  assert.equal(reviewState({ ...review, sent_at: 'now' }, 'a'), 'sent');
  // The author pushing what was sent is a new commit to review.
  assert.equal(reviewState({ ...review, sent_at: 'now' }, 'b'), 'stale');
  assert.equal(reviewState({ ...review, status: 'running' }, 'b'), 'running');
});

test('the card shows the pull request\'s review unless it was dismissed', () => {
  assert.equal(reviewOf([review], 'u'), review);
  assert.equal(reviewOf([{ ...review, dismissed_at: 'x' }], 'u'), null);
  assert.equal(reviewOf(undefined, 'u'), null);
  assert.deepEqual([mustFix(review), findingPlace(review.findings[0]), findingPlace(review.findings[1])], [1, 'a.js:2', '']);
});

test('Needs Me says what the review came to, not that the pull request is ready', () => {
  const task = { title: 'Fix it', pr_status: { checks: 'passing', mergeable: 'mergeable' } };
  const item = (text) => ({ section: 'ai_review', task, result: { text } });
  assert.equal(needsLine(item('2 to fix')).detail, 'AI review: 2 to fix');
  assert.equal(needsReason(item('Passed')).text, 'AI review passed');
});
