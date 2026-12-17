import { createHash } from 'node:crypto';
import { githubHeaders } from '../github-headers.js';
import { addPullRequestStatus } from '../pulls.js';
import { mapLimit, tooMany } from './limits.js';
import { commentFields } from './comments.js';
import { githubProgress } from './progress.js';

// GitHub: a project's open issues and pull requests, read with a token. Changes (start, done) live in writes.js.
const repoPattern = /^[\w.-]+\/[\w.-]+$/;

/** "acme/site", "https://github.com/acme/site", or "git@github.com:acme/site.git" -> "acme/site". */
export function normalizeRepo(value) {
  if (!value) return null;
  const text = String(value).trim()
    .replace(/^git@github\.com:/, '')
    .replace(/^https?:\/\/(www\.)?github\.com\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '')
    .split('/').slice(0, 2).join('/');
  return repoPattern.test(text) ? text : null;
}

export function mapIssue(repo, issue) {
  const pull = Boolean(issue.pull_request);
  return {
    external_id: `${repo}#${issue.number}`,
    kind: pull ? 'pr' : 'issue',
    title: issue.title,
    body: issue.body || null,
    status: pull && issue.draft ? 'draft' : 'open',
    // An open pull request is work under way.
    state: issue.state === 'closed' ? 'done' : pull ? 'active' : 'open',
    url: issue.html_url,
    labels: (issue.labels || []).map((label) => (typeof label === 'string' ? label : label.name)).filter(Boolean),
    assignees: (issue.assignees || []).map((user) => user.login),
    // Who wrote it: a pull request you wrote is yours, assigned to you or not.
    author: issue.user?.login || null,
    due_date: issue.milestone?.due_on ? issue.milestone.due_on.slice(0, 10) : null,
    source_created_at: issue.created_at || null,
    source_updated_at: issue.updated_at || null,
    number: issue.number,
    // Sub-issues done of all (GitHub counts them for the parent, so no read of their own).
    ...(pull ? {} : githubProgress(issue))
  };
}

/**
 * The open pull requests `login` wrote or has been asked to review, as tasks: a pull request is yours without being assigned to you.
 * (Asked to review means a review request still waiting: it drops off the list once you have reviewed.)
 */
async function fetchOwnPulls(repo, login, { token, fetch, maxPages, etags }) {
  const mine = String(login).toLowerCase();
  const tasks = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const query = new URLSearchParams({ state: 'open', per_page: '100', page: String(page) });
    const pulls = await getList(`https://api.github.com/repos/${repo}/pulls?${query}`, { token, fetch, etags, repo });
    for (const pull of pulls) {
      const involved = [pull.user?.login, ...(pull.requested_reviewers || []).map((user) => user.login)].some((name) => String(name).toLowerCase() === mine);
      if (involved) tasks.push(mapIssue(repo, { ...pull, pull_request: {} }));
    }
    if (pulls.length < 100) return tasks;
  }
  throw tooMany(`GitHub ${repo}`, maxPages * 100);
}

/**
 * What GitHub last answered to a list, by token and address, with the ETag it came with. Asked again with `If-None-Match`, GitHub
 * answers 304 when nothing changed, and does not count that against the rate limit. Kept in memory: a restart reads everything once.
 */
export function createEtagCache({ limit = 300, maxAgeMs = 30 * 60_000, now = Date.now } = {}) {
  const held = new Map();
  return {
    // An answer is trusted for half an hour at most, then read in full once: a change an ETag did not show cannot last longer than that.
    get(key) {
      const entry = held.get(key);
      return entry && now() - entry.at < maxAgeMs ? entry : undefined;
    },
    set(key, entry) {
      held.delete(key);
      held.set(key, { at: now(), ...entry });
      // The least recently used go first, so the cache cannot grow without end.
      while (held.size > limit) held.delete(held.keys().next().value);
    },
    get size() { return held.size; }
  };
}
const sharedEtags = createEtagCache();
// What the last sync learned about each issue's parent and each pull request's checks, kept with the time the issue or pull request
// last changed at GitHub. While that time is the same, the answer is reused, so a sync that finds nothing new asks for neither. A parent
// is trusted for an hour, a pull request's standing for half an hour (it can change without its own update: another push to the base
// branch makes it unmergeable), then asked again. A pull request whose checks are still pending is always asked again.
const sharedMemory = { parents: createEtagCache({ limit: 5000, maxAgeMs: 60 * 60_000 }), statuses: createEtagCache({ limit: 2000, maxAgeMs: 30 * 60_000 }) };
const tokenKey = (token) => createHash('sha256').update(token).digest('hex').slice(0, 16);

/**
 * One page of a list, as JSON. With a cache, a page GitHub has answered before is asked for again only if it changed. A cache is per
 * token: what two accounts may see can differ, so their ETags are not shared (and the token itself is never kept, only its hash).
 */
async function getList(url, { token, fetch, etags, repo }) {
  const key = etags ? `${createHash('sha256').update(token).digest('hex').slice(0, 16)} ${url}` : null;
  const held = key ? etags.get(key) : null;
  const headers = { ...githubHeaders(token), ...(held && { 'If-None-Match': held.etag }) };
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (held && response.status === 304) {
    // Kept in use, with the time it was last read in full.
    etags.set(key, held);
    return held.body;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Object.assign(new Error(`GitHub ${repo}: ${body?.message || `HTTP ${response.status}`}`), { status: response.status });
  }
  const body = await response.json();
  const etag = response.headers?.get?.('etag');
  if (key && etag) etags.set(key, { etag, body });
  return body;
}


