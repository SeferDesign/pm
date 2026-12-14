import { addPullRequestStatus } from '../pulls.js';
import { mapLimit, tooMany } from './limits.js';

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
    number: issue.number
  };
}

/**
 * The open pull requests `login` wrote or has been asked to review, as tasks: a pull request is yours without being assigned to you.
 * (Asked to review means a review request still waiting: it drops off the list once you have reviewed.)
 */
async function fetchOwnPulls(repo, login, { token, fetch, maxPages }) {
  const mine = String(login).toLowerCase();
  const tasks = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const query = new URLSearchParams({ state: 'open', per_page: '100', page: String(page) });
    const response = await fetch(`https://api.github.com/repos/${repo}/pulls?${query}`, { headers: headersFor(token), signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw Object.assign(new Error(`GitHub ${repo}: ${body?.message || `HTTP ${response.status}`}`), { status: response.status });
    }
    const pulls = await response.json();
    for (const pull of pulls) {
      const involved = [pull.user?.login, ...(pull.requested_reviewers || []).map((user) => user.login)].some((name) => String(name).toLowerCase() === mine);
      if (involved) tasks.push(mapIssue(repo, { ...pull, pull_request: {} }));
    }
    if (pulls.length < 100) return tasks;
  }
  throw tooMany(`GitHub ${repo}`, maxPages * 100);
}

const headersFor = (token) => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' });

/**
 * Open issues and pull requests; with `assignee` (a login), those assigned to that person, plus the pull requests that person wrote or
 * was asked to review. The array carries a `note` when something could not be read in full (see addPullRequestStatus).
 */
export async function fetchRepoIssues(repo, { token, fetch = globalThis.fetch, maxPages = 10, assignee = null } = {}) {
  if (!token) throw new Error('No GitHub token is set (GITHUB_TOKEN)');
  const readIssues = async () => {
    const tasks = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const query = new URLSearchParams({ state: 'open', per_page: '100', page: String(page), ...(assignee && { assignee }) });
      const response = await fetch(`https://api.github.com/repos/${repo}/issues?${query}`, { headers: headersFor(token), signal: AbortSignal.timeout(20_000) });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw Object.assign(new Error(`GitHub ${repo}: ${body?.message || `HTTP ${response.status}`}`), { status: response.status });
      }
      const issues = await response.json();
      tasks.push(...issues.map((issue) => mapIssue(repo, issue)));
      if (issues.length < 100) return tasks;
    }
    throw tooMany(`GitHub ${repo}`, maxPages * 100);
  };
  // The pull requests that are yours are read while the assigned issues are (they are two lists, joined below).
  const [tasks, own] = await Promise.all([readIssues(), assignee ? fetchOwnPulls(repo, assignee, { token, fetch, maxPages }) : []]);
  const known = new Set(tasks.map((task) => task.number));
  tasks.push(...own.filter((task) => !known.has(task.number)));
  // Parents (issues) and checks (pull requests) are asked about different tasks, so they are asked together.
  const [, note] = await Promise.all([addParents(repo, tasks, { token, fetch }), addPullRequestStatus(repo, tasks, { token, fetch })]);
  tasks.note = note;
  return tasks;
}

/**
 * Sub-issues: the REST API doesn't say which issue is a sub-issue's parent, so ask GraphQL, 50 issues a request. A
 * parent can sit in another repository. Parents are a nicety, so trouble here leaves them out instead of failing.
 */
export async function addParents(repo, tasks, { token, fetch = globalThis.fetch }) {
  const [owner, name] = repo.split('/');
  const issues = tasks.filter((task) => task.kind === 'issue');
  const batches = Array.from({ length: Math.ceil(issues.length / 50) }, (_, index) => issues.slice(index * 50, index * 50 + 50));
  await mapLimit(batches, 3, async (batch) => {
    const fields = batch.map((task) => `i${task.number}: issue(number: ${Number(task.number)}) { parent { number title repository { nameWithOwner } } }`).join('\n');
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
        if (!parent) continue;
        const parentRepo = parent.repository.nameWithOwner.toLowerCase() === repo.toLowerCase() ? repo : parent.repository.nameWithOwner;
        task.parent_external_id = `${parentRepo}#${parent.number}`;
        task.parent_title = parent.title;
      }
    } catch {
      // Leave this batch without parents.
    }
  });
}
