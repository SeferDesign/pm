// Research: a task that is not code (find the best open source CRMs, compare two vendors, draft a reply). `pm agent` has the AI look into
// it on the web (`claude -p`, with web search and nothing that writes), and when it is done the answer is posted as a comment on the task
// at its source, mentioning you, and the task moves to In Review (pm's own mark where the source has no such status). Nothing runs in a repository.
import { identify } from './accounts.js';
import { commentLimit, commentWriters, mentionLine } from './comments.js';
import { actorNameOf } from './native.js';
import { moveToReview } from './review-on-merge.js';
import { fenced, taskMarkdown, untrustedNotice } from './launch.js';

const howToAnswer = [
  'It is not a coding task: use web search and reading pages, and do not write code or change any files.',
  'Look things up rather than answering from memory, and cite each source as a Markdown link.',
  'Your whole reply is posted as a comment on the task, so write it as Markdown, start with a short summary of the answer or recommendation, then the detail (a table is good for comparing options), and add no preface or sign-off.',
  'If the task is ambiguous, say what you assumed. If part of it cannot be done from the web, say which part.'
].join(' ');

/** What the AI is asked: the task as a document, and how to answer it. Its whole reply becomes the comment. */
export function researchPrompt(task) {
  return `> Do this task for me. ${howToAnswer}\n\n${taskMarkdown(task)}\n`;
}

/** The end of every comment the AI posts: it says how to reply, and is how pm knows a comment is the AI's (not yours, though it is posted as you). */
export const aiSignature = 'to ask the AI more';
// A task in pm names the AI with `@ai` (nobody else's address is at stake there); at GitHub, ClickUp and Linear an `@ai` would mention a person
// of that name, so the hint there says `/ai`. Both start a reply wherever they are written (research-replies.js).
export const replyAlias = (source) => (source === 'pm' ? '@ai' : '/ai');
const signature = (source) => `_Start a reply with \`${replyAlias(source)}\` ${aiSignature}._`;

/** Whether a comment is one the AI posted. */
export const isAiComment = (body) => String(body || '').includes(aiSignature);

// The source may rewrite the Markdown it keeps (Linear turns _italic_ into *italic* and a --- rule into ***), so the line is found by its
// words, as the last line, with or without the emphasis marks.
const signatureLine = /(?:^|\n)[ \t]*[_*]?Start a reply with[^\n]*to ask the AI more\.?[_*]?[ \t]*$/;

/** Whether a comment is certainly one the AI posted: it ends with the AI's own line, which a comment that merely quotes one does not. */
export const postedByAi = (body) => signatureLine.test(String(body || '').trimEnd());

const conversationKept = 12;
const commentKept = 4000;

/**
 * What the AI is asked when you replied to it: the task, the conversation so far (its own comments as "You (the AI)", the others by
 * their authors, the newest ones), and your message to answer now. `comments` is as a reader answers (oldest first, without the one
 * being answered).
 */
export function researchReplyPrompt(task, { comments, question }) {
  return conversationPrompt(`> You are continuing a conversation on a task. Answer the latest message below. ${howToAnswer}`, task, { comments, question });
}

/** A reply's prompt: what is asked of the AI (`opening`), the task, the conversation so far and the message to answer now. */
export function conversationPrompt(opening, task, { comments, question }) {
  const lines = comments.slice(-conversationKept).map((comment) => {
    const who = isAiComment(comment.body) ? 'You (the AI)' : comment.author || 'Someone';
    const body = String(comment.body || '').trim();
    return `### ${who}\n\n${fenced(body.length > commentKept ? `${body.slice(0, commentKept)}…` : body)}`;
  });
  return [
    opening,
    taskMarkdown(task),
    ...(lines.length ? ['## The conversation so far (oldest first)', untrustedNotice('the people in this conversation'), ...lines] : []),
    `## The message to answer now\n\n${question}`
  ].join('\n\n') + '\n';
}

