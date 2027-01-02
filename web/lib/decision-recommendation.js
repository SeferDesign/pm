/**
 * What the AI is asked about a card of Needs Me (SDC-335): the card and the ask made ahead of it (SDC-346) build it here, so they ask the
 * same thing and share the answer. `about` is what the answer depends on besides the choices; `request` is null while there is nothing to
 * ask. The Apple app's `DecisionAsk`.
 */
import { openQuestion } from './decision.js';
import { canChangeStatus, today } from './format.js';
import { prFixes } from './pullrequest.js';
import { recommendation, recommendationKey, asked } from './recommend.js';

/** The card's actions by name, in its order: what is recommended from when no agent is asking. */
function actionNames(item, task, detail) {
  const closed = task.state === 'done';
  const wrapping = item.section === 'wrap_up';
  const statusChangeable = task.kind !== 'pr' && canChangeStatus(task) && !closed;
  return [
    wrapping && 'Wrap up',
    wrapping && 'Skip wrap-up',
    !closed && prFixes(task).length && 'Fix with agent',
    detail?.response?.can_reply && 'Reply',
    statusChangeable && 'Mark done',
    item.section === 'assigned' && 'Got it',
    task.new_reply && statusChangeable && 'Handled',
    task.new_reply && statusChangeable && 'Wait 3 days',
    !closed && 'Snooze',
    task.thread_status && task.thread_link ? 'Chat with Agent' : !closed && task.project_repos?.length && 'Start an agent',
    statusChangeable && task.hold !== 'waiting' && 'Waiting…'
  ].filter(Boolean);
}

/**
 * A task's card. `detail` is `{ asking, response }` from the task (its threads with a question, and the AI's answer), or null until read.
 * The choices are an agent's when it marked none of them itself, else the card's actions. A question with no choices, or one the agent
 * already recommends an answer to, asks nothing. `questions` and `open` (the thread whose choices are asked about) are for the card.
 */
export function taskRecommendation(item, task, detail) {
  const questions = (detail?.asking || []).map((thread) => ({ id: thread.id, question: openQuestion(thread) }));
  const open = questions.find(({ question }) => question.options?.length);
  const choices = questions.length
    ? (questions.some(({ question }) => question.options?.some((option) => option.recommended)) ? [] : open?.question.options.map((option) => option.label) || [])
    : actionNames(item, task, detail);
  return {
    questions, open,
    about: [item.key, task.source_updated_at, task.last_comment_at, open?.question.title, detail?.response?.finished_at],
    // Not for an email reply: mail arriving never starts AI.
    request: detail && !task.email_reply ? { task_id: task.id, why: item.reason, choices } : null
  };
}

/** An email's card. `latest` is what its newest message says, or null until read. Delete is left out: it is never recommended. */
export function emailRecommendation(item, latest) {
  const { email } = item;
  return {
    about: [item.key, latest ?? ''],
    request: latest === null ? null : {
      why: item.reason, choices: ['Reply', 'Archive', 'Task', 'Snooze'],
      // The day it came, not "2 hours ago": the same email has to read the same later, to be answered once.
      context: [`Email: ${email.subject}`, `From: ${email.from_name}`, email.at && `Received: ${email.at.slice(0, 10)}`, latest || email.snippet].filter(Boolean).join('\n')
    }
  };
}

/** What an item's card would ask, reading what the card reads. Null for one the AI is not asked about (a review, a mention). */
async function askOf(fetcher, item) {
  if (item.kind === 'email') {
    const thread = await fetcher(`/email/${item.email.account_id}/${item.email.id}`);
    return emailRecommendation(item, thread.latest_text || '');
  }
  if (item.kind !== 'task') return { about: [], request: null };
  const found = await fetcher(`/tasks/${item.task.id}`);
  return taskRecommendation(item, item.task, { asking: (found.thread_states || []).filter(openQuestion), response: found.agent_response });
}

/** The items already answered, as they were: one that has not changed is not read again. */
const answered = new Set();

/**
 * Asks about everything in the queue before its card is opened, so the recommendation is there when it is (SDC-346). One at a time: the
 * Mac helper answers only a few at once, and a card you open asks for its own meanwhile. Stops when the AI cannot be asked.
 */
export async function recommendAhead(fetcher, items) {
  for (const item of items) {
    const stamp = JSON.stringify([today(), item]);
    if (answered.has(stamp)) continue;
    const ask = await askOf(fetcher, item).catch(() => null);
    // Could not be read: looked at again next time.
    if (!ask) continue;
    const key = recommendationKey(ask.about, ask.request);
    if (key) {
      await recommendation(fetcher, key, { ...ask.request, today: today() });
      if (!asked(key)) return;
    }
    answered.add(stamp);
  }
}
