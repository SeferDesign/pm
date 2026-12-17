// Is a day (or week) booked with more work than the working day holds? One place answers it for every client (the web app,
// `pm`, the Apple app, the MCP server and the launcher), so they all say the same thing.
//
// What counts as planned: every open task that has a day (the one you planned it for, else its due date, as Upcoming lists it),
// each as a block as long as the planner would make it: the task's estimate (yours, else its source's), else the usual time
// for a task with none (60 minutes by default). A task that is already late counts against today.
// What the day holds: the working day minus fixed breaks and lunch, and never more than the most task time the planner puts in
// one day (6 hours by default). The calendar is not read: this is about what you have asked of the day, not who else wants it.
import { rankCandidates } from './candidates.js';
import { addDays, mondayOf, toMinutes, weekdayOf } from './time.js';

const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// How far past a day we look for another one with room.
const LOOK_AHEAD_DAYS = 28;

const isWorkday = (settings, day) => settings.workdays.includes(weekdayOf(day));
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** "9h", "6h 30m", "45m". */
export function durationLabel(minutes) {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** How much task time a working day holds: its hours minus breaks and lunch, but no more than the planner puts in a day. 0 on a day off. */
export function dayCapacityMinutes(settings, day) {
  if (!isWorkday(settings, day)) return 0;
  const open = (toMinutes(settings.work_end) ?? 0) - (toMinutes(settings.work_start) ?? 0);
  const breaks = settings.breaks.reduce((sum, item) => sum + Math.max((toMinutes(item.end) ?? 0) - (toMinutes(item.start) ?? 0), 0), 0);
  return Math.max(Math.min(open - breaks - (settings.lunch_minutes || 0), settings.max_focus_minutes), 0);
}

/** The length of the block the planner makes for a task. */
export const taskMinutes = (task, settings) => task.estimate_minutes ?? task.source_estimate_minutes ?? settings.default_task_minutes;

/** The day a task counts on: planned, else due. A late one counts today. Null when it has no day or is not open work. */
function loadDay(task, today) {
  if (task.state === 'done' || task.kind === 'pr') return null;
  const day = task.planned_for || task.due_date || null;
  if (!day) return null;
  return day < today ? today : day;
}

/** "Today", "Tomorrow", "Thursday" (inside the coming week), else "Dec 24". */
export function dayLabel(day, today) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day > today && day <= addDays(today, 6)) return dayNames[weekdayOf(day)];
  return `${monthNames[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
}

/** "This week", "Next week", else "The week of Dec 21". */
export function weekLabel(start, today) {
  const current = mondayOf(today);
  if (start === current) return 'This week';
  if (start === addDays(current, 7)) return 'Next week';
  return `The week of ${monthNames[Number(start.slice(5, 7)) - 1]} ${Number(start.slice(8, 10))}`;
}

/** The items in the order they would be pushed: the lowest-ranked first, and among equals the one with the furthest due date. */
function lowestFirst(items, ranked) {
  const score = new Map(ranked.map((task) => [task.id, task.score]));
  return [...items].sort((a, b) => (score.get(a.id) ?? 0) - (score.get(b.id) ?? 0) || String(b.due || '9').localeCompare(String(a.due || '9')) || b.id - a.id);
}

/**
 * The report for the days from `from` to `to`: each day's capacity and load, each week's, and the warnings (with what would move to fix
 * them). `tasks` are the open tasks with a day. `today` is the day it is now, in the planning zone.
 */
export function capacityReport({ tasks, settings, today, from = today, to = addDays(from, 27) }) {
  const first = from < today ? today : from;
  // Everything is worked out a month past the range, so a warning near its end can still say where its work would go.
  const horizon = addDays(to, LOOK_AHEAD_DAYS);
  const byDay = new Map();
  for (const task of tasks) {
    const day = loadDay(task, today);
    if (!day) continue;
    byDay.set(day, [...(byDay.get(day) || []), { ...task, minutes: taskMinutes(task, settings), late: Boolean((task.planned_for || task.due_date) < today) }]);
  }
  const dueByDay = new Map();
  for (const task of tasks) {
    if (task.state === 'done' || task.kind === 'pr' || !task.due_date) continue;
    dueByDay.set(task.due_date, (dueByDay.get(task.due_date) || 0) + 1);
  }
  const loadOf = (day) => (byDay.get(day) || []).reduce((sum, task) => sum + task.minutes, 0);
  const dueInWeek = (start) => Array.from({ length: 7 }, (_, index) => dueByDay.get(addDays(start, index)) || 0).reduce((sum, count) => sum + count, 0);

  /** The first working day after `after` (and not past the horizon) with room for `minutes` more, given what is already moved there. */
  const roomOn = (extra, minutes, after) => {
    for (let day = addDays(after, 1); day <= horizon; day = addDays(day, 1)) {
      const capacity = dayCapacityMinutes(settings, day);
      if (capacity && loadOf(day) + (extra.get(day) || 0) + minutes <= capacity) return day;
    }
    return null;
  };

  /** What to move, lowest-ranked first, until `over` minutes are gone: [{ task, to }]. */
  const movesFor = (items, over, after, ranking) => {
    const extra = new Map();
    const moves = [];
    let left = over;
    for (const task of lowestFirst(items, ranking)) {
      if (left <= 0) break;
      // A late task, or one with a due date, stays: the plan never goes past a due date.
      if (task.late) continue;
      const to = roomOn(extra, task.minutes, after);
      if (!to || (task.due_date && to > task.due_date)) continue;
      extra.set(to, (extra.get(to) || 0) + task.minutes);
      moves.push({ task_id: task.id, title: task.title, minutes: task.minutes, from: task.planned_for || task.due_date, to });
      left -= task.minutes;
    }
    return { moves, left: Math.max(left, 0) };
  };

  const days = [];
  for (let day = first; day <= to; day = addDays(day, 1)) {
    const items = byDay.get(day) || [];
    const capacity = dayCapacityMinutes(settings, day);
    const planned = loadOf(day);
    // A day off holds nothing, and nobody is warned about a due date that falls on a Saturday.
    const over = capacity ? Math.max(planned - capacity, 0) : 0;
    const start = mondayOf(day);
    const entry = {
      day, weekday: weekdayOf(day), working: capacity > 0, capacity_minutes: capacity, planned_minutes: planned, over_minutes: over,
      overbooked: over > 0, task_count: items.length, due_that_week: dueInWeek(start)
    };
    if (over) {
      // Only what was planned for the day itself can go to another day; the rest is due, or late.
      const ranked = rankCandidates(tasks, { days: [day], today, limit: 2000 });
      const { moves, left } = movesFor(items.filter((task) => task.planned_for === day), over, day, ranked);
      entry.moves = moves;
      entry.over_after_moves_minutes = left;
      entry.message = `${dayLabel(day, today)} has ${durationLabel(planned)} planned in a ${durationLabel(capacity)} day${entry.due_that_week ? `, and ${plural(entry.due_that_week, 'task')} ${entry.due_that_week === 1 ? 'is' : 'are'} due that week` : ''}.`;
      entry.suggestion = moves.length
        ? `Push ${plural(moves.length, 'task')} (${durationLabel(moves.reduce((sum, move) => sum + move.minutes, 0))}) to ${[...new Set(moves.map((move) => dayLabel(move.to, today)))].join(' and ')}.`
        : 'Nothing here can move: it is late or due that day.';
    }
    days.push(entry);
  }

  const weeks = [];
  for (let start = mondayOf(first); start <= to; start = addDays(start, 7)) {
    const weekDays = Array.from({ length: 7 }, (_, index) => addDays(start, index));
    // What is left of this week counts, not the days already gone.
    const live = weekDays.filter((day) => day >= today);
    const capacity = live.reduce((sum, day) => sum + dayCapacityMinutes(settings, day), 0);
    const items = weekDays.flatMap((day) => byDay.get(day) || []);
    const planned = items.reduce((sum, task) => sum + task.minutes, 0);
    const over = capacity ? Math.max(planned - capacity, 0) : 0;
    const entry = { start, end: addDays(start, 6), capacity_minutes: capacity, planned_minutes: planned, over_minutes: over, overbooked: over > 0, task_count: items.length, due_in_week: dueInWeek(start) };
    if (over) {
      const ranked = rankCandidates(tasks, { days: weekDays, today, limit: 2000 });
      const { moves, left } = movesFor(items.filter((task) => task.planned_for && weekDays.includes(task.planned_for)), over, addDays(start, 6), ranked);
      entry.moves = moves;
      entry.over_after_moves_minutes = left;
      entry.message = `${weekLabel(start, today)} has ${durationLabel(planned)} planned in ${durationLabel(capacity)} of working time${entry.due_in_week ? `, and ${plural(entry.due_in_week, 'task')} ${entry.due_in_week === 1 ? 'is' : 'are'} due` : ''}.`;
      entry.suggestion = moves.length
        ? `Push ${plural(moves.length, 'task')} (${durationLabel(moves.reduce((sum, move) => sum + move.minutes, 0))}) to ${[...new Set(moves.map((move) => dayLabel(move.to, today)))].join(' and ')}.`
        : 'Nothing here can move: it is late or due that week.';
    }
    weeks.push(entry);
  }

  // A week that is over only because of its days says nothing new; one that is over with every day within its limit does.
  const warnings = [
    ...days.filter((day) => day.overbooked).map((day) => ({ kind: 'day', day: day.day, week_start: mondayOf(day.day), message: day.message, suggestion: day.suggestion, planned_minutes: day.planned_minutes, capacity_minutes: day.capacity_minutes, over_minutes: day.over_minutes, due_that_week: day.due_that_week, moves: day.moves })),
    ...weeks.filter((week) => week.overbooked && !days.some((day) => day.overbooked && mondayOf(day.day) === week.start))
      .map((week) => ({ kind: 'week', day: week.start, week_start: week.start, message: week.message, suggestion: week.suggestion, planned_minutes: week.planned_minutes, capacity_minutes: week.capacity_minutes, over_minutes: week.over_minutes, due_that_week: week.due_in_week, moves: week.moves }))
  ].sort((a, b) => a.day.localeCompare(b.day));

  return { today, from: first, to, days, weeks, warnings };
}

/** The tasks the report needs: open, with a day, and not a paused client's (it is not being worked on, so it holds no time). */
export const capacityTasks = (store) => store.listTasks({ scheduled: true, state: 'open', limit: 2000, activeClients: true });

/**
 * Pushes the lowest-ranked work off an overbooked day (`scope` 'day') or week (`scope` 'week', `day` any day in it) to the next day with
 * room, by changing the day pm keeps for each task. Nothing changes at a source. Says what moved.
 */
export async function relieve({ store, settings, today, scope = 'day', day }) {
  const report = capacityReport({ tasks: await capacityTasks(store), settings, today, from: scope === 'week' ? mondayOf(day) : day, to: scope === 'week' ? addDays(mondayOf(day), 6) : day });
  const target = scope === 'week' ? report.weeks.find((week) => week.start === mondayOf(day)) : report.days.find((item) => item.day === day);
  if (!target?.overbooked) return { moved: [], scope, day, message: `${scope === 'week' ? weekLabel(mondayOf(day), today) : dayLabel(day, today)} is not overbooked, so nothing moved.` };
  if (!target.moves.length) return { moved: [], scope, day, message: target.suggestion };
  for (const move of target.moves) await store.updateTask(move.task_id, { planned_for: move.to });
  const minutes = target.moves.reduce((sum, move) => sum + move.minutes, 0);
  return {
    moved: target.moves, scope, day, remaining_over_minutes: target.over_after_moves_minutes,
    message: `Moved ${plural(target.moves.length, 'task')} (${durationLabel(minutes)}) to ${[...new Set(target.moves.map((move) => dayLabel(move.to, today)))].join(' and ')}${target.over_after_moves_minutes ? `, but ${scope === 'week' ? 'the week' : 'the day'} is still ${durationLabel(target.over_after_moves_minutes)} over` : ''}.`
  };
}
