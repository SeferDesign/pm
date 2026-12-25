// What agents used, and what that cost at list prices: read from the logs on the Mac by `pm agent` (never by the server), sent as
// per-day totals for each model and branch, and joined here to tasks, projects and clients. A task's usage is what ran on its branch
// (`branchFor`, the name pm gives the worktree and branch it starts an agent on), found through the task's agent runs.
import { branchFor } from './launch.js';
import { mondayOf } from './planning/time.js';

// Usage is read from Claude Code's logs only (Codex keeps nothing on the Mac that pm could read).
export const providers = ['claude'];
const tokenFields = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens'];

export const emptyTotals = () => ({ input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, total_tokens: 0, messages: 0, sessions: 0, cost_usd: 0, unpriced_tokens: 0 });

/** Adds a usage row to running totals. Cost counts only rows that have a price; the tokens of the others are `unpriced_tokens`. */
export function addRow(totals, row) {
  for (const field of tokenFields) totals[field] += Number(row[field] || 0);
  const tokens = tokenFields.reduce((sum, field) => sum + Number(row[field] || 0), 0);
  totals.total_tokens += tokens;
  totals.messages += Number(row.messages || 0);
  totals.sessions += Number(row.sessions || 0);
  if (row.cost_usd === null || row.cost_usd === undefined) totals.unpriced_tokens += tokens;
  else totals.cost_usd += Number(row.cost_usd);
  return totals;
}

const rounded = (totals) => ({ ...totals, cost_usd: Math.round(totals.cost_usd * 10_000) / 10_000 });

/** Totals of a list of rows. */
export const totalsOf = (rows) => rounded(rows.reduce(addRow, emptyTotals()));

/** The period a day falls in: the day, its week (Monday), or its month (YYYY-MM). */
export function periodKey(day, by) {
  if (by === 'week') return mondayOf(day);
  if (by === 'month') return day.slice(0, 7);
  return day;
}

/** Groups rows by `key(row)` and totals each group, biggest first. */
function grouped(rows, key, shape = (name) => ({ name })) {
  const groups = new Map();
  for (const row of rows) {
    const name = key(row);
    const group = groups.get(name) || { ...shape(name), ...emptyTotals() };
    addRow(group, row);
    groups.set(name, group);
  }
  return [...groups.values()].map(rounded).sort((a, b) => b.total_tokens - a.total_tokens);
}

/**
 * The branch pm starts an agent on for each of these tasks: Map(branch -> task). It is the name the task has now and, for runs that kept
 * the branch they started on (`runs`, with `options.branch`), the name it had then, so a renamed task keeps its usage.
 */
export function tasksByBranch(tasks, runs = []) {
  const byBranch = new Map(tasks.map((task) => [branchFor(task), task]));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  for (const run of runs) {
    const task = byId.get(run.task_id);
    if (task && run.options?.branch && !byBranch.has(run.options.branch)) byBranch.set(run.options.branch, task);
  }
  return byBranch;
}

/**
 * The whole picture for `rows` (the usage of the days asked for): totals, a series by `by` (day, week or month), by model, by client,
 * the busiest tasks, and what could not be tied to a task. `tasks` are the tasks that have had an agent run, with their client's name.
 */
export function summarizeUsage({ rows, by = 'day', tasks = [], runs = [] }) {
  const branches = tasksByBranch(tasks, runs);
  const taskOf = (row) => (row.branch ? branches.get(row.branch) : null) ?? null;
  const tied = rows.filter((row) => taskOf(row));
  const series = grouped(rows, (row) => periodKey(row.day, by), (period) => ({ period })).sort((a, b) => a.period.localeCompare(b.period));
  return {
    estimated: true,
    cost_label: 'Estimated cost',
    by,
    totals: totalsOf(rows),
    series,
    by_model: grouped(rows, (row) => `${row.provider}/${row.model}`, (name) => ({ model: name.split('/').slice(1).join('/'), provider: name.split('/')[0] })),
    by_client: grouped(tied, (row) => taskOf(row).client_id ?? 0, (id) => {
      const task = tied.map(taskOf).find((item) => (item.client_id ?? 0) === id);
      return { client_id: id || null, client_name: task?.client_name ?? null, client_slug: task?.client_slug ?? null };
    }),
    top_tasks: grouped(tied, (row) => taskOf(row).id, (id) => {
      const task = tied.map(taskOf).find((item) => item.id === id);
      return { task_id: id, title: task.title, client_name: task.client_name ?? null, project_name: task.project_name ?? null };
    }).slice(0, 10),
    not_tied_to_a_task: totalsOf(rows.filter((row) => !taskOf(row)))
  };
}

/** One task's (or one client's) usage: totals, by day and by model. `rows` are already narrowed to it. */
export function usageOf(rows) {
  return {
    estimated: true,
    cost_label: 'Estimated cost',
    totals: totalsOf(rows),
    by_day: grouped(rows, (row) => row.day, (day) => ({ day })).sort((a, b) => a.day.localeCompare(b.day)),
    by_model: grouped(rows, (row) => `${row.provider}/${row.model}`, (name) => ({ model: name.split('/').slice(1).join('/'), provider: name.split('/')[0] }))
  };
}

