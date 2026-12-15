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
