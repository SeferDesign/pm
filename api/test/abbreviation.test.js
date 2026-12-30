import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { deriveAbbreviation, normalizeAbbreviation } from '../src/abbreviation.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('an abbreviation is the initials of the name, without what every company ends with', () => {
  assert.equal(deriveAbbreviation('Blue River Bakery LLC'), 'BRB');
  assert.equal(deriveAbbreviation('Green Valley Supply Co Inc'), 'GVS');
  assert.equal(deriveAbbreviation('Oak Lane Co'), 'OLC');
  assert.equal(deriveAbbreviation('Cedar Works'), 'CW');
  assert.equal(deriveAbbreviation('Bank of the West'), 'BW');
  assert.equal(deriveAbbreviation('PM'), 'PM');
  assert.equal(deriveAbbreviation('Acme'), 'ACM');
  assert.equal(deriveAbbreviation('Zoë’s Café'), 'ZC');
});

test('no two names get the same one, however alike they are', () => {
  const taken = [];
  for (let n = 0; n < 60; n += 1) taken.push(deriveAbbreviation('Blue River Bakery', taken));
  for (const name of ['X', '', '!!!']) taken.push(deriveAbbreviation(name, taken));
  assert.equal(new Set(taken).size, taken.length);
  assert.ok(taken.every((item) => normalizeAbbreviation(item) === item), taken.join(' '));
  assert.deepEqual(taken.slice(0, 3), ['BRB', 'BRI', 'BRV']);
});

test('a client gets one when made, keeps it on rename, and cannot take another\'s', async () => {
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 'test-token', sync: async () => ({}) });
  const send = async (method, url, payload) => {
    const answer = await inject(app, { method, url, headers: { authorization: 'Bearer test-token' }, payload });
    return { status: answer.statusCode, body: answer.json() };
  };
  const post = (name, more) => send('POST', '/v1/clients', { name, ...more });
  assert.equal((await post('Acme Corp')).body.abbreviation, 'ACM');
  assert.equal((await post('Acme Studio')).body.abbreviation, 'AS');
  assert.equal((await post('Acme Tools', { abbreviation: 'as' })).status, 409);
  assert.equal((await post('Acme Tools', { abbreviation: 'TOOL' })).status, 400);
  assert.equal((await send('PATCH', '/v1/clients/acme-studio', { name: 'Studio Nine' })).body.abbreviation, 'AS');
  assert.equal((await send('PATCH', '/v1/clients/acme-studio', { abbreviation: 'acm' })).status, 409);
  assert.equal((await send('PATCH', '/v1/clients/acme-studio', { abbreviation: 's9' })).body.abbreviation, 'S9');
  assert.equal((await send('PATCH', '/v1/clients/acme-studio', { abbreviation: '' })).body.abbreviation, 'SN', 'cleared, it is chosen again');
});
