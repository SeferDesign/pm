// Looks for what is worth telling, makes the digests and sends what is due, once a minute (NOTIFY_INTERVAL_SECONDS; 0 turns it off).
export function startNotificationWorker(notifier, { seconds = Number(process.env.NOTIFY_INTERVAL_SECONDS ?? 60), log = console } = {}) {
  if (!(seconds > 0)) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await notifier.tick();
    } catch (error) {
      log.error('notifications failed', error);
    } finally {
      running = false;
    }
  };
  // Not at once: a sync is usually under way when the server starts, and what it reads is what is looked at.
  const first = setTimeout(tick, 20_000);
  const timer = setInterval(tick, seconds * 1000);
  first.unref();
  timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
