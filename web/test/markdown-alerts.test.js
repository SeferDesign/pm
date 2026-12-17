import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alertOf } from '../lib/markdown-alerts.js';

test('a quote that opens with a marker is an alert, whatever the case', () => {
  assert.deepEqual(alertOf('[!NOTE]\nRemember this'), { kind: 'note', rest: 'Remember this' });
  assert.deepEqual(alertOf('[!warning]  \nCareful'), { kind: 'warning', rest: 'Careful' });
  assert.deepEqual(alertOf('[!TIP]'), { kind: 'tip', rest: '' });
  for (const kind of ['IMPORTANT', 'CAUTION']) assert.equal(alertOf(`[!${kind}]\nx`).kind, kind.toLowerCase());
});

test('other quotes are left alone', () => {
  for (const text of ['Just a quote', '[!INFO]\nnot one', '[!NOTE] same line', 'See [!NOTE]\n', '']) assert.equal(alertOf(text), null, text);
});
