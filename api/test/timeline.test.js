// A project's timeline (SDC-231): the target date, milestones (pm's and a source's) and progress.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { fetchRepoIssues } from '../src/sources/github.js';
import { linearTimeline } from '../src/sources/linear.js';
import { runSync } from '../src/sync.js';
import { dayOf, presentTimeline, progressOf } from '../src/timeline.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const serverUrl = process.env.TEST_DATABASE_URL;

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  return { store, client, project, call };
}

test('days are real days, and progress is the share done of done and open', () => {
  assert.equal(dayOf('2026-12-20'), '2026-12-20');
  assert.equal(dayOf('2026-12-20T10:00:00Z'), '2026-12-20');
  assert.equal(dayOf('2026-02-31'), null);
  assert.equal(dayOf('soon'), null);
  assert.deepEqual(progressOf({ done: 3, open: 1 }), { done: 3, open: 1, total: 4, percent: 75 });
  assert.equal(progressOf({}).percent, null);
});

test('a date set in pm wins over a source\'s; without one the latest target a source reports is used', () => {
  const marks = [
    { id: 1, source: 'pm', kind: 'milestone', name: 'Beta', due_date: '2026-11-01' },
    { id: 9, source: 'github', kind: 'milestone', name: 'v2', due_date: '2026-10-01', url: 'https://github.com/o/r/milestone/2' },
    { id: 10, source: 'linear', kind: 'target', name: 'Site', due_date: '2026-12-01' },
    { id: 11, source: 'linear', kind: 'target', name: 'Site 2', due_date: '2026-12-15' }
  ];
  const own = presentTimeline({ target_date: '2026-12-31', created_at: '2026-09-01T10:00:00Z' }, { marks, progress: { done: 1, open: 3 } });
  assert.deepEqual([own.target_date, own.own_target_date, own.target_date_source, own.start_date], ['2026-12-31', '2026-12-31', 'pm', '2026-09-01']);
  assert.deepEqual(own.milestones.map((mark) => [mark.name, mark.date, mark.source, mark.id]), [['v2', '2026-10-01', 'github', null], ['Beta', '2026-11-01', 'pm', 1]]);
  assert.equal(own.progress.percent, 25);
  const source = presentTimeline({ target_date: null, created_at: '2026-09-01T10:00:00Z' }, { marks });
  assert.deepEqual([source.target_date, source.own_target_date, source.target_date_source], ['2026-12-15', null, 'linear']);
  assert.deepEqual(presentTimeline({ target_date: null }, {}).milestones, []);
});

test('a project takes a target date and milestones, and says its timeline', async () => {
  const { call, project } = await setup();
  assert.equal((await call('PATCH', `/projects/${project.id}`, { target_date: 'next week' })).statusCode, 400);
  assert.equal((await call('PATCH', `/projects/${project.id}`, { target_date: '2026-12-31' })).json().target_date, '2026-12-31');
  const made = await call('POST', `/projects/${project.id}/milestones`, { name: ' Beta ', date: '2026-12-10' });
  assert.equal(made.statusCode, 201);
  assert.deepEqual(made.json(), { id: made.json().id, name: 'Beta', date: '2026-12-10', source: 'pm', url: null });
  assert.equal((await call('POST', `/projects/${project.id}/milestones`, { name: '', date: '2026-12-10' })).statusCode, 400);
  assert.equal((await call('POST', `/projects/${project.id}/milestones`, { name: 'Launch', date: '2026-13-01' })).statusCode, 400);
  const renamed = await call('PATCH', `/projects/${project.id}/milestones/${made.json().id}`, { name: 'Beta 1' });
  assert.deepEqual([renamed.json().name, renamed.json().date], ['Beta 1', '2026-12-10']);
  const shown = (await call('GET', `/projects/${project.id}?brief=true`)).json();
  assert.deepEqual(shown.milestones.map((mark) => mark.name), ['Beta 1']);
  assert.equal((await call('GET', '/projects')).json()[0].target_date, '2026-12-31');
  // The target date can be cleared.
  assert.equal((await call('PATCH', `/projects/${project.id}`, { target_date: '' })).json().target_date, null);
  assert.equal((await call('DELETE', `/projects/${project.id}/milestones/${made.json().id}`)).statusCode, 204);
  assert.equal((await call('DELETE', `/projects/${project.id}/milestones/${made.json().id}`)).statusCode, 404);
});

