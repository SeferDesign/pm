import { mapLimit, tooMany } from './limits.js';
import { jiraProgress } from './progress.js';

// Jira Cloud as a task source. A Jira account is a site (acme.atlassian.net), an email and an API token (made at
// id.atlassian.com/manage-profile/security/api-tokens); pm keeps the three together, encrypted, as the account's token. A
// project follows Jira projects by key ("WEB"), and its open issues become tasks.

const maxResults = 100;

/** The site, email and token an account holds. */
export function parseJiraToken(token) {
  try {
    const { site, email, token: secret } = JSON.parse(String(token));
    if (site && email && secret) return { site: normalizeSite(site), email, token: secret };
  } catch {
    // fall through
  }
  throw Object.assign(new Error('Jira: the account has no site, email and API token. Connect it again under Accounts'), { status: 401 });
}

/** What an account keeps as its token: the three things a Jira call needs, as one text. */
export const jiraCredential = ({ site, email, token }) => JSON.stringify({ site: normalizeSite(site), email: String(email).trim(), token: String(token).trim() });

/** "acme.atlassian.net" from "https://acme.atlassian.net/jira/…", "acme", or "acme.atlassian.net". */
export function normalizeSite(value) {
  const text = String(value || '').trim().replace(/^https?:\/\//i, '').split(/[/?#]/)[0].toLowerCase();
  if (!text) return '';
  return /\./.test(text) ? text : `${text}.atlassian.net`;
}

export const jiraHeaders = ({ email, token }) => ({ Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, Accept: 'application/json' });

/** One call to Jira's REST API. 401/403/404 carry their status, so another connected account gets a turn. */
export async function jiraRequest(credential, path, { method = 'GET', body, fetch = globalThis.fetch, what = 'Jira' } = {}) {
  const { site, ...auth } = parseJiraToken(credential);
  const response = await fetch(`https://${site}/rest/api/3${path}`, {
    method,
    headers: { ...jiraHeaders(auth), ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.errorMessages?.[0] || Object.values(data?.errors || {})[0] || data?.message || `HTTP ${response.status}`;
    throw Object.assign(new Error(`${what}: ${detail}`), { status: response.status });
  }
  return data;
}

const kinds = ['project'];

/**
 * A Jira project to follow, from a key ("WEB"), "project:WEB", or a link to the project or one of its issues
 * (https://acme.atlassian.net/browse/WEB-12, …/jira/software/projects/WEB/boards/1). Returns { kind: 'project', id } or null.
 */
export function normalizeJiraTarget(value) {
  if (!value) return null;
  if (typeof value === 'object') return kinds.includes(value.kind) && /^[A-Za-z][A-Za-z0-9_]{1,19}$/.test(String(value.id || '')) ? { kind: 'project', id: String(value.id).toUpperCase() } : null;
  const text = String(value).trim();
  const key = text.match(/^(?:project:\s*)?([A-Za-z][A-Za-z0-9_]{1,19})$/i)
    || text.match(/\/browse\/([A-Za-z][A-Za-z0-9_]+)(?:-\d+)?(?:[/?#]|$)/i)
    || text.match(/\/projects\/([A-Za-z][A-Za-z0-9_]+)(?:[/?#]|$)/i);
  return key ? { kind: 'project', id: key[1].toUpperCase() } : null;
}

/** Jira's rich text (Atlassian Document Format) as plain Markdown-ish text. */
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  const inner = () => (node.content || []).map(adfToText).join('');
  switch (node.type) {
    case 'text': return node.text || '';
    case 'hardBreak': return '\n';
    case 'paragraph': return `${inner()}\n\n`;
    case 'heading': return `${'#'.repeat(node.attrs?.level || 2)} ${inner()}\n\n`;
    case 'bulletList': return `${(node.content || []).map((item) => `- ${adfToText(item).trim()}`).join('\n')}\n\n`;
    case 'orderedList': return `${(node.content || []).map((item, index) => `${index + 1}. ${adfToText(item).trim()}`).join('\n')}\n\n`;
    case 'listItem': return inner();
    case 'codeBlock': return `\`\`\`\n${inner()}\n\`\`\`\n\n`;
    case 'blockquote': return `${inner().trim().split('\n').map((line) => `> ${line}`).join('\n')}\n\n`;
    case 'mention': return node.attrs?.text || '';
    case 'inlineCard': return node.attrs?.url || '';
    default: return inner();
  }
}

const priorities = { highest: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Low' };

/** Jira's `comment` field: how many comments, and the newest (the list is oldest first; when it holds fewer than the total, the newest is not in it). */
function jiraComments(comment) {
  if (!comment) return {};
  const all = comment.comments || [];
  const last = all.length >= Number(comment.total ?? all.length) ? all.at(-1) : null;
  return {
    comment_count: Number.isFinite(comment.total) ? comment.total : all.length,
    last_comment_at: last?.created || null,
    last_comment_by: last?.author?.displayName || null,
    comment_author_id: last?.author?.accountId || null
  };
}

/** An issue as a pm task. `site` makes its link. */
export function mapIssue(issue, site) {
  const fields = issue.fields || {};
  const category = fields.status?.statusCategory?.key;
  const estimate = fields.timeoriginalestimate ? Math.round(fields.timeoriginalestimate / 60) : null;
  return {
    external_id: issue.key,
    kind: 'issue',
    title: fields.summary || issue.key,
    body: adfToText(fields.description).trim() || null,
    status: fields.status?.name || 'open',
    state: category === 'done' ? 'done' : category === 'indeterminate' ? 'active' : 'open',
    url: site ? `https://${site}/browse/${issue.key}` : null,
    labels: fields.labels || [],
    assignees: fields.assignee ? [fields.assignee.displayName || fields.assignee.emailAddress].filter(Boolean) : [],
    priority: fields.priority?.name ? priorities[String(fields.priority.name).toLowerCase()] || fields.priority.name : null,
    due_date: fields.duedate || null,
    source_estimate_minutes: estimate,
    source_created_at: fields.created || null,
    source_updated_at: fields.updated || null,
    section: fields.project?.name || null,
    parent_external_id: fields.parent?.key || null,
    parent_title: fields.parent?.fields?.summary || null,
    author: fields.reporter?.displayName || fields.creator?.displayName || null,
    ...jiraComments(fields.comment),
    ...jiraProgress(fields)
  };
}

const issueFields = ['summary', 'description', 'status', 'priority', 'duedate', 'labels', 'assignee', 'parent', 'created', 'updated', 'timeoriginalestimate', 'project', 'reporter', 'creator', 'comment', 'subtasks'];

/**
 * The open issues of these Jira projects ({ targets, tasks }; the targets come back with their names filled in). With
 * `assignedToMe`, only those assigned to whoever the token belongs to. A project this token can't see is an error (status 404), so
 * another connected account gets a turn.
 */
export async function fetchJiraIssues(targets, { token, fetch = globalThis.fetch, assignedToMe = false, maxPages = 10 }) {
  const { site } = parseJiraToken(token);
  const keys = targets.map((target) => target.id);
  // The projects' names are asked for while the issues are read: neither waits on the other.
  const named = mapLimit(keys, 4, async (key) => [key, (await jiraRequest(token, `/project/${encodeURIComponent(key)}`, { fetch, what: `Jira ${key}` })).name]);
  // A name that can not be read ends the sync, as when they were asked first; the read below must not leave this one unheard.
  named.catch(() => {});
  const jql = `project in (${keys.map((key) => `"${key}"`).join(', ')}) AND statusCategory != Done${assignedToMe ? ' AND assignee = currentUser()' : ''} ORDER BY updated DESC`;
  const readIssues = async () => {
    const found = [];
    let next = null;
    for (let page = 0; page < maxPages; page += 1) {
      const params = new URLSearchParams({ jql, maxResults: String(maxResults), fields: issueFields.join(',') });
      if (next) params.set('nextPageToken', next);
      const result = await jiraRequest(token, `/search/jql?${params}`, { fetch, what: 'Jira' });
      found.push(...(result.issues || []).map((issue) => mapIssue(issue, site)));
      next = result.nextPageToken;
      if (!next || result.isLast) return found;
    }
    throw tooMany('Jira', maxPages * maxResults);
  };
  const [names, tasks] = await Promise.all([named.then((pairs) => new Map(pairs)), readIssues()]);
  return {
    targets: targets.map((target) => ({ ...target, name: names.get(target.id) || target.name, url: `https://${site}/browse/${target.id}` })),
    tasks
  };
}
