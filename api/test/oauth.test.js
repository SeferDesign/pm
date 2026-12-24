import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { SESSION_TTL_SECONDS, createSessionToken, hashSessionToken } from '../src/auth/session.js';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous } from '../test-support/helpers.js';

const api = 'https://api.example.test';
const redirectUri = 'https://client.example.test/callback';

async function setup() {
  const store = new MemoryStore();
  store.users.push({ id: 1, email: 'owner@example.test' });
  const sessionToken = createSessionToken();
  await store.createUserSession(1, hashSessionToken(sessionToken), SESSION_TTL_SECONDS);
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    buildEnv: 'local',
    publicAppUrl: 'https://app.example.test',
    publicApiUrl: api
  });
  const session = { Authorization: `Bearer ${sessionToken}` };

  const register = (body = {}) => anonymous(app).post('/v1/oauth/register').send({ client_name: 'Test client', redirect_uris: [redirectUri], ...body });
  const pkce = () => {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
  };
  const authorizeParams = (clientId, challenge, extra = {}) => ({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz', ...extra
  });
  const token = (body) => anonymous(app).post('/v1/oauth/token')
    .set('Content-Type', 'application/x-www-form-urlencoded')
    .send(new URLSearchParams(body).toString());

  // Registers a client and walks it through approval, returning its token response.
  async function connect({ scope, granted } = {}) {
    const clientId = (await register()).body.client_id;
    const { verifier, challenge } = pkce();
    const approved = await anonymous(app).post('/v1/auth/oauth/authorization').set(session).send({
      ...authorizeParams(clientId, challenge, scope === undefined ? {} : { scope }),
      approve: true,
      granted_scopes: granted ?? ['read']
    });
    assert.equal(approved.status, 200, approved.text);
    const code = new URL(approved.body.redirect_to).searchParams.get('code');
    const exchanged = await token({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri, code_verifier: verifier });
    return { clientId, code, verifier, exchanged, tokens: exchanged.body };
  }
  const bearer = (value) => ({ Authorization: `Bearer ${value}` });

  return { app, store, session, register, pkce, authorizeParams, token, connect, bearer };
}

test('discovery documents point clients at the sign-in endpoints', async () => {
  const { app } = await setup();
  const server = await anonymous(app).get('/.well-known/oauth-authorization-server');
  assert.equal(server.body.issuer, api);
  assert.equal(server.body.authorization_endpoint, 'https://app.example.test/oauth/authorize');
  assert.equal(server.body.token_endpoint, `${api}/v1/oauth/token`);
  assert.equal(server.body.registration_endpoint, `${api}/v1/oauth/register`);
  assert.deepEqual(server.body.code_challenge_methods_supported, ['S256']);

  const unconfigured = createApp({ store: new MemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN });
  assert.equal((await anonymous(unconfigured).get('/.well-known/oauth-authorization-server')).status, 404);
});

test('clients register as public clients with validated redirect URIs', async () => {
  const { register } = await setup();
  const created = await register({ redirect_uris: [redirectUri, 'http://127.0.0.1:8123/callback', 'cursor://app/callback'] });
  assert.equal(created.status, 201);
  assert.match(created.body.client_id, /^pmc_/);
  assert.equal(created.body.token_endpoint_auth_method, 'none');
  for (const bad of [[], ['http://example.test/callback'], ['javascript:alert(1)'], ['https://client.example.test/cb#frag'], ['not a url'], 'https://x.test']) {
    const rejected = await register({ redirect_uris: bad });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.body.error, 'invalid_redirect_uri');
  }
  assert.equal((await register({ token_endpoint_auth_method: 'client_secret_basic' })).body.error, 'invalid_client_metadata');
  assert.equal((await register({ client_name: '\u0007  ' })).body.client_name, 'Unnamed application');
});

