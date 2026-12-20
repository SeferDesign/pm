// Runs the account store (users, sessions, API keys, passkeys, OAuth) against a real MySQL. Set TEST_DATABASE_URL to a server
// the test may create a throwaway database on (CI does; locally: a disposable container). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { seedUser } from '../src/db/seed-user.js';
import { MySqlStore } from '../src/db/store.js';
import { createSessionToken, hashSessionToken } from '../src/auth/session.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('the account tables and queries work on MySQL', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const name = `pm_test_${randomBytes(4).toString('hex')}`;
  const admin = createPool(`${serverUrl.replace(/\/$/, '')}/`.replace(/\/\/([^/]*)\/$/, '//$1/mysql'));
  await admin.query(`CREATE DATABASE \`${name}\``);
  const pool = createPool(`${serverUrl.replace(/\/$/, '')}/${name}`);
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  });

  await initializeSchema(pool);
  await initializeSchema(pool); // running it again is a no-op
  process.env.SEED_USER_EMAIL = 'owner@example.test';
  assert.equal(await seedUser(pool, 'example123'), true);
  assert.equal(await seedUser(pool, 'something-else'), true); // an existing user is left alone
  const store = new MySqlStore(pool);

  const user = await store.getUserByEmail('owner@example.test');
  assert.equal(user.email, 'owner@example.test');

  // Sessions
  const token = createSessionToken();
  const sessionId = await store.createUserSession(user.id, hashSessionToken(token), 3600, 'test');
  const found = await store.getUserSessionByTokenHash(hashSessionToken(token));
  assert.deepEqual([found.id, found.session_id, found.email], [user.id, sessionId, user.email]);
  assert.equal((await store.getUserSessions(user.id)).length, 1);
  assert.equal(await store.revokeUserSession(user.id, sessionId), true);
  assert.equal(await store.getUserSessionByTokenHash(hashSessionToken(token)), null);

  // API keys
  const key = await store.createApiKey(user.id, { label: 'CLI', key: 'k-1', scope: 'read' });
  assert.equal(key.scope, 'read');
  assert.equal((await store.touchApiKeyLastUsed('k-1')).scope, 'read');
  assert.equal(await store.touchApiKeyLastUsed('nope'), undefined);
  await assert.rejects(store.createApiKey(user.id, { label: 'Again', key: 'k-1' }), { code: 'ER_DUP_ENTRY' });
  assert.equal(await store.deleteApiKey(user.id, key.id), true);

  // Passkeys
  await store.createPasskeyChallenge({ challenge_id: 'c'.repeat(43), challenge: 'abc', purpose: 'registration', user_id: user.id });
  assert.equal((await store.consumePasskeyChallenge('c'.repeat(43), 'registration', user.id)).challenge, 'abc');
  assert.equal(await store.consumePasskeyChallenge('c'.repeat(43), 'registration', user.id), undefined);
  const passkey = await store.createPasskey(user.id, { credential_id: 'cred-1', public_key: Buffer.from([1, 2, 3]), counter: 0, transports: ['internal'], name: 'Laptop' });
  assert.equal((await store.getPasskeyByCredentialId('cred-1')).user_id, user.id);
  assert.equal(await store.deletePasskey(user.id, passkey.id), true);

  // Password reset
  await store.createPasswordReset(user.id, 'digest-1');
  assert.equal(await store.consumePasswordReset('digest-1', 'hash'), true);
  assert.equal(await store.consumePasswordReset('digest-1', 'hash'), false);

  // OAuth: client, grant, tokens, device code
  await store.createOAuthClient({ client_id: 'pmc_1', client_name: 'pm CLI', redirect_uris: ['http://127.0.0.1/callback'] });
  const grantId = await store.createOAuthGrant({ user_id: user.id, client_id: 'pmc_1', scope: 'read write' });
  await store.createOAuthToken({ token_hash: 'a'.repeat(64), grant_id: grantId, kind: 'access', ttlSeconds: 60 });
  assert.equal((await store.getOAuthAccessToken('a'.repeat(64))).user_id, user.id);
  assert.equal((await store.getOAuthGrantsByUser(user.id))[0].client_name, 'pm CLI');
  assert.equal(await store.revokeOAuthGrant(user.id, grantId), true);
  assert.equal(await store.getOAuthAccessToken('a'.repeat(64)), undefined);

  // A new password ends every connected app, as it ends every other browser session
  const second = await store.createOAuthGrant({ user_id: user.id, client_id: 'pmc_1', scope: 'read write' });
  await store.createOAuthToken({ token_hash: 'b'.repeat(64), grant_id: second, kind: 'access', ttlSeconds: 60 });
  await store.createPasswordReset(user.id, 'digest-2');
  assert.equal(await store.consumePasswordReset('digest-2', 'hash'), true);
  assert.equal(await store.getOAuthAccessToken('b'.repeat(64)), undefined);
  const third = await store.createOAuthGrant({ user_id: user.id, client_id: 'pmc_1', scope: 'read' });
  await store.createOAuthToken({ token_hash: 'c'.repeat(64), grant_id: third, kind: 'access', ttlSeconds: 60 });
  await store.updateUserPassword(user.id, 'hash-2');
  assert.equal(await store.getOAuthAccessToken('c'.repeat(64)), undefined);
});

test('the database URL can allow public key retrieval, which a fresh MySQL needs on a private network', () => {
  const allowed = (url) => createPool(url).pool.config.connectionConfig.allowPublicKeyRetrieval;
  assert.equal(allowed('mysql://u:p@db:3306/pm?allowPublicKeyRetrieval=true'), true);
  assert.equal(allowed('mysql://u:p@db:3306/pm'), false);
});
