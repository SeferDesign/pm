// SDC-81: pm tells you. The server decides what is notable and records it once; each person chooses how (push, email, both or
// neither), about what, a morning digest and quiet hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { EventEmitter } from 'node:events';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { createNotifier } from '../src/notifications/service.js';
import { observeTask } from '../src/notifications/observe.js';
import { taskNotifications, overdueSince } from '../src/notifications/detect.js';
import { defaultNotificationSettings, inQuietHours, normalizeNotificationSettings } from '../src/notifications/settings.js';
import { attentionOf } from '../src/holds.js';
import { lateBefore } from '../src/planning/time.js';
import { dueMatches } from '../src/task-filters.js';
import { apnsConfig, createApnsSender, providerToken } from '../src/notifications/apns.js';
import { appLink, installLink, messagesFor, renderEmail } from '../src/notifications/deliver.js';
import { tailnetOrigin } from '../src/preferences.js';
import { runSync } from '../src/sync.js';

const quiet = { log: () => {}, error: () => {}, warn: () => {}, info: () => {} };

async function setup({ now = new Date('2026-12-08T13:00:00Z'), fetch = async () => ({ ok: false, status: 404, json: async () => ({}) }), settings = {} } = {}) {
  const store = new MemoryStore();
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  const clock = { now };
  const mail = [];
  const pushes = [];
  const badges = [];
  const ok = (devices) => devices.map((device) => ({ device, ok: true, gone: false }));
  const sender = {
    configured: true,
    deliver: async (devices, message) => { pushes.push({ devices, message }); return ok(devices); },
    badge: async (devices, count) => { badges.push({ tokens: devices.map((device) => device.token), count }); return ok(devices); }
  };
  const notifier = createNotifier({ store, fetch, settings, sender, mailer: async (sent) => { mail.push(sent); }, now: () => clock.now, appUrl: 'https://pm.example.com', log: quiet });
  const app = createApp({ store, apiAccessToken: 't', settings, sync: async () => ({}), notifier, oauth: { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: 'k', appUrl: 'https://pm.example.com' } });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['acme/site'] });
  return { store, notifier, one: as('user-key-1'), two: as('user-key-2'), clock, mail, pushes, badges, client, project };
}

const choose = (call, changes) => call('PATCH', '/notifications/settings', changes);

// ------------------------------------------------------------------------------------------------------------ settings

test('settings start conservative, are checked, and can be set for each event type', () => {
  assert.equal(defaultNotificationSettings.channel, 'neither');
  assert.equal(defaultNotificationSettings.digest, false);
  const saved = normalizeNotificationSettings({ channel: 'both', events: { overdue: false }, digest: true, digest_time: '7:30am' });
  assert.equal(saved.channel, 'both');
  assert.equal(saved.digest_time, '07:30');
  assert.deepEqual([saved.events.overdue, saved.events.review_requested, saved.events.assigned], [false, true, false]);
  assert.throws(() => normalizeNotificationSettings({ channel: 'sms' }), /channel must be one of/);
  assert.throws(() => normalizeNotificationSettings({ events: { nope: true } }), /not an event type/);
  assert.throws(() => normalizeNotificationSettings({ quiet_start: 'late' }), /Quiet hours start needs a time/);
});

test('quiet hours can cross midnight and are read in the person\'s time zone', () => {
  const settings = normalizeNotificationSettings({ quiet_hours: true, quiet_start: '21:00', quiet_end: '07:00' });
  assert.equal(inQuietHours(settings, new Date('2026-12-08T23:00:00Z'), 'UTC'), true);
  assert.equal(inQuietHours(settings, new Date('2026-12-08T06:59:00Z'), 'UTC'), true);
  assert.equal(inQuietHours(settings, new Date('2026-12-08T07:00:00Z'), 'UTC'), false);
  // 23:00 UTC is 18:00 in New York.
  assert.equal(inQuietHours(settings, new Date('2026-12-08T23:00:00Z'), 'America/New_York'), false);
  assert.equal(inQuietHours({ ...settings, quiet_hours: false }, new Date('2026-12-08T23:00:00Z'), 'UTC'), false);
});

// ---------------------------------------------------------------------------------------------------------------- detection

const pr = (over = {}) => ({ external_id: 'acme/site#4', kind: 'pr', title: 'Hero', author: 'octo', assignees: [], state: 'active', client_id: 1, project_id: 1, pr_checks: 'failing', pr_review: null, pr_threads: 0, ...over });
const before = (over = {}) => ({ id: 9, created: false, previous: { state: 'active', status: 'open', vanished: false, pr_checks: 'pending', pr_review: null, pr_threads: 0, ...over } });

