// Sends a pull request's failing checks and its AI review's findings back to the agent that wrote it, where the project turns that on
// (`auto_fix`). It only writes to a thread that is still open and has stopped, waits for that agent to have had its turn before writing
// again, and gives up after a few rounds so a fix that does not take is left for you.

import { presentReview } from './ai-review.js';
import { followUpPrompt } from './pulls.js';

/** How many times each kind (checks, review) is sent for one pull request before it is left to you. */
export const maxRounds = 2;
// GitHub is not asked about the same pull request again this soon, unless its agent has had a turn since.
const readEveryMs = 2 * 60_000;
const open = (state) => String(state || '').toLowerCase() === 'open';
const at = (value) => Date.parse(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`);

/** Whether no thread of the task is working, asking or waiting on something it started (a pull request it watches is its own to fix). */
export const stopped = (threads) => threads.every((thread) => ['idle', 'settled'].includes(thread.status) && !thread.question && !['process', 'question', 'watch'].includes(thread.reason));

const reference = (task) => (['linear', 'jira', 'pm'].includes(task.source) ? task.external_id
  : task.source === 'clickup' ? `CU-${task.external_id}`
    : task.source === 'github' && task.kind === 'issue' ? `#${String(task.external_id).split('#').pop()}` : null);

export function createAutoFix({ store, details, sendFindings, queueMessage }) {
  const reads = new Map();

  async function run(task, fresh) {
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    if (!project?.auto_fix) return;
    const threads = await store.listThreads(task.id);
    // Only a pull request one of the task's agents opened, and only while that agent's thread is open to be written to.
    const author = threads.find((thread) => thread.pr_url && open(thread.pr_state) && thread.status !== 'settled');
    if (!author || !stopped(threads)) return;
    const url = author.pr_url;
    const fixes = (await store.listPrFixes(task.id)).filter((fix) => fix.pr_url === url);
    const last = fixes.filter((fix) => fix.kind !== 'gave_up')[0];
    // The agent has to have had a turn since the last thing it was sent.
    if (last && !(author.status_since && at(author.status_since) > at(last.created_at))) return;
    const rounds = (kind) => fixes.filter((fix) => fix.kind === kind).length;

    const turn = `${author.status_since}`;
    const held = reads.get(url);
    if (!fresh && held && held.turn === turn && Date.now() - held.at < readEveryMs) return;
    reads.set(url, { turn, at: Date.now() });
    const pull = await details(task, url);
    if (pull.state !== 'open') return;

    if (pull.pr_checks === 'failing') {
      if (rounds('checks') >= maxRounds) return giveUp(task, url, fixes);
      // Once for each commit: the same failures are not sent twice.
      if (!await store.addPrFix({ taskId: task.id, prUrl: url, headSha: pull.head_sha, kind: 'checks' })) return;
      await queueMessage({ task_id: task.id, thread_id: author.thread_id, text: followUpPrompt('fix_ci', pull, { ref: reference(task) }) });
      return;
    }

    const review = (await store.listReviews(task.id)).map((row) => presentReview(row)).find((row) => row.pr_url === url);
    // A review of an older commit may be about code that is gone.
    if (review?.status !== 'changes' || review.sent_at || review.dismissed_at || review.head_sha !== pull.head_sha) return;
    if (rounds('review') >= maxRounds) return;
    if (!await store.addPrFix({ taskId: task.id, prUrl: url, headSha: pull.head_sha, kind: 'review' })) return;
    await sendFindings(task, review, review.findings.flatMap((finding, index) => (finding.level === 'must_fix' ? [index] : [])));
  }

  /** Says once that the checks still fail after every round. */
  async function giveUp(task, url, fixes) {
    if (fixes.some((fix) => fix.kind === 'gave_up') || !await store.addPrFix({ taskId: task.id, prUrl: url, headSha: '', kind: 'gave_up' })) return;
    await store.recordNotification?.({
      kind: 'agent', task_id: task.id, client_id: task.client_id ?? null, project_id: task.project_id ?? null, url: `/tasks/${task.id}`,
      title: `Checks still failing: ${String(task.title).slice(0, 150)}`, body: `Sent to the agent ${maxRounds} times`
    });
  }

  /** Looks at a task after news of it (`fresh`: something changed that is not the agent's turn, such as a review). Never throws: it must not fail the report that noticed. */
  return {
    async check(task, { fresh = false } = {}) {
      if (!task || task.state === 'done' || task.kind === 'pr') return;
      try {
        await run(task, fresh);
      } catch (error) {
        console.error(`auto fix of task ${task.id} failed: ${error.message}`);
      }
    }
  };
}
