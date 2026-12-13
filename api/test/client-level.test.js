import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { apiLevel, minClientLevel } from '../src/client-level.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

test('the levels the server has are the ones in contracts/client-level.json, which the clients are tested against', async () => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../contracts/client-level.json');
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), { api_level: apiLevel, min_client_level: minClientLevel },
    'Change contracts/client-level.json with the levels, then the CLI (cli/src/api.rs) and the Apple app (APIClient.swift) in the same pull request.');
});

test('every /v1 answer says the levels, health and pulse say them too, and a client older than the minimum is turned away', async () => {
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const get = (url, headers = {}) => inject(app, { method: 'GET', url, headers: { ...auth, ...headers } });
  const health = await get('/v1/health');
  assert.deepEqual([health.json().api_level, health.json().min_client_level, health.headers['x-pm-api-level'], health.headers['x-pm-min-client-level']], [apiLevel, minClientLevel, String(apiLevel), String(minClientLevel)]);
  assert.deepEqual([(await get('/v1/pulse')).json().api_level, (await get('/v1/pulse', { 'x-pm-client-level': String(apiLevel) })).statusCode], [apiLevel, 200]);
  // No level (the web app, a script) or a current one is let through; a level below the minimum is not, and the answer says how to update.
  assert.equal((await get('/v1/overview')).statusCode, 200);
  if (minClientLevel > 0) {
    const refused = await get('/v1/overview', { 'x-pm-client-level': String(minClientLevel - 1) });
    assert.equal(refused.statusCode, 426);
    assert.deepEqual([refused.json().code, refused.json().min_client_level], ['update_required', minClientLevel]);
    assert.match(refused.json().error, /Update it/);
    assert.equal(refused.headers['x-pm-min-client-level'], String(minClientLevel));
  }
});