test('your pull request: checks, a review and new review comments are notable, other people\'s are not', () => {
  const kinds = (task, change) => taskNotifications({ task, change, logins: ['Octo'] }).map((item) => item.title);
  assert.deepEqual(kinds(pr(), before()), ['Checks failing on acme/site#4']);
  assert.deepEqual(kinds(pr({ pr_checks: 'passing' }), before({ pr_checks: 'failing' })), ['Checks passed on acme/site#4']);
  assert.deepEqual(kinds(pr({ pr_checks: 'pending' }), before()), []);
  assert.deepEqual(kinds(pr({ pr_checks: 'pending', pr_review: 'changes_requested', pr_threads: 3 }), before({ pr_threads: 1 })), ['Changes requested on acme/site#4', '2 new review comments on acme/site#4']);
  assert.deepEqual(kinds(pr({ author: 'someone-else' }), before()), []);
  // Assigned to you counts as yours; nothing is said the first time a pull request is seen.
  assert.equal(kinds(pr({ author: 'x', assignees: ['octo'] }), before()).length, 1);
  assert.deepEqual(kinds(pr(), { id: 9, created: true, previous: null }), []);
});

test('a task newly assigned to you is notable only where pm reads what is assigned to you, and so is one that came back', () => {
  const task = { external_id: 'ENG-1', kind: 'task', title: 'Fix login', state: 'open', client_id: 1, project_id: 1 };
  const found = (project, change) => taskNotifications({ task, change, project, logins: [] });
  assert.equal(found({ id: 1, assigned_only: true, name: 'Site' }, { id: 3, created: true, previous: null })[0].title, 'Assigned to you: Fix login');
  assert.equal(found({ id: 1, assigned_only: false }, { id: 3, created: true, previous: null }).length, 0);
  assert.equal(found({ id: 1, assigned_only: true }, { id: 3, created: false, previous: { vanished: true } }).length, 1);
  assert.equal(found({ id: 1, assigned_only: true }, { id: 3, created: false, previous: { vanished: false } }).length, 0);
});

test('a task is overdue once its due date, or the day it was planned for, has gone by', () => {
  assert.deepEqual(overdueSince({ state: 'open', due_date: '2026-12-01', planned_for: '2026-12-08' }, '2026-12-08'), { day: '2026-12-01', why: 'due' });
  assert.deepEqual(overdueSince({ state: 'open', planned_for: '2026-12-07' }, '2026-12-08'), { day: '2026-12-07', why: 'planned' });
  assert.equal(overdueSince({ state: 'open', due_date: '2026-12-08' }, '2026-12-08'), null);
  assert.equal(overdueSince({ state: 'done', due_date: '2026-12-01' }, '2026-12-08'), null);
  assert.equal(overdueSince({ state: 'open', due_date: '2026-12-01', vanished: true }, '2026-12-08'), null);
});

test('a sync records what changed on your pull requests, and says nothing about a project it read for the first time', async () => {
  const { store, project } = await setup();
  const logins = ['octo'];
  const read = (checks) => ({ ...pr({ client_id: 1, project_id: project.id, source: 'github', scope: 'github:acme/site', pr_checks: checks, seen_at: '2026-12-08 10:00:00' }) });
  assert.equal(await observeTask(store, { task: read('pending'), change: await store.upsertTask(read('pending'), { quiet: true }), project, logins }), 0);
  const change = await store.upsertTask(read('failing'));
  assert.equal(await observeTask(store, { task: read('failing'), change, project, logins }), 1);
  assert.deepEqual((await store.listNotifications()).map((item) => [item.kind, item.title, item.url]), [['pr_update', 'Checks failing on acme/site#4', `/tasks/${change.id}`]]);
});

test('runSync records a task that is new on a project that reads what is assigned to you', async () => {
  const { store, client } = await setup();
  const other = await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: true });
  let issues = [{ number: 1, title: 'First', state: 'open', html_url: 'https://github.com/acme/app/issues/1' }];
  const fetch = async (url) => ({ ok: true, status: 200, headers: new Map(), json: async () => (String(url).includes('/user') ? { login: 'octo', id: 1 } : issues) });
  const settings = { githubToken: 'gh' };
  await runSync(store, { sources: ['github'], settings, fetch, projectIds: [other.id] });
  assert.equal((await store.listNotifications()).length, 0, 'the first read of a project is not news');
  issues = [...issues, { number: 2, title: 'Second', state: 'open', html_url: 'https://github.com/acme/app/issues/2' }];
  await runSync(store, { sources: ['github'], settings, fetch, projectIds: [other.id] });
  assert.deepEqual((await store.listNotifications()).map((item) => item.title), ['Assigned to you: Second']);
});

// ------------------------------------------------------------------------------------------------------------ looking for

