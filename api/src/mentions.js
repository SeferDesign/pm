// Being @-mentioned. pm's sync reads what is assigned to you and your own pull requests, so a question put to you on someone else's
// issue never reaches it. Each source says so differently:
//
//   GitHub   the notifications inbox (reasons `mention` and `team_mention`), polled with a conditional request
//   Linear   the notifications inbox (issue and comment mentions)
//   ClickUp  has no inbox: the `taskCommentPosted` webhook says a comment was written, and its text says who it tags
//
// Every reader answers a list of `{ key, source, ref, title, url, by, excerpt, at, ... }`: `key` is the same for the same mention
// (and changes when there is a newer one on the same thread), so it can be recorded, announced and dismissed once.
import { identify } from './accounts.js';
import { linearQuery } from './sources/linear.js';
import { clickupAuthorization } from './sources/clickup.js';

// A mention older than this is not news any more.
export const mentionWindowMs = 14 * 24 * 3_600_000;
const lower = (value) => String(value || '').toLowerCase();
const clip = (text, length) => (String(text).length > length ? `${String(text).slice(0, length - 1)}…` : String(text));

/** A comment's text for a line under a title: Markdown noise and runs of blanks gone, shortened. */
export const excerptOf = (text, length = 240) => clip(String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#>*_`]/g, '').replace(/\s+/g, ' ').trim(), length);

const githubHeaders = (token) => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' });

/** The page on github.com for an API address of an issue or a pull request ("…/repos/o/r/pulls/4" is "…/o/r/pull/4"). */
export function githubPage(apiUrl) {
  const match = String(apiUrl || '').match(/api\.github\.com\/repos\/([^/]+\/[^/]+)\/(issues|pulls)\/(\d+)/);
  return match ? `https://github.com/${match[1]}/${match[2] === 'pulls' ? 'pull' : 'issues'}/${match[3]}` : null;
}

// ---------------------------------------------------------------------------------------------------------- GitHub

/**
 * What GitHub's inbox says about you being mentioned (or your team) on the repositories pm follows (`repos`, "owner/name"), one
 * request per connected account. `since` ({ [login]: Last-Modified }) makes the request conditional: GitHub answers 304, which is
 * free, when nothing changed, and then `kept` says which accounts' earlier answers still stand. `earlier` is what was found before, so
 * a mention already read is not looked up again.
 */
export async function fetchGithubMentions(credentials, repos, { fetch = globalThis.fetch, since = {}, earlier = [], now = Date.now() } = {}) {
  const followed = new Set(repos.map(lower));
  const found = new Map();
  const modified = { ...since };
  const kept = [];
  let checked = 0;
  if (!followed.size) return { mentions: [], checked, modified, kept };
  for (const credential of credentials) {
    if (!credential.token) continue;
    try {
      const { login } = await identify('github', credential, fetch);
      const response = await fetch(`https://api.github.com/notifications?${new URLSearchParams({ participating: 'true', per_page: '50' })}`, {
        headers: { ...githubHeaders(credential.token), ...(since[login] && { 'If-Modified-Since': since[login] }) }, signal: AbortSignal.timeout(20_000)
      });
      if (response.status === 304) {
        checked += 1;
        kept.push(login);
        continue;
      }
      if (!response.ok) continue;
      checked += 1;
      const last = response.headers?.get?.('last-modified');
      if (last) modified[login] = last;
      let lookups = 0;
      for (const thread of await response.json()) {
        const repo = thread.repository?.full_name;
        if (!thread.unread || !['mention', 'team_mention'].includes(thread.reason) || !repo || !followed.has(lower(repo))) continue;
        if (now - Date.parse(thread.updated_at) > mentionWindowMs) continue;
        const key = `github:${thread.id}:${thread.updated_at}`;
        const known = earlier.find((item) => item.key === key);
        if (known) {
          found.set(key, known);
          continue;
        }
        const subject = thread.subject || {};
        let comment = null;
        // The newest comment says who wrote it and what it said; a mention in the issue's own text has none, so the issue itself says.
        if (lookups < 15) {
          lookups += 1;
          for (const url of [thread.subject?.latest_comment_url, thread.subject?.url]) {
            if (!url) continue;
            const read = await fetch(url, { headers: githubHeaders(credential.token), signal: AbortSignal.timeout(20_000) }).catch(() => null);
            if (read?.ok) {
              comment = await read.json().catch(() => null);
              if (comment) break;
            }
          }
        }
        const page = githubPage(subject.url);
        const number = String(subject.url || '').match(/(\d+)$/)?.[1] || null;
        found.set(key, {
          key, source: 'github', ref: number ? `${repo}#${number}` : repo, title: subject.title || repo, url: comment?.html_url || page || `https://github.com/${repo}`,
          by: comment?.user?.login || null, excerpt: excerptOf(comment?.body), at: thread.updated_at, account: login, team: thread.reason === 'team_mention'
        });
      }
    } catch {
      // This account could not be asked just now; the next look tries again.
    }
  }
  return { mentions: [...found.values()], checked, modified, kept };
}

// ---------------------------------------------------------------------------------------------------------- Linear

const mentionTypes = new Set(['issueMention', 'issueCommentMention']);

/**
 * Unread mentions in Linear's inbox, for the teams and projects pm follows (`targets`, `[{ kind, id }]`); with none followed, nothing.
 * One request per connected account.
 */
export async function fetchLinearMentions(credentials, targets, { fetch = globalThis.fetch, now = Date.now() } = {}) {
  const teams = new Set(targets.filter((target) => target.kind === 'team').map((target) => lower(target.id)));
  const projects = new Set(targets.filter((target) => target.kind === 'project').map((target) => lower(target.id)));
  const found = new Map();
  let checked = 0;
  if (!teams.size && !projects.size) return { mentions: [], checked };
  for (const credential of credentials) {
    if (!credential.token) continue;
    try {
      const data = await linearQuery(`query { notifications(first: 50) { nodes { id type createdAt readAt archivedAt actor { name displayName }
          ... on IssueNotification { issue { identifier title url team { key } project { slugId } } comment { body url } } } } }`, {}, { token: credential.token, fetch, what: 'Linear notifications' });
      checked += 1;
      for (const node of data.notifications?.nodes || []) {
        const issue = node.issue;
        if (!mentionTypes.has(node.type) || node.readAt || node.archivedAt || !issue) continue;
        if (!(teams.has(lower(issue.team?.key)) || projects.has(lower(issue.project?.slugId)))) continue;
        if (now - Date.parse(node.createdAt) > mentionWindowMs) continue;
        found.set(`linear:${node.id}`, {
          key: `linear:${node.id}`, source: 'linear', ref: issue.identifier, title: issue.title, url: node.comment?.url || issue.url,
          by: node.actor?.displayName || node.actor?.name || null, excerpt: excerptOf(node.comment?.body), at: node.createdAt
        });
      }
    } catch {
      // This account could not be asked just now; the next look tries again.
    }
  }
  return { mentions: [...found.values()], checked };
}

// --------------------------------------------------------------------------------------------------------- ClickUp

/**
 * The comments a `taskCommentPosted` webhook tells about: `{ id, at, by: { id, name }, text, tagged: [user ids and names] }`. A comment's
 * blocks are `{ text }` and, for a tag, `{ type: 'tag', user: { id, username } }`; what the webhook does not carry is read with
 * `readClickupComments`.
 */
export function clickupCommentsIn(body) {
  return (body?.history_items || []).filter((item) => item?.comment || /comment/i.test(String(item?.field || ''))).map((item) => {
    const comment = item.comment && typeof item.comment === 'object' ? item.comment : {};
    return commentOf({ ...comment, id: comment.id ?? item.id, date: comment.date ?? item.date, user: comment.user ?? item.user });
  });
}

/** One ClickUp comment (from a webhook or from `GET /task/{id}/comment`) as `{ id, at, by, text, tagged }`. */
export function commentOf(comment) {
  const blocks = Array.isArray(comment.comment) ? comment.comment : [];
  const tags = blocks.filter((block) => block?.type === 'tag' && block.user);
  const text = String(comment.comment_text ?? comment.text_content ?? blocks.map((block) => block?.text || '').join('') ?? '');
  const at = comment.date ? new Date(/^\d+$/.test(String(comment.date)) ? Number(comment.date) : comment.date) : null;
  return {
    id: String(comment.id ?? ''), at: at && !Number.isNaN(at.getTime()) ? at.toISOString() : null,
    by: comment.user ? { id: String(comment.user.id ?? ''), name: comment.user.username || comment.user.email || null } : null,
    text, tagged: tags.flatMap((block) => [String(block.user.id), lower(block.user.username)]).filter(Boolean)
  };
}

/** The comments of a task, oldest first. */
export async function readClickupComments(taskId, { token, fetch = globalThis.fetch }) {
  const response = await fetch(`https://api.clickup.com/api/v2/task/${taskId}/comment`, { headers: { Authorization: clickupAuthorization(token) }, signal: AbortSignal.timeout(20_000) });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`ClickUp ${taskId}: ${data?.err || `HTTP ${response.status}`}`), { status: response.status });
  return (data?.comments || []).map(commentOf).sort((left, right) => String(left.at).localeCompare(String(right.at)));
}

