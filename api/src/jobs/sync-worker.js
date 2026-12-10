import { runSync, sourceNames } from '../sync.js';
import { isLive } from '../webhooks.js';

// The timed sync is the backup for webhooks. Every SYNC_INTERVAL_MINUTES (10 by default; 0 turns it off) it refreshes the sources
// that are not sending webhooks; a source that has sent one lately is only refreshed every SYNC_FALLBACK_MINUTES (60), in case a
// webhook was missed. Shortly after start, everything is refreshed.
export function startSyncWorker(store, { minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 10), fallbackMinutes = Number(process.env.SYNC_FALLBACK_MINUTES ?? 60), log = console, sync = runSync } = {}) {
  if (!(minutes > 0)) return () => {};
  const lastRun = new Map();
  const tick = async () => {
    try {
      await store.pruneLaunches?.();
      await store.pruneEvents?.();
      const now = Date.now();
      const due = [];
      for (const source of sourceNames) {
        const backedOff = source !== 'markdown' && await isLive(store, source, now) && now - (lastRun.get(source) || 0) < fallbackMinutes * 60_000 - 30_000;
        if (!backedOff) due.push(source);
      }
      if (!due.length) return;
      for (const source of due) lastRun.set(source, now);
      const results = await sync(store, { sources: due });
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