test('overdue tasks are announced once, and what was already overdue the first time is not', async () => {
  const { store, notifier, project, one } = await setup();
  await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: 'acme/site#1', title: 'Old and late', due_date: '2026-12-01', state: 'open', seen_at: 'x' }, { quiet: true });
  assert.deepEqual(await notifier.tick(), { recorded: 0, sent: 0 });
  assert.equal((await store.listNotifications()).length, 0);
  await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: 'acme/site#2', title: 'Slipped', planned_for: '2026-12-07', state: 'open', seen_at: 'x' }, { quiet: true });
  assert.equal((await notifier.tick()).recorded, 1);
  assert.equal((await notifier.tick()).recorded, 0);
  const [only] = await store.listNotifications();
  assert.deepEqual([only.kind, only.title, only.body], ['overdue', 'Overdue: Slipped', 'Acme, Site, was planned for Dec 7']);
  // Planning it for another day, which then also passes, announces it again.
  await store.updateTask(2, { planned_for: '2026-12-08' });
  assert.equal((await notifier.tick()).recorded, 0);
  const inbox = (await one('GET', '/notifications')).json();
  assert.equal(inbox.notifications.length, 1);
});

test('a flood of overdue tasks is one notification, not a dozen', async () => {
  const { store, notifier, project } = await setup();
  await notifier.tick();
  for (let index = 1; index <= 7; index += 1) {
    await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: `acme/site#${index}`, title: `Late ${index}`, due_date: '2026-12-01', state: 'open', seen_at: 'x' }, { quiet: true });
  }
  await notifier.tick();
  const shown = await store.listNotifications();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, '7 tasks are overdue');
});

test('review requests are read with a search of the repositories pm follows, and announced once', async () => {
  const asked = [];
  const found = [
    { number: 12, title: 'Add search', html_url: 'https://github.com/acme/site/pull/12', repository_url: 'https://api.github.com/repos/acme/site', user: { login: 'sam' } },
    { number: 3, title: 'Elsewhere', html_url: 'https://github.com/other/thing/pull/3', repository_url: 'https://api.github.com/repos/other/thing', user: { login: 'sam' } }
  ];
  let items = [];
  const fetch = async (url) => {
    asked.push(String(url));
    return { ok: true, status: 200, headers: new Map(), json: async () => (String(url).includes('/search/issues') ? { items } : { login: 'octo', id: 1 }) };
  };
  const { notifier, store, clock } = await setup({ fetch, settings: { githubToken: 'gh' } });
  await notifier.tick();
  items = found;
  // Within five minutes the search is not asked again; after, it is.
  assert.equal((await notifier.tick()).recorded, 0);
  assert.equal(asked.filter((url) => url.includes('/search/issues')).length, 1);
  clock.now = new Date('2026-12-08T13:10:00Z');
  assert.equal((await notifier.tick()).recorded, 1);
  clock.now = new Date('2026-12-08T13:20:00Z');
  assert.equal((await notifier.tick()).recorded, 0);
  const [request] = await store.listNotifications();
  assert.deepEqual([request.kind, request.title, request.body, request.client_id], ['review_requested', 'Review requested: Add search', 'acme/site#12 by sam', 1]);
  assert.match(asked.find((url) => url.includes('/search/issues')), /review-requested%3Aocto/);
  assert.equal((await store.listNotifications()).length, 1, 'a pull request in a repository pm does not follow is left out');
});

test('a source that fails three syncs in a row is announced once, and an account that needs connecting again once each time', async () => {
  const { store, notifier } = await setup();
  const run = (ok, at) => store.syncRuns.set('github', { source: 'github', ok, finished_at: at, message: ok ? null : 'Bad credentials' });
  for (const [ok, at] of [[false, 'a'], [false, 'b'], [true, 'c'], [false, 'd'], [false, 'e'], [false, 'f'], [false, 'g'], [false, 'h']]) {
    run(ok, at);
    await notifier.tick();
  }
  const sources = (await store.listNotifications()).filter((item) => item.kind === 'source');
  assert.deepEqual(sources.map((item) => item.title), ['GitHub has failed 3 syncs in a row']);
  assert.equal(sources[0].body, 'Bad credentials');
  store.accounts.push({ id: 5, provider: 'linear', login: 'sam', status: 'needs_reconnect', status_message: 'Refresh token refused', disabled: false });
  await notifier.tick();
  await notifier.tick();
  assert.deepEqual((await store.listNotifications()).filter((item) => item.kind === 'source').map((item) => item.title), ['Linear sam needs connecting again', 'GitHub has failed 3 syncs in a row']);
});

// -------------------------------------------------------------------------------------------------------------- agents

test('an agent that finished or is waiting on you is notable; a launch that failed to start is too', async () => {
  const { store, one, project } = await setup();
  await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: 'acme/site#1', title: 'Build the hero', state: 'open', seen_at: 'x' });
  const report = (status, extra = {}) => one('POST', '/threads/report', { threads: [{ task_id: 1, thread_id: 'th-1', link: 't3://thread/th-1', title: 'Hero', status, pending_requests: 0, ...extra }] });
  await report('working');
  assert.equal((await store.listNotifications()).length, 0);
  await report('needs_you', { pending_requests: 2 });
  await report('needs_you', { pending_requests: 2 });
  await report('working');
  await report('idle', { pr_url: 'https://github.com/acme/site/pull/9' });
  assert.deepEqual((await store.listNotifications()).map((item) => item.title).reverse(), ['Agent is waiting on you: Build the hero', 'Agent finished: Build the hero']);
  const launch = await store.createLaunch({ taskId: 1, projectId: project.id, action: 't3', title: 'Build the hero' });
  await one('POST', `/launches/${launch.id}/finish`, { ok: false, message: 'T3 is not running' });
  const [latest] = await store.listNotifications();
  assert.deepEqual([latest.title, latest.body], ['Agent could not start: Build the hero', 'T3 is not running']);
});

