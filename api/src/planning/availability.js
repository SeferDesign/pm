// What time you have: the working day, minus fixed breaks, minus everything on your calendars (with room around it).
import { addDays, instantAt, minutesOf, toMinutes, weekdayOf } from './time.js';

const QUARTER = 15 * 60_000;

/** Merges overlapping or touching [start, end) intervals (in ms), sorted. */
export function mergeIntervals(intervals) {
  const sorted = intervals.filter((item) => item.end > item.start).map((item) => ({ start: item.start, end: item.end })).sort((a, b) => a.start - b.start);
  const merged = [];
  for (const item of sorted) {
    const last = merged.at(-1);
    if (last && item.start <= last.end) last.end = Math.max(last.end, item.end);
    else merged.push(item);
  }
  return merged;
}

/** The gaps of [from, to) not covered by `busy`. */
function subtract(from, to, busy) {
  const gaps = [];
  let cursor = from;
  for (const item of mergeIntervals(busy)) {
    if (item.end <= cursor) continue;
    if (item.start >= to) break;
    if (item.start > cursor) gaps.push({ start: cursor, end: Math.min(item.start, to) });
    cursor = Math.max(cursor, item.end);
  }
  if (cursor < to) gaps.push({ start: cursor, end: to });
  return gaps;
}

/** Whether an event is lunch: "lunch" anywhere in its name. */
export const isLunch = (title) => /lunch/i.test(String(title || ''));

/**
 * Where lunch goes when the day has none: `want` ms inside [from, to) (the lunch window), in the gap of `gaps` that
 * keeps it closest to the middle of the window. Null when no gap in the window is long enough.
 */
function placeLunch(gaps, from, to, want) {
  const ideal = (from + to) / 2;
  let best = null;
  for (const gap of gaps) {
    const a = Math.max(gap.start, from);
    const b = Math.min(gap.end, to);
    if (b - a < want) continue;
    const start = Math.min(Math.max(ideal, a), b - want);
    const distance = Math.abs(start - ideal);
    if (!best || distance < best.distance) best = { start, end: start + want, distance };
  }
  return best && { start: best.start, end: best.end };
}

/**
 * One day's time: { slots, lunch }. `slots` are the free slots, as { start, end } in ms. `busy` are calendar events
 * ({ start, end } in ms): each is widened by the buffer so work does not run right up to a meeting. Today starts at the
 * next quarter hour after `now`. Slots shorter than the shortest worthwhile block are dropped. When the day has no lunch
 * (`hasLunch` false) and lunch is on, `lunch` is the stretch kept clear for it and is not part of the slots.
 */
export function dayTime(day, settings, busy, timeZone, { now = null, hasLunch = false } = {}) {
  if (!settings.workdays.includes(weekdayOf(day))) return { slots: [], lunch: null };
  const open = instantAt(day, toMinutes(settings.work_start), timeZone).getTime();
  const close = instantAt(day, toMinutes(settings.work_end), timeZone).getTime();
  const bufferMs = settings.buffer_minutes * 60_000;
  const blocked = [
    ...settings.breaks.map((item) => ({ start: instantAt(day, toMinutes(item.start), timeZone).getTime(), end: instantAt(day, toMinutes(item.end), timeZone).getTime() })),
    ...busy.map((item) => ({ start: item.start - bufferMs, end: item.end + bufferMs }))
  ];
  let from = open;
  if (now !== null && now > open) from = Math.ceil(now / QUARTER) * QUARTER;
  let lunch = null;
  if (settings.lunch_minutes > 0 && !hasLunch) {
    lunch = placeLunch(subtract(from, close, blocked), instantAt(day, toMinutes(settings.lunch_start), timeZone).getTime(), instantAt(day, toMinutes(settings.lunch_end), timeZone).getTime(), settings.lunch_minutes * 60_000);
    if (lunch) blocked.push(lunch);
  }
  return { slots: subtract(from, close, blocked).filter((slot) => slot.end - slot.start >= settings.min_block_minutes * 60_000), lunch };
}

/** The free slots of one day (see `dayTime`). */
export const freeSlots = (day, settings, busy, timeZone, options) => dayTime(day, settings, busy, timeZone, options).slots;

/**
 * The time of each day of a range: [{ day, slots, lunch }]. `options.hasLunch(day)` says whether a day already has a
 * lunch event of its own.
 */
export function freeSlotsByDay(days, settings, busy, timeZone, { hasLunch = () => false, ...options } = {}) {
  return days.map((day) => {
    const dayStart = instantAt(day, 0, timeZone).getTime();
    const dayEnd = instantAt(addDays(day, 1), 0, timeZone).getTime();
    const todays = busy.filter((item) => item.end > dayStart && item.start < dayEnd);
    return { day, ...dayTime(day, settings, todays, timeZone, { ...options, hasLunch: hasLunch(day) }) };
  });
}

export const slotMinutes = (slot) => Math.round((slot.end - slot.start) / 60_000);

/** Minutes into the day, for drawing. */
export const minutesInDay = (instant, timeZone) => minutesOf(instant, timeZone);
