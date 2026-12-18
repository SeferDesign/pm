import { dayOfLocal } from './plan.js';

const rank = { 'All day': 0, Continues: 1 };

/**
 * One day's column in the week calendar: the events that fall on `day`, all-day ones first, then those carried over from the day before,
 * then by start. Each carries `time`: its start ("09:30") on the day it begins, "All day" for an all-day event, and "Continues" on a later
 * day of one that runs past midnight.
 */
export function eventsOnDay(events, day) {
  return (events || [])
    .filter((event) => event.days.includes(day))
    .map((event) => ({ ...event, time: event.all_day ? 'All day' : dayOfLocal(event.start_local) === day ? event.start_local.slice(11, 16) : 'Continues' }))
    .sort((left, right) => (rank[left.time] ?? 2) - (rank[right.time] ?? 2) || left.time.localeCompare(right.time) || left.title.localeCompare(right.title));
}
