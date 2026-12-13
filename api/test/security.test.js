import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createLoginThrottle } from '../src/routing/security.js';
import { createSessionToken, hashSessionToken, SESSION_TTL_SECONDS } from '../src/auth/session.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { anonymous, request, createTestApp } from '../test-support/helpers.js';

test('API rate limiting returns retry metadata and excludes health and preflight requests', async () => {
  const app = createTestApp({ rateLimits: { api: { limit: 2 } } });
  assert.equal((await request(app).get('/v1/clients')).status, 200);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
  const limited = await request(app).get('/v1/clients');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers['retry-after']) > 0);
  assert.ok(limited.headers.ratelimit);
  assert.equal(limited.headers['x-powered-by'], undefined);
  assert.equal((await anonymous(app).get('/v1/health')).status, 200);
  assert.equal((await anonymous(app).options('/v1/clients')).status, 204);
});

test('authentication and password reset have separate stricter limits', async () => {
  const app = createTestApp({ rateLimits: { auth: { limit: 3 }, reset: { limit: 1 } } });
  assert.equal((await anonymous(app).post('/v1/auth/password-reset').send({})).status, 202);
  assert.equal((await anonymous(app).post('/v1/auth/password-reset').send({})).status, 429);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({})).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({})).status, 429);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
});