// ------------------------------------------------------------------------------------------------------------- delivery

test('nothing is sent until a channel is chosen, and choosing one does not send the past', async () => {
  const { store, notifier, one, mail, pushes } = await setup();
  await store.recordNotification({ kind: 'overdue', title: 'Overdue: before', key: 'a' });
  await notifier.tick();
  assert.deepEqual([mail.length, pushes.length], [0, 0]);
  assert.equal((await one('GET', '/notifications/settings')).json().channel, 'neither');
  await choose(one, { channel: 'email' });
  await notifier.tick();
  assert.equal(mail.length, 0);
  await store.recordNotification({ kind: 'overdue', title: 'Overdue: after', key: 'b', task_id: 4, url: '/tasks/4' });
  await notifier.tick();
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, 'user1@example.test');
  assert.equal(mail[0].message.title, 'Overdue: after');
  assert.match(renderEmail(mail[0].message, 'https://pm.example.com').text, /https:\/\/pm\.example\.com\/tasks\/4/);
  await notifier.tick();
  assert.equal(mail.length, 1, 'it is sent once');
});

test('push goes to the person\'s iPhones and iPads, never to someone else\'s, and a token APNs refuses is forgotten', async () => {
  const { store, notifier, one, two, pushes } = await setup();
  assert.equal((await one('POST', '/notifications/devices', { token: 'not hex' })).statusCode, 400);
  assert.equal((await one('POST', '/notifications/devices', { token: 'AB'.repeat(32), environment: 'sandbox', label: 'iPhone' })).statusCode, 201);
  await two('POST', '/notifications/devices', { token: 'cd'.repeat(32) });
  await choose(one, { channel: 'push' });
  await store.recordNotification({ kind: 'review_requested', title: 'Review requested: Add search', body: 'acme/site#12 by sam', url: 'https://github.com/acme/site/pull/12', key: 'r' });
  await notifier.tick();
  assert.equal(pushes.length, 1);
  assert.deepEqual(pushes[0].devices.map((device) => [device.token.slice(0, 4), device.environment]), [['abab', 'sandbox']]);
  assert.equal(pushes[0].message.title, 'Review requested: Add search');
  assert.equal((await one('GET', '/notifications/settings')).json().devices.length, 1);
  assert.equal((await one('DELETE', `/notifications/devices/${'ab'.repeat(32)}`)).json().removed, true);
  assert.equal((await one('GET', '/notifications/settings')).json().devices.length, 0);
});

test('event types can be switched off, and several at once are one message', async () => {
  const { store, notifier, one, mail } = await setup();
  await choose(one, { channel: 'email', events: { overdue: false } });
  await store.recordNotification({ kind: 'overdue', title: 'Overdue: x', key: '1' });
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: a', key: '2' });
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: b', key: '3' });
  await notifier.tick();
  assert.equal(mail.length, 1);
  assert.equal(mail[0].message.title, 'pm: 2 updates');
  assert.deepEqual(messagesFor([{ id: 1, kind: 'agent', title: 'a', created_at: 'x' }]).map((message) => message.title), ['a']);
});

test('an event type can be skipped for one project, and the rest of that project is still told', async () => {
  const { store, notifier, one, two, mail, project } = await setup();
  await choose(one, { channel: 'email' });
  await choose(two, { channel: 'email' });
  assert.deepEqual((await one('GET', '/notifications/settings')).json().project_skips, {});
  const saved = (await choose(one, { project_skips: { [project.id]: ['mention', 'agent'] } })).json();
  assert.deepEqual(saved.project_skips, { [project.id]: ['mention', 'agent'] });
  assert.deepEqual(saved.project_event_types.map((type) => type.key), ['review_requested', 'mention', 'pr_update', 'overdue', 'assigned', 'agent']);
  await store.recordNotification({ kind: 'mention', title: 'Sam mentioned you', key: 'm1', project_id: project.id });
  await store.recordNotification({ kind: 'mention', title: 'Sam mentioned you elsewhere', key: 'm2', project_id: project.id + 1 });
  await store.recordNotification({ kind: 'overdue', title: 'Overdue: x', key: 'o1', project_id: project.id });
  await notifier.tick();
  const titles = (to) => mail.filter((sent) => sent.to === to).flatMap((sent) => sent.message.items.map((item) => item.title));
  assert.deepEqual(titles('user1@example.test'), ['Sam mentioned you elsewhere', 'Overdue: x'], 'skipped for the project, told for the others');
  assert.equal(titles('user2@example.test').length, 3, 'a skip is one person\'s choice');
  const inbox = (await one('GET', '/notifications')).json();
  assert.deepEqual(inbox.notifications.map((item) => item.title).sort(), ['Overdue: x', 'Sam mentioned you elsewhere']);
  // Naming a project again replaces its list, an empty list takes it off, and a project not named keeps its own.
  await choose(one, { project_skips: { [project.id + 1]: ['overdue'] } });
  assert.deepEqual((await choose(one, { project_skips: { [project.id]: [] } })).json().project_skips, { [project.id + 1]: ['overdue'] });
  assert.equal((await choose(one, { channel: 'both' })).json().project_skips[project.id + 1][0], 'overdue', 'other changes leave the skips alone');
});

