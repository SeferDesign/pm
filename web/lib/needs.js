// Needs Me's list beside the card (wide screens): what a row says, and which item is selected.

/** What a row says under its title and beside it: `{ title, client, ref, at }` (`client` is a task, for its dot; `at` a time, when known). */
export function needsRow(item) {
  if (item.kind === 'review_request') return { title: item.request.title, ref: `${item.request.repo}#${item.request.number}`, at: item.request.updated_at ?? null };
  if (item.kind === 'mention') return { title: item.mention.title, ref: item.mention.ref || item.mention.by || null, at: item.mention.at ?? null };
  if (item.kind === 'email') return { title: item.email.subject, ref: item.email.from_name || null, at: item.email.at ?? null };
  const { task } = item;
  const at = { agents: task.thread_since, assigned: task.assigned_at, wrap_up: item.merged_at, replies: task.last_comment_at }[item.section] ?? null;
  return { title: task.title, client: task.client_slug ? task : null, ref: task.client_name || task.project_name || null, at };
}

/** The selected item: the one with `key`, else (it has gone) whatever now stands where it was, at `index`. */
export function selectedItem(items, key, index = 0) {
  return items.find((item) => item.key === key) ?? items[Math.min(Math.max(index, 0), items.length - 1)] ?? null;
}

/** The key `by` steps from `key` (↑ and ↓ stop at the ends). */
export function steppedKey(items, key, by) {
  const at = items.findIndex((item) => item.key === key);
  return items[Math.min(Math.max(at + by, 0), items.length - 1)]?.key ?? null;
}

/** What is selected once `key` is decided: the one after it, else the one before. */
export function keyAfter(items, key) {
  const at = items.findIndex((item) => item.key === key);
  return (items[at + 1] ?? items[at - 1])?.key ?? null;
}
