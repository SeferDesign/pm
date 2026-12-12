// The columns a task is joined on are compared with tasks.external_key, so they must share its character set and collation: with
// any other, MySQL can't use the index and reads every task for each one shown. Runs against a real MySQL (see TEST_DATABASE_URL).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';

const serverUrl = process.env.TEST_DATABASE_URL;

test('the task key columns share one collation, so their joins use the index', { skip: !serverUrl && 'TEST_DATABASE_URL is not set' }, async (t) => {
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
  const [columns] = await pool.query(
    "SELECT COLUMN_NAME AS name, COLLATION_NAME AS collation FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' AND COLUMN_NAME IN ('external_key', 'parent_key', 'closes_key')");
  assert.equal(columns.length, 3);
  assert.deepEqual([...new Set(columns.map((column) => column.collation))], ['ascii_bin']);
});