/** Whether a ClickUp comment tags you: by user id in its tag, or by "@name" in its text. `me` is `{ id, login }`. */
export function tagsYou(comment, me) {
  if (!me) return false;
  if (comment.tagged.includes(String(me.id)) || (me.login && comment.tagged.includes(lower(me.login)))) return true;
  return Boolean(me.login) && new RegExp(`(^|[^\\w])@${String(me.login).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'i').test(comment.text);
}

/**
 * What a ClickUp comment webhook means. For each connected account whose person wrote it, `mine`; for each it tags (and did not write),
 * a mention. `task` is what pm holds of it (or null: then ClickUp is asked for its name and address). Answers
 * `{ comment, mine, mentions }` for the newest comment in the webhook, or null when it carries none.
 */
export async function clickupWebhookComment(body, { credentials, task = null, fetch = globalThis.fetch }) {
  if (body?.event !== 'taskCommentPosted' || !body.task_id) return null;
  const reachable = credentials.filter((credential) => credential.token);
  let comments = clickupCommentsIn(body).filter((comment) => comment.text || comment.tagged.length);
  // A webhook that does not carry the comment's words: ask for the task's newest comment.
  if (!comments.length && reachable.length) {
    for (const credential of reachable) {
      const read = await readClickupComments(body.task_id, { token: credential.token, fetch }).catch(() => null);
      if (read?.length) {
        comments = [read.at(-1)];
        break;
      }
    }
  }
  const comment = comments.at(-1);
  if (!comment) return null;
  const people = [];
  for (const credential of reachable) people.push(await identify('clickup', credential, fetch).catch(() => null));
  const you = people.filter(Boolean);
  const mine = you.some((me) => comment.by && (String(me.id) === comment.by.id || lower(me.login) === lower(comment.by.name)));
  let name = task?.title || null;
  let url = task?.url || null;
  const mentioned = !mine && you.some((me) => tagsYou(comment, me));
  if (mentioned && (!name || !url) && reachable.length) {
    const read = await fetch(`https://api.clickup.com/api/v2/task/${body.task_id}`, { headers: { Authorization: clickupAuthorization(reachable[0].token) }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const data = read?.ok ? await read.json().catch(() => null) : null;
    name ||= data?.name || null;
    url ||= data?.url || null;
  }
  const mention = mentioned ? {
    key: `clickup:${body.task_id}:${comment.id || comment.at}`, source: 'clickup', ref: task?.external_id || String(body.task_id), title: name || `Task ${body.task_id}`,
    url: url || `https://app.clickup.com/t/${body.task_id}`, by: comment.by?.name || null, excerpt: excerptOf(comment.text), at: comment.at || new Date().toISOString()
  } : null;
  return { comment, mine, mention };
}
