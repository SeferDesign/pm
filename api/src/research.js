// Research: a task that is not code (find the best open source CRMs, compare two vendors, draft a reply). `pm agent` has the AI look into
// it on the web (`claude -p`, with web search and nothing that writes), and when it is done the answer is posted as a comment on the task
// at its source, mentioning you, and the task moves to In Review (pm's own mark where the source has no such status). Nothing runs in a repository.
import { identify } from './accounts.js';
import { commentLimit, commentWriters } from './comments.js';
import { moveToReview } from './review-on-merge.js';
import { taskMarkdown } from './launch.js';

/** What the AI is asked: the task as a document, and how to answer it. Its whole reply becomes the comment. */
export function researchPrompt(task) {
  const intro = [
    'Do this task for me. It is not a coding task: use web search and reading pages, and do not write code or change any files.',
    'Look things up rather than answering from memory, and cite each source as a Markdown link.',
    'Your whole reply is posted as a comment on the task, so write it as Markdown, start with a short summary of the answer or recommendation, then the detail (a table is good for comparing options), and add no preface or sign-off.',
    'If the task is ambiguous, say what you assumed. If part of it cannot be done from the web, say which part.'
  ].join(' ');
  return `> ${intro}\n\n${taskMarkdown(task)}\n`;
}

/** The comment: a line saying what it is (after the mention the source adds), then the AI's answer. */
export function researchComment(report) {
  return `The AI finished researching this task. Here is what it found:\n\n---\n\n${String(report).trim()}`.slice(0, commentLimit);
}

/**
 * What to record when the agent reports a finished research: the answer is posted on the task (mentioning the account that reads it) and
 * the task moves to In Review. Returns what to store for the launch: `{ ok, message, url, output }`. The answer is kept either way,
 * so a comment that could not be posted still leaves it readable with the launch.
 */
export async function finishResearch({ report, task, writeAtSource, store, fetch }) {
  const reply = typeof report === 'string' ? report.trim() : '';
  const output = reply ? { status: 'completed', reply } : null;
  if (!reply) return { ok: false, message: 'The AI did not write anything', output };
  if (!task) return { ok: false, message: 'The task is gone, so there is nowhere to post the research', output };
  const add = commentWriters[task.source];
  if (!add) return { ok: false, message: `Researched, but pm cannot comment on ${task.source} tasks. The answer is kept with this launch`, output };
  let comment;
  try {
    comment = await writeAtSource(task, async (token, credential) => add(task, researchComment(reply), { token, fetch, mention: await identify(task.source, credential, fetch).catch(() => null) }));
  } catch (error) {
    return { ok: false, message: `Researched, but the comment was not posted: ${error.message}`, output };
  }
  // A task that was finished meanwhile stays finished; a source with no review status changes nothing.
  const moved = task.state === 'done' ? null : await moveToReview({ task, store, writeAtSource, fetch, markInPm: true }).catch(() => null);
  return {
    ok: true, url: comment?.url || null, output,
    message: `Posted the research on ${task.external_id}${moved ? ' and marked it In Review' : ''}`
  };
}
