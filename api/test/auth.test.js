import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { createSessionToken, generateTotpCode, hashSessionToken, validOtpTimestep } from '../src/auth/session.js';
import { seedUser } from '../src/db/seed-user.js';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { TEST_API_ACCESS_TOKEN, anonymous, encryptOtpSecret } from '../test-support/helpers.js';

test('database API keys can authenticate requests and update last_used_at', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const user = {
    id: 70,
    email: 'apikey@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  await store.createApiKey(user.id, { label: 'CLI', key: 'managed-key-1' });

  const denied = await anonymous(app).get('/v1/clients').set('Authorization', 'Bearer wrong-key');
  assert.equal(denied.status, 401);

  const allowed = await anonymous(app).get('/v1/clients').set('Authorization', 'Bearer managed-key-1');
  assert.equal(allowed.status, 200);

  const [stored] = await store.getApiKeysByUser(user.id);
  assert.equal(Boolean(stored.last_used_at), true);
});

test('signed-in users can create, update, list, and delete API keys', async () => {
  const store = new MemoryStore();
  const user = {
    id: 71,
    email: 'owner-api-keys@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });

  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${login.body.access_token}`;

  assert.equal((await anonymous(app).get('/v1/auth/api-keys')).status, 401);
  const created = await anonymous(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({
    label: 'Integration Key',
    key: 'integration-key-1'
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.label, 'Integration Key');
  assert.equal(created.body.key, 'integration-key-1');
  assert.equal(created.body.last_used_at, null);

  const duplicate = await anonymous(app).post('/v1/auth/api-keys').set('Authorization', authorization).send({
    label: 'Duplicate',
    key: 'integration-key-1'
  });
  assert.equal(duplicate.status, 409);

  const listed = await anonymous(app).get('/v1/auth/api-keys').set('Authorization', authorization);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.length, 1);

  const updated = await anonymous(app)
    .patch(`/v1/auth/api-keys/${created.body.id}`)
    .set('Authorization', authorization)
    .send({ label: 'Production Key', key: 'integration-key-2' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.label, 'Production Key');
  assert.equal(updated.body.key, 'integration-key-2');

  assert.equal((await anonymous(app).get('/v1/clients').set('Authorization', 'Bearer integration-key-1')).status, 401);
  assert.equal((await anonymous(app).get('/v1/clients').set('Authorization', 'Bearer integration-key-2')).status, 200);

  const removed = await anonymous(app)
    .delete(`/v1/auth/api-keys/${created.body.id}`)
    .set('Authorization', authorization);
  assert.equal(removed.status, 204);
  assert.equal((await anonymous(app).get('/v1/auth/api-keys').set('Authorization', authorization)).body.length, 0);
});

test('session tokens are high-entropy opaque values and only their hashes are persisted', () => {
  const first = createSessionToken();
  const second = createSessionToken();

  assert.match(first, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first, second);
  assert.match(hashSessionToken(first), /^[a-f0-9]{64}$/);
  assert.notEqual(hashSessionToken(first), first);
  assert.equal(hashSessionToken('not-a-session-token'), null);
});

test('user sessions can be listed and individually revoked, and logout revokes the current session', async () => {
  const store = new MemoryStore();
  const firstUser = {
    id: 72,
    email: 'session-owner@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  const secondUser = {
    id: 73,
    email: 'other-session-owner@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(firstUser, secondUser);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const firstLogin = await anonymous(app).post('/v1/auth/login').send({ email: firstUser.email, password: 'example123' });
  const secondLogin = await anonymous(app).post('/v1/auth/login').send({ email: firstUser.email, password: 'example123' });
  const otherLogin = await anonymous(app).post('/v1/auth/login').send({ email: secondUser.email, password: 'example123' });
  const firstAuth = `Bearer ${firstLogin.body.access_token}`;
  const secondAuth = `Bearer ${secondLogin.body.access_token}`;
  const otherAuth = `Bearer ${otherLogin.body.access_token}`;

  assert.equal((await anonymous(app).post('/v1/auth/logout')
    .set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).status, 401);

  const listed = await anonymous(app).get('/v1/auth/sessions').set('Authorization', firstAuth);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.length, 2);
  const currentSession = listed.body.find((session) => session.current);
  const otherSession = listed.body.find((session) => !session.current);
  assert.ok(currentSession);
  assert.ok(otherSession);

  assert.equal((await anonymous(app).delete(`/v1/auth/sessions/${currentSession.id}`).set('Authorization', otherAuth)).status, 404);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 200);

  assert.equal((await anonymous(app).delete(`/v1/auth/sessions/${otherSession.id}`).set('Authorization', firstAuth)).status, 204);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', secondAuth)).status, 401);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 200);

  assert.equal((await anonymous(app).post('/v1/auth/logout').set('Authorization', firstAuth)).status, 204);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', firstAuth)).status, 401);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', otherAuth)).status, 200);
});

test('legacy user credentials establish expiring API sessions and enforce OTP replay protection', async () => {
  const store = new MemoryStore();
  const apiAccessToken = TEST_API_ACCESS_TOKEN;
  const otpKey = 'legacy-otp-encryption-key-for-test';
  const user = {
    id: 7,
    email: 'owner@example.test',
    encrypted_password: await bcrypt.hash('correct horse', 4),
    otp_required_for_login: true,
    consumed_timestep: null,
    ...encryptOtpSecret('JBSWY3DPEHPK3PXP', otpKey)
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken, otpSecretEncryptionKey: otpKey });

  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'incorrect', otp_attempt: '000000' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse' })).status, 401);

  const otp = generateTotpCode('JBSWY3DPEHPK3PXP');
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse', otp_attempt: otp });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.id, user.id);
  const sessionCookie = login.headers['set-cookie'].find((cookie) => cookie.startsWith('pm_session='));
  assert.match(sessionCookie, /Max-Age=2592000;/);
  assert.match(sessionCookie, /HttpOnly/);
  const restartedApp = createApp({ store, apiAccessToken, otpSecretEncryptionKey: otpKey });
  assert.equal((await anonymous(restartedApp).get('/v1/auth/session').set('Cookie', sessionCookie.split(';')[0])).status, 200);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${login.body.access_token}`)).status, 200);
  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'correct horse', otp_attempt: otp })).status, 401);
});

