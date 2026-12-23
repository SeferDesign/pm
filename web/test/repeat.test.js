import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repeatChoices, repeatKey, ruleFor } from '../lib/repeat.js';

test('every choice of a repeat stays that choice once picked', () => {
  for (const { value } of repeatChoices('2026-12-28')) {
    for (const before of [null, ruleFor('weekly'), ruleFor('fortnightly')]) assert.equal(repeatKey(ruleFor(value, before)), value);
  }
  assert.equal(ruleFor('none'), null);
  assert.equal(repeatChoices('2026-12-28').find((item) => item.value === 'weekly').label, 'Weekly on Monday');
});
