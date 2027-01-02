// What needs the person now (the Needs Me page, and its count in the sidebar): agents waiting on them (a question or approval
// pending, or a thread gone idle until they reply), research or design the AI has answered and that is still to be read, agents that stopped with work only in their worktree (files not committed, commits not
// pushed: the agent's own mark on a task is already there while its thread is idle), pull requests that need
// something done, pull requests they were asked to review, mentions, answers to what they are waiting on, tasks assigned to them, snoozes that have ended, follow-ups that have come due, overdue tasks and tasks
// in review, and tasks whose pull request merged and that are not wrapped up yet (the Wrap up workflow; it comes before In review, so a
// merged task in review shows there). Each shows once, in the first section it fits, and a section with nothing in it is left out. A task marked waiting with a
// follow-up day still ahead is set aside from all of them until that day.
import { reviewStanding } from './ai-review.js';
import { withEmailReply } from './email-replies.js';
import { attentionOf, scheduledDay, setAside } from './holds.js';
import { agentResponse, awaitsYou } from './research.js';
import { wrapUpQueue } from './wrap-up.js';

export const sections = [
  // What ran overnight (overnight.js): read first.
  { key: 'overnight', title: 'Overnight' },
  { key: 'ai_review', title: 'AI review' },
  { key: 'agents', title: 'Agents waiting on you' },
  { key: 'responses', title: 'Agent responded' },
  { key: 'work_left', title: 'Agent work not saved' },
  { key: 'pull_requests', title: 'Pull requests to fix' },
  { key: 'reviews', title: 'Review requested' },
  { key: 'mentions', title: 'Mentioned you' },
  { key: 'email', title: 'Email' },
  { key: 'replies', title: 'New replies' },
  { key: 'assigned', title: 'Assigned to you' },
  { key: 'wrap_up', title: 'Merged, to wrap up' },
  { key: 'woke', title: 'Snooze ended' },
  { key: 'follow_up', title: 'Follow up' },
  { key: 'overdue', title: 'Overdue' },
  { key: 'in_review', title: 'In review' }
];

/** Failing checks, changes requested, open review comments or a merge conflict. */
export const pullRequestNeedsWork = (task) => {
  const status = task.pr_status;
  return task.kind === 'pr' && task.state !== 'done' && Boolean(status) && (status.checks === 'failing' || status.review === 'changes_requested' || Number(status.threads) > 0 || status.mergeable === 'conflicting');
};

const taskItem = (task) => ({ kind: 'task', key: `task:${task.id}`, task });

