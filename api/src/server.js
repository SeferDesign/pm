import './read-only-install.js';
import { createApp } from './app.js';
import { initializeSchema } from './db/schema.js';
import { MySqlStore } from './db/store.js';
import { startSyncWorker } from './jobs/sync-worker.js';
import { startNotificationWorker } from './jobs/notification-worker.js';
import { startAutoPlanWorker } from './jobs/auto-plan-worker.js';
import { startScheduleWorker } from './jobs/schedule-worker.js';
import { createNotifier } from './notifications/service.js';
import { launchWaiter } from './launch-wait.js';
import { pulse } from './pulse.js';
import { createLatestRelease } from './release.js';
import { closePool, getPool } from './db/pool.js';
import { seedUser } from './db/seed-user.js';
import { installProcessGuards, serveWithShutdown } from './server-lifecycle.js';
import { demoClickupArtifacts, demoLinkPreviews, seedDemo } from './demo-data.js';
import { createLinkPreviews } from './link-previews.js';
import { demoData } from './read-only.js';

// A failure to start is printed, so it shows in the container log (and CloudWatch) instead of exiting silently. Once the API is
// serving, `installProcessGuards` takes over: a stray rejection is logged, not fatal.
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
// Demo data: made-up clients and tasks, and nothing is read from the sources, so there is nothing to sync (see demo-data.js).
const demo = demoData();
if (demo) {
  const made = await seedDemo(store);
  console.log(made ? `Demo data made: ${made.clients} clients, ${made.projects} projects, ${made.tasks} tasks, ${made.notes} notes.` : 'Demo data is already there.');
}
const stopSync = demo ? () => {} : startSyncWorker(store);
const notifier = createNotifier({ store, pulse, appUrl: process.env.PUBLIC_APP_URL });
const stopNotifications = startNotificationWorker(notifier);
const app = createApp({ store, notifier, latestRelease: createLatestRelease(), ...(demo && { sync: async () => ({}), linkPreviews: demoLinkPreviews(createLinkPreviews()), clickupArtifacts: demoClickupArtifacts(store) }) });
const stopAutoPlan = startAutoPlanWorker(app.autoPlanner);
const stopSchedules = startScheduleWorker(app.scheduler);
const PORT = process.env.PORT || 3000;

const server = serveWithShutdown(app, PORT, {
  onListening: () => console.log(`API listening on http://localhost:${PORT}`),
  onStopping: () => { launchWaiter.releaseAll(); pulse.releaseAll(); },
  cleanup: async () => { stopSync(); stopNotifications(); stopAutoPlan(); stopSchedules(); await closePool(); }
});
process.removeAllListeners('unhandledRejection');
installProcessGuards(server);
