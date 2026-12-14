// Following a pull request through: where its checks and review stand, what is failing or asked for, re-running failed checks,
// and the prompts that send an agent back to fix them. GitHub only (a pull request is a GitHub thing).

import { mapLimit } from './sources/limits.js';

const endpoint = 'https://api.github.com';
const headersFor = (token) => ({ Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' });

const checkStates = { SUCCESS: 'passing', FAILURE: 'failing', ERROR: 'failing', PENDING: 'pending', EXPECTED: 'pending' };
const reviewStates = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes_requested', REVIEW_REQUIRED: 'review_required' };

/** What a pull request's GraphQL node says, as the fields pm keeps on its task. */
export function statusFields(node) {
  const rollup = node?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
  return {
    pr_checks: checkStates[rollup] || null,
    pr_review: reviewStates[node?.reviewDecision] || null,
    pr_mergeable: node?.mergeable ? String(node.mergeable).toLowerCase() : null,
    pr_threads: (node?.reviewThreads?.nodes || []).filter((thread) => !thread.isResolved).length,
    pr_head_ref: node?.headRefName || null
  };
}

/** `errors` (optional) collects what GitHub said went wrong with part of an answer that still came back with data. */
async function graphql(query, variables, { token, fetch, errors = null }) {
  const response = await fetch(`${endpoint}/graphql`, {
    method: 'POST', headers: { ...headersFor(token), 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(20_000)
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.errors?.length && !body?.data) throw Object.assign(new Error(`GitHub: ${body?.errors?.[0]?.message || body?.message || `HTTP ${response.status}`}`), { status: response.status });
  if (body.errors?.length) errors?.push(...body.errors);
  return body.data;
}

const statusSelection = `isDraft headRefName reviewDecision mergeable
  reviewThreads(first: 100) { nodes { isResolved } }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;

/**
 * Each open pull request's checks, review decision, mergeability and unresolved review threads, 40 a request. A nicety: trouble
 * leaves the pull requests without it rather than failing the sync. Resolves to a sentence saying why when GitHub refused some of
 * it (a token without the permission is the usual cause), else null, so the Sources page can say so instead of showing nothing.
 */
export async function addPullRequestStatus(repo, tasks, { token, fetch = globalThis.fetch }) {
  const [owner, name] = repo.split('/');
  const pulls = tasks.filter((task) => task.kind === 'pr');
  const batches = Array.from({ length: Math.ceil(pulls.length / 40) }, (_, index) => pulls.slice(index * 40, index * 40 + 40));
  // A few batches at once; what each said went wrong is kept with its batch, so the message does not depend on which answered first.
  const trouble = await mapLimit(batches, 3, async (batch) => {
    const errors = [];
    const fields = batch.map((task) => `p${task.number}: pullRequest(number: ${Number(task.number)}) { ${statusSelection} }`).join('\n');
    try {
      const data = await graphql(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields} } }`, { owner, name }, { token, fetch, errors });
      for (const task of batch) Object.assign(task, statusFields(data?.repository?.[`p${task.number}`]));
    } catch (error) {
      // Leave this batch without status.
      errors.push({ message: error.message.replace(/^GitHub: /, '') });
    }
    return errors;
  });
  const errors = trouble.flat();
  if (!errors.length) return null;
  return `Checks and reviews of its pull requests could not be read (${[...new Set(errors.map((error) => error.message))][0]}). The token needs read access to Pull requests, Commit statuses and Checks (a classic token, the repo scope).`;
}

/**
 * What is going on with one pull request right now: its head branch, the checks that are not passing, and the review threads
 * still open (where, who, what they say). Read live, since an agent needs the actual words.
 */