test('the consent page can look up a request and rejects a bad one', async () => {
  const { app, session, register, pkce, authorizeParams } = await setup();
  const clientId = (await register({ client_name: 'Claude' })).body.client_id;
  const { challenge } = pkce();
  const lookup = (params) => anonymous(app).get('/v1/auth/oauth/authorization').set(session).query(params);

  assert.equal((await anonymous(app).get('/v1/auth/oauth/authorization').query(authorizeParams(clientId, challenge))).status, 401);
  const asked = await lookup(authorizeParams(clientId, challenge));
  assert.equal(asked.status, 200);
  assert.equal(asked.body.client.client_name, 'Claude');
  // With no scope requested the person chooses, starting from read only.
  assert.deepEqual(asked.body.available_scopes, ['read', 'write', 'email', 'run']);
  assert.deepEqual(asked.body.selected_scopes, ['read']);
  assert.deepEqual((await lookup(authorizeParams(clientId, challenge, { scope: 'read' }))).body.available_scopes, ['read']);
  assert.deepEqual((await lookup(authorizeParams(clientId, challenge, { scope: 'write' }))).body.available_scopes, ['read', 'write']);

  const errorFor = async (params) => (await lookup(params)).body.code;
  assert.equal(await errorFor(authorizeParams('pmc_unknown', challenge)), 'invalid_client');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { redirect_uri: 'https://evil.example.test/callback' })), 'invalid_redirect_uri');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { response_type: 'token' })), 'unsupported_response_type');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { code_challenge_method: 'plain' })), 'invalid_request');
  assert.equal(await errorFor(authorizeParams(clientId, 'short')), 'invalid_request');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { scope: 'read admin' })), 'invalid_scope');
  assert.equal(await errorFor(authorizeParams(clientId, challenge, { resource: 'https://other.example.test/v1' })), 'invalid_target');
  assert.equal((await lookup(authorizeParams(clientId, challenge, { resource: `${api}/v1` }))).status, 200);
});

test('loopback clients may use any port', async () => {
  const { app, session, register, pkce, authorizeParams } = await setup();
  const clientId = (await register({ redirect_uris: ['http://127.0.0.1/callback'] })).body.client_id;
  const { challenge } = pkce();
  const params = authorizeParams(clientId, challenge, { redirect_uri: 'http://127.0.0.1:49152/callback' });
  assert.equal((await anonymous(app).get('/v1/auth/oauth/authorization').set(session).query(params)).status, 200);
});

test('denying sends the client back with access_denied and issues nothing', async () => {
  const { app, session, register, pkce, authorizeParams, store } = await setup();
  const clientId = (await register()).body.client_id;
  const denied = await anonymous(app).post('/v1/auth/oauth/authorization').set(session)
    .send({ ...authorizeParams(clientId, pkce().challenge), approve: false });
  const target = new URL(denied.body.redirect_to);
  assert.equal(target.origin + target.pathname, redirectUri);
  assert.equal(target.searchParams.get('error'), 'access_denied');
  assert.equal(target.searchParams.get('state'), 'xyz');
  assert.equal(target.searchParams.get('code'), null);
  assert.deepEqual(await store.getOAuthGrantsByUser(1), []);
});

test('the granted scopes must come from what was offered, and read is required', async () => {
  const { app, session, register, pkce, authorizeParams } = await setup();
  const clientId = (await register()).body.client_id;
  const approve = (scope, granted) => anonymous(app).post('/v1/auth/oauth/authorization').set(session)
    .send({ ...authorizeParams(clientId, pkce().challenge, { scope }), approve: true, granted_scopes: granted });
  assert.equal((await approve('read', ['read', 'write'])).status, 400);
  assert.equal((await approve('read write', ['write'])).status, 400);
  assert.equal((await approve('read write', ['read', 'nope'])).status, 400);
  assert.equal((await approve('read write', undefined)).status, 400);
  assert.equal((await approve('read write', ['read'])).status, 200);
});

