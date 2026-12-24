import test from 'node:test';
import assert from 'node:assert/strict';
import { decisionArtifacts, artifactGroups, captionOf, pairPictures } from '../lib/pictures.js';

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

test('a decision shows what the asking thread and its pull request left, without the question\'s own screenshots', () => {
  const items = [
    { kind: 'image', url: 'shown', from: 'thread', link: 'a' },
    { kind: 'image', url: 'phone', from: 'thread', link: 'a' },
    { kind: 'link', url: 'other', from: 'thread', link: 'b' },
    { kind: 'link', url: 'preview', from: 'pull_request', link: 'pull/1' },
    { kind: 'image', url: 'old', from: 'pull_request', link: 'pull/2' },
    { kind: 'file', url: 'brief', from: 'clickup', link: null }
  ];
  const asking = [{ link: 'a', pr_url: 'pull/1', question: { images: [{ url: 'shown' }] } }];
  assert.deepEqual(decisionArtifacts(items, asking).map((item) => item.url), ['phone', 'preview', 'brief']);
  assert.equal(decisionArtifacts(items, []).length, items.length);
});
