// The MySQL store: every query pm makes. Routes and the sync call these methods and never write SQL themselves.
import { createHash } from 'node:crypto';
import { getPool } from './pool.js';
import { notPlannedPattern, outcomeOf } from '../outcome.js';
import { usersMethods } from './store/users.js';
import { credentialsMethods } from './store/credentials.js';
import { oauthMethods } from './store/oauth.js';
import { notificationsMethods } from './store/notifications.js';

export const projectStatuses = ['active', 'paused', 'done'];
/** The apps an agent can be started in. `t3` is the default, and the only one pm follows afterwards (threads, status). */
export const agentApps = ['t3', 'claude', 'codex'];
export const defaultAgentApp = 't3';
/** `agent` is resolved to one of agentApps (the project's choice, else the account's) before it is queued. */
export const launchActions = ['agent', ...agentApps, 'rex', 'editor'];
const clientFields = ['slug', 'name', 'color', 'notes_folder', 'biz_client_id', 'linear_initiative', 'clickup_workspace', 'instructions', 'auto_pr', 'archived'];
const projectFields = ['client_id', 'slug', 'name', 'status', 'description', 'repos', 'base_branch', 'instructions', 'agent_provider', 'agent_model', 'agent_app', 'auto_pr', 'github_repos', 'github_account_id', 'clickup_targets', 'clickup_account_id', 'linear_targets', 'linear_account_id', 'jira_targets', 'jira_account_id', 'assigned_only', 'notes_file'];
const accountColumns = 'id, provider, external_id, login, name, avatar_url, scopes, token_expires_at, disabled_at, status, status_message, checked_at, created_at, updated_at';

/** MySQL's UTC "YYYY-MM-DD HH:MM:SS" for a Date. */
export const sqlTime = (date = new Date()) => date.toISOString().slice(0, 19).replace('T', ' ');
/** The other way: a stored UTC time as ISO 8601, or null. */
const isoTime = (value) => (value ? `${String(value).replace(' ', 'T')}Z` : null);
const json = (value) => (typeof value === 'string' ? JSON.parse(value) : value ?? []);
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

/**
 * The color a client shows: its own when one was picked, else the color of the Linear initiative it is tied to (kept in
 * the tie, and re-read on every sync). `color` is what to draw; `own_color` is the override (what an edit form shows),
 * and `linear_color` is what Linear says.
 */
export function clientColors(row) {
  const tie = row.linear_initiative ? json(row.linear_initiative) : null;
  const own = row.color || null;
  const linear = tie?.color || null;
  return { color: own ?? linear, own_color: own, linear_color: linear };
}
/** The same choice in SQL, for the `client_color` that tasks, projects and events carry. */
const clientColorSql = (alias) => `COALESCE(${alias}.color, NULLIF(JSON_UNQUOTE(JSON_EXTRACT(${alias}.linear_initiative, '$.color')), 'null'))`;

function presentClient(row) {
  if (!row) return null;
  return {
    ...row,
    ...('linear_initiative' in row && clientColors(row)),
    archived: Boolean(row.archived),
    ...('auto_pr' in row && { auto_pr: Boolean(row.auto_pr) }),
    ...('linear_initiative' in row && { linear_initiative: row.linear_initiative ? json(row.linear_initiative) : null }),
    ...('clickup_workspace' in row && { clickup_workspace: row.clickup_workspace ? json(row.clickup_workspace) : null }),
    ...('clickup_targets' in row && { clickup_targets: json(row.clickup_targets) }),
    ...('linear_targets' in row && { linear_targets: json(row.linear_targets) }),
    ...('jira_targets' in row && { jira_targets: json(row.jira_targets) }),
    ...('assigned_only' in row && { assigned_only: Boolean(row.assigned_only) }),
    ...('auto_pr' in row && { auto_pr: row.auto_pr === null ? null : Boolean(row.auto_pr) }),
    ...('client_auto_pr' in row && { client_auto_pr: Boolean(row.client_auto_pr) }),
    created_at: isoTime(row.created_at),
    updated_at: isoTime(row.updated_at),
    ...(row.open_count !== undefined && { open_count: Number(row.open_count), active_count: Number(row.active_count), project_count: Number(row.project_count) })
  };
}

/** A project's folders on the Mac: `repos`, and `repo_path` (the first) for anything that wants just one. */
const reposOf = (value) => (value ? json(value) : []);

function presentProject(row) {
  if (!row) return null;
  return {
    ...row,
    ...('repos' in row && { repos: reposOf(row.repos), repo_path: reposOf(row.repos)[0] ?? null }),
    ...('github_repos' in row && { github_repos: reposOf(row.github_repos), github_repo: reposOf(row.github_repos)[0] ?? null }),
    ...('clickup_targets' in row && { clickup_targets: json(row.clickup_targets) }),
    ...('linear_targets' in row && { linear_targets: json(row.linear_targets) }),
    ...('jira_targets' in row && { jira_targets: json(row.jira_targets) }),
    ...('assigned_only' in row && { assigned_only: Boolean(row.assigned_only) }),
    created_at: isoTime(row.created_at),
    updated_at: isoTime(row.updated_at),
    ...(row.open_count !== undefined && { open_count: Number(row.open_count), active_count: Number(row.active_count) })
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

export function presentTask(row) {
  if (!row) return null;
  return {
    ...row,
    ...('project_repos' in row && { project_repos: reposOf(row.project_repos), project_repo_path: reposOf(row.project_repos)[0] ?? null }),
    focus: Boolean(row.focus),
    open_pr: Boolean(row.open_pr),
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
    pr_count: Number(row.pr_count || 0),
    pr_url: row.pr_url ?? null,
    thread_status: row.thread_status ?? null,
    thread_link: row.thread_link ?? null,
    vanished: Boolean(row.vanished),
    outcome: outcomeOf(row.state, row.status),
    estimate_minutes: row.estimate_minutes ?? null,
    source_estimate_minutes: row.source_estimate_minutes ?? null,
    planned_for: row.planned_for ? String(row.planned_for).slice(0, 10) : null,
    completed_at: isoTime(row.completed_at),
    labels: json(row.labels),
    assignees: json(row.assignees),
    due_date: row.due_date ? String(row.due_date).slice(0, 10) : null,
    start_date: row.start_date ? String(row.start_date).slice(0, 10) : null,
    source_created_at: isoTime(row.source_created_at),
    source_updated_at: isoTime(row.source_updated_at),
    seen_at: isoTime(row.seen_at),
    created_at: isoTime(row.created_at),
    updated_at: isoTime(row.updated_at)
  };
}

function clientRow(input) {
  const fields = pick(input, clientFields);
  for (const field of ['linear_initiative', 'clickup_workspace']) {
    if (fields[field] !== undefined) fields[field] = fields[field] ? JSON.stringify(fields[field]) : null;
  }
  return fields;
}

function projectRow(input) {
  const fields = pick(input, projectFields);
  for (const field of ['repos', 'github_repos', 'clickup_targets', 'linear_targets', 'jira_targets']) {
    if (fields[field] !== undefined) fields[field] = fields[field]?.length ? JSON.stringify(fields[field]) : null;
  }
  return fields;
}

function presentPlan(row) {
  if (!row) return null;
  return {
    ...row, start_date: String(row.start_date).slice(0, 10), end_date: String(row.end_date).slice(0, 10),
    blocks: json(row.blocks), deferred: json(row.deferred), ignored_events: row.ignored_events ? json(row.ignored_events) : [], request: row.request ? json(row.request) : null,
    locked_at: isoTime(row.locked_at), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at)
  };
}

function presentAccount(row) {
  if (!row) return null;
  return { ...row, token_expires_at: isoTime(row.token_expires_at), disabled_at: isoTime(row.disabled_at), disabled: Boolean(row.disabled_at), checked_at: isoTime(row.checked_at), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at) };
}

