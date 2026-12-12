import { addPullRequestStatus } from '../pulls.js';
import { tooMany } from './limits.js';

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
    due_date: issue.milestone?.due_on ? issue.milestone.due_on.slice(0, 10) : null,
    source_created_at: issue.created_at || null,
    source_updated_at: issue.updated_at || null,
    number: issue.number
  };
}

/** Open issues and pull requests; with `assignee` (a login), only those assigned to that person. */
export async function fetchRepoIssues(repo, { token, fetch = globalThis.fetch, maxPages = 10, assignee = null } = {}) {
  if (!token) throw new Error('No GitHub token is set (GITHUB_TOKEN)');
  const tasks = [];
  let complete = false;
  for (let page = 1; page <= maxPages; page += 1) {
    const query = new URLSearchParams({ state: 'open', per_page: '100', page: String(page), ...(assignee && { assignee }) });
    const response = await fetch(`https://api.github.com/repos/${repo}/issues?${query}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'seferpm',
        'X-GitHub-Api-Version': '2022-11-28'
      },
      signal: AbortSignal.timeout(20_000)
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw Object.assign(new Error(`GitHub ${repo}: ${body?.message || `HTTP ${response.status}`}`), { status: response.status });
    }
    const issues = await response.json();
    tasks.push(...issues.map((issue) => mapIssue(repo, issue)));
    if (issues.length < 100) { complete = true; break; }
  }
  if (!complete) throw tooMany(`GitHub ${repo}`, maxPages * 100);
  await addParents(repo, tasks, { token, fetch });
  await addPullRequestStatus(repo, tasks, { token, fetch });
  return tasks;
}

/**
 * Sub-issues: the REST API doesn't say which issue is a sub-issue's parent, so ask GraphQL, 50 issues a request. A
 * parent can sit in another repository. Parents are a nicety, so trouble here leaves them out instead of failing.
 */
export async function addParents(repo, tasks, { token, fetch = globalThis.fetch }) {
  const [owner, name] = repo.split('/');
  const issues = tasks.filter((task) => task.kind === 'issue');
  for (let start = 0; start < issues.length; start += 50) {
    const batch = issues.slice(start, start + 50);
    const fields = batch.map((task) => `i${task.number}: issue(number: ${Number(task.number)}) { parent { number title repository { nameWithOwner } } }`).join('\n');
    try {
      const response = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'seferpm' },
        body: JSON.stringify({ query: `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, variables: { owner, name } }),
        signal: AbortSignal.timeout(20_000)
      });
      const found = (await response.json())?.data?.repository;
      if (!found) continue;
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
  }
}
