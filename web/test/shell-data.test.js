import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readShellData } from '../lib/shell-data.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function api({ user = { email: 'me@example.com' }, token = 'abc' } = {}) {
  const log = [];
  const get = async (path) => {
    log.push(`start ${path}`);
    await pause(30);
    log.push(`end ${path}`);
    return path === '/auth/session' ? { data: { user } } : { data: { collapsed_sections: ['Data'] } };
  };
  return { log, get, token: async () => token, locale: async () => 'en-AU' };
}

test('the session and the preferences are asked for together, not one after the other', async () => {
  const reader = api();
  const shell = await readShellData(reader);
  assert.deepEqual(reader.log.slice(0, 2).sort(), ['start /auth/session', 'start /preferences']);
  assert.deepEqual(shell.preferences, { data: { collapsed_sections: ['Data'] } });
  assert.equal(shell.session.data.user.email, 'me@example.com');
  assert.equal(shell.locale, 'en-AU');
});

test('the preferences of someone who is signed out are not used, and not asked for without a session cookie', async () => {
  // A cookie that no longer matches a user: asked for, ignored.
  const stale = api({ user: null });
  assert.deepEqual((await readShellData(stale)).preferences, {});
  // No cookie at all: not asked.
  const none = api({ user: null, token: null });
  assert.deepEqual((await readShellData(none)).preferences, {});
  assert.deepEqual(none.log, ['start /auth/session', 'end /auth/session']);
});

test('how many things need attention is asked for with the rest, only for someone signed in', async () => {
  const asked = (answer) => {
    const reader = api();
    const get = async (path) => (path.startsWith('/attention?') ? answer : reader.get(path));
    return readShellData({ ...reader, get, today: '2026-12-14' });
  };
  assert.equal((await asked({ data: { count: 3 } })).attentionCount, 3);
  assert.equal((await asked({ data: { count: 0 } })).attentionCount, 0);
  // An answer the API could not give (an error, or an older server that does not know the question) shows nothing.
  assert.equal((await asked({ error: 'x' })).attentionCount, 0);
  // Signed out, or no day to ask for: not asked.
  const reader = api({ user: null });
  assert.equal((await readShellData({ ...reader, today: '2026-12-14' })).attentionCount, 0);
  const noDay = api();
  assert.equal((await readShellData(noDay)).attentionCount, 0);
  assert.equal(noDay.log.some((line) => line.includes('/attention')), false);
});
