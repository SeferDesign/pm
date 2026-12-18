// A task that comes back under the same id (a recurring ClickUp task: finishing it starts the next one) would get the same branch every time, and the branch
// and worktree of the last round are still there. Each round gets a branch of its own: `CU-86bd8_Weekly-report`, then `CU-86bd8_Weekly-report-2`, and so on.
// A round is over when the pull request its agent opened is merged or closed (or, for a task that merges straight into the default branch, when the thread
// has settled); until then a launch carries on with the round's branch, as it always did.
import { branchFor } from './launch.js';
import { presentRun } from './agent-runs.js';

/** `base` for the first round, `base-2` for the second. */
export const roundBranch = (base, round) => (round > 1 ? `${base}-${round}` : base);

/** The round a branch name is of `base`, or null when it is not one of its names. */
function roundOf(name, base) {
  if (name === base) return 1;
  const rest = name.startsWith(`${base}-`) ? name.slice(base.length + 1) : '';
  return /^[2-9]$|^[1-9]\d+$/.test(rest) ? Number(rest) : null;
}

/**
 * Which round a launch for the task is in, from its agent runs (`rows`, newest first, as `store.listAgentRuns` gives them):
 * `{ branch, round, fresh, since, runs }`. `fresh` is a round no run has started yet (the last one ended), `since` when its first run was
 * queued (null when it has none) and `runs` its runs. A run that kept no branch (made before pm kept
 * them) is the first round's; a follow-up on a pull request works on the pull request's own branch and is no round's.
 */
export function launchRound(task, rows, now = Date.now()) {
  const base = branchFor(task);
  const mine = task.kind === 'pr' ? [] : rows.flatMap((row) => {
    const run = presentRun(row, now);
    const kept = row.options?.branch;
    if (run.outcome === 'failed' || row.options?.followup) return [];
    const round = kept ? roundOf(kept, base) : 1;
    return round ? [{ round, run }] : [];
  });
  if (!mine.length) return { branch: base, round: 1, fresh: false, since: null, runs: [] };
  const current = Math.max(...mine.map((entry) => entry.round));
  const runs = mine.filter((entry) => entry.round === current).map((entry) => entry.run);
  const mergesStraightIn = task.auto_merge && !task.open_pr;
  const ended = ['merged', 'closed'].includes(runs[0].outcome) || (mergesStraightIn && runs[0].outcome === 'no_pr');
  if (ended) return { branch: roundBranch(base, current + 1), round: current + 1, fresh: true, since: null, runs: [] };
  return { branch: roundBranch(base, current), round: current, fresh: false, since: runs[runs.length - 1].started_at, runs };
}

/**
 * The thread links a launch may reopen: this round's. The threads of an earlier round are done with, and reopening one would carry
 * the last round's branch into this one. `rows` are the task's agent runs (newest first) and `connected` the threads people connected
 * by hand (or `pm agent` found), as `store.listThreads` gives them.
 */
export function roundThreads(round, rows, connected, limit = 5) {
  if (round.fresh) return [];
  const inRound = (at) => round.round === 1 || !round.since || String(at) >= String(round.since);
  const started = rows.filter((row) => row.action === 't3' && row.status === 'done' && row.result_url && inRound(row.created_at)).map((row) => row.result_url);
  const manual = connected.filter((thread) => thread.manual && thread.link && inRound(thread.created_at)).map((thread) => thread.link);
  return [...new Set([...started.slice(0, limit), ...manual])];
}
