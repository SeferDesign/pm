import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, applyProjectSkips, newestId, notificationLink, notificationsToShow, readBrowserSetting, setupProblem, testLines, toggleSkip } from '../lib/notifications.js';

test('a browser notification is shown once: only unseen ones after the last shown, oldest first', () => {
  const inbox = [{ id: 9, unseen: true }, { id: 8, unseen: false }, { id: 7, unseen: true }, { id: 4, unseen: true }];
  assert.deepEqual(notificationsToShow(inbox, 5).map((item) => item.id), [7, 9]);
  assert.deepEqual(notificationsToShow(inbox, 9), []);
  assert.equal(newestId(inbox, 12), 12);
  assert.equal(newestId(inbox), 9);
  assert.deepEqual(notificationsToShow(undefined, 0), []);
});

test('the browser setting survives nothing, junk and a good value', () => {
  assert.deepEqual(readBrowserSetting(null), { enabled: false, lastId: 0 });
  assert.deepEqual(readBrowserSetting('{nope'), { enabled: false, lastId: 0 });
  assert.deepEqual(readBrowserSetting('{"enabled":true,"lastId":14}'), { enabled: true, lastId: 14 });
  assert.deepEqual(readBrowserSetting('{"enabled":"yes"}'), { enabled: false, lastId: 0 });
});

test('a pm path becomes an address on this origin, and an external one is left alone', () => {
  assert.equal(notificationLink('/tasks/12', 'https://pm.example.com/'), 'https://pm.example.com/tasks/12');
  assert.equal(notificationLink('https://github.com/acme/site/pull/12', 'https://pm.example.com'), 'https://github.com/acme/site/pull/12');
  assert.equal(notificationLink(null, 'https://pm.example.com'), null);
});

test('how long ago reads in short words', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  assert.equal(ago('2026-12-08T11:59:40Z', now), 'just now');
  assert.equal(ago('2026-12-08T11:30:00Z', now), '30 min ago');
  assert.equal(ago('2026-12-08T09:00:00Z', now), '3 h ago');
  assert.equal(ago('2026-12-01T09:00:00Z', now), 'Dec 1');
  assert.equal(ago('nonsense', now), '');
});

test('a test says what happened on each channel it tried, and nothing for one that is off', () => {
  assert.deepEqual(testLines({ email: 'sent', push: 'off' }), [{ channel: 'Email', ok: true, text: 'sent' }]);
  assert.deepEqual(testLines({ email: 'SMTP is down', push: 'sent to 2 devices' }).map((line) => [line.channel, line.ok]), [['Email', false], ['Push', true]]);
  assert.deepEqual(testLines({ email: 'off', push: 'off' }), []);
});

test('it says plainly when the channel chosen is not set up on the server', () => {
  assert.equal(setupProblem({ channel: 'neither', email_available: false, push_available: false }), null);
  assert.equal(setupProblem({ channel: 'both', email_available: true, push_available: true }), null);
  assert.match(setupProblem({ channel: 'email', email_available: false })[0], /Email is not set up/);
  assert.match(setupProblem({ channel: 'push', push_available: false })[0], /Push to iPhone and iPad is not set up.*PM app/);
  assert.equal(setupProblem({ channel: 'both', email_available: false, push_available: false }).length, 2);
});

test('skips for a project are laid over the ones kept, and an empty list takes the project off', () => {
  assert.deepEqual(applyProjectSkips({ 3: ['mention'] }, { 4: ['agent'] }), { 3: ['mention'], 4: ['agent'] });
  assert.deepEqual(applyProjectSkips({ 3: ['mention'] }, { 3: [] }), {});
  assert.deepEqual(applyProjectSkips(undefined, { 3: ['agent'] }), { 3: ['agent'] });
  assert.deepEqual(toggleSkip(['mention'], 'agent', true), ['mention', 'agent']);
  assert.deepEqual(toggleSkip(['mention'], 'mention', true), ['mention']);
  assert.deepEqual(toggleSkip(['mention', 'agent'], 'mention', false), ['agent']);
});
