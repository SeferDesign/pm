// The sync's reads and writes of tasks on a real MySQL: that a task already as the source says is not written, and that everything
// else about upsertTask (events, quiet, holds, ids that stay small) is as it was. Set TEST_DATABASE_URL to a server the test may create
// a throwaway database on (CI does; `npm run contracts` starts one). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore, sqlTime } from '../src/db/store.js';
import { runSync } from '../src/sync.js';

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
  // Every statement that changes a task is noted, so a test can say what a sync wrote.
  const statements = [];
  const query = pool.query.bind(pool);
  pool.query = (sql, ...rest) => { statements.push(String(sql?.sql ?? sql)); return query(sql, ...rest); };
  return { store: new MySqlStore(pool), pool, statements };
}

test('a task that already is as its source says is not written, and the rest of upsertTask is as it was', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const { store, pool, statements } = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const scope = 'github:acme/site';
  const base = (number, fields = {}) => ({
    client_id: client.id, project_id: project.id, source: 'github', scope, kind: 'issue', external_id: `acme/site#${number}`, title: `Issue ${number}`,
    body: 'Some words', status: 'open', state: 'open', url: `https://github.com/acme/site/issues/${number}`,
    labels: ['bug', 'ui'], assignees: ['rob'], due_date: '2026-12-20', source_created_at: '2026-12-01T09:00:00Z', source_updated_at: '2026-12-02T09:00:00Z',
    blocked_by: [{ id: 'a#1', title: 'First' }], recurring: false, seen_at: '2026-12-08 10:00:00', ...fields
  });
  const sync = async (tasks, seenAt, { quiet = false } = {}) => {
    const known = await store.scopeTasks(scope);
    const unchanged = [];
    const changes = [];
    for (const task of tasks) {
      const change = await store.upsertTask({ ...task, seen_at: seenAt }, { quiet, known });
      if (change.unchanged) unchanged.push(change.id);
      changes.push(change);
    }
    await store.touchTasks(unchanged, seenAt);
    return changes;
  };

  // The first read: tasks are made, quietly (no events).
  const first = await sync([base(1), base(2), base(3)], '2026-12-08 10:00:00', { quiet: true });
  assert.deepEqual(first.map((change) => [change.id, change.created]), [[1, true], [2, true], [3, true]]);
  assert.equal((await store.listEvents()).length, 0);

  // Read again with nothing changed: no UPDATE, no INSERT, no per-task SELECT; the tasks are still seen.
  statements.length = 0;
  const second = await sync([base(1), base(2), base(3)], '2026-12-08 10:02:00');
  assert.deepEqual(second.map((change) => change.unchanged), [true, true, true]);
  assert.deepEqual(statements, ['SELECT * FROM tasks WHERE scope = ?', 'UPDATE tasks SET seen_at = ? WHERE id IN (?)'], 'one read of the scope, one note that they were seen');
  assert.equal(statements.filter((sql) => /^UPDATE tasks SET \?/.test(sql)).length, 0);
  assert.equal(statements.filter((sql) => /external_key = \?/.test(sql)).length, 0);
  const seen = (await pool.query('SELECT seen_at FROM tasks ORDER BY id'))[0].map((row) => row.seen_at);
  assert.deepEqual(seen, ['2026-12-08 10:02:00', '2026-12-08 10:02:00', '2026-12-08 10:02:00']);
  assert.equal(Number((await pool.query('SELECT MAX(id) AS id FROM tasks'))[0][0].id), 3);

  // A change is written: a new label, a changed status (with its event), and the keys of a JSON value in another order do not count.
  const third = await sync([
    base(1, { labels: ['bug', 'ui', 'new'] }),
    base(2, { status: 'draft', state: 'active' }),
    base(3, { blocked_by: [{ title: 'First', id: 'a#1' }] })
  ], '2026-12-08 10:04:00');
  assert.deepEqual(third.map((change) => change.unchanged ?? false), [false, false, true]);
  assert.deepEqual((await store.getTask(1)).labels, ['bug', 'ui', 'new']);
  assert.deepEqual(third[1].previous, { state: 'open', status: 'open', vanished: false, pr_checks: null, pr_review: null, pr_threads: null });
  assert.deepEqual((await store.listEvents()).map((event) => [event.kind, event.detail]), [['started', 'draft']]);

  // A task cleared as gone, and one under a mark of pm's whose status changed at the source, are written (and come back).
  await pool.query("UPDATE tasks SET vanished = TRUE, state = 'done' WHERE id = 3");
  await pool.query("UPDATE tasks SET hold = 'waiting', hold_status = 'open' WHERE id = 1");
  const fourth = await sync([base(1, { labels: ['bug', 'ui', 'new'], status: 'blocked' }), base(2, { status: 'draft', state: 'active' }), base(3)], '2026-12-08 10:06:00');
  assert.deepEqual(fourth.map((change) => change.unchanged ?? false), [false, true, false]);
  const [rows] = await pool.query('SELECT id, state, vanished, hold FROM tasks ORDER BY id');
  assert.deepEqual(rows.map((row) => [row.id, row.state, Boolean(row.vanished), row.hold]), [[1, 'open', false, null], [2, 'active', false, null], [3, 'open', false, null]]);

  // A mark of pm's that still stands is left alone, and a new task gets the next id (no ids used up by the reads before it).
  await pool.query("UPDATE tasks SET hold = 'waiting', hold_status = 'blocked' WHERE id = 1");
  const fifth = await sync([base(1, { labels: ['bug', 'ui', 'new'], status: 'blocked' }), base(4)], '2026-12-08 10:08:00');
  assert.deepEqual([fifth[0].unchanged, fifth[1].id, fifth[1].created], [true, 4, true]);
  assert.equal((await pool.query('SELECT hold FROM tasks WHERE id = 1'))[0][0].hold, 'waiting');

  // A task held under another scope (moved between projects) is found by its key, not made again.
  const moved = await store.upsertTask({ ...base(4), scope: 'github:acme/other', seen_at: sqlTime(new Date('2026-12-08T10:10:00Z')) }, { known: await store.scopeTasks('github:acme/other') });
  assert.deepEqual([moved.id, moved.created, moved.unchanged ?? false], [4, false, false]);
});

