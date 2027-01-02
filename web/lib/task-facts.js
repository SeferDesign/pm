// What a task's row says of the people and the conversation around it: its priority, estimate, assignees and comments. Plain functions
// from a task (as the API presents it) so the row, the task page and the tests read the same.
import { durationText, timeAgo } from './format.js';

/** 4 urgent, 3 high, 2 medium, 1 low, 0 none: the same levels as the Apple app's priority icon. */
export function priorityLevel(priority) {
  return { urgent: 4, high: 3, medium: 2, normal: 2, low: 1 }[String(priority ?? '').toLowerCase()] ?? 0;
}

/** "Urgent priority", "Medium priority": what the icon says in words, or null when there is none. */
export function priorityLabel(priority) {
  const level = priorityLevel(priority);
  if (!level) return null;
  return level === 4 ? 'Urgent' : `${String(priority).replace(/^./, (letter) => letter.toUpperCase())} priority`;
}

/** The levels a task's source lets pm choose, as `[value, label]`: Jira always has a priority, so it has no "None". The API says the same (`priorityChoices`). */
export function priorityChoices(task) {
  const levels = [['urgent', 'Urgent'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']];
  return task?.source === 'jira' ? levels : [...levels, ['none', 'None']];
}

/** What pm keeps as a task's priority once a level is chosen, until the next sync brings the source's own wording. */
export const priorityName = (value) => ({ urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low' })[value] ?? null;

/** The estimate to show, in minutes: your own, else the source's; null when there is none. */
export const estimateMinutes = (task) => task?.estimate_minutes ?? task?.source_estimate_minutes ?? null;

/** The sizes a task can be given, with the minutes the planner books for each (keep in step with the Apple app's `EstimateSize`). */
/** A picker in a task page's properties that reads as text with a chevron, like the other values. */
export const bareField = '-ml-2 h-7 w-auto max-w-56 gap-1.5 border-transparent px-2 text-xs shadow-none hover:bg-accent [&_svg]:size-3 [&>svg:last-child]:opacity-60';

export const estimateSizes = [
  { size: 'XS', minutes: 15 }, { size: 'S', minutes: 45 }, { size: 'M', minutes: 60 }, { size: 'L', minutes: 120 }, { size: 'XL', minutes: 240 }
];

/** The size ("XS" to "XL") a number of minutes is, or null for any other length (the planner's own, or a source's). */
export const estimateSizeOf = (minutes) => estimateSizes.find((item) => item.minutes === minutes)?.size ?? null;

/** "1h 30m" for a task with an estimate, else null. */
export function estimateText(task) {
  const minutes = estimateMinutes(task);
  return minutes ? durationText(minutes) : null;
}

/**
 * Who a task is assigned to, as a short line ("Dana, Sam +1"), or null. A list shows it only where it tells something: on a project that
 * reads everyone's work (`project_assigned_only === false`) or when there are several; a task's own page (`always`) shows it whenever
 * there is anyone.
 */
export function assigneesText(task, { always = false } = {}) {
  const names = (task?.assignees || []).filter(Boolean);
  if (!names.length) return null;
  if (!always && task.project_assigned_only !== false && names.length < 2) return null;
  const shown = names.slice(0, 2).join(', ');
  return names.length > 2 ? `${shown} +${names.length - 2}` : shown;
}

/** What the children of a task are called at its source, for "3 of 5 sub-issues done". */
const childWords = { github: 'sub-issues', linear: 'sub-issues', clickup: 'checklist items', jira: 'subtasks', pm: 'subtasks' };

/**
 * How far along a task is by its own parts, as its source counts them (sub-issues, checklist items, subtasks): `{ text: '3 of 5', title, done, total, complete }`,
 * or null when the source says nothing. A finished task shows none.
 */
export function progressChip(task) {
  const total = Number(task?.children_total);
  if (!task || task.state === 'done' || !(total > 0)) return null;
  const done = Math.min(Number(task.children_done) || 0, total);
  return { text: `${done} of ${total}`, title: `${done} of ${total} ${childWords[task.source] || 'parts'} done`, done, total, complete: done === total };
}

/**
 * The comment mark on a row: `{ count, text, title, reply }`, or null for a task with no comment or a finished one. `text` is what to say
 * beside the icon ("3", or "Reply from Dana" for a waiting task that was answered); `title` is the longer line for hovering and screen readers.
 */
export function commentChip(task, now = Date.now()) {
  if (!task || task.state === 'done') return null;
  const email = task.email_reply;
  if (email) return { count: null, reply: true, email: true, text: `Reply from ${email.from_name}`, title: `New email from ${email.from_name}, ${timeAgo(email.at, now)}` };
  if (!task.last_comment_at) return null;
  const who = task.last_comment_mine ? 'you' : task.last_comment_by || 'someone';
  const count = task.comment_count ?? null;
  const reply = Boolean(task.new_reply);
  return {
    count, reply,
    text: reply ? `Reply from ${who}` : count ? String(count) : null,
    title: `${reply ? 'New reply' : 'Last comment'} by ${who}, ${timeAgo(task.last_comment_at, now)}${count ? ` (${count} ${count === 1 ? 'comment' : 'comments'})` : ''}`
  };
}