const FIVE_HOURS = 5 * 3_600_000;
const SEVEN_DAYS = 7 * 86_400_000;
// Within this share of the window (10 points) of where it should be, the pace is on track, as for a retainer (`retainer.js`).
const PACE_TOLERANCE = 0.1;
// Too early in a window for "at this pace" to mean anything: a few minutes in, any use projects to far over the limit.
const MIN_ELAPSED_FOR_PROJECTION = 0.05;

/**
 * How a limit window stands against how far through it is, as a retainer does: the share used (`utilization`, 0 to 1) against the share of
 * the window gone at `at` (when the reading was made), with where it ends if the pace holds. A window that has not got far has no projection.
 */
export function windowPace({ utilization, resetsAt, length, name, at }) {
  const elapsed = Math.min(Math.max((at - (resetsAt - length)) / length, 0), 1);
  const gap = utilization - elapsed;
  const pace = Math.abs(gap) <= PACE_TOLERANCE ? 'on_track' : gap > 0 ? 'ahead' : 'behind';
  const projected = elapsed >= MIN_ELAPSED_FOR_PROJECTION ? Math.round((utilization / elapsed) * 100) : null;
  const word = { on_track: 'On track', ahead: 'Ahead of pace', behind: 'Behind pace' }[pace];
  const outcome = projected === null ? '' : projected > 100 ? `, heading for ${projected}%, so it would run out before it resets` : `, heading for ${projected}%`;
  return {
    elapsed_percent: Math.round(elapsed * 100), projected_percent: projected, pace, over: utilization >= 1,
    message: `${word}: ${Math.round(utilization * 100)}% used with ${Math.round(elapsed * 100)}% of the ${name} window gone${outcome}.`
  };
}

const unavailable = (reason) => ({ available: false, reason });

/**
 * What the account's limits say, from the last reading `pm agent` sent. Claude's come from the five-hour and seven-day windows its SDK reports
 * (utilization 0 to 1); a window that has reset since the reading no longer has a known percentage. Anything with no reading says so.
 */
export function presentLimits(saved, now = Date.now()) {
  const claude = saved?.claude;
  const asOf = claude ? Date.parse(claude.as_of) : NaN;
  const window = (item, name, length) => {
    if (!item || !Number.isFinite(Number(item.utilization))) return null;
    const resetsAt = item.resets_at ? new Date(Number(item.resets_at) * 1000).toISOString() : null;
    const reset = resetsAt !== null && Date.parse(resetsAt) <= now;
    if (reset) return { percent: null, resets_at: resetsAt, reset_since: true };
    return { percent: Math.round(Number(item.utilization) * 100), resets_at: resetsAt, reset_since: false, ...(resetsAt ? windowPace({ utilization: Number(item.utilization), resetsAt: Date.parse(resetsAt), length, name, at: Math.min(Number.isFinite(asOf) ? asOf : now, now) }) : {}) };
  };
  return {
    claude: claude && (claude.five_hour || claude.seven_day)
      ? { available: true, as_of: claude.as_of, age_minutes: Math.max(Math.round((now - Date.parse(claude.as_of)) / 60_000), 0), five_hour: window(claude.five_hour, '5-hour', FIVE_HOURS), seven_day: window(claude.seven_day, 'weekly', SEVEN_DAYS), source: claude.source || null }
      : unavailable('Limit not available: no reading of the Claude limits has been found on the Mac yet (they appear after Claude runs in T3 Code)')
  };
}

const hoursText = (minutes) => (minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`);

/**
 * How the last read of the logs on the Mac went, and what is wrong with it if anything: lines it could not make sense of (a log format
 * that changed), no price list, no limits, or nothing sent for a long while (`pm agent` is not running). `null` before the first one.
 */
export function presentReading(saved, now = Date.now()) {
  if (!saved || !Number.isFinite(Date.parse(saved.as_of))) return { available: false, warnings: [] };
  const age = Math.max(Math.round((now - Date.parse(saved.as_of)) / 60_000), 0);
  const warnings = [];
  if (saved.skipped_lines > 0) warnings.push(`${saved.skipped_lines} line${saved.skipped_lines === 1 ? '' : 's'} of Claude Code's logs could not be read, so some usage may be missing. Its log format may have changed.`);
  if (saved.rates_found === false) warnings.push('No price list was found on the Mac, so costs are unknown.');
  if (age > 180) warnings.push(`Nothing has been read from the Mac for ${hoursText(age)}. Is the Mac helper running?`);
  return { available: true, as_of: saved.as_of, age_minutes: age, files: saved.files ?? 0, messages: saved.messages ?? 0, skipped_lines: saved.skipped_lines ?? 0, rates_found: saved.rates_found !== false, limits_found: saved.limits_found !== false, warnings };
}
