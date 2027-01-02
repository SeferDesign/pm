import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocalUrl } from '../lib/webhooks.js';

test('an address the sources cannot reach is called local, and a public one is not', () => {
  for (const url of ['http://localhost:9101/v1/webhooks/github', 'https://api.pm.localhost/v1/webhooks/github', 'http://127.0.0.1:9101/x', 'http://192.168.1.5/x', 'http://172.20.0.2/x', 'http://[::1]:9101/x']) assert.equal(isLocalUrl(url), true, url);
  for (const url of ['https://api.pm.example.com/v1/webhooks/github', 'http://172.32.0.1/x', 'not a url']) assert.equal(isLocalUrl(url), false, url);
});