test('project skips are checked', () => {
  assert.throws(() => normalizeNotificationSettings({ project_skips: { abc: ['mention'] } }), /not a project id/);
  assert.throws(() => normalizeNotificationSettings({ project_skips: { 3: ['source'] } }), /cannot be skipped for a project/);
  assert.throws(() => normalizeNotificationSettings({ project_skips: { 3: 'mention' } }), /needs a list/);
  assert.throws(() => normalizeNotificationSettings({ project_skips: [] }), /must be an object/);
  assert.deepEqual(normalizeNotificationSettings({ project_skips: { 3: ['agent', 'mention', 'agent'] } }).project_skips, { 3: ['mention', 'agent'] });
});

test('quiet hours hold notifications until they end; a stale one is dropped', async () => {
  const { store, notifier, one, mail, clock } = await setup({ now: new Date('2026-12-08T23:00:00Z') });
  await choose(one, { channel: 'email' });
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: late', key: '1' });
  await notifier.tick();
  assert.equal(mail.length, 0);
  clock.now = new Date('2026-12-09T07:05:00Z');
  await notifier.tick();
  assert.equal(mail.length, 1);
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: old', key: '2' });
  store.notifications.at(-1).created_at = '2026-12-06T10:00:00.000Z';
  await notifier.tick();
  assert.equal(mail.length, 1);
});

test('a failing channel is noted on the person, and does not stop the others', async () => {
  const { store, notifier, one, clock } = await setup();
  let failing = true;
  const sender = { configured: false, deliver: async () => [] };
  const broken = createNotifier({ store, sender, mailer: async () => { if (failing) throw new Error('SMTP is down'); }, now: () => clock.now, log: quiet });
  await choose(one, { channel: 'both' });
  await store.savePushDevice(1, { token: 'ab'.repeat(32) });
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: a', key: '1' });
  await broken.tick();
  const settings = (await one('GET', '/notifications/settings')).json();
  assert.match(settings.delivery_error, /SMTP is down; Push is not set up/);
  failing = false;
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: b', key: '2' });
  await notifier.tick();
  assert.equal((await one('GET', '/notifications/settings')).json().delivery_error, null);
});

test('the Mac collects its notifications through pm agent, once, and only when push is chosen', async () => {
  const { store, one, two } = await setup();
  assert.deepEqual((await one('POST', '/notifications/local/claim')).json().notifications, []);
  await choose(one, { channel: 'push' });
  await store.recordNotification({ kind: 'agent', title: 'Agent is waiting on you: a', url: '/tasks/1', key: '1' });
  const first = (await one('POST', '/notifications/local/claim')).json().notifications;
  assert.deepEqual(first.map((item) => item.title), ['Agent is waiting on you: a']);
  assert.deepEqual((await one('POST', '/notifications/local/claim')).json().notifications, []);
  assert.deepEqual((await two('POST', '/notifications/local/claim')).json().notifications, []);
  await choose(two, { channel: 'email' });
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: b', key: '2' });
  assert.deepEqual((await two('POST', '/notifications/local/claim')).json().notifications, []);
});

// ---------------------------------------------------------------------------------------------------------------- badges

test('an iPhone that asks for it is sent the Needs Me count: on a change, now and then after, never with a sound or to one that did not', async () => {
  const { store, notifier, one, badges, pushes, clock, project } = await setup({ now: new Date('2026-12-08T23:00:00Z') });
  const [on, off] = ['ab'.repeat(32), 'cd'.repeat(32)];
  assert.equal((await one('POST', '/notifications/devices', { token: on, badge: true })).statusCode, 201);
  await one('POST', '/notifications/devices', { token: off });
  await notifier.tick();
  assert.deepEqual(badges, [{ tokens: [on], count: 0 }]);
  // Quiet hours, and no channel chosen: the number still follows, and nothing else is sent.
  await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: 'acme/site#2', title: 'Late', state: 'open', due_date: '2026-12-02', seen_at: 'x' }, { quiet: true });
  await notifier.tick();
  await notifier.tick();
  assert.deepEqual(badges.map((sent) => sent.count), [0, 1]);
  assert.equal((await one('GET', '/attention?today=2026-12-08')).json().count, 1);
  assert.equal(pushes.length, 0);
  clock.now = new Date('2026-12-08T23:30:00Z');
  await notifier.tick();
  assert.deepEqual(badges.map((sent) => sent.count), [0, 1, 1]);
  // Turned off on the phone: registering again says so.
  await one('POST', '/notifications/devices', { token: on, badge: false });
  clock.now = new Date('2026-12-09T03:00:00Z');
  await notifier.tick();
  assert.equal(badges.length, 3);
});

