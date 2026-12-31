// Helpers the store's modules share: what the API presents for each row, and the SQL that selects it.
import { createHash } from 'node:crypto';
import { holdOf } from '../../holds.js';
import { outcomeOf } from '../../outcome.js';
export const projectStatuses = ['active', 'paused', 'done'];
/** A client has the same statuses: paused ones leave the Clients page's default list, done ones are hidden everywhere. */
export const clientStatuses = projectStatuses;
/** The apps an agent can be started in. `t3` is the default, and the only one pm follows afterwards (threads, status). */
export const agentApps = ['t3', 'claude', 'codex'];
export const defaultAgentApp = 't3';
/**
 * Agents come in types, and each type has its own apps and its own default (the account's Settings, and per project): coding agents
 * work in a repository (agentApps above); research agents look a task up and report back as a comment (research.js). Claude is the one
 * research app so far.
 */
export const researchApps = ['claude'];
export const defaultResearchApp = 'claude';
/**
 * `agent` is resolved to one of agentApps (the project's choice, else the account's) before it is queued. `terminal` opens the
 * person's terminal (Rex, Ghostty, iTerm 2 or Terminal); `rex` is what it was called before, and is queued as `terminal`.
 * `message` sends text to a T3 thread that is already open (it starts nothing). `read-thread` reads the last thing the agent said in a thread,
 * on demand (nothing is kept but the launch's answer, which is pruned after a day). `research` has an AI look into the task on the web,
 * with no repository, and report back as a comment on the task (research.js). `design` is the same in the design tools connected in
 * Settings (design.js).
 */
export const launchActions = ['agent', ...agentApps, 'terminal', 'rex', 'editor', 'message', 'read-thread', 'research', 'design', 'review'];
/** The type of agent a launch action is: what "last used" remembers, for the button a task or a new task offers first. */
export const agentTypeOfAction = { t3: 'coding', claude: 'coding', codex: 'coding', research: 'research', design: 'design' };
export const clientFields = ['slug', 'name', 'abbreviation', 'color', 'biz_client_id', 'clickup_workspace', 'instructions', 'auto_pr', 'rhythm', 'retainer_hours', 'retainer_period', 'status', 'update_sent_at'];
export const projectFields = ['client_id', 'slug', 'task_key', 'name', 'status', 'description', 'target_date', 'repos', 'base_branch', 'instructions', 'agent_provider', 'agent_model', 'agent_app', 'research_app', 'auto_pr', 'auto_merge', 'review_on_merge', 'finish_on_merge', 'ai_review', 'auto_fix', 'review_provider', 'review_model', 'github_repos', 'github_account_id', 'clickup_targets', 'clickup_account_id', 'linear_targets', 'linear_account_id', 'jira_targets', 'jira_account_id', 'bitbucket_repos', 'bitbucket_account_id', 'assigned_only'];
export const accountColumns = 'id, provider, external_id, login, name, avatar_url, scopes, token_expires_at, disabled_at, status, status_message, checked_at, created_at, updated_at';

