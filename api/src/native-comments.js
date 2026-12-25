// The comments on a task made in pm (SDC-288). Every other source keeps its comments at the source and pm reads them live; a task in pm has
// no source, so pm keeps them (the `task_comments` table). They are Markdown, written and read through the same comment routes as the others,
// and a comment @-mentioning a person pm knows (`@Dana`, `@Dana Lee`, `@dana` from their email) is a notification for them.
import { excerptOf } from './mentions.js';

/** A stored comment as the comment routes answer: the same shape every source's reader gives. */
export const nativeComment = (comment) => ({
  id: String(comment.id), author: comment.author ?? null, avatar_url: null, body: comment.body, created_at: comment.created_at, updated_at: comment.edited_at || comment.updated_at, url: null,
  edited: Boolean(comment.edited_at), user_id: comment.user_id ?? null
});

export async function nativeComments(task, { store }) {
  return (await store.listTaskComments(task.id)).map(nativeComment);
}

const lower = (value) => String(value || '').trim().toLowerCase();
const nameOf = (user) => [user.first_name, user.last_name].map((part) => String(part || '').trim()).filter(Boolean).join(' ');

/** The people (from `users`, [{ id, email, first_name, last_name }]) a text @-mentions: by full name, first name or the front of their email. */
export function mentionedUsers(text, users) {
  const body = lower(text);
  return users.filter((user) => {
    const names = [nameOf(user), user.first_name, String(user.email || '').split('@')[0]].map(lower).filter((name) => name.length >= 2);
    return names.some((name) => new RegExp(`(^|[^\\w@])@${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(body));
  });
}

/** Tells each person a comment mentions (never its author) in a notification of their own. Never fails the comment. */
async function notifyMentions(store, task, comment, { userId }) {
  try {
    const people = await Promise.all((await store.listUsers()).map((user) => store.getUserProfile(user.id)));
    for (const user of mentionedUsers(comment.body, people.filter(Boolean)).filter((person) => Number(person.id) !== Number(userId))) {
      await store.recordNotification({
        kind: 'mention', key: `pm-comment:${comment.id}:${user.id}`, user_id: Number(user.id), task_id: task.id, client_id: task.client_id, project_id: task.project_id ?? null,
        title: `${comment.author ? `${comment.author} mentioned you` : 'You were mentioned'}: ${String(task.title).slice(0, 150)}`, body: `${excerptOf(comment.body)} (${task.external_id})`
      });
    }
  } catch { /* the comment is made; only the notice is not */ }
}

/** Adds a comment as `actor` (a name; null for pm itself, as when the AI answers) and keeps the task's comment activity. */
export async function addNativeComment(task, text, { store, actor = null, userId = null }) {
  const comment = await store.addTaskComment(task.id, { body: text, author: actor, user_id: userId });
  await store.refreshCommentActivity(task.id);
  await notifyMentions(store, task, comment, { userId });
  return nativeComment(comment);
}

export async function editNativeComment(task, id, text, { store }) {
  const comment = await store.updateTaskComment(task.id, id, { body: text });
  return nativeComment(comment);
}

export async function removeNativeComment(task, id, { store }) {
  const removed = await store.deleteTaskComment(task.id, id);
  if (removed) await store.refreshCommentActivity(task.id);
  return removed;
}
