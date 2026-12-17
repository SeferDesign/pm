// A client's week as text you can paste into an update: what got done, what is under way, what is waiting, what is coming up, and
// (when Biz can be read) one line on the retainer's hours.

import { scheduledDay } from './holds.js';
import { hours } from './retainer.js';

const day = (value) => String(value).slice(0, 10);
const label = (value) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day(value)}T12:00:00Z`));

/** Where a task sits, for the end of its line: "Site Rebuild" for a project, nothing for the client as a whole. */
// How many tasks of each list a summary reads.
const listLimit = 500;
const where = (task) => (task.project_name ? ` (${task.project_name})` : '');

/** Who a waiting task waits on, since when and its follow-up day, for the end of its line: " (on Dana, since Dec 3, follow up Dec 10)", or nothing. Also the weekly review's. */
export const waitingNote = (task) => {
  const parts = [task.hold_note ? `on ${task.hold_note}` : null, task.hold_since ? `since ${label(task.hold_since)}` : null, task.follow_up_on ? `follow up ${label(task.follow_up_on)}` : null].filter(Boolean);
  return parts.length ? ` (${parts.join(', ')})` : '';
};

const paceWords = { on_track: 'on track', ahead: 'ahead of pace', behind: 'behind pace' };
const periodWords = { weekly: 'week', monthly: 'month', quarterly: 'quarter' };

/** The retainer's one line ("Hours: 22h of 30h used this month, on track"), or null when Biz could not be read or there is no retainer. */
export function retainerLine(retainer) {
  if (!retainer?.available) return null;
  return `Hours: ${hours(retainer.used_minutes)} of ${hours(retainer.retainer_minutes)} used this ${periodWords[retainer.period] || 'month'}, ${retainer.over ? 'over the retainer' : paceWords[retainer.pace] || 'on track'}`;
}

export function summaryMarkdown({ client, since, until, finished, active, waiting = [], upcoming, retainer = null, truncated = false }) {
  const lines = [`# ${client.name}: ${label(since)} to ${label(until)}`, ''];
  const hoursLine = retainerLine(retainer);
  if (hoursLine) lines.push(hoursLine, '');
  const section = (title, tasks, suffix = () => '') => {
    lines.push(`## ${title}`, '');
    lines.push(...(tasks.length ? tasks.map((task) => `- ${task.title}${where(task)}${suffix(task)}`) : ['- Nothing']), '');
  };
  section('Done', finished);
  section('In progress', active);
  section('Waiting', waiting, waitingNote);
  section('Coming up', upcoming, (task) => ` (${task.planned_for ? `planned ${label(task.planned_for)}` : `due ${label(task.due_date)}`})`);
  if (truncated) lines.push(`Only the first ${listLimit} tasks of each list were read, so this may be missing some.`, '');
  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Builds a client's summary for the last `days` days (and the next `days` for "coming up"): tasks finished in the
 * window (not ones that just left your list), tasks under way now, ones waiting on someone, and open ones planned or due soon.
 * `retainer` is how the client's retainer stands (`readRetainer`), for the hours line; left out, there is none.
 */
export async function clientSummary(store, client, { days = 7, now = new Date(), retainer = null } = {}) {
  const since = new Date(now.getTime() - days * 86_400_000);
  const until = new Date(now.getTime() + days * 86_400_000);
  const [finishedAll, activeAll, scheduled, held] = await Promise.all([
    store.listTasks({ clientId: client.id, state: 'done', finishedSince: since.toISOString(), limit: listLimit }),
    store.listTasks({ clientId: client.id, state: 'active', limit: listLimit }),
    store.listTasks({ clientId: client.id, scheduled: true, limit: listLimit }),
    store.listTasks({ clientId: client.id, state: 'open', limit: listLimit })
  ]);
  const finished = finishedAll.filter((task) => !task.vanished);
  // A task waiting on someone is listed under Waiting only, as in the weekly review.
  const waiting = held.filter((task) => task.hold === 'waiting' && !task.snoozed && task.kind !== 'pr');
  const active = activeAll.filter((task) => task.hold !== 'waiting');
  const upcoming = scheduled.filter((task) => task.state !== 'active' && task.hold !== 'waiting' && scheduledDay(task) && day(scheduledDay(task)) <= day(until.toISOString()))
    .sort((left, right) => day(scheduledDay(left)).localeCompare(day(scheduledDay(right))));
  const truncated = [finishedAll, activeAll, scheduled, held].some((list) => list.length >= listLimit);
  const hoursRead = retainer?.available ? retainer : null;
  const markdown = summaryMarkdown({ client, since: since.toISOString(), until: now.toISOString(), finished, active, waiting, upcoming, retainer: hoursRead, truncated });
  return { client: { slug: client.slug, name: client.name }, since: since.toISOString(), until: now.toISOString(), finished, active, waiting, upcoming, retainer: hoursRead, markdown };
}