test('a code is exchanged once, with the matching PKCE verifier, for tokens limited to the granted scopes', async () => {
  const { app, token, connect, bearer } = await setup();
  const { exchanged, tokens, code, clientId, verifier } = await connect({ scope: 'read write', granted: ['read'] });
  assert.equal(exchanged.status, 200);
  assert.equal(exchanged.headers['cache-control'], 'no-store');
  assert.equal(tokens.token_type, 'Bearer');
  assert.equal(tokens.scope, 'read');
  assert.equal(tokens.expires_in, 3600);
  assert.match(tokens.access_token, /^pmo_/);
  assert.match(tokens.refresh_token, /^pmr_/);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 200);

  const replay = await token({ grant_type: 'authorization_code', client_id: clientId, code, redirect_uri: redirectUri, code_verifier: verifier });
  assert.equal(replay.status, 400);
  assert.equal(replay.body.error, 'invalid_grant');
});

test('a code cannot be exchanged with the wrong verifier, redirect, or client', async () => {
  const { app, session, register, pkce, authorizeParams, token } = await setup();
  const clientId = (await register()).body.client_id;
  const otherClientId = (await register()).body.client_id;
  const issue = async () => {
    const { verifier, challenge } = pkce();
    const approved = await anonymous(app).post('/v1/auth/oauth/authorization').set(session)
      .send({ ...authorizeParams(clientId, challenge), approve: true, granted_scopes: ['read'] });
    return { verifier, code: new URL(approved.body.redirect_to).searchParams.get('code') };
  };
  const exchange = (body) => token({ grant_type: 'authorization_code', redirect_uri: redirectUri, ...body });

  let { code, verifier } = await issue();
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: pkce().verifier })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: verifier, redirect_uri: 'https://client.example.test/other' })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: otherClientId, code, code_verifier: verifier })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: 'short' })).status, 400);
  ({ code, verifier } = await issue());
  assert.equal((await exchange({ client_id: clientId, code, code_verifier: verifier })).status, 200);

  assert.equal((await exchange({ client_id: 'pmc_unknown', code, code_verifier: verifier })).status, 401);
  assert.equal((await token({ grant_type: 'password', client_id: clientId })).body.error, 'unsupported_grant_type');
});

test('read-only tokens can read but not change anything; write tokens can do both', async () => {
  const { app, connect, bearer } = await setup();
  const readOnly = (await connect({ granted: ['read'] })).tokens;
  const readWrite = (await connect({ scope: 'read write', granted: ['read', 'write'] })).tokens;

  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(readOnly.access_token))).status, 200);
  const blocked = await anonymous(app).post('/v1/clients').set(bearer(readOnly.access_token)).send({ name: 'Nope Inc.' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'insufficient_scope');
  assert.match(blocked.headers['www-authenticate'], /insufficient_scope/);
  assert.equal((await anonymous(app).delete('/v1/clients/1').set(bearer(readOnly.access_token))).status, 403);

  assert.equal(readWrite.scope, 'read write');
  assert.equal((await anonymous(app).post('/v1/clients').set(bearer(readWrite.access_token)).send({ name: 'Yes Inc.' })).status, 201);
});

test('OAuth tokens cannot use the account routes', async () => {
  const { app, connect, bearer } = await setup();
  const { access_token: accessToken } = (await connect({ scope: 'read write', granted: ['read', 'write'] })).tokens;
  assert.equal((await anonymous(app).get('/v1/auth/api-keys').set(bearer(accessToken))).status, 401);
  assert.equal((await anonymous(app).get('/v1/auth/oauth/grants').set(bearer(accessToken))).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/oauth/authorization').set(bearer(accessToken)).send({})).status, 401);
});

test('refresh tokens rotate, and replaying a spent one after the newest was used revokes the grant', async () => {
  const { app, store, connect, token, bearer } = await setup();
  const { clientId, tokens } = await connect({ scope: 'read write', granted: ['read', 'write'] });

  const refreshed = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.body.scope, 'read write');
  assert.notEqual(refreshed.body.access_token, tokens.access_token);
  assert.notEqual(refreshed.body.refresh_token, tokens.refresh_token);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(refreshed.body.access_token))).status, 200);

  // The app got the answer and went on to use the new refresh token.
  const next = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshed.body.refresh_token });
  assert.equal(next.status, 200);

  // Time passes; the first token is now spent for good, and the one that replaced it was used too, so this is a leak.
  for (const entry of store.oauthTokens) if (entry.used_at) entry.used_at = new Date(Date.now() - 60_000).toISOString();
  const replay = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(replay.status, 400);
  assert.equal(replay.body.error, 'invalid_grant');
  // The leak ends everything the grant issued, including the newest tokens.
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(next.body.access_token))).status, 401);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: next.body.refresh_token })).status, 400);
});

