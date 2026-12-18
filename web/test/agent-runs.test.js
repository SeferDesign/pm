import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergedText, outcomeTone, runWho, shortAgo, taskWorkLeft, threadStatus, workLeftOf } from '../lib/agent-runs.js';

test('the merged share counts only the runs that were followed to an end', () => {
  assert.equal(mergedText({ runs: 5, merged: 3, unknown: 1, starting: 0 }), '3 of 4 (75%)');
  assert.equal(mergedText({ runs: 2, merged: 0, unknown: 2, starting: 0 }), '—');
  assert.equal(mergedText({ runs: 4, merged: 1, unknown: 0, starting: 1 }), '1 of 3 (33%)');
});

test('a run is said by its app and, when chosen, its model; outcomes are colored', () => {
  const labels = { t3: 'T3 Code', codex: 'Codex' };
  assert.equal(runWho({ app: 't3', model: null }, labels), 'T3 Code');
  assert.equal(runWho({ app: 'codex', model: 'gpt-5.5' }, labels), 'Codex · gpt-5.5');
  assert.equal(outcomeTone('merged'), 'text-success');
  assert.equal(outcomeTone('failed'), 'text-danger');
  assert.equal(outcomeTone('unknown'), 'text-muted-foreground');
});

test('a connected thread says whether it is running, waiting, idle or done', () => {
  assert.deepEqual(threadStatus('working'), { text: 'Running', variant: 'info' });
  assert.equal(threadStatus('needs_you').text, 'Waiting on you');
  assert.equal(threadStatus('settled').text, 'Done');
  assert.equal(threadStatus('odd').text, 'odd');
});

test('a thread says what is behind its status: a command it waits on, or a question it ended on', () => {
  assert.equal(threadStatus('working', 'process').text, 'Waiting on a process');
  assert.equal(threadStatus('working', 'watch').text, 'Watching its pull request');
  assert.equal(threadStatus('working', null).text, 'Running');
  assert.equal(threadStatus('idle', 'question').text, 'Asked you');
  assert.equal(threadStatus('idle', 'process').text, 'Idle');
});

test('how long a thread has been idle is said in a word', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(shortAgo('2026-12-15T11:59:30Z', now), 'now');
  assert.equal(shortAgo('2026-12-15T11:55:00Z', now), '5m');
  assert.equal(shortAgo('2026-12-15T09:10:00Z', now), '2h');
  assert.equal(shortAgo('2026-12-12T12:00:00Z', now), '3d');
  assert.equal(shortAgo(null, now), '');
  assert.equal(shortAgo('soon', now), '');
});

test('work a thread left behind says what is not saved, in the words of what it is', () => {
  assert.deepEqual(workLeftOf({ dirty: 3, unpushed: 2 }), { short: '3 uncommitted · 2 unpushed', text: '3 files not committed, 2 commits not pushed' });
  assert.deepEqual(workLeftOf({ dirty: 1, unpushed: 0 }), { short: '1 uncommitted', text: '1 file not committed' });
  assert.deepEqual(workLeftOf({ unpushed: 1 }), { short: '1 unpushed', text: '1 commit not pushed' });
  assert.equal(workLeftOf({ dirty: 0, unpushed: 0 }), null);
  assert.equal(workLeftOf(), null);
  assert.equal(taskWorkLeft({ thread_dirty: null, thread_unpushed: null }), null);
  assert.equal(taskWorkLeft({ thread_dirty: 2, thread_unpushed: null }).short, '2 uncommitted');
});