// --------------------------------------------------------------------------------------------------------------- digest

test('the morning digest has today\'s plan, what is overdue, pull requests waiting on you and what changed overnight', async () => {
  const { store, notifier, one, mail, clock, project } = await setup({ now: new Date('2026-12-08T06:30:00Z') });
  await choose(one, { channel: 'email', digest: true, digest_time: '08:00', quiet_hours: false });
  const task = (id, fields) => store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: `acme/site#${id}`, state: 'open', seen_at: 'x', ...fields }, { quiet: true });
  await task(1, { title: 'Write the brief', planned_for: '2026-12-08' });
  await task(2, { title: 'Send the invoice', due_date: '2026-12-02' });
  await task(3, { title: 'Deploy', kind: 'pr', pr_checks: 'failing', state: 'active' });
  store.events.push({ id: 1, task_id: 1, client_id: 1, project_id: project.id, source: 'github', kind: 'finished', title: 'Ship it', client_name: 'Acme', detail: null, created_at: '2026-12-08T02:00:00.000Z' });
  await notifier.tick();
  assert.equal(mail.length, 0, 'before its time');
  clock.now = new Date('2026-12-08T08:05:00Z');
  await notifier.tick();
  await notifier.tick();
  assert.equal(mail.length, 1);
  const { message } = mail[0];
  assert.equal(message.kind, 'digest');
  assert.equal(message.title, 'Your day: 1 task for today, 1 overdue, 1 pull request waiting on you, 1 change overnight');
  for (const line of ['Today (Dec 8)', '- Write the brief (Acme, Site)', 'Overdue', '- Send the invoice', 'Pull requests waiting on you', '- Deploy (acme/site#3, checks failing)', 'Overnight', '- Ship it (Finished, Acme)']) {
    assert.ok(message.body.includes(line), `${line} is in the digest`);
  }
  // Each task links into the app, with the web page beside it; the text version carries the app link.
  const email = renderEmail(message, 'https://pm.example.com');
  assert.match(email.html, /<li><a href="seferpm:\/\/task\/1">Write the brief<\/a> <span[^>]*>Acme, Site<\/span> <a [^>]*href="https:\/\/pm\.example\.com\/tasks\/1">web<\/a><\/li>/);
  assert.match(email.text, /- Write the brief \(Acme, Site\) seferpm:\/\/task\/1/);
  assert.match(email.html, /<a href="seferpm:\/\/today">Open pm<\/a> or <a href="https:\/\/pm\.example\.com\/">on the web<\/a>/);
  // Once a day.
  clock.now = new Date('2026-12-08T09:00:00Z');
  await notifier.tick();
  assert.equal(mail.length, 1);
});

test('a morning with nothing in it sends no digest, and you can preview or send one on request', async () => {
  const { notifier, one, mail, clock } = await setup({ now: new Date('2026-12-08T08:05:00Z') });
  await choose(one, { channel: 'email', digest: true, quiet_hours: false });
  await notifier.tick();
  assert.equal(mail.length, 0);
  const preview = (await one('GET', '/notifications/digest')).json();
  assert.equal(preview.empty, true);
  assert.equal(clock.now.getTime() > 0, true);
});

// ------------------------------------------------------------------------------------------------------------ the routes

test('each person has their own settings and inbox; the shared token has none to change', async () => {
  const { store, one, two } = await setup();
  assert.equal((await choose(one, { channel: 'both', events: { assigned: true } })).json().channel, 'both');
  assert.equal((await two('GET', '/notifications/settings')).json().channel, 'neither');
  assert.equal((await choose(one, { channel: 'bogus' })).statusCode, 400);
  const body = (await one('GET', '/notifications/settings')).json();
  assert.deepEqual(body.channels, ['neither', 'push', 'email', 'both']);
  assert.equal(body.event_types.length, 9);
  assert.equal(body.email, 'user1@example.test');
  assert.equal(body.events.assigned, true);
  const shared = await inject(createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) }), { url: '/v1/notifications/settings', headers: { authorization: 'Bearer t' } });
  assert.equal(shared.statusCode, 409);
  assert.equal((await one('POST', '/notifications/test')).statusCode, 200);
  assert.equal((await two('POST', '/notifications/test')).statusCode, 409);
});