test('an app that never received the answer to a refresh is given a new pair, not signed out', async () => {
  const { app, store, connect, token, bearer } = await setup();
  const { clientId, tokens } = await connect({ scope: 'read write', granted: ['read', 'write'] });

  // The server answered, but the answer never reached the app: it still holds the first refresh token.
  const lost = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(lost.status, 200);
  for (const entry of store.oauthTokens) if (entry.used_at) entry.used_at = new Date(Date.now() - 3600_000).toISOString();

  const retry = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(retry.status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(retry.body.access_token))).status, 200);
  // What the app never saw is gone.
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: lost.body.refresh_token })).status, 400);

  // Losing the answer again is no different: the first token is still the last one the grant used.
  for (const entry of store.oauthTokens) if (entry.used_at) entry.used_at = new Date(Date.now() - 1800_000).toISOString();
  const lostAgain = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(lostAgain.status, 200);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: lostAgain.body.refresh_token })).status, 200);
});

test('a refresh token only works for the client it was issued to', async () => {
  const { register, connect, token } = await setup();
  const { tokens } = await connect();
  const other = (await register()).body.client_id;
  assert.equal((await token({ grant_type: 'refresh_token', client_id: other, refresh_token: tokens.refresh_token })).status, 400);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: other, refresh_token: tokens.access_token })).status, 400);
});

test('expired access tokens are rejected', async () => {
  const { app, store, connect, bearer } = await setup();
  const { access_token: accessToken } = (await connect()).tokens;
  for (const entry of store.oauthTokens) entry.expires_at = Date.now() - 1000;
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(accessToken))).status, 401);
});

test('people list and revoke their connected apps, which stops the tokens working', async () => {
  const { app, session, connect, bearer } = await setup();
  const { tokens } = await connect({ scope: 'read write', granted: ['read', 'write'] });
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 200);

  const listed = await anonymous(app).get('/v1/auth/oauth/grants').set(session);
  assert.equal(listed.body.length, 1);
  assert.equal(listed.body[0].client_name, 'Test client');
  assert.equal(listed.body[0].scope, 'read write');
  assert.ok(listed.body[0].last_used_at);

  assert.equal((await anonymous(app).delete('/v1/auth/oauth/grants/999').set(session)).status, 404);
  assert.equal((await anonymous(app).delete(`/v1/auth/oauth/grants/${listed.body[0].id}`).set(session)).status, 204);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 401);
  assert.deepEqual((await anonymous(app).get('/v1/auth/oauth/grants').set(session)).body, []);
});

test('a client can revoke its own tokens', async () => {
  const { app, connect, token, bearer } = await setup();
  const { clientId, tokens } = await connect();
  const revoked = await anonymous(app).post('/v1/oauth/revoke').set('Content-Type', 'application/x-www-form-urlencoded')
    .send(new URLSearchParams({ token: tokens.refresh_token }).toString());
  assert.equal(revoked.status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(tokens.access_token))).status, 401);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token })).status, 400);
  assert.equal((await anonymous(app).post('/v1/oauth/revoke').send({ token: 'unknown' })).status, 200);
});