test('seedUser creates the requested bcrypt account without replacing an existing account', async () => {
  const inserts = [];
  const database = {
    async execute(query, values) {
      inserts.push({ query, values });
    }
  };

  const before = process.env.SEED_USER_EMAIL;
  process.env.SEED_USER_EMAIL = ' Owner@Example.test ';
  assert.equal(await seedUser(database), true);
  assert.equal(inserts.length, 1);
  assert.match(inserts[0].query, /ON DUPLICATE KEY UPDATE id = id/);
  assert.equal(inserts[0].values[0], 'owner@example.test');
  assert.equal(await bcrypt.compare('example123', inserts[0].values[1]), true);
  // Without an email or with a short password nothing is made.
  delete process.env.SEED_USER_EMAIL;
  assert.equal(await seedUser(database), false);
  process.env.SEED_USER_EMAIL = 'owner@example.test';
  assert.equal(await seedUser(database, 'short'), false);
  if (before === undefined) delete process.env.SEED_USER_EMAIL; else process.env.SEED_USER_EMAIL = before;
});

test('web-managed OTP can be set up, enabled, required at login, and disabled', async () => {
  const store = new MemoryStore();
  const otpKey = 'web-otp-encryption-test-key';
  const user = {
    id: 8,
    email: 'owner@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false,
    consumed_timestep: null
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN, otpSecretEncryptionKey: otpKey });
  assert.equal((await anonymous(app).get('/v1/auth/security')).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/otp/setup').send({})).status, 401);
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const session = `Bearer ${login.body.access_token}`;

  const initial = await anonymous(app).get('/v1/auth/security').set('Authorization', session);
  assert.deepEqual(initial.body, { otp_enabled: false, otp_configured: false, passkeys: [] });
  const setup = await anonymous(app).post('/v1/auth/otp/setup').set('Authorization', session);
  assert.equal(setup.status, 200);
  assert.match(setup.body.secret, /^[A-Z2-7]{32}$/);
  assert.match(setup.body.otpauth_uri, /^otpauth:\/\/totp\//);

  const code = generateTotpCode(setup.body.secret);
  const enabled = await anonymous(app).post('/v1/auth/otp/enable').set('Authorization', session).send({ otp_attempt: code });
  assert.deepEqual(enabled.body, { otp_enabled: true, otp_configured: true, passkeys: [] });
  assert.equal((await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/otp/disable').set('Authorization', session).send({ otp_attempt: '000000' })).status, 401);

  user.consumed_timestep = Math.floor(Date.now() / 30_000) - 1;
  assert.notEqual(validOtpTimestep(await store.getUserOtpSettings(user.id), generateTotpCode(setup.body.secret), otpKey), null);
  const disabled = await anonymous(app).post('/v1/auth/otp/disable').set('Authorization', session)
    .send({ otp_attempt: generateTotpCode(setup.body.secret) });
  assert.deepEqual(disabled.body, { otp_enabled: false, otp_configured: false, passkeys: [] });
});

test('passkeys can be registered, used for passwordless sign-in, and removed', async () => {
  const store = new MemoryStore();
  const user = {
    id: 81,
    email: 'passkey@example.test',
    first_name: 'Passkey',
    last_name: 'Owner',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  let registrationOptions;
  const webAuthn = {
    async generateRegistrationOptions(options) {
      registrationOptions = options;
      return { challenge: 'registration-challenge', rpID: options.rpID };
    },
    async generateAuthenticationOptions(options) {
      assert.deepEqual(options, { rpID: 'biz.example', userVerification: 'required' });
      return { challenge: 'authentication-challenge', rpID: options.rpID };
    },
    async verifyRegistrationResponse(options) {
      assert.equal(options.expectedOrigin, 'https://biz.example');
      assert.equal(options.expectedRPID, 'biz.example');
      return options.response.challenge === options.expectedChallenge
        ? {
          verified: true,
          registrationInfo: {
            credential: { id: options.response.id, publicKey: Buffer.from('public-key'), counter: 0 }
          }
        }
        : { verified: false };
    },
    async verifyAuthenticationResponse(options) {
      assert.equal(options.expectedOrigin, 'https://biz.example');
      assert.equal(options.expectedRPID, 'biz.example');
      assert.equal(options.credential.counter, 0);
      return {
        verified: options.response.challenge === options.expectedChallenge,
        authenticationInfo: { newCounter: 1 }
      };
    }
  };
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    publicAppUrl: 'https://biz.example',
    webAuthn
  });
  assert.equal((await anonymous(app).post('/v1/auth/passkeys/registration/options')).status, 401);

  const passwordLogin = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${passwordLogin.body.access_token}`;
  const registration = await anonymous(app).post('/v1/auth/passkeys/registration/options').set('Authorization', authorization);
  assert.equal(registration.status, 200);
  assert.equal(registration.body.publicKey.challenge, 'registration-challenge');
  assert.equal(registrationOptions.rpID, 'biz.example');
  assert.equal(registrationOptions.userName, user.email);
  assert.deepEqual(registrationOptions.authenticatorSelection, { residentKey: 'required', userVerification: 'required' });

  const registered = await anonymous(app).post('/v1/auth/passkeys/registration/verify')
    .set('Authorization', authorization)
    .send({
      challenge_id: registration.body.challenge_id,
      name: 'MacBook',
      credential: { id: 'passkey-credential', challenge: 'registration-challenge', response: { transports: ['internal'] } }
    });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.name, 'MacBook');

  const settings = await anonymous(app).get('/v1/auth/security').set('Authorization', authorization);
  assert.equal(settings.body.passkeys.length, 1);
  assert.equal(settings.body.passkeys[0].name, 'MacBook');
  const nextRegistration = await anonymous(app).post('/v1/auth/passkeys/registration/options').set('Authorization', authorization);
  assert.deepEqual(registrationOptions.excludeCredentials, [{ id: 'passkey-credential', transports: ['internal'] }]);
  assert.equal(nextRegistration.status, 200);

  const authentication = await anonymous(app).post('/v1/auth/passkeys/authentication/options');
  assert.equal(authentication.status, 200);
  const passkeyLogin = await anonymous(app).post('/v1/auth/passkeys/authentication/verify').send({
    challenge_id: authentication.body.challenge_id,
    credential: { id: 'passkey-credential', challenge: 'authentication-challenge' }
  });
  assert.equal(passkeyLogin.status, 200);
  assert.equal(passkeyLogin.body.user.id, user.id);
  const replay = await anonymous(app).post('/v1/auth/passkeys/authentication/verify').send({
    challenge_id: authentication.body.challenge_id,
    credential: { id: 'passkey-credential', challenge: 'authentication-challenge' }
  });
  assert.equal(replay.status, 401);

  const passkeyId = settings.body.passkeys[0].id;
  assert.equal((await anonymous(app).delete(`/v1/auth/passkeys/${passkeyId}`).set('Authorization', authorization)).status, 204);
  assert.deepEqual((await anonymous(app).get('/v1/auth/security').set('Authorization', authorization)).body.passkeys, []);
});

test('password reset is non-enumerating, single-use, and changes the Devise-compatible password', async () => {
  const store = new MemoryStore();
  const user = {
    id: 9,
    email: 'reset@example.test',
    encrypted_password: await bcrypt.hash('old-password', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  let resetEmail;
  const app = createApp({
    store,
    apiAccessToken: TEST_API_ACCESS_TOKEN,
    sendResetEmail: async (message) => { resetEmail = message; }
  });

  const unknown = await anonymous(app).post('/v1/auth/password-reset').send({ email: 'unknown@example.test' });
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const requested = await anonymous(app).post('/v1/auth/password-reset').send({ email: user.email });
  assert.equal(unknown.status, 202);
  assert.deepEqual(requested.body, unknown.body);
  assert.equal(resetEmail.email, user.email);
  assert.equal(resetEmail.token.length, 43);
  assert.notEqual(user.reset_password_token, resetEmail.token);

  const reset = await anonymous(app).post('/v1/auth/password-reset/confirm').send({
    token: resetEmail.token,
    password: 'new-password'
  });
  assert.equal(reset.status, 200);
  assert.equal(await bcrypt.compare('new-password', user.encrypted_password), true);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${login.body.access_token}`)).status, 401);
  assert.equal(user.reset_password_token, null);
  assert.equal((await anonymous(app).post('/v1/auth/password-reset/confirm').send({
    token: resetEmail.token,
    password: 'another-password'
  })).status, 400);
});

