// Tasks that live in pm on a real MySQL (SDC-288): the counter that hands out identifiers, the comments table and what the task keeps of them,
// and the lists a task holds. Set TEST_DATABASE_URL to a server the test may create a throwaway database on (CI does; `npm run contracts`
// starts one). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { createNativeTask } from '../src/native.js';
import { addNativeComment, removeNativeComment } from '../src/native-comments.js';

const serverUrl = process.env.TEST_DATABASE_URL;

async function database(t) {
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
  return new MySqlStore(pool);
}

const skip = !serverUrl && 'TEST_DATABASE_URL is not set';

test('the counter never hands out a number twice, even to tasks made at once, and can be raised', { skip }, async (t) => {
  const store = await database(t);
  const numbers = await Promise.all(Array.from({ length: 12 }, () => store.nextTaskNumber('SDC')));
  assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: 12 }, (_, index) => index + 1));
  assert.equal(await store.nextTaskNumber('WEB'), 1);
  await store.raiseTaskCounter('SDC', 300);
  assert.equal(await store.nextTaskNumber('SDC'), 301);
  await store.raiseTaskCounter('SDC', 5);
  assert.equal(await store.nextTaskNumber('SDC'), 302);
  assert.equal(await store.nextTaskNumber('SDC', { atLeast: 400 }), 401);
});

test('a task made in pm is saved with its lists, comments and counts, and its comments go with it', { skip }, async (t) => {
  const store = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site Rebuild' });
  assert.equal(project.task_key ?? null, null);
  const made = await createNativeTask(store, project, { title: 'Fix nav', assignToMe: true }, { actor: 'Dana Lee' });
  assert.equal(made.external_id, 'SR-1');
  assert.equal((await store.getProject(project.id)).task_key, 'SR');
  const saved = await store.upsertTask({ ...made, client_id: client.id, project_id: project.id, source: 'pm', scope: `pm:project:${project.id}`, seen_at: '2026-12-20 10:00:00' }, { quiet: true });
  await store.updateTask(saved.id, { labels: ['design'], assignees: ['Dana Lee', 'Sam'], blocked_by: [{ id: 'SR-9', title: 'Other' }], source_updated_at: '2026-12-21T09:00:00Z' });
  const task = await store.getTask(saved.id);
  assert.deepEqual([task.labels, task.assignees, task.blocked_by, task.author], [['design'], ['Dana Lee', 'Sam'], [{ id: 'SR-9', title: 'Other' }], 'Dana Lee']);
  await store.updateTask(saved.id, { labels: [] });
  assert.deepEqual((await store.getTask(saved.id)).labels, []);

  const first = await addNativeComment(task, 'First', { store, actor: 'Dana Lee', userId: null });
  const second = await addNativeComment(task, 'Second', { store, actor: 'Sam', userId: null });
  const counted = await store.getTask(saved.id);
  assert.deepEqual([counted.comment_count, counted.last_comment_by, counted.last_comment_mine], [2, 'Sam', true]);
  assert.deepEqual((await store.listTaskComments(saved.id)).map((comment) => comment.body), ['First', 'Second']);
  await removeNativeComment(task, Number(second.id), { store });
  assert.deepEqual([(await store.getTask(saved.id)).comment_count, (await store.getTask(saved.id)).last_comment_by], [1, 'Dana Lee']);
  await removeNativeComment(task, Number(first.id), { store });
  assert.deepEqual([(await store.getTask(saved.id)).comment_count, (await store.getTask(saved.id)).last_comment_at], [0, null]);
  await addNativeComment(task, 'Again', { store, actor: 'Dana Lee' });
  await store.deleteTask(saved.id);
  const [[left]] = await store.pool.query('SELECT COUNT(*) AS total FROM task_comments');
  assert.equal(Number(left.total), 0);
});

