import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appLinkFor, fallbackFor, openLink } from '../lib/open-in-app.js';

test('a path becomes the app link, and nothing else gets through', () => {
  assert.equal(appLinkFor(['project', 'acme', 'site']), 'seferpm://project/acme/site');
  assert.equal(appLinkFor(['task', '12']), 'seferpm://task/12');
  assert.equal(appLinkFor(['project', 'a%20b']), null);
  assert.equal(appLinkFor(['..', 'x']), null);
  assert.equal(appLinkFor(['new-task?text=x']), null);
  assert.equal(appLinkFor(['a', 'b', 'c', 'd', 'e']), null);
  assert.equal(appLinkFor([]), null);
  assert.equal(appLinkFor(['%E0%A4%A']), null);
});

test('the fallback is only ever a path on this site', () => {
  assert.equal(fallbackFor('/projects/1'), '/projects/1');
  assert.equal(fallbackFor('/tasks/3?tab=notes'), '/tasks/3?tab=notes');
  assert.equal(fallbackFor('//evil.example.com'), null);
  assert.equal(fallbackFor('https://evil.example.com'), null);
  assert.equal(fallbackFor('javascript:alert(1)'), null);
  assert.equal(fallbackFor('/\\evil.example.com'), null);
  assert.equal(fallbackFor(undefined), null);
});

test('the https address that opens the app', () => {
  assert.equal(openLink('https://pm.example.com/', ['project', 'acme', 'site'], '/projects/1'), 'https://pm.example.com/open/project/acme/site?to=%2Fprojects%2F1');
  assert.equal(openLink('https://pm.example.com', ['tasks']), 'https://pm.example.com/open/tasks');
});