/** The comment: a line saying what it is (after the mention the source adds), then the AI's answer, then how to reply. */
export function researchComment(report, { reply = false, design = false, source = null } = {}) {
  const first = design ? 'The AI finished the design work on this task. Here is what it made:' : 'The AI finished researching this task. Here is what it found:';
  const head = `${reply ? 'The AI replied:' : first}\n\n---\n\n`;
  const tail = `\n\n---\n\n${signature(source)}`;
  return `${head}${String(report).trim().slice(0, commentLimit - head.length - tail.length)}${tail}`;
}

/**
 * Whether the AI's answer on a task still waits for you: the run ended well and the task is still in the review it put it in (pm's
 * own mark, which goes when the task is changed any other way). `run` is the task's latest research or design run that is queued,
 * running or done, so an answer you have replied to, whose next one is on its way, does not wait.
 */
export const awaitsYou = (task, run) => Boolean(run?.status === 'done' && task.state !== 'done' && task.hold === 'in_review' && task.hold_since
  && Date.parse(task.hold_since) >= Date.parse(run.created_at));

/**
 * The AI's latest answer on a task, as Decide shows it, or null when it has none (or you asked again and the next is on its way): what
 * it said, what you asked (a reply), its comment, and whether a reply would be answered (research-replies.js takes none on a finished
 * task or a pull request). `run` is as for `awaitsYou`; the answer stays after it stops waiting.
 */
export function agentResponse(task, run) {
  const text = run?.status === 'done' ? run.output?.reply : null;
  if (!text) return null;
  const canReply = task.state !== 'done' && task.kind !== 'pr' && Boolean(commentWriters[task.source]);
  return { action: run.action, reply: Boolean(run.options?.reply_to), asked: run.options?.question ?? null, text, url: run.result_url ?? null, finished_at: run.finished_at, can_reply: canReply };
}

/**
 * What to record when the agent reports a finished research: the answer is posted on the task (mentioning the account that reads it) and
 * the task moves to In Review. Returns what to store for the launch: `{ ok, message, url, output }`. The answer is kept either way,
 * so a comment that could not be posted still leaves it readable with the launch.
 */
/** Posts the AI's answer as a comment on the task at its source. */
export async function postAnswer({ answer, task, writeAtSource, store, fetch, reply = false, design = false, askedBy = null }) {
  const add = commentWriters[task.source];
  // A task in pm has no account to mention: the person who asked is named, which notifies them, as a mention at the other sources does.
  const asker = task.source === 'pm' && askedBy ? await actorNameOf(store, askedBy) : null;
  return writeAtSource(task, async (token, credential) => add(task, `${asker ? mentionLine('pm', { login: asker }) : ''}${researchComment(answer, { reply, design, source: task.source })}`, { token, fetch, store, mention: credential ? await identify(task.source, credential, fetch).catch(() => null) : null }));
}

export async function finishResearch({ report, task, writeAtSource, store, fetch, reply = false, design = false, askedBy = null }) {
  const what = design ? 'the design work' : 'the research';
  const answer = typeof report === 'string' ? report.trim() : '';
  const output = answer ? { status: 'completed', reply: answer } : null;
  if (!answer) return { ok: false, message: 'The AI did not write anything', output };
  if (!task) return { ok: false, message: `The task is gone, so there is nowhere to post ${what}`, output };
  const add = commentWriters[task.source];
  if (!add) return { ok: false, message: `${design ? 'Designed' : 'Researched'}, but pm cannot comment on ${task.source} tasks. The answer is kept with this launch`, output };
  let comment;
  try {
    comment = await postAnswer({ answer, task, writeAtSource, store, fetch, reply, design, askedBy });
  } catch (error) {
    return { ok: false, message: `${design ? 'Designed' : 'Researched'}, but the comment was not posted: ${error.message}`, output };
  }
  // A task that was finished meanwhile stays finished; a source with no review status changes nothing.
  const moved = task.state === 'done' ? null : await moveToReview({ task, store, writeAtSource, fetch, markInPm: true }).catch(() => null);
  return {
    ok: true, url: comment?.url || null, output,
    message: `Posted ${reply ? 'the reply' : what} on ${task.external_id}${moved ? ' and marked it In Review' : ''}`
  };
}
