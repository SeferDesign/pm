// A cheap way for a client to ask "has anything changed?" without reading everything again, and for the server to know a client
// is looking. Kept in memory: a restart starts a new run, which makes every client read again once, which is what it should do.
import { randomBytes } from 'node:crypto';
import { createLaunchWaiter } from './launch-wait.js';

// A client that checked in with `viewing` this recently counts as open on someone's screen.
export const viewingWindowMs = 45_000;

export function createPulse({ now = () => Date.now() } = {}) {
  const run = randomBytes(4).toString('hex');
  let changes = 0;
  let searched = 0;
  let viewedAt = 0;
  // The tasks open on someone's screen, with when each was last said to be.
  const viewedTasks = new Map();
  let syncedAt = null;
  // Requests held until the version moves (`changedSince`), for apps that long poll instead of asking every few seconds.
  const waiter = createLaunchWaiter();
  return {
    /** Something clients show changed (a write, a sync). `search: false` says what changed cannot change what search finds. */
    bump({ search = true } = {}) { changes += 1; if (search) searched += 1; waiter.wake(); },
    /**
     * Resolves when the version is no longer `since`, after `seconds` at most, when `signal` aborts (the caller left), or when the API
     * stops. At once when `since` is not the current version, or not given.
     */
    async changedSince(since, { seconds, signal } = {}) {
      if (!since || since !== `${run}.${changes}`) return;
      await waiter.wait({ seconds, signal, ready: async () => since !== `${run}.${changes}` });
    },
    /** The API is stopping: held requests answer now, so the stop is not held up by them. */
    releaseAll() { waiter.releaseAll(); },
    /** Like version(), but moves only when something search reads may have changed (so the search index is read again). */
    searchVersion() { return `${run}.${searched}`; },
    /** What clients compare: it differs whenever something changed since they last asked (and after a restart). */
    version() { return `${run}.${changes}`; },
    /** A client is open on screen. */
    view() { viewedAt = now(); },
    viewing() { return viewedAt > 0 && now() - viewedAt < viewingWindowMs; },
    /** A task's own page is on someone's screen: `pm agent` looks at its pull request more often. */
    viewTask(id) { viewedTasks.set(id, now()); },
    viewedTasks() {
      for (const [id, at] of viewedTasks) if (now() - at >= viewingWindowMs) viewedTasks.delete(id);
      return [...viewedTasks.keys()].sort((left, right) => left - right);
    },
    /** A sync finished (any source). */
    synced() { syncedAt = new Date(now()).toISOString(); },
    syncedAt() { return syncedAt; }
  };
}

// The one the running server shares between the app and the timed sync.
export const pulse = createPulse();

// Requests that are never changes to what a client shows: the agent's poll, the Mac app's collecting of its notifications (every few
// seconds), a picture kept, and the pulse itself. A route that only sometimes changes nothing says so with `res.locals.unchanged`: a
// bump makes every open app read everything again, so a report repeated on a timer must not cause one.
const quiet = new Set(['/launches/claim', '/notifications/local/claim', '/pulse', '/images']);

/** Whether a finished request changed something clients show. */
export function changesData(method, path, statusCode) {
  return method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && statusCode < 400 && !quiet.has(path);
}

// Writes that cannot change what search finds: agent threads, launches, picks, plans and calendars.
const apart = /^\/(threads|launches|picks|plans|calendars|planning)(\/|$)/;

/** Whether a changing request can change what search finds (tasks, projects, clients, notes, sources). */
export function changesSearch(path) {
  return !apart.test(path);
}
