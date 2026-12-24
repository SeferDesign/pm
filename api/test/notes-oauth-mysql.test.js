// Note saving, OAuth codes and tokens, and launch expiry against a real MySQL: the guards are in the SQL, which the in-memory store
// cannot check. Set TEST_DATABASE_URL to a server the test may create a throwaway database on. Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { seedUser } from '../src/db/seed-user.js';
import { MySqlStore } from '../src/db/store.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('notes, OAuth tokens and waiting launches keep their guards on MySQL', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const name = `pm_test_${randomBytes(4).toString('hex')}`;
  const admin = createPool(`${serverUrl.replace(/\/$/, '')}/mysql`);
  await admin.query(`CREATE DATABASE \`${name}\``);
  const pool = createPool(`${serverUrl.replace(/\/$/, '')}/${name}`);
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  });
  await initializeSchema(pool);
  process.env.SEED_USER_EMAIL = 'owner@example.test';
  await seedUser(pool, 'example123');
  const store = new MySqlStore(pool);
  const user = await store.getUserByEmail('owner@example.test');

  await t.test('a note is saved only over the version it started from, and comes back at its path', async () => {
    const made = await store.createPmNote({ path: 'Acme/plan.md', content: 'Off by 50%_ today', hash: 'a' });
    assert.equal(await store.createPmNote({ path: 'Acme/plan.md', content: 'other', hash: 'b' }), null);
    const saved = await store.updatePmNote(made.id, { content: 'two', hash: 'c' }, made.version);
    assert.equal(saved.version, made.version + 1);
    assert.equal(await store.updatePmNote(made.id, { content: 'stale', hash: 'd' }, made.version), null);
    assert.equal((await store.getPmNote(made.id)).content, 'two');
    assert.equal(await store.deletePmNote(made.id, made.version), false);
    assert.equal(await store.deletePmNote(made.id, saved.version), true);
    assert.equal((await store.createPmNote({ path: 'Acme/plan.md', content: 'Off by 50%_ again', hash: 'e' })).id, made.id);
    await store.createPmNote({ path: 'Acme/other.md', content: 'Off by 50 today', hash: 'f' });
    assert.deepEqual((await store.listPmNotes({ q: '50%_' })).map((note) => note.path), ['Acme/plan.md']);
    assert.equal(await store.restorePmNote(made.id), null);
  });

  await t.test('a code is exchanged once and a refresh token is spent once', async () => {
    await store.createOAuthClient({ client_id: 'pmc_test', client_name: 'Test', redirect_uris: ['https://example.test/cb'] });
    await store.createOAuthAuthorizationCode({ code_hash: 'a'.repeat(64), client_id: 'pmc_test', user_id: user.id, redirect_uri: 'https://example.test/cb', code_challenge: 'x'.repeat(43), scope: 'read', ttlSeconds: 60 });
    assert.equal((await store.consumeOAuthAuthorizationCode('a'.repeat(64))).scope, 'read');
    assert.equal(await store.consumeOAuthAuthorizationCode('a'.repeat(64)), undefined);
    const grant = await store.createOAuthGrant({ user_id: user.id, client_id: 'pmc_test', scope: 'read' });
    const token = (letter) => store.createOAuthToken({ token_hash: letter.repeat(64), grant_id: grant, kind: 'refresh', ttlSeconds: 600 });
    await token('b');
    assert.equal(await store.useOAuthRefreshToken('b'.repeat(64)), true);
    assert.equal(await store.useOAuthRefreshToken('b'.repeat(64)), false);
    // The answer that issued `c` never arrived: showing `b` again replaces it.
    await token('c');
    assert.equal(await store.replaceUnreceivedOAuthRefreshToken('b'.repeat(64), grant), true);
    assert.equal(await store.getOAuthRefreshToken('c'.repeat(64)), undefined);
    // Once a later one was used too, an older one is a leak.
    await token('d');
    await store.useOAuthRefreshToken('d'.repeat(64));
    await pool.query('UPDATE oauth_tokens SET used_at = used_at - INTERVAL 1 MINUTE WHERE token_hash = ?', ['b'.repeat(64)]);
    assert.equal(await store.replaceUnreceivedOAuthRefreshToken('b'.repeat(64), grant), false);
  });

  await t.test('an asked-for answer waits for the Mac, and AI work its agent lost ends', async () => {
    const add = (action, options) => store.createLaunch({ action, title: action, options });
    const ordinary = await add('research', { prompt: 'x' });
    const asked = await add('research', { prompt: 'x', reply_to: '7' });
    const lost = await add('research', { prompt: 'x' });
    await pool.query('UPDATE launches SET created_at = UTC_TIMESTAMP() - INTERVAL 1 HOUR');
    await pool.query("UPDATE launches SET status = 'running', claimed_at = UTC_TIMESTAMP() - INTERVAL 4 HOUR WHERE id = ?", [lost.id]);
    assert.equal((await store.claimLaunch()).id, asked.id);
    assert.equal((await store.getLaunch(ordinary.id)).status, 'expired');
    assert.equal((await store.getLaunch(lost.id)).status, 'failed');
  });
});
