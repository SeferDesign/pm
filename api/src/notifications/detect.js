// What is worth telling someone. These are plain functions from what pm knows to the notifications to record, so every client
// shows the same ones and a test can say exactly what is notable. Recording (and not recording twice) is the store's job.

import { snoozeEnded } from '../holds.js';
import { hours } from '../retainer.js';

const clip = (text, length) => (String(text).length > length ? `${String(text).slice(0, length - 1)}…` : String(text));
export const taskUrl = (id) => (id ? `/tasks/${id}` : null);
export const dayLabel = (day) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
/** "Client, Project" for the end of a notification's text. */
export const whereOf = (row) => [row.client_name, row.project_name].filter(Boolean).join(', ');

/** A pull request's lowercase logins: who wrote it and who it is assigned to. */
const peopleOf = (task) => [task.author, ...(task.assignees || [])].filter(Boolean).map((login) => String(login).toLowerCase());

/** Is this pull request yours: you wrote it, or it is assigned to you? `logins` are the connected GitHub accounts' logins. */
export function isOwnPullRequest(task, logins = []) {
  const mine = new Set(logins.map((login) => String(login).toLowerCase()));
  return task.kind === 'pr' && peopleOf(task).some((login) => mine.has(login));
}

/**
 * What a sync's change to one task means. `change` is what the store says it was before ({ id, created, previous }), `project`
 * the project it was read for, and `logins` the GitHub logins of the connected accounts (a pull request is yours when you wrote
 * it or it is assigned to you).
 */
export function taskNotifications({ task, change, project = {}, logins = [], assignment = null }) {
  if (!change?.id) return [];
  const own = isOwnPullRequest(task, logins);
  const found = [];
  const ref = task.external_id;
  const base = { task_id: change.id, client_id: task.client_id ?? project.client_id ?? null, project_id: task.project_id ?? project.id ?? null, url: taskUrl(change.id) };
  const previous = change.previous;
  if (own && previous) {
    if (previous.pr_checks && previous.pr_checks !== task.pr_checks && ['failing', 'passing'].includes(task.pr_checks)) {
      found.push({ ...base, kind: 'pr_update', title: task.pr_checks === 'failing' ? `Checks failing on ${ref}` : `Checks passed on ${ref}`, body: task.title });
    }
    if (previous.pr_review !== task.pr_review && ['approved', 'changes_requested'].includes(task.pr_review)) {
      found.push({ ...base, kind: 'pr_update', title: task.pr_review === 'approved' ? `${ref} was approved` : `Changes requested on ${ref}`, body: task.title });
    }
    const threads = Number(task.pr_threads ?? 0);
    if (previous.pr_threads !== null && previous.pr_threads !== undefined && threads > Number(previous.pr_threads)) {
      found.push({ ...base, kind: 'pr_update', title: `${plural(threads - Number(previous.pr_threads), 'new review comment')} on ${ref}`, body: task.title });
    }
  }
  // A task that is new to your list in a project that reads only what is assigned to you, or that came back after leaving it
  // (reassigned to you). Your own pull requests are not "assigned", and neither is what you assigned to yourself (`assignment.self`).
  if ((change.created || previous?.vanished) && project.assigned_only && task.state !== 'done' && !own && !assignment?.self) {
    found.push({ ...base, kind: 'assigned', title: `Assigned to you${assignment?.by ? ` by ${assignment.by}` : ''}: ${clip(task.title, 160)}`, body: [project.client_name, project.name].filter(Boolean).join(', ') || null });
  }
  return found;
}

/** When overdue tasks are told (minutes into the day). */
export const overdueNoticeMinutes = 8 * 60;

/** The day a task slipped past: its due date when that has gone by, else the day it was planned for, else null. */
export function overdueSince(task, today) {
  if (task.state === 'done' || task.vanished || task.hold === 'waiting') return null;
  if (task.due_date && task.due_date < today) return { day: task.due_date, why: 'due' };
  if (task.planned_for && task.planned_for < today) return { day: task.planned_for, why: 'planned' };
  return null;
}

