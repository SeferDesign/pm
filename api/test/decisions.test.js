import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionFrom } from '../src/decisions.js';

test('a decision in the asked-for shape becomes a card with options', () => {
  const card = decisionFrom([
    'I finished the header.', '', '## Decision: Keep the shorter checkout?', '', 'It takes two actions instead of four.', '',
    '![Before: checkout](/tmp/before.png)', '![After: checkout](/tmp/after.png)', '', 'Options:',
    '1. **Keep it** (recommended): Ask for email only.', '2. Keep the original — collect names too.', '3. **Something else**'
  ].join('\n'), [{ url: 'https://cdn.example.com/a.png', alt: 'Before: checkout' }]);
  assert.equal(card.title, 'Keep the shorter checkout?');
  assert.equal(card.body, 'It takes two actions instead of four.');
  assert.deepEqual(card.options, [
    { label: 'Keep it', detail: 'Ask for email only.', recommended: true },
    { label: 'Keep the original', detail: 'collect names too.', recommended: false },
    { label: 'Something else', detail: '', recommended: false }
  ]);
  assert.equal(card.images.length, 1);
});

test('any other question is a card with the reply and no buttons', () => {
  const card = decisionFrom('Done with the header.\n\n- one\n- two\n\nShall I do the footer too?');
  assert.equal(card.title, null);
  assert.deepEqual(card.options, []);
  assert.match(card.body, /- one[\s\S]*footer too\?$/);
});

test('a long reply keeps its end, where the question is, and nothing is no card', () => {
  assert.match(decisionFrom(`${'a'.repeat(5000)} Ready?`).body, /^…a+ Ready\?$/);
  assert.equal(decisionFrom('  '), null);
  assert.equal(decisionFrom('![only](/tmp/a.png)'), null);
});
