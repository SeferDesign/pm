import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdBody, newTaskBody, proposalFrom } from '../lib/note-proposals.js';

test('a proposal starts ticked or not, and carries the hints the note gave', () => {
  const plain = proposalFrom({ title: 'Send the quote' }, 0);
  assert.deepEqual([plain.keep, plain.body, plain.due, plain.waitingOn], [true, '', '', '']);
  const hinted = proposalFrom({ title: 'Get the logos', due_date: '2030-06-14', waiting_on: 'Dana' }, 'ai-1', { keep: false });
  assert.deepEqual([hinted.keep, hinted.due, hinted.waitingOn], [false, '2030-06-14', 'Dana']);
});

test('the task made from a proposal carries a due date only where the place has them', () => {
  const task = { ...proposalFrom({ title: ' Send the quote ', body: ' ' }, 0), due: '2030-06-14' };
  assert.deepEqual(newTaskBody(task, '7', { source: 'linear', kind: 'team', id: 't1' }), { project: 7, title: 'Send the quote', due_date: '2030-06-14', destination: { source: 'linear', kind: 'team', id: 't1' } });
  assert.deepEqual(newTaskBody(task, '7', { source: 'github', kind: 'repo', id: 'a/b' }), { project: 7, title: 'Send the quote', destination: { source: 'github', kind: 'repo', id: 'a/b' } });
});

test('waiting on someone becomes a hold on the created task, and no name is no hold', () => {
  assert.equal(holdBody(proposalFrom({ title: 'x' }, 0)), null);
  assert.deepEqual(holdBody({ waitingOn: ' Dana ', followUp: '2030-06-20' }), { status: 'waiting', waiting_on: 'Dana', follow_up_on: '2030-06-20' });
  assert.deepEqual(holdBody({ waitingOn: 'Dana', followUp: '' }), { status: 'waiting', waiting_on: 'Dana' });
});
