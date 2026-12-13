// Planning ahead on a real MySQL: the migrations, the claim that keeps a run from being made twice, and a plan's origin and what it weighed.
// Set TEST_DATABASE_URL to a server the test may create a throwaway database on (`npm run contracts` starts one). Skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';
import { MySqlStore } from '../src/db/store.js';
import { createAutoPlanner } from '../src/planning/auto.js';
import { savePlanning } from '../src/planning/settings.js';
import { instantAt } from '../src/planning/time.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('automatic plans work on MySQL: one run per day, the plan keeps its origin, and the person is told once', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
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
  assert.deepEqual((await store.listUsers()).map((user) => user.email), ['me@example.com']);
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'linear', scope: 's', seen_at: new Date().toISOString().slice(0, 19).replace('T', ' '), status: 'x', kind: 'issue', external_id: 'A-1', title: 'Fix the footer', state: 'active', due_date: '2030-06-11', estimate_minutes: 60 });

  const tz = 'America/Chicago';
  await savePlanning(store, 1, { timezone: tz, use_claude: false, plan_by: 'task', auto_day: true, auto_day_days: [2], auto_day_time: '17:00' });
  const planner = createAutoPlanner({
    store, log: { error: () => {} },
    buildDeps: async (userId) => ({ locale: 'en-US', userId, store, credentials: { google: [] }, fetch: globalThis.fetch, agentOnline: async () => false })
  });
  const evening = instantAt('2030-06-11', 17 * 60 + 5, tz).getTime(); // a Tuesday
  assert.equal(await planner.tick({ now: evening }), 1);
  assert.equal(await planner.tick({ now: evening + 60_000 }), 0);

  const [plan] = await store.listPlans({ from: '2030-06-12', to: '2030-06-12', kind: 'day', userId: 1 });
  assert.deepEqual([plan.origin, plan.user_id, plan.status, plan.blocks.map((block) => block.title)], ['auto', 1, 'proposed', ['Fix the footer']]);
  assert.deepEqual(plan.considered, [1]);
  const [told] = await store.listNotifications({ userId: 1 });
  assert.deepEqual([told.kind, told.title, told.url], ['plan', 'Plan for Wed, Jun 12 is ready', '/plan?kind=day&date=2030-06-12']);

  // A pending run (waiting for the AI) is found, and settles when the plan is no longer drafting.
  assert.equal(await store.claimAutoPlan(1, 'week', '2030-06-11'), true);
  assert.equal(await store.claimAutoPlan(1, 'week', '2030-06-11'), false);
  await store.finishAutoPlan(1, 'week', '2030-06-11', { plan_id: plan.id, outcome: 'drafting', pending: true });
  assert.deepEqual(await store.listPendingAutoPlans(), [{ user_id: 1, kind: 'week', run_day: '2030-06-11', plan_id: plan.id }]);
  await planner.tick({ now: evening });
  assert.deepEqual(await store.listPendingAutoPlans(), []);

  // Adjusting a plan keeps what it weighed.
  await store.updatePlan(plan.id, { considered: [1, 2] });
  assert.deepEqual((await store.getPlan(plan.id)).considered, [1, 2]);
});
