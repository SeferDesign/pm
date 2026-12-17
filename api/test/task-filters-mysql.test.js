// SDC-229: the Tasks page's filters and sorts as SQL on a real MySQL (JSON_CONTAINS, JSON_TABLE, the ordering). Set TEST_DATABASE_URL to a
// server the test may create a throwaway database on (CI does). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('tasks filter and sort on MySQL as they do in memory', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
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
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const make = (n, extra) => store.upsertTask({ client_id: client.id, project_id: project.id, source: 'linear', scope: 'linear:acme', external_id: `ACME-${n}`, title: `Task ${n}`, state: 'open', status: 'open', kind: 'task', seen_at: '2026-12-01 00:00:00', ...extra });
  await make(1, { title: 'Zebra', due_date: '2026-12-10', priority: 'High', assignees: ['Dana'], source_updated_at: '2026-12-01 00:00:00' });
  await make(2, { title: 'Apple', due_date: '2026-12-17', priority: 'Urgent', assignees: ['Dana', 'Sam'], source_updated_at: '2026-12-05 00:00:00' });
  await make(3, { title: 'Mango', due_date: '2026-12-19', priority: 'normal', assignees: [], source_updated_at: '2026-12-03 00:00:00' });
  await make(4, { title: 'Berry', due_date: '2026-12-28', priority: 'Low', assignees: ['Sam'], source_updated_at: '2026-12-04 00:00:00' });
  await make(5, { title: 'Cherry', due_date: null, priority: null, assignees: ['Dana'], source_updated_at: '2026-12-02 00:00:00' });

  await pool.query("UPDATE tasks SET planned_for = '2026-12-17' WHERE external_id = 'ACME-2'");

  const titles = async (filters) => (await store.listTasks({ today: '2026-12-17', ...filters })).map((task) => task.title);
  assert.deepEqual(await titles({ due: 'overdue' }), ['Zebra']);
  assert.deepEqual(await titles({ due: 'today' }), ['Apple']);
  assert.deepEqual((await titles({ due: 'week' })).sort(), ['Apple', 'Mango']);
  assert.deepEqual(await titles({ due: 'none' }), ['Cherry']);
  assert.deepEqual(await titles({ priority: 'urgent' }), ['Apple']);
  assert.deepEqual(await titles({ priority: 'medium' }), ['Mango']);
  assert.deepEqual(await titles({ priority: 'none' }), ['Cherry']);
  assert.deepEqual((await titles({ assignee: 'Dana' })).sort(), ['Apple', 'Cherry', 'Zebra']);
  assert.deepEqual(await titles({ assignee: 'none' }), ['Mango']);
  assert.deepEqual((await titles({ unplanned: true })).sort(), ['Berry', 'Cherry', 'Mango', 'Zebra']);
  assert.deepEqual(await titles({ assignee: 'Dana', unplanned: true, due: 'overdue' }), ['Zebra']);
  assert.deepEqual(await titles({ sort: 'due' }), ['Zebra', 'Apple', 'Mango', 'Berry', 'Cherry']);
  assert.deepEqual(await titles({ sort: 'updated' }), ['Apple', 'Berry', 'Mango', 'Cherry', 'Zebra']);
  assert.deepEqual(await titles({ sort: 'priority' }), ['Apple', 'Zebra', 'Mango', 'Berry', 'Cherry']);
  assert.deepEqual(await titles({ sort: 'title' }), ['Apple', 'Berry', 'Cherry', 'Mango', 'Zebra']);
  assert.deepEqual(await store.listAssignees(), [{ name: 'Dana', count: 3 }, { name: 'Sam', count: 2 }]);
});
