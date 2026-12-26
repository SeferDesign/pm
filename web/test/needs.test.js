import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyAfter, needsRow, selectedItem, steppedKey } from '../lib/needs.js';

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

test('a row names the client, or the pull request or mention', () => {
  assert.equal(needsRow({ kind: 'task', section: 'agents', task: { title: 'T', client_slug: 'x', client_name: 'Acme', thread_since: 'then' } }).at, 'then');
  assert.equal(needsRow({ kind: 'review_request', request: { title: 'R', repo: 'acme/site', number: 4 } }).ref, 'acme/site#4');
  assert.equal(needsRow({ kind: 'mention', mention: { title: 'M', ref: 'ENG-1' } }).ref, 'ENG-1');
});
