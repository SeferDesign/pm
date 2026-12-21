// Work started outside pm: a T3 thread that no task follows, on a branch that names one. `pm agent` lists such threads with their branches
// (POST /v1/threads/adopt); this finds the task each belongs to, by the names pm gives branches (branchFor in launch.js). Nothing is guessed
// from a thread's title, and a branch that could be several tasks is left alone.
import { branchFor } from './launch.js';

/** The part of a branch that names a task whatever the task is later renamed to: `CU-86bd8_`, `eng-123-`, `pm-12-`, `42-`. */
function identifier(task) {
  if (task.source === 'clickup') return `CU-${task.external_id}_`;
  if (task.source === 'linear' || task.source === 'jira' || task.source === 'pm') return `${String(task.external_id).toLowerCase()}-`;
  if (task.source === 'github') return `${String(task.external_id).split('#').pop()}-`;
  return `pm-${task.id}-`;
}

/**
 * The open task a branch belongs to, or null. A branch pm would make for a task, to the letter, is that task's. Otherwise the branch starts
 * with a task's identifier (the task was renamed since). ClickUp, Linear, Jira and pm's own identifiers are unique. A GitHub issue's is a
 * number that every repository uses, so such a task counts only when it is in one of `projectIds` (the projects whose folder the thread is
 * in), and only when exactly one is.
 */
export function taskForBranch(branch, tasks, { projectIds = [] } = {}) {
  const lower = String(branch ?? '').trim().toLowerCase();
  if (!lower) return null;
  const candidates = tasks.filter((task) => task.kind !== 'pr' && task.state !== 'done' && (task.source !== 'github' || projectIds.includes(task.project_id)));
  const exact = candidates.filter((task) => branchFor(task).toLowerCase() === lower);
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  const named = candidates.filter((task) => lower.startsWith(identifier(task).toLowerCase()));
  return named.length === 1 ? named[0] : null;
}
