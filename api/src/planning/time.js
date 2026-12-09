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

/** The instant a day and a time of day (minutes) are, in the zone. A time that does not exist (inside the spring-forward gap) lands just before the gap. */
export function instantAt(day, minutes, timeZone) {
  const [year, month, date] = day.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, date, 0, minutes);
  let result = guess - offsetMs(new Date(guess), timeZone);
  const second = guess - offsetMs(new Date(result), timeZone);
  if (second !== result) result = second;
  return new Date(result);
}

/** "08:30" -> 510. Null for anything that is not a time. */
export function toMinutes(text) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(text ?? '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export const fromMinutes = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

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
