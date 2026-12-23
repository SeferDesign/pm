import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appCallbackUrl, isAppSignIn } from '../lib/app-sign-in.js';

const state = (data) => `${Buffer.from(JSON.stringify(data)).toString('base64url')}.signature`;

test('only a sign-in that asked to return to the app is handed to it', () => {
  assert.equal(isAppSignIn(state({ p: 'github', r: '/connect/app' })), true);
  assert.equal(isAppSignIn(state({ p: 'github', r: '/connections/accounts' })), false);
  assert.equal(isAppSignIn(state({ p: 'github', r: null })), false);
  for (const value of ['', 'nonsense', null]) assert.equal(isAppSignIn(value), false, String(value));
});

test("the app gets the provider's answer as it came", () => {
  assert.equal(appCallbackUrl('github', new URLSearchParams({ code: 'a b', state: 's.t' })), 'seferpm://connect/github?code=a+b&state=s.t');
});
