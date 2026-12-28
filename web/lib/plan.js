// Small helpers for showing a plan. Times arrive as local text ("2026-12-09T09:30"), already in the planning time zone,
// so nothing here deals with zones.
import { addDays } from './schedule.js';

export const minutesOfLocal = (local) => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));
export const dayOfLocal = (local) => local.slice(0, 10);
export const toClock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const clockFormats = new Map();
/**
 * A time of day the way the reader's locale writes it, from "09:30" or "2026-12-09T09:30": "9:30 AM" (en-US), "9:30 am" (en-AU),
 * "09:30" (en-GB). A whole hour drops its minutes where the clock has am and pm ("9 AM"). `locale` is the person's (see
 * `useClock`); without one, the runtime's own.
 */
export function clock(text, locale) {
  const time = text.length > 5 ? text.slice(11, 16) : text;
  const [hours, minutes] = time.split(':').map(Number);
  const key = locale || '';
  if (!clockFormats.has(key)) {
    const options = { timeZone: 'UTC', hour: 'numeric' };
    clockFormats.set(key, { full: new Intl.DateTimeFormat(locale, { ...options, minute: '2-digit' }), hours: new Intl.DateTimeFormat(locale, options) });
  }
  const { full, hours: hoursOnly } = clockFormats.get(key);
  const date = new Date(Date.UTC(2000, 0, 1, hours, minutes));
  return (full.resolvedOptions().hour12 && !minutes ? hoursOnly : full).format(date).replace(/[\u202f\u00a0]/g, ' ');
}

/**
 * Times of day inside a sentence the server (or the AI) wrote, such as "it's already 21:47", in the reader's own format. Times already
 * written with am or pm, dates, and times with seconds are left alone.
 */
export function localizeTimes(text, locale) {
  if (typeof text !== 'string' || !text) return text;
  return text.replace(/(?<![\d:.T-])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])(?!\s?[ap]\.?m\b)/gi, (match, hours, minutes) => clock(`${hours.padStart(2, '0')}:${minutes}`, locale));
}

/** What a person types for a time ("8:50pm", "8:50 PM", "20:50", "8pm") as "HH:MM"; null if it is not one. */
export function parseClock(text) {
  const match = /^(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m?\.?$|^(\d{1,2}):([0-5]\d)$/i.exec(String(text).trim());
  if (!match) return null;
  let hours;
  let minutes;
  if (match[4] !== undefined) {
    hours = Number(match[4]);
    minutes = Number(match[5]);
    if (hours > 23) return null;
  } else {
    hours = Number(match[1]);
    minutes = Number(match[2] || 0);
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (match[3].toLowerCase() === 'p' ? 12 : 0);
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Wed, Dec 9". */
export function dayLabel(day) {
  const date = new Date(`${day}T12:00:00Z`);
  return `${weekdays[date.getUTCDay()]}, ${months[date.getUTCMonth()]} ${date.getUTCDate()}`;
}

/** What Today is called for a day: "Today", "Tomorrow", "Yesterday", else "Mon, Dec 15". */
export function pageTitle(day, today) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  return dayLabel(day);
}

/** The date shown beside a title that is a name for the day ("Today", "Tomorrow", "Yesterday"): "Mon, Dec 15". Null when the title is the date itself. */
export const pageTitleDate = (day, today) => (pageTitle(day, today) === dayLabel(day) ? null : dayLabel(day));

/** The blocks on the screen as the edits (new start time and length by block id) leave them. */
export function applyEdits(blocks, edits) {
  return blocks.filter((block) => !edits[block.id]?.removed).map((block) => {
    const edit = edits[block.id];
    if (!edit) return block;
    const day = dayOfLocal(block.start_local);
    const start = edit.start ?? block.start_local.slice(11, 16);
    const startMinutes = Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5));
    const minutes = edit.minutes ?? block.minutes;
    return { ...block, start_local: `${day}T${start}`, end_local: `${day}T${toClock(Math.min(startMinutes + minutes, 24 * 60 - 1))}`, minutes, pinned: edit.pinned ?? block.pinned };
  });
}

