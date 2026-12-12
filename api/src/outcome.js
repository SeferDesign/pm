// How a finished task ended. Every source folds "completed" and "closed as not planned" into the one state `done`, so the
// difference is read from the status the source gave it: Linear's "Canceled", Jira's "Won't Do", GitHub's `not_planned`
// (what pm stores when it closes an issue that way). A task that simply left the list (closed elsewhere, or no longer yours)
// keeps its last status and counts as completed.

/** Matches the statuses that mean "not planned". The same pattern runs in JavaScript and in MySQL's REGEXP (case-insensitive in both). */
export const notPlannedPattern = "won.?t|cancel|not.?planned|reject|declin|invalid|duplicate";

const notPlanned = new RegExp(notPlannedPattern, 'i');

/** `completed` or `not_planned` for a finished task, `null` for one still open. */
export function outcomeOf(state, status) {
  if (state !== 'done') return null;
  return notPlanned.test(String(status || '')) ? 'not_planned' : 'completed';
}

/**
 * The status pm keeps after changing a task at its source. Dropping a ClickUp task moves it to the same closed status as
 * finishing it, so when what the source answered would not read as "not planned", pm says so itself.
 */
export function keptStatus(requested, sourceStatus) {
  const status = String(sourceStatus).slice(0, 64);
  return requested === 'dropped' && outcomeOf('done', status) !== 'not_planned' ? 'not_planned' : status;
}
