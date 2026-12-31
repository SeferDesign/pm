import { findingsMessage, presentReview } from '../ai-review.js';
import { fail, text } from './inputs.js';

/** AI reviews of a task's pull requests: asking for one, sending its findings to the agent that wrote the code, and dismissing it. */
export function aiReviewRoutes({ aiReviews, agentStatus, findTask, sendFindings, store, v1 }) {
  const reviewOf = async (task, id) => {
    const review = presentReview(await store.getReview(id));
    return review && review.task_id === task.id ? review : fail(404, 'Review not found');
  };
  // { url? }: one of the task's open pull requests; without it, the newest.
  v1.post('/tasks/:id/reviews', async (req, res) => {
    const review = await aiReviews.start(await findTask(req.params.id), { url: text(req.body?.url) });
    res.status(201).json({ review, agent: await agentStatus() });
  });
  // { findings: [index, …] }: written to the author's thread, or to a new agent on the pull request when no thread is open.
  v1.post('/tasks/:id/reviews/:review/send', async (req, res) => {
    const task = await findTask(req.params.id);
    const review = await reviewOf(task, req.params.review);
    const chosen = [...new Set(Array.isArray(req.body?.findings) ? req.body.findings : [])].filter((index) => Number.isInteger(index) && review.findings[index]);
    if (!chosen.length) fail(400, 'findings must name at least one finding');
    if (review.sent_at) fail(409, 'Those findings were already sent');
    const { queued, sent } = await sendFindings(task, review, chosen, req.authUserId);
    res.status(201).json({ review: presentReview(sent), agent: queued.agent, launch: queued.launch });
  });
  v1.post('/tasks/:id/reviews/:review/dismiss', async (req, res) => {
    const task = await findTask(req.params.id);
    const review = await reviewOf(task, req.params.review);
    res.json({ review: presentReview(await store.updateReview(review.id, { dismissed_at: new Date().toISOString() })) });
  });
}

/** Writes the chosen findings to the author's thread, or to a new agent on the pull request when no thread is open, and marks them sent. */
export function findingsSender({ queueAgent, queueMessage, store }) {
  return async (task, review, chosen, userId = null) => {
    const ref = ['linear', 'jira', 'pm'].includes(task.source) ? task.external_id : task.source === 'clickup' ? `CU-${task.external_id}` : null;
    const message = findingsMessage(review, chosen.map((index) => review.findings[index]), { ref });
    const threads = (await store.listThreads(task.id)).filter((thread) => thread.status !== 'settled');
    const author = threads.find((thread) => thread.pr_url === review.pr_url || (thread.pulls || []).some((pull) => pull.url === review.pr_url));
    const queued = author
      ? await queueMessage({ task_id: task.id, thread_id: author.thread_id, text: message })
      : await queueAgent(task, `Check out the branch of the pull request ${review.pr_url} and continue it there.\n\n${message}`, userId);
    const sent = await store.updateReview(review.id, { sent: chosen, sent_at: new Date().toISOString() });
    return { queued, sent };
  };
}