test('signed-in users can change passwords only after verifying the current password', async () => {
  const store = new MemoryStore();
  const user = {
    id: 10,
    email: 'change@example.test',
    encrypted_password: await bcrypt.hash('old-password', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const otherLogin = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'old-password' });
  const authorization = `Bearer ${login.body.access_token}`;

  assert.equal((await anonymous(app).post('/v1/auth/password').send({ current_password: 'old-password', new_password: 'new-password' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/password').set('Authorization', authorization)
    .send({ current_password: 'wrong-password', new_password: 'new-password' })).status, 401);
  assert.equal((await anonymous(app).post('/v1/auth/password').set('Authorization', authorization)
    .send({ current_password: 'old-password', new_password: 'new-password' })).status, 200);
  assert.equal(await bcrypt.compare('new-password', user.encrypted_password), true);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', authorization)).status, 200);
  assert.equal((await anonymous(app).get('/v1/auth/session').set('Authorization', `Bearer ${otherLogin.body.access_token}`)).status, 401);
});

test('signed-in users can view and update first and last name with blank defaults', async () => {
  const store = new MemoryStore();
  const user = {
    id: 11,
    email: 'profile@example.test',
    encrypted_password: await bcrypt.hash('example123', 4),
    otp_required_for_login: false
  };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const authorization = `Bearer ${login.body.access_token}`;

  const profile = await anonymous(app).get('/v1/auth/profile').set('Authorization', authorization);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.user.first_name, '');
  assert.equal(profile.body.user.last_name, '');

  const updated = await anonymous(app).patch('/v1/auth/profile').set('Authorization', authorization).send({
    first_name: '  Rob  ',
    last_name: ' Sefer '
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.first_name, 'Rob');
  assert.equal(updated.body.user.last_name, 'Sefer');

  const session = await anonymous(app).get('/v1/auth/session').set('Authorization', authorization);
  assert.equal(session.status, 200);
  assert.equal(session.body.user.first_name, 'Rob');
  assert.equal(session.body.user.last_name, 'Sefer');

  const blanked = await anonymous(app).patch('/v1/auth/profile').set('Authorization', authorization).send({
    first_name: null,
    last_name: ''
  });
  assert.equal(blanked.status, 200);
  assert.equal(blanked.body.user.first_name, '');
  assert.equal(blanked.body.user.last_name, '');
});

test('API keys carry a scope: read-only keys can read but not change anything, and new keys default to full access', async () => {
  const store = new MemoryStore();
  const user = { id: 72, email: 'scoped-keys@example.test', encrypted_password: await bcrypt.hash('example123', 4), otp_required_for_login: false };
  store.users.push(user);
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  const login = await anonymous(app).post('/v1/auth/login').send({ email: user.email, password: 'example123' });
  const session = { Authorization: `Bearer ${login.body.access_token}` };
  const createKey = (body) => anonymous(app).post('/v1/auth/api-keys').set(session).send({ label: 'Key', ...body });
  const withKey = (key) => ({ Authorization: `Bearer ${key}` });

  assert.equal((await createKey({ key: 'default-key' })).body.scope, 'read write email run');
  assert.equal((await createKey({ key: 'read-key', scope: 'read' })).body.scope, 'read');
  assert.equal((await createKey({ key: 'write-only-key', scope: 'write' })).body.scope, 'read write');
  const invalid = await createKey({ key: 'bad-key', scope: 'admin' });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /scope/);

  assert.equal((await anonymous(app).get('/v1/clients').set(withKey('read-key'))).status, 200);
  const blocked = await anonymous(app).post('/v1/clients').set(withKey('read-key')).send({ name: 'Nope Inc.' });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'insufficient_scope');
  assert.equal((await anonymous(app).post('/v1/clients').set(withKey('default-key')).send({ name: 'Yes Inc.' })).status, 201);

  // Changing a key's scope takes effect straight away, in both directions.
  const [readKey] = (await anonymous(app).get('/v1/auth/api-keys').set(session)).body.filter((entry) => entry.key === 'read-key');
  assert.equal(readKey.scope, 'read');
  const widened = await anonymous(app).patch(`/v1/auth/api-keys/${readKey.id}`).set(session).send({ scope: 'read write' });
  assert.equal(widened.body.scope, 'read write');
  assert.equal((await anonymous(app).post('/v1/clients').set(withKey('read-key')).send({ name: 'Now allowed' })).status, 201);
  const narrowed = await anonymous(app).patch(`/v1/auth/api-keys/${readKey.id}`).set(session).send({ scope: 'read' });
  assert.equal(narrowed.body.scope, 'read');
  assert.equal((await anonymous(app).post('/v1/clients').set(withKey('read-key')).send({ name: 'Blocked again' })).status, 403);
  assert.equal((await anonymous(app).patch(`/v1/auth/api-keys/${readKey.id}`).set(session).send({ scope: 'nope' })).status, 400);

  // Like any API key, a read-only one still cannot reach the account routes.
  assert.equal((await anonymous(app).get('/v1/auth/api-keys').set(withKey('default-key'))).status, 401);
});

