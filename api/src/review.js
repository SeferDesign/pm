// The weekly review: every client's week in one place, for looking back at what got done and what slipped before planning the
// next. Like a client's summary (summary.js), but across clients, with one more list: what was planned or due earlier and is
// still open.

const day = (value) => String(value).slice(0, 10);
const label = (value) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day(value)}T12:00:00Z`));
const addDays = (value, count) => new Date(Date.parse(`${day(value)}T12:00:00Z`) + count * 86_400_000).toISOString().slice(0, 10);
const scheduledOn = (task) => day(task.planned_for || task.due_date);
const where = (task) => (task.project_name ? ` (${task.project_name})` : '');

export function reviewMarkdown({ since, today, until, clients, totals }) {
  const lines = [`# Weekly review: ${label(since)} to ${label(today)}`, ''];
  lines.push(`${totals.finished} done, ${totals.slipped} slipped, ${totals.active} in progress, ${totals.upcoming} coming up by ${label(until)}.`, '');
  for (const client of clients) {
    lines.push(`## ${client.name}`, '');
    const section = (title, tasks, suffix = () => '') => {
      if (!tasks.length) return;
      lines.push(`### ${title}`, '', ...tasks.map((task) => `- ${task.title}${where(task)}${suffix(task)}`), '');
    };
    section('Done', client.finished);
    section('Slipped', client.slipped, (task) => ` (${task.planned_for ? 'planned' : 'due'} ${label(scheduledOn(task))})`);
    section('In progress', client.active);
    section('Coming up', client.upcoming, (task) => ` (${task.planned_for ? 'planned' : 'due'} ${label(scheduledOn(task))})`);
  }
  if (!clients.length) lines.push('Nothing to report.', '');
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
  const [finishedAll, active, scheduled] = await Promise.all([
    store.listTasks({ state: 'done', finishedSince: `${since}T00:00:00Z`, limit: 1000 }),
    store.listTasks({ state: 'active', limit: 1000 }),
    store.listTasks({ scheduled: true, limit: 1000 })
  ]);
  const finished = finishedAll.filter((task) => !task.vanished);
  const slipped = scheduled.filter((task) => task.state !== 'active' && scheduledOn(task) < todayDay);
  const upcoming = scheduled.filter((task) => task.state !== 'active' && scheduledOn(task) >= todayDay && scheduledOn(task) <= until);
  const byDay = (left, right) => scheduledOn(left).localeCompare(scheduledOn(right));
  const clients = new Map();
  const add = (list, tasks) => {
    for (const task of tasks) {
      if (!clients.has(task.client_slug)) clients.set(task.client_slug, { slug: task.client_slug, name: task.client_name, color: task.client_color ?? null, finished: [], slipped: [], active: [], upcoming: [] });
      clients.get(task.client_slug)[list].push(task);
    }
  };
  add('finished', finished);
  add('slipped', [...slipped].sort(byDay));
  add('active', active);
  add('upcoming', [...upcoming].sort(byDay));
  const list = [...clients.values()].sort((left, right) => left.name.localeCompare(right.name));
  const totals = { finished: finished.length, slipped: slipped.length, active: active.length, upcoming: upcoming.length };
  const review = { since, today: todayDay, until, days, totals, clients: list };
  return { ...review, markdown: reviewMarkdown(review) };
}
