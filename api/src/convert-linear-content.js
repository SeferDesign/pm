// After a project's Linear tasks are in pm (convert-linear.js): bring over what Linear kept for them that pm would otherwise only read from
// there: each task's comments (into pm's own, as Markdown, with their author and time) and the pictures in its description and comments,
// which Linear keeps private (uploads.linear.app) and pm stores itself so they still show once the issue is gone. A few tasks are done per
// call, so a long project shows its progress and no request runs for minutes. A task whose content did not all come over is listed with
// why, and doing it again takes up only those (the comments of such a task are copied afresh, never twice).
import { credentialsFor, readWithCredentials } from './accounts.js';
import { linearComments } from './comments.js';
import { fetchLinearImage, linearUploadUrl } from './linear-images.js';
import { imageLimits, newImageToken, sniffImage } from './images.js';
import { linearAuthorization } from './sources/linear.js';

const uploadPattern = /https:\/\/uploads\.linear\.app\/[^\s)"'<>\]]+/g;
export const picturesIn = (text) => [...new Set(String(text ?? '').match(uploadPattern) ?? [])];

/** Keeps the picture at a Linear address in pm's own storage and answers with its new address. Throws a plain reason when it cannot. */
async function keepPicture(address, { project, credentials, fetch, images, apiUrl }) {
  const url = linearUploadUrl(address) ?? (() => { throw new Error('not an address pm can read'); })();
  const image = await readWithCredentials(credentialsFor(project, 'linear', credentials), (token) => fetchLinearImage(url, linearAuthorization(token), { fetch }), { what: 'This picture' });
  if (image.data.length > imageLimits.bytes) throw new Error('larger than the 5 MB pm keeps');
  const kind = sniffImage(image.data) ?? (() => { throw new Error('not a picture of a kind pm keeps (PNG, JPEG, WebP or GIF)'); })();
  return images.put({ token: newImageToken(), ext: kind.ext, type: kind.type, bytes: image.data }, { apiUrl });
}

/** One task's content. Returns what to remember about it: `{ content: 'done' | 'partial' | 'failed', comments: [ids], pictures: n, problems: [text] }`. */
async function copyTask(store, project, item, before, context) {
  const problems = [];
  const task = await store.getTask(item.task_id);
  if (!task) return { content: 'done', comments: [], pictures: 0, problems };

  // Comments copied by an earlier try are removed first, so doing it again never doubles them.
  for (const id of before?.comments ?? []) await store.deleteTaskComment(task.id, id);
  let comments = [];
  try {
    comments = await readWithCredentials(credentialsFor(project, 'linear', context.credentials), (token) => linearComments({ external_id: item.external_id }, { token, fetch: context.fetch }), { what: `Linear ${item.external_id}` });
  } catch (error) {
    problems.push(`comments: ${error.message}`);
  }

  const kept = new Map();
  let pictures = 0;
  for (const address of picturesIn([task.body, ...comments.map((comment) => comment.body)].join('\n'))) {
    try {
      kept.set(address, await keepPicture(address, { project, ...context }));
      pictures += 1;
    } catch (error) {
      problems.push(`picture ${address.split('/').slice(-1)[0].slice(0, 40)}: ${error.message}`);
    }
  }
  const rewrite = (text) => [...kept].reduce((result, [from, to]) => result.split(from).join(to), String(text ?? ''));

  if (kept.size && task.body && rewrite(task.body) !== task.body) await store.updateTask(task.id, { body: rewrite(task.body) });
  const ids = [];
  for (const comment of comments) {
    const made = await store.addTaskComment(task.id, { body: rewrite(comment.body), author: comment.author, at: comment.created_at ?? new Date() });
    ids.push(made.id);
  }
  if (comments.length || before?.comments?.length) await store.refreshCommentActivity(task.id, { mine: false });
  const failedComments = problems.some((problem) => problem.startsWith('comments:'));
  return { content: problems.length ? (failedComments && !ids.length ? 'failed' : 'partial') : 'done', comments: ids, pictures, problems };
}

/**
 * Copies the content of up to `limit` tasks of a conversion that have not had it (or whose last try did not all come over, when `retry`).
 * `after` (the `last` of the call before) skips what that pass already did, so a retry takes each failed task once. Answers
 * `{ done, remaining, last, failed: [{ id, external_id, problems }] }`; the record keeps each task's result.
 */
export async function copyConversionContent(store, project, conversion, { credentials, fetch, images, apiUrl, limit = 10, retry = false, after = 0 }) {
  if (conversion.status !== 'converted') return { done: 0, remaining: 0, failed: [] };
  const followUp = conversion.follow_up ?? {};
  const wanted = (item) => !followUp[item.task_id]?.content || (retry && followUp[item.task_id].content !== 'done');
  const due = [...conversion.items].sort((a, b) => a.task_id - b.task_id).filter((item) => item.task_id > after && wanted(item));
  const batch = due.slice(0, limit);
  for (const item of batch) {
    const result = await copyTask(store, project, item, followUp[item.task_id], { credentials, fetch, images, apiUrl });
    followUp[item.task_id] = { ...followUp[item.task_id], ...result };
    await store.saveConversionFollowUp(conversion.id, followUp);
  }
  const failed = conversion.items.filter((item) => followUp[item.task_id]?.content && followUp[item.task_id].content !== 'done')
    .map((item) => ({ id: item.task_id, external_id: item.external_id, problems: followUp[item.task_id].problems }));
  return { done: batch.length, remaining: due.length - batch.length, last: batch.at(-1)?.task_id ?? after, failed };
}

/** What undoing a conversion takes back of the content: the comments it copied (the pictures stay stored, harmlessly). */
export async function removeCopiedComments(store, conversion) {
  for (const [taskId, result] of Object.entries(conversion.follow_up ?? {})) {
    for (const id of result.comments ?? []) await store.deleteTaskComment(Number(taskId), id);
  }
}
