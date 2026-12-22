import test from 'node:test';
import assert from 'node:assert/strict';
import { artifactGroups, captionOf, pairPictures } from '../lib/pictures.js';

const named = (...alts) => alts.map((alt) => ({ alt, url: alt }));
const paired = (...alts) => pairPictures(named(...alts)).map((group) => group.map((item) => item.alt));

test('a before goes beside its after, matched by the rest of the caption', () => {
  assert.deepEqual(paired('After: list', 'Before: form', 'Before: list', 'After: form', 'Phone'), [['Before: list', 'After: list'], ['Before: form', 'After: form'], ['Phone']]);
  assert.deepEqual(paired('Before', 'After the change'), [['Before', 'After the change']]);
  assert.deepEqual(paired('Before: a', 'Before: b'), [['Before: a'], ['Before: b']]);
});

test('placeholder captions are not shown, and artifacts are grouped by where they came from', () => {
  assert.equal(captionOf({ alt: 'image' }), '');
  assert.equal(captionOf({ alt: 'Checkout' }), 'Checkout');
  const groups = artifactGroups([{ from: 'thread', link: 't', group: 'Header' }, { from: 'pull_request', link: 'p' }, { from: 'thread', link: 't' }]);
  assert.deepEqual(groups.map((group) => [group.name, group.items.length]), [['Header', 2], ['Pull request', 1]]);
});
