// A list of tasks leaves out each task's description and the standing instructions (a page of tasks never shows them, and they were
// about half of what a list weighed); one task's own answer keeps them. Set TEST_DATABASE_URL to run the MySQL half (CI does).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { createTestApp, request } from '../test-support/helpers.js';
import { MemoryStore } from '../test-support/memory-store.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('lists leave out description and instructions, a task keeps them (in memory)', async () => {
  const store = new MemoryStore();
  const api = request(createTestApp({ store }));
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const { id } = await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 'github:a/b', kind: 'issue', external_id: 'a/b#1', title: 'Write', body: 'A long description', state: 'open', seen_at: '2026-12-08 10:00:00' });
  const listed = (await api.get('/v1/tasks')).body;
  assert.equal(listed.length, 1);
  assert.equal('body' in listed[0], false);
  assert.equal((await api.get(`/v1/tasks/${id}`)).body.body, 'A long description');
});

test('lists leave out description and instructions, a task keeps them (MySQL)', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const name = `pm_test_${randomBytes(4).toString('hex')}`;
  const admin = createPool(`${serverUrl.replace(/\/$/, '')}/`.replace(/\/\/([^/]*)\/$/, '//$1/mysql'));
  await admin.query(`CREATE DATABASE \`${name}\``);
  const pool = createPool(`${serverUrl.replace(/\/$/, '')}/${name}`);
  t.after(async () => { await pool.end(); await admin.query(`DROP DATABASE IF EXISTS \`${name}\``); await admin.end(); });
  await initializeSchema(pool);
  const store = new MySqlStore(pool);
  const client = await store.createClient({ slug: 'acme', name: 'Acme', instructions: 'Be kind' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', instructions: 'Use tabs' });
  const parent = await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 'github:a/b', kind: 'issue', external_id: 'a/b#1', title: 'Parent', body: 'Parent words', state: 'open', seen_at: '2026-12-08 10:00:00' }, { quiet: true });
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 'github:a/b', kind: 'issue', external_id: 'a/b#2', title: 'Child', body: 'Child words', parent_external_id: 'a/b#1', state: 'open', seen_at: '2026-12-08 10:00:00' }, { quiet: true });
  const one = await store.getTask(parent.id);
  assert.deepEqual([one.body, one.client_instructions, one.project_instructions], ['Parent words', 'Be kind', 'Use tabs']);
  const lists = [await store.listTasks(), await store.tasksByIds([parent.id]), await store.listSubtasks(one)];
  for (const list of lists) {
    assert.ok(list.length >= 1);
    for (const task of list) assert.deepEqual(['body', 'client_instructions', 'project_instructions'].filter((field) => field in task), []);
  }
  assert.equal(lists[0].length, 2);
});