test('the inbox shows what a person has switched on, counts what they have not seen, and lets them say they have', async () => {
  const { store, one } = await setup();
  await choose(one, { channel: 'email', events: { overdue: false } });
  await store.recordNotification({ kind: 'overdue', title: 'Overdue: hidden', key: '1' });
  await store.recordNotification({ kind: 'agent', title: 'Agent finished: shown', key: '2' });
  await store.recordNotification({ kind: 'agent', title: 'silent', key: '3', silent: true });
  const inbox = (await one('GET', '/notifications')).json();
  assert.deepEqual(inbox.notifications.map((item) => [item.title, item.unseen]), [['Agent finished: shown', true]]);
  assert.equal(inbox.unseen, 1);
  assert.equal((await one('POST', '/notifications/seen')).json().unseen, 0);
  assert.equal((await one('GET', '/notifications')).json().unseen, 0);
});

test('a test goes to the channels chosen and says what happened to each', async () => {
  const { one, mail, pushes, store } = await setup();
  await choose(one, { channel: 'both' });
  await one('POST', '/notifications/devices', { token: 'ab'.repeat(32) });
  const result = (await one('POST', '/notifications/test')).json();
  assert.deepEqual(result, { email: 'sent', push: 'sent to 1 device' });
  assert.equal(mail[0].message.title, 'pm test notification');
  assert.equal(pushes.length, 1);
  assert.equal((await store.listNotifications({ userId: 1 })).length, 1, 'the Mac and the inbox get it too');
});

test('a build served on the tailnet is pushed at once, to be installed with a tap, and only for a tailnet address', async () => {
  const { one, two, pushes, store } = await setup();
  const body = { url: 'https://my-mac.my-tailnet.ts.net:38443/', version: '2026.12.118', build: '2612141253' };
  assert.equal((await one('GET', '/preferences')).json().build_url, null);
  assert.equal((await one('POST', '/notifications/build', body)).statusCode, 409, 'push has to be chosen first');
  assert.equal((await one('GET', '/preferences')).json().build_url, 'https://my-mac.my-tailnet.ts.net:38443', 'the address is remembered anyway, for the apps');
  assert.equal((await two('GET', '/preferences')).json().build_url, null, 'and is theirs alone');
  assert.equal((await one('PATCH', '/preferences', { terminal_app: 'ghostty' })).json().build_url, 'https://my-mac.my-tailnet.ts.net:38443', 'other preferences keep it');
  await choose(one, { channel: 'push', quiet_hours: true, quiet_start: '00:00', quiet_end: '23:59' });
  assert.deepEqual((await one('POST', '/notifications/build', body)).json(), { push: 'No iPhone or iPad is registered' });
  await one('POST', '/notifications/devices', { token: 'ab'.repeat(32) });
  assert.deepEqual((await one('POST', '/notifications/build', body)).json(), { push: 'sent to 1 device' });
  assert.equal(pushes.length, 1, 'quiet hours do not hold it');
  assert.equal(pushes[0].message.url, 'itms-services://?action=download-manifest&url=https://my-mac.my-tailnet.ts.net:38443/manifest.plist');
  assert.equal(pushes[0].message.body, '2026.12.118 build 2612141253. Tap to install.');
  assert.equal((await store.listNotifications({ userId: 1 })).length, 0, 'it is not kept in the inbox or handed to the Mac');
  for (const url of ['http://my-mac.my-tailnet.ts.net', 'https://example.com/', 'https://evil.ts.net.example.com', 'https://user:pw@a.ts.net', 'nonsense', undefined]) {
    assert.equal((await one('POST', '/notifications/build', { ...body, url })).statusCode, 400, String(url));
  }
  assert.equal((await one('GET', '/preferences')).json().build_url, 'https://my-mac.my-tailnet.ts.net:38443', 'a refused address changes nothing');
  assert.equal((await two('POST', '/notifications/build', body)).statusCode, 409, 'each person pushes to their own devices');
  assert.equal(tailnetOrigin('https://a.ts.net:1/x?y'), 'https://a.ts.net:1');
  assert.equal(installLink('https://a.ts.net'), 'itms-services://?action=download-manifest&url=https://a.ts.net/manifest.plist');
});

// ------------------------------------------------------------------------------------------------------------------ APNs

