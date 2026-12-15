// How the API starts and stops without dropping requests or dying to one bad promise.

// Behind a proxy (Caddy) that reuses connections for longer than Node's default 5 s keep-alive, a request can land on a connection Node
// has just closed and fail as a 502. Keeping connections open longer than the proxy does avoids that.
export const KEEP_ALIVE_MS = 65_000;
export const HEADERS_TIMEOUT_MS = 66_000;
// A stop (a deploy, `docker stop`) gives requests this long to finish before the process goes anyway.
export const SHUTDOWN_GRACE_MS = 10_000;

/** Starts `app` listening, tuned for a proxy, and stops it cleanly on SIGTERM and SIGINT. Returns the server. */
export function serveWithShutdown(app, port, { onListening, onStopping = () => {}, cleanup = async () => {}, log = console, exit = process.exit, signals = process } = {}) {
  const server = app.listen(port, onListening);
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  server.headersTimeout = HEADERS_TIMEOUT_MS;
  let stopping = false;
  const stop = async (reason, code = 0) => {
    if (stopping) return;
    stopping = true;
    log.log(`pm api stopping (${reason})`);
    // Requests held open on purpose (the agent's long poll) answer now instead of running into the grace period.
    onStopping();
    // Anything still running after the grace period is cut off, so a hung request cannot hold a deploy up.
    const force = setTimeout(() => { log.error('pm api did not stop in time; exiting'); exit(1); }, SHUTDOWN_GRACE_MS);
    force.unref();
    // New connections are refused and idle ones closed at once; requests being served finish first.
    server.close(async () => {
      try { await cleanup(); } catch (error) { log.error('pm api cleanup failed:', error); }
      clearTimeout(force);
      exit(code);
    });
    server.closeIdleConnections?.();
  };
  server.stop = stop;
  for (const signal of ['SIGTERM', 'SIGINT']) signals.on(signal, () => stop(signal));
  return server;
}

/**
 * Once serving: a promise nobody caught is logged (one failed background job must not take every request down with it), and an
 * exception nobody caught, which leaves the process in an unknown state, is logged and followed by a clean stop so the supervisor
 * starts a fresh one.
 */
export function installProcessGuards(server, { log = console, signals = process } = {}) {
  signals.on('unhandledRejection', (error) => log.error('unhandled rejection (kept running):', error));
  signals.on('uncaughtException', (error) => {
    log.error('uncaught exception:', error);
    server.stop?.('uncaught exception', 1);
  });
}
