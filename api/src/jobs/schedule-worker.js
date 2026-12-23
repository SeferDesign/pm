// Moves recurring tasks on and starts the agents that are due (schedules.js), once a minute (SCHEDULE_INTERVAL_SECONDS; 0 turns it off).
export function startScheduleWorker(scheduler, { seconds = Number(process.env.SCHEDULE_INTERVAL_SECONDS ?? 60), log = console } = {}) {
  if (!(seconds > 0)) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await scheduler.tick();
    } catch (error) {
      log.error('scheduled tasks failed', error);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, 30_000);
  const timer = setInterval(tick, seconds * 1000);
  first.unref();
  timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
