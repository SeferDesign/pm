// "In review" and "Waiting" (with the client, or on anyone else): two things a task can be besides open, in progress and done.
// pm keeps them itself so they mean the same everywhere, and maps each to the source's own status where it has a fitting one
// (Linear's "In Review", a ClickUp "Waiting on client", a Jira "In Review" transition). Where it has none (GitHub has no statuses;
// a list with no such status), the task is marked in pm only: nothing at the source changes.
//
// The mark is pm's `hold` (with who it is waiting on and a follow-up day). It lasts until the task is changed some other way, here
// or at the source: a task whose source status no longer matches the one it was marked with has been moved on, so the mark goes.
// A task whose source status already reads as one of them (someone else moved it to "Waiting on client") shows as that too.

export const holdKinds = ['in_review', 'waiting'];

// What a status name says. Waiting is checked first: "Waiting for review" is waiting.
const waitingPattern = /waiting|with client|\bclient\b|on hold|\bhold\b|blocked|pending/i;
const reviewPattern = /review|\bqa\b|approval/i;

/** `waiting`, `in_review` or null for a source status's name. */
export function holdOfStatus(status) {
  const text = String(status ?? '');
  if (waitingPattern.test(text)) return 'waiting';
  if (reviewPattern.test(text)) return 'in_review';
  return null;
}

/** Whether a status name is the kind of status `hold` asks for. */
export const statusFits = (status, hold) => (hold === 'waiting' ? waitingPattern : reviewPattern).test(String(status ?? '')) && (hold === 'waiting' || !waitingPattern.test(String(status ?? '')));

/** A task's hold: pm's own mark, else what its source status says. Finished tasks have none. */
export function holdOf(row) {
  if (row.state === 'done') return null;
  return row.hold || holdOfStatus(row.status);
}

/** The day a task counts for in schedules: a waiting task's is its follow-up day (none when it has none), any other's is planned, else due. */
export const scheduledDay = (task) => (task.hold === 'waiting' ? task.follow_up_on || null : task.planned_for || task.due_date || null);

/**
 * Whether a task needs you now (the "Needs My Attention" view): open and in review, or overdue (the day it is planned for or due has
 * passed). A waiting task is not overdue: it is on someone else, and its follow-up day is its own.
 */
export const needsAttention = (task, today) => {
  if (task.state === 'done') return false;
  if (task.hold === 'in_review') return true;
  const day = task.hold === 'waiting' ? null : scheduledDay(task);
  return Boolean(day) && day < today;
};

/** What clears a mark: set on a task whenever it is changed some other way. */
export const clearedHold = { hold: null, hold_status: null, hold_note: null, hold_since: null, follow_up_on: null };
