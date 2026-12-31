// Tasks that live in pm on a real MySQL (SDC-288): the counter that hands out identifiers, the comments table and what the task keeps of them,
// and the lists a task holds. Set TEST_DATABASE_URL to a server the test may create a throwaway database on (CI does; `npm run contracts`
// starts one). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { addDays, dayOf } from '../src/planning/time.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { createNativeTask } from '../src/native.js';
import { addNativeComment, removeNativeComment } from '../src/native-comments.js';
import { agentResponse, awaitsYou } from '../src/research.js';
import { testDatabase } from '../test-support/database.js';

const serverUrl = process.env.TEST_DATABASE_URL;

async function database(t) {
  const pool = await testDatabase(t);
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

test('the record of moving a project\'s Linear tasks to pm is dropped, and the tasks keep the address they had in Linear', { skip }, async (t) => {
  const store = await database(t);
  const pool = store.pool;
  await pool.query('CREATE TABLE task_conversions (id INT PRIMARY KEY)');
  await pool.query('DELETE FROM schema_migrations WHERE version = 116');
  await initializeSchema(pool);
  const [tables] = await pool.query("SHOW TABLES LIKE 'task_conversions'");
  assert.equal(tables.length, 0);
  const [columns] = await pool.query("SHOW COLUMNS FROM tasks LIKE 'legacy_url'");
  assert.equal(columns.length, 1);
});

test('an answer from the AI is found by the latest run that stands, and waits from the moment its task goes to review', { skip }, async (t) => {
  const store = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site Rebuild' });
  const made = await createNativeTask(store, project, { title: 'Compare vendors' }, { actor: 'Dana Lee' });
  const task = await store.upsertTask({ ...made, client_id: client.id, project_id: project.id, source: 'pm', scope: `pm:project:${project.id}`, seen_at: '2026-12-20 10:00:00' }, { quiet: true });
  const run = async (ok, reply) => {
    const launch = await store.createLaunch({ taskId: task.id, projectId: project.id, action: 'research', title: task.title, options: { question: 'Which?' } });
    await store.claimLaunch();
    await store.finishLaunch(launch.id, { ok, output: reply ? { reply } : null });
    return launch;
  };
  const answered = await run(true, 'Vendor A.');
  await store.updateTask(task.id, { hold: 'in_review', hold_status: task.status, hold_since: new Date().toISOString() });
  await run(false);
  assert.equal((await store.latestAgentRuns()).get(task.id).id, answered.id, 'a failed run leaves the answer before it');
  const found = await store.latestAgentRun(task.id);
  assert.deepEqual(agentResponse(await store.getTask(task.id), found)?.text, 'Vendor A.');
  const [listed] = await store.listTasks({ attention: '2026-12-22', state: 'open' });
  assert.ok(awaitsYou(listed, (await store.latestAgentRuns()).get(task.id)));
});

test('a schedule is kept, claimed once and handed to the next task, and a task not yet showing stays out of the open lists', { skip }, async (t) => {
  const store = await database(t);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site Rebuild', task_key: 'SR' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, fetch: async () => { throw new Error('offline'); } });
  const call = async (method, url, payload) => (await inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t' }, ...(payload && { payload }) })).json();
  const today = dayOf(Date.now(), 'UTC');
  const made = await call('POST', '/tasks', { project: project.id, title: 'Report', due_date: today, schedule: { repeat: { unit: 'week' }, agent: { type: 'research', time: '09:00' }, zone: 'UTC' } });
  assert.equal(made.recurring_label?.startsWith('Weekly on'), true, JSON.stringify(made));
  assert.deepEqual((await store.getSchedule(made.id)).agent, { type: 'research', time: '09:00' });
  const dueAgent = async () => (await store.listTasks({ state: 'open', hidden: true }))[0].due_agent;
  assert.deepEqual(await dueAgent(), { type: 'research', time: '09:00', pending: true });
  assert.equal(await store.claimRun(made.id, new Date().toISOString()), true);
  assert.equal(await store.claimRun(made.id, new Date().toISOString()), false);
  assert.deepEqual(await dueAgent(), { type: 'research', time: '09:00', pending: false });
  // Queued or running, it has still to run.
  const launch = await store.createLaunch({ taskId: made.id, projectId: project.id, action: 'research', title: 'Report' });
  await store.saveSchedule(made.id, { launch_id: launch.id });
  assert.equal((await dueAgent()).pending, true);
  await store.claimLaunch();
  await store.finishLaunch(launch.id, { ok: true });
  assert.equal((await store.getTask(made.id)).due_agent.pending, false);
  await call('PATCH', `/tasks/${made.id}`, { status: 'done' });
  const [row] = await store.listSchedules();
  assert.notEqual(row.task_id, made.id);
  assert.equal(row.ran_at, null);
  assert.equal((await store.getTask(row.task_id)).show_on, addDays(today, 7));
  assert.deepEqual(await store.listTasks({ state: 'open' }), []);
  assert.equal((await store.listTasks({ state: 'open', scheduled: true })).length, 1);
  assert.equal((await store.listTasks({ state: 'open', hidden: true })).length, 1);
  await store.deleteTask(row.task_id);
  assert.deepEqual(await store.listSchedules(), []);
});

test('a standby claims only the AI\'s work, and takes over what a quiet Mac left running', { skip }, async (t) => {
  const store = await database(t);
  const terminal = await store.createLaunch({ action: 'terminal', title: 'Terminal' });
  const research = await store.createLaunch({ action: 'research', title: 'Research' });
  const ai = ['research'];
  assert.equal((await store.claimLaunch({ host: 'mac', actions: ai })).id, research.id);
  assert.equal(await store.hasQueuedLaunch(ai), false);
  assert.equal(await store.hasQueuedLaunch(), true);
  assert.equal(await store.claimLaunch({ host: 'box', standby: true, actions: ai }), null);
  const taken = await store.claimLaunch({ host: 'box', standby: true, actions: ai, takeOver: ai });
  assert.deepEqual([taken.id, taken.claimed_by], [research.id, 'box']);
  assert.equal((await store.claimLaunch({ host: 'mac' })).id, terminal.id);
  assert.equal(await store.macBusy(300), false);
  const question = await store.createLaunch({ action: 'ai', title: 'Ask' });
  assert.equal((await store.claimLaunch({ host: 'mac' })).id, question.id);
  assert.equal(await store.macBusy(300), true);
});

test('the name Linear had for you on a moved task becomes your pm name, once (SDC-340)', { skip }, async (t) => {
  const store = await database(t);
  const { pool } = store;
  await pool.query("INSERT INTO users (email, first_name, last_name) VALUES ('dana@example.com', 'Dana', 'Lee')");
  await pool.query("INSERT INTO accounts (provider, external_id, login, token_encrypted) VALUES ('linear', 'u1', 'd_lee', 'x')");
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const make = async (title, assignees) => {
    const made = await createNativeTask(store, project, { title }, { actor: 'd_lee' });
    const saved = await store.upsertTask({ ...made, assignees, client_id: client.id, project_id: project.id, source: 'pm', scope: `pm:project:${project.id}`, seen_at: '2026-12-20 10:00:00' }, { quiet: true });
    return saved.id;
  };
  const both = await make('Started', ['d_lee', 'Dana Lee']);
  const only = await make('Moved', ['Sam', 'd_lee']);
  const other = await make('Someone else', ['dxlee']);
  await store.addTaskComment(both, { body: 'From Linear', author: 'd_lee' });

  await pool.query('DELETE FROM schema_migrations WHERE version BETWEEN 126 AND 129');
  await initializeSchema(pool);

  const read = async (id) => { const task = await store.getTask(id); return [task.assignees, task.author]; };
  assert.deepEqual(await read(both), [['Dana Lee'], 'Dana Lee']);
  assert.deepEqual(await read(only), [['Sam', 'Dana Lee'], 'Dana Lee']);
  assert.deepEqual((await read(other))[0], ['dxlee']);
  assert.deepEqual((await store.listTaskComments(both)).map((comment) => comment.author), ['Dana Lee']);
});
