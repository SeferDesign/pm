import { runSync } from '../sync.js';

// Refreshes every source shortly after start and then every SYNC_INTERVAL_MINUTES (10 by default; 0 turns it off).
export function startSyncWorker(store, { minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 10), log = console } = {}) {
  if (!(minutes > 0)) return () => {};
  const tick = async () => {
    try {
      await store.pruneLaunches?.();
      await store.pruneEvents?.();
      const results = await runSync(store);
      const failed = Object.entries(results).filter(([, result]) => !result.ok);
      for (const [source, result] of failed) log.warn(`sync ${source}: ${result.message}`);
    } catch (error) {
      log.error('sync failed', error);
    }
  };
  const first = setTimeout(tick, 3_000);
  const timer = setInterval(tick, minutes * 60_000);
  first.unref();
  timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
