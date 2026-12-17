// A client's retainer: hours a period (a week, a month or a quarter) it has paid for, against the time logged for it in Biz and not
// yet archived on an invoice. Biz keeps the time; pm only reads it and says how it stands: hours used, the share of the retainer, and
// whether that is ahead of, on or behind how far through the period it is, with where it ends if the pace holds.
import { addDays, weekdayOf, mondayOf } from './planning/time.js';

export const retainerPeriods = ['weekly', 'monthly', 'quarterly'];
export const defaultRetainerPeriod = 'monthly';
// Within this share of the retainer (10 points) of where it should be, the pace is on track.
const TOLERANCE = 0.1;

const pad = (value) => String(value).padStart(2, '0');

/** The first and last day of the period that holds `today`. */
export function periodOf(period, today) {
  const [year, month] = today.split('-').map(Number);
  if (period === 'weekly') {
    const start = mondayOf(today);
    return { start, end: addDays(start, 6) };
  }
  const firstMonth = period === 'quarterly' ? Math.floor((month - 1) / 3) * 3 + 1 : month;
  const lastMonth = period === 'quarterly' ? firstMonth + 2 : month;
  const lastDay = new Date(Date.UTC(year, lastMonth, 0)).getUTCDate();
  return { start: `${year}-${pad(firstMonth)}-01`, end: `${year}-${pad(lastMonth)}-${pad(lastDay)}` };
}

/** How many of the days from `start` to `end` count: the working days (`workdays`, 0 for Sunday), or every day when none is left. */
function countDays(start, end, workdays) {
  let working = 0;
  let all = 0;
  for (let day = start; day <= end; day = addDays(day, 1)) {
    all += 1;
    if (workdays.includes(weekdayOf(day))) working += 1;
  }
  return working || all;
}

export const hours = (minutes) => `${Math.round(minutes / 6) / 10}h`.replace(/\.0h$/, 'h');

/**
 * How a retainer stands. `usedMinutes` is the unarchived time logged in the period so far; `today` is the day it is now. The share of
 * the period gone is counted in working days (today included), since that is when the hours are worked.
 */
export function retainerPace({ retainerHours, period, usedMinutes, today, workdays = [1, 2, 3, 4, 5] }) {
  const { start, end } = periodOf(period, today);
  const total = countDays(start, end, workdays);
  const elapsed = Math.min(Math.max(countDays(start, today < end ? today : end, workdays), 0), total);
  const retainerMinutes = Math.round(Number(retainerHours) * 60);
  const elapsedShare = total ? elapsed / total : 0;
  const used = Math.max(Math.round(usedMinutes), 0);
  const expected = Math.round(retainerMinutes * elapsedShare);
  const projected = elapsedShare > 0 ? Math.round(used / elapsedShare) : used;
  const usedShare = retainerMinutes ? used / retainerMinutes : 0;
  const gap = usedShare - elapsedShare;
  const pace = Math.abs(gap) <= TOLERANCE ? 'on_track' : gap > 0 ? 'ahead' : 'behind';
  const word = { on_track: 'On track', ahead: 'Ahead of pace', behind: 'Behind pace' }[pace];
  const outcome = projected > retainerMinutes ? `heading for ${hours(projected)}, ${hours(projected - retainerMinutes)} over the ${hours(retainerMinutes)} retainer` : `heading for ${hours(projected)} of ${hours(retainerMinutes)}`;
  return {
    period_start: start, period_end: end, retainer_minutes: retainerMinutes, used_minutes: used, remaining_minutes: Math.max(retainerMinutes - used, 0),
    percent: Math.round(usedShare * 100), elapsed_percent: Math.round(elapsedShare * 100), expected_minutes: expected, projected_minutes: projected,
    pace, over: used > retainerMinutes,
    message: `${word}: ${hours(used)} used of ${hours(retainerMinutes)} (${Math.round(usedShare * 100)}%) with ${Math.round(elapsedShare * 100)}% of the ${period === 'weekly' ? 'week' : period === 'quarterly' ? 'quarter' : 'month'} gone, ${outcome}.`
  };
}
