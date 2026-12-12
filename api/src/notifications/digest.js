// The morning message: today's plan, what is overdue, pull requests waiting on you and what changed overnight. It reads what the
// rest of pm already keeps: planned and due tasks, the Changes feed (task events) and the pull request status each sync stores.
import { dayOf } from '../planning/time.js';
import { followUpTasks, overdueTasks } from './detect.js';
import { scheduledDay } from '../holds.js';

const dayLabel = (day) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const whereOf = (row) => [row.client_name, row.project_name].filter(Boolean).join(' · ');
const taskPath = (id) => (id ? `/tasks/${id}` : null);
// How long "overnight" is: the changes since the evening before, or since the last digest if that was later.
const overnightHours = 18;
const eventWords = { new: 'New', started: 'Started', finished: 'Finished', reopened: 'Reopened', cleared: 'Left your list', status: 'Changed' };

/** Plain text for a list of sections, which is what a push shows the top of and an email carries. */
export function digestText(sections, summary) {
  const lines = [summary, ''];
  for (const section of sections) {
    lines.push(`${section.title}`);
    for (const item of section.items) lines.push(`- ${item.title}${item.detail ? ` (${item.detail})` : ''}`);
    if (section.more) lines.push(`- and ${section.more} more`);
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

/**
 * What one person's morning looks like at `now`. `reviews` are the pull requests waiting on a review from you (what the last look
 * at GitHub found). Returns `{ empty, title, summary, body, sections }`; `empty` when there is nothing to say.
 */
export async function buildDigest(store, { now = new Date(), zone = 'UTC', reviews = [], since = null, limit = 8 } = {}) {
  const today = dayOf(now, zone);
  const scheduled = await store.listTasks({ scheduled: true, limit: 2000 });
  const projects = await store.listProjects({ status: 'all' });
  const assignedOnly = new Set(projects.filter((project) => project.assigned_only).map((project) => project.id));
  const planned = scheduled.filter((task) => task.hold !== 'waiting' && scheduledDay(task) === today);
  const followUps = followUpTasks(scheduled, today);
  const overdue = overdueTasks(scheduled, today, { assignedOnly });
  const waiting = [
    ...reviews.map((request) => ({ title: `Review: ${request.title}`, detail: `${request.repo}#${request.number}${request.author ? ` by ${request.author}` : ''}`, url: request.url })),
    ...(await store.listTasks({ kind: 'pr', linkedPullRequests: true, limit: 500 }))
      .filter((task) => task.project_id && assignedOnly.has(task.project_id) && (task.pr_status?.checks === 'failing' || task.pr_status?.review === 'changes_requested' || Number(task.pr_status?.threads) > 0))
      .map((task) => ({ title: task.title, detail: [task.external_id, task.pr_status.checks === 'failing' ? 'checks failing' : null, task.pr_status.review === 'changes_requested' ? 'changes requested' : null,
        Number(task.pr_status.threads) > 0 ? plural(task.pr_status.threads, 'open comment') : null].filter(Boolean).join(', '), url: taskPath(task.id) }))
  ];
  const events = (await store.listEvents({ since: since || new Date(now.getTime() - overnightHours * 3_600_000).toISOString(), limit: 200 })).filter((event) => event.kind !== 'status');
  const section = (key, title, all, item) => ({ key, title, count: all.length, items: all.slice(0, limit).map(item), more: Math.max(0, all.length - limit) });
  const sections = [
    section('plan', `Today (${dayLabel(today)})`, planned, (task) => ({ title: task.title, detail: whereOf(task), url: taskPath(task.id) })),
    section('overdue', 'Overdue', overdue, ({ task, late }) => ({ title: task.title, detail: [whereOf(task), `${late.why === 'due' ? 'due' : 'planned'} ${dayLabel(late.day)}`].filter(Boolean).join(' · '), url: taskPath(task.id) })),
    section('follow_ups', 'Follow up', followUps, (task) => ({ title: task.title, detail: [whereOf(task), task.hold_note ? `waiting on ${task.hold_note}` : null].filter(Boolean).join(' · '), url: taskPath(task.id) })),
    section('prs', 'Pull requests waiting on you', waiting, (item) => item),
    section('changes', 'Overnight', events, (event) => ({ title: event.title, detail: [eventWords[event.kind] || event.kind, event.client_name].filter(Boolean).join(' · '), url: taskPath(event.task_id) }))
  ].filter((entry) => entry.count);
  const counts = Object.fromEntries(sections.map((entry) => [entry.key, entry.count]));
  const parts = [
    counts.plan && `${plural(counts.plan, 'task')} for today`, counts.overdue && `${counts.overdue} overdue`, counts.follow_ups && `${plural(counts.follow_ups, 'follow-up')} due`,
    counts.prs && `${plural(counts.prs, 'pull request')} waiting on you`, counts.changes && `${plural(counts.changes, 'change')} overnight`
  ].filter(Boolean);
  const summary = parts.join(' · ');
  return {
    empty: !sections.length, day: today, title: parts.length ? `Your day: ${summary}` : 'Your day', summary, counts, sections,
    body: sections.length ? digestText(sections, summary) : 'Nothing planned, overdue or waiting on you.'
  };
}