/** Dragging snaps to this many minutes. */
export const DRAG_STEP = 5;

/**
 * Where a block dragged by `deltaMinutes` lands: its start moved and snapped to `DRAG_STEP`, kept inside `from` to `to` (minutes into the
 * day) so its end stays in view.
 */
export function draggedStart(start, deltaMinutes, minutes, { from = 0, to = 24 * 60 } = {}) {
  const snapped = Math.round((start + deltaMinutes) / DRAG_STEP) * DRAG_STEP;
  return Math.min(Math.max(snapped, from), Math.max(to - minutes, from));
}

/** The shortest and longest a block can be made by dragging its edge (the minutes field allows the same). */
export const RESIZE_MIN = 5;
export const RESIZE_MAX = 480;

/**
 * A block of `minutes` starting at `start` (minutes into the day) with its top or bottom edge dragged `deltaMinutes`: the other edge stays
 * where it is, the dragged one snaps to `DRAG_STEP` and stays inside `from` to `to` and between `RESIZE_MIN` and `RESIZE_MAX` minutes long.
 * Gives `{ start, minutes }`.
 */
export function resizedBlock(start, minutes, edge, deltaMinutes, { from = 0, to = 24 * 60 } = {}) {
  const end = start + minutes;
  const snap = (value) => Math.round(value / DRAG_STEP) * DRAG_STEP;
  if (edge === 'top') {
    const at = Math.min(Math.max(snap(start + deltaMinutes), from, end - RESIZE_MAX), end - RESIZE_MIN);
    return { start: at, minutes: end - at };
  }
  const to_ = Math.max(Math.min(snap(end + deltaMinutes), to, start + RESIZE_MAX), start + RESIZE_MIN);
  return { start, minutes: to_ - start };
}

/**
 * How a block fares starting at `start` (minutes into its day): "blocked" if it would run past the end of the day (the one thing refused),
 * "overlap" if it sits on another of the day's `blocks`, "busy" if it is not wholly inside one of the day's `free` stretches (`{ start_local,
 * end_local }`: on a meeting, say, or outside working hours), else "ok". Overlap and busy are allowed: the screen only warns.
 */
export function placement(block, start, { blocks, free }) {
  const end = start + block.minutes;
  const day = dayOfLocal(block.start_local);
  const edge = (local) => (dayOfLocal(local) > day ? 24 * 60 : minutesOfLocal(local));
  if (end > 24 * 60) return 'blocked';
  if (blocks.some((other) => other.id !== block.id && dayOfLocal(other.start_local) === day && start < edge(other.end_local) && end > minutesOfLocal(other.start_local))) return 'overlap';
  return free.some((slot) => dayOfLocal(slot.start_local) === day && minutesOfLocal(slot.start_local) <= start && edge(slot.end_local) >= end) ? 'ok' : 'busy';
}

/** From this hour (local time) on, the planner opens on tomorrow rather than today. */
export const PLAN_TOMORROW_FROM_HOUR = 14;

/**
 * The day the planner opens on when none is chosen: today, or tomorrow from 2pm, since by then the day is mostly spent.
 * `timeZone` is the one the person plans in (the runtime's own without one).
 */
export function planningDay(now = new Date(), timeZone) {
  const day = now.toLocaleDateString('en-CA', { timeZone });
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now));
  return hour >= PLAN_TOMORROW_FROM_HOUR ? addDays(day, 1) : day;
}

export const previous = (day, kind) => addDays(day, kind === 'week' ? -7 : -1);
export const following = (day, kind) => addDays(day, kind === 'week' ? 7 : 1);

/**
 * Puts items that overlap in time side by side. Each item is `{ top, bottom }` (where it is drawn, in any unit); the result
 * gives each one a `lane` and the number of `lanes` in its group of overlapping items, so it can be drawn
 * `lane / lanes` of the way across at `1 / lanes` of the width. Items that only touch do not share a group.
 */
