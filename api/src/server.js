import { createApp } from './app.js';
import { initializeSchema } from './db/schema.js';
import { MySqlStore } from './db/store.js';
import { startSyncWorker } from './jobs/sync-worker.js';
import { getPool } from './db/pool.js';
import { seedUser } from './db/seed-user.js';

// A failure to start is printed, so it shows in the container log (and CloudWatch) instead of exiting silently.
process.on('unhandledRejection', (error) => {
  console.error('pm api failed to start:', error);
  process.exit(1);
});

// Applies any pending numbered migrations (see api/src/db/schema.js) before serving requests.
await initializeSchema();
// The local stack has someone to sign in as when SEED_USER_EMAIL is set in .env. Production gets its user with
// `npm run cloud -- user:create`.
if (process.env.BUILD_ENV === 'local' && !await seedUser(getPool())) console.log('No user was made: set SEED_USER_EMAIL in .env to sign in locally.');
const store = new MySqlStore();
startSyncWorker(store);
const app = createApp({ store });
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
});
