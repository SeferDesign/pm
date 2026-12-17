/**
 * The Waiting-on sweep (Sweep Follow-ups): every task waiting on someone whose follow-up day has come, one at a time. What you do with
 * each is counted for the one-line recap at the end. The Apple app's `WaitingSweep` does the same, with the same words.
 */
import { addDays } from './schedule.js';

/** What can happen to a task, in the order the recap lists them. */
export const outcomes = ['nudged', 'snoozed', 'resolved', 'dropped', 'skipped'];

/** The days from a task's follow-up day to `today`: positive once it has passed. */
export const daysOver = (task, today) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${task.follow_up_on}T12:00:00Z`)) / 86_400_000);

/**
 * The waiting tasks whose follow-up day is `today` or earlier, the longest overdue first. A snooze waits on nobody, a task with no follow-up
 * day has none to come, and a finished task is not waiting.
 */
export function dueFollowUps(tasks, today) {
  return (tasks || [])
    .filter((task) => task.hold === 'waiting' && !task.snoozed && task.state !== 'done' && Boolean(task.follow_up_on) && task.follow_up_on <= today)
    .sort((left, right) => left.follow_up_on.localeCompare(right.follow_up_on) || left.id - right.id);
}

/** The earliest follow-up day still ahead among the waiting tasks, or null. */
export function nextFollowUp(tasks, today) {
  const days = (tasks || []).filter((task) => task.hold === 'waiting' && !task.snoozed && task.state !== 'done' && task.follow_up_on > today).map((task) => task.follow_up_on).sort();
  return days[0] ?? null;
}

/** A new follow-up day after a nudge: three days on, as Wait again does. */
export const defaultFollowUp = (today) => addDays(today, 3);

/** "Swept 5 follow-ups: 2 nudged, 1 snoozed, 1 resolved, 1 skipped." Nothing done at all says so. */
export function sweepRecap(counts) {
  const total = outcomes.reduce((sum, key) => sum + (counts?.[key] || 0), 0);
  if (!total) return 'No follow-ups were due.';
  const parts = outcomes.filter((key) => counts[key]).map((key) => `${counts[key]} ${key}`);
  return `Swept ${total} ${total === 1 ? 'follow-up' : 'follow-ups'}: ${parts.join(', ')}.`;
}
