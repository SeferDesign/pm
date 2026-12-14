import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergedText, outcomeTone, runWho, threadStatus } from '../lib/agent-runs.js';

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