test('GET /v1/me names whoever the credential belongs to', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: TEST_API_ACCESS_TOKEN });
  store.users.push({ id: 71, email: 'dana@example.com', first_name: ' Dana', last_name: 'Lee ', encrypted_password: 'x', otp_required_for_login: false });
  store.users.push({ id: 72, email: 'sam@example.com', first_name: '', last_name: '', encrypted_password: 'x', otp_required_for_login: false });
  await store.createApiKey(71, { label: 'Mac', key: 'dana-key' });
  await store.createApiKey(72, { label: 'Mac', key: 'sam-key' });

  const dana = await anonymous(app).get('/v1/me').set('Authorization', 'Bearer dana-key');
  assert.equal(dana.status, 200);
  assert.equal(dana.body.user.name, 'Dana Lee');
  assert.equal(dana.body.user.email, 'dana@example.com');
  assert.equal((await anonymous(app).get('/v1/me').set('Authorization', 'Bearer sam-key')).body.user.name, '');
  // The shared access token is no one in particular.
  assert.deepEqual((await anonymous(app).get('/v1/me').set('Authorization', `Bearer ${TEST_API_ACCESS_TOKEN}`)).body, { user: null });
  assert.equal((await anonymous(app).get('/v1/me')).status, 401);
});

test('a changed or reset password also ends the user\'s connected apps', async () => {
  const store = new MemoryStore();
  const user = { id: 90, email: 'grants@example.test', encrypted_password: await bcrypt.hash('old-password', 4), otp_required_for_login: false };
  store.users.push(user);
  await store.createOAuthClient({ client_id: 'pmc_1', client_name: 'pm CLI', redirect_uris: ['http://127.0.0.1/callback'] });
  const connect = async (hash) => {
    const grant = await store.createOAuthGrant({ user_id: user.id, client_id: 'pmc_1', scope: 'read write' });
    await store.createOAuthToken({ token_hash: hash, grant_id: grant, kind: 'access', ttlSeconds: 60 });
  };
  await connect('a'.repeat(64));
  await connect('b'.repeat(64));
  assert.ok(await store.getOAuthAccessToken('a'.repeat(64)));
  await store.updateUserPassword(user.id, 'new-hash');
  assert.equal(await store.getOAuthAccessToken('a'.repeat(64)), undefined);
  await connect('c'.repeat(64));
  await store.createPasswordReset(user.id, 'digest');
  assert.equal(await store.consumePasswordReset('digest', 'newer-hash'), true);
  assert.equal(await store.getOAuthAccessToken('c'.repeat(64)), undefined);
  assert.equal(await store.getOAuthAccessToken('b'.repeat(64)), undefined);
});
