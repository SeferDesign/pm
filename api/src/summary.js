// A client's week as text you can paste into an update: what got done, what is under way, what is coming up.

import { scheduledDay } from './holds.js';

const day = (value) => String(value).slice(0, 10);
const label = (value) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day(value)}T12:00:00Z`));

/** Where a task sits, for the end of its line: "Site Rebuild" for a project, nothing for the client as a whole. */
// How many tasks of each list a summary reads.
const listLimit = 500;
const where = (task) => (task.project_name ? ` (${task.project_name})` : '');

export function summaryMarkdown({ client, since, until, finished, active, upcoming, truncated = false }) {
  const lines = [`# ${client.name}: ${label(since)} to ${label(until)}`, ''];
  const section = (title, tasks, suffix = () => '') => {
    lines.push(`## ${title}`, '');
    lines.push(...(tasks.length ? tasks.map((task) => `- ${task.title}${where(task)}${suffix(task)}`) : ['- Nothing']), '');
  };
  section('Done', finished);
  section('In progress', active);
  section('Coming up', upcoming, (task) => ` (${task.planned_for ? `planned ${label(task.planned_for)}` : `due ${label(task.due_date)}`})`);
  if (truncated) lines.push(`Only the first ${listLimit} tasks of each list were read, so this may be missing some.`, '');
  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Builds a client's summary for the last `days` days (and the next `days` for "coming up"): tasks finished in the
 * window (not ones that just left your list), tasks under way now, and open ones planned or due soon.
 */
export async function clientSummary(store, client, { days = 7, now = new Date() } = {}) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const until = new Date(now.getTime() + days * 86_400_000);
  const [finishedAll, active, scheduled] = await Promise.all([
    store.listTasks({ clientId: client.id, state: 'done', finishedSince: since.toISOString(), limit: listLimit }),
    store.listTasks({ clientId: client.id, state: 'active', limit: listLimit }),
    store.listTasks({ clientId: client.id, scheduled: true, limit: listLimit })
  ]);
  const finished = finishedAll.filter((task) => !task.vanished);
  const upcoming = scheduled.filter((task) => task.state !== 'active' && scheduledDay(task) && day(scheduledDay(task)) <= day(until.toISOString()))
    .sort((left, right) => day(scheduledDay(left)).localeCompare(day(scheduledDay(right))));
  const truncated = [finishedAll, active, scheduled].some((list) => list.length >= listLimit);
  const markdown = summaryMarkdown({ client, since: since.toISOString(), until: now.toISOString(), finished, active, upcoming, truncated });
  return { client: { slug: client.slug, name: client.name }, since: since.toISOString(), until: now.toISOString(), finished, active, upcoming, markdown };
}
