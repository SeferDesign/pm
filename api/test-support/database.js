// A throwaway MySQL database for a test. Running every migration takes over half a second, so a test file builds the schema once and
// the next test gets the same database with its tables emptied (which also starts their ids at 1 again).
import { after } from 'node:test';
import { randomBytes } from 'node:crypto';
import { createPool } from '../src/db/pool.js';
import { initializeSchema } from '../src/db/schema.js';

const server = process.env.TEST_DATABASE_URL?.replace(/\/$/, '');
const made = [];
const free = [];

async function empty(pool) {
  const connection = await pool.getConnection();
  try {
    const [tables] = await connection.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME <> 'schema_migrations'");
    await connection.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const { name } of tables) await connection.query(`TRUNCATE TABLE \`${name}\``);
    await connection.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    connection.release();
  }
}

/** A pool on an empty database with the current schema, closed when the test `t` ends. */
export async function testDatabase(t) {
  let name = free.pop();
  const reused = Boolean(name);
  if (!reused) {
    name = `pm_test_${randomBytes(4).toString('hex')}`;
    const admin = createPool(`${server}/mysql`);
    await admin.query(`CREATE DATABASE \`${name}\``);
    await admin.end();
    made.push(name);
  }
  const pool = createPool(`${server}/${name}`);
  t.after(async () => {
    await pool.end();
    free.push(name);
  });
  if (reused) await empty(pool);
  else await initializeSchema(pool);
  return pool;
}

after(async () => {
  if (!made.length) return;
  const admin = createPool(`${server}/mysql`);
  for (const name of made) await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
  await admin.end();
});