test('a project\'s Linear tasks become pm tasks in one step, keep their rows and links, and undo puts them back', { skip }, async (t) => {
  const store = await database(t);
  const { externalKey } = await import('../src/db/store.js');
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', linear_targets: [{ kind: 'team', id: 'ENG', name: 'Eng' }] });
  const issue = (number, extra = {}) => store.upsertTask({ source: 'linear', scope: `linear:project:${project.id}`, external_id: `ENG-${number}`, title: `Issue ${number}`, status: 'Todo', state: 'open', kind: 'task', url: `https://linear.app/acme/issue/ENG-${number}`, client_id: client.id, project_id: project.id, seen_at: new Date(), ...extra });
  const parent = await issue(3);
  const child = await issue(4, { parent_external_id: 'ENG-3' });
  const pull = await store.upsertTask({ source: 'github', scope: 'github:acme/site', external_id: 'acme/site#7', title: 'Fix', status: 'open', state: 'open', kind: 'pr', client_id: client.id, project_id: project.id, seen_at: new Date() });
  await store.setClosesKeys(new Map([[pull.id, externalKey('linear', 'ENG-3')]]), new Map());

  assert.deepEqual([...await store.heldExternalIds('pm', ['ENG-3'])], []);
  assert.equal((await store.taskLinksTo([externalKey('linear', 'ENG-3')])).length, 2);
  const conversion = await store.convertProjectToPm(project.id, {
    fromScope: `linear:project:${project.id}`, toScope: `pm:project:${project.id}`, taskKey: 'ENG', counters: { ENG: 57 },
    previous: { linear_targets: [{ kind: 'team', id: 'ENG', name: 'Eng' }], task_key: null }
  });
  assert.equal(conversion.items.length, 2);
  assert.equal(conversion.relinks.length, 2);

  const moved = await store.getTask(parent.id);
  assert.deepEqual([moved.source, moved.scope, moved.external_id, moved.url, moved.legacy_url, moved.external_key], ['pm', `pm:project:${project.id}`, 'ENG-3', null, 'https://linear.app/acme/issue/ENG-3', externalKey('pm', 'ENG-3')]);
  assert.equal((await store.getTask(child.id)).parent_id, parent.id);
  assert.equal((await store.getTask(pull.id)).closes_key, externalKey('pm', 'ENG-3'));
  const kept = await store.getProject(project.id);
  assert.deepEqual([kept.linear_targets, kept.task_key], [[], 'ENG']);
  assert.equal(await store.nextTaskNumber('ENG'), 58);
  assert.deepEqual([...await store.heldExternalIds('pm', ['ENG-3', 'ENG-99'])], ['ENG-3']);

  const undone = await store.undoConversion(conversion.id);
  assert.equal(undone.status, 'undone');
  const back = await store.getTask(parent.id);
  assert.deepEqual([back.source, back.scope, back.url, back.legacy_url, back.external_key], ['linear', `linear:project:${project.id}`, 'https://linear.app/acme/issue/ENG-3', null, externalKey('linear', 'ENG-3')]);
  assert.equal((await store.getTask(child.id)).parent_id, parent.id);
  assert.equal((await store.getTask(pull.id)).closes_key, externalKey('linear', 'ENG-3'));
  assert.equal((await store.getProject(project.id)).linear_targets.length, 1);
  assert.equal(await store.undoConversion(conversion.id), null);
  assert.equal((await store.latestConversion(project.id)).status, 'undone');
});

test('a comment copied with an ISO time keeps that time, in order', { skip }, async (t) => {
  const store = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', task_key: 'ENG' });
  const made = await store.upsertTask({ ...await createNativeTask(store, project, { title: 'Copied' }), client_id: client.id, project_id: project.id, source: 'pm', scope: `pm:project:${project.id}`, seen_at: '2026-12-20 10:00:00' }, { quiet: true });
  await store.addTaskComment(made.id, { body: 'Second', author: 'dana', at: '2026-12-02T10:00:00.000Z' });
  await store.addTaskComment(made.id, { body: 'First', author: 'dana', at: '2026-12-01T10:00:00.000Z' });
  assert.deepEqual((await store.listTaskComments(made.id)).map((comment) => [comment.body, comment.created_at]), [['First', '2026-12-01T10:00:00Z'], ['Second', '2026-12-02T10:00:00Z']]);
});

test('a finished task of pm is never retired or purged, where a synced one goes after 30 days', { skip }, async (t) => {
  const store = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const old = '2020-01-01 00:00:00';
  const own = { client_id: client.id, project_id: project.id, seen_at: old, state: 'done', status: 'closed', kind: 'issue', title: 'Done long ago' };
  const mine = await store.upsertTask({ ...own, source: 'pm', scope: `pm:project:${project.id}`, external_id: 'SITE-1' }, { quiet: true });
  const open = await store.upsertTask({ ...own, state: 'open', status: 'open', source: 'pm', scope: `pm:project:${project.id}`, external_id: 'SITE-2' }, { quiet: true });
  const synced = await store.upsertTask({ ...own, source: 'github', scope: 'acme/site', external_id: 'acme/site#1' }, { quiet: true });
  await store.retireStaleTasks(`pm:project:${project.id}`, '2030-01-01 00:00:00');
  await store.retireStaleTasks('acme/site', '2030-01-01 00:00:00');
  await store.deleteStaleScopes('pm', []);
  assert.equal((await store.getTask(mine.id))?.state, 'done');
  assert.equal((await store.getTask(open.id))?.state, 'open');
  assert.equal(await store.getTask(synced.id), null);
});

test('the Linear initiative tie goes: its color becomes the client\'s own first, a color already picked stays, and the column is dropped', { skip }, async (t) => {
  const store = await database(t);
  const pool = store.pool;
  // Put the database back as it was before the migration: the column, two clients tied to an initiative, and the two versions not yet applied.
  await pool.query('ALTER TABLE clients ADD COLUMN linear_initiative JSON NULL');
  await pool.query('DELETE FROM schema_migrations WHERE version IN (114, 115)');
  await pool.query("INSERT INTO clients (slug, name, color, linear_initiative) VALUES ('plain', 'Plain', NULL, JSON_OBJECT('id', 'i1', 'color', '#F2994A')), ('picked', 'Picked', '#112233', JSON_OBJECT('id', 'i2', 'color', '#F2994A')), ('none', 'None', NULL, JSON_OBJECT('id', 'i3')), ('bad', 'Bad', NULL, JSON_OBJECT('id', 'i4', 'color', 'orange')), ('free', 'Free', NULL, NULL)");
  await initializeSchema(pool);
  const [rows] = await pool.query('SELECT slug, color FROM clients ORDER BY slug');
  assert.deepEqual(rows.map((row) => [row.slug, row.color]), [['bad', null], ['free', null], ['none', null], ['picked', '#112233'], ['plain', '#f2994a']]);
  const [columns] = await pool.query("SHOW COLUMNS FROM clients LIKE 'linear_initiative'");
  assert.equal(columns.length, 0);
});
