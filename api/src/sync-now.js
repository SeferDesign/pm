// `npm run local -- sync`: refreshes every source once and prints what happened.
import { closePool } from './db/pool.js';
import { initializeSchema } from './db/schema.js';
import { MySqlStore } from './db/store.js';
import { runSync } from './sync.js';

try {
  await initializeSchema();
  const results = await runSync(new MySqlStore());
  for (const [source, result] of Object.entries(results)) {
    console.log(`${result.ok ? 'ok    ' : 'failed'} ${source.padEnd(9)} ${result.count} tasks  ${result.message || ''}`);
  }
} finally {
  await closePool();
}
