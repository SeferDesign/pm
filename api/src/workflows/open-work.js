// What is open for a client, for the Workflows that look at one client's work (Hand off / pause a client) and, summed over clients, at the
// week (Start of Week). It reads the same tasks the rest of pm shows and tells them apart the way pm already does (holds.js), so a task
// is never in two groups.
import { holdOf, scheduledDay } from '../holds.js';

const limit = 2000;

/**
 * A client's open work, in groups: `open` (nothing holding it up), `waiting` (with someone else, or snoozed: `snoozed` says which), `in_review`
 * and `scheduled` (what has a day: planned, due or following up, soonest first, within `from` to `to` when given). A task is in exactly one of
 * the first three; pull requests are left out (they are closed or merged at GitHub).
 */
export async function clientOpenWork(store, client, { from = null, to = null } = {}) {
  const tasks = (await store.listTasks({ clientId: client.id, state: 'open', limit })).filter((task) => task.kind !== 'pr' && !task.vanished);
  const groups = { open: [], waiting: [], in_review: [] };
  for (const task of tasks) {
    const hold = holdOf(task);
    if (hold === 'waiting') groups.waiting.push(task);
    else if (hold === 'in_review') groups.in_review.push(task);
    else groups.open.push(task);
  }
  const day = (task) => scheduledDay(task);
  const scheduled = tasks.filter((task) => day(task) && (!from || day(task) >= from) && (!to || day(task) <= to))
    .sort((left, right) => day(left).localeCompare(day(right)) || left.id - right.id);
  return { ...groups, scheduled, total: tasks.length, truncated: tasks.length >= limit };
}