/**
 * Open issues and pull requests; with `assignee` (a login), those assigned to that person, plus the pull requests that person wrote or
 * was asked to review. The array carries a `note` when something could not be read in full (see addPullRequestStatus). The lists are asked
 * for with their ETags (`etags`, shared by default; null turns it off), so a repository that did not change costs no rate limit, and
 * parents and pull request checks are asked about only for what changed since `memory` last heard (null asks about everything).
 */
export async function fetchRepoIssues(repo, { token, fetch = globalThis.fetch, maxPages = 10, assignee = null, etags = sharedEtags, memory = sharedMemory } = {}) {
  if (!token) throw new Error('No GitHub token is set (GITHUB_TOKEN)');
  // The milestones the issues belong to (SDC-231): the ones with a due date are marks on the project's timeline.
  const milestones = new Map();
  const readIssues = async () => {
    const tasks = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const query = new URLSearchParams({ state: 'open', per_page: '100', page: String(page), ...(assignee && { assignee }) });
      const issues = await getList(`https://api.github.com/repos/${repo}/issues?${query}`, { token, fetch, etags, repo });
      for (const issue of issues) if (issue.milestone?.due_on && issue.milestone.title) milestones.set(issue.milestone.number ?? issue.milestone.title, issue.milestone);
      tasks.push(...issues.map((issue) => mapIssue(repo, issue)));
      if (issues.length < 100) return tasks;
    }
    throw tooMany(`GitHub ${repo}`, maxPages * 100);
  };
  // The pull requests that are yours are read while the assigned issues are (they are two lists, joined below).
  const [tasks, own] = await Promise.all([readIssues(), assignee ? fetchOwnPulls(repo, assignee, { token, fetch, maxPages, etags }) : []]);
  const known = new Set(tasks.map((task) => task.number));
  tasks.push(...own.filter((task) => !known.has(task.number)));
  // Parents (issues) and checks (pull requests) are asked about different tasks, so they are asked together.
  const [, note] = await Promise.all([
    addParents(repo, tasks, { token, fetch, memory: memory?.parents }),
    addPullRequestStatus(repo, tasks, { token, fetch, memory: memory?.statuses && { cache: memory.statuses, key: (task) => `${tokenKey(token)} ${repo}#${task.number}` } })
  ]);
  tasks.note = note;
  tasks.timeline = [...milestones.values()].map((milestone) => ({ kind: 'milestone', name: milestone.title, due_date: milestone.due_on.slice(0, 10), url: milestone.html_url || null }));
  return tasks;
}

/**
 * Sub-issues: the REST API doesn't say which issue is a sub-issue's parent, so ask GraphQL, 50 issues a request. A
 * parent can sit in another repository. Parents are a nicety, so trouble here leaves them out instead of failing. The same
 * request reads each issue's comment activity (how many, and the newest one).
 */
export async function addParents(repo, tasks, { token, fetch = globalThis.fetch, memory = null }) {
  const [owner, name] = repo.split('/');
  const keyOf = (task) => `${tokenKey(token)} ${repo}#${task.number}`;
  const apply = (task, parent) => {
    if (!parent) return;
    task.parent_external_id = parent.external_id;
    task.parent_title = parent.title;
  };
  // An issue that has not changed since it was last asked about has the parent it had then.
  const asked = [];
  for (const task of tasks.filter((item) => item.kind === 'issue')) {
    const held = task.source_updated_at ? memory?.get(keyOf(task)) : null;
    if (held && held.updated === task.source_updated_at) {
      apply(task, held.parent);
      if (held.comments) Object.assign(task, held.comments);
    } else asked.push(task);
  }
  const batches = Array.from({ length: Math.ceil(asked.length / 50) }, (_, index) => asked.slice(index * 50, index * 50 + 50));
  await mapLimit(batches, 3, async (batch) => {
    const fields = batch.map((task) => `i${task.number}: issue(number: ${Number(task.number)}) { parent { number title repository { nameWithOwner } } comments(last: 1) { totalCount nodes { createdAt author { login } } } }`).join('\n');
    try {
      const response = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'seferpm' },
        body: JSON.stringify({ query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, variables: { owner, name } }),
        signal: AbortSignal.timeout(20_000)
      });
      const found = (await response.json())?.data?.repository;
      if (!found) return;
      for (const task of batch) {
        const parent = found[`i${task.number}`]?.parent;
        const own = parent ? {
          external_id: `${parent.repository.nameWithOwner.toLowerCase() === repo.toLowerCase() ? repo : parent.repository.nameWithOwner}#${parent.number}`,
          title: parent.title
        } : null;
        apply(task, own);
        const comments = found[`i${task.number}`] ? commentFields(found[`i${task.number}`]) : null;
        if (comments) Object.assign(task, comments);
        // Remembered with no parent too: that is an answer as well.
        if (task.source_updated_at && memory && found[`i${task.number}`]) memory.set(keyOf(task), { updated: task.source_updated_at, parent: own, comments });
      }
    } catch {
      // Leave this batch without parents.
    }
  });
}