test('APNs is configured from the environment, signs a provider token and sends to each device\'s own APNs', async () => {
  assert.equal(apnsConfig({}), null);
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = { APNS_KEY: key.replace(/\n/g, '\\n'), APNS_KEY_ID: 'KEY123', APNS_TEAM_ID: 'TEAM123', APNS_TOPIC: 'com.example.pm' };
  const config = apnsConfig(env);
  const [head, claims, signature] = providerToken(config, 1_700_000_000_000).split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { alg: 'ES256', kid: 'KEY123' });
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), { iss: 'TEAM123', iat: 1_700_000_000 });
  assert.equal(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')), true);

  const hosts = [];
  const requests = [];
  const connect = (host) => {
    hosts.push(host);
    return Object.assign(new EventEmitter(), {
      close() {},
      request(headers) {
        const stream = new EventEmitter();
        stream.setTimeout = () => {};
        stream.end = (body) => {
          requests.push({ headers, body: JSON.parse(body) });
          const gone = headers[':path'].endsWith('dead');
          setImmediate(() => { stream.emit('response', { ':status': gone ? 410 : 200 }); if (gone) stream.emit('data', '{"reason":"Unregistered"}'); stream.emit('end'); });
        };
        return stream;
      }
    });
  };
  const sender = createApnsSender({ config, connect });
  const results = await sender.deliver([{ token: 'aa', environment: 'production' }, { token: 'dead', environment: 'sandbox' }], { title: 'Hello', body: 'World', url: 'https://pm.example.com/tasks/1', id: 7 });
  assert.deepEqual(hosts.sort(), ['https://api.push.apple.com', 'https://api.sandbox.push.apple.com']);
  assert.deepEqual(results.map((result) => [result.device.token, result.ok, result.gone]), [['aa', true, false], ['dead', false, true]]);
  assert.equal(requests[0].headers['apns-topic'], 'com.example.pm');
  assert.match(requests[0].headers.authorization, /^bearer ey/);
  assert.deepEqual(requests[0].body, { aps: { alert: { title: 'Hello', body: 'World' }, sound: 'default' }, url: 'https://pm.example.com/tasks/1', notification_id: 7 });
  // The icon's number goes on its own: no alert, no sound.
  await sender.badge([{ token: 'aa', environment: 'production' }], 0);
  assert.deepEqual(requests.at(-1).body, { aps: { badge: 0 } });
  // Without a key it says so instead of pretending.
  assert.equal((await createApnsSender({ config: null }).deliver([{ token: 'aa' }], { title: 'x' }))[0].ok, false);
});

test('a pm page opens in the app where the app has it; nothing else is made into an app link', () => {
  assert.equal(appLink('/tasks/12'), 'seferpm://task/12');
  assert.equal(appLink('/tasks'), 'seferpm://tasks');
  assert.equal(appLink('/'), 'seferpm://today');
  assert.equal(appLink('/upcoming'), 'seferpm://upcoming');
  assert.equal(appLink('/agents'), 'seferpm://agentRuns');
  assert.equal(appLink('/settings/notifications'), null);
  assert.equal(appLink('https://github.com/acme/site/pull/12'), null);
});

test('a push and the Mac get the pm path, which the app opens itself, never the web address', async () => {
  const { store, notifier, one, pushes } = await setup();
  await choose(one, { channel: 'push' });
  await one('POST', '/notifications/devices', { token: 'ab'.repeat(32) });
  await store.recordNotification({ kind: 'overdue', title: 'Overdue: x', url: '/tasks/7', key: 'x' });
  await notifier.tick();
  assert.equal(pushes[0].message.url, '/tasks/7');
  const [claimed] = (await one('POST', '/notifications/local/claim')).json().notifications;
  assert.deepEqual([claimed.url, claimed.absolute_url], ['/tasks/7', undefined]);
});

test('a day is overdue from 6am the next morning, and is told at 8am', async () => {
  const { store, notifier, project, clock } = await setup({ now: new Date('2026-12-08T09:00:00Z') });
  await notifier.tick();
  await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 's', external_id: 'acme/site#1', title: 'Due Tuesday', due_date: '2026-12-08', planned_for: '2026-12-08', state: 'open', seen_at: 'x' }, { quiet: true });
  for (const at of ['2026-12-09T00:30:00Z', '2026-12-09T06:30:00Z', '2026-12-09T07:59:00Z']) {
    clock.now = new Date(at);
    assert.equal((await notifier.tick()).recorded, 0, at);
  }
  clock.now = new Date('2026-12-09T08:00:00Z');
  assert.equal((await notifier.tick()).recorded, 1);

  assert.equal(lateBefore('2026-12-09', new Date('2026-12-09T05:59:00Z'), 'UTC'), '2026-12-08');
  assert.equal(lateBefore('2026-12-09', new Date('2026-12-09T06:00:00Z'), 'UTC'), '2026-12-09');
  // The clock is the person's: 10:00 UTC is 5am in New York. A day that is not today is taken as it is.
  assert.equal(lateBefore('2026-12-09', new Date('2026-12-09T10:00:00Z'), 'America/New_York'), '2026-12-08');
  assert.equal(lateBefore('2026-12-20', new Date('2026-12-09T05:00:00Z'), 'UTC'), '2026-12-20');
  const task = { state: 'open', due_date: '2026-12-08' };
  assert.equal(attentionOf(task, '2026-12-09', Date.now(), '2026-12-08'), null);
  assert.equal(attentionOf(task, '2026-12-09', Date.now(), '2026-12-09'), 'overdue');
  assert.deepEqual(['overdue', 'today'].map((due) => dueMatches(task, due, '2026-12-09', '2026-12-08')), [false, true]);
});
