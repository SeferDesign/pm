/** How an agent run is said on the Agents page and on a task: what it came to, and how the numbers read. */

export const outcomeLabels = {
  merged: 'Pull request merged',
  pr_open: 'Pull request open',
  closed: 'Pull request closed',
  no_pr: 'Finished with no pull request',
  working: 'Working',
  needs_you: 'Needs you',
  open: 'Thread open',
  failed: 'Did not start',
  starting: 'Starting',
  unknown: 'Not followed'
};

/** What colors an outcome (a class of the status colors the app already uses). */
export function outcomeTone(outcome) {
  if (outcome === 'merged') return 'text-success';
  if (outcome === 'failed' || outcome === 'closed') return 'text-danger';
  if (outcome === 'needs_you') return 'text-warning';
  return 'text-muted-foreground';
}

/** "Codex gpt-5.5", "T3 Code": the app and, when it was chosen for this run, the model. */
export function runWho(run, appLabels) {
  const app = appLabels[run.app] || run.app;
  return run.model ? `${app}, ${run.model}` : app;
}

export const kindLabels = { start: 'Started', reopened: 'Reopened a thread', new_thread: 'New thread', fix_ci: 'Fix failing checks', address_review: 'Answer the review' };

/** "3 of 5 (60%)", for the runs that were followed to an end (not the ones nobody can say anything about). */
export function mergedText(row) {
  const followed = row.runs - (row.unknown || 0) - (row.starting || 0);
  if (!followed) return '—';
  return `${row.merged} of ${followed} (${Math.round((row.merged / followed) * 100)}%)`;
}

/** What a connected agent thread is doing, in a word: its badge text, and the badge color (a `Badge` variant). */
export const threadStatuses = {
  working: { text: 'Running', variant: 'info' },
  needs_you: { text: 'Waiting on you', variant: 'warning' },
  idle: { text: 'Idle', variant: 'outline' },
  settled: { text: 'Done', variant: 'success' }
};

/**
 * The status of a thread, whatever T3 reported (an unknown word is shown as it came). `reason` is what pm found behind it: a command
 * the agent started that is still running ('process') or a pull request it watches for checks and reviews ('watch', both on a working thread), or a question its turn ended on ('question', on an idle one).
 */
export function threadStatus(status, reason = null) {
  if (status === 'working' && reason === 'process') return { text: 'Waiting on a process', variant: 'info' };
  if (status === 'working' && reason === 'watch') return { text: 'Watching its pull request', variant: 'info' };
  if (status === 'idle' && reason === 'question') return { text: 'Asked you', variant: 'warning' };
  return threadStatuses[status] || { text: status || 'Unknown', variant: 'outline' };
}

/** How long ago, in a word: "5m", "2h", "3d". Empty when the time is not known. */
export function shortAgo(value, now = Date.now()) {
  const seconds = Math.round((now - Date.parse(value)) / 1000);
  if (!value || !Number.isFinite(seconds)) return '';
  if (seconds < 60) return 'now';
  const units = [['d', 86_400], ['h', 3_600], ['m', 60]];
  const [letter, size] = units.find(([, length]) => seconds >= length);
  return `${Math.floor(seconds / size)}${letter}`;
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/**
 * What a thread left in its own worktree that is not saved anywhere else (`thread_dirty`, `thread_unpushed` on a task; `work_dirty`,
 * `work_unpushed` on a thread's row): files not committed and commits that are on no remote branch. `short` is the chip, `text` its tooltip.
 * Null when there is nothing.
 */
export function workLeftOf({ dirty, unpushed } = {}) {
  const files = Number(dirty) || 0;
  const commits = Number(unpushed) || 0;
  if (!files && !commits) return null;
  return {
    short: [files ? `${files} uncommitted` : null, commits ? `${commits} unpushed` : null].filter(Boolean).join(', '),
    text: [files ? `${plural(files, 'file')} not committed` : null, commits ? `${plural(commits, 'commit')} not pushed` : null].filter(Boolean).join(', ')
  };
}

/** The same for a task as a list sends it. */
export const taskWorkLeft = (task) => workLeftOf({ dirty: task.thread_dirty, unpushed: task.thread_unpushed });

/** The AI's research and design runs, which pm agent runs on the Mac in the background and a task's Agents section lists (SDC-286). */
export const backgroundKinds = { research: { label: 'Research' }, design: { label: 'Design' } };

export const backgroundStatuses = {
  queued: { text: 'Waiting for the Mac helper', variant: 'outline' },
  running: { text: 'Running', variant: 'info' },
  done: { text: 'Done', variant: 'success' },
  failed: { text: 'Failed', variant: 'danger' },
  expired: { text: 'Not started', variant: 'warning' }
};

/** Whether the run is still going (queued, or running): its page keeps looking for what it has done. */
export const backgroundRunOpen = (run) => run.status === 'queued' || run.status === 'running';

export function backgroundRunStatus(run) {
  return backgroundStatuses[run.status] || { text: run.status || 'Unknown', variant: 'outline' };
}

/** "45s", "3m 20s", "1h 5m": how long a run has gone on, or took. Empty before it has started. */
export function runDuration(run, now = Date.now()) {
  const started = Date.parse(run.started_at || (run.status === 'queued' ? '' : run.created_at));
  if (!Number.isFinite(started)) return '';
  const ended = run.finished_at ? Date.parse(run.finished_at) : now;
  const seconds = Math.max(0, Math.round((ended - started) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** What the run says it is doing now (its latest step), or why it ended. */
export function runNow(run) {
  const last = run.steps?.at(-1)?.text;
  if (run.status === 'queued') return 'Mac helper has not picked it up yet. Is it running on your Mac?';
  if (run.status === 'expired') return 'Mac helper did not pick it up within ten minutes, so it was dropped.';
  if (run.status === 'failed') return run.message || last || 'It failed.';
  if (run.status === 'done') return run.message || 'Done.';
  return last || 'Starting…';
}