/** The first line with words in it, without Markdown marks, for a row's one line of what an agent said. */
export function firstLine(text) {
  for (const line of String(text ?? '').split('\n')) {
    const plain = line.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, '').replace(/[*_`]/g, '').trim();
    if (plain) return plain.length > 200 ? `${plain.slice(0, 199)}…` : plain;
  }
  return null;
}

/** The question one of a task's threads ended on, answerable from the row: the newest thread that has one. */
async function questionOf(store, task) {
  const thread = (await store.listThreads(task.id)).find((item) => item.question && ['needs_you', 'idle'].includes(item.status));
  if (!thread) return null;
  const { title, body, options } = thread.question;
  return { thread_id: thread.thread_id, link: thread.link || null, title: title ?? null, body: body ?? '', options: options ?? [] };
}

/** What a row can say about an agent's result, and what to do next with it. */
const resultOf = (task, text = null) => (task.pr_url
  ? { text, action: 'open_pr', url: task.pr_url }
  : text ? { text, action: 'mark_done', url: null } : null);
const requestItem = (request) => ({ kind: 'review_request', key: `review:${request.repo}#${request.number}`, request });
const emailItem = (thread) => ({ kind: 'email', key: `email:${thread.account_id}:${thread.id}`, email: thread });
const mentionItem = (mention) => ({ kind: 'mention', key: `mention:${mention.key}`, mention });

/** How soon an agent's task wants you: a pending question or approval, then an idle thread that ended on a question, then the rest. */
const urgency = (task) => (task.thread_status === 'needs_you' ? 2 : task.thread_asks || task.thread_reason === 'question' ? 1 : 0);

/**
 * The tasks an agent is working on now, each with `line` (the latest thing a research or design run said; null for a coding agent, whose
 * steps pm does not keep) and `since` (when it started on this). Not part of the count: nothing is asked of the person.
 */
async function workingOn(store, threaded, runs) {
  const byTask = new Map();
  for (const task of threaded) {
    const thread = (await store.listThreads(task.id)).find((item) => item.status === 'working');
    byTask.set(task.id, { task, line: null, since: thread?.status_since || thread?.created_at || null });
  }
  for (const [taskId, latest] of runs) {
    if (!['queued', 'running'].includes(latest.status)) continue;
    const task = byTask.get(taskId)?.task || await store.getTask(taskId);
    if (!task || task.state === 'done') continue;
    const run = (await store.listBackgroundRuns(taskId)).find((item) => ['queued', 'running'].includes(item.status));
    byTask.set(taskId, { task, line: run?.steps?.at(-1)?.text || null, since: run?.started_at || run?.created_at || latest.created_at || null });
  }
  return [...byTask.values()];
}

/** The tasks whose AI review came back and is yours to deal with: findings, or a pass on a pull request still open. */
async function reviewed(store) {
  const items = [];
  for (const review of await store.listOpenReviews()) {
    const task = await store.getTask(review.task_id);
    if (!task) continue;
    const threads = await store.listThreads(task.id);
    const state = threads.flatMap((thread) => [...(thread.pulls || []), { url: thread.pr_url, state: thread.pr_state }]).find((pull) => pull.url === review.pr_url)?.state;
    const stillOpen = state ? String(state).toLowerCase() === 'open' : task.pr_url === review.pr_url || task.url === review.pr_url;
    if (stillOpen) items.push({ ...taskItem(task), result: { text: review.status === 'passed' ? 'Passed' : reviewStanding(review), action: 'open_pr', url: review.pr_url } });
  }
  return items;
}

/** The overnight runs waiting to be read, newest first, and the tasks one is still working on (listed nowhere else meanwhile). */
async function overnightRuns(store) {
  const items = [];
  const working = new Set();
  for (const run of (await store.listOvernight({ statuses: ['running', 'ready', 'failed'] })).reverse()) {
    if (run.status === 'running') { working.add(run.task_id); continue; }
    const task = await store.getTask(run.task_id);
    if (task && task.state !== 'done') items.push({ ...taskItem(task), overnight: run });
  }
  return { items, working };
}

/** How many of the items are each project's ({ project id: count }), for the sidebar's pinned projects. */
function byProject(found) {
  const counts = {};
  for (const section of found) {
    for (const item of section.items) {
      const id = item.task?.project_id;
      if (id) counts[id] = (counts[id] || 0) + 1;
    }
  }
  return counts;
}

/**
 * `{ count, sections: [{ key, title, items }], projects, working }` for `today` (a day). `reviews` are the pull requests asked of the person (the notifier's
 * last look at GitHub), not tasks: each is `{ repo, number, title, url, author, draft }`. `mentions` are what the notifier found of being
 * @-mentioned (mentions.js): `{ key, source, ref, title, url, by, excerpt, at }`. `email` is the inbox's conversations when the person includes
 * email (email.js, read from Gmail and never saved): `{ id, account_id, subject, from_name, snippet, at, unread, … }`.
 */
export async function readAttention({ store, reviews = [], mentions = [], email = [], emailReplies = new Map(), today, lateBefore = today, now = Date.now() }) {
  const [night, reviewItems, agents, leftBehind, pulls, assigned, others, wrapUps, runs, busy] = await Promise.all([
    overnightRuns(store),
    reviewed(store),
    store.listTasks({ agentsWaiting: true, limit: 200 }),
    store.listTasks({ workLeft: true, limit: 200 }),
    store.listTasks({ kind: 'pr', limit: 200 }),
    store.listTasks({ assigned: true, limit: 200 }),
    store.listTasks({ attention: today, state: 'open', limit: 2000 }),
    wrapUpQueue(store),
    store.latestAgentRuns(),
    store.listTasks({ agentsWorking: true, limit: 50 })
  ]);
  const seen = new Set(night.working);
  // A task waiting on someone until a later day is not yours to deal with yet: it shows nowhere here until that day (or a reply).
  const fresh = (task) => !setAside(withEmailReply(task, emailReplies), today, now) && !seen.has(task.id) && seen.add(task.id);
  // A review comes before its author's idle thread, but not before a question that thread is asking.
  const asking = new Set(agents.filter((task) => task.thread_asks || task.thread_status === 'needs_you').map((task) => task.id));
  const lists = {
    // A snoozed task's run waits with it, and is listed here again once the snooze ends.
    overnight: night.items.filter((item) => fresh(item.task)),
    ai_review: reviewItems.filter((item) => !asking.has(item.task.id) && fresh(item.task)),
    // A question or approval waiting comes first, then a thread whose turn ended on a question, then one that is merely idle.
    // An open question counts even while another of the task's threads is working (SDC-303).
    agents: agents.filter((task) => task.state !== 'done' && (task.thread_asks || ['needs_you', 'idle'].includes(task.thread_status)))
      .sort((left, right) => urgency(right) - urgency(left)).filter(fresh).map(taskItem),
    // The AI commented its answer and moved the task to In Review: said as that, before it reads as merely in review or late.
    responses: others.filter((task) => awaitsYou(task, runs.get(task.id)) && fresh(task)).map(taskItem),
    // Not saved anywhere but the worktree: the newest first.
    work_left: leftBehind.filter((task) => task.state !== 'done' && fresh(task)).map(taskItem),
    pull_requests: pulls.filter((task) => pullRequestNeedsWork(task) && fresh(task)).map(taskItem),
    reviews: reviews.filter((request) => !request.draft).map(requestItem),
    mentions: mentions.map(mentionItem),
    email: email.map(emailItem),
    assigned: assigned.filter((task) => task.state !== 'done' && fresh(task)).map(taskItem),
    wrap_up: wrapUps.filter((item) => fresh(item.task)).map((item) => ({ ...taskItem(item.task), merged_at: item.merged_at, can_finish: item.can_finish })),
    replies: [], woke: [], follow_up: [], overdue: [], in_review: []
  };
  // A waiting task answered by email is not in `others` until its follow-up day: add it.
  for (const id of emailReplies.keys()) {
    if (others.some((task) => task.id === id)) continue;
    const { body: _body, client_instructions: _client, project_instructions: _project, ...task } = await store.getTask(id);
    others.push(task);
  }
  for (const task of others.map((item) => withEmailReply(item, emailReplies))) {
    const why = attentionOf(task, today, now, lateBefore);
    if (why && fresh(task)) lists[why].push(taskItem(task));
  }
  // The earliest day first: what has waited longest.
  lists.woke.sort((left, right) => left.task.follow_up_on.localeCompare(right.task.follow_up_on));
  lists.follow_up.sort((left, right) => left.task.follow_up_on.localeCompare(right.task.follow_up_on));
  lists.overdue.sort((left, right) => scheduledDay(left.task).localeCompare(scheduledDay(right.task)));
  await Promise.all(lists.agents.map(async (item) => {
    const question = item.task.thread_asks || item.task.thread_reason === 'question' ? await questionOf(store, item.task) : null;
    const result = question ? null : resultOf(item.task);
    Object.assign(item, question && { question }, result && { result });
  }));
  await Promise.all(lists.responses.map(async (item) => {
    const text = firstLine(agentResponse(item.task, await store.latestAgentRun(item.task.id))?.text);
    const result = text ? { text, action: item.task.pr_url ? 'open_pr' : 'mark_done', url: item.task.pr_url ?? null } : resultOf(item.task);
    if (result) item.result = result;
  }));
  // The same task in any other section says it was answered too.
  for (const item of Object.values(lists).flat()) if (item.task) item.task = withEmailReply(item.task, emailReplies);
  const found = sections.map(({ key, title }) => ({ key, title, items: lists[key] })).filter((section) => section.items.length);
  // One that is also waiting on you is listed there, not as working.
  const listed = new Set(found.flatMap((section) => section.items.map((item) => item.task?.id)).filter(Boolean));
  const working = (await workingOn(store, busy.filter((task) => task.state !== 'done'), runs)).filter((item) => !listed.has(item.task.id));
  return { count: found.reduce((sum, section) => sum + section.items.length, 0), sections: found, projects: byProject(found), working };
}
