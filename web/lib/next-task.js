// Today's next task card: which task it is, and the few words on it.
import { shortDay, timeAgo, today as todayDay } from './format.js';
import { addDays, scheduledDay } from './schedule.js';

/**
 * The task to start next, the rule of "Start next task" (the Apple app's `NextTask.pick`): of Today's lists, in the order given (overdue,
 * then today, then tomorrow, each as listed), the first that is not done, not a pull request, and whose agent is neither working nor waiting
 * for you.
 */
export function pickNextTask(...lists) {
  return lists.flat().find((task) => task.state !== 'done' && task.kind !== 'pr' && !['working', 'needs_you'].includes(task.thread_status)) ?? null;
}

/**
 * Whether Today features a task at all: on a working day something is due (or planned) today or tomorrow, on any other day today.
 * What is late does not count. `lateBefore` is the first day that is not late yet; `workdays` are Planning Settings' (0 is Sunday).
 */
export function hasFeaturedTask(tasks, { today, lateBefore = today, workdays = [1, 2, 3, 4, 5] }) {
  const last = workdays.includes(new Date(`${today}T12:00:00Z`).getUTCDay()) ? addDays(today, 1) : today;
  return tasks.some((task) => {
    const day = scheduledDay(task);
    return task.state !== 'done' && Boolean(day) && day >= lateBefore && day <= last;
  });
}

/** "Due today", "Due Dec 12": `{ text, late }` (late once the day has come), or null for a task with no due day. */
export function dueText(task, today = todayDay()) {
  const day = task.due_date;
  if (!day) return null;
  const word = day === today ? 'today' : day === addDays(today, 1) ? 'tomorrow' : day === addDays(today, -1) ? 'yesterday' : shortDay(day);
  return { text: `Due ${word}`, late: day <= today };
}

/** The first line with words in it, without Markdown marks, or null. */
export function firstPlainLine(text) {
  let fenced = false;
  for (const line of String(text ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const plain = line.replace(/<!--.*?-->/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, '').replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/[*_`]/g, '').trim();
    if (plain) return plain;
  }
  return null;
}

/** The card's one line of context: who replied last, when it was not you, else how the description begins, else nothing. */
export function contextLine(task, body, now = Date.now()) {
  if (task.last_comment_at && !task.last_comment_mine && task.last_comment_by) return `${task.last_comment_by} replied ${timeAgo(task.last_comment_at, now)}`;
  return firstPlainLine(body);
}
