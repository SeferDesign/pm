// A run is a launch of an agent (T3 Code, Claude Code or Codex) on a task, with what became of it. Only T3 threads are followed
// after the launch (`pm agent` reports each thread's status and pull request), so a run in another app has no known outcome.

// A launch pm agent has not finished within this long is not starting any more: the agent was not running, or died.
const startingMs = 15 * 60_000;

/** What a run came to: the pull request's end if there is one, else how the thread or the launch stands. */
export function outcomeOf(run, now = Date.now()) {
  if (run.status === 'failed' || run.status === 'expired') return 'failed';
  if (run.status === 'queued' || run.status === 'running') return now - Date.parse(run.started_at) > startingMs ? 'failed' : 'starting';
  if (!run.thread) return 'unknown';
  const state = String(run.thread.pr_state || '').toLowerCase();
  if (state === 'merged') return 'merged';
  if (run.thread.pr_url && state === 'closed') return 'closed';
  if (run.thread.pr_url) return 'pr_open';
  if (run.thread.status === 'needs_you' || run.thread.status === 'working') return run.thread.status;
  return run.thread.status === 'settled' ? 'no_pr' : 'open';
}

/** A launch row (with its thread's columns, when it has a thread) as clients show it. */
export function presentRun(row, now = Date.now()) {
  const options = row.options && typeof row.options === 'object' ? row.options : {};
  const thread = row.thread_row_status === null || row.thread_row_status === undefined ? null
    : { status: row.thread_row_status, pr_url: row.pr_url ?? null, pr_state: row.pr_state ?? null, checked_at: row.thread_checked_at ?? null };
  const run = {
    id: Number(row.id),
    task_id: row.task_id === null || row.task_id === undefined ? null : Number(row.task_id),
    task_title: row.task_title ?? row.title ?? null,
    project_id: row.project_id === null || row.project_id === undefined ? null : Number(row.project_id),
    app: row.action,
    provider: options.provider ?? null,
    model: options.model ?? null,
    // `pm agent` says this when the task already had a thread open and it only opened it: not a new try.
    kind: options.followup ?? (/^Opened the T3 thread already working/.test(row.message || '') ? 'reopened' : options.new_thread ? 'new_thread' : 'start'),
    status: row.status,
    message: row.message ?? null,
    thread_link: row.result_url ?? null,
    thread,
    started_at: row.created_at,
    finished_at: row.finished_at ?? null
  };
  return { ...run, outcome: outcomeOf(run, now) };
}

const outcomes = ['merged', 'pr_open', 'closed', 'no_pr', 'working', 'needs_you', 'open', 'failed', 'starting', 'unknown'];

/** Runs, and how many of them ended each way, grouped by `key(run)`. Busiest first. */
export function summarize(runs, key) {
  const groups = new Map();
  for (const run of runs) {
    const name = key(run);
    const group = groups.get(name.id) || { ...name, runs: 0, ...Object.fromEntries(outcomes.map((outcome) => [outcome, 0])) };
    group.runs += 1;
    group[run.outcome] += 1;
    groups.set(name.id, group);
  }
  return [...groups.values()].sort((a, b) => b.runs - a.runs || a.id.localeCompare(b.id));
}

/** The numbers the stats page shows: overall, by app, and by app and model. `merged` of the runs that were followed to an end. */
export function statistics(runs, { days }) {
  const followed = runs.filter((run) => !['unknown', 'starting'].includes(run.outcome));
  return {
    days,
    runs: runs.length,
    followed: followed.length,
    merged: runs.filter((run) => run.outcome === 'merged').length,
    by_app: summarize(runs, (run) => ({ id: run.app, app: run.app })),
    by_model: summarize(runs, (run) => ({ id: `${run.app}/${run.model || 'default'}`, app: run.app, model: run.model || null })),
    by_kind: summarize(runs, (run) => ({ id: run.kind, kind: run.kind }))
  };
}

const modelOf = (model) => model || 'default';

/**
 * How the AI reviews went, by the model that reviewed and by the app and model that wrote the pull request. A review still running or
 * one that failed says nothing about either. `runs` (newest first) say who wrote each pull request.
 */
export function reviewStatistics(reviews, runs) {
  const answered = reviews.filter((review) => ['passed', 'changes'].includes(review.status)).sort((a, b) => a.id - b.id);
  const reviewers = new Map();
  const pulls = new Map();
  for (const review of answered) {
    const name = modelOf(review.model);
    const group = reviewers.get(name) || { id: name, model: review.model || null, reviews: 0, passed: 0, must_fix: 0, sent: 0, dismissed: 0 };
    group.reviews += 1;
    group.passed += review.status === 'passed' ? 1 : 0;
    group.must_fix += review.findings.filter((finding) => finding.level === 'must_fix').length;
    group.sent += review.sent_at ? 1 : 0;
    // Dismissed with something to fix: you did not think it was worth sending.
    group.dismissed += review.status === 'changes' && review.dismissed_at && !review.sent_at ? 1 : 0;
    reviewers.set(name, group);
    pulls.set(review.pr_url, [...(pulls.get(review.pr_url) || []), review]);
  }
  const authors = new Map();
  for (const [url, list] of pulls) {
    // The first run whose thread opened it: a later one only sent an agent back to it.
    const run = [...runs].reverse().find((item) => item.url === url);
    if (!run) continue;
    const id = `${run.app}/${modelOf(run.model)}`;
    const group = authors.get(id) || { id, app: run.app, model: run.model ?? null, pulls: 0, passed_first: 0, reviews: 0 };
    group.pulls += 1;
    group.passed_first += list[0].status === 'passed' ? 1 : 0;
    group.reviews += list.length;
    authors.set(id, group);
  }
  return {
    by_reviewer: [...reviewers.values()].sort((a, b) => b.reviews - a.reviews || a.id.localeCompare(b.id)),
    by_author: [...authors.values()].sort((a, b) => b.pulls - a.pulls || a.id.localeCompare(b.id))
  };
}
