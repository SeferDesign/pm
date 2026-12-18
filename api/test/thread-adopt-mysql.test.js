// Finding work started outside pm, and what a thread left in its worktree, as SQL on a real MySQL (JSON_CONTAINS for a project's folders, the
// thread columns, the Needs Me filter). Set TEST_DATABASE_URL to a server the test may create a throwaway database on. Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('threads found by their branch and the work they left behind, on MySQL', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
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
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', repos: ['/Users/dana/sites/site', '/Users/dana/sites/api'] });
  await store.createProject({ client_id: client.id, slug: 'plain', name: 'Plain' });
  const task = await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'linear', scope: 'linear:acme', external_id: 'ACME-1', title: 'Fix', state: 'open', status: 'open', kind: 'issue', seen_at: '2026-12-17 00:00:00' });

  assert.deepEqual((await store.projectFolders()).sort(), ['/Users/dana/sites/api', '/Users/dana/sites/site']);
  assert.deepEqual(await store.projectIdsWithFolder('/Users/dana/sites/api'), [project.id]);
  assert.deepEqual(await store.projectIdsWithFolder('/elsewhere'), []);
  assert.deepEqual((await store.tasksForBranches()).map((row) => row.id), [task.id]);

  // Found by its branch: connected like one added by hand, and known from then on.
  const added = await store.addThread(task.id, { thread_id: 'th-1', link: 'https://app.t3.codes/threads/env/th-1', title: 'Fix', adopted: true });
  assert.deepEqual([added.manual, added.adopted, added.title], [true, true, 'Fix']);
  assert.equal(await store.addThread(task.id, { thread_id: 'th-1' }), null);
  assert.ok((await store.knownThreadIds()).has('th-1'));

  // What the worktree holds: set by a report that looked, kept by one that did not, cleared by a working thread.
  const save = (report) => store.saveThreads([{ task_id: task.id, thread_id: 'th-1', link: 'l', status: 'idle', ...report }]);
  const row = async () => (await store.getTask(task.id));
  await save({ work: { dirty: 3, unpushed: 2 } });
  assert.deepEqual([(await row()).thread_dirty, (await row()).thread_unpushed], [3, 2]);
  assert.deepEqual((await store.listTasks({ workLeft: true })).map((item) => item.id), [task.id]);
  await save({});
  assert.equal((await row()).thread_dirty, 3);
  await save({ status: 'working' });
  assert.equal((await row()).thread_dirty, null);
  assert.deepEqual(await store.listTasks({ workLeft: true }), []);
  await save({ status: 'settled', work: { dirty: 0, unpushed: 4 } });
  assert.deepEqual([(await row()).thread_dirty, (await row()).thread_unpushed], [null, 4]);
  assert.deepEqual((await store.listTasks({ workLeft: true })).map((item) => item.id), [task.id]);

  // Disconnected, it is remembered, so it is not found again.
  const [thread] = await store.listThreads(task.id);
  assert.equal(await store.removeThread(task.id, thread.id), true);
  assert.deepEqual(await store.listThreads(task.id), []);
  assert.ok((await store.knownThreadIds()).has('th-1'));
});
