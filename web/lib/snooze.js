// The times a snooze offers (SDC-255): in an hour, this evening, tomorrow morning… and a date and time to pick. A snooze is a moment
// (`snooze_at`) with the day it falls on where the person is (`snooze`), so the API needs no timezone: the person's clock is read here.
import { addDays, nextMonday } from './schedule.js';

const zoneName = () => process.env.NEXT_PUBLIC_TIMEZONE || undefined;

/** The hour tomorrow morning, next week and the weekend start at, and when "this evening" is. */
export const morningHour = 9;
export const eveningHour = 18;

/** What the clock reads at `date` in `zone`: its day, the hour and minute, and the weekday (0 for Sunday). */
export function wall(date, zone = zoneName()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' })
    .formatToParts(date).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday) };
}

/** The moment the clock in `zone` reads `hour:minute` on `day` (found by correcting a guess by the zone's offset, so it holds across a clock change). */
export function momentAt(day, hour, minute = 0, zone = zoneName()) {
  const [year, month, date] = day.split('-').map(Number);
  const wanted = Date.UTC(year, month - 1, date, hour, minute);
  let guess = wanted;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const shown = wall(new Date(guess), zone);
    const [y, m, d] = shown.day.split('-').map(Number);
    guess += wanted - Date.UTC(y, m - 1, d, shown.hour, shown.minute);
  }
  return new Date(guess);
}

/** A moment from a `datetime-local` field's value ("2026-12-20T18:30"), read as the clock in `zone`. Null when it is not one. */
export function momentOfInput(value, zone = zoneName()) {
  const found = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String(value || ''));
  return found ? momentAt(found[1], Number(found[2]), Number(found[3]), zone) : null;
}

/** The value a `datetime-local` field takes for a moment: "2026-12-20T18:30" on the clock in `zone`. */
export function inputOfMoment(date, zone = zoneName()) {
  const shown = wall(date, zone);
  return `${shown.day}T${String(shown.hour).padStart(2, '0')}:${String(shown.minute).padStart(2, '0')}`;
}

const roundUp = (date) => new Date(Math.ceil(date.getTime() / 300_000) * 300_000);

/** "6:00 PM" for a moment today, "Sat, 9:00 AM" for another day. */
export function momentNote(date, now = new Date(), zone = zoneName()) {
  const same = wall(date, zone).day === wall(now, zone).day;
  return new Intl.DateTimeFormat('en-US', { timeZone: zone, ...(same ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit' }).format(date);
}

/**
 * What a snooze menu offers at `now`: each `{ key, label, at }` (`at` is a Date). In an hour; later today (three hours, while it is still today);
 * this evening at six (when it is at least an hour and a half away); tomorrow morning at nine; this weekend (Saturday at nine, Monday to Thursday); and next
 * week (Monday at nine, unless that is tomorrow).
 */
export function snoozeChoices(now = new Date(), zone = zoneName()) {
  const here = wall(now, zone);
  const choices = [{ key: 'hour', label: 'In 1 hour', at: roundUp(new Date(now.getTime() + 3_600_000)) }];
  const later = roundUp(new Date(now.getTime() + 3 * 3_600_000));
  if (wall(later, zone).day === here.day) choices.push({ key: 'later', label: 'Later today', at: later });
  const evening = momentAt(here.day, eveningHour, 0, zone);
  if (evening.getTime() - now.getTime() >= 5_400_000) choices.push({ key: 'evening', label: 'This evening', at: evening });
  const tomorrow = addDays(here.day, 1);
  choices.push({ key: 'tomorrow', label: 'Tomorrow morning', at: momentAt(tomorrow, morningHour, 0, zone) });
  const weekday = (here.weekday + 6) % 7;
  if (weekday <= 3) choices.push({ key: 'weekend', label: 'This weekend', at: momentAt(addDays(here.day, 5 - weekday), morningHour, 0, zone) });
  const monday = nextMonday(here.day);
  if (monday !== tomorrow) choices.push({ key: 'week', label: 'Next week', at: momentAt(monday, morningHour, 0, zone) });
  return choices;
}

/** What the API takes for a snooze until a moment: its day where the person is, and the moment. */
export const snoozeUntil = (date, zone = zoneName()) => ({ day: wall(date, zone).day, at: date.toISOString() });
