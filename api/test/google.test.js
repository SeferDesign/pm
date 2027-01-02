import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { decryptToken, loadCredentials, readState } from '../src/accounts.js';
import { completeGoogleSignIn, defaultIncludeBusy, eventBody, googleAuthorizeUrl, googleRedirect, listCalendarList, listEvents, normalizeEvent } from '../src/google.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const oauth = { github: {}, clickup: {}, linear: {}, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost', google: { clientId: 'gid', clientSecret: 'gsecret', redirectUri: 'http://localhost:9102/connect/google/callback' } };
const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test('Google returns you to localhost or your Tailscale address, never pm.localhost (which Google refuses)', () => {
  assert.equal(googleRedirect(oauth, 'https://pm.localhost'), 'http://localhost:9102/connect/google/callback');
  assert.equal(googleRedirect(oauth, 'http://localhost:9102'), 'http://localhost:9102/connect/google/callback');
  assert.equal(googleRedirect(oauth, 'https://my-mac.my-tailnet.ts.net:8443'), 'https://my-mac.my-tailnet.ts.net:8443/connect/google/callback');
  assert.equal(googleRedirect({ ...oauth, appUrl: 'https://pm.example.com' }, 'https://pm.example.com'), 'https://pm.example.com/connect/google/callback');
  assert.equal(googleRedirect({ ...oauth, appUrl: 'https://pm.example.com' }, 'https://evil.example.com'), 'http://localhost:9102/connect/google/callback');
  assert.equal(googleRedirect(oauth, 'https://evil.example.com'), 'http://localhost:9102/connect/google/callback');
  assert.equal(googleRedirect(oauth, 'javascript:1'), 'http://localhost:9102/connect/google/callback');
  const url = new URL(googleAuthorizeUrl(oauth, { state: 's', redirect: 'http://localhost:9102/connect/google/callback' }));
  assert.deepEqual([url.origin + url.pathname, url.searchParams.get('access_type'), url.searchParams.get('prompt'), url.searchParams.get('scope')], ['https://accounts.google.com/o/oauth2/v2/auth', 'offline', 'consent', 'openid email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/contacts.readonly']);
});

test('events count as busy unless cancelled, free, declined, an all-day note, or pm\'s own', () => {
  const calendar = { google_id: 'cal', name: 'Work', color: '#111' };
  const timed = { id: '1', summary: 'Standup', start: { dateTime: '2030-06-12T15:00:00Z' }, end: { dateTime: '2030-06-12T15:30:00Z' } };
  assert.equal(normalizeEvent(timed, calendar).busy, true);
  assert.equal(normalizeEvent({ ...timed, status: 'cancelled' }, calendar), null);
  assert.equal(normalizeEvent({ ...timed, transparency: 'transparent' }, calendar).busy, false);
  assert.equal(normalizeEvent({ ...timed, attendees: [{ self: true, responseStatus: 'declined' }] }, calendar).busy, false);
  assert.equal(normalizeEvent({ ...timed, attendees: [{ self: true, responseStatus: 'accepted' }] }, calendar).busy, true);
  assert.equal(normalizeEvent({ id: '2', summary: 'Birthday', start: { date: '2030-06-12' }, end: { date: '2030-06-13' } }, calendar).busy, false);
  assert.equal(normalizeEvent({ id: '3', summary: 'Away', eventType: 'outOfOffice', start: { date: '2030-06-12' }, end: { date: '2030-06-13' } }, calendar).busy, true);
  const mine = normalizeEvent({ ...timed, extendedProperties: { private: { pm: '1', pm_plan: '4', pm_block: 'b1' } } }, calendar);
  assert.deepEqual([mine.busy, mine.pm, mine.pm_plan], [false, true, 4]);
  assert.equal(normalizeEvent({ id: '4', summary: 'x' }, calendar), null);
  assert.equal(normalizeEvent({ ...timed, summary: undefined }, calendar).title, '(no title)');
});

test('calendars: yours and ones you can edit count by default; holidays, birthdays and read-only ones do not', async () => {
  assert.equal(defaultIncludeBusy({ id: 'me@x.com', accessRole: 'owner' }), true);
  assert.equal(defaultIncludeBusy({ id: 'team', accessRole: 'writer' }), true);
  assert.equal(defaultIncludeBusy({ id: 'team', accessRole: 'reader' }), false);
  assert.equal(defaultIncludeBusy({ id: 'en.usa#holiday@group.v.calendar.google.com', accessRole: 'reader' }), false);
  assert.equal(defaultIncludeBusy({ id: 'abc#contacts@group.v.calendar.google.com', accessRole: 'owner' }), false);
  let pages = 0;
  const fetch = async (url) => {
    pages += 1;
    return ok(url.includes('pageToken=p2')
      ? { items: [{ id: 'b', summary: 'B', accessRole: 'owner', hidden: true }, { id: 'c', summary: 'C', summaryOverride: 'Mine', accessRole: 'writer' }] }
      : { items: [{ id: 'a', summary: 'A', accessRole: 'owner', primary: true, backgroundColor: '#fff' }], nextPageToken: 'p2' });
  };
  const list = await listCalendarList('tok', { fetch });
  assert.deepEqual(list.map((item) => [item.google_id, item.name, item.is_primary, item.include_busy]), [['a', 'A', true, true], ['c', 'Mine', false, true]]);
  assert.equal(pages, 2);
});

