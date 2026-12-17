// A task's comments, read and written at its source: GitHub (the issue's or pull request's conversation), ClickUp and Linear. They are
// not kept in pm: each is read live with the account that reads the task's project, like a pull request's standing. Jira keeps comments
// in its own document format, which pm cannot write as Markdown (the same as descriptions), so it is not covered.
//
// Every reader answers a list, oldest first, of { id, author, avatar_url, body, created_at, updated_at, url }: `body` is Markdown
// (ClickUp's is the plain text it keeps).
import { clickupAuthorization } from './sources/clickup.js';
import { linearQuery } from './sources/linear.js';
import { readOnlyHint } from './writes.js';

export const commentLimit = 65_000;

async function send(url, { method = 'GET', headers, body, fetch, what }) {
  const response = await fetch(url, {
    method,
    headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`${what}: ${data?.message || data?.err || `HTTP ${response.status}`}`), { status: response.status });
  return data;
}

/**
 * Someone to @-mention at the top of a comment (`mention`, as `identify` answers: { id, login, url }), so the source notifies them. GitHub
 * and Linear read it from the text; ClickUp needs a tag in its structured comment (see clickupAdd).
 */
export function mentionLine(source, mention) {
  if (!mention?.login) return '';
  if (source === 'linear') return mention.url ? `[@${mention.login}](${mention.url})\n\n` : `@${mention.login}\n\n`;
  return `@${mention.login}\n\n`;
}

const iso = (value) => {
  const date = new Date(/^\d+$/.test(String(value)) ? Number(value) : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};
const byTime = (left, right) => String(left.created_at).localeCompare(String(right.created_at));

// --------------------------------------------------------------------------------------------------------- GitHub

const githubHeaders = (token) => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' });

export function githubComment(comment) {
  return {
    id: String(comment.id),
    author: comment.user?.login || null,
    avatar_url: comment.user?.avatar_url || null,
    body: comment.body || '',
    created_at: iso(comment.created_at),
    updated_at: iso(comment.updated_at),
    url: comment.html_url || null
  };
}

async function githubComments(task, { token, fetch }) {
  const [repo, number] = String(task.external_id).split('#');
  const found = [];
  // 100 to a page, up to five pages: more than anyone reads on a task.
  for (let page = 1; page <= 5; page += 1) {
    const items = await send(`https://api.github.com/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`, { headers: githubHeaders(token), fetch, what: `GitHub ${task.external_id}` });
    found.push(...items.map(githubComment));
    if (items.length < 100) break;
  }
  return found.sort(byTime);
}

async function githubAdd(task, text, { token, fetch, mention }) {
  const [repo, number] = String(task.external_id).split('#');
  const body = `${mentionLine('github', mention)}${text}`;
  const made = await send(`https://api.github.com/repos/${repo}/issues/${number}/comments`, { method: 'POST', headers: githubHeaders(token), body: { body }, fetch, what: `GitHub ${task.external_id}` });
  return githubComment(made);
}

// -------------------------------------------------------------------------------------------------------- ClickUp

export function clickupComment(comment) {
  return {
    id: String(comment.id),
    author: comment.user?.username || null,
    avatar_url: comment.user?.profilePicture || null,
    body: comment.comment_text ?? '',
    created_at: iso(comment.date),
    updated_at: iso(comment.date),
    url: null
  };
}

async function clickupComments(task, { token, fetch }) {
  const answer = await send(`https://api.clickup.com/api/v2/task/${task.external_id}/comment`, { headers: { Authorization: clickupAuthorization(token) }, fetch, what: `ClickUp ${task.external_id}` });
  return (answer?.comments || []).map(clickupComment).sort(byTime);
}

async function clickupAdd(task, text, { token, fetch, mention }) {
  // A mention in ClickUp is a `tag` block in the structured comment, not an @ in the text.
  const body = mention?.id
    ? { comment: [{ type: 'tag', user: { id: Number(mention.id) } }, { text: `\n\n${text}` }], notify_all: false }
    : { comment_text: text, notify_all: false };
  const answer = await send(`https://api.clickup.com/api/v2/task/${task.external_id}/comment`, {
    method: 'POST', headers: { Authorization: clickupAuthorization(token) }, body, fetch, what: `ClickUp ${task.external_id}`
  });
  // ClickUp answers with the comment's id and day only: the rest is what was written, by the account that wrote it.
  return { id: String(answer?.id ?? ''), author: null, avatar_url: null, body: text, created_at: iso(answer?.date) || new Date().toISOString(), updated_at: iso(answer?.date) || new Date().toISOString(), url: null };
}

// --------------------------------------------------------------------------------------------------------- Linear

const linearFields = 'id body createdAt updatedAt url user { name displayName avatarUrl } botActor { name avatarUrl }';

export function linearComment(comment) {
  const who = comment.user || comment.botActor;
  return {
    id: comment.id,
    author: who?.displayName || who?.name || null,
    avatar_url: who?.avatarUrl || null,
    body: comment.body || '',
    created_at: iso(comment.createdAt),
    updated_at: iso(comment.updatedAt),
    url: comment.url || null
  };
}

async function linearComments(task, { token, fetch }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery(`query($id: String!) { issue(id: $id) { id comments(first: 100) { nodes { ${linearFields} } } } }`, { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  return found.issue.comments.nodes.map(linearComment).sort(byTime);
}

async function linearAdd(task, text, { token, fetch, mention }) {
  const what = `Linear ${task.external_id}`;
  const found = await linearQuery('query($id: String!) { issue(id: $id) { id } }', { id: task.external_id }, { token, fetch, what });
  if (!found.issue) throw Object.assign(new Error(`${what}: not found`), { status: 404 });
  const result = await linearQuery(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { ${linearFields} } } }`,
    { input: { issueId: found.issue.id, body: `${mentionLine('linear', mention)}${text}` } }, { token, fetch, what }).catch(readOnlyHint(what));
  if (!result.commentCreate?.success) throw new Error(`${what}: Linear did not accept the comment`);
  return linearComment(result.commentCreate.comment);
}

/** Read a task's comments at its source: GitHub (issues and pull requests), ClickUp and Linear. */
export const commentReaders = { github: githubComments, clickup: clickupComments, linear: linearComments };

/** Add a comment, as Markdown, to a task at its source. Answers the comment that was made. */
export const commentWriters = { github: githubAdd, clickup: clickupAdd, linear: linearAdd };