/** MySQL's UTC "YYYY-MM-DD HH:MM:SS" for a Date. */
export const sqlTime = (date = new Date()) => date.toISOString().slice(0, 19).replace('T', ' ');
/** The other way: a stored UTC time as ISO 8601, or null. */
export const isoTime = (value) => (value ? `${String(value).replace(' ', 'T')}Z` : null);
export const json = (value) => (typeof value === 'string' ? JSON.parse(value) : value ?? []);
/** The thread id at the end of a T3 link. Ids can carry a colon, which links write as %3A. */
export function threadIdOf(link) {
  const last = String(link).split(/[?#]/)[0].replace(/\/+$/, '').split('/').pop();
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export const externalKey = (source, externalId) => createHash('sha256').update(`${source}:${externalId}`).digest('hex');

export function presentClient(row) {
  if (!row) return null;
  return {
    ...row,
    ...('auto_pr' in row && { auto_pr: Boolean(row.auto_pr) }),
    ...('clickup_workspace' in row && { clickup_workspace: row.clickup_workspace ? json(row.clickup_workspace) : null }),
    ...('rhythm' in row && { rhythm: row.rhythm ? json(row.rhythm) : null }),
    ...('retainer_hours' in row && { retainer_hours: row.retainer_hours === null || row.retainer_hours === undefined ? null : Number(row.retainer_hours) }),
    ...('update_sent_at' in row && { update_sent_at: isoTime(row.update_sent_at) }),
    created_at: isoTime(row.created_at),
    updated_at: isoTime(row.updated_at),
    ...(row.open_count !== undefined && { open_count: Number(row.open_count), active_count: Number(row.active_count), project_count: Number(row.project_count) }),
    ...(row.earliest_day !== undefined && { earliest_day: row.earliest_day ? String(row.earliest_day).slice(0, 10) : null })
  };
}

/** A project's folders on the Mac: `repos`, and `repo_path` (the first) for anything that wants just one. */
export const reposOf = (value) => (value ? json(value) : []);

export function presentProject(row) {
  if (!row) return null;
  return {
    ...row,
    ...('repos' in row && { repos: reposOf(row.repos), repo_path: reposOf(row.repos)[0] ?? null }),
    ...('github_repos' in row && { github_repos: reposOf(row.github_repos), github_repo: reposOf(row.github_repos)[0] ?? null }),
    ...('clickup_targets' in row && { clickup_targets: json(row.clickup_targets) }),
    ...('linear_targets' in row && { linear_targets: json(row.linear_targets) }),
    ...('jira_targets' in row && { jira_targets: json(row.jira_targets) }),
    ...('bitbucket_repos' in row && { bitbucket_repos: reposOf(row.bitbucket_repos) }),
    ...('assigned_only' in row && { assigned_only: Boolean(row.assigned_only) }),
    ...('target_date' in row && { target_date: row.target_date ? String(row.target_date).slice(0, 10) : null }),
    ...('auto_pr' in row && { auto_pr: row.auto_pr === null ? null : Boolean(row.auto_pr) }),
    ...('auto_merge' in row && { auto_merge: Boolean(row.auto_merge) }),
    ...('ai_review' in row && { ai_review: Boolean(row.ai_review) }),
    ...('auto_fix' in row && { auto_fix: Boolean(row.auto_fix) }),
    ...('review_on_merge' in row && { review_on_merge: Boolean(row.review_on_merge) }),
    ...('finish_on_merge' in row && { finish_on_merge: Boolean(row.finish_on_merge) }),
    ...('client_auto_pr' in row && { client_auto_pr: Boolean(row.client_auto_pr) }),
    created_at: isoTime(row.created_at),
    updated_at: isoTime(row.updated_at),
    ...(row.open_count !== undefined && { open_count: Number(row.open_count), active_count: Number(row.active_count) }),
    ...(row.earliest_day !== undefined && { earliest_day: row.earliest_day ? String(row.earliest_day).slice(0, 10) : null })
  };
}

/**
 * Where a pull request stands, for a task that is one or has one open: { checks, review, mergeable, threads, head_ref } (each
 * null when GitHub did not say), or null for a task with no pull request.
 */
export function prStatus(row) {
  const own = row.kind === 'pr';
  if (!own && !Number(row.pr_count || 0)) return null;
  const pick = (name) => (own ? row[name] : row[`lpr_${name}`]) ?? null;
  return { checks: pick('pr_checks'), review: pick('pr_review'), mergeable: pick('pr_mergeable'), threads: pick('pr_threads') === null ? null : Number(pick('pr_threads')), head_ref: pick('pr_head_ref') };
}

/**
 * A task that is waiting on someone (Waiting) and has a comment, from somebody else, newer than the day it was marked waiting: the
 * reply it was waiting for.
 */
export function newReply(row) {
  if (!row.last_comment_at || row.last_comment_mine || row.state === 'done') return false;
  // A snoozed task is not waiting for anyone's answer: a comment does not wake it.
  if (row.snoozed || holdOf(row) !== 'waiting' || !row.hold_since) return false;
  const stamp = (value) => (value instanceof Date ? value.getTime() : Date.parse(String(value).includes('T') ? String(value) : `${String(value).replace(' ', 'T')}Z`));
  return stamp(row.last_comment_at) > stamp(row.hold_since);
}

function dueAgentOf(value) {
  const agent = value ? json(value) : null;
  return agent && { type: agent.type, time: agent.time, pending: Boolean(agent.pending) };
}

export function presentTask(row) {
  if (!row) return null;
  return {
    ...row,
    ...('project_repos' in row && { project_repos: reposOf(row.project_repos), project_repo_path: reposOf(row.project_repos)[0] ?? null }),
    focus: Boolean(row.focus),
    ...('project_assigned_only' in row && { project_assigned_only: row.project_assigned_only === null ? null : Boolean(row.project_assigned_only) }),
    open_pr: Boolean(row.open_pr),
    auto_merge: Boolean(row.auto_merge),
    ai_review: Boolean(row.ai_review),
    open_pr_override: undefined,
    auto_merge_override: undefined,
    ai_review_override: undefined,
    parent_id: row.parent_id ?? null,
    parent_title: row.parent_name ?? row.parent_title ?? null,
    parent_name: undefined,
    subtask_count: Number(row.subtask_count || 0),
    pr_status: prStatus(row),
    pr_checks: undefined,
    pr_review: undefined,
    pr_mergeable: undefined,
    pr_threads: undefined,
    pr_head_ref: undefined,
    lpr_pr_checks: undefined,
    lpr_pr_review: undefined,
    lpr_pr_mergeable: undefined,
    lpr_pr_threads: undefined,
    lpr_pr_head_ref: undefined,
    recurring: Boolean(row.recurring),
    recurring_label: row.recurring_label ?? null,
    blocked_by: row.blocked_by ? json(row.blocked_by) : [],
    children_done: row.children_total ? Number(row.children_done ?? 0) : null,
    children_total: row.children_total ? Number(row.children_total) : null,
    pr_count: Number(row.pr_count || 0),
    pr_url: row.pr_url ?? null,
    thread_status: row.thread_status ?? null,
    thread_link: row.thread_link ?? null,
    thread_reason: row.thread_reason ?? null,
    thread_asks: Boolean(row.thread_asks),
    thread_since: row.thread_since ? isoTime(row.thread_since) : null,
    // What a thread left in its own worktree (null when nothing): files not committed and commits not pushed.
    thread_dirty: Number(row.thread_dirty) || null,
    thread_unpushed: Number(row.thread_unpushed) || null,
    vanished: Boolean(row.vanished),
    due_agent: dueAgentOf(row.due_agent),
    outcome: outcomeOf(row.state, row.status),
    hold: holdOf(row),
    hold_status: undefined,
    hold_note: row.hold_note ?? null,
    hold_since: isoTime(row.hold_since),
    follow_up_on: row.follow_up_on ? String(row.follow_up_on).slice(0, 10) : null,
    snoozed: Boolean(row.snoozed),
    snoozed_until: isoTime(row.snoozed_until),
    estimate_minutes: row.estimate_minutes ?? null,
    source_estimate_minutes: row.source_estimate_minutes ?? null,
    planned_for: row.planned_for ? String(row.planned_for).slice(0, 10) : null,
    show_on: row.show_on ? String(row.show_on).slice(0, 10) : null,
    completed_at: isoTime(row.completed_at),
    labels: json(row.labels),
    assignees: json(row.assignees),
    author: row.author ?? null,
    comment_count: row.comment_count === null || row.comment_count === undefined ? null : Number(row.comment_count),
    last_comment_at: isoTime(row.last_comment_at),
    last_comment_by: row.last_comment_by ?? null,
    last_comment_mine: row.last_comment_at ? Boolean(row.last_comment_mine) : false,
    new_reply: newReply(row),
    due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
    start_date: row.start_date ? String(row.start_date).slice(0, 10) : null,
    source_created_at: isoTime(row.source_created_at),
    source_updated_at: isoTime(row.source_updated_at),
    seen_at: isoTime(row.seen_at),
    created_at: isoTime(row.created_at),
    updated_at: isoTime(row.updated_at)
  };
}

/**
 * A task as a list shows it: without its description and the standing instructions (a page of tasks never shows them, and they are
 * about half of what a list answer weighs). One task's own answer (getTask, `GET /tasks/:id`) keeps them.
 */
export function presentListedTask(row) {
  if (!row) return null;
  const { body: _body, client_instructions: _client, project_instructions: _project, ...task } = presentTask(row);
  return task;
}

export function clientRow(input) {
  const fields = pick(input, clientFields);
  for (const field of ['clickup_workspace', 'rhythm']) {
    if (fields[field] !== undefined) fields[field] = fields[field]?.length !== 0 && fields[field] ? JSON.stringify(fields[field]) : null;
  }
  return fields;
}

export function projectRow(input) {
  const fields = pick(input, projectFields);
  for (const field of ['repos', 'github_repos', 'clickup_targets', 'linear_targets', 'jira_targets', 'bitbucket_repos']) {
    if (fields[field] !== undefined) fields[field] = fields[field]?.length ? JSON.stringify(fields[field]) : null;
  }
  return fields;
}

export function presentPlan(row) {
  if (!row) return null;
  return {
    ...row, start_date: String(row.start_date).slice(0, 10), end_date: String(row.end_date).slice(0, 10),
    blocks: json(row.blocks), deferred: json(row.deferred), considered: row.considered ? json(row.considered) : null, ignored_events: row.ignored_events ? json(row.ignored_events) : [], request: row.request ? json(row.request) : null,
    locked_at: isoTime(row.locked_at), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at)
  };
}

export function presentAccount(row) {
  if (!row) return null;
  return { ...row, token_expires_at: isoTime(row.token_expires_at), disabled_at: isoTime(row.disabled_at), disabled: Boolean(row.disabled_at), checked_at: isoTime(row.checked_at), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at) };
}

export function presentPmNote(row) {
  if (!row) return null;
  const id = (value) => (value == null ? null : Number(value));
  return { ...row, id: Number(row.id), client_id: id(row.client_id), project_id: id(row.project_id), task_id: id(row.task_id), version: Number(row.version), deleted: Boolean(row.deleted), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at) };
}

