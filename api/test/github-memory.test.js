import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEtagCache, fetchRepoIssues } from '../src/sources/github.js';

/** A GitHub with two issues and two pull requests, that counts the GraphQL questions it is asked and what they were about. */
function github() {
  const state = {
    updated: { 1: '2026-12-01T10:00:00Z', 2: '2026-12-01T10:00:00Z', 3: '2026-12-01T10:00:00Z', 4: '2026-12-01T10:00:00Z' },
    parent: { 1: { number: 9, title: 'Epic', repository: { nameWithOwner: 'o/r' } }, 2: null },
    checks: { 3: 'SUCCESS', 4: 'PENDING' },
    graphql: []
  };
  const items = () => [1, 2, 3, 4].map((number) => ({ number, title: `Item ${number}`, state: 'open', updated_at: state.updated[number], html_url: `https://github.com/o/r/issues/${number}`, ...(number > 2 && { pull_request: {} }) }));
  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/issues')) return { ok: true, status: 200, headers: new Headers(), json: async () => items() };
    const query = JSON.parse(options.body).query;
    const numbers = [...query.matchAll(/(?:i|p)(\d+):/g)].map((match) => Number(match[1]));
    state.graphql.push({ kind: query.includes('pullRequest(') ? 'pr' : 'parent', numbers });
    const repository = {};
    for (const number of numbers) {
      repository[`${query.includes('pullRequest(') ? 'p' : 'i'}${number}`] = query.includes('pullRequest(')
        ? { headRefName: `branch-${number}`, reviewDecision: null, mergeable: 'MERGEABLE', reviewThreads: { nodes: [] }, commits: { nodes: [{ commit: { statusCheckRollup: { state: state.checks[number] } } }] } }
        : { parent: state.parent[number] };
    }
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { repository } }) };
  };
  return { state, fetch };
}
const memory = (now) => ({ parents: createEtagCache({ maxAgeMs: 60 * 60_000, now }), statuses: createEtagCache({ maxAgeMs: 30 * 60_000, now }) });

test('a sync that finds nothing new asks about no parents and no checks, and keeps what it knew', async () => {
  const { state, fetch } = github();
  const remembered = memory(() => 0);
  const first = await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  assert.deepEqual(state.graphql.map((call) => [call.kind, call.numbers]).sort(), [['parent', [1, 2]], ['pr', [3, 4]]]);
  assert.equal(first[0].parent_external_id, 'o/r#9');
  assert.equal(first[2].pr_checks, 'passing');

  state.graphql.length = 0;
  const again = await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  // The pull request still waiting on its checks is asked about; nothing else is.
  assert.deepEqual(state.graphql, [{ kind: 'pr', numbers: [4] }]);
  assert.deepEqual(again.map((task) => [task.number, task.parent_external_id ?? null, task.parent_title ?? null]), [[1, 'o/r#9', 'Epic'], [2, null, null], [3, null, null], [4, null, null]]);
  assert.deepEqual([again[2].pr_checks, again[2].pr_mergeable, again[2].pr_head_ref], ['passing', 'mergeable', 'branch-3']);

  // Its checks finished: it is asked once more, and then left alone.
  state.checks[4] = 'FAILURE';
  state.graphql.length = 0;
  assert.equal((await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered }))[3].pr_checks, 'failing');
  state.graphql.length = 0;
  assert.equal((await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered }))[3].pr_checks, 'failing');
  assert.deepEqual(state.graphql, []);
});

test('what changed since the last sync is asked about again, and only that', async () => {
  const { state, fetch } = github();
  const remembered = memory(() => 0);
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  state.updated[2] = '2026-12-02T10:00:00Z';
  state.updated[3] = '2026-12-02T10:00:00Z';
  state.parent[2] = { number: 1, title: 'Moved under', repository: { nameWithOwner: 'o/other' } };
  state.checks[3] = 'FAILURE';
  state.graphql.length = 0;
  const tasks = await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  assert.deepEqual(state.graphql.map((call) => [call.kind, call.numbers]).sort(), [['parent', [2]], ['pr', [3, 4]]]);
  assert.equal(tasks[1].parent_external_id, 'o/other#1');
  assert.equal(tasks[2].pr_checks, 'failing');
});

test('what was learned is trusted for an hour (parents) and half an hour (checks), by token, and not at all without a memory', async () => {
  const { state, fetch } = github();
  let time = 0;
  const remembered = memory(() => time);
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });

  state.graphql.length = 0;
  time = 31 * 60_000;
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  assert.deepEqual(state.graphql.map((call) => call.kind).sort(), ['pr'], 'checks are asked again after half an hour, parents are not yet');

  state.graphql.length = 0;
  time = 62 * 60_000;
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  assert.deepEqual(state.graphql.map((call) => call.kind).sort(), ['parent', 'pr']);

  // Another account does not share it.
  state.graphql.length = 0;
  await fetchRepoIssues('o/r', { token: 'y', fetch, etags: null, memory: remembered });
  assert.deepEqual(state.graphql.map((call) => call.kind).sort(), ['parent', 'pr']);

  // Without a memory everything is asked, as before.
  state.graphql.length = 0;
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: null });
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: null });
  assert.equal(state.graphql.length, 4);
});

test('an answer GitHub did not give is not remembered', async () => {
  const { state, fetch } = github();
  const remembered = memory(() => 0);
  const failing = async (url, options) => (new URL(url).pathname.endsWith('/graphql') ? { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: { repository: null } }) } : fetch(url, options));
  const tasks = await fetchRepoIssues('o/r', { token: 'x', fetch: failing, etags: null, memory: remembered });
  assert.equal(tasks[0].parent_external_id, undefined);
  state.graphql.length = 0;
  const later = await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: remembered });
  assert.deepEqual(state.graphql.map((call) => [call.kind, call.numbers]).sort(), [['parent', [1, 2]], ['pr', [3, 4]]]);
  assert.equal(later[0].parent_external_id, 'o/r#9');
});
