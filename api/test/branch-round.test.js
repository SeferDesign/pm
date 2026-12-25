import assert from 'node:assert/strict';
import test from 'node:test';
import { launchRound, roundThreads } from '../src/branch-round.js';
import { promptFor } from '../src/launch.js';

// A recurring ClickUp task keeps its id (and so its branch) every time it is finished.
const task = { id: 7, source: 'clickup', kind: 'task', external_id: 'abc', title: 'Weekly report', open_pr: true };
const base = 'CU-abc_Weekly-report';
let id = 0;
const run = ({ branch, pr = null, thread = 'settled', status = 'done', at = '2026-12-01T00:00:00.000Z', followup, action = 't3' } = {}) => {
  id += 1;
  return {
    id, task_id: 7, action, status, message: null, result_url: status === 'done' ? `https://t3/threads/${id}` : null, created_at: at, finished_at: at,
    options: { ...(branch && { branch }), ...(followup && { followup }) },
    thread_row_status: status === 'done' ? thread : null, pr_url: pr ? 'https://github.com/o/r/pull/1' : null, pr_state: pr
  };
};
const newestFirst = (...rows) => rows.reverse();

test('a task with no runs uses its own branch', () => {
  assert.deepEqual(launchRound(task, []), { branch: base, round: 1, fresh: false, since: null, runs: [] });
});

test('a round whose pull request is still open carries on with its branch', () => {
  for (const pr of ['open', null]) {
    const round = launchRound(task, [run({ branch: base, pr, thread: pr ? 'idle' : 'needs_you' })]);
    assert.equal(round.branch, base);
    assert.equal(round.fresh, false);
  }
});

test('a merged or closed pull request ends the round, and the next one gets a branch of its own', () => {
  const merged = launchRound(task, [run({ branch: base, pr: 'merged' })]);
  assert.equal(merged.branch, `${base}-2`);
  assert.equal(merged.round, 2);
  assert.equal(merged.fresh, true);
  assert.equal(launchRound(task, [run({ branch: base, pr: 'closed' })]).branch, `${base}-2`);
});

test('the rounds count up, and a run in the new round holds it open', () => {
  const first = run({ branch: base, pr: 'merged', at: '2026-12-01T00:00:00.000Z' });
  const second = run({ branch: `${base}-2`, pr: 'merged', at: '2026-12-08T00:00:00.000Z' });
  assert.equal(launchRound(task, newestFirst(first, second)).branch, `${base}-3`);
  const third = run({ branch: `${base}-3`, pr: 'open', thread: 'idle', at: '2026-12-15T00:00:00.000Z' });
  const round = launchRound(task, newestFirst(first, second, third));
  assert.equal(round.branch, `${base}-3`);
  assert.equal(round.fresh, false);
  assert.equal(round.since, '2026-12-15T00:00:00.000Z');
});

test('a run queued for the new round is not a finished one', () => {
  const queued = run({ branch: `${base}-2`, status: 'queued', at: new Date().toISOString() });
  const rows = newestFirst(run({ branch: base, pr: 'merged' }), queued);
  assert.equal(launchRound(task, rows).branch, `${base}-2`);
  assert.equal(launchRound(task, rows).fresh, false);
});

test('runs that failed to start, follow-ups and other branches are no round', () => {
  const rows = newestFirst(
    run({ branch: base, pr: 'merged' }),
    run({ branch: `${base}-2`, status: 'failed' }),
    run({ followup: 'fix_ci', pr: 'open', thread: 'idle' }),
    run({ branch: 'CU-abc_Old-title', pr: 'merged' }),
    run({ branch: `${base}-two`, pr: 'merged' })
  );
  assert.equal(launchRound(task, rows).branch, `${base}-2`);
});

test('a run made before pm kept the branch counts as the first round', () => {
  assert.equal(launchRound(task, [run({ pr: 'merged' })]).branch, `${base}-2`);
});

test('a thread that settled with no pull request ends the round only for a task that merges straight in', () => {
  const rows = [run({ branch: base })];
  assert.equal(launchRound(task, rows).branch, base);
  assert.equal(launchRound({ ...task, open_pr: false, auto_merge: true }, rows).branch, `${base}-2`);
});

test('a pull request task has no rounds', () => {
  assert.equal(launchRound({ ...task, kind: 'pr' }, [run({ branch: base, pr: 'merged' })]).round, 1);
});

test('the prompt and the branch follow the round', () => {
  const { branch, prompt } = promptFor({ ...task, title: 'Weekly report' }, `${base}-2`);
  assert.equal(branch, `${base}-2`);
  assert.match(prompt, /Commit on the branch `CU-abc_Weekly-report-2` and include `CU-abc`/);
  assert.equal(promptFor(task).branch, base);
});

test('only this round\'s threads can be reopened', () => {
  const first = run({ branch: base, pr: 'merged', at: '2026-12-01T00:00:00.000Z' });
  const rows = newestFirst(first);
  const connected = [{ manual: true, link: 'https://t3/manual', created_at: '2026-12-02T00:00:00.000Z' }];
  assert.deepEqual(roundThreads(launchRound(task, rows), rows, connected), []);
  const second = run({ branch: `${base}-2`, pr: 'open', thread: 'idle', at: '2026-12-08T00:00:00.000Z' });
  const both = newestFirst(first, second);
  const followUp = run({ followup: 'fix_ci', pr: 'open', thread: 'idle', at: '2026-12-09T00:00:00.000Z' });
  const rowsNow = newestFirst(first, second, followUp);
  assert.deepEqual(roundThreads(launchRound(task, both), both, connected), [second.result_url]);
  assert.deepEqual(roundThreads(launchRound(task, rowsNow), rowsNow, connected), [followUp.result_url, second.result_url]);
  // The first round still has everything: its own thread and the one connected by hand.
  const early = [first];
  assert.deepEqual(roundThreads(launchRound(task, early.map((row) => ({ ...row, pr_state: 'open' }))), early, connected), [first.result_url, 'https://t3/manual']);
});

test('the prompt asks for GitHub artifacts only when a pull request is opened and the repository is on GitHub', () => {
  const asks = (extra, options) => /GitHub artifact/.test(promptFor({ ...task, open_pr: true, ...extra }, undefined, options).prompt);
  assert.equal(asks({ source: 'linear' }), false);
  assert.equal(asks({ source: 'linear' }, { onGithub: true }), true);
  assert.equal(asks({ source: 'github' }), true);
  assert.equal(asks({ source: 'linear', open_pr: false }, { onGithub: true }), false);
});
