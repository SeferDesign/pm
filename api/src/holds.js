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
 * Why an open task needs you now, besides what an agent or a pull request says (see attention.js): `woke` (a snooze that has ended),
 * `replies` (waiting, and someone has answered), `follow_up` (waiting, and its follow-up
 * day has come), `overdue` (its planned or due day has passed; a waiting task is on someone else, so its follow-up day is its own) or
 * `in_review`. Null for anything else. Overdue comes before in review: a late task in review is late.
 */
export function attentionOf(task, today, now = Date.now(), lateBefore = today) {
  if (task.state === 'done') return null;
  // A reply to what it waits on (a newer comment from someone else) comes before its follow-up day.
  // A snooze has no reply to wait for: when its day comes it says so (`woke`), and until then it needs nothing.
  if (task.hold === 'waiting' && task.snoozed) return snoozeEnded(task, today, now) ? 'woke' : null;
  if (task.hold === 'waiting') return task.new_reply ? 'replies' : task.follow_up_on && task.follow_up_on <= today ? 'follow_up' : null;
  const day = scheduledDay(task);
  if (day && day < lateBefore) return 'overdue';
  return task.hold === 'in_review' ? 'in_review' : null;
}

/**
 * Whether a task is set aside until its follow-up day: waiting (or snoozed), with that day still ahead and nobody having answered.
 * Needs Me leaves it out whatever else it is (an assigned task, a pull request to fix, an agent waiting on you) and brings it back on the day.
 */
export const setAside = (task, today, now = Date.now()) => {
  if (task.state === 'done' || task.hold !== 'waiting' || !task.follow_up_on || task.new_reply) return false;
  return task.snoozed && task.snoozed_until ? Date.parse(task.snoozed_until) > now : task.follow_up_on > today;
};

/** Whether a snooze has ended: its moment has come (a snooze with a time), or its day has (one without). */
export const snoozeEnded = (task, today, now = Date.now()) => (task.snoozed_until ? Date.parse(task.snoozed_until) <= now : Boolean(task.follow_up_on) && task.follow_up_on <= today);

/** What clears a mark: set on a task whenever it is changed some other way. */
export const clearedHold = { hold: null, hold_status: null, hold_note: null, hold_since: null, follow_up_on: null, snoozed: false, snoozed_until: null };
