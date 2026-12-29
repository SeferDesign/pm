import test from 'node:test';
import assert from 'node:assert/strict';
import { filterWorking } from '../lib/attention.js';
import { needsReason, rowWord } from '../lib/needs.js';
import { reviewTitle } from '../lib/pullrequest.js';

test('a client page says in a few words why a task is your move', () => {
  const task = (pr_status, more = {}) => ({ section: 'assigned', task: { title: 'A', pr_status, ...more } });
  assert.deepEqual(needsReason(task({ checks: 'failing' })), { text: 'CI failing', tone: 'danger' });
  assert.deepEqual(needsReason(task({ checks: 'passing', mergeable: 'mergeable' })), { text: 'Ready to review', tone: 'primary' });
  assert.deepEqual(needsReason(task(null, { assigned_by: 'Dana' })), { text: 'From Dana', tone: null });
});

test('a row under its project says merged, late, ready or when it is due', () => {
  const now = '2026-12-28';
  assert.equal(rowWord({}, now, true).text, 'Merged');
  assert.deepEqual(rowWord({ due_date: '2026-12-27' }, now), { text: 'Dec 27', tone: 'danger' });
  assert.equal(rowWord({ due_date: now }, now).text, 'Today');
  assert.equal(rowWord({ due_date: '2027-01-02' }, now).text, 'Jan 2, 2027');
  assert.equal(rowWord({ pr_status: { mergeable: 'mergeable', checks: 'passing' } }, now).text, 'Ready to merge');
  assert.equal(rowWord({}, now), null);
});

test('a review card says what stands in the way', () => {
  const ready = { state: 'open', draft: false, pr_checks: 'passing', pr_mergeable: 'mergeable', pr_review: null };
  assert.equal(reviewTitle(ready), 'Ready to review');
  assert.equal(reviewTitle({ ...ready, pr_checks: 'failing' }), 'CI failing');
  assert.equal(reviewTitle({ ...ready, draft: true }), 'Draft');
});

test('what the AI is working on follows the filters, and a reason leaves it out', () => {
  const working = [{ task: { client_slug: 'a' } }, { task: { client_slug: 'b' } }];
  assert.equal(filterWorking(working, { client: 'a' }).length, 1);
  assert.equal(filterWorking(working, { reason: 'agents' }).length, 0);
});
