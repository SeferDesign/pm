// Today's combined view: the day's tasks and its plan side by side. The same rules as the Apple app's `CombinedDay.swift`.
import { dayAgenda } from './agenda.js';
import { minutesOfLocal, toClock } from './plan.js';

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
 * The project a block is time for: the one its tasks share. Nothing when they have none or span several projects (the cell then keeps
 * its link to the block's own task).
 */
export function blockProjectId(tasks) {
  const [first] = tasks;
  if (!first?.project_id) return null;
  return tasks.every((task) => task.project_id === first.project_id) ? first.project_id : null;
}

/**
 * The day as rows: `{ kind: 'event', event }` across both columns, `{ kind: 'task', task }` for a task with no block (left column only),
 * `{ kind: 'free', free }` for a stretch of the working day with nothing in it (across both columns, as long as it is, not drawn to scale),
 * `{ kind: 'lunch', lunch }` for the lunch the plan assumed (across both columns), and `{ kind: 'slot', block, tasks }` for a block (right) beside the tasks it is for (left). All-day events come first, then the tasks
 * that have no block (late and important first, as on Today), then by the clock the timed events and the blocks; a task is beside the
 * first block that holds it, and an event at the time of a block comes first.
 */
export function combinedRows({ day, today = day, tasks = [], events = [], blocks = [], lunch = null, free = [] }) {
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
    ...slots.map((row) => ({ row, minutes: minutesOfLocal(row.block.start_local), tie: 2 })),
    ...free.map((span) => ({ row: { kind: 'free', free: span }, minutes: minutesOfLocal(span.start_local), tie: 3 }))
  ].map((item, order) => ({ ...item, order }));
  timed.sort((left, right) => left.minutes - right.minutes || left.tie - right.tie || left.order - right.order);
  return [...top, ...timed.map(({ row }) => row)];
}

/**
 * The stretches of the working day (`workStart` to `workEnd`, "HH:MM") with nothing in them: not an event that blocks time (a Free one, and an all-day
 * one, do not), not a block of the plan, not the lunch it kept clear. Only gaps of `shortest` minutes or more; on today `after` (minutes since
 * midnight, now) leaves out what is already over. As `{ start_local, end_local }`.
 */
export function freeSpans({ day, workStart, workEnd, events = [], blocks = [], lunch = null, after = 0, shortest = 15 }) {
  const range = (start, end) => [start.slice(0, 10) < day ? 0 : minutesOfLocal(start), end.slice(0, 10) > day ? 24 * 60 : minutesOfLocal(end)];
  const taken = [
    ...events.filter((event) => !event.all_day && !event.free && event.days.includes(day)).map((event) => range(event.start_local, event.end_local)),
    ...blocks.filter((block) => block.start_local.slice(0, 10) === day).map((block) => range(block.start_local, block.end_local)),
    ...(lunch ? [range(lunch.start_local, lunch.end_local)] : [])
  ].sort((left, right) => left[0] - right[0]);
  const end = Number(workEnd.slice(0, 2)) * 60 + Number(workEnd.slice(3, 5));
  let cursor = Math.max(Number(workStart.slice(0, 2)) * 60 + Number(workStart.slice(3, 5)), after);
  const spans = [];
  const close = (upTo) => { if (upTo - cursor >= shortest) spans.push({ start_local: `${day}T${toClock(cursor)}`, end_local: `${day}T${toClock(upTo)}` }); };
  for (const [from, to] of taken) {
    if (from >= end) break;
    close(Math.min(from, end));
    cursor = Math.max(cursor, to);
  }
  close(end);
  return spans;
}