/**
 * The overdue tasks (open, and past the day they were due or planned for) among `tasks`. A task counts when you planned it, or
 * when it comes from a project that reads only what is assigned to you: on a project that reads everything, a late task is
 * nobody's in particular.
 */
export function overdueTasks(tasks, today, { assignedOnly = new Set() } = {}) {
  return tasks.map((task) => ({ task, late: overdueSince(task, today) }))
    .filter(({ task, late }) => late && (task.planned_for || !task.project_id || assignedOnly.has(task.project_id)))
    .sort((a, b) => a.late.day.localeCompare(b.late.day) || a.task.id - b.task.id);
}

/** The waiting tasks whose follow-up day has come (today or before), oldest first. */
export function followUpTasks(tasks, today, now = Date.now()) {
  return tasks.filter((task) => task.state !== 'done' && !task.vanished && task.hold === 'waiting' && task.follow_up_on && task.follow_up_on <= today && (!task.snoozed || snoozeEnded(task, today, now)))
    .sort((a, b) => a.follow_up_on.localeCompare(b.follow_up_on) || a.id - b.id);
}

/** The notification for a follow-up that is due: once per task per follow-up day (counted under Overdue in the settings). */
export function followUpNotification(task) {
  // A snooze that has ended says so, in its own words (and counts under Overdue in the settings, as a follow-up does).
  if (task.snoozed) {
    return {
      kind: 'overdue', key: `follow_up:${task.id}:${task.snoozed_until || task.follow_up_on}`, task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: taskUrl(task.id),
      title: `Snooze ended: ${clip(task.title, 170)}`, body: [whereOf(task), `snoozed until ${dayLabel(task.follow_up_on)}`].filter(Boolean).join(', ')
    };
  }
  return {
    kind: 'overdue', key: `follow_up:${task.id}:${task.follow_up_on}`, task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: taskUrl(task.id),
    title: `Follow up: ${clip(task.title, 170)}`, body: [whereOf(task), task.hold_note ? `waiting on ${task.hold_note}` : 'waiting', `follow up ${dayLabel(task.follow_up_on)}`].filter(Boolean).join(', ')
  };
}

/** The notification for one overdue task. Once per task per date: planning it again for another day announces it again. */
export function overdueNotification({ task, late }) {
  return {
    kind: 'overdue', key: `overdue:${task.id}:${late.day}`, task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: taskUrl(task.id),
    title: `Overdue: ${clip(task.title, 170)}`, body: [whereOf(task), `${late.why === 'due' ? 'was due' : 'was planned for'} ${dayLabel(late.day)}`].filter(Boolean).join(', ')
  };
}

/** Many at once (the first look, or a long weekend away) are one notification, not a flood. */
export function overdueSummary(items, today) {
  const names = items.slice(0, 3).map(({ task }) => task.title).join('; ');
  return {
    kind: 'overdue', key: `overdue-batch:${today}:${items.length}`, url: '/upcoming',
    title: `${plural(items.length, 'task is', 'tasks are')} overdue`, body: `${names}${items.length > 3 ? `; and ${items.length - 3} more` : ''}`
  };
}

/** A pull request someone asked you to review, as the GitHub search returned it, with the project that follows its repository. */
export function reviewRequestNotification(request, project = null) {
  return {
    kind: 'review_requested', key: `review:${request.repo}#${request.number}:${String(request.reviewer).toLowerCase()}`.slice(0, 190),
    client_id: project?.client_id ?? null, project_id: project?.id ?? null, url: request.url,
    title: `Review requested: ${clip(request.title, 170)}`, body: `${request.repo}#${request.number}${request.author ? ` by ${request.author}` : ''}`
  };
}

/** Someone @-mentioned you (see mentions.js), with the project that follows where it happened when pm knows it. */
export function mentionNotification(mention, { project = null, task = null } = {}) {
  return {
    kind: 'mention', key: `mention:${mention.key}`.slice(0, 190), task_id: task?.id ?? null, client_id: task?.client_id ?? project?.client_id ?? null, project_id: task?.project_id ?? project?.id ?? null, url: mention.url,
    title: `${mention.by ? `${mention.by} mentioned you` : 'You were mentioned'}: ${clip(mention.title, 150)}`, body: [mention.excerpt, mention.ref].filter(Boolean).join(', ') || null
  };
}

