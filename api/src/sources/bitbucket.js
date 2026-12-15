// Bitbucket Cloud: an account is the Atlassian email and an API token with scopes (id.atlassian.com → Security → API tokens →
// Create API token with scopes, app Bitbucket). Bitbucket's REST API takes them as Basic auth. pm keeps the two together,
// encrypted, as the account's token, like Jira. A project follows Bitbucket repositories ("workspace/repo"), and their open pull
// requests and open issues become tasks. pm only reads Bitbucket: starting, finishing or dropping a task there is not supported.
import { mapLimit, tooMany } from './limits.js';

/** The email and token an account holds. */
export function parseBitbucketToken(token) {
  try {
    const { email, token: secret } = JSON.parse(String(token));
    if (email && secret) return { email, token: secret };
  } catch {
    // fall through
  }
  throw Object.assign(new Error('Bitbucket: the account has no email and API token. Connect it again under Accounts'), { status: 401 });
}

/** What an account keeps as its token: the two things a Bitbucket call needs, as one text. */
export const bitbucketCredential = ({ email, token }) => JSON.stringify({ email: String(email).trim(), token: String(token).trim() });

/** One call to Bitbucket's REST API. 401/403/404 carry their status, so another connected account gets a turn. */
export async function bitbucketRequest(credential, path, { fetch = globalThis.fetch, what = 'Bitbucket' } = {}) {
  const { email, token } = parseBitbucketToken(credential);
  const response = await fetch(path.startsWith('https://') ? path : `https://api.bitbucket.org/2.0${path}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(new Error(`${what}: ${data?.error?.message || data?.message || `HTTP ${response.status}`}`), { status: response.status, detail: data?.error?.detail });
  }
  return data;
}

const repoPattern = /^[\w.-]+\/[\w.-]+$/;

/** "acme/site", "https://bitbucket.org/acme/site/pull-requests/4", or "git@bitbucket.org:acme/site.git" -> "acme/site" (Bitbucket's slugs are lower case). */
export function normalizeBitbucketRepo(value) {
  if (!value) return null;
  const text = String(value).trim()
    .replace(/^git@bitbucket\.org:/i, '')
    .replace(/^https?:\/\/(?:[^@/]+@)?(?:www\.)?bitbucket\.org\//i, '')
    .replace(/\.git(?=$|[/?#])/, '')
    .split(/[?#]/)[0]
    .replace(/\/+$/, '')
    .split('/').slice(0, 2).join('/')
    .toLowerCase();
  return repoPattern.test(text) ? text : null;
}

const userName = (user) => user?.display_name || user?.nickname || null;
const sameUser = (user, me) => Boolean(user && me && [user.account_id, user.uuid, user.nickname].some((value) => value && [me.id, me.login].filter(Boolean).includes(value)));

// Bitbucket's issue priorities as pm's.
const priorities = { trivial: 'Low', minor: 'Low', major: 'Medium', critical: 'High', blocker: 'Urgent' };
const openIssueStates = ['new', 'open', 'on hold'];

/** Where a pull request's review stands, from its participants: any request for changes, else every reviewer approved. */
function reviewOf(pull) {
  const reviewers = (pull.participants || []).filter((person) => person.role === 'REVIEWER');
  if (reviewers.some((person) => person.state === 'changes_requested')) return 'changes_requested';
  return reviewers.length && reviewers.every((person) => person.approved || person.state === 'approved') ? 'approved' : null;
}

/** An open pull request as a pm task. Its number is its own (an issue can have the same one), so it is `workspace/repo!4`. */
export function mapPullRequest(repo, pull) {
  return {
    external_id: `${repo}!${pull.id}`,
    kind: 'pr',
    title: pull.title,
    body: pull.description || null,
    status: pull.draft ? 'draft' : 'open',
    // An open pull request is work under way.
    state: pull.state && pull.state !== 'OPEN' ? 'done' : 'active',
    url: pull.links?.html?.href || `https://bitbucket.org/${repo}/pull-requests/${pull.id}`,
    labels: [],
    assignees: (pull.reviewers || []).map(userName).filter(Boolean),
    due_date: null,
    source_created_at: pull.created_on || null,
    source_updated_at: pull.updated_on || null,
    number: pull.id,
    author: userName(pull.author),
    pr_review: reviewOf(pull),
    pr_head_ref: pull.source?.branch?.name || null,
    // The author is not an assignee, but a pull request you wrote or are asked to review is yours: `mine` looks at both.
    mine: { author: pull.author, reviewers: pull.reviewers || [] }
  };
}

