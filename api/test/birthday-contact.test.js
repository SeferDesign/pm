// SDC-256: a birthday's Message button finds the person's phone number in your Google contacts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
const calendar = { google_id: 'c', name: 'Birthdays' };
const birthday = { id: 'b', summary: "Jane Doe's birthday", eventType: 'birthday', birthdayProperties: { contact: 'people/c123', type: 'birthday' }, start: { date: '2030-06-12' }, end: { date: '2030-06-13' } };

test('a birthday from the Birthdays calendar names its contact', () => {
  assert.equal(realGoogle.normalizeEvent(birthday, calendar).birthday_contact, 'people/c123');
  assert.equal(realGoogle.normalizeEvent({ ...birthday, eventType: 'default' }, calendar).birthday_contact, null);
  assert.equal(realGoogle.normalizeEvent({ ...birthday, birthdayProperties: { contact: '../x' } }, calendar).birthday_contact, null);
});

test('the number to message is a mobile one, else the first, in international form when Google has it', () => {
  assert.equal(realGoogle.messageNumber([{ value: '(415) 555-0100', type: 'home' }, { value: '415 555 0111', canonicalForm: '+14155550111', type: 'mobile' }]), '+14155550111');
  assert.equal(realGoogle.messageNumber([{ value: '(415) 555-0100', type: 'work' }]), '4155550100');
  assert.equal(realGoogle.messageNumber([]), null);
  assert.equal(realGoogle.messageNumber(undefined), null);
});

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

test('findContactPhone reads the named contact, and searches by name when it has no number', async () => {
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    if (url.includes('/people/c123?')) return json({ phoneNumbers: [{ value: '415 555 0111', canonicalForm: '+14155550111', type: 'mobile' }] });
    if (url.includes('/people/c404?')) return json({ error: { message: 'not found' } }, 404);
    if (url.includes('searchContacts') && url.includes('query=Jane+Doe')) return json({ results: [{ person: { names: [{ displayName: 'Jane Roe' }], phoneNumbers: [{ value: '1' }] } }, { person: { names: [{ displayName: 'Jane Doe' }], phoneNumbers: [{ value: '415 555 0122' }] } }] });
    return json({});
  };
  assert.equal(await realGoogle.findContactPhone('t', { contact: 'people/c123', name: 'Jane Doe', fetch }), '+14155550111');
  assert.equal(asked.length, 1);
  assert.equal(await realGoogle.findContactPhone('t', { contact: 'people/c404', name: 'Jane Doe', fetch }), '4155550122');
  assert.equal(await realGoogle.findContactPhone('t', { contact: 'people/c404', name: 'Nobody', fetch }), null);
  await assert.rejects(realGoogle.findContactPhone('t', { contact: 'people/c1', fetch: async () => json({ error: { message: 'denied' } }, 403) }), /reconnect Google to include contacts/);
});

test('GET /calendar/birthday-contact answers with the number, or says to reconnect', async () => {
  const store = new MemoryStore();
  const account = (login, scopes) => store.saveAccount({ provider: 'google', external_id: login, login, scopes, token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  await account('rob@example.com', 'openid https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/contacts.readonly');
  await account('old@example.com', 'openid https://www.googleapis.com/auth/calendar');
  const google = { ...realGoogle, findContactPhone: async (token, { contact, name }) => (contact === 'people/c123' && name === 'Jane Doe' ? '+14155550111' : null) };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const get = async (query) => (await inject(app, { method: 'GET', url: `/v1/calendar/birthday-contact?${new URLSearchParams(query)}`, headers: { authorization: 'Bearer t' } })).json();

  assert.deepEqual(await get({ account: 'rob@example.com', contact: 'people/c123', name: 'Jane Doe' }), { phone: '+14155550111' });
  assert.deepEqual(await get({ account: 'rob@example.com', name: 'Nobody' }), { phone: null });
  assert.deepEqual(await get({ account: 'old@example.com', contact: 'people/c123', name: 'Jane Doe' }), { phone: null, reconnect: true });
  assert.match((await get({ account: 'gone@example.com', name: 'Jane' })).problem, /not connected/);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/calendar/birthday-contact?account=rob@example.com', headers: { authorization: 'Bearer t' } })).statusCode, 400);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/calendar/birthday-contact?account=rob@example.com&name=Jane' })).statusCode, 401);
});