/** What an agent's thread did since pm last looked, as `pm agent` reports it, or null when nothing needs saying. */
export function agentNotification({ task, previous, report }) {
  const waiting = report.status === 'needs_you';
  const finished = previous?.status === 'working' && ['idle', 'settled'].includes(report.status);
  if (!waiting && !finished) return null;
  if (waiting && previous?.status === 'needs_you') return null;
  const opened = report.pr_url && report.pr_url !== previous?.pr_url ? ` Opened ${report.pr_url}` : '';
  return {
    kind: 'agent', task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: taskUrl(task.id),
    title: waiting ? `Agent is waiting on you: ${clip(task.title, 150)}` : `Agent finished: ${clip(task.title, 160)}`,
    body: waiting ? `${plural(report.pending_requests || 1, 'request')} for you in ${report.title || 'its thread'}.` : `${report.title || 'The thread'} is done.${opened}`.trim()
  };
}

/** An agent that could not be started (the launch failed). */
export function launchFailedNotification({ launch, task = null }) {
  return {
    kind: 'agent', task_id: task?.id ?? launch.task_id ?? null, client_id: task?.client_id ?? null, project_id: task?.project_id ?? launch.project_id ?? null, url: taskUrl(task?.id ?? launch.task_id),
    title: `${launch.action === 'research' ? 'Research failed' : launch.action === 'design' ? 'Design failed' : 'Agent could not start'}: ${clip(task?.title || launch.title || 'a task', 150)}`, body: launch.message || null
  };
}

/** A merged pull request whose task pm could not finish or move (merge-retries.js tries again). Once per task. */
export function mergeFailedNotification({ task, kind, message }) {
  return {
    kind: 'agent', key: `merge:${task.id}`, task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: taskUrl(task.id),
    title: `Merged, but not ${kind === 'finish' ? 'finished' : 'in review'}: ${clip(task.title, 150)}`, body: clip(message || 'pm will try again', 400)
  };
}

/** A source that has failed `streak` syncs running. Once per streak. */
export function sourceFailingNotification({ source, label, streak, message, since }) {
  return {
    kind: 'source', key: `source:${source}:${since}`, url: `/connections/sources/${source}`,
    title: `${label} has failed ${streak} syncs in a row`, body: clip(message || 'No reason was given', 400)
  };
}

/** A connected account whose token no longer works. Once each time it breaks. */
export function accountBrokenNotification({ account, label, since }) {
  return {
    kind: 'source', key: `account:${account.id}:${since}`, url: `/connections/accounts/${account.id}`,
    title: `${label} ${account.login} needs connecting again`, body: clip(account.status_message || 'Its token was refused', 400)
  };
}

/**
 * A retainer heading for an overrun, or for using far less than it pays for (`warning` is `overrun` or `under`, see `retainers.js`). `item` is
 * one of the overview's: the pace with `client_id` and `client_name`. Once per client, period and kind.
 */
export function retainerNotification(item) {
  const span = { weekly: 'week', quarterly: 'quarter' }[item.period] || 'month';
  const stands = `${hours(item.used_minutes)} of ${hours(item.retainer_minutes)} used with ${item.elapsed_percent}% of the ${span} gone`;
  const over = item.warning === 'overrun';
  return {
    kind: 'retainer', key: `retainer:${item.client_id}:${item.period_start}:${item.warning}`, client_id: item.client_id, url: '/clients',
    title: over ? `${item.client_name}'s retainer is heading for an overrun` : `${item.client_name} is using less than its retainer`,
    body: `${stands}, heading for ${hours(item.projected_minutes)}${over ? `, ${hours(Math.max(item.projected_minutes - item.retainer_minutes, 0))} over` : ''}`
  };
}
