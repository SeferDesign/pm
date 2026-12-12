// Recording what is seen where it happens: a sync reading a task, an agent reporting on its thread, a launch failing. (The rest, which
// needs looking for, is in service.js.) Each is safe to call with a store that does not keep notifications: it records nothing.
import { agentNotification, launchFailedNotification, taskNotifications } from './detect.js';

/** The notifications a sync's change to a task calls for, recorded. `logins` are the connected GitHub accounts' logins. */
export async function observeTask(store, { task, change, project, logins, assignment = null }) {
  if (!store.recordNotification) return 0;
  let recorded = 0;
  for (const item of taskNotifications({ task, change, project, logins, assignment })) if (await store.recordNotification(item)) recorded += 1;
  return recorded;
}

/** An agent thread's new report, recorded when it means something (finished, waiting on you). */
export async function observeAgent(store, { task, previous, report }) {
  const item = agentNotification({ task, previous, report });
  return item && store.recordNotification ? Boolean(await store.recordNotification(item)) : false;
}

/** An agent launch that failed to start. */
export async function observeLaunchFailed(store, { launch, task }) {
  return store.recordNotification ? Boolean(await store.recordNotification(launchFailedNotification({ launch, task }))) : false;
}