function presentPmNote(row) {
  if (!row) return null;
  const id = (value) => (value == null ? null : Number(value));
  return { ...row, id: Number(row.id), client_id: id(row.client_id), project_id: id(row.project_id), task_id: id(row.task_id), version: Number(row.version), deleted: Boolean(row.deleted), created_at: isoTime(row.created_at), updated_at: isoTime(row.updated_at) };
}

function presentLaunch(row) {
  if (!row) return null;
  return { ...row, options: row.options ? json(row.options) : null, output: row.output ? json(row.output) : null, created_at: isoTime(row.created_at), claimed_at: isoTime(row.claimed_at), finished_at: isoTime(row.finished_at) };
}

function pick(input, fields) {
  return Object.fromEntries(fields.filter((field) => input[field] !== undefined).map((field) => [field, input[field]]));
}

// With the parent task (when pm has it) and how many of the task's own subtasks are still open.
const taskSelect = `SELECT t.*, c.slug AS client_slug, c.name AS client_name, ${clientColorSql('c')} AS client_color,
  p.slug AS project_slug, p.name AS project_name, p.repos AS project_repos,
  COALESCE(p.auto_pr, c.auto_pr, FALSE) AS open_pr, c.instructions AS client_instructions, p.instructions AS project_instructions,
  pt.id AS parent_id, COALESCE(pt.title, t.parent_title) AS parent_name,
  (SELECT COUNT(*) FROM tasks ch WHERE ch.parent_key = t.external_key AND ch.state <> 'done') AS subtask_count,
  (SELECT COUNT(*) FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done') AS pr_count,
  (SELECT pr.url FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) AS pr_url,
  (SELECT pr.pr_checks FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) AS lpr_pr_checks,
  (SELECT pr.pr_review FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) AS lpr_pr_review,
  (SELECT pr.pr_mergeable FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) AS lpr_pr_mergeable,
  (SELECT pr.pr_threads FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) AS lpr_pr_threads,
  (SELECT pr.pr_head_ref FROM tasks pr WHERE pr.closes_key = t.external_key AND pr.state <> 'done' ORDER BY pr.id DESC LIMIT 1) AS lpr_pr_head_ref,
  (SELECT th.status FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'settled'
    ORDER BY FIELD(th.status, 'needs_you', 'working', 'idle'), th.id DESC LIMIT 1) AS thread_status,
  (SELECT th.link FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'settled'
    ORDER BY FIELD(th.status, 'needs_you', 'working', 'idle'), th.id DESC LIMIT 1) AS thread_link
  FROM tasks t JOIN clients c ON c.id = t.client_id LEFT JOIN projects p ON p.id = t.project_id
  LEFT JOIN tasks pt ON pt.external_key = t.parent_key`;

// Open tasks first by how far along they are, then focused ones, then those due soonest, then the newest.
const taskOrder = `ORDER BY FIELD(t.state, 'active', 'open', 'done'), t.focus DESC, t.due_date IS NULL, t.due_date,
  COALESCE(t.source_updated_at, t.created_at) DESC, t.id DESC`;

// Finished tasks, the latest first: what you want to see when you look back.
const finishedOrder = 'ORDER BY COALESCE(t.completed_at, t.source_updated_at, t.created_at) DESC, t.id DESC';

// A pull request that names an open task is shown with that task, not on its own.
const hideLinkedPullRequests = "NOT (t.kind = 'pr' AND EXISTS (SELECT 1 FROM tasks linked WHERE linked.external_key = t.closes_key AND linked.state <> 'done'))";

const countColumns = `COALESCE(SUM(t.state IN ('open', 'active')), 0) AS open_count, COALESCE(SUM(t.state = 'active'), 0) AS active_count`;

export class MySqlStore {
  constructor(pool = getPool()) {
    this.pool = pool;
  }

  async query(sql, values = []) {
    const [rows] = await this.pool.query(sql, values);
    return rows;
  }

  // ------------------------------------------------------------------------------------------------------- clients

  async listClients({ includeArchived = false } = {}) {
    const rows = await this.query(`SELECT c.*,
        (SELECT COUNT(*) FROM projects p WHERE p.client_id = c.id AND p.status = 'active') AS project_count,
        ${countColumns}
      FROM clients c LEFT JOIN tasks t ON t.client_id = c.id
      ${includeArchived ? '' : 'WHERE c.archived = FALSE'}
      GROUP BY c.id ORDER BY c.name`);
    return rows.map(presentClient);
  }

  async getClient(ref) {
    const [row] = await this.query('SELECT * FROM clients WHERE id = ? OR slug = ? LIMIT 1', [/^\d+$/.test(String(ref)) ? Number(ref) : -1, String(ref)]);
    return presentClient(row);
  }

  /** Forgets every tie between a pm client and a Biz client (they mean nothing in another Biz). */
  async clearBizTies() {
    const [result] = await this.pool.query('UPDATE clients SET biz_client_id = NULL WHERE biz_client_id IS NOT NULL');
    return result.affectedRows;
  }

  async getClientByBizId(bizClientId) {
    const [row] = await this.query('SELECT * FROM clients WHERE biz_client_id = ? LIMIT 1', [String(bizClientId)]);
    return presentClient(row);
  }

  async getClientByFolder(folder) {
    const [row] = await this.query('SELECT * FROM clients WHERE notes_folder = ? OR (notes_folder IS NULL AND slug = ?) LIMIT 1', [folder, folder]);
    return presentClient(row);
  }

