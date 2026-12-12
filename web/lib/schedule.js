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

/** The day a task is scheduled for: the day you planned it, else its due date. */
export const scheduledDay = (task) => task.planned_for || task.due_date || null;

export const bucketLabels = {
  overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', week: 'Later this week', nextWeek: 'Next week', later: 'Later'
};

/** Groups scheduled tasks into Overdue, Today, Tomorrow, the rest of this week, next week and later (weeks start on Monday). */
export function bucketTasks(tasks, today) {
  const tomorrow = addDays(today, 1);
  const endOfWeek = addDays(today, 6 - weekdayIndex(today));
  const endOfNextWeek = addDays(endOfWeek, 7);
  const buckets = { overdue: [], today: [], tomorrow: [], week: [], nextWeek: [], later: [] };
  for (const task of tasks) {
    const day = scheduledDay(task);
    if (!day) continue;
    const bucket = day < today ? 'overdue' : day === today ? 'today' : day === tomorrow ? 'tomorrow' : day <= endOfWeek ? 'week' : day <= endOfNextWeek ? 'nextWeek' : 'later';
    buckets[bucket].push(task);
  }
  for (const list of Object.values(buckets)) list.sort((left, right) => scheduledDay(left).localeCompare(scheduledDay(right)));
  return buckets;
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

/** Every day the month's calendar shows, as weeks of seven (Monday first): whole weeks, so the first and last may spill into the next month. */
export function monthWeeks(month) {
  const first = `${month}-01`;
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const weeks = [];
  for (let start = mondayOf(first); start <= last; start = addDays(start, 7)) weeks.push(Array.from({ length: 7 }, (_, index) => addDays(start, index)));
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
