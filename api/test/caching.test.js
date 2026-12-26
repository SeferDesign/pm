import test from 'node:test';
import assert from 'node:assert/strict';
import { anonymous, request, createTestApp } from '../test-support/helpers.js';

test('a signed-in read is kept privately and checked again: unchanged it is a 304, changed it is sent', async () => {
  const app = createTestApp();
  const first = await request(app).get('/v1/clients');
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'private, no-cache');
  assert.ok(first.headers.etag);
  const again = await request(app).get('/v1/clients').set('If-None-Match', first.headers.etag);
  assert.equal(again.status, 304);
  assert.equal(again.text, '');

  assert.equal((await request(app).post('/v1/clients').send({ name: 'Acme' })).status, 201);
  const changed = await request(app).get('/v1/clients').set('If-None-Match', first.headers.etag);
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);
});

test('nothing that signs in or carries a secret, and nothing for a stranger, may be kept', async () => {
  const app = createTestApp();
  for (const path of ['/v1/auth/session', '/v1/auth/api-keys', '/v1/oauth/userinfo', '/v1/webhooks', '/v1/Webhooks']) {
    assert.equal((await request(app).get(path)).headers['cache-control'], 'no-store', path);
  }
  const stranger = await anonymous(app).get('/v1/clients');
  assert.equal(stranger.status, 401);
  assert.equal(stranger.headers['cache-control'], 'no-store');
});

test('an ETag is never an answer to someone who may not read', async () => {
  const app = createTestApp();
  const mine = await request(app).get('/v1/clients');
  const stranger = await anonymous(app).get('/v1/clients').set('If-None-Match', mine.headers.etag);
  assert.equal(stranger.status, 401);
});
