import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHex } from '../lib/colors.js';

test('a typed color becomes the six-digit form the API takes, or nothing', () => {
  assert.equal(normalizeHex('#3A7BD5'), '#3a7bd5');
  assert.equal(normalizeHex('3a7bd5'), '#3a7bd5');
  assert.equal(normalizeHex(' #37d '), '#3377dd');
  for (const bad of ['', '#12', '#12345', '#gggggg', 'blue', null, undefined]) assert.equal(normalizeHex(bad), null);
});
