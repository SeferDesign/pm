// How the agent's claim waits (a long poll): `POST /launches/claim` can be held until a launch is queued, so a launch is picked up
// the moment it is made without the agent asking every two seconds.

/** The longest a claim is held. Kept well under the proxy's and the agent's own timeouts, and the stop's grace (server-lifecycle.js). */
export const maxHoldSeconds = 25;
/** A claim may be held longer: `pm agent` asks for it on battery with no app open. Still inside the 60 s it counts as online. */
export const maxClaimSeconds = 45;
/** How often a held claim looks at its caller and at what changed in memory (an app opened or closed). */
export const checkMs = 1_000;
/** How often it looks in the database, in case the launch was queued by another API process (a deploy overlaps two for a moment). */
export const databaseCheckMs = 5_000;
/** How often the agent's `seen` time is written. The API calls the agent online for 60 s (agentOnlineSeconds), so this stays well below. */
export const seenWriteMs = 20_000;

export function createLaunchWaiter({ setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const waiting = new Set();
  const release = (reason) => { for (const wake of [...waiting]) wake(reason); };
  let stopping = false;
  return {
    /** A launch was queued: every held claim answers now. */
    wake() { release('queued'); },
    /** The API is stopping: held claims answer now, and later ones are not held, so the stop is not held up by them. */
    releaseAll() { stopping = true; release('stopping'); },
    /**
     * Resolves after `seconds` at most, earlier when a launch is queued, the API stops, `signal` aborts (the caller left), or
     * `ready()` says so (looked at every `every` ms). Returns why it stopped: 'queued', 'stopping', 'gone', 'ready' or 'timeout'.
     */
    wait({ seconds, ready = async () => false, signal, every = checkMs }) {
      return new Promise((resolve) => {
        const timers = [];
        const done = (reason) => {
          waiting.delete(done);
          timers.forEach(clearTimer);
          signal?.removeEventListener('abort', gone);
          resolve(reason);
        };
        const gone = () => done('gone');
        if (signal?.aborted) return resolve('gone');
        if (stopping) return resolve('stopping');
        signal?.addEventListener('abort', gone);
        waiting.add(done);
        timers.push(setTimer(() => done('timeout'), Math.max(0, seconds) * 1000));
        const look = async () => {
          if (await ready().catch(() => false)) return done('ready');
          if (waiting.has(done)) timers.push(setTimer(look, every));
        };
        timers.push(setTimer(look, every));
      });
    }
  };
}

// The one the running server shares between the stores (which wake it when they queue a launch) and the claim.
export const launchWaiter = createLaunchWaiter();
