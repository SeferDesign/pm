import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displaySrc, fitWithin, imageFilesOf, isImageUrl, stepIndex } from '../lib/images.js';

test('an address is a picture when it is a web address that ends like one', () => {
  for (const yes of ['https://example.com/a.png', 'http://example.com/a/b.JPG?size=2', 'https://example.com/a.webp#top', 'https://api.example.com/v1/images/0123456789abcdef0123456789abcdef.png']) assert.equal(isImageUrl(yes), true, yes);
  for (const no of ['https://example.com/', 'https://example.com/a.png.html', 'javascript:alert(1)//a.png', 'data:image/png;base64,AAAA', '/a.png', 'mailto:a@example.com', '', undefined]) assert.equal(isImageUrl(no), false, String(no));
});

test('a picture is scaled down to fit and never up', () => {
  assert.deepEqual(fitWithin(3200, 1600), { width: 1600, height: 800 });
  assert.deepEqual(fitWithin(800, 3200), { width: 400, height: 1600 });
  assert.deepEqual(fitWithin(500, 300), { width: 500, height: 300 });
  assert.deepEqual(fitWithin(10000, 1), { width: 1600, height: 1 });
});

test('only the pictures in what was pasted are taken', () => {
  const png = { type: 'image/png' };
  const text = { type: 'text/plain' };
  assert.deepEqual(imageFilesOf({ files: [png, text, { type: 'image/jpeg' }] }), [png, { type: 'image/jpeg' }]);
  assert.deepEqual(imageFilesOf({ files: [], items: [{ kind: 'string' }, { kind: 'file', getAsFile: () => png }] }), [png]);
  assert.deepEqual(imageFilesOf({ files: [text] }), []);
  assert.deepEqual(imageFilesOf(null), []);
});

test('Linear\'s pictures are drawn through the API, and nothing else is changed', () => {
  const linear = 'https://uploads.linear.app/ws/file/pic?x=1&y=2';
  assert.equal(displaySrc(linear), `/api/linear-images?url=${encodeURIComponent(linear)}`);
  for (const same of ['https://example.com/a.png', 'http://uploads.linear.app/a/b', 'https://uploads.linear.app.evil.example/a', 'https://evil.example/?u=uploads.linear.app', 'nonsense', '']) assert.equal(displaySrc(same), same, same);
});

test('stepping through a gallery stops at the first and the last picture', () => {
  assert.equal(stepIndex(0, 3, 1), 1);
  assert.equal(stepIndex(2, 3, 1), 2);
  assert.equal(stepIndex(0, 3, -1), 0);
  assert.equal(stepIndex(1, 3, -1), 0);
  assert.equal(stepIndex(0, 1, 1), 0);
  assert.equal(stepIndex(0, 0, 1), 0);
});