test('the open endpoints accept requests from any origin and registration is rate limited', async () => {
  const { app } = await setup();
  const preflight = await anonymous(app).options('/v1/oauth/token').set('Origin', 'https://inspector.example.test');
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], '*');
  const browser = await anonymous(app).post('/v1/oauth/register').set('Origin', 'https://inspector.example.test')
    .send({ redirect_uris: [redirectUri] });
  assert.equal(browser.status, 201);
  // Cookie-authenticated routes still refuse unknown origins.
  assert.equal((await anonymous(app).post('/v1/auth/oauth/authorization').set('Origin', 'https://inspector.example.test').set('Cookie', 'pm_session=x').send({})).status, 403);

  const limited = createApp({ store: new MemoryStore(), apiAccessToken: TEST_API_ACCESS_TOKEN, publicAppUrl: 'https://app.example.test', rateLimits: { register: { limit: 2 } } });
  const attempt = () => anonymous(limited).post('/v1/oauth/register').send({ redirect_uris: [redirectUri] });
  assert.equal((await attempt()).status, 201);
  assert.equal((await attempt()).status, 201);
  assert.equal((await attempt()).status, 429);
  // Signing in has its own budget.
  assert.equal((await anonymous(limited).post('/v1/auth/login').send({})).status, 401);
});

test('a refresh token just used can be presented again for a short while, giving a working second pair', async () => {
  const { app, connect, token, bearer } = await setup();
  const { clientId, tokens } = await connect({ scope: 'read write', granted: ['read', 'write'] });
  const first = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  const retry = await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: tokens.refresh_token });
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.notEqual(retry.body.refresh_token, first.body.refresh_token);
  // Both answers work, and each refresh token carries on independently.
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(first.body.access_token))).status, 200);
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(retry.body.access_token))).status, 200);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: first.body.refresh_token })).status, 200);
  assert.equal((await token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: retry.body.refresh_token })).status, 200);
});

const deviceGrant = 'urn:ietf:params:oauth:grant-type:device_code';

