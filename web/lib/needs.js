// Needs Me's list beside the card (wide screens): what a row says, and which item is selected.
import { formatDate } from './format.js';

/** What is wrong with the task's pull request, in a few words. */
function prProblem(pr) {
  if (pr?.checks === 'failing') return 'CI failing';
  if (pr?.review === 'changes_requested') return 'Changes requested';
  return pr?.mergeable === 'conflicting' ? 'Merge conflict' : null;
}

/** A row's two lines, as the Apple app's `NeedsMeLine` says them: `{ title, detail, danger }`. An agent's question leads, with its task under it. */
export function needsLine(item) {
  const line = (title, detail = null, danger = false) => ({ title, detail: detail || null, danger });
  if (item.kind === 'review_request') return line(item.request.title, `${item.request.repo}#${item.request.number}${item.request.author ? ` by ${item.request.author}` : ''}`);
  if (item.kind === 'mention') return line(item.mention.title, item.mention.by ? `From ${item.mention.by}` : item.mention.ref);
  if (item.kind === 'email') return line(item.email.subject, item.email.from_name);
  const { task, question } = item;
  if (question?.title) return line(question.title, task.title);
  const problem = prProblem(task.pr_status);
  if (problem) return line(task.title, problem, true);
  if (task.pr_status?.review === 'approved') return line(task.title, 'Approved, ready to merge');
  if (item.section === 'assigned' && task.assigned_by) return line(task.title, `From ${task.assigned_by}`);
  if (item.section === 'overdue' && task.due_date) return line(task.title, `Due ${formatDate(task.due_date)}`, true);
  return line(task.title, task.project_name || task.client_name);
}

/** The selected item: the one with `key`, else (it has gone) whatever now stands where it was, at `index`. */
export function selectedItem(items, key, index = 0) {
  return items.find((item) => item.key === key) ?? items[Math.min(Math.max(index, 0), items.length - 1)] ?? null;
}

/** The key `by` steps from `key` (↑ and ↓ stop at the ends). */
export function steppedKey(items, key, by) {
  const at = items.findIndex((item) => item.key === key);
  return items[Math.min(Math.max(at + by, 0), items.length - 1)]?.key ?? null;
}

/** What is selected once `key` is decided: the one after it, else the one before. */
export function keyAfter(items, key) {
  const at = items.findIndex((item) => item.key === key);
  return (items[at + 1] ?? items[at - 1])?.key ?? null;
}