test('what a source reports for a scope is kept with it, replaced on each read, and cannot be changed in pm', async () => {
  const { store, project, call } = await setup();
  await store.replaceSourceMarks(project.id, 'github', 'github:o/r', [{ kind: 'milestone', name: 'v2', due_date: '2026-12-20', url: 'https://github.com/o/r/milestone/2' }]);
  await store.replaceSourceMarks(project.id, 'github', 'github:o/other', [{ kind: 'milestone', name: 'v9', due_date: '2026-12-21' }]);
  await store.replaceSourceMarks(project.id, 'github', 'github:o/r', [{ kind: 'milestone', name: 'v3', due_date: '2026-12-22' }]);
  const shown = (await call('GET', `/projects/${project.id}?brief=true`)).json();
  assert.deepEqual(shown.milestones.map((mark) => [mark.name, mark.source]), [['v9', 'github'], ['v3', 'github']]);
  assert.equal((await call('PATCH', `/projects/${project.id}/milestones/1001`, { name: 'x' })).statusCode, 404);
});

test('progress counts what is done and open now, and what finished before its task was purged', async () => {
  const { store, client, project, call } = await setup();
  const add = (external_id, state, kind = 'issue') => store.upsertTask({ client_id: client.id, project_id: project.id, source: 'linear', scope: 's', seen_at: 'z', status: state, kind, state, external_id, title: external_id });
  await add('A', 'done');
  await add('B', 'open');
  await add('C', 'active');
  await add('PR', 'open', 'pr');
  store.event({ id: null, client_id: client.id, project_id: project.id, source: 'linear', title: 'Gone' }, 'finished');
  store.event({ id: null, client_id: client.id, project_id: project.id, source: 'linear', title: 'Went' }, 'cleared');
  store.event({ id: null, client_id: client.id, project_id: project.id, source: 'linear', title: 'Was new' }, 'new');
  const { progress } = (await call('GET', `/projects/${project.id}?brief=true`)).json();
  assert.deepEqual(progress, { done: 3, open: 2, total: 5, percent: 60 });
});

test('GitHub milestones with a due date, and Linear cycles and project targets, become marks', async () => {
  const issue = (number, milestone) => ({ number, title: `Issue ${number}`, state: 'open', milestone });
  const fetch = async (url) => ({
    ok: true, status: 200, headers: new Headers(),
    json: async () => (new URL(url).pathname.endsWith('/issues') ? [
      issue(1, { number: 2, title: 'v2', due_on: '2026-12-20T08:00:00Z', html_url: 'https://github.com/o/r/milestone/2' }),
      issue(2, { number: 2, title: 'v2', due_on: '2026-12-20T08:00:00Z', html_url: 'https://github.com/o/r/milestone/2' }),
      issue(3, { number: 3, title: 'Someday', due_on: null }),
      issue(4, null)
    ] : [])
  });
  const tasks = await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null, memory: null });
  assert.deepEqual(tasks.timeline, [{ kind: 'milestone', name: 'v2', due_date: '2026-12-20', url: 'https://github.com/o/r/milestone/2' }]);

  assert.deepEqual(linearTimeline({
    teams: { nodes: [{ key: 'ENG', activeCycle: { number: 12, name: null, endsAt: '2026-12-21T00:00:00.000Z' } }, { key: 'OPS', activeCycle: null }, { key: 'DES', activeCycle: { number: 3, name: 'Polish', endsAt: '2026-12-28T00:00:00.000Z' } }] },
    projects: { nodes: [{ name: 'Website', url: 'https://linear.app/a/project/w', targetDate: '2027-01-15' }, { name: 'Loose', targetDate: null }] }
  }), [
    { kind: 'target', name: 'Website', due_date: '2027-01-15', url: 'https://linear.app/a/project/w' },
    { kind: 'milestone', name: 'Cycle 12 ends', due_date: '2026-12-21', url: null },
    { kind: 'milestone', name: 'Polish ends', due_date: '2026-12-28', url: null }
  ]);
});

test('a sync keeps what GitHub says about a project\'s milestones, and a failed read leaves them alone', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', github_repos: ['o/r'], assigned_only: false });
  let fail = false;
  const fetch = async (url) => {
    if (fail) return { ok: false, status: 500, headers: new Headers(), json: async () => ({ message: 'down' }) };
    return { ok: true, status: 200, headers: new Headers(), json: async () => (new URL(url).pathname.endsWith('/issues') ? [{ number: 1, title: 'One', state: 'open', milestone: { number: 1, title: 'v1', due_on: '2026-12-24T00:00:00Z' } }] : []) };
  };
  await runSync(store, { sources: ['github'], settings: { githubToken: 'tok' }, fetch });
  assert.deepEqual(store.timelineOf(project).milestones.map((mark) => [mark.name, mark.date, mark.source]), [['v1', '2026-12-24', 'github']]);
  fail = true;
  await runSync(store, { sources: ['github'], settings: { githubToken: 'tok' }, fetch });
  assert.equal(store.timelineOf(project).milestones.length, 1);
});