export function presentLaunch(row) {
  if (!row) return null;
  return { ...row, options: row.options ? json(row.options) : null, output: row.output ? json(row.output) : null, progress: row.progress ? json(row.progress) : null, created_at: isoTime(row.created_at), claimed_at: isoTime(row.claimed_at), finished_at: isoTime(row.finished_at) };
}

/** The lines of progress a run keeps (the latest), and the longest of them. */
export const progressKept = 40;
export const progressChars = 200;

/** How a background run (the AI's research or design work) is told to a task's page: no prompt, just where it is and what it did. */
export function presentRun(row) {
  const options = row.options ? (typeof row.options === 'string' ? json(row.options) : row.options) : null;
  const steps = row.progress ? (typeof row.progress === 'string' ? json(row.progress) : row.progress) : [];
  return {
    id: row.id, action: row.action, status: row.status, message: row.message ?? null, reply: Boolean(options?.reply_to),
    steps: Array.isArray(steps) ? steps : [],
    created_at: isoTime(row.created_at), started_at: isoTime(row.claimed_at), finished_at: isoTime(row.finished_at)
  };
}

export function pick(input, fields) {
  return Object.fromEntries(fields.filter((field) => input[field] !== undefined).map((field) => [field, input[field]]));
}

// With the parent task (when pm has it) and how many of the task's own subtasks are still open.
export const taskSelect = `SELECT t.*, c.slug AS client_slug, c.name AS client_name, c.abbreviation AS client_abbreviation, c.color AS client_color,
  p.slug AS project_slug, p.name AS project_name, p.repos AS project_repos, p.assigned_only AS project_assigned_only,
  COALESCE(t.open_pr_override, p.auto_pr, c.auto_pr, FALSE) AS open_pr,
  -- AI review needs a pull request to read. With it on the agent does not merge: the review would still be running.
  (COALESCE(t.open_pr_override, p.auto_pr, c.auto_pr, FALSE) AND COALESCE(t.ai_review_override, p.ai_review, FALSE)) AS ai_review,
  (COALESCE(t.auto_merge_override, p.auto_merge, FALSE)
    AND NOT (COALESCE(t.open_pr_override, p.auto_pr, c.auto_pr, FALSE) AND COALESCE(t.ai_review_override, p.ai_review, FALSE))) AS auto_merge,
  c.instructions AS client_instructions, p.instructions AS project_instructions,
  pt.id AS parent_id, COALESCE(pt.title, t.parent_title) AS parent_name,
  (SELECT COUNT(*) FROM tasks ch WHERE ch.parent_key = t.external_key AND ch.state <> 'done') AS subtask_count,
  (SELECT COUNT(*) FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done') AS pr_count,
  lpr.url AS pr_url, lpr.pr_checks AS lpr_pr_checks, lpr.pr_review AS lpr_pr_review, lpr.pr_mergeable AS lpr_pr_mergeable,
  lpr.pr_threads AS lpr_pr_threads, lpr.pr_head_ref AS lpr_pr_head_ref,
  (SELECT th.status FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'settled'
    ORDER BY FIELD(th.status, 'needs_you', 'working', 'idle'), th.id DESC LIMIT 1) AS thread_status,
  (SELECT th.link FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'settled'
    ORDER BY FIELD(th.status, 'needs_you', 'working', 'idle'), th.id DESC LIMIT 1) AS thread_link,
  (SELECT th.reason FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'settled'
    ORDER BY FIELD(th.status, 'needs_you', 'working', 'idle'), th.id DESC LIMIT 1) AS thread_reason,
  -- Whether any of its threads has a question open, whatever the others are doing (SDC-303).
  EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.status IN ('idle', 'needs_you') AND (th.question IS NOT NULL OR th.reason = 'question')) AS thread_asks,
  (SELECT th.status_since FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'settled'
    ORDER BY FIELD(th.status, 'needs_you', 'working', 'idle'), th.id DESC LIMIT 1) AS thread_since,
  -- What the newest thread that left anything behind left in its worktree: files not committed, commits not pushed (NULL when none did).
  (SELECT th.work_dirty FROM task_threads th WHERE th.task_id = t.id AND (th.work_dirty > 0 OR th.work_unpushed > 0)
    ORDER BY th.id DESC LIMIT 1) AS thread_dirty,
  (SELECT th.work_unpushed FROM task_threads th WHERE th.task_id = t.id AND (th.work_dirty > 0 OR th.work_unpushed > 0)
    ORDER BY th.id DESC LIMIT 1) AS thread_unpushed,
  -- The agent set to start when it is due (schedules.js), and whether that run is still to come: not made, or queued or running.
  (SELECT JSON_OBJECT('type', s.agent->>'$.type', 'time', s.agent->>'$.time', 'pending', s.ran_at IS NULL
      OR EXISTS (SELECT 1 FROM launches l WHERE l.id = s.launch_id AND l.status IN ('queued', 'running')))
    FROM task_schedules s WHERE s.task_id = t.id AND s.agent IS NOT NULL AND s.agent->>'$.after' IS NULL) AS due_agent
  FROM tasks t JOIN clients c ON c.id = t.client_id LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN tasks pt ON pt.external_key = t.parent_key
  -- The newest open pull request that closes the task, read once for its url and standing.
  LEFT JOIN LATERAL (SELECT pr.url, pr.pr_checks, pr.pr_review, pr.pr_mergeable, pr.pr_threads, pr.pr_head_ref FROM tasks pr
    WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) lpr ON TRUE`;

