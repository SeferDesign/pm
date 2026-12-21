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
