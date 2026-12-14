// Today's combined view: the day's tasks and its plan side by side. The same rules as the Apple app's `CombinedDay.swift`.
import { dayAgenda } from './agenda.js';
import { minutesOfLocal } from './plan.js';

/** Whether a day has a plan worth showing this way: made (not still being drafted) and with blocks on `day`. */
export const isPlanned = (plan, day) => Boolean(plan) && plan.status !== 'drafting' && (plan.blocks || []).some((block) => block.start_local.slice(0, 10) === day);

/** The ids of the tasks a block is for, in order: its own task, then the ones a project block covers. */
export const blockTaskIds = (block) => [...new Set([block.task_id, ...(block.tasks || []).map((task) => task.id)].filter((id) => id != null))];

/**
 * What a block's cell says: whose time it is, "Client - Project" (the tasks beside it no longer say). A block for tasks of several projects, or
 * one with no task in the list, says its own title (a plan by project already titles its blocks that way).
 */
export function blockLabel(block, tasks) {
  const [first] = tasks;
  if (!first) return block.title;
  const parts = [first.client_name, first.project_name].filter(Boolean);
  const same = tasks.every((task) => task.client_name === first.client_name && task.project_name === first.project_name);
  return same && parts.length ? parts.join(' - ') : block.title;
}

/**
 * The day as rows: `{ kind: 'event', event }` across both columns, `{ kind: 'task', task }` for a task with no block (left column only),
 * `{ kind: 'lunch', lunch }` for the lunch the plan assumed (across both columns), and `{ kind: 'slot', block, tasks }` for a block (right) beside the tasks it is for (left). All-day events come first, then the tasks
 * that have no block (late and important first, as on Today), then by the clock the timed events and the blocks; a task is beside the
 * first block that holds it, and an event at the time of a block comes first.
 */
export function combinedRows({ day, today = day, tasks = [], events = [], blocks = [], lunch = null }) {
  const dayBlocks = blocks.filter((block) => block.start_local.slice(0, 10) === day)
    .map((block, order) => ({ block, order })).sort((left, right) => left.block.start_local.localeCompare(right.block.start_local) || left.order - right.order).map(({ block }) => block);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const claimed = new Set();
  const slots = dayBlocks.map((block) => {
    const mine = blockTaskIds(block).filter((id) => !claimed.has(id) && byId.has(id)).map((id) => byId.get(id));
    mine.forEach((task) => claimed.add(task.id));
    return { kind: 'slot', block, tasks: mine };
  });
  const dayEvents = events.filter((event) => event.days.includes(day));
  const top = dayAgenda({ day, today, tasks: tasks.filter((task) => !claimed.has(task.id)), events: dayEvents.filter((event) => event.all_day) })
    .map((row) => (row.kind === 'event' ? row : { kind: 'task', task: row.task }));
  const minutesOf = (event) => (event.start_local.slice(0, 10) === day ? minutesOfLocal(event.start_local) : 0);
  const timed = [
    ...dayEvents.filter((event) => !event.all_day).map((event) => ({ row: { kind: 'event', event }, minutes: minutesOf(event), tie: 0 })),
    ...(lunch ? [{ row: { kind: 'lunch', lunch }, minutes: minutesOfLocal(lunch.start_local), tie: 1 }] : []),
    ...slots.map((row) => ({ row, minutes: minutesOfLocal(row.block.start_local), tie: 2 }))
  ].map((item, order) => ({ ...item, order }));
  timed.sort((left, right) => left.minutes - right.minutes || left.tie - right.tie || left.order - right.order);
  return [...top, ...timed.map(({ row }) => row)];
}
