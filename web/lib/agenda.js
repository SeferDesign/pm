// How Today lists a day: its tasks and its calendar events in one list, with what needs attention marked.
import { minutesOfLocal } from './plan.js';
import { scheduledDay } from './schedule.js';

/** A task you should look at first: pinned to your focus, or marked Urgent or High at its source. */
export const isImportant = (task) => Boolean(task.focus) || ['urgent', 'high'].includes(String(task.priority || '').toLowerCase());

/** Why an important task is: "Focus", "Urgent" or "High priority" (focus first, as it is yours). Null when it is not. */
export function importance(task) {
  if (task.focus) return 'Focus';
  const priority = String(task.priority || '').toLowerCase();
  return priority === 'urgent' ? 'Urgent' : priority === 'high' ? 'High priority' : null;
}

/** `overdue` for a task still open on a day that has passed (waiting and finished tasks are not late), else `important`, else null. */
export function urgencyOf(task, today) {
  if (task.state === 'done') return null;
  const day = scheduledDay(task);
  if (task.hold !== 'waiting' && ((task.due_date && task.due_date < today) || (day && day < today))) return 'overdue';
  return isImportant(task) ? 'important' : null;
}

/** Task ids to the time they are planned for on a day ("2026-12-14T09:30"): from the day's plan, whose blocks may hold several tasks. */
export function plannedTimes(plan) {
  const times = {};
  for (const block of plan?.blocks || []) {
    for (const id of new Set([block.task_id, ...(block.tasks || []).map((task) => task.id)])) {
      if (id && (!times[id] || block.start_local < times[id])) times[id] = block.start_local;
    }
  }
  return times;
}

/**
 * One day as a single list: [{ kind: 'event', event } | { kind: 'task', task, at }]. All-day events come first, then the tasks with
 * no time (what is late or important first, the rest as given), then everything with a time by the clock: timed events, and tasks
 * with a block in the day's plan (`times`, task id to "2026-12-14T09:30"), which is where they are interspersed.
 */
export function dayAgenda({ day, today = day, tasks = [], events = [], times = {} }) {
  const rows = [];
  events.forEach((event, order) => {
    const startsHere = event.start_local.slice(0, 10) === day;
    rows.push({ kind: 'event', event, group: event.all_day ? 0 : 2, minutes: event.all_day || !startsHere ? 0 : minutesOfLocal(event.start_local), tie: 0, order });
  });
  tasks.forEach((task, order) => {
    const at = times[task.id] && times[task.id].slice(0, 10) === day ? times[task.id] : null;
    const urgency = urgencyOf(task, today);
    rows.push({ kind: 'task', task, at, group: at ? 2 : 1, minutes: at ? minutesOfLocal(at) : 0, tie: 1, rank: urgency === 'overdue' ? 0 : urgency === 'important' ? 1 : 2, order });
  });
  rows.sort((left, right) => left.group - right.group || (left.group === 1 ? left.rank - right.rank : left.minutes - right.minutes || left.tie - right.tie) || left.order - right.order);
  return rows.map(({ kind, event, task, at }) => (kind === 'event' ? { kind, event } : { kind, task, at }));
}
