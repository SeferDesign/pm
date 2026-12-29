import { runSync, sourceNames } from '../sync.js';
import { isLive } from '../webhooks.js';
import { pulse as sharedPulse } from '../pulse.js';

// The timed sync is the backup for webhooks. Every SYNC_INTERVAL_MINUTES (10 by default; 0 turns it off) it refreshes the sources
// that are not sending webhooks; a source that has sent one lately is only refreshed every SYNC_FALLBACK_MINUTES (60), in case a
// webhook was missed. While an app is open on someone's screen (it says so each time it checks for changes) the sources that are
// not sending webhooks are refreshed every SYNC_VIEWING_MINUTES instead (5 by default; 0 keeps the usual interval). Shortly after
// start, everything is refreshed.
export function startSyncWorker(store, {
  minutes = Number(process.env.SYNC_INTERVAL_MINUTES ?? 10),
  fallbackMinutes = Number(process.env.SYNC_FALLBACK_MINUTES ?? 60),
  viewingMinutes = Number(process.env.SYNC_VIEWING_MINUTES ?? 5),
  pulse = sharedPulse,
  log = console,
  sync = runSync
} = {}) {
  if (!(minutes > 0)) return () => {};
  const intervalMs = minutes * 60_000;
  const quickMs = viewingMinutes > 0 ? Math.min(viewingMinutes * 60_000, intervalMs) : intervalMs;
  // Look often enough to notice someone opening an app, but no more often than the shortest gap.
  const lookMs = Math.min(10_000, quickMs);
  const lastRun = new Map();
  let lastPrune = 0;
  // What a client shows of how the sources' last runs went, apart from when they were.
  const outcomes = async () => JSON.stringify((await store.listSyncRuns?.() ?? []).map((run) => [run.source, Boolean(run.ok), run.message ?? null, run.item_count ?? run.count ?? 0,
    [...(run.problems ?? []), ...(run.notes ?? [])].map((scope) => [scope.scope, scope.name, scope.message])]));
  let running = false;
  const tick = async () => {
    // A slow sync is not started again on top of itself.
    if (running) return;
    running = true;
    try {
      const now = Date.now();
      if (now - lastPrune >= intervalMs - lookMs) {
        lastPrune = now;
        await store.pruneLaunches?.();
        await store.pruneEvents?.();
      }
      const gap = pulse.viewing() ? quickMs : intervalMs;
      const due = [];
      for (const source of sourceNames) {
        const since = now - (lastRun.get(source) || 0);
        // Not before the gap, and a source that sends webhooks waits for the long one.
        if (since < gap - lookMs) continue;
        if (since < fallbackMinutes * 60_000 - 30_000 && await isLive(store, source, now)) continue;
        due.push(source);
      }
      if (!due.length) return;
      for (const source of due) lastRun.set(source, now);
      const before = await outcomes();
      const results = await sync(store, { sources: due });
      pulse.synced();
      // A bump makes every open app read everything again, so only a sync that changed something bumps. "Last synced" moves
      // on the next read anyway (an open app reads at least every five minutes).
      if (results.changed !== false || before !== await outcomes()) pulse.bump();
      const failed = Object.entries(results).filter(([, result]) => !result.ok);
      for (const [source, result] of failed) log.warn(`sync ${source}: ${result.message}`);
    } catch (error) {
      log.error('sync failed', error);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, 3_000);
  const timer = setInterval(tick, lookMs);
  first.unref();
  timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
