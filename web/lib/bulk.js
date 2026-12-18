// Bulk actions on a list of tasks (SDC-232): which tasks an action applies to, what it asks of the API, how a mixed answer reads and how
// to take it back. The API does the work (`POST /v1/tasks/batch`); the Apple app does the same with its own copy of these rules.
import { canChangePriority, canChangeStatus, canMoveProject, plural, shownState } from './format.js';

/** Whether each action applies to a task. The API refuses the rest one by one, so a list never offers it what cannot work. */
const applies = {
  plan: (task) => task.state !== 'done',
  snooze: (task) => task.state !== 'done',
  focus: (task) => task.state !== 'done',
  priority: (task) => task.state !== 'done' && canChangePriority(task),
  waiting: (task) => task.state !== 'done' && task.kind !== 'pr' && canChangeStatus(task),
  move: (task) => task.state !== 'done' && canMoveProject(task),
  done: (task) => task.state !== 'done' && task.kind !== 'pr' && canChangeStatus(task)
};

/** The tasks of `tasks` an action applies to. */
export const eligible = (action, tasks) => tasks.filter(applies[action]);

/** What the toast says went well, by action. */
const verbs = { plan: 'Planned', snooze: 'Snoozed', focus: 'Focused', priority: 'Set the priority of', waiting: 'Marked waiting', move: 'Moved', done: 'Marked done' };

/** The line a finished batch ends in: all of it, or how much and which tasks the API (or their source) refused and why. */
export function batchSummary(action, answer, tasks, { focus = true, plan = null } = {}) {
  const said = action === 'focus' && !focus ? 'Removed focus from' : action === 'plan' && plan === null ? 'Cleared the plan of' : verbs[action];
  const title = (id) => tasks.find((task) => task.id === id)?.title || `Task ${id}`;
  if (!answer.failed) return { ok: true, text: `${said} ${plural(answer.succeeded, 'task')}` };
  const failures = answer.results.filter((result) => !result.ok).map((result) => `${title(result.id)}: ${result.error}`);
  const shown = failures.slice(0, 3).join('\n');
  return {
    ok: false,
    text: answer.succeeded ? `${said} ${answer.succeeded} of ${plural(answer.total, 'task')}` : `Could not change ${plural(answer.total, 'task')}`,
    detail: failures.length > 3 ? `${shown}\nand ${failures.length - 3} more` : shown
  };
}

/** The ids of the tasks that were changed, from the API's answer. */
export const changedIds = (answer) => answer.results.filter((result) => result.ok).map((result) => result.id);

/** The status that puts a done task back as it was shown. */
const statusBefore = (task) => ({ open: 'open', active: 'in_progress', done: 'done', dropped: 'dropped' }[shownState(task)]);

/** Groups of tasks that share one value of `key(task)`: [[value, ids]]. */
function grouped(tasks, key) {
  const groups = new Map();
  for (const task of tasks) groups.set(key(task), [...(groups.get(key(task)) || []), task.id]);
  return [...groups];
}

/**
 * The batches that put tasks back as they were, for the ones an action changed (`tasks` as they stood before it), or null for an action
 * that cannot be taken back (waiting, a move and a priority are written at the source). A snooze takes back to awake, or to the day it was already
 * snoozed until; a task that was waiting before it was snoozed is left as it is (the snooze had already replaced what it waited on).
 */
export function undoBatches(action, tasks) {
  if (action === 'plan') return grouped(tasks, (task) => task.planned_for ?? null).map(([planned_for, ids]) => ({ ids, action: 'plan', planned_for }));
  if (action === 'snooze') {
    const restorable = tasks.filter((task) => task.snoozed || !task.hold);
    // One that was asleep until a time goes back to that time, if it has not passed.
    const back = (task) => (task.snoozed ? `${task.follow_up_on}|${task.snoozed_until && Date.parse(task.snoozed_until) > Date.now() ? task.snoozed_until : ''}` : '');
    return grouped(restorable, back).map(([key, ids]) => {
      const [snooze, at] = key ? key.split('|') : [null, ''];
      return { ids, action: 'snooze', snooze, ...(at && { snooze_at: at }) };
    });
  }
  if (action === 'focus') return grouped(tasks, (task) => Boolean(task.focus)).map(([focus, ids]) => ({ ids, action: 'focus', focus }));
  if (action === 'done') return grouped(tasks, statusBefore).map(([status, ids]) => ({ ids, action: 'status', status }));
  return null;
}
