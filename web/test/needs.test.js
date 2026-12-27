import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyAfter, needsLine, selectedItem, steppedKey } from '../lib/needs.js';

const items = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];

test('deciding selects the next item, or the one before at the end', () => {
  assert.equal(keyAfter(items, 'a'), 'b');
  assert.equal(keyAfter(items, 'c'), 'b');
  assert.equal(keyAfter([{ key: 'a' }], 'a'), null);
});

test('the arrows stop at the ends, and an item that has gone hands its place on', () => {
  assert.equal(steppedKey(items, 'a', -1), 'a');
  assert.equal(steppedKey(items, 'b', 1), 'c');
  assert.equal(selectedItem(items, 'b').key, 'b');
  assert.equal(selectedItem(items, 'gone', 1).key, 'b');
  assert.equal(selectedItem(items, 'gone', 9).key, 'c');
  assert.equal(selectedItem([], 'a'), null);
});

test('a row leads with the question, else says what is wrong or who it is from', () => {
  const task = (fields, section = 'agents', extra = {}) => needsLine({ kind: 'task', section, task: { title: 'T', project_name: 'P', ...fields }, ...extra });
  assert.deepEqual(task({}, 'agents', { question: { title: 'Which?' } }), { title: 'Which?', detail: 'T', danger: false });
  assert.deepEqual(task({ pr_status: { checks: 'failing' } }), { title: 'T', detail: 'CI failing', danger: true });
  assert.equal(task({ assigned_by: 'Dana' }, 'assigned').detail, 'From Dana');
  assert.equal(task({}).detail, 'P');
  assert.equal(needsLine({ kind: 'review_request', request: { title: 'R', repo: 'acme/site', number: 4, author: 'sam' } }).detail, 'acme/site#4 by sam');
  assert.equal(needsLine({ kind: 'mention', mention: { title: 'M', ref: 'ENG-1' } }).detail, 'ENG-1');
});
