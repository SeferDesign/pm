import test from 'node:test';
import assert from 'node:assert/strict';
import { runChoices, runLine, runWarnings } from '../lib/overnight.js';
import { needsGroups, needsLine } from '../lib/needs.js';

const run = (fields = {}) => ({ id: 1, action: 'coding', status: 'ready', held: true, report: { thread_id: 't', text: 'Done' }, ...fields });

test('held work can be sent out only once you have seen it', () => {
  assert.deepEqual(runChoices(run(), { source: 'clickup' }), { pullRequest: true, comment: false });
  assert.deepEqual(runChoices(run({ held: false }), { source: 'pm' }), { pullRequest: false, comment: false });
  assert.deepEqual(runChoices(run({ action: 'research' }), { source: 'github' }), { pullRequest: false, comment: true });
  assert.equal(runChoices(run({ action: 'research', report: { text: 'x', posted: true } }), { source: 'github' }).comment, false);
});

test('an overnight item is listed first, saying what is wrong with it', () => {
  const item = { key: 'o', kind: 'task', section: 'overnight', task: { title: 'Title' }, question: { title: 'Which?' }, overnight: run({ report: { missing: 'screenshots' } }) };
  assert.equal(needsGroups([item])[0].key, 'overnight');
  assert.equal(needsLine(item).title, 'Title');
  assert.equal(needsLine(item).detail, 'No screenshots of the screens it changed');
  assert.equal(runWarnings(run()).length, 0);
  assert.equal(runLine(run({ status: 'queued' })), 'Queued for tonight');
});
