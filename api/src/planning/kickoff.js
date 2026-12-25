// Start of Week: the look ahead before planning the week. What the week holds (meetings and events, tasks due), what is already behind
// (overdue, follow-ups and replies that are waiting for you), what needs a decision (days booked past what they hold, tasks with a plan but
// no due date), and whether a plan for the week exists. It only reads: planning the week is the planner's, and the Workflow ends by
// opening it. The clients' retainers are read from `GET /retainers` (Biz is slow), so they are not part of this answer.
import { loadPlanning, planningZone } from './settings.js';
import { addDays, dayOf, mondayOf, weekdayOf } from './time.js';
import { calendarEvents, daysOff } from './service.js';
import { capacityReport, capacityTasks } from './capacity.js';
import { holdOf, scheduledDay } from '../holds.js';

const label = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/** The Monday of the week to look at: `week` (any day in it), else this week, or next week on a Saturday or Sunday. */
export function kickoffWeek(today, week = null) {
  if (week) return mondayOf(week);
  const weekday = weekdayOf(today);
  return weekday === 0 || weekday === 6 ? addDays(mondayOf(today), 7) : mondayOf(today);
}

/** Why a task that waits is on the list: `replies` (someone answered), `woke` (a snooze ended) or `follow_up` (its day has come). */
const followUpWhy = (task) => (task.new_reply ? 'replies' : task.snoozed ? 'woke' : 'follow_up');

export function kickoffMarkdown({ start, days, events, due, overdue, follow_ups: followUps, no_due_date: noDueDate, capacity }) {
  const lines = [`# Week of ${label(start)}`, ''];
  const section = (title, items, line) => {
    if (!items.length) return;
    lines.push(`## ${title}`, '', ...items.map(line), '');
  };
  const where = (task) => (task.client_name ? ` (${task.client_name}${task.project_name ? ` / ${task.project_name}` : ''})` : '');
  section('Over the week', days.filter((day) => day.working || day.events || day.due), (day) => `- ${label(day.day)}: ${day.events} ${day.events === 1 ? 'event' : 'events'}, ${day.due} due${day.overbooked ? `, overbooked (${day.message})` : ''}`);
  section('Meetings and events', events.filter((event) => !event.all_day).slice(0, 40), (event) => `- ${label(event.days[0])} ${event.start_local.slice(11)} ${event.title}`);
  section('Due this week', due, (task) => `- ${task.title}${where(task)}, due ${label(task.due_date)}`);
  section('Overdue', overdue, (task) => `- ${task.title}${where(task)}, ${label(scheduledDay(task))}`);
  section('Follow up', followUps, (task) => `- ${task.title}${where(task)}${task.hold_note ? `, waiting on ${task.hold_note}` : ''}`);
  section('Needs a due date', noDueDate, (task) => `- ${task.title}${where(task)}`);
  section('Overbooked', capacity.warnings, (warning) => `- ${warning.message}`);
  return lines.join('\n').trimEnd() + '\n';
}

/** The week's kickoff for the person in `deps`. `week` is any day in the week to look at (see `kickoffWeek`). */
export async function weekKickoff(deps, { week = null, now = Date.now() } = {}) {
  const settings = await loadPlanning(deps.store, deps.userId);
  const zone = planningZone(settings);
  const today = dayOf(now, zone);
  const start = kickoffWeek(today, week);
  const end = addDays(start, 6);
  // Nothing before today is ahead, so a week that has begun is looked at from today.
  const from = start < today ? today : start;
  const [open, scheduled, plans, calendar] = await Promise.all([
    deps.store.listTasks({ state: 'open', limit: 2000, activeClients: true, hidden: true }),
    capacityTasks(deps.store),
    deps.store.listPlans({ from: start, to: start, kind: 'week', userId: deps.userId ?? null }),
    calendarEvents(deps, { from: start, to: end }).catch((error) => ({ events: [], problems: [error.message], zone }))
  ]);
  const tasks = open.filter((task) => task.kind !== 'pr' && !task.vanished && !(task.show_on && task.show_on > end));
  const waiting = (task) => holdOf(task) === 'waiting';
  const byDay = (left, right) => scheduledDay(left).localeCompare(scheduledDay(right)) || left.id - right.id;

  const due = tasks.filter((task) => !waiting(task) && task.due_date && task.due_date >= from && task.due_date <= end).sort(byDay);
  const overdue = tasks.filter((task) => !waiting(task) && scheduledDay(task) && scheduledDay(task) < from).sort(byDay);
  const followUps = tasks.filter((task) => waiting(task) && (task.new_reply || (task.follow_up_on && task.follow_up_on <= end)))
    .map((task) => ({ ...task, why: followUpWhy(task) })).sort((left, right) => (left.follow_up_on || '').localeCompare(right.follow_up_on || '') || left.id - right.id);
  const stillWaiting = tasks.filter((task) => waiting(task) && !task.snoozed && !followUps.some((item) => item.id === task.id));
  // A plan or a focus on it says it matters this week; GitHub issues have no due date to give.
  const noDueDate = tasks.filter((task) => !waiting(task) && !task.due_date && task.source !== 'github'
    && ((task.planned_for && task.planned_for >= from && task.planned_for <= end) || task.state === 'active' || task.focus)).sort((left, right) => left.id - right.id);

  const off = await daysOff(deps, { from: start, to: addDays(end, 28) });
  const report = capacityReport({ tasks: scheduled, settings, today, from, to: end, off });
  const events = calendar.events || [];
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index)).map((day) => {
    const load = report.days.find((item) => item.day === day);
    return {
      day, working: settings.workdays.includes(weekdayOf(day)) && !off[day], holiday: off[day] ?? null, past: day < today,
      events: events.filter((event) => event.days.includes(day) && !event.free).length,
      due: tasks.filter((task) => task.due_date === day).length,
      planned_minutes: load?.planned_minutes ?? 0, capacity_minutes: load?.capacity_minutes ?? 0, overbooked: Boolean(load?.overbooked), message: load?.message ?? null
    };
  });
  const plan = plans.find((item) => item.status !== 'drafting') || null;
  const answer = {
    week: { start, end }, today, zone, days, events, problems: calendar.problems || [], due, overdue, follow_ups: followUps, waiting: stillWaiting,
    no_due_date: noDueDate, capacity: { warnings: report.warnings.filter((warning) => warning.week_start === start || warning.day >= from) }, plan: plan ? { id: plan.id, status: plan.status } : null
  };
  return { ...answer, markdown: kickoffMarkdown({ ...answer, start, end }) };
}
