// Wrapping up the day: what got done, what is still open from the day's plan (or its due dates), and carrying that over to the
// next working day. Carrying only changes the day pm keeps for a task (`planned_for`): nothing changes at the source, and the events
// a booked plan put on the calendar are left alone, as the record of the day.
import { loadPlanning, planningZone } from './settings.js';
import { addDays, dayOf, weekdayOf } from './time.js';
import { completedTasks } from './meetings.js';
import { daysOff } from './service.js';

const label = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/** The next working day after `day` (at most a week on, so a settings mistake cannot loop). */
export function nextWorkday(day, workdays, off = {}) {
  for (let count = 1; count <= 14; count += 1) {
    const next = addDays(day, count);
    if (workdays.includes(weekdayOf(next)) && !off[next]) return next;
  }
  return addDays(day, 1);
}

/** Why a task is on the list: `planned` for the day, `due` that day with no plan, or `earlier` (planned or due before it). */
const reasonFor = (task, day) => {
  const on = task.planned_for || task.due_date;
  if (!on || on > day) return null;
  if (on < day) return 'earlier';
  return task.planned_for ? 'planned' : 'due';
};

export function wrapupMarkdown({ day, next_day: nextDay, done, unfinished }) {
  const lines = [`# Wrap-up: ${label(day)}`, '', `${done.length} done, ${unfinished.length} still open.`, ''];
  const section = (title, tasks, suffix = () => '') => {
    if (!tasks.length) return;
    lines.push(`## ${title}`, '', ...tasks.map((task) => `- ${task.title}${task.client_name ? ` (${task.client_name}${task.project_name ? ` / ${task.project_name}` : ''})` : ''}${suffix(task)}`), '');
  };
  section('Done', done);
  section(`Still open, next: ${label(nextDay)}`, unfinished, (task) => (task.reason === 'earlier' ? ' (carried before)' : ''));
  return lines.join('\n').trimEnd() + '\n';
}

/** The day's wrap-up for the person in `deps`: `day` is a day in their planning time zone (today when not given). */
export async function dayWrapup(deps, { day = null, now = Date.now() } = {}) {
  const settings = await loadPlanning(deps.store, deps.userId);
  const zone = planningZone(settings);
  const today = dayOf(now, zone);
  const wrapDay = day || today;
  const after = wrapDay > today ? wrapDay : today;
  const nextDay = nextWorkday(after, settings.workdays, await daysOff(deps, { from: after, to: addDays(after, 14) }));
  const [completed, scheduled, plans] = await Promise.all([
    completedTasks(deps, { from: wrapDay, to: wrapDay }),
    deps.store.listTasks({ scheduled: true, limit: 1000 }),
    deps.store.listPlans({ from: nextDay, to: nextDay, kind: 'day', userId: deps.userId ?? null })
  ]);
  const done = completed.days[wrapDay] || [];
  const unfinished = scheduled
    .filter((task) => task.kind !== 'pr' && !task.vanished && task.hold !== 'waiting')
    .map((task) => ({ ...task, reason: reasonFor(task, wrapDay) }))
    .filter((task) => task.reason)
    .sort((left, right) => (left.planned_for || left.due_date).localeCompare(right.planned_for || right.due_date) || left.id - right.id);
  const plan = plans.find((item) => item.status !== 'drafting') || null;
  const wrapup = { day: wrapDay, today, next_day: nextDay, zone, done, unfinished, next_plan: plan ? { id: plan.id, status: plan.status } : null };
  return { ...wrapup, markdown: wrapupMarkdown(wrapup) };
}

/** Plans these tasks for `to` (the next working day when not given). Returns how many moved. A task that is gone is skipped. */
export async function carryOver(deps, { taskIds, to = null, now = Date.now() }) {
  const settings = await loadPlanning(deps.store, deps.userId);
  const zone = planningZone(settings);
  const today = dayOf(now, zone);
  const target = to || nextWorkday(today, settings.workdays, await daysOff(deps, { from: today, to: addDays(today, 14) }));
  if (target < today) throw Object.assign(new Error('Nothing is planned in the past'), { status: 409 });
  let moved = 0;
  for (const id of [...new Set(taskIds)]) {
    const task = await deps.store.getTask(id);
    if (!task || task.state === 'done') continue;
    await deps.store.updateTask(task.id, { planned_for: target });
    moved += 1;
  }
  return { to: target, moved };
}
