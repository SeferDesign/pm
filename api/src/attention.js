// What needs the person now (the Needs Me page, and its count in the sidebar): agents waiting on them (a question or approval
// pending, or a thread gone idle until they reply), research or design the AI has answered and that is still to be read, agents that stopped with work only in their worktree (files not committed, commits not
// pushed: the agent's own mark on a task is already there while its thread is idle), pull requests that need
// something done, pull requests they were asked to review, mentions, answers to what they are waiting on, tasks assigned to them, snoozes that have ended, follow-ups that have come due, overdue tasks and tasks
// in review, and tasks whose pull request merged and that are not wrapped up yet (the Wrap up workflow; it comes before In review, so a
// merged task in review shows there). Each shows once, in the first section it fits, and a section with nothing in it is left out. A task marked waiting with a
// follow-up day still ahead is set aside from all of them until that day.
import { attentionOf, scheduledDay, setAside } from './holds.js';
import { awaitsYou } from './research.js';
import { wrapUpQueue } from './wrap-up.js';

export const sections = [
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
const requestItem = (request) => ({ kind: 'review_request', key: `review:${request.repo}#${request.number}`, request });
const emailItem = (thread) => ({ kind: 'email', key: `email:${thread.account_id}:${thread.id}`, email: thread });
const mentionItem = (mention) => ({ kind: 'mention', key: `mention:${mention.key}`, mention });

/** How soon an agent's task wants you: a pending question or approval, then an idle thread that ended on a question, then the rest. */
const urgency = (task) => (task.thread_status === 'needs_you' ? 2 : task.thread_asks || task.thread_reason === 'question' ? 1 : 0);

/**
 * `{ count, sections: [{ key, title, items }] }` for `today` (a day). `reviews` are the pull requests asked of the person (the notifier's
 * last look at GitHub), not tasks: each is `{ repo, number, title, url, author, draft }`. `mentions` are what the notifier found of being
 * @-mentioned (mentions.js): `{ key, source, ref, title, url, by, excerpt, at }`. `email` is the inbox's conversations when the person includes
 * email (email.js, read from Gmail and never saved): `{ id, account_id, subject, from_name, snippet, at, unread, … }`.
 */
export async function readAttention({ store, reviews = [], mentions = [], email = [], today, now = Date.now() }) {
  const [agents, leftBehind, pulls, assigned, others, wrapUps, runs] = await Promise.all([
    store.listTasks({ agentsWaiting: true, limit: 200 }),
    store.listTasks({ workLeft: true, limit: 200 }),
    store.listTasks({ kind: 'pr', limit: 200 }),
    store.listTasks({ assigned: true, limit: 200 }),
    store.listTasks({ attention: today, state: 'open', limit: 2000 }),
    wrapUpQueue(store),
    store.latestAgentRuns()
  ]);
  const seen = new Set();
  // A task waiting on someone until a later day is not yours to deal with yet: it shows nowhere here until that day (or a reply).
  const fresh = (task) => !setAside(task, today, now) && !seen.has(task.id) && seen.add(task.id);
  const lists = {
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
  for (const task of others) {
    const why = attentionOf(task, today, now);
    if (why && fresh(task)) lists[why].push(taskItem(task));
  }
  // The earliest day first: what has waited longest.
  lists.woke.sort((left, right) => left.task.follow_up_on.localeCompare(right.task.follow_up_on));
  lists.follow_up.sort((left, right) => left.task.follow_up_on.localeCompare(right.task.follow_up_on));
  lists.overdue.sort((left, right) => scheduledDay(left.task).localeCompare(scheduledDay(right.task)));
  const found = sections.map(({ key, title }) => ({ key, title, items: lists[key] })).filter((section) => section.items.length);
  return { count: found.reduce((sum, section) => sum + section.items.length, 0), sections: found };
}
