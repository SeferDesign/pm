// `pm agent` remembers what it is waiting for only while it runs, so one that has just started asks for what it had claimed and not
// finished (`POST /launches/recover`). The AI's work is queued again. A review, or a message that waits for its reply, is a T3 thread
// that carried on without the agent, so it is handed back to be waited for. Anything else was cut short, and says so.

const again = ['ai', 'plan', 'research', 'design'];
// Work that stops the agent over and over is not queued for ever.
const maxRestarts = 2;

export async function recoverLaunches(store, { host, standby }) {
  const resume = [];
  let requeued = 0;
  for (const launch of await store.listClaimedLaunches({ host, standby })) {
    const fail = (message) => store.finishLaunch(launch.id, { ok: false, message });
    const options = launch.options || {};
    if (again.includes(launch.action)) {
      const restarts = Number(options.restarts || 0) + 1;
      if (restarts > maxRestarts) {
        await fail(`Mac helper restarted ${restarts} times while running it`);
        continue;
      }
      await store.requeueLaunch(launch.id, { ...options, restarts });
      requeued += 1;
    } else if (launch.action === 'review') {
      const review = options.review_id ? await store.getReview(options.review_id) : null;
      resume.push({ id: launch.id, action: 'review', title: launch.title, thread_id: review?.thread_id ?? null, link: review?.link ?? null, options });
    } else if (launch.action === 'message' && options.wait && options.thread_id) {
      resume.push({ id: launch.id, action: 'message', title: launch.title, thread_id: options.thread_id, link: options.link ?? null, options: {} });
    } else {
      await fail('Mac helper restarted before it finished');
    }
  }
  return { resume, requeued };
}
