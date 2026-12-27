// Dates and times for planning. A "day" is "YYYY-MM-DD" and a time of day is minutes since midnight, both in the
// planning time zone (TZ, unless the settings name another); only the moments that go to Google or the screen are real
// instants. Doing it through Intl keeps daylight saving right without a date library.

const formatters = new Map();
function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }));
  }
  return formatters.get(timeZone);
}

function parts(date, timeZone) {
  const found = Object.fromEntries(formatter(timeZone).formatToParts(date).filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
  return found;
}

/** How far ahead of UTC the zone is at this instant, in ms. */
export function offsetMs(date, timeZone) {
  const p = parts(date, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

/** "2026-12-09" for an instant, as the calendar says it in the zone. */
export function dayOf(instant, timeZone) {
  const p = parts(new Date(instant), timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** Minutes since local midnight for an instant. */
export function minutesOf(instant, timeZone) {
  const p = parts(new Date(instant), timeZone);
  return p.hour * 60 + p.minute;
}

/** From this hour a day that has passed is late. */
export const overdueHour = 6;

/**
 * The first day that is not late yet, for someone whose day is `today`: days before it are overdue. That is `today`, or the day before
 * until `overdueHour`. A `today` that is not the zone's (a chosen day) is taken as it is.
 */
export function lateBefore(today, now, zone) {
  if (today !== dayOf(now, zone) || minutesOf(now, zone) >= overdueHour * 60) return today;
  return new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** The instant a day and a time of day (minutes) are, in the zone. A time that does not exist (inside the spring-forward gap) lands just before the gap. */
export function instantAt(day, minutes, timeZone) {
  const [year, month, date] = day.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, date, 0, minutes);
  let result = guess - offsetMs(new Date(guess), timeZone);
  const second = guess - offsetMs(new Date(result), timeZone);
  if (second !== result) result = second;
  return new Date(result);
}

/**
 * A time of day as minutes since midnight, in any way a person writes it: "08:30", "20:50", "8:50pm", "8:50 PM", "8pm".
 * Null for anything that is not a time. (Stored times are always "HH:MM"; this is what lets every client take the other forms.)
 */
export function toMinutes(text) {
  const match = /^(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m?\.?$|^(\d{1,2}):([0-5]\d)$/i.exec(String(text ?? '').trim());
  if (!match) return null;
  if (match[4] !== undefined) return Number(match[4]) <= 23 ? Number(match[4]) * 60 + Number(match[5]) : null;
  const hours = Number(match[1]);
  if (hours < 1 || hours > 12) return null;
  return ((hours % 12) + (match[3].toLowerCase() === 'p' ? 12 : 0)) * 60 + Number(match[2] || 0);
}

export const fromMinutes = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** A time of day as the stored "HH:MM", whatever way it was written; null if it is not a time. */
export function canonicalTime(text) {
  const minutes = toMinutes(text);
  return minutes === null ? null : fromMinutes(minutes);
}

/** The language a request asks for ("en-AU"), from its Accept-Language header; "en-US" when there is none that works. */
export function localeOf(header) {
  for (const part of String(header || '').split(',')) {
    const tag = part.split(';')[0].trim();
    if (!tag || tag === '*') continue;
    try {
      return Intl.getCanonicalLocales(tag)[0];
    } catch {
      // try the next one
    }
  }
  return 'en-US';
}

/**
 * Times of day written into a sentence ("it's already 21:47", "free until 14:30") in the reader's own format ("9:47 PM"). Text the AI
 * wrote is read this way, since it follows the 24-hour times it was given. Dates and times with seconds are left alone.
 */
export function localizeTimes(text, locale = 'en-US') {
  if (typeof text !== 'string' || !text) return text;
  return text.replace(/(?<![\d:.T-])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])(?!\s?[ap]\.?m\b)/gi, (match, hours, minutes) => clockLabel(Number(hours) * 60 + Number(minutes), locale));
}

const clockFormats = new Map();
/**
 * A time of day the way the locale writes it: "8:50 PM" for en-US, "8:50 pm" for en-AU, "20:50" for en-GB. A whole hour drops
 * its minutes where the clock has am and pm ("9 AM"). `value` is minutes since midnight or any text `toMinutes` reads.
 */
export function clockLabel(value, locale = 'en-US') {
  const minutes = typeof value === 'number' ? value : toMinutes(value);
  if (minutes === null) return String(value);
  const key = locale;
  if (!clockFormats.has(key)) {
    const options = { timeZone: 'UTC', hour: 'numeric' };
    clockFormats.set(key, {
      full: new Intl.DateTimeFormat(locale, { ...options, minute: '2-digit' }),
      hours: new Intl.DateTimeFormat(locale, options)
    });
  }
  const { full, hours } = clockFormats.get(key);
  const date = new Date(Date.UTC(2000, 0, 1, 0, minutes));
  return (full.resolvedOptions().hour12 && minutes % 60 === 0 ? hours : full).format(date).replace(/[\u202f\u00a0]/g, ' ');
}

export function addDays(day, count) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** 0 for Sunday … 6 for Saturday. */
export const weekdayOf = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();

/** The Monday of the week a day is in. */
export const mondayOf = (day) => addDays(day, -((weekdayOf(day) + 6) % 7));

export const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && !Number.isNaN(new Date(`${value}T12:00:00Z`).getTime());

/** "2026-12-09T14:30" (local, no offset) in the zone -> an instant; null if it is not that shape. */
export function parseLocal(text, timeZone) {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(String(text ?? ''));
  return match && isDay(match[1]) ? instantAt(match[1], Number(match[2]) * 60 + Number(match[3]), timeZone) : null;
}

/** An instant as "2026-12-09T14:30" in the zone. */
export function formatLocal(instant, timeZone) {
  return `${dayOf(instant, timeZone)}T${fromMinutes(minutesOf(instant, timeZone))}`;
}