export function layoutLanes(items) {
  const order = items.map((item, index) => ({ item, index })).sort((a, b) => a.item.top - b.item.top || b.item.bottom - a.item.bottom || a.index - b.index);
  const placed = new Array(items.length);
  let group = [];
  let groupEnd = -Infinity;
  const finish = () => { const lanes = Math.max(...group.map((entry) => placed[entry.index].lane)) + 1; for (const entry of group) placed[entry.index].lanes = lanes; group = []; };
  for (const entry of order) {
    if (group.length && entry.item.top >= groupEnd) { finish(); groupEnd = -Infinity; }
    const laneEnds = group.reduce((ends, member) => { ends[placed[member.index].lane] = Math.max(ends[placed[member.index].lane] ?? -Infinity, member.item.bottom); return ends; }, []);
    let lane = laneEnds.findIndex((end) => end <= entry.item.top);
    if (lane < 0) lane = laneEnds.length;
    placed[entry.index] = { lane, lanes: 1 };
    group.push(entry);
    groupEnd = Math.max(groupEnd, entry.item.bottom);
  }
  if (group.length) finish();
  return placed;
}

/**
 * A day of a plan against its room: `{ planned, capacity, free }` in minutes. Capacity is the working day less what is booked in it (busy
 * events you have not ignored, and the lunch the plan keeps), and `free` what the planned blocks leave of that (negative when over).
 */
export function dayCapacity(day, blocks, { work_start: start = '09:00', work_end: end = '17:00' } = {}) {
  const minutes = (clockText) => Number(clockText.slice(0, 2)) * 60 + Number(clockText.slice(3, 5));
  const from = minutes(start);
  const to = minutes(end);
  const edge = (local) => (dayOfLocal(local) > day.day ? to : dayOfLocal(local) < day.day ? from : Math.min(Math.max(minutesOfLocal(local), from), to));
  const busy = [...(day.events || []).filter((event) => event.busy && !event.free && !event.ignored && !event.all_day), ...(day.lunch ? [day.lunch] : [])]
    .map((event) => [edge(event.start_local), edge(event.end_local)]).sort((left, right) => left[0] - right[0]);
  let booked = 0;
  let reached = from;
  for (const [a, b] of busy) {
    if (b > reached) { booked += b - Math.max(a, reached); reached = b; }
  }
  const capacity = Math.max(to - from - booked, 0);
  const planned = blocks.filter((block) => dayOfLocal(block.start_local) === day.day).reduce((sum, block) => sum + block.minutes, 0);
  return { planned, capacity, free: capacity - planned };
}

/**
 * What a week's Unplanned tray offers: what did not fit first (`deferred`, with why), then what else can be added. Each is
 * `{ key, title, color, minutes, reason, body }`; `body` is what the add endpoint takes, or null when that cannot be added again.
 */
export function unplanned(plan, blocks) {
  const byProject = plan.by === 'project';
  const planned = new Set(blocks.flatMap((block) => [block.task_id, ...(block.tasks || []).map((task) => task.id)]));
  const offered = byProject
    ? (plan.projects || []).filter((project) => project.open !== 0).map((project) => ({ key: project.key, title: project.title, client: project.client, project: project.project, color: project.client_color, minutes: null, reason: null, body: project.key.startsWith('p') ? { project_id: Number(project.key.slice(1)) } : { client_id: Number(project.key.slice(1)) } }))
    : plan.candidates.filter((task) => !planned.has(task.id)).map((task) => ({ key: `t${task.id}`, taskId: task.id, title: task.title, color: task.client_color, minutes: task.estimate ?? null, reason: null, body: { task_id: task.id } }));
  const late = [];
  for (const item of plan.deferred) {
    const task = plan.candidates.find((candidate) => candidate.id === item.task_id);
    const at = offered.findIndex((entry) => (byProject ? task && entry.client === task.client && entry.project === task.project : entry.taskId === item.task_id));
    const entry = at >= 0 ? offered.splice(at, 1)[0] : { key: `d${item.task_id}`, title: item.title || task?.title || 'A task', color: task?.client_color ?? null, minutes: task?.estimate ?? null, body: null };
    late.push({ ...entry, reason: item.reason });
  }
  return [...late, ...offered];
}