/** An open issue as a pm task: `workspace/repo#4`. */
export function mapIssue(repo, issue) {
  const state = String(issue.state || 'open').toLowerCase();
  return {
    external_id: `${repo}#${issue.id}`,
    kind: 'issue',
    title: issue.title,
    body: issue.content?.raw || null,
    status: state,
    state: openIssueStates.includes(state) ? 'open' : 'done',
    url: issue.links?.html?.href || `https://bitbucket.org/${repo}/issues/${issue.id}`,
    labels: [issue.kind, issue.component?.name].filter(Boolean),
    assignees: issue.assignee ? [userName(issue.assignee)].filter(Boolean) : [],
    priority: priorities[String(issue.priority || '').toLowerCase()] || null,
    due_date: null,
    source_created_at: issue.created_on || null,
    source_updated_at: issue.updated_on || null,
    number: issue.id,
    author: userName(issue.reporter),
    mine: { author: null, reviewers: issue.assignee ? [issue.assignee] : [] }
  };
}

/** Bitbucket says what a token lacks (403, "required": ["pullrequest"]): say it in the scope's own name. */
function explain(error, repo) {
  const required = error.detail?.required;
  if (error.status === 403 && Array.isArray(required) && required.length) {
    const scopes = required.map((scope) => `read:${scope}:bitbucket`).join(', ');
    return Object.assign(new Error(`Bitbucket ${repo}: the API token lacks the ${scopes} scope. Make a new API token with read:user, read:repository, read:pullrequest and read:issue, and connect it under Accounts`), { status: 403 });
  }
  return error;
}

/** Every value of a paged list, following `next` links; more than `maxPages` pages fails rather than passing as complete. */
async function allPages(token, first, { fetch, what, maxPages }) {
  const values = [];
  let next = first;
  for (let page = 0; next; page += 1) {
    if (page >= maxPages) throw tooMany(what, maxPages * 50);
    const found = await bitbucketRequest(token, next, { fetch, what });
    values.push(...(found.values || []));
    next = found.next || null;
  }
  return values;
}

const buildStates = { SUCCESSFUL: 'passing', FAILED: 'failing', STOPPED: 'failing', INPROGRESS: 'pending' };

/** A pull request's build statuses as one: failing if any failed, else pending if any is running, else passing. A nicety: null when unknown. */
async function checksOf(repo, pull, { token, fetch }) {
  try {
    const found = await bitbucketRequest(token, `/repositories/${repo}/pullrequests/${pull.number}/statuses?pagelen=50`, { fetch, what: `Bitbucket ${repo}!${pull.number}` });
    const states = (found.values || []).map((status) => buildStates[status.state]).filter(Boolean);
    return states.includes('failing') ? 'failing' : states.includes('pending') ? 'pending' : states.length ? 'passing' : null;
  } catch {
    return null;
  }
}

/**
 * The open pull requests and open issues of one repository ("workspace/repo"), as tasks. With `me` ({ id, login }), only the pull
 * requests you wrote or are asked to review, and the issues assigned to you. A repository whose issue tracker is off (Bitbucket
 * says 404; it is optional, and being retired) just has no issues. A token that lacks a scope fails with the scope's name.
 */
export async function fetchBitbucketRepo(repo, { token, fetch = globalThis.fetch, maxPages = 10, me = null } = {}) {
  const what = `Bitbucket ${repo}`;
  let pulls;
  let issues = [];
  try {
    // Pull requests and issues are two lists, read together.
    const filter = openIssueStates.map((state) => `state="${state}"`).join(' OR ');
    const [pullValues, issueValues] = await Promise.all([
      allPages(token, `/repositories/${repo}/pullrequests?${new URLSearchParams({ state: 'OPEN', pagelen: '50' })}`, { fetch, what, maxPages }),
      allPages(token, `/repositories/${repo}/issues?${new URLSearchParams({ q: filter, pagelen: '50' })}`, { fetch, what, maxPages })
        .catch((error) => { if (error.status === 404) return []; throw error; })
    ]);
    pulls = pullValues.map((pull) => mapPullRequest(repo, pull));
    issues = issueValues.map((issue) => mapIssue(repo, issue)).filter((task) => task.state === 'open');
  } catch (error) {
    throw explain(error, repo);
  }
  const wanted = (task) => !me || (task.kind === 'pr' ? sameUser(task.mine.author, me) : false) || task.mine.reviewers.some((person) => sameUser(person, me));
  const tasks = [...pulls, ...issues].filter(wanted);
  await mapLimit(tasks.filter((task) => task.kind === 'pr'), 5, async (task) => { task.pr_checks = await checksOf(repo, task, { token, fetch }); });
  for (const task of tasks) delete task.mine;
  return tasks;
}