test('on a real MySQL: the timeline is read with the project, progress counts purged work, scopes replace their marks', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
  const name = `pm_test_${randomBytes(4).toString('hex')}`;
  const admin = createPool(`${serverUrl.replace(/\/$/, '')}/`.replace(/\/\/([^/]*)\/$/, '//$1/mysql'));
  await admin.query(`CREATE DATABASE \`${name}\``);
  const pool = createPool(`${serverUrl.replace(/\/$/, '')}/${name}`);
  t.after(async () => { await pool.end(); await admin.query(`DROP DATABASE IF EXISTS \`${name}\``); await admin.end(); });
  await initializeSchema(pool);
  const store = new MySqlStore(pool);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', target_date: '2026-12-31' });
  const other = await store.createProject({ client_id: client.id, slug: 'blog', name: 'Blog' });
  assert.equal(project.target_date, '2026-12-31');
  assert.equal(project.target_date_source, 'pm');

  const milestone = await store.addProjectMilestone(project.id, { name: 'Beta', due_date: '2026-12-10' });
  assert.deepEqual(milestone, { id: milestone.id, name: 'Beta', date: '2026-12-10', source: 'pm', url: null });
  await store.replaceSourceMarks(other.id, 'linear', 'linear:project:2', [{ kind: 'target', name: 'Blog', due_date: '2027-01-15', url: null }, { kind: 'milestone', name: 'Cycle 1 ends', due_date: '2026-12-21' }]);
  await store.replaceSourceMarks(other.id, 'linear', 'linear:project:2', [{ kind: 'target', name: 'Blog', due_date: '2027-01-16', url: null }]);
  await store.replaceSourceMarks(other.id, 'github', 'github:o/r', [{ kind: 'milestone', name: 'v1', due_date: '2026-12-12', url: 'https://github.com/o/r/milestone/1' }]);

  const add = (external_id, state, kind = 'issue', project_id = project.id) => store.upsertTask({ client_id: client.id, project_id, source: 'github', scope: `github:o/${project_id}`, seen_at: '2026-12-01 00:00:00', status: state, kind, state, external_id, title: external_id });
  await add('o/r#1', 'done');
  await add('o/r#2', 'open');
  await add('o/r#3', 'active');
  await add('o/r#4', 'open', 'pr');
  const [gone] = [await add('o/r#5', 'open')];
  await store.retireStaleTasks(`github:o/${project.id}`, '2026-12-02 00:00:00');
  // Everything not seen since is now done; making one old and purging it leaves only its event.
  await pool.query("UPDATE tasks SET seen_at = '2020-01-01 00:00:00' WHERE id = ?", [gone.id]);
  await store.retireStaleTasks(`github:o/${project.id}`, '2026-12-03 00:00:00');
  await pool.query("INSERT INTO task_events (task_id, client_id, project_id, source, kind, title, created_at) VALUES (NULL, ?, ?, 'github', 'finished', 'Purged long ago', '2020-01-01 00:00:00')", [client.id, project.id]);
  await store.pruneEvents();

  const shown = await store.getProject(project.id);
  assert.deepEqual(shown.milestones.map((mark) => mark.name), ['Beta']);
  // The tasks are all done now (retired as gone), the purged event adds one, and the pull request is not counted.
  assert.equal(shown.progress.open, 0);
  assert.equal(shown.progress.done, 5);
  assert.equal(shown.progress.percent, 100);

  const [listedOther] = (await store.listProjects({ status: 'all' })).filter((item) => item.id === other.id);
  assert.deepEqual([listedOther.target_date, listedOther.target_date_source, listedOther.own_target_date], ['2027-01-16', 'linear', null]);
  assert.deepEqual(listedOther.milestones.map((mark) => [mark.name, mark.source]), [['v1', 'github']]);

  // A scope that is no longer read takes its marks with it; pm's own stay.
  await store.deleteStaleScopes('github', []);
  assert.equal((await store.getProject(other.id)).milestones.length, 0);
  assert.equal((await store.getProject(project.id)).milestones.length, 1);
  assert.equal(await store.deleteProjectMilestone(project.id, milestone.id), true);
  // Deleting a project removes its marks.
  await store.deleteProject(project.id);
  assert.equal((await pool.query('SELECT COUNT(*) AS n FROM project_milestones WHERE project_id = ?', [project.id]))[0][0].n, 0);
});
