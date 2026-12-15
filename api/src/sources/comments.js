// What each source says of a task's comments, as the fields pm keeps: how many there are (null when the source does not say), when the
// newest was written and by whom. `comment_author_id` is only for working out whether that was you (see `markMine`); it is never kept.

/** From a GitHub GraphQL issue or pull request: `comments(last: 1) { totalCount nodes { createdAt author { login } } }`. */
export function commentFields(node) {
  const last = node?.comments?.nodes?.[0];
  return {
    comment_count: Number.isFinite(node?.comments?.totalCount) ? node.comments.totalCount : null,
    last_comment_at: last?.createdAt || null,
    last_comment_by: last?.author?.login || null,
    comment_author_id: last?.author?.login || null
  };
}


const same = (left, right) => left != null && right != null && String(left).toLowerCase() === String(right).toLowerCase();

/**
 * Says, for each task whose newest comment is known, whether that comment was written by you: `who()` asks who the account reading
 * the source is ({ id, login }, or null), and is only called when some task has a comment to be told apart (most syncs do not need it).
 */
export async function markMine(tasks, who) {
  if (!tasks.some((task) => task.last_comment_at)) return tasks;
  const me = await who();
  for (const task of tasks) {
    if (!('last_comment_at' in task)) continue;
    task.last_comment_mine = Boolean(task.last_comment_at && me && (same(task.comment_author_id, me.id) || same(task.comment_author_id, me.login) || same(task.last_comment_by, me.login)));
  }
  return tasks;
}
