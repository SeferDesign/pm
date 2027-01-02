// SDC-246: each person chooses, for every connected Google account, whether it is used for their calendar and for email on Needs Me.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { clearEmailCache } from '../src/email.js';
import * as realGoogle from '../src/google.js';
import * as realGmail from '../src/gmail.js';
import { gmailScope } from '../src/gmail.js';
import { clearEventCache } from '../src/planning/service.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'k';
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };

async function setup() {
  clearEventCache();
  clearEmailCache();
  const store = new MemoryStore();
  for (const [external, login] of [['g1', 'work@example.com'], ['g2', 'home@example.com']]) {
    await store.saveAccount({ provider: 'google', external_id: external, login, token_encrypted: encryptToken(`tok-${external}`, key), refresh_token_encrypted: encryptToken('r', key), token_expires_at: '2099-01-01 00:00:00', scopes: `openid ${gmailScope}` });
  }
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  const google = { ...realGoogle, listCalendarList: async (token) => [{ google_id: `cal-${token}`, name: `Calendar ${token}`, color: '#111', access_role: 'owner', is_primary: true, include_busy: true }], listEvents: async () => [] };
  const asked = [];
  const gmail = { ...realGmail, listInbox: async (token, { account }) => { asked.push(account.label); return [{ id: `t-${account.accountId}`, account_id: account.accountId, account: account.label, subject: `Mail for ${account.label}`, from_name: 'Dana', from_email: 'd@example.com', snippet: '', at: '2026-12-14T10:00:00.000Z', unread: true, messages: 1 }]; } };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google, gmail });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  const [shared, one, two] = [as('t'), as('user-key-1'), as('user-key-2')];
  await shared('POST', '/calendars/sync');
  return { one, two, asked };
}

test('Google accounts are listed in the preferences: calendar and email on until switched off', async () => {
  const { one } = await setup();
  const accounts = (await one('GET', '/preferences')).json().google_accounts;
  assert.deepEqual(accounts.map((account) => [account.account_id, account.login, account.calendar, account.email]), [[1, 'work@example.com', true, true], [2, 'home@example.com', true, true]]);
});

test('two accounts can be used for email and only one for the calendar, each person choosing for themselves', async () => {
  const { one, two, asked } = await setup();
  const saved = (await one('PATCH', '/preferences', { google_accounts: { 1: { email: true }, 2: { email: true, calendar: false } } })).json();
  assert.deepEqual(saved.google_accounts.map((account) => [account.calendar, account.email]), [[true, true], [false, true]]);
  assert.equal(saved.include_email, true);
  // Email comes from both accounts.
  const page = (await one('GET', '/attention?today=2026-12-14')).json();
  assert.deepEqual(page.sections.find((section) => section.key === 'email').items.map((item) => item.email.account).sort(), ['home@example.com', 'work@example.com']);
  // Calendars: the second account never counts for this person, and says why.
  const mine = (await one('GET', '/calendars')).json().calendars;
  assert.deepEqual(mine.map((calendar) => [calendar.account_id, calendar.include_busy, calendar.account_off]), [[1, true, false], [2, false, true]]);
  // Nothing changed for the other person.
  assert.deepEqual((await two('GET', '/calendars')).json().calendars.map((calendar) => [calendar.include_busy, calendar.account_off]), [[true, false], [true, false]]);
  assert.equal((await two('GET', '/preferences')).json().include_email, true);
  assert.equal(asked.length, 2);
});

test('email from one account only; switching it off for all and the checks on what can be chosen', async () => {
  const { one, asked } = await setup();
  await one('PATCH', '/preferences', { google_accounts: { 1: { email: false } } });
  const page = (await one('GET', '/attention?today=2026-12-14')).json();
  assert.deepEqual(page.sections.find((section) => section.key === 'email').items.map((item) => item.email.account), ['home@example.com']);
  assert.deepEqual(asked, ['home@example.com']);
  assert.equal((await one('PATCH', '/preferences', { include_email: false })).json().google_accounts.some((account) => account.email), false);
  assert.equal((await one('PATCH', '/preferences', { google_accounts: { 9: { email: true } } })).statusCode, 404);
  assert.equal((await one('PATCH', '/preferences', { google_accounts: { 1: { email: 'yes' } } })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { google_accounts: { 1: { mail: true } } })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { google_accounts: [] })).statusCode, 400);
});