test('trusted proxies separate clients by IP while untrusted forwarded headers cannot bypass limits', async () => {
  const trusted = createTestApp({ trustProxy: 'loopback', rateLimits: { api: { limit: 1 } } });
  assert.equal((await anonymous(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.1')).status, 401);
  assert.equal((await anonymous(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.1')).status, 429);
  assert.equal((await anonymous(trusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.2')).status, 401);
  // Say so explicitly: the default reads TRUST_PROXY, which the dev container sets.
  const untrusted = createTestApp({ trustProxy: false, rateLimits: { api: { limit: 1 } } });
  assert.equal((await anonymous(untrusted).get('/v1/clients')).status, 401);
  assert.equal((await anonymous(untrusted).get('/v1/clients').set('X-Forwarded-For', '192.0.2.3')).status, 429);
});

test('verified users have separate limits behind a shared proxy and sessions share their user limit', async () => {
  const store = new MemoryStore();
  store.users.push({ id: 1, email: 'one@example.com' }, { id: 2, email: 'two@example.com' });
  const tokens = [createSessionToken(), createSessionToken(), createSessionToken()];
  for (const [index, token] of tokens.entries()) {
    await store.createUserSession(index === 2 ? 2 : 1, hashSessionToken(token), SESSION_TTL_SECONDS);
  }
  const app = createTestApp({ store, rateLimits: { api: { limit: 1 } } });
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${tokens[0]}`)).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set('Cookie', `pm_session=${tokens[1]}`)).status, 429);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${tokens[2]}`)).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set('Authorization', `Bearer ${createSessionToken()}`)).status, 401);
  assert.equal((await anonymous(app).get('/v1/clients').set('Authorization', `Bearer ${createSessionToken()}`)).status, 429);
  assert.equal((await request(app).get('/v1/clients')).status, 200);
});

test('cookie-authenticated writes reject untrusted or missing origins but bearer clients still work', async () => {
  const store = new MemoryStore();
  const user = { id: 1, email: 'user@example.com' };
  const token = createSessionToken();
  store.users.push(user);
  await store.createUserSession(user.id, hashSessionToken(token), SESSION_TTL_SECONDS);
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const app = createTestApp({ store, corsAllowedOrigins: ['https://web.example'] });
  const cookie = `pm_session=${token}`;
  assert.equal((await anonymous(app).patch('/v1/clients/acme').set('Cookie', cookie).set('Origin', 'https://evil.example').send({ name: 'Blocked' })).status, 403);
  assert.equal((await anonymous(app).patch('/v1/clients/acme').set('Cookie', cookie).send({ name: 'Blocked' })).status, 403);
  assert.equal((await anonymous(app).post('/v1/auth/login').set('Origin', 'https://evil.example').send({})).status, 403);
  assert.equal((await anonymous(app).patch('/v1/clients/acme').set('Cookie', cookie).set('Authorization', 'Basic invalid').set('Origin', 'https://evil.example').send({ name: 'Blocked' })).status, 403);
  assert.equal((await request(app).patch('/v1/clients/acme').send({ name: 'Allowed' })).status, 200);
  const allowed = await anonymous(app).patch('/v1/clients/acme').set('Cookie', cookie).set('Origin', 'https://web.example').send({ name: 'Allowed' });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers['access-control-allow-origin'], 'https://web.example');
  assert.equal((await anonymous(app).patch('/v1/clients/acme').set('Cookie', cookie).set('Host', 'api.example').set('Origin', 'http://api.example').send({ name: 'Allowed' })).status, 200);
});

test('API security headers and parser errors do not expose internal details or query tokens', async () => {
  const app = createTestApp();
  const health = await anonymous(app).get('/v1/health');
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.equal(health.headers['referrer-policy'], 'no-referrer');
  assert.equal(health.headers['cache-control'], 'no-store');
  const malformed = await request(app).post('/v1/clients').set('Content-Type', 'application/json').send('{');
  assert.equal(malformed.status, 400);
  assert.deepEqual(malformed.body, { error: 'Invalid JSON body' });
  const oversized = await request(app).post('/v1/clients').send({ name: 'x'.repeat(1_100_000) });
  assert.equal(oversized.status, 413);
  assert.deepEqual(oversized.body, { error: 'Request body is too large' });
  const missing = await request(app).get('/v1/missing?access_token=private');
  assert.equal(missing.status, 404);
  assert.equal(JSON.stringify(missing.body).includes('private'), false);
});

test('all API endpoints are exposed under /v1', async () => {
  const app = createTestApp();

  assert.equal((await request(app).get('/v1/health')).status, 200);
    assert.equal((await request(app).get('/clients')).status, 404);
  assert.equal((await request(app).get('/tasks')).status, 404);
});


test('an account that has had too many failed sign-ins is refused from every address until the window passes, and a good sign-in clears the count', async () => {
  let clock = Date.now();
  const store = new MemoryStore();
  store.users.push({ id: 5, email: 'owner@example.test', encrypted_password: await bcrypt.hash('example123', 4), otp_required_for_login: false });
  const loginThrottle = createLoginThrottle({ limit: 3, windowMs: 60_000, now: () => clock });
  const app = createTestApp({ store, loginThrottle, trustProxy: 'loopback', rateLimits: { auth: { limit: 1000 } } });
  const attempt = (password, ip, email = 'owner@example.test') => anonymous(app).post('/v1/auth/login').set('X-Forwarded-For', ip).send({ email, password });
  assert.equal((await attempt('wrong', '192.0.2.1')).status, 401);
  assert.equal((await attempt('wrong', '192.0.2.2')).status, 401);
  // A good sign-in in between starts the count again.
  assert.equal((await attempt('example123', '192.0.2.3')).status, 200);
  for (const ip of ['192.0.2.4', '192.0.2.5', '192.0.2.6']) assert.equal((await attempt('wrong', ip)).status, 401);
  // Now even the right password is refused, from an address that has never failed, and the answer says when to try again.
  const refused = await attempt('example123', '192.0.2.7');
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers['retry-after']) > 0);
  // Other accounts are not affected, and the account can sign in again once the window has passed.
  assert.equal((await attempt('wrong', '192.0.2.7', 'someone@example.test')).status, 401);
  clock += 61_000;
  assert.equal((await attempt('example123', '192.0.2.7')).status, 200);
});

test('the failed-sign-in throttle forgets the oldest account when it is full', () => {
  const throttle = createLoginThrottle({ limit: 1, maxAccounts: 2 });
  for (const email of ['a', 'b', 'c']) throttle.fail(email);
  assert.deepEqual(['a', 'b', 'c'].map((email) => throttle.retryAfter(email) > 0), [false, true, true]);
});