export async function pullRequestDetails(repo, number, { token, fetch = globalThis.fetch }) {
  const [owner, name] = repo.split('/');
  const data = await graphql(`query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) {
      title url isDraft headRefName baseRefName reviewDecision mergeable
      reviewThreads(first: 100) { nodes { isResolved isOutdated path line comments(first: 5) { nodes { author { login } body } } } }
      reviews(last: 20) { nodes { state body author { login } } }
      commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 100) { nodes {
        __typename
        ... on CheckRun { name conclusion status detailsUrl checkSuite { databaseId } }
        ... on StatusContext { context state targetUrl }
      } } } } } }
    } } }`, { owner, name, number: Number(number) }, { token, fetch });
  const pull = data?.repository?.pullRequest;
  if (!pull) throw Object.assign(new Error(`GitHub ${repo}#${number}: not found`), { status: 404 });
  const commit = pull.commits?.nodes?.[0]?.commit;
  const checks = (commit?.statusCheckRollup?.contexts?.nodes || []).map((node) => (node.__typename === 'CheckRun'
    ? { name: node.name, state: node.status !== 'COMPLETED' ? 'pending' : ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(node.conclusion) ? 'passing' : 'failing', url: node.detailsUrl || null, suite_id: node.checkSuite?.databaseId || null }
    : { name: node.context, state: checkStates[node.state] || 'pending', url: node.targetUrl || null, suite_id: null }));
  const threads = (pull.reviewThreads?.nodes || []).filter((thread) => !thread.isResolved).map((thread) => ({
    path: thread.path, line: thread.line, outdated: Boolean(thread.isOutdated),
    comments: (thread.comments?.nodes || []).map((comment) => ({ author: comment.author?.login || 'someone', body: String(comment.body || '').trim() }))
  }));
  const asked = (pull.reviews?.nodes || []).filter((review) => review.state === 'CHANGES_REQUESTED' && review.body?.trim())
    .map((review) => ({ author: review.author?.login || 'someone', body: review.body.trim() }));
  return {
    repo, number: Number(number), title: pull.title, url: pull.url, draft: Boolean(pull.isDraft), head_ref: pull.headRefName, base_ref: pull.baseRefName, head_sha: commit?.oid || null,
    ...statusFields({ ...pull, commits: { nodes: [{ commit }] } }), checks, threads, requested_changes: asked
  };
}

/** Asks GitHub to run the failed checks again (one request per check suite that has a failure). Returns how many suites. */
export async function rerunFailedChecks(details, { token, fetch = globalThis.fetch }) {
  const suites = [...new Set(details.checks.filter((check) => check.state === 'failing' && check.suite_id).map((check) => check.suite_id))];
  for (const suite of suites) {
    const response = await fetch(`${endpoint}/repos/${details.repo}/check-suites/${suite}/rerequest`, { method: 'POST', headers: headersFor(token), signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw Object.assign(new Error(`GitHub ${details.repo}: ${body?.message || `HTTP ${response.status}`}`), { status: response.status });
    }
  }
  return suites.length;
}

const kinds = ['fix_ci', 'address_review'];
export const followUps = kinds;

/** The prompt that sends an agent back to a pull request to fix its failing checks, or to answer its review. */
export function followUpPrompt(kind, details, { ref = null } = {}) {
  const where = `pull request #${details.number} (${details.url}), branch \`${details.head_ref}\``;
  const rules = [
    `Check out \`${details.head_ref}\` (the pull request's own branch), not a new branch, and keep working there.`,
    `Push to the same branch so the pull request updates${ref ? `, and keep \`${ref}\` in commit messages` : ''}. Do not open a new pull request, merge, or resolve review threads yourself.`,
    'Read the repo\'s AGENTS.md/CLAUDE.md first. If something is ambiguous, ask before changing it.'
  ];
  if (kind === 'fix_ci') {
    const failing = details.checks.filter((check) => check.state === 'failing');
    const lines = failing.length ? failing.map((check) => `- ${check.name}${check.url ? `: ${check.url}` : ''}`) : ['- (no check is failing right now: look at the latest run, and say so if it is green)'];
    return `> Fix the failing checks on ${where}.\n\n## Failing checks\n\n${lines.join('\n')}\n\n## How\n\n- Find out why each fails (for GitHub Actions, \`gh run view --log-failed\` or the link above), fix the cause, and run the same checks locally.\n${rules.map((rule) => `- ${rule}`).join('\n')}\n`;
  }
  const threads = details.threads.map((thread) => `- ${thread.path ? `\`${thread.path}${thread.line ? `:${thread.line}` : ''}\`${thread.outdated ? ' (outdated)' : ''}` : 'General'}\n${thread.comments.map((comment) => `  > **${comment.author}**: ${comment.body.replace(/\n/g, '\n  > ')}`).join('\n')}`);
  const requested = details.requested_changes.map((review) => `- **${review.author}**: ${review.body.replace(/\n/g, '\n  ')}`);
  const body = [...(requested.length ? ['## Changes requested', '', ...requested, ''] : []), '## Open review comments', '', ...(threads.length ? threads : ['- (no open comments)'])];
  return `> Address the review of ${where}.\n\n${body.join('\n')}\n\n## How\n\n- Make each requested change, or say in your reply why you would not. Run the checks.\n${rules.map((rule) => `- ${rule}`).join('\n')}\n`;
}
