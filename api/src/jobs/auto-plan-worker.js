// Makes the plans people asked to have made ahead (planning/auto.js), once a minute (AUTO_PLAN_INTERVAL_SECONDS; 0 turns it off).
export function startAutoPlanWorker(planner, { seconds = Number(process.env.AUTO_PLAN_INTERVAL_SECONDS ?? 60), log = console } = {}) {
  if (!(seconds > 0)) return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await planner.tick();
    } catch (error) {
      log.error('planning ahead failed', error);
    } finally {
      running = false;
    }
  };
  // Not at once: a sync is usually under way when the server starts, and the plan is made from what it reads.
  const first = setTimeout(tick, 30_000);
  const timer = setInterval(tick, seconds * 1000);
  first.unref();
  timer.unref();
  return () => { clearTimeout(first); clearInterval(timer); };
}