  async createClient(input) {
    const fields = clientRow(input);
    const [result] = await this.pool.query('INSERT INTO clients SET ?', [fields]);
    return this.getClient(result.insertId);
  }

  async updateClient(id, input) {
    const fields = clientRow(input);
    if (Object.keys(fields).length) await this.pool.query('UPDATE clients SET ? WHERE id = ?', [fields, id]);
    return this.getClient(id);
  }

  // ------------------------------------------------------------------------------------------------------ projects

  async listProjects({ clientId, status, q } = {}) {
    const where = ['c.archived = FALSE'];
    const values = [];
    if (clientId) { where.push('p.client_id = ?'); values.push(clientId); }
    if (status && status !== 'all') { where.push('p.status = ?'); values.push(status); }
    if (q) {
      where.push('(p.name LIKE ? OR p.slug LIKE ? OR c.name LIKE ? OR p.description LIKE ?)');
      const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
      values.push(like, like, like, like);
    }
    const rows = await this.query(`SELECT p.*, c.auto_pr AS client_auto_pr, c.notes_folder AS client_notes_folder, c.slug AS client_slug, c.name AS client_name, ${clientColorSql('c')} AS client_color,
        ${countColumns},
        MAX(COALESCE(t.source_updated_at, t.updated_at)) AS last_activity_at
      FROM projects p JOIN clients c ON c.id = p.client_id LEFT JOIN tasks t ON t.project_id = p.id
      WHERE ${where.join(' AND ')}
      GROUP BY p.id ORDER BY FIELD(p.status, 'active', 'paused', 'done'), c.name, p.name`, values);
    return rows.map((row) => ({ ...presentProject(row), last_activity_at: isoTime(row.last_activity_at) }));
  }

  /** A project by id, by "client/project" slugs, or by its slug alone when only one client has it. */
  async getProject(ref) {
    const text = String(ref);
    let rows;
    if (/^\d+$/.test(text)) {
      rows = await this.query('SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?', [Number(text)]);
    } else if (text.includes('/')) {
      const [client, project] = text.split('/', 2);
      rows = await this.query('SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE c.slug = ? AND p.slug = ?', [client, project]);
    } else {
      rows = await this.query('SELECT p.*, c.auto_pr AS client_auto_pr, c.slug AS client_slug, c.name AS client_name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.slug = ?', [text]);
      if (rows.length > 1) {
        const error = new Error(`More than one client has a project called ${text}; use client/${text}`);
        error.status = 409;
        throw error;
      }
    }
    return presentProject(rows[0]);
  }

  async findProject(clientId, slug) {
    const [row] = await this.query('SELECT * FROM projects WHERE client_id = ? AND slug = ?', [clientId, slug]);
    return presentProject(row);
  }

  async createProject(input) {
    const [result] = await this.pool.query('INSERT INTO projects SET ?', [projectRow(input)]);
    return this.getProject(result.insertId);
  }

  async updateProject(id, input) {
    const fields = projectRow(input);
    if (Object.keys(fields).length) await this.pool.query('UPDATE projects SET ? WHERE id = ?', [fields, id]);
    return this.getProject(id);
  }

