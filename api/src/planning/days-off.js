import { addDays, instantAt, toMinutes } from './time.js';

/** The days from `from` to `to` whose whole working day is covered by out of office, in one event or several: { day: title }. */
export function daysAway(events, { from, to, settings, zone }) {
  const opens = toMinutes(settings.work_start);
  const closes = toMinutes(settings.work_end);
  const days = {};
  if (opens === null || closes === null || closes <= opens) return days;
  const ordered = [...events].sort((left, right) => left.start - right.start);
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const end = instantAt(day, closes, zone).getTime();
    let covered = instantAt(day, opens, zone).getTime();
    let title = null;
    for (const event of ordered) {
      if (event.start > covered || event.end <= covered) continue;
      covered = event.end;
      title ||= event.title;
    }
    if (covered >= end) days[day] = title;
  }
  return days;
}