test('a whole sync on MySQL reads each project once, writes nothing when nothing changed, and retires what left', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const { store, pool, statements } = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['acme/site'], assigned_only: false });
  const issues = Array.from({ length: 40 }, (_, index) => ({
    number: index + 1, title: `Issue ${index + 1}`, state: 'open', body: `Body ${index}`, html_url: `https://github.com/acme/site/issues/${index + 1}`,
    labels: [{ name: 'bug' }], assignees: [{ login: 'rob' }], user: { login: 'rob' }, created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-02T09:00:00Z',
    milestone: { due_on: '2026-12-20T00:00:00Z' }
  }));
  const fetch = async () => ({ ok: true, json: async () => issues });
  const settings = { githubToken: 'gh' };
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:00:00Z') });
  assert.equal(Number((await pool.query('SELECT COUNT(*) AS n FROM tasks'))[0][0].n), 40);

  statements.length = 0;
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:02:00Z') });
  const onTasks = statements.filter((sql) => /\btasks\b/.test(sql) && !/task_events|sync_scopes/.test(sql));
  assert.equal(onTasks.filter((sql) => /^UPDATE tasks SET \?/.test(sql)).length, 0, 'no task is written');
  assert.equal(onTasks.filter((sql) => /external_key = \?/.test(sql)).length, 0, 'no task is looked up on its own');
  assert.equal((await pool.query("SELECT COUNT(*) AS n FROM tasks WHERE state = 'open' AND seen_at = '2026-12-08 10:02:00'"))[0][0].n, 40);

  issues.splice(0, 2);
  await runSync(store, { sources: ['github'], settings, fetch, now: new Date('2026-12-08T10:04:00Z') });
  assert.deepEqual((await pool.query("SELECT COUNT(*) AS n FROM tasks WHERE state = 'done' AND vanished = TRUE"))[0][0].n, 2);
  assert.equal(Number((await pool.query('SELECT MAX(id) AS id FROM tasks'))[0][0].id), 40);
});

test('a task the source starts again (a recurring one) loses the day pm planned for its last round', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const { store } = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const scope = 'clickup:list:1';
  const base = (id, fields = {}) => ({
    client_id: client.id, project_id: project.id, source: 'clickup', scope, kind: 'task', external_id: id, title: `Monthly ${id}`,
    status: 'open', state: 'open', due_date: '2026-12-10', seen_at: '2026-12-10 10:00:00', ...fields
  });
  const sync = async (task) => store.upsertTask(task, { known: await store.scopeTasks(scope) });
  const plannedFor = async (change) => (await store.getTask(change.id)).planned_for;

  // Finished in pm, and ClickUp starts the next round: open again, due a month on. The plan for the last round goes.
  const finished = await sync(base('a'));
  await store.updateTask(finished.id, { planned_for: '2026-12-10' });
  await sync(base('a', { state: 'done', status: 'complete' }));
  assert.equal(await plannedFor(finished), '2026-12-10', 'finished, the plan is kept for the history');
  await sync(base('a', { due_date: '2027-01-09' }));
  assert.equal(await plannedFor(finished), null);

  // Finished at ClickUp and reset before pm looked: the due date moved past a plan that is over.
  const reset = await sync(base('b'));
  await store.updateTask(reset.id, { planned_for: '2026-12-10' });
  await sync(base('b', { due_date: '2027-01-09' }));
  assert.equal(await plannedFor(reset), null);

  // A plan for a day to come survives a later due date, and so does one when the due date did not move.
  const later = await sync(base('c', { due_date: '2026-12-31' }));
  await store.updateTask(later.id, { planned_for: '2999-01-01' });
  await sync(base('c', { due_date: '2027-01-15' }));
  assert.equal(await plannedFor(later), '2999-01-01');
  const same = await sync(base('d'));
  await store.updateTask(same.id, { planned_for: '2026-12-10' });
  await sync(base('d', { title: 'Renamed' }));
  assert.equal(await plannedFor(same), '2026-12-10');
});
