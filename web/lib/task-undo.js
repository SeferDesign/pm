// What puts a task back as it was, as bodies for PATCH /tasks/:id. Shared by the status menu's Undo, the palette's, wrap-up's and drag and drop's.

/** A snooze as it was: its day, and its time when that is still ahead (the API refuses a past one). */
const snoozeAgain = (task, now) => ({ snooze: task.follow_up_on, ...(task.snoozed_until && Date.parse(task.snoozed_until) > now && { snooze_at: task.snoozed_until }) });

/** A Waiting or In review mark as it was. */
const holdAgain = (task) => (task.hold === 'waiting'
  ? { status: 'waiting', waiting_on: task.hold_note ?? null, follow_up_on: task.follow_up_on ?? null, ...(task.hold_since && { waiting_since: task.hold_since }) }
  : { status: task.hold });

/** The changes that give a task back the status it has now, after it was changed. */
export function statusBack(task, now = Date.now()) {
  if (task.state === 'done') return [{ status: task.outcome === 'not_planned' ? 'dropped' : 'done' }];
  const working = { status: task.state === 'active' ? 'in_progress' : 'open' };
  if (task.snoozed && task.follow_up_on) return [working, snoozeAgain(task, now)];
  return [task.hold ? holdAgain(task) : working];
}

/** The changes that take back a snooze put on the task as it is now. */
export function snoozeBack(task, now = Date.now()) {
  if (task.snoozed && task.follow_up_on) return [snoozeAgain(task, now)];
  // A source pm only reads takes no status, so there is only the wake.
  if (task.hold && task.source !== 'bitbucket') return [holdAgain(task)];
  return [{ snooze: null }];
}

/**
 * Planning a task for `day`, and taking that back: a snoozed task moves its snooze and a waiting one its follow-up day (those are
 * what they are scheduled by), any other its planned day. Null when it is there already.
 */
export function dayChange(task, day, now = Date.now()) {
  const field = task.hold === 'waiting' ? 'follow_up_on' : 'planned_for';
  if ((task[field] ?? null) === day) return null;
  if (field === 'follow_up_on' && task.snoozed && day) return { body: { snooze: day }, back: task.follow_up_on ? snoozeAgain(task, now) : { snooze: null } };
  return { body: { [field]: day }, back: { [field]: task[field] ?? null } };
}
