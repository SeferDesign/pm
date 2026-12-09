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

/**
 * The free slots of one day, as { start, end } in ms. `busy` are calendar events ({ start, end } in ms): each is
 * widened by the buffer so work does not run right up to a meeting. Today starts at the next quarter hour after `now`.
 * Slots shorter than the shortest worthwhile block are dropped.
 */
export function freeSlots(day, settings, busy, timeZone, { now = null } = {}) {
  if (!settings.workdays.includes(weekdayOf(day))) return [];
  const open = instantAt(day, toMinutes(settings.work_start), timeZone).getTime();
  const close = instantAt(day, toMinutes(settings.work_end), timeZone).getTime();
  const bufferMs = settings.buffer_minutes * 60_000;
  const blocked = [
    ...settings.breaks.map((item) => ({ start: instantAt(day, toMinutes(item.start), timeZone).getTime(), end: instantAt(day, toMinutes(item.end), timeZone).getTime() })),
    ...busy.map((item) => ({ start: item.start - bufferMs, end: item.end + bufferMs }))
  ];
  let from = open;
  if (now !== null && now > open) from = Math.ceil(now / QUARTER) * QUARTER;
  return subtract(from, close, blocked).filter((slot) => slot.end - slot.start >= settings.min_block_minutes * 60_000);
}

/** Slots for each day of a range: [{ day, slots }]. */
export function freeSlotsByDay(days, settings, busy, timeZone, options) {
  return days.map((day) => {
    const dayStart = instantAt(day, 0, timeZone).getTime();
    const dayEnd = instantAt(addDays(day, 1), 0, timeZone).getTime();
    const todays = busy.filter((item) => item.end > dayStart && item.start < dayEnd);
    return { day, slots: freeSlots(day, settings, todays, timeZone, options) };
  });
}

export const slotMinutes = (slot) => Math.round((slot.end - slot.start) / 60_000);

/** Minutes into the day, for drawing. */
export const minutesInDay = (instant, timeZone) => minutesOf(instant, timeZone);
