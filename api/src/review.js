// The weekly review: every client's week in one place, for looking back at what got done and what slipped before planning the
// next. Like a client's summary (summary.js), but across clients, with one more list: what was planned or due earlier and is
// still open.

import { scheduledDay } from './holds.js';

const day = (value) => String(value).slice(0, 10);
const label = (value) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day(value)}T12:00:00Z`));
const addDays = (value, count) => new Date(Date.parse(`${day(value)}T12:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
const scheduledOn = (task) => day(scheduledDay(task));
// How many tasks a review reads of each kind. A list never gives more than 2000.
const doneLimit = 1000;
const openLimit = 2000;
const where = (task) => (task.project_name ? ` (${task.project_name})` : '');

export function reviewMarkdown({ since, today, until, clients, totals, truncated = false }) {
  const lines = [`# Weekly review: ${label(since)} to ${label(today)}`, ''];
  lines.push(`${totals.finished} done, ${totals.slipped} slipped, ${totals.active} in progress, ${totals.waiting ? `${totals.waiting} waiting, ` : ''}${totals.upcoming} coming up by ${label(until)}.`, '');
  for (const client of clients) {
    lines.push(`## ${client.name}`, '');
    const section = (title, tasks, suffix = () => '') => {
      if (!tasks.length) return;
      lines.push(`### ${title}`, '', ...tasks.map((task) => `- ${task.title}${where(task)}${suffix(task)}`), '');
    };
    section('Done', client.finished);
    section('Slipped', client.slipped, (task) => ` (${task.planned_for ? 'planned' : 'due'} ${label(scheduledOn(task))})`);
    section('In progress', client.active);
    section('Waiting', client.waiting, (task) => ` (${[task.hold_note ? `on ${task.hold_note}` : null, task.hold_since ? `since ${label(task.hold_since)}` : null, task.follow_up_on ? `follow up ${label(task.follow_up_on)}` : null].filter(Boolean).join(', ')})`.replace(' ()', ''));
    section('Coming up', client.upcoming, (task) => ` (${task.planned_for ? 'planned' : 'due'} ${label(scheduledOn(task))})`);
  }
  if (!clients.length) lines.push('Nothing to report.', '');
  if (truncated) lines.push(`Only the first ${openLimit} open and ${doneLimit} finished tasks were read, so this review may be missing some.`, '');
  return lines.join('\n').trimEnd() + '\n';
}

/**
 * The last `days` days across every client: tasks finished (not ones that just left your list), tasks planned or due before
 * `today` and still open (slipped), tasks under way, and open ones planned or due in the next `days`. `today` is a day
 * ("2026-12-12", in the person's time zone; the server's UTC day when not given). Clients with nothing are left out.
 */
export async function weeklyReview(store, { days = 7, today = null, now = new Date() } = {}) {
  const todayDay = today || now.toISOString().slice(0, 10);
  const since = addDays(todayDay, -days);
  const until = addDays(todayDay, days);
  // One read of everything open (the most a list gives); what is under way, scheduled or waiting is told from it.
  const [finishedAll, held] = await Promise.all([
    store.listTasks({ state: 'done', finishedSince: `${since}T00:00:00Z`, limit: doneLimit }),
    store.listTasks({ state: 'open', limit: openLimit })
  ]);
  const active = held.filter((task) => task.state === 'active');
  const scheduled = held.filter((task) => task.planned_for || task.due_date || task.follow_up_on);
  const truncated = finishedAll.length >= doneLimit || held.length >= openLimit;
  const waiting = held.filter((task) => task.hold === 'waiting' && !task.snoozed && task.kind !== 'pr');
  const finished = finishedAll.filter((task) => !task.vanished);
  const slipped = scheduled.filter((task) => task.state !== 'active' && task.hold !== 'waiting' && scheduledOn(task) < todayDay);
  const upcoming = scheduled.filter((task) => task.state !== 'active' && task.hold !== 'waiting' && scheduledOn(task) >= todayDay && scheduledOn(task) <= until);
  const byDay = (left, right) => scheduledOn(left).localeCompare(scheduledOn(right));
  const clients = new Map();
  const add = (list, tasks) => {
    for (const task of tasks) {
      if (!clients.has(task.client_slug)) clients.set(task.client_slug, { slug: task.client_slug, name: task.client_name, color: task.client_color ?? null, finished: [], slipped: [], active: [], waiting: [], upcoming: [] });
      clients.get(task.client_slug)[list].push(task);
    }
  };
  add('finished', finished);
  add('slipped', [...slipped].sort(byDay));
  add('active', active.filter((task) => task.hold !== 'waiting'));
  add('waiting', waiting);
  add('upcoming', [...upcoming].sort(byDay));
  const list = [...clients.values()].sort((left, right) => left.name.localeCompare(right.name));
  const totals = { finished: finished.length, slipped: slipped.length, active: active.filter((task) => task.hold !== 'waiting').length, waiting: waiting.length, upcoming: upcoming.length };
  const review = { since, today: todayDay, until, days, totals, clients: list };
  return { ...review, markdown: reviewMarkdown({ ...review, truncated }) };
}
