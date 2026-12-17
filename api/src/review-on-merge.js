// Moving a task to In Review once its pull request is merged. A project turns it on (`review_on_merge`), and it applies to a task that
// merges when done (a person merging by hand has already seen the pull request, and so has the task's own status). It happens where the
// merge is noticed: `pm agent` reports each T3 thread's pull request, and the report that first says "merged" is the moment.
//
// Only where the source has a status for it (Linear's "In Review", a ClickUp list's review status, a Jira transition): where it has
// none, nothing changes, since a mark only in pm would say nothing the pull request does not already.
import { stateForStatus, writers } from './writes.js';

const merged = (state) => String(state || '').toLowerCase() === 'merged';

/** Whether a thread's report is the first to say its pull request was merged, for a task this project moves to In Review. */
export function movesToReview({ task, project, previous, report }) {
  return Boolean(project?.review_on_merge && task?.auto_merge && task.kind !== 'pr' && task.state !== 'done'
    && merged(report?.pr_state) && !merged(previous?.pr_state) && writers[task.source]);
}

/**
 * Moves the task to In Review at its source. Resolves to the sentence saying what was done, or null when the source has no such status
 * (unless `markInPm`: then the mark is pm's alone, as the status menu makes it, since someone asked for the task to be In Review).
 */
export async function moveToReview({ task, store, writeAtSource, fetch, markInPm = false }) {
  const result = await writeAtSource(task, (token, credential) => writers[task.source](task, 'in_review', { token, credential, fetch }));
  if (result.pmOnly && !markInPm) return null;
  const status = result.pmOnly ? task.status : String(result.status).slice(0, 64);
  await store.updateTask(task.id, {
    ...(!result.pmOnly && { status, state: stateForStatus.in_progress }),
    hold: 'in_review', hold_status: status, hold_since: new Date().toISOString(), hold_note: null, follow_up_on: null
  });
  return result.message;
}
