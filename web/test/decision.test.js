import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decided, decisionQueue, skipped, wentBack } from '../lib/decision.js';

const sections = [
  { key: 'agents', title: 'Agents waiting on you', items: [{ kind: 'task', key: 'task:1' }, { kind: 'task', key: 'task:2' }] },
  { key: 'mentions', title: 'Mentioned you', items: [{ kind: 'mention', key: 'mention:a' }] },
  { key: 'overdue', title: 'Overdue', items: [{ kind: 'task', key: 'task:2' }, { kind: 'task', key: 'task:3' }] }
];

test('the queue is every section in order, once each, with the reason it is there', () => {
  const queue = decisionQueue(sections);
  assert.deepEqual(queue.map((item) => item.key), ['task:1', 'task:2', 'mention:a', 'task:3']);
  assert.equal(queue[2].reason, 'Mentioned you');
  assert.equal(queue[2].section, 'mentions');
  assert.deepEqual(decisionQueue(undefined), []);
});

test('skipping sends the first to the back, and going back brings it forward again', () => {
  const queue = ['a', 'b', 'c'];
  assert.deepEqual(skipped(queue), ['b', 'c', 'a']);
  assert.deepEqual(wentBack(skipped(queue)), queue);
  assert.deepEqual(wentBack(queue), ['c', 'a', 'b']);
});

test('skipping the last one left changes nothing, and deciding takes the first out', () => {
  assert.deepEqual(skipped(['a']), ['a']);
  assert.deepEqual(wentBack(['a']), ['a']);
  assert.deepEqual(decided([{ key: 'a' }, { key: 'b' }], 'a'), [{ key: 'b' }]);
  // By key, so an answer that arrives after you skipped on takes the right one out.
  assert.deepEqual(decided([{ key: 'b' }, { key: 'a' }], 'a'), [{ key: 'b' }]);
  assert.deepEqual(decided([{ key: 'a' }], 'a'), []);
  assert.equal(decided(null, 'a'), null);
});

test('a loop of skips visits every item before it repeats', () => {
  let queue = ['a', 'b', 'c'];
  const seen = [];
  for (let step = 0; step < 4; step += 1) { seen.push(queue[0]); queue = skipped(queue); }
  assert.deepEqual(seen, ['a', 'b', 'c', 'a']);
});