  async deleteProject(id) {
    const [result] = await this.pool.query('DELETE FROM projects WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  /** Projects with a GitHub repository, ClickUp lists or Linear teams to read. */
  async projectsWithRemoteSources() {
    return (await this.query(`SELECT p.* FROM projects p JOIN clients c ON c.id = p.client_id
      WHERE c.archived = FALSE AND p.status <> 'done' AND (JSON_LENGTH(p.github_repos) > 0 OR JSON_LENGTH(p.clickup_targets) > 0 OR JSON_LENGTH(p.linear_targets) > 0 OR JSON_LENGTH(p.jira_targets) > 0)`)).map(presentProject);
  }

  // --------------------------------------------------------------------------------------------------------- tasks

  /**
   * Tasks, filtered. `scheduled` keeps open tasks that have a planned or due date; `finishedSince` (an ISO time) keeps
   * tasks that finished then or later. `state` is open, active, done (finished either way), completed, not_planned (closed
   * without doing it) or all. A pull request that names an open task is shown with that task instead of on its
   * own, unless `linkedPullRequests` asks for them.
   */
  async listTasks({ clientId, projectId, source, state = 'open', focus, q, scheduled, finishedSince, kind, linkedPullRequests = false, agents = false, limit = 500 } = {}) {
    const where = ['c.archived = FALSE', "(p.id IS NULL OR p.status <> 'done')"];
    const values = [];
    if (!linkedPullRequests) where.push(hideLinkedPullRequests);
    if (agents) where.push("EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.status IN ('needs_you', 'working'))");
    if (scheduled) where.push("t.state IN ('open', 'active') AND (t.planned_for IS NOT NULL OR t.due_date IS NOT NULL)");
    if (finishedSince) { where.push("t.state = 'done' AND t.completed_at >= ?"); values.push(sqlTime(new Date(finishedSince))); }
    if (clientId) { where.push('t.client_id = ?'); values.push(clientId); }
    if (projectId === 'none') where.push('t.project_id IS NULL');
    else if (projectId) { where.push('t.project_id = ?'); values.push(projectId); }
    if (source) { where.push('t.source = ?'); values.push(source); }
    if (kind) { where.push('t.kind = ?'); values.push(kind); }
    if (state === 'open') where.push("t.state IN ('open', 'active')");
    // `completed` and `not_planned` are the two ways a task ends; `done` is both.
    else if (state === 'completed' || state === 'not_planned') {
      where.push(`t.state = 'done' AND COALESCE(t.status, '') ${state === 'completed' ? 'NOT REGEXP' : 'REGEXP'} ?`);
      values.push(notPlannedPattern);
    } else if (state && state !== 'all') { where.push('t.state = ?'); values.push(state); }
    if (focus) where.push('t.focus = TRUE');
    if (q) {
      where.push('(t.title LIKE ? OR t.external_id LIKE ? OR t.section LIKE ?)');
      const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
      values.push(like, like, like);
    }
    values.push(Math.min(Number(limit) || 500, 2000));
    const finished = ['done', 'completed', 'not_planned'].includes(state);
    const rows = await this.query(`${taskSelect} WHERE ${where.join(' AND ')} ${finished ? finishedOrder : taskOrder} LIMIT ?`, values);
    return rows.map(presentTask);
  }

  /** What search matches tasks on (id, title, external id, section), every task listTasks would show, in its order. Cheap to read. */
  async searchableTasks() {
    return this.query(`SELECT t.id, t.title, t.external_id, t.section FROM tasks t JOIN clients c ON c.id = t.client_id LEFT JOIN projects p ON p.id = t.project_id
      WHERE c.archived = FALSE AND (p.id IS NULL OR p.status <> 'done') AND ${hideLinkedPullRequests} ${taskOrder}`);
  }

  /** These tasks, as listTasks shows them, in the order of `ids`. */
  async tasksByIds(ids) {
    if (!ids.length) return [];
    const rows = (await this.query(`${taskSelect} WHERE t.id IN (?)`, [ids])).map(presentTask);
    return ids.map((id) => rows.find((task) => task.id === id)).filter(Boolean);
  }

  async getTask(id) {
    const [row] = await this.query(`${taskSelect} WHERE t.id = ?`, [Number(id) || 0]);
    return presentTask(row);
  }

  /** A task's subtasks (open and done), in the usual order. */
  async listSubtasks(task) {
    return (await this.query(`${taskSelect} WHERE t.parent_key = ? ${taskOrder}`, [task.external_key])).map(presentTask);
  }

  async getTaskByExternalId(source, externalId) {
    const [row] = await this.query(`${taskSelect} WHERE t.external_key = ?`, [externalKey(source, externalId)]);
    return presentTask(row);
  }

  /** Inserts or refreshes one task from a source. Local fields (focus) are never touched by a sync. Says what it was before: `{ id, created, previous }`. */
  async upsertTask(task, { quiet = false } = {}) {
    const row = {
      client_id: task.client_id,
      project_id: task.project_id ?? null,
      source: task.source,
      scope: task.scope,
      kind: task.kind || 'task',
      external_id: task.external_id,
      external_key: externalKey(task.source, task.external_id),
      title: String(task.title).slice(0, 1024),
      body: task.body ?? null,
      status: String(task.status || 'open').slice(0, 64),
      state: task.state || 'open',
      url: task.url ?? null,
      file: task.file ?? null,
      line: task.line ?? null,
      section: task.section ? String(task.section).slice(0, 255) : null,
      labels: JSON.stringify(task.labels || []),
      assignees: JSON.stringify(task.assignees || []),
      priority: task.priority ?? null,
      parent_external_id: task.parent_external_id ?? null,
      parent_title: task.parent_title ? String(task.parent_title).slice(0, 1024) : null,
      parent_key: task.parent_external_id ? externalKey(task.source, task.parent_external_id) : null,
      pr_checks: task.pr_checks ?? null,
      pr_review: task.pr_review ?? null,
      pr_mergeable: task.pr_mergeable ?? null,
      pr_threads: task.pr_threads ?? null,
      pr_head_ref: task.pr_head_ref ?? null,
      recurring: task.recurring ? 1 : 0,
      recurring_label: task.recurring_label ? String(task.recurring_label).slice(0, 255) : null,
      due_date: task.due_date ?? null,
      source_estimate_minutes: task.source_estimate_minutes ?? null,
      start_date: task.start_date ?? null,
      source_created_at: task.source_created_at ? sqlTime(new Date(task.source_created_at)) : null,
      source_updated_at: task.source_updated_at ? sqlTime(new Date(task.source_updated_at)) : null,
      seen_at: task.seen_at
    };
    // Update first and insert only new tasks: INSERT ... ON DUPLICATE KEY UPDATE would use up an id on every sync, and
    // task ids are what people type (`pm done 12`), so they should stay small and steady.
    const { external_key: key, ...changes } = row;
    const [[old]] = await this.pool.query('SELECT id, state, status, vanished, pr_checks, pr_review, pr_threads FROM tasks WHERE external_key = ?', [key]);
    if (old) {
      // Seen again, so it is back on the list; and a change of state is noted when it came from outside pm.
      changes.vanished = false;
      if (row.state === 'done' && old.state !== 'done') changes.completed_at = sqlTime();
      if (row.state !== 'done' && old.state === 'done') changes.completed_at = null;
      await this.pool.query('UPDATE tasks SET ? WHERE id = ?', [changes, old.id]);
      if (old.state !== row.state || old.status !== row.status) {
        const kind = old.state === row.state ? 'status' : row.state === 'done' ? 'finished' : row.state === 'active' ? 'started' : 'reopened';
        await this.recordEvent({ task_id: old.id, row, kind, detail: old.state === row.state ? `${old.status} → ${row.status}` : row.status });
      }
      return { id: Number(old.id), created: false, previous: { state: old.state, status: old.status, vanished: Boolean(old.vanished), pr_checks: old.pr_checks ?? null, pr_review: old.pr_review ?? null, pr_threads: old.pr_threads ?? null } };
    }
    const columns = Object.keys(row);
    const updates = columns.filter((column) => column !== 'external_key').map((column) => `${column} = VALUES(${column})`).join(', ');
    // Still an upsert, in case two syncs race to add the same task.
    const [inserted] = await this.pool.query(`INSERT INTO tasks (${columns.join(', ')}) VALUES (?) ON DUPLICATE KEY UPDATE ${updates}`, [Object.values(row)]);
    if (!quiet) await this.recordEvent({ task_id: inserted.insertId || null, row, kind: 'new', detail: row.status });
    return { id: Number(inserted.insertId) || null, created: true, previous: null };
  }

  async recordEvent({ task_id = null, row, kind, detail = null }) {
    await this.pool.query('INSERT INTO task_events (task_id, client_id, project_id, source, kind, title, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [task_id, row.client_id, row.project_id ?? null, row.source, kind, String(row.title).slice(0, 1024), detail ? String(detail).slice(0, 255) : null]);
  }

  /** How many tasks a scope has, so a project's first sync can be told apart from later ones. */
  async scopeSize(scope) {
    const [row] = await this.query('SELECT COUNT(*) AS count FROM tasks WHERE scope = ?', [scope]);
    return Number(row.count);
  }

  /**
   * Tasks that left a remote scope (closed, or not assigned to you any more) stay as done for 30 days, so "what did I
   * finish" has an answer; older ones go.
   */
  async retireStaleTasks(scope, seenBefore) {
    const gone = await this.query("SELECT id, client_id, project_id, source, title FROM tasks WHERE scope = ? AND seen_at < ? AND state <> 'done'", [scope, seenBefore]);
    if (gone.length) {
      await this.pool.query("UPDATE tasks SET state = 'done', vanished = TRUE, completed_at = UTC_TIMESTAMP() WHERE id IN (?)", [gone.map((task) => task.id)]);
      for (const task of gone) await this.recordEvent({ task_id: task.id, row: task, kind: 'cleared', detail: 'closed, or no longer yours' });
    }
    const [purged] = await this.pool.query("DELETE FROM tasks WHERE scope = ? AND state = 'done' AND seen_at < UTC_TIMESTAMP() - INTERVAL 30 DAY", [scope]);
    return gone.length + purged.affectedRows;
  }

  /** Removes a scope's tasks that the latest read of it did not see: closed, deleted, or moved elsewhere. */
  async deleteStaleTasks(scope, seenBefore) {
    const [result] = await this.pool.query('DELETE FROM tasks WHERE scope = ? AND seen_at < ?', [scope, seenBefore]);
    return result.affectedRows;
  }

  // -------------------------------------------------------------------------------------------------------- calendars

  /** Every Google calendar of every connected account, with the account's login. */
  async listCalendars() {
    return (await this.query(`SELECT c.*, a.login AS account_login FROM calendars c JOIN accounts a ON a.id = c.account_id ORDER BY a.id, c.is_primary DESC, c.name`))
      .map((row) => ({ ...row, is_primary: Boolean(row.is_primary), include_busy: Boolean(row.include_busy), synced_at: isoTime(row.synced_at) }));
  }

  /** Brings an account's calendar list up to date, keeping the include choice of those already known; others are dropped. */
  async syncCalendars(accountId, items) {
    for (const item of items) {
      await this.pool.query(`INSERT INTO calendars (account_id, google_id, name, color, access_role, is_primary, include_busy, synced_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE name = VALUES(name), color = VALUES(color), access_role = VALUES(access_role), is_primary = VALUES(is_primary), synced_at = UTC_TIMESTAMP()`,
      [accountId, item.google_id, String(item.name).slice(0, 255), item.color || null, item.access_role, Boolean(item.is_primary), item.include_busy]);
    }
    const keep = items.map((item) => item.google_id);
    if (keep.length) await this.pool.query('DELETE FROM calendars WHERE account_id = ? AND google_id NOT IN (?)', [accountId, keep]);
    else await this.pool.query('DELETE FROM calendars WHERE account_id = ?', [accountId]);
  }

  async updateCalendar(id, { include_busy }) {
    await this.pool.query('UPDATE calendars SET include_busy = ? WHERE id = ?', [Boolean(include_busy), id]);
    return (await this.listCalendars()).find((calendar) => calendar.id === Number(id)) ?? null;
  }

  // ------------------------------------------------------------------------------------------------------------ plans

  async createPlan(plan) {
    const [result] = await this.pool.query(`INSERT INTO plans (user_id, kind, plan_by, start_date, end_date, status, source, summary, note, instruction, blocks, deferred, request)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [plan.user_id ?? null, plan.kind, plan.plan_by || 'task', plan.start_date, plan.end_date, plan.status || 'proposed', plan.source || 'rules', plan.summary ?? null,
      plan.note ?? null, plan.instruction ?? null, JSON.stringify(plan.blocks || []), JSON.stringify(plan.deferred || []), plan.request ? JSON.stringify(plan.request) : null]);
    return this.getPlan(result.insertId);
  }

  async getPlan(id) {
    const [row] = await this.query('SELECT * FROM plans WHERE id = ?', [Number(id) || 0]);
    return presentPlan(row);
  }

  async updatePlan(id, changes) {
    const fields = pick(changes, ['status', 'source', 'summary', 'note', 'instruction', 'revision', 'locked_at', 'request']);
    for (const name of ['blocks', 'deferred', 'ignored_events']) if (changes[name] !== undefined) fields[name] = JSON.stringify(changes[name]);
    if (fields.request !== undefined && fields.request !== null) fields.request = JSON.stringify(fields.request);
    if (Object.keys(fields).length) await this.pool.query('UPDATE plans SET ? WHERE id = ?', [fields, id]);
    return this.getPlan(id);
  }

  /** Plans whose dates touch [from, to], newest first; `kind` narrows them. With `userId`, that person's plans and the ones nobody owns. */
  async listPlans({ from, to, kind, status, userId } = {}) {
    const where = ['1 = 1'];
    const values = [];
    if (userId) { where.push('(user_id IS NULL OR user_id = ?)'); values.push(userId); }
    if (from) { where.push('end_date >= ?'); values.push(from); }
    if (to) { where.push('start_date <= ?'); values.push(to); }
    if (kind) { where.push('kind = ?'); values.push(kind); }
    if (status) { where.push('status = ?'); values.push(status); }
    return (await this.query(`SELECT * FROM plans WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 100`, values)).map(presentPlan);
  }

  async deletePlan(id) {
    const [result] = await this.pool.query('DELETE FROM plans WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  /** Open tasks with what pull request matching needs. */
  async linkableTasks() {
    return this.query("SELECT id, client_id, source, kind, external_id, external_key, title, body, state, closes_key FROM tasks WHERE state <> 'done'");
  }

  /** Records which task each pull request names ({ pullRequestId: externalKey | null }), changing only what differs. */
  async setClosesKeys(matches, current) {
    let changed = 0;
    for (const [id, key] of matches) {
      if ((current.get(id) ?? null) === key) continue;
      await this.pool.query('UPDATE tasks SET closes_key = ? WHERE id = ?', [key, id]);
      changed += 1;
    }
    return changed;
  }

  /** Every T3 thread pm started for a task in the last two weeks, plus those it already follows: what `pm agent` checks. */
  async threadsToWatch() {
    const rows = await this.query(`SELECT DISTINCT l.task_id, l.result_url AS link FROM launches l
      WHERE l.action = 't3' AND l.status = 'done' AND l.result_url IS NOT NULL AND l.task_id IS NOT NULL
        AND l.finished_at > UTC_TIMESTAMP() - INTERVAL 14 DAY
      AND NOT EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = l.task_id AND th.link = l.result_url AND th.status = 'settled')`);
    return rows.map((row) => ({ task_id: row.task_id, link: row.link, thread_id: threadIdOf(row.link) }));
  }

  /** What `pm agent` saw of a task's threads. */
  async saveThreads(reports) {
    for (const report of reports) {
      await this.pool.query(`INSERT INTO task_threads (task_id, thread_id, link, title, status, pending_requests, pr_url, pr_state, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE link = VALUES(link), title = VALUES(title), status = VALUES(status), pending_requests = VALUES(pending_requests),
          pr_url = VALUES(pr_url), pr_state = VALUES(pr_state), checked_at = UTC_TIMESTAMP()`,
      [report.task_id, report.thread_id, report.link, report.title ?? null, report.status, report.pending_requests ?? 0, report.pr_url ?? null, report.pr_state ?? null]);
    }
  }

  async listThreads(taskId) {
    return (await this.query('SELECT * FROM task_threads WHERE task_id = ? ORDER BY id DESC', [taskId])).map((row) => ({ ...row, checked_at: isoTime(row.checked_at), created_at: isoTime(row.created_at) }));
  }

  /** Open pull requests that name this task. */
  async listLinkedPullRequests(task) {
    return (await this.query(`${taskSelect} WHERE t.closes_key = ? AND t.state <> 'done' ORDER BY t.id DESC`, [task.external_key])).map(presentTask);
  }

  /** The newest events first; `since` (an ISO time) keeps only later ones. */
  async listEvents({ since, limit = 200 } = {}) {
    const rows = await this.query(`SELECT e.*, c.slug AS client_slug, c.name AS client_name, ${clientColorSql('c')} AS client_color, p.name AS project_name
      FROM task_events e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN projects p ON p.id = e.project_id
      ${since ? 'WHERE e.created_at > ?' : ''} ORDER BY e.id DESC LIMIT ?`, [...(since ? [sqlTime(new Date(since))] : []), Math.min(Number(limit) || 200, 1000)]);
    return rows.map((row) => ({ ...row, created_at: isoTime(row.created_at) }));
  }

  async countEvents({ since } = {}) {
    const [row] = await this.query(`SELECT COUNT(*) AS count FROM task_events ${since ? 'WHERE created_at > ?' : ''}`, since ? [sqlTime(new Date(since))] : []);
    return Number(row.count);
  }

  /** Events older than 60 days are dropped. */
  async pruneEvents() {
    const [result] = await this.pool.query('DELETE FROM task_events WHERE created_at < UTC_TIMESTAMP() - INTERVAL 60 DAY');
    return result.affectedRows;
  }

  async deleteStaleScopes(source, liveScopes) {
    if (!liveScopes.length) return (await this.pool.query('DELETE FROM tasks WHERE source = ?', [source]))[0].affectedRows;
    const [result] = await this.pool.query('DELETE FROM tasks WHERE source = ? AND scope NOT IN (?)', [source, liveScopes]);
    return result.affectedRows;
  }

  /** Removes a task from pm (after it was deleted at its source). Notes tied to it stay, untied; events and launches keep their text. */
  async deleteTask(id) {
    const [result] = await this.pool.query('DELETE FROM tasks WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  async updateTask(id, input) {
    const fields = pick(input, ['focus', 'status', 'state', 'planned_for', 'due_date', 'estimate_minutes', 'body']);
    // Finishing a task here counts as finishing it now (the next sync would not know when).
    if (fields.state === 'done') fields.completed_at = sqlTime();
    else if (fields.state) fields.completed_at = null;
    if (Object.keys(fields).length) await this.pool.query('UPDATE tasks SET ? WHERE id = ?', [fields, id]);
    return this.getTask(id);
  }

  /**
   * Files a task under another project after it was moved at its source. A move to another Linear team renames the issue, so
   * its identifier (and with it the key tasks are found by) can change; subtasks and pull requests that name it catch up at the next sync.
   */
  async moveTask(id, { client_id, project_id, scope, external_id = null, url = null }) {
    const [task] = await this.query('SELECT source, external_id FROM tasks WHERE id = ?', [id]);
    const fields = { client_id, project_id, scope };
    if (external_id && external_id !== task.external_id) Object.assign(fields, { external_id, external_key: externalKey(task.source, external_id) });
    if (url) fields.url = url;
    await this.pool.query('UPDATE tasks SET ? WHERE id = ?', [fields, id]);
    return this.getTask(id);
  }

  async taskCounts() {
    const rows = await this.query(`SELECT t.source, t.state, COUNT(*) AS count FROM tasks t JOIN clients c ON c.id = t.client_id
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE c.archived = FALSE AND (p.id IS NULL OR p.status <> 'done') GROUP BY t.source, t.state`);
    const counts = { open: 0, active: 0, focus: 0, by_source: {} };
    for (const row of rows) {
      if (row.state === 'done') continue;
      const count = Number(row.count);
      counts.open += count;
      if (row.state === 'active') counts.active += count;
      counts.by_source[row.source] = (counts.by_source[row.source] || 0) + count;
    }
    const [focus] = await this.query("SELECT COUNT(*) AS count FROM tasks WHERE focus = TRUE AND state IN ('open', 'active')");
    counts.focus = Number(focus.count);
    return counts;
  }

  // ------------------------------------------------------------------------------------------------------ launches

  async createLaunch({ taskId = null, projectId = null, action, title, options = null }) {
    const [result] = await this.pool.query('INSERT INTO launches (task_id, project_id, action, title, options) VALUES (?, ?, ?, ?, ?)',
      [taskId, projectId, action, String(title || '').slice(0, 1024), options ? JSON.stringify(options) : null]);
    return this.getLaunch(result.insertId);
  }

  async getLaunch(id) {
    const [row] = await this.query('SELECT * FROM launches WHERE id = ?', [Number(id) || 0]);
    return presentLaunch(row);
  }

  /**
   * Launches are a queue, not a history: finished ones go after 30 days. The exceptions are the agents' (T3 Code, Claude Code
   * and Codex), which are the history of what was tried on a task and how it went, and a T3 thread's link is how pm finds the
   * thread for a task again: those are kept for a year.
   */
  async pruneLaunches() {
    const [result] = await this.pool.query(`DELETE FROM launches WHERE status IN ('done', 'failed', 'expired') AND (
      (finished_at < UTC_TIMESTAMP() - INTERVAL 30 DAY AND action NOT IN ('t3', 'claude', 'codex'))
      OR finished_at < UTC_TIMESTAMP() - INTERVAL 365 DAY)`);
    return result.affectedRows;
  }

  /** Agent launches (newest first), each with the thread it started when pm follows one: a task's, or every task's in the last `days`. */
  async listAgentRuns({ taskId = null, days = null, limit = 500 } = {}) {
    const where = ["l.action IN ('t3', 'claude', 'codex')"];
    const values = [];
    if (taskId !== null) { where.push('l.task_id = ?'); values.push(Number(taskId)); }
    if (days !== null) { where.push('l.created_at > UTC_TIMESTAMP() - INTERVAL ? DAY'); values.push(Number(days)); }
    const rows = await this.query(`SELECT l.id, l.task_id, l.project_id, l.action, l.title, l.status, l.message, l.result_url, l.options, l.created_at, l.finished_at,
        t.title AS task_title, th.status AS thread_row_status, th.pr_url, th.pr_state, th.checked_at AS thread_checked_at
      FROM launches l LEFT JOIN tasks t ON t.id = l.task_id LEFT JOIN task_threads th ON th.task_id = l.task_id AND th.link = l.result_url
      WHERE ${where.join(' AND ')} ORDER BY l.id DESC LIMIT ?`, [...values, Number(limit)]);
    return rows.map((row) => ({ ...row, options: row.options ? json(row.options) : null, created_at: isoTime(row.created_at), finished_at: isoTime(row.finished_at), thread_checked_at: isoTime(row.thread_checked_at) }));
  }

  /** Hands the oldest queued launch to one agent. The conditional update makes sure two agents never get the same one. */
  async claimLaunch() {
    // Launches nobody picked up within ten minutes are stale: running them now would surprise you.
    await this.pool.query(`UPDATE launches SET status = 'expired', finished_at = UTC_TIMESTAMP()
      WHERE status = 'queued' AND created_at < UTC_TIMESTAMP() - INTERVAL 10 MINUTE`);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const [next] = await this.query("SELECT id FROM launches WHERE status = 'queued' ORDER BY id LIMIT 1");
      if (!next) return null;
      const [result] = await this.pool.query("UPDATE launches SET status = 'running', claimed_at = UTC_TIMESTAMP() WHERE id = ? AND status = 'queued'", [next.id]);
      if (result.affectedRows) return this.getLaunch(next.id);
    }
    return null;
  }

  /** Links from a task's earlier successful launches of one kind (its T3 threads), newest first. */
  async launchResults(taskId, action, limit = 5) {
    const rows = await this.query(`SELECT result_url FROM launches WHERE task_id = ? AND action = ? AND status = 'done'
      AND result_url IS NOT NULL ORDER BY id DESC LIMIT ?`, [taskId, action, limit]);
    return [...new Set(rows.map((row) => row.result_url))];
  }

  async finishLaunch(id, { ok, message, url, output = null }) {
    await this.pool.query("UPDATE launches SET status = ?, message = ?, result_url = ?, output = ?, finished_at = UTC_TIMESTAMP() WHERE id = ? AND status IN ('running', 'queued')",
      [ok ? 'done' : 'failed', message ? String(message).slice(0, 4000) : null, url || null, output == null ? null : JSON.stringify(output), id]);
    return this.getLaunch(id);
  }

  // -------------------------------------------------------------------------------------------------------- pm notes

  /** Newest first. `clientId`, `projectId`, `taskId` narrow it to what a note is tied to (a task's note is its project's too). */
  async listPmNotes({ includeDeleted = false, clientId, projectId, taskId } = {}) {
    const where = includeDeleted ? [] : ['deleted = FALSE'];
    const values = [];
    for (const [column, value] of [['client_id', clientId], ['project_id', projectId], ['task_id', taskId]]) {
      if (value !== undefined && value !== null) { where.push(`${column} = ?`); values.push(Number(value)); }
    }
    const rows = await this.query(`SELECT * FROM pm_notes ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC, id DESC`, values);
    return rows.map(presentPmNote);
  }

  /** Every live note's id, version and path, without its text: enough to tell which ones a Mac copy is behind on. */
  async pmNoteVersions() {
    return (await this.query('SELECT id, version, path FROM pm_notes WHERE deleted = FALSE')).map((row) => ({ id: Number(row.id), version: Number(row.version), path: row.path }));
  }

  /** Rejects when the database does not answer. */
  async ping() {
    await this.pool.query('SELECT 1');
  }

  async getPmNote(id) {
    const [row] = await this.query('SELECT * FROM pm_notes WHERE id = ?', [Number(id) || 0]);
    return presentPmNote(row);
  }

  async getPmNoteByPath(notePath) {
    const [row] = await this.query('SELECT * FROM pm_notes WHERE path = ?', [notePath]);
    return presentPmNote(row);
  }

  /** A new note, or a deleted one at the same path brought back with this content. Null when a live note has the path. */
  async createPmNote({ path: notePath, content, hash, client_id = null, project_id = null, task_id = null }) {
    const existing = await this.getPmNoteByPath(notePath);
    if (existing && !existing.deleted) return null;
    if (existing) {
      const [result] = await this.pool.query(`UPDATE pm_notes SET content = ?, hash = ?, client_id = ?, project_id = ?, task_id = ?, deleted = FALSE,
        version = version + 1, updated_at = UTC_TIMESTAMP() WHERE id = ? AND deleted = TRUE`, [content, hash, client_id, project_id, task_id, existing.id]);
      return result.affectedRows ? this.getPmNote(existing.id) : null;
    }
    try {
      const [result] = await this.pool.query(`INSERT INTO pm_notes (path, content, hash, client_id, project_id, task_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP())`, [notePath, content, hash, client_id, project_id, task_id]);
      return this.getPmNote(result.insertId);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') return null;
      throw error;
    }
  }

  /** Saves a note when it is still at `baseVersion` (or always, without one). Null when it moved on or is gone. */
  async updatePmNote(id, { path: notePath, content, hash, client_id, project_id, task_id }, baseVersion = null) {
    const sets = ['version = version + 1', 'updated_at = UTC_TIMESTAMP()'];
    const values = [];
    if (notePath !== undefined) { sets.push('path = ?'); values.push(notePath); }
    for (const [column, value] of [['client_id', client_id], ['project_id', project_id], ['task_id', task_id]]) {
      if (value !== undefined) { sets.push(`${column} = ?`); values.push(value); }
    }
    if (content !== undefined) { sets.push('content = ?', 'hash = ?'); values.push(content, hash); }
    const [result] = await this.pool.query(`UPDATE pm_notes SET ${sets.join(', ')} WHERE id = ? AND deleted = FALSE${baseVersion == null ? '' : ' AND version = ?'}`,
      [...values, Number(id) || 0, ...(baseVersion == null ? [] : [Number(baseVersion)])]);
    return result.affectedRows ? this.getPmNote(id) : null;
  }

  async deletePmNote(id, baseVersion = null) {
    const [result] = await this.pool.query(`UPDATE pm_notes SET deleted = TRUE, version = version + 1, updated_at = UTC_TIMESTAMP()
      WHERE id = ? AND deleted = FALSE${baseVersion == null ? '' : ' AND version = ?'}`, [Number(id) || 0, ...(baseVersion == null ? [] : [Number(baseVersion)])]);
    return result.affectedRows > 0;
  }

  // ---------------------------------------------------------------------------------------------- sync and settings

  async syncStarted(source) {
    await this.pool.query(`INSERT INTO sync_runs (source, started_at) VALUES (?, UTC_TIMESTAMP())
      ON DUPLICATE KEY UPDATE started_at = UTC_TIMESTAMP()`, [source]);
  }

  /** `rate` is the lowest API allowance seen during the run, `{ remaining, limit, resets_at }`, or null when none was seen. */
  async syncFinished(source, { ok, count = 0, message = null, rate = null }) {
    await this.pool.query(`UPDATE sync_runs SET finished_at = UTC_TIMESTAMP(), ok = ?, item_count = ?, message = ?,
      last_ok_at = IF(?, UTC_TIMESTAMP(), last_ok_at),
      rate_remaining = COALESCE(?, rate_remaining), rate_limit = COALESCE(?, rate_limit), rate_resets_at = COALESCE(?, rate_resets_at)
      WHERE source = ?`,
    [ok, count, message ? String(message).slice(0, 4000) : null, ok, rate?.remaining ?? null, rate?.limit ?? null, rate?.resets_at ? sqlTime(new Date(rate.resets_at)) : null, source]);
  }

  /** How one project's read of a source went (its scope), kept so a failing project can be named. */
  async syncScopeResult(scope, { source, projectId = null, name = null, ok, count = 0, message = null }) {
    await this.pool.query(`INSERT INTO sync_scopes (scope, source, project_id, name, ok, message, item_count, attempted_at, last_ok_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), IF(?, UTC_TIMESTAMP(), NULL))
      ON DUPLICATE KEY UPDATE project_id = VALUES(project_id), name = VALUES(name), ok = VALUES(ok), message = VALUES(message),
        item_count = VALUES(item_count), attempted_at = UTC_TIMESTAMP(), last_ok_at = IF(?, UTC_TIMESTAMP(), last_ok_at)`,
    [scope, source, projectId, name, ok, message ? String(message).slice(0, 4000) : null, count, ok, ok]);
  }

  /** Forgets the projects of a source that are no longer read (removed from it). */
  async pruneSyncScopes(source, liveScopes) {
    if (!liveScopes.length) await this.pool.query('DELETE FROM sync_scopes WHERE source = ?', [source]);
    else await this.pool.query('DELETE FROM sync_scopes WHERE source = ? AND scope NOT IN (?)', [source, liveScopes]);
  }

  /** Each source's last run, with how much allowance it had left and the projects that did not read. */
  async listSyncRuns() {
    const [runs, scopes] = await Promise.all([this.query('SELECT * FROM sync_runs ORDER BY source'), this.query('SELECT * FROM sync_scopes WHERE ok = FALSE ORDER BY source, name')]);
    return runs.map((row) => ({
      ...row, ok: Boolean(row.ok), started_at: isoTime(row.started_at), finished_at: isoTime(row.finished_at), last_ok_at: isoTime(row.last_ok_at), rate_resets_at: isoTime(row.rate_resets_at),
      problems: scopes.filter((scope) => scope.source === row.source).map((scope) => ({
        scope: scope.scope, project_id: scope.project_id, name: scope.name, message: scope.message, attempted_at: isoTime(scope.attempted_at), last_ok_at: isoTime(scope.last_ok_at)
      }))
    }));
  }

  // -------------------------------------------------------------------------------------------------------- accounts

  /** Connected accounts, oldest first. Tokens only when asked for (the sync), never in API responses. */
  async listAccounts({ provider, withTokens = false } = {}) {
    const rows = await this.query(`SELECT ${accountColumns}${withTokens ? ', token_encrypted, refresh_token_encrypted, oauth_client_id' : ''} FROM accounts
      ${provider ? 'WHERE provider = ?' : ''} ORDER BY provider, id`, provider ? [provider] : []);
    return rows.map(presentAccount);
  }

  async getAccount(id) {
    const [row] = await this.query(`SELECT ${accountColumns} FROM accounts WHERE id = ?`, [id]);
    return presentAccount(row);
  }

  /** An account of a provider by id or login. */
  async findAccount(provider, ref) {
    const [row] = await this.query(`SELECT ${accountColumns} FROM accounts WHERE provider = ? AND (id = ? OR login = ?) LIMIT 1`,
      [provider, /^\d+$/.test(String(ref)) ? Number(ref) : -1, String(ref)]);
    return presentAccount(row);
  }

  /**
   * Adds an account, or refreshes it (new token, name, picture) when the same person signs in again. A sign-in just worked, so
   * the account counts as working and is switched on again: that is how a disabled or broken account is reconnected.
   */
  async saveAccount(account) {
    const row = {
      ...pick(account, ['provider', 'external_id', 'login', 'name', 'avatar_url', 'scopes', 'token_encrypted', 'refresh_token_encrypted', 'token_expires_at', 'oauth_client_id']),
      disabled_at: null, status: 'ok', status_message: null, checked_at: sqlTime()
    };
    const updates = Object.keys(row).filter((column) => !['provider', 'external_id'].includes(column)).map((column) => `${column} = VALUES(${column})`).join(', ');
    await this.pool.query(`INSERT INTO accounts (${Object.keys(row).join(', ')}) VALUES (?) ON DUPLICATE KEY UPDATE ${updates}`, [Object.values(row)]);
    const [saved] = await this.query(`SELECT ${accountColumns} FROM accounts WHERE provider = ? AND external_id = ?`, [row.provider, row.external_id]);
    return presentAccount(saved);
  }

  /** A renewed token (Linear): the new access token, its refresh token and when it expires. */
  async updateAccountTokens(id, { token_encrypted, refresh_token_encrypted, token_expires_at }) {
    await this.pool.query('UPDATE accounts SET token_encrypted = ?, refresh_token_encrypted = ?, token_expires_at = ? WHERE id = ?',
      [token_encrypted, refresh_token_encrypted, token_expires_at, id]);
  }

  /** Switches an account off (pm stops using it, but keeps it) or on. */
  async setAccountDisabled(id, disabled) {
    await this.pool.query('UPDATE accounts SET disabled_at = ? WHERE id = ?', [disabled ? sqlTime() : null, id]);
  }

  /** What the last test of an account's token found: 'ok' or 'needs_reconnect', and why. */
  async setAccountStatus(id, status, message = null) {
    await this.pool.query('UPDATE accounts SET status = ?, status_message = ?, checked_at = ? WHERE id = ?', [status, message ? String(message).slice(0, 500) : null, sqlTime(), id]);
  }

  async deleteAccount(id) {
    const [result] = await this.pool.query('DELETE FROM accounts WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  async getSetting(name) {
    const [row] = await this.query('SELECT value FROM settings WHERE name = ?', [name]);
    return row?.value ?? null;
  }

  async setSetting(name, value) {
    await this.pool.query('INSERT INTO settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)', [name, value]);
  }
}

// Accounts (sign-in, sessions, API keys, passkeys, OAuth) live in ./store, one module each, and are attached to the class
// so callers keep using one flat store API.
for (const methods of [usersMethods, credentialsMethods, oauthMethods, notificationsMethods]) {
  for (const [name, method] of Object.entries(methods)) {
    if (Object.hasOwn(MySqlStore.prototype, name)) throw new Error(`Duplicate store method: ${name}`);
    Object.defineProperty(MySqlStore.prototype, name, { value: method, writable: true, configurable: true });
  }
}