test('events are read page by page for the range, in order', async () => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    return ok(url.includes('pageToken=n')
      ? { items: [{ id: 'e2', start: { dateTime: '2030-06-12T16:00:00Z' }, end: { dateTime: '2030-06-12T17:00:00Z' } }] }
      : { items: [{ id: 'e1', start: { dateTime: '2030-06-12T14:00:00Z' }, end: { dateTime: '2030-06-12T15:00:00Z' } }], nextPageToken: 'n' });
  };
  const events = await listEvents('tok', { google_id: 'a b@x.com', name: 'Work' }, { from: Date.parse('2030-06-12T00:00:00Z'), to: Date.parse('2030-06-13T00:00:00Z'), fetch });
  assert.deepEqual(events.map((event) => event.id), ['e1', 'e2']);
  assert.match(urls[0], /\/calendars\/a%20b%40x\.com\/events\?/);
  assert.match(urls[0], /singleEvents=true/);
  assert.match(urls[0], /timeMin=2030-06-12T00%3A00%3A00\.000Z/);
});

test('only the fields pm reads are asked for, and if Google refuses the list everything is read instead', async () => {
  const urls = [];
  const fetch = async (url) => {
    urls.push(url);
    if (new URL(url).searchParams.has('fields')) return { ok: false, status: 400, json: async () => ({ error: { message: 'Invalid field selection' } }) };
    return ok({ items: [{ id: 'e1', start: { dateTime: '2030-06-12T14:00:00Z' }, end: { dateTime: '2030-06-12T15:00:00Z' } }] });
  };
  const events = await listEvents('tok', { google_id: 'a', name: 'Work' }, { from: Date.parse('2030-06-12T00:00:00Z'), to: Date.parse('2030-06-13T00:00:00Z'), fetch });
  assert.deepEqual(events.map((event) => event.id), ['e1']);
  assert.equal(urls.length, 2);
  const fields = new URL(urls[0]).searchParams.get('fields');
  for (const name of ['iCalUID', 'summary', 'transparency', 'attendees(self', 'extendedProperties/private', 'conferenceData(entryPoints', 'hangoutLink', 'nextPageToken']) assert.ok(fields.includes(name), name);
  assert.equal(new URL(urls[1]).searchParams.has('fields'), false);
});

test('a block becomes an event that pm can find again', () => {
  const body = eventBody({ id: 'b3', task_id: 9, title: 'Fix the footer', start: Date.parse('2030-06-12T14:00:00Z'), end: Date.parse('2030-06-12T15:00:00Z') }, { plan: { id: 4 }, timeZone: 'America/Chicago', description: 'why', prefix: '▶ ' });
  assert.deepEqual([body.summary, body.start.dateTime, body.start.timeZone, body.reminders.useDefault], ['▶ Fix the footer', '2030-06-12T14:00:00.000Z', 'America/Chicago', false]);
  assert.deepEqual(body.extendedProperties.private, { pm: '1', pm_plan: '4', pm_block: 'b3', pm_task: '9' });
});

test('connecting Google: the redirect is kept in the state, a refresh token is required, and calendars are read at once', async () => {
  const store = new MemoryStore();
  const requests = [];
  const fetch = async (url, options = {}) => {
    requests.push({ url, body: options.body });
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(options.body);
      return ok(form.get('grant_type') === 'refresh_token' ? { access_token: 'new-access', expires_in: 3599 } : { access_token: 'access', refresh_token: 'refresh', expires_in: 60, scope: 'openid email calendar' });
    }
    if (url.includes('openidconnect')) return ok({ sub: 'g-42', email: 'rob@example.com', name: 'Rob', picture: 'https://p/x.png' });
    if (url.includes('calendarList')) return ok({ items: [{ id: 'primary-id', summary: 'Work', accessRole: 'owner', primary: true }] });
    throw new Error(`unexpected ${url}`);
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const started = (await inject(app, { method: 'POST', url: '/v1/accounts/google/authorize', headers: auth, payload: { origin: 'http://localhost:9102' } })).json();
  const url = new URL(started.url);
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:9102/connect/google/callback');
  assert.equal(readState(url.searchParams.get('state'), 'google', key).extra.redirect, 'http://localhost:9102/connect/google/callback');
  const done = await inject(app, { method: 'POST', url: '/v1/accounts/google/callback', headers: auth, payload: { code: 'c', state: url.searchParams.get('state') } });
  assert.equal(done.statusCode, 201);
  assert.deepEqual([done.json().account.login, done.json().account.avatar_url], ['rob@example.com', 'https://p/x.png']);
  const form = new URLSearchParams(requests.find((request) => request.url.endsWith('/token')).body);
  assert.deepEqual([form.get('grant_type'), form.get('redirect_uri'), form.get('client_id')], ['authorization_code', 'http://localhost:9102/connect/google/callback', 'gid']);
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'refresh');
  assert.deepEqual(store.calendars.map((calendar) => [calendar.name, calendar.include_busy]), [['Work', true]]);

  // The access token lasts an hour: an expiring one is renewed, and Google keeps the same refresh token.
  const credentials = await loadCredentials(store, { tokenKey: key }, { oauth, fetch });
  assert.equal(credentials.google[0].token, 'new-access');
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'refresh');

  // No refresh token (you approved before without revoking): a clear instruction, not a half-connected account.
  const noRefresh = async (target) => (target === 'https://oauth2.googleapis.com/token' ? ok({ access_token: 'a', expires_in: 1 }) : ok({}));
  await assert.rejects(completeGoogleSignIn('c', { oauth, redirect: 'http://localhost:9102/connect/google/callback', fetch: noRefresh }), /refresh token.*Remove pm/);
});
