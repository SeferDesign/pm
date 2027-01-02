// SDC-77: the meetings with a video call that the Mac app suggests recording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { videoCallOf, normalizeEvent } from '../src/google.js';
import { clearEventCache } from '../src/planning/service.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };

test('a video call is found from what Google says, or from a link in the location or description', () => {
  assert.deepEqual(videoCallOf({ hangoutLink: 'https://meet.google.com/abc-defg-hij' }), { url: 'https://meet.google.com/abc-defg-hij', provider: 'Google Meet' });
  assert.deepEqual(videoCallOf({ conferenceData: { conferenceSolution: { name: 'Zoom Meeting' }, entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1' }, { entryPointType: 'video', uri: 'https://x.zoom.us/j/1' }] } }),
    { url: 'https://x.zoom.us/j/1', provider: 'Zoom Meeting' });
  assert.deepEqual(videoCallOf({ location: 'Join: https://us02web.zoom.us/j/123456?pwd=abc.' }), { url: 'https://us02web.zoom.us/j/123456?pwd=abc', provider: 'Zoom' });
  assert.equal(videoCallOf({ description: '<p>Hi!<br><a href="https://teams.microsoft.com/l/meetup-join/19%3a1?a=1&amp;b=2">Join</a></p>' }).provider, 'Microsoft Teams');
  assert.equal(videoCallOf({ description: 'https://acme.webex.com/meet/rob' }).provider, 'Webex');
  // Not a call: an agenda link, a look-alike host, a Slack link that is not a huddle, a room name.
  assert.equal(videoCallOf({ description: 'Agenda: https://docs.example.com/zoom.us and https://notzoom.us/j/1' }), null);
  assert.equal(videoCallOf({ description: 'https://app.slack.com/client/T1/C1' }), null);
  assert.equal(videoCallOf({ location: 'Boardroom 2' }), null);
  assert.equal(videoCallOf({}), null);
});

test('an event keeps its call, guests (not you or a room) and a plain-text description', () => {
  const calendar = { google_id: 'cal', name: 'Work' };
  const found = normalizeEvent({
    id: '1', summary: 'Acme sync', start: { dateTime: '2030-06-12T15:00:00Z' }, end: { dateTime: '2030-06-12T15:30:00Z' },
    hangoutLink: 'https://meet.google.com/a-b-c', description: '<b>Agenda</b><br>Launch &amp; pricing',
    attendees: [{ email: 'me@example.com', self: true }, { email: 'room@resource.calendar.google.com', resource: true }, { email: 'dana@acme.example', displayName: 'Dana' }]
  }, calendar);
  assert.deepEqual([found.video.provider, found.attendees, found.description], ['Google Meet', [{ email: 'dana@acme.example', name: 'Dana' }], 'Agenda\nLaunch & pricing']);
  assert.equal(normalizeEvent({ id: '2', start: { dateTime: '2030-06-12T15:00:00Z' }, end: { dateTime: '2030-06-12T15:30:00Z' } }, calendar).video, null);
});

test('GET /calendar/meetings lists the video calls on now or soon that you are going to', async () => {
  clearEventCache();
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const now = Date.now();
  const minute = 60_000;
  const make = (id, title, from, to, extra = {}) => ({ id, ical_uid: id, title, start: now + from * minute, end: now + to * minute, all_day: false, busy: true, calendar_id: 'work', calendar_name: 'Work', color: null, pm: false, declined: false, video: null, attendees: [], description: null, ...extra });
  const call = { url: 'https://meet.google.com/x', provider: 'Google Meet' };
  const events = [
    make('soon', 'Acme sync', 4, 34, { video: call, attendees: [{ email: 'dana@acme.example', name: 'Dana' }], description: 'Launch' }),
    make('now', 'Standup', -5, 10, { video: call }),
    make('over', 'Earlier', -60, -30, { video: call }),
    make('far', 'Tomorrow', 24 * 60, 25 * 60, { video: call }),
    make('plain', 'Lunch', 5, 35),
    make('declined', 'Skipped', 5, 35, { video: call, declined: true }),
    make('mine', 'Block', 5, 35, { video: call, pm: true }),
    make('allday', 'Offsite', 0, 600, { video: call, all_day: true })
  ];
  const google = { ...realGoogle, listCalendarList: async () => [{ google_id: 'work', name: 'Work', color: '#0b8043', access_role: 'owner', is_primary: true, include_busy: true }], listEvents: async () => events };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  const get = (url) => inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: 'Bearer t' } });
  await inject(app, { method: 'POST', url: '/v1/calendars/sync', headers: { authorization: 'Bearer t' } });
  const found = (await get('/calendar/meetings')).json();
  assert.deepEqual(found.meetings.map((meeting) => meeting.title), ['Standup', 'Acme sync']);
  assert.deepEqual([found.meetings[1].video_url, found.meetings[1].provider, found.meetings[1].attendees, found.meetings[1].description], ['https://meet.google.com/x', 'Google Meet', [{ email: 'dana@acme.example', name: 'Dana' }], 'Launch']);
  assert.ok(Date.parse(found.meetings[1].start) > now);
  // A short window leaves out what starts later.
  assert.deepEqual((await get('/calendar/meetings?ahead=2')).json().meetings.map((meeting) => meeting.title), ['Standup']);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/calendar/meetings' })).statusCode, 401);
});
