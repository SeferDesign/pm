// Days are "YYYY-MM-DD" strings throughout (never moments), so there is no timezone to get wrong once "today" is known.

const parse = (day) => new Date(`${day}T12:00:00Z`);

export function addDays(day, count) {
  const date = parse(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** 0 for Monday … 6 for Sunday. */
const weekdayIndex = (day) => (parse(day).getUTCDay() + 6) % 7;

/** The next Monday after `day` (a Monday gives the following one). */
export const nextMonday = (day) => addDays(day, 7 - weekdayIndex(day));

/** The day a task is scheduled for: the day you planned it, else its due date. A waiting task's day is its follow-up day (none when it has none). */
export const scheduledDay = (task) => (task.hold === 'waiting' ? task.follow_up_on || null : task.planned_for || task.due_date || null);

export const bucketLabels = {
  overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', week: 'Later this week', nextWeek: 'Next week', later: 'Later'
};

/** Groups scheduled tasks (or anything with a day: `dayOf` says which) into Overdue, Today, Tomorrow, the rest of this week, next week and later (weeks start on Monday). Days before `late` are overdue; from there to today is Today. */
export function bucketTasks(tasks, today, dayOf = scheduledDay, late = today) {
  const tomorrow = addDays(today, 1);
  const endOfWeek = addDays(today, 6 - weekdayIndex(today));
  const endOfNextWeek = addDays(endOfWeek, 7);
  const buckets = { overdue: [], today: [], tomorrow: [], week: [], nextWeek: [], later: [] };
  for (const task of tasks) {
    const day = dayOf(task);
    if (!day) continue;
    const bucket = day < late ? 'overdue' : day <= today ? 'today' : day === tomorrow ? 'tomorrow' : day <= endOfWeek ? 'week' : day <= endOfNextWeek ? 'nextWeek' : 'later';
    buckets[bucket].push(task);
  }
  for (const list of Object.values(buckets)) list.sort((left, right) => dayOf(left).localeCompare(dayOf(right)));
  return buckets;
}

const weekdayName = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/**
 * Upcoming's groups, in order: overdue, today, tomorrow, each day of the week after by name, next week, later. `[{ key, title, day, items }]`,
 * `day` only on a group that is one day (today on), which takes a dropped task and a new one.
 */
export function upcomingGroups(tasks, today, dayOf = scheduledDay, late = today) {
  const days = [1, 2, 3, 4, 5, 6, 7].map((step) => addDays(today, step));
  const endOfNextWeek = addDays(today, 13 - weekdayIndex(today));
  const groups = [
    { key: 'overdue', title: bucketLabels.overdue, day: null },
    { key: 'today', title: bucketLabels.today, day: today },
    ...days.map((day, index) => ({ key: index ? day : 'tomorrow', title: index ? weekdayName(day) : bucketLabels.tomorrow, day })),
    { key: 'nextWeek', title: bucketLabels.nextWeek, day: null },
    { key: 'later', title: bucketLabels.later, day: null }
  ].map((group) => ({ ...group, items: [] }));
  const find = (day) => (day < late ? groups[0] : day <= today ? groups[1] : groups.find((group) => group.day === day) || groups.at(day <= endOfNextWeek ? -2 : -1));
  for (const item of [...tasks].filter(dayOf).sort((left, right) => dayOf(left).localeCompare(dayOf(right)))) find(dayOf(item)).items.push(item);
  return groups;
}

/** The Monday of the week a day is in. */
export const mondayOf = (day) => addDays(day, -weekdayIndex(day));

/** "2026-12" for a day. */
export const monthOf = (day) => day.slice(0, 7);

/** The month `count` months from `month` ("2026-12"), as "YYYY-MM". */
export function addMonths(month, count) {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/** The Sunday on or before a day: calendar grids start their weeks there (plans and the lists below still count weeks from Monday). */
export const sundayOf = (day) => addDays(day, -parse(day).getUTCDay());

/** Every day the month's calendar shows, as weeks of seven (Sunday first): whole weeks, so the first and last may spill into the next month. */
export function monthWeeks(month) {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const weeks = [];
  for (let start = sundayOf(first); start <= last; start = addDays(start, 7)) weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)));
  return weeks;
}

/** Scheduled tasks by the day they are scheduled for: { "2026-12-10": [task, …] }. */
export function tasksByDay(tasks) {
  const days = {};
  for (const task of tasks) {
    const day = scheduledDay(task)?.slice(0, 10);
    if (day) (days[day] ||= []).push(task);
  }
  return days;
}

/** What Upcoming shows: everything (the default), only tasks, or only calendar events. */
export const showOptions = [['all', 'All'], ['tasks', 'Tasks'], ['events', 'Events']];

/** `all`, `tasks` or `events` from the address; anything else is `all`. */
export const showOf = (value) => (value === 'tasks' || value === 'events' ? value : 'all');

/** Calendar events by each day they fall on: { "2026-12-10": [event, …] } (an event more than a day long is under each). */
export function eventsByDay(events) {
  const days = {};
  for (const event of events) for (const day of event.days) (days[day] ||= []).push(event);
  return days;
}

/** How far back and ahead (days) the list view looks for calendar events. */
export const EVENT_DAYS_AHEAD = 90;

/** The day an event is listed under: the first of its days that is not past (one still going on today is today's), else its first. */
/**
 * Whether a timed event has already ended, on the day it is listed under: only on today itself (`now` is local text, "2026-12-14T09:30").
 * An all-day event lasts the whole day, and one that runs past midnight is not over until its end.
 */
export const eventEnded = (event, day, now) => Boolean(now) && !event.all_day && day === now.slice(0, 10) && event.end_local <= now;

export const listedDay = (event, today) => event.days.find((day) => day >= today) ?? event.days[0];
