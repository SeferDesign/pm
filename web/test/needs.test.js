import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyAfter, needsGroups, needsLine, needsOrder, selectedItem, steppedKey } from '../lib/needs.js';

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

test('the list beside the card is grouped by what each item asks of you, and the arrows follow it', () => {
  const item = (key, section, extra = {}) => ({ key, section, ...extra });
  const queue = [item('late', 'overdue'), item('pr', 'pull_requests'), item('ask', 'assigned', { question: { title: 'Q' } }), item('new', 'assigned'), item('wrap', 'wrap_up')];
  assert.deepEqual(needsGroups(queue.slice(0, 4)).map((group) => [group.title, group.items.map((entry) => entry.key)]), [['Review', ['pr']], ['Answer', ['ask']], ['New to you', ['new']], ['Late', ['late']]]);
  assert.deepEqual(needsOrder(queue).map((entry) => entry.key), ['pr', 'ask', 'new', 'late', 'wrap']);
});

test('a row whose waiting task was answered by email says who replied', () => {
  const task = { title: 'Logo files', project_name: 'Brand site', email_reply: { from_name: 'Dana' } };
  assert.equal(needsLine({ kind: 'task', section: 'replies', task }).detail, 'Dana replied');
});
