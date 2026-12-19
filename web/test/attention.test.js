import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attentionChoices, attentionFilters, filterAttention } from '../lib/attention.js';

const task = (id, extra) => ({ kind: 'task', key: `task:${id}`, task: { id, source: 'github', client_slug: 'acme', client_name: 'Acme', client_color: '#f00', project_id: 1, project_name: 'App', ...extra } });
const sections = [
  { key: 'agents', title: 'Agents waiting on you', items: [task(1), task(2, { source: 'linear', client_slug: 'beta', client_name: 'Beta', project_id: 2, project_name: 'Site' })] },
  { key: 'reviews', title: 'Review requested', items: [{ kind: 'review_request', key: 'review:a#1', request: { repo: 'a/b', number: 1 } }] },
  { key: 'mentions', title: 'Mentioned you', items: [{ kind: 'mention', key: 'mention:1', mention: { source: 'clickup' } }] },
  { key: 'overdue', title: 'Overdue', items: [task(3)] }
];
const ids = (found) => found.flatMap((section) => section.items.map((item) => item.key));

test('no filter leaves everything', () => {
  assert.deepEqual(ids(filterAttention(sections, {})), ['task:1', 'task:2', 'review:a#1', 'mention:1', 'task:3']);
});

test('a reason keeps one section; a client or project drops what belongs to neither', () => {
  assert.deepEqual(ids(filterAttention(sections, { reason: 'overdue' })), ['task:3']);
  assert.deepEqual(ids(filterAttention(sections, { client: 'beta' })), ['task:2']);
  assert.deepEqual(ids(filterAttention(sections, { project: '1' })), ['task:1', 'task:3']);
});

test('a source keeps its tasks, GitHub review requests and that source\'s mentions; filters combine', () => {
  assert.deepEqual(ids(filterAttention(sections, { source: 'github' })), ['task:1', 'review:a#1', 'task:3']);
  assert.deepEqual(ids(filterAttention(sections, { source: 'clickup' })), ['mention:1']);
  assert.deepEqual(ids(filterAttention(sections, { source: 'github', reason: 'overdue', client: 'acme' })), ['task:3']);
  assert.deepEqual(filterAttention(sections, { client: 'nobody' }), []);
});

test('the choices come from what is on the page, with counts', () => {
  const choices = attentionChoices(sections);
  assert.deepEqual(choices.clients.map((item) => [item.value, item.count]), [['acme', 2], ['beta', 1]]);
  assert.deepEqual(choices.projects.map((item) => [item.value, item.label]), [['1', 'App'], ['2', 'Site']]);
  assert.deepEqual(choices.sources.map((item) => [item.value, item.count]), [['clickup', 1], ['github', 3], ['linear', 1]]);
  assert.deepEqual(choices.reasons.map((item) => item.value), ['agents', 'reviews', 'mentions', 'overdue']);
});

test('filters are read from the query string, empty ones left out', () => {
  assert.deepEqual(attentionFilters({ client: 'acme', reason: '', other: 'x' }), { client: 'acme' });
});
