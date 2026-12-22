// The notification store and the notifier end to end on a real MySQL (the queries, the dedupe keys, the cursors). Set
// TEST_DATABASE_URL to a server the test may create a throwaway database on (CI does; `npm run contracts` starts one). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { createNotifier } from '../src/notifications/service.js';
import { observeTask } from '../src/notifications/observe.js';

const serverUrl = process.env.TEST_DATABASE_URL;
const quiet = { log: () => {}, error: console.error, warn: () => {}, info: () => {} };

test('notifications work on MySQL: dedupe, cursors, a PR change, overdue, a digest and delivery', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const name = `pm_test_${randomBytes(4).toString('hex')}`;
  const admin = createPool(`${serverUrl.replace(/\/$/, '')}/`.replace(/\/\/([^/]*)\/$/, '//$1/mysql'));
  await admin.query(`CREATE DATABASE \`${name}\``);
  const pool = createPool(`${serverUrl.replace(/\/$/, '')}/${name}`);
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await admin.end();
  });
  await initializeSchema(pool);
  const store = new MySqlStore(pool);
  await pool.query("INSERT INTO users (email, encrypted_password) VALUES ('me@example.com', 'x')");
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['acme/site'], assigned_only: true });

  // Recording is once per key; silent ones are kept but not shown or sent.
  const first = await store.recordNotification({ kind: 'overdue', key: 'k1', title: 'One' });
  assert.equal(await store.recordNotification({ kind: 'overdue', key: 'k1', title: 'One again' }), null);
  assert.ok(await store.recordNotification({ kind: 'overdue', title: 'No key' }) > first);
  assert.ok(await store.recordNotification({ kind: 'overdue', title: 'No key either' }));
  await store.recordNotification({ kind: 'overdue', key: 'k2', title: 'Silent', silent: true });
  assert.deepEqual([...await store.notificationKeysRecorded(['k1', 'k2', 'k3'])].sort(), ['k1', 'k2']);
  assert.deepEqual((await store.listNotifications({ userId: 1 })).map((item) => item.title), ['No key either', 'No key', 'One']);
  assert.deepEqual((await store.pendingNotifications(1, first)).map((item) => item.title), ['No key', 'No key either']);

  // A person's choices and cursors: first save starts them at the newest, and only one caller moves a cursor.
  const latest = await store.maxNotificationId();
  const saved = await store.saveNotificationSettings(1, { channel: 'email', events: { overdue: true } }, { cursor: latest });
  assert.deepEqual([saved.settings.channel, saved.email_cursor, saved.seen_id], ['email', latest, latest]);
  assert.equal(await store.advanceNotificationCursor(1, 'email_cursor', latest, latest + 5), true);
  assert.equal(await store.advanceNotificationCursor(1, 'email_cursor', latest, latest + 6), false);
  assert.equal(await store.claimDigest(1, '2026-11-01'), true);
  assert.equal(await store.claimDigest(1, '2026-11-01'), false);
  assert.equal((await store.getNotificationSettings(1)).last_digest_on, '2026-11-01');
  await store.setNotificationState(1, { delivery_error: 'x' });
  assert.equal((await store.getNotificationSettings(1)).delivery_error, 'x');

  // Devices belong to one person, and one token is one device.
  await store.savePushDevice(1, { token: 'ab'.repeat(32), environment: 'sandbox', label: 'iPhone' });
  await store.savePushDevice(1, { token: 'ab'.repeat(32), environment: 'production', label: 'iPhone' });
  assert.deepEqual((await store.listPushDevices(1)).map((device) => [device.environment, device.label]), [['production', 'iPhone']]);
  assert.equal(await store.deletePushDevice('cd'.repeat(32), 1), false);
  assert.deepEqual(await store.listBadgeDevices(), []);
  await store.savePushDevice(1, { token: 'ab'.repeat(32), badge: true });
  await store.setBadgeSent('ab'.repeat(32), 3, new Date('2026-12-08T10:00:00Z'));
  assert.deepEqual((await store.listBadgeDevices()).map((device) => [device.user_id, device.badge_count, device.badge_sent_at]), [[1, 3, '2026-12-08T10:00:00Z']]);
  await store.savePushDevice(1, { token: 'ab'.repeat(32), badge: true });
  assert.equal((await store.listBadgeDevices())[0].badge_count, null);

  // A sync reading a changed pull request records it, with the id upsertTask returns.
  const read = (checks) => ({ external_id: 'acme/site#4', kind: 'pr', title: 'Hero', author: 'octo', state: 'active', status: 'open', client_id: client.id, project_id: project.id, source: 'github', scope: 'github:acme/site', pr_checks: checks, seen_at: '2026-12-08 10:00:00' });
  const created = await store.upsertTask(read('pending'), { quiet: true });
  assert.deepEqual([created.created, created.previous], [true, null]);
  const change = await store.upsertTask(read('failing'));
  assert.deepEqual([change.created, change.previous.pr_checks], [false, 'pending']);
  assert.equal(await observeTask(store, { task: read('failing'), change, project, logins: ['octo'] }), 1);

  // The notifier: an overdue task, a digest at its time, and an email.
  const mail = [];
  let now = new Date('2026-12-08T07:30:00Z');
  const notifier = createNotifier({ store, sender: { configured: false, deliver: async () => [] }, mailer: async (sent) => { mail.push(sent); }, now: () => now, log: quiet, fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
  await store.saveNotificationSettings(1, { channel: 'email', events: { overdue: true, pr_update: true }, digest: true, digest_time: '08:00', quiet_hours: false, quiet_start: '21:00', quiet_end: '07:00' }, { cursor: await store.maxNotificationId(), resetCursors: true });
  await store.upsertTask({ ...read(null), external_id: 'acme/site#1', kind: 'issue', title: 'Plan the launch', state: 'open', seen_at: '2026-12-08 07:00:00' }, { quiet: true });
  await store.updateTask((await store.getTaskByExternalId('github', 'acme/site#1')).id, { planned_for: '2026-12-08' });
  await notifier.tick();
  await store.upsertTask({ ...read(null), external_id: 'acme/site#2', kind: 'issue', title: 'Late invoice', due_date: '2026-12-01', state: 'open', seen_at: '2026-12-08 07:00:00' }, { quiet: true });
  await notifier.tick();
  assert.deepEqual(mail.map((sent) => sent.message.title), ['Overdue: Late invoice']);
  now = new Date('2026-12-08T08:10:00Z');
  await notifier.tick();
  await notifier.tick();
  const digest = mail.find((sent) => sent.message.kind === 'digest');
  assert.ok(digest, 'the digest was sent');
  assert.match(digest.message.body, /Today \(Dec 8\)\n- Plan the launch \(Acme · Site\)/);
  assert.match(digest.message.body, /Overdue\n- Late invoice/);
  assert.equal(mail.filter((sent) => sent.message.kind === 'digest').length, 1);
  assert.equal(mail[0].to, 'me@example.com');
});