// Open tasks first by how far along they are, then focused ones, then those due soonest, then the newest.
export const taskOrder = `ORDER BY FIELD(t.state, 'active', 'open', 'done'), t.focus DESC, t.due_date IS NULL, t.due_date,
  COALESCE(t.source_updated_at, t.created_at) DESC, t.id DESC`;

/** When a task last saw activity at its source: its last update there, else when it was made there, else when pm first saw it. */
export const taskActivitySql = 'COALESCE(t.source_updated_at, t.source_created_at, t.created_at)';
/** Whole days since a presented task last saw activity at its source (0 when that is not known). */
export function idleDays(task, now = Date.now()) {
  const at = task.source_updated_at ?? task.source_created_at ?? task.created_at;
  const time = at ? Date.parse(String(at).includes('T') ? String(at) : `${String(at).replace(' ', 'T')}Z`) : NaN;
  return Number.isFinite(time) ? Math.max(Math.floor((now - time) / 86_400_000), 0) : 0;
}

// Finished tasks, the latest first: what you want to see when you look back.
export const finishedOrder = 'ORDER BY COALESCE(t.completed_at, t.source_updated_at, t.created_at) DESC, t.id DESC';

// A pull request that names an open task is shown with that task, not on its own.
export const hideLinkedPullRequests = "NOT (t.kind = 'pr' AND EXISTS (SELECT 1 FROM tasks linked WHERE linked.external_key = t.closes_key AND linked.state <> 'done'))";

export const countColumns = `COALESCE(SUM(t.state IN ('open', 'active')), 0) AS open_count, COALESCE(SUM(t.state = 'active'), 0) AS active_count,
        MIN(CASE WHEN t.state IN ('open', 'active') AND t.kind <> 'pr' AND COALESCE(t.hold, '') <> 'waiting' THEN COALESCE(t.planned_for, t.due_date) END) AS earliest_day`;
