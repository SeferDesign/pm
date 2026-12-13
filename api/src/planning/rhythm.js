// A client's rhythm: the weekdays (and, if wanted, the half of the day) its work is planned on, such as Tuesdays and Thursday
// mornings. Stored on the client as [{ day: 2 }, { day: 4, part: 'morning' }] (day 0 is Sunday); no list means any day.
import { instantAt, weekdayOf } from './time.js';

export const rhythmParts = ['morning', 'afternoon'];
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Morning is before noon, afternoon is from noon on.
const NOON = 12 * 60;

const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };

/**
 * Checks a rhythm from a request and returns it in its stored shape: one entry per weekday, in week order. Each entry is a weekday
 * (0 to 6) or a { day, part } with part 'morning' or 'afternoon' (left out for the whole day). Empty or null clears it.
 */
export function normalizeRhythm(value) {
  if (value === null || value === undefined || value === '') return null;
  if (!Array.isArray(value)) fail('rhythm has to be a list of weekdays, like [{ "day": 2 }, { "day": 4, "part": "morning" }]');
  const byDay = new Map();
  for (const item of value) {
    const day = Number(typeof item === 'object' && item !== null ? item.day : item);
    const part = typeof item === 'object' && item !== null && item.part ? String(item.part) : null;
    if (!Number.isInteger(day) || day < 0 || day > 6) fail('A rhythm day has to be a weekday from 0 (Sunday) to 6 (Saturday)');
    if (part && !rhythmParts.includes(part)) fail(`A rhythm part has to be ${rhythmParts.join(' or ')}`);
    // Mentioning a day twice (morning and afternoon, say) means the whole day.
    byDay.set(day, byDay.has(day) && byDay.get(day).part !== part ? { day, part: null } : { day, part });
  }
  const list = [...byDay.values()].sort((a, b) => a.day - b.day).map(({ day, part }) => (part ? { day, part } : { day }));
  return list.length ? list : null;
}

/** The rhythm entry for a day ("2026-12-10"), or null when work for this client is not planned on it. */
export const rhythmEntry = (rhythm, day) => (rhythm?.length ? rhythm.find((item) => item.day === weekdayOf(day)) ?? null : null);

/** "Tuesdays and Thursday mornings": the rhythm in words (also what the AI is told). Empty text for no rhythm. */
export function describeRhythm(rhythm) {
  if (!rhythm?.length) return '';
  const phrases = rhythm.map((item) => `${dayNames[item.day]}${item.part ? ` ${item.part}s` : 's'}`);
  return phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')} and ${phrases.at(-1)}` : phrases[0];
}

/** The window of a day a part covers, in ms: before noon, or from noon on. null for the whole day. */
export function partWindow(part, day, zone) {
  if (!part) return null;
  const noon = instantAt(day, NOON, zone).getTime();
  return part === 'morning' ? { start: -Infinity, end: noon } : { start: noon, end: Infinity };
}

/** Whether a free slot lies wholly inside a window (null: any). */
export const slotInWindow = (slot, window) => !window || (slot.start >= window.start && slot.end <= window.end);

/** The moment that splits a day into morning and afternoon, in ms. */
export const noonOf = (day, zone) => instantAt(day, NOON, zone).getTime();