test('a program with no browser signs in with a device code approved on another device', async () => {
  const { app, store, session, register, token, bearer } = await setup();
  const clientId = (await register({ client_name: 'biz CLI on a server' })).body.client_id;
  const started = await anonymous(app).post('/v1/oauth/device_authorization').set('Content-Type', 'application/x-www-form-urlencoded')
    .send(new URLSearchParams({ client_id: clientId, scope: 'read write' }).toString());
  assert.equal(started.status, 200);
  assert.match(started.body.user_code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(started.body.verification_uri, 'https://app.example.test/oauth/device');
  assert.equal(started.body.verification_uri_complete, `https://app.example.test/oauth/device?user_code=${started.body.user_code}`);
  assert.equal(started.body.interval, 5);
  const poll = () => token({ grant_type: deviceGrant, client_id: clientId, device_code: started.body.device_code });
  const unpoll = () => { for (const entry of store.oauthDeviceCodes) if (entry.last_polled_at) entry.last_polled_at -= 10_000; };

  assert.equal((await poll()).body.error, 'authorization_pending');
  assert.equal((await poll()).body.error, 'slow_down');
  unpoll();

  // The person opens the verification page; typing the code in any case or spacing works.
  const typed = started.body.user_code.toLowerCase().replace('-', ' ');
  assert.equal((await anonymous(app).get('/v1/auth/oauth/device').query({ user_code: typed })).status, 401);
  const described = await anonymous(app).get('/v1/auth/oauth/device').set(session).query({ user_code: typed });
  assert.equal(described.status, 200);
  assert.equal(described.body.client.client_name, 'biz CLI on a server');
  assert.deepEqual(described.body.available_scopes, ['read', 'write']);
  assert.equal((await anonymous(app).get('/v1/auth/oauth/device').set(session).query({ user_code: 'BBBB-BBBB' })).status, 404);

  const approved = await anonymous(app).post('/v1/auth/oauth/device').set(session).send({ user_code: typed, approve: true, granted_scopes: ['read'] });
  assert.equal(approved.status, 200);
  // A code is answered once.
  assert.equal((await anonymous(app).post('/v1/auth/oauth/device').set(session).send({ user_code: typed, approve: false })).status, 404);

  const issued = await poll();
  assert.equal(issued.status, 200);
  assert.equal(issued.body.scope, 'read');
  assert.equal((await anonymous(app).get('/v1/clients').set(bearer(issued.body.access_token))).status, 200);
  assert.equal((await anonymous(app).post('/v1/clients').set(bearer(issued.body.access_token)).send({ name: 'No' })).status, 403);
  unpoll();
  assert.equal((await poll()).body.error, 'expired_token');
  assert.equal((await anonymous(app).get('/v1/auth/oauth/grants').set(session)).body[0].client_name, 'biz CLI on a server');
});

test('a denied, expired, mismatched, or unknown device code issues nothing', async () => {
  const { app, store, session, register, token } = await setup();
  const clientId = (await register()).body.client_id;
  const otherClientId = (await register()).body.client_id;
  const start = async (scope = 'read') => (await anonymous(app).post('/v1/oauth/device_authorization').send({ client_id: clientId, scope })).body;
  const poll = (device, client = clientId) => token({ grant_type: deviceGrant, client_id: client, device_code: device.device_code });
  const unpoll = () => { for (const entry of store.oauthDeviceCodes) if (entry.last_polled_at) entry.last_polled_at -= 10_000; };

  const denied = await start();
  await anonymous(app).post('/v1/auth/oauth/device').set(session).send({ user_code: denied.user_code, approve: false });
  assert.equal((await poll(denied)).body.error, 'access_denied');
  unpoll();
  assert.equal((await poll(denied)).body.error, 'expired_token');

  const mismatched = await start();
  assert.equal((await poll(mismatched, otherClientId)).body.error, 'invalid_grant');

  const expired = await start();
  for (const entry of store.oauthDeviceCodes) entry.expires_at = Date.now() - 1000;
  assert.equal((await poll(expired)).body.error, 'expired_token');
  assert.equal((await anonymous(app).get('/v1/auth/oauth/device').set(session).query({ user_code: expired.user_code })).status, 404);

  assert.equal((await poll({ device_code: 'nope' })).body.error, 'expired_token');
  assert.equal((await anonymous(app).post('/v1/oauth/device_authorization').send({ client_id: 'pmc_unknown' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/oauth/device_authorization').send({ client_id: clientId, scope: 'admin' })).body.error, 'invalid_scope');

  // The person cannot grant more than was asked for, and read is required.
  const limited = await start('read');
  const tooMuch = await anonymous(app).post('/v1/auth/oauth/device').set(session).send({ user_code: limited.user_code, approve: true, granted_scopes: ['read', 'write'] });
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.body.code, 'invalid_scope');
});

test('device authorization is in the discovery document and is open to any origin', async () => {
  const { app, register } = await setup();
  const server = await anonymous(app).get('/.well-known/oauth-authorization-server');
  assert.equal(server.body.device_authorization_endpoint, `${api}/v1/oauth/device_authorization`);
  assert.ok(server.body.grant_types_supported.includes(deviceGrant));
  const clientId = (await register()).body.client_id;
  const started = await anonymous(app).post('/v1/oauth/device_authorization').set('Origin', 'https://inspector.example.test').send({ client_id: clientId });
  assert.equal(started.status, 200);
  assert.equal(started.headers['access-control-allow-origin'], '*');
});

test('an OAuth token can ask who it belongs to, and nothing else can', async () => {
  const { app, connect, bearer } = await setup();
  const { access_token: accessToken } = (await connect()).tokens;
  const info = await anonymous(app).get('/v1/oauth/userinfo').set(bearer(accessToken));
  assert.equal(info.status, 200);
  assert.deepEqual(info.body, { sub: '1', email: 'owner@example.test', name: '' });
  assert.equal((await anonymous(app).get('/v1/oauth/userinfo')).status, 401);
  // Neither the static token nor an API key belongs to a person, so they get nothing here.
  assert.equal((await anonymous(app).get('/v1/oauth/userinfo').set(bearer(TEST_API_ACCESS_TOKEN))).status, 401);
  const server = await anonymous(app).get('/.well-known/oauth-authorization-server');
  assert.equal(server.body.userinfo_endpoint, `${api}/v1/oauth/userinfo`);
});
