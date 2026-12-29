// How a pull request's standing (a task's `pr_status`) is worded. `problems` are the parts worth a glance in a list; `all` is
// everything known, for the task page.
const checkText = { passing: 'Checks passing', failing: 'Checks failing', pending: 'Checks running' };
const reviewText = { approved: 'Approved', changes_requested: 'Changes requested', review_required: 'Review needed' };

/** [{ key, text, tone }] with tone 'bad', 'good' or 'plain'. */
export function standing(status) {
  if (!status) return { all: [], problems: [] };
  const all = [];
  if (status.checks) all.push({ key: 'checks', text: checkText[status.checks], tone: status.checks === 'failing' ? 'bad' : status.checks === 'passing' ? 'good' : 'plain' });
  if (status.review) all.push({ key: 'review', text: reviewText[status.review], tone: status.review === 'changes_requested' ? 'bad' : status.review === 'approved' ? 'good' : 'plain' });
  if (status.threads) all.push({ key: 'threads', text: `${status.threads} open ${status.threads === 1 ? 'comment' : 'comments'}`, tone: 'bad' });
  if (status.mergeable === 'conflicting') all.push({ key: 'conflict', text: 'Merge conflict', tone: 'bad' });
  return { all, problems: all.filter((item) => item.tone === 'bad') };
}

/** What can be done for a pull request, from its standing. */
export function followUps(status) {
  return {
    rerun: status?.checks === 'failing',
    fixCi: status?.checks === 'failing',
    review: status?.review === 'changes_requested' || Number(status?.threads) > 0
  };
}

/** Whether a pull request's address is one pm reads live (GitHub's), so it can open in the sidebar instead of linking out. */
export const readsLive = (url) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(url || '');

/** How a pull request's checks add up, worst first: "1 failing, 1 running, 5 passing". Empty when it has none. */
export function checkSummary(checks = []) {
  const count = (state) => checks.filter((check) => check.state === state).length;
  return [['failing', 'failing'], ['pending', 'running'], ['passing', 'passing']].filter(([state]) => count(state)).map(([state, word]) => `${count(state)} ${word}`).join(', ');
}

/** The checks with what needs a look first: failing, then running, then passing (each in the order GitHub gave them). */
export const checksByNeed = (checks = []) => ['failing', 'pending', 'passing'].flatMap((state) => checks.filter((check) => check.state === state));

const reviewerText = { approved: 'Approved', changes_requested: 'Requested changes', commented: 'Commented', requested: 'Review requested' };
/** What a reviewer has done, in words. */
export const reviewerState = (reviewer) => reviewerText[reviewer.state] || 'Review requested';

/** The state a pull request is in, in words: Draft, Open, Merged or Closed. */
export const pullState = (details) => (details.state === 'merged' ? 'Merged' : details.state === 'closed' ? 'Closed' : details.draft ? 'Draft' : 'Open');

/**
 * Every pull request a task has, once each, for its page: the task itself when it is one, the ones its agents opened (every one of a
 * thread's, follow-ups included, as pm last saw them: open, merged or closed) and the open ones that name it. [{ url, state, status, checked_at }], `status` being the checks and
 * review (see `standing`) where pm knows them.
 */
export function pullRequestsOf(task) {
  const items = new Map();
  const add = (url, fields) => { if (url) items.set(url, { url, state: 'open', status: null, checked_at: null, ...items.get(url), ...fields }); };
  if (task.kind === 'pr') add(task.url, { state: task.state !== 'done' ? 'open' : /merg/i.test(task.status || '') ? 'merged' : 'closed', status: task.pr_status, checked_at: task.updated_at });
  const stateOf = (state) => (['open', 'merged', 'closed'].includes(state) ? state : 'open');
  for (const thread of task.thread_states || []) {
    // A thread that was asked for more after its first pull request was merged has opened others: newest first, then the one T3 links to it.
    for (const pull of thread.pulls || []) add(pull.url, { state: stateOf(pull.state), checked_at: thread.checked_at });
    add(thread.pr_url, { state: stateOf(thread.pr_state), checked_at: thread.checked_at });
  }
  for (const pull of task.pull_requests || []) add(pull.url, { status: pull.pr_status, checked_at: items.get(pull.url)?.checked_at || pull.updated_at });
  // The task's own view of the one pull request it follows, where the pull request itself is not a task pm keeps.
  if (task.kind !== 'pr' && task.pr_url && items.has(task.pr_url) && !items.get(task.pr_url).status) items.get(task.pr_url).status = task.pr_status;
  return [...items.values()];
}

/**
 * What the review card is headed with: "Ready to review" when the pull request is mergeable, no check fails or still runs and it is no
 * draft, else what stands in the way. `details` is the live read (null until it arrives, or without one); `status` what pm last saw.
 */
export function reviewTitle(details, status) {
  const checks = details?.pr_checks ?? status?.checks;
  const review = details?.pr_review ?? status?.review;
  const mergeable = details?.pr_mergeable ?? status?.mergeable;
  if (details?.draft) return 'Draft';
  if (mergeable === 'conflicting') return 'Merge conflict';
  if (checks === 'failing') return 'CI failing';
  if (review === 'changes_requested') return 'Changes requested';
  if (checks === 'pending') return 'Checks running';
  return mergeable === 'mergeable' ? 'Ready to review' : 'Open pull request';
}

const fixes = [['fixCi', 'fix_ci', /check/i], ['review', 'address_review', /review|comment|change/i]];

/** What is wrong with a task's pull request that an agent can be sent to fix: `[{ followup, text }]`. */
export function prFixes(task) {
  // Following checks and review comments is GitHub's: a Bitbucket pull request is only shown.
  if (task.source !== 'github') return [];
  const can = followUps(task.pr_status);
  const { problems } = standing(task.pr_status);
  return fixes.filter(([key]) => can[key]).map(([, followup, words]) => ({ followup, text: problems.find((problem) => words.test(problem.text))?.text })).filter((entry) => entry.text);
}
