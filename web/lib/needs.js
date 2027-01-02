// Needs Me's list beside the card (wide screens): what a row says, and which item is selected.
import { formatDate } from './format.js';
import { runLine, runWarnings } from './overnight.js';

/** What is wrong with the task's pull request, in a few words. */
function prProblem(pr) {
  if (pr?.checks === 'failing') return 'CI failing';
  if (pr?.review === 'changes_requested') return 'Changes requested';
  return pr?.mergeable === 'conflicting' ? 'Merge conflict' : null;
}

/** Why an item is listed, where the task itself does not say it, by the section it came from. */
const why = { responses: 'Agent responded', work_left: 'Agent work not saved', woke: 'Snooze ended', follow_up: 'Follow up', in_review: 'In review' };

/** What an AI review of the task's pull request came to: "AI review: 2 to fix" or "AI review passed". */
const reviewResult = (item) => {
  if (item.section !== 'ai_review' || !item.result?.text) return null;
  return item.result.text === 'Passed' ? 'AI review passed' : `AI review: ${item.result.text}`;
};

/** A row's two lines, as the Apple app's `NeedsMeLine` says them: `{ title, detail, danger }`. An agent's question leads, with its task under it. */
export function needsLine(item) {
  const line = (title, detail = null, danger = false) => ({ title, detail: detail || null, danger });
  if (item.kind === 'review_request') return line(item.request.title, `${item.request.repo}#${item.request.number}${item.request.author ? ` by ${item.request.author}` : ''}`);
  if (item.kind === 'mention') return line(item.mention.title, item.mention.by ? `From ${item.mention.by}` : item.mention.ref);
  if (item.kind === 'email') return line(item.email.subject, item.email.from_name);
  const { task, question } = item;
  if (item.overnight) return line(task.title, runWarnings(item.overnight)[0]?.replace(/\.$/, '') ?? runLine(item.overnight), item.overnight.status === 'failed');
  if (question?.title) return line(question.title, task.title);
  if (task.email_reply) return line(task.title, `${task.email_reply.from_name} replied`);
  if (reviewResult(item)) return line(task.title, reviewResult(item));
  const problem = prProblem(task.pr_status);
  if (problem) return line(task.title, problem, true);
  if (task.pr_status?.review === 'approved') return line(task.title, 'Approved, ready to merge');
  if (item.section === 'assigned' && task.assigned_by) return line(task.title, `From ${task.assigned_by}`);
  if (item.section === 'overdue' && task.due_date) return line(task.title, `Due ${formatDate(task.due_date)}`, true);
  if (task.pr_status?.checks === 'passing' && task.pr_status?.mergeable === 'mergeable') return line(task.title, 'Ready to review');
  return line(task.title, why[item.section] || task.project_name || task.client_name);
}

/**
 * Why a task is your move, in a few words for the end of its row on a client's page: `{ text, tone }`, with `tone` 'danger' for something
 * wrong, 'primary' for something ready for you, else quiet.
 */
export function needsReason(item) {
  const { task, question } = item;
  const reason = (text, tone = null) => ({ text, tone });
  if (item.overnight) return reason(runLine(item.overnight), item.overnight.status === 'failed' ? 'danger' : 'primary');
  if (question?.title) return reason('Question');
  if (task.email_reply) return reason(`${task.email_reply.from_name} replied`, 'primary');
  if (reviewResult(item)) return reason(reviewResult(item), 'primary');
  const problem = prProblem(task.pr_status);
  if (problem) return reason(problem, 'danger');
  if (task.pr_status?.review === 'approved') return reason('Ready to merge', 'primary');
  if (item.section === 'assigned' && task.assigned_by) return reason(`From ${task.assigned_by}`);
  if (item.section === 'overdue' && task.due_date) return reason(`Due ${formatDate(task.due_date)}`, 'danger');
  if (task.pr_status?.checks === 'passing' && task.pr_status?.mergeable === 'mergeable') return reason('Ready to review', 'primary');
  return why[item.section] ? reason(why[item.section]) : null;
}

/** Where an open task stands, for the end of its row under its project: merged or ready, held, else its due day (red once past). */
export function rowWord(task, now, merged = false) {
  const word = (text, tone = null) => ({ text, tone });
  if (merged) return word('Merged');
  const due = task.due_date;
  if (due && due < now) return word(formatDate(due).replace(`, ${now.slice(0, 4)}`, ''), 'danger');
  if (task.pr_status?.mergeable === 'mergeable' && task.pr_status?.checks !== 'failing' && task.pr_status?.state !== 'merged') return word('Ready to merge');
  if (task.hold === 'waiting') return word(task.snoozed ? 'Snoozed' : 'Waiting');
  if (task.hold === 'in_review') return word('In review');
  if (!due) return null;
  return word(due === now ? 'Today' : formatDate(due).replace(`, ${now.slice(0, 4)}`, ''));
}

// Needs Me's list beside the card is grouped by what each item asks of you (as the Apple app's).
const groups = [
  { key: 'overnight', title: 'Overnight', sections: ['overnight'] },
  { key: 'review', title: 'Review', sections: ['work_left', 'pull_requests', 'reviews', 'ai_review', 'in_review'] },
  { key: 'answer', title: 'Answer', sections: ['agents', 'responses', 'mentions', 'replies', 'email'] },
  { key: 'new', title: 'New to you', sections: ['assigned', 'woke'] },
  { key: 'late', title: 'Late', sections: ['follow_up', 'overdue'] }
];

const groupOf = (item) => (item.question && item.section !== 'overnight' ? 'answer' : groups.find((group) => group.sections.includes(item.section))?.key ?? 'new');

/** `items` (a decision queue without Wrap up) as `[{ key, title, items }]`, empty groups left out. */
export function needsGroups(items) {
  return groups.map(({ key, title }) => ({ key, title, items: items.filter((item) => groupOf(item) === key) })).filter((group) => group.items.length);
}

/** The queue in the order the list shows it: by group, Wrap up last. ↑ and ↓ and "what's next" follow it. */
export function needsOrder(items) {
  return [...needsGroups(items.filter((item) => item.section !== 'wrap_up')).flatMap((group) => group.items), ...items.filter((item) => item.section === 'wrap_up')];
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
