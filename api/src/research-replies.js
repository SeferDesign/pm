// A conversation with the AI in a task's comments. Its answer is posted as you (pm only holds your credentials), so a comment starting with
// `@ai` (or `/ai`; also `agent`, `bot` and `pm`) is how you talk back: pm queues another research with the conversation so far and your message,
// and the answer is posted as the next comment. Only comments by one of your own accounts count, so nobody else on a shared task can start
// the AI. The AI's own comments end with a line saying how to reply (research.js), which is how they are told from yours, and they never
// start with an alias, so an answer cannot start another. On a task in pm `@ai` is what the AI's hint says, as nobody's address is at stake
// there; at GitHub, ClickUp and Linear an `@ai` would mention a person of that name, so the hint says `/ai` (both work everywhere).
//
// It is heard two ways: a comment made from pm (the task page) and a webhook for a comment made at the source (GitHub, Linear, ClickUp).
// Either way a comment starts one reply at most (the launch keeps the comment's id).
import { identify } from './accounts.js';
import { commentReaders, commentWriters } from './comments.js';
import { clickupCommentsIn } from './mentions.js';
import { researchReplyPrompt } from './research.js';
import { linearQuery } from './sources/linear.js';

export const aliases = ['ai', 'agent', 'bot', 'pm'];
const start = new RegExp(`^\\s*[@/](?:${aliases.join('|')})(?![\\w-])[\\s:,.-]*`, 'i');

/** What a comment asks of the AI (its text after the alias), or null when it does not start with one, or says nothing more. */
export function askedOfAi(text) {
  const found = start.exec(String(text || ''));
  return found ? String(text).slice(found[0].length).trim() || null : null;
}

const lower = (value) => String(value ?? '').toLowerCase();

/**
 * `queue(task, { prompt, replyTo })` starts the research (it is the launch route's, so a reply is started like any other, in the
 * app chosen for the project, with the task marked started at its source).
 */
export function createResearchReplies({ store, taskForLaunch, writeAtSource, credentialsNow, queue, fetch, log = console }) {
  async function isMine(source, author) {
    if (!author) return false;
    for (const credential of (await credentialsNow())[source] || []) {
      if (!credential.token) continue;
      const me = await identify(source, credential, fetch).catch(() => null);
      if (me && lower(me.login) === lower(author)) return true;
    }
    return false;
  }

  /**
   * Starts the AI on one comment: `commentId` is the comment at the task's source. `trusted` is for a comment pm just made as you (so who
   * wrote it is known); one from a webhook is checked. Answers the queued launch, or null when it is not for the AI (or already started).
   */
  async function answer({ task, commentId, trusted = false, question = null, askedBy = null }) {
    if (!task || task.state === 'done' || task.kind === 'pr') return null;
    const read = commentReaders[task.source];
    if (!read || !commentWriters[task.source] || !commentId) return null;
    if (await store.hasReplyLaunch(task.id, String(commentId))) return null;
    const comments = await writeAtSource(task, (token) => read(task, { token, fetch, store }));
    // ClickUp's webhook does not always name the comment as its list does: its newest one is the one.
    const found = comments.find((comment) => comment.id === String(commentId)) || (task.source === 'clickup' ? comments.at(-1) : null);
    const asked = question ?? askedOfAi(found?.body);
    if (!asked) return null;
    if (!trusted && !(found && await isMine(task.source, found.author))) return null;
    const earlier = comments.filter((comment) => comment !== found && comment.id !== String(commentId));
    return queue(task, { prompt: researchReplyPrompt(await taskForLaunch(task), { comments: earlier, question: asked }), replyTo: String(commentId), askedBy, question: asked });
  }

  /** The task a webhook's comment is on, and the comment: `null` for an event that is not a new comment. */
  async function eventOf(source, body) {
    if (source === 'github' && body?.action === 'created' && body.comment && body.issue && body.repository?.full_name) {
      const task = await store.getTaskByExternalId('github', `${body.repository.full_name}#${body.issue.number}`);
      return { task, id: String(body.comment.id), text: body.comment.body };
    }
    if (source === 'linear' && body?.type === 'Comment' && body.action === 'create' && body.data?.issueId) {
      // The webhook names the issue by its id; pm knows it by its identifier (ENG-12).
      for (const credential of (await credentialsNow()).linear || []) {
        if (!credential.token) continue;
        const found = await linearQuery('query($id: String!) { issue(id: $id) { identifier } }', { id: body.data.issueId }, { token: credential.token, fetch }).catch(() => null);
        if (found?.issue) return { task: await store.getTaskByExternalId('linear', found.issue.identifier), id: String(body.data.id), text: body.data.body };
      }
      return null;
    }
    if (source === 'clickup' && body?.event === 'taskCommentPosted' && body.task_id) {
      const comment = clickupCommentsIn(body).at(-1);
      return { task: await store.getTaskByExternalId('clickup', String(body.task_id)), id: comment?.id || 'latest', text: comment?.text ?? '' };
    }
    return null;
  }

  return {
    answer,
    /** A comment pm just made (the task page): starts a reply when it starts with an alias. Answers the queued launch, or null. */
    async afterComment(task, comment, textOfIt) {
      const question = askedOfAi(textOfIt);
      if (!question) return null;
      return answer({ task, commentId: comment.id, trusted: true, question, askedBy: comment.user_id ?? null }).catch((error) => { log.error?.(`research reply on ${task.external_id} failed: ${error.message}`); return null; });
    },
    /** A webhook from a source: starts a reply when it is a comment of yours that starts with an alias. */
    async onWebhook(source, body) {
      const event = await eventOf(source, body);
      // A webhook that does not carry the words (ClickUp's sometimes) is looked at in the task's comments.
      if (!event?.task || (event.text && !askedOfAi(event.text))) return null;
      return answer({ task: event.task, commentId: event.id }).catch((error) => { log.error?.(`research reply on ${event.task.external_id} failed: ${error.message}`); return null; });
    }
  };
}
