import { test } from 'node:test';
import assert from 'node:assert/strict';
import { issueUsage, newProjectHref, planName, projectSeed } from '../lib/linear.js';

const read = (href) => Object.fromEntries(new URL(href, 'http://pm').searchParams);

test('a Linear project starts a pm project that follows it', () => {
  const href = newProjectHref({ name: 'Site & Shop', slug_id: 'abc123def456', url: 'https://linear.app/x/project/site-abc123def456', account_id: 7 });
  assert.ok(href.startsWith('/projects/new?'));
  const query = read(href);
  assert.deepEqual(projectSeed(query), {
    name: 'Site & Shop',
    linear_targets: [{ kind: 'project', id: 'abc123def456', name: 'Site & Shop', url: 'https://linear.app/x/project/site-abc123def456' }],
    linear_account_id: '7'
  });
});

test('a Linear project with no account or address starts a bare form', () => {
  const query = read(newProjectHref({ name: 'Site', slug_id: 'abc123def456', url: null, account_id: null }));
  assert.equal(projectSeed(query).linear_account_id, '');
  assert.equal(projectSeed(query).linear_targets[0].url, null);
  assert.equal(projectSeed({ name: 'Site' }), null);
});

test('a Free workspace says how full its issue limit is, and a paid one has none', () => {
  assert.deepEqual(issueUsage({ issue_count: 202, issue_limit: 250 }), { percent: 81, left: 48, level: 'ok' });
  assert.deepEqual(issueUsage({ issue_count: 225, issue_limit: 250 }), { percent: 90, left: 25, level: 'near' });
  assert.deepEqual(issueUsage({ issue_count: 251, issue_limit: 250 }), { percent: 100, left: 0, level: 'full' });
  assert.equal(issueUsage({ issue_count: 600, issue_limit: null }), null);
  assert.equal(planName('free'), 'Free');
  assert.equal(planName(null), 'Unknown');
});
