import { isDeepStrictEqual } from 'node:util';
import { clearedHold } from '../../holds.js';
import { notPlannedPattern } from '../../outcome.js';
import { dueSql, prioritySql, sortSql } from '../../task-filters.js';
import { sqlTime, externalKey, presentTask, presentListedTask, taskSelect, taskOrder, finishedOrder, hideLinkedPullRequests, taskActivitySql, idleDays } from './shared.js';

// Columns that hold JSON: MySQL may write the same value back in another order or spacing, so they are compared by what they hold.
const jsonColumns = new Set(['labels', 'assignees', 'blocked_by']);
const parsed = (value) => (value === null || value === undefined ? null : typeof value === 'string' ? JSON.parse(value) : value);

/** Whether what a task row holds already is `next` (what a source says now) in this column. When unsure, no: that only costs a write. */
function sameColumn(column, held, next) {
  try {
    if (jsonColumns.has(column)) return isDeepStrictEqual(parsed(held), parsed(next));
  } catch {
    return false;
  }
  if (held === null || held === undefined || next === null || next === undefined) return (held ?? null) === (next ?? null);
  return String(held) === String(next);
}

const dayOf = (value) => (value ? String(value).slice(0, 10) : null);
const localToday = () => new Date().toLocaleDateString('en-CA', { timeZone: process.env.TZ || undefined });

/**
 * Whether the source says a task is on its next round (a recurring ClickUp or Linear task starts again once it is finished), so the
 * day pm planned for the last round no longer means anything: it was reopened after it was finished, or its due date moved past
 * a plan that is already over. Left alone, the old plan would list the task as overdue with a due date weeks away.
 */
function startsNewRound(old, row, today = localToday()) {
  if (old.vanished) return false;
  if (old.state === 'done' && row.state !== 'done') return true;
  const was = dayOf(old.due_date);
  const now = dayOf(row.due_date);
  return Boolean(was && now && now > was && dayOf(old.planned_for) < today);
}

// What a sync sets about a task that is not about what the source says, or is the sync's own bookkeeping.
const notCompared = new Set(['seen_at', 'vanished', 'completed_at']);

// Tasks: part of the flat MySqlStore API (see ../store.js).
export const tasksMethods = {
  /**
   * `taskSelect` for a list: without each task's description (MEDIUMTEXT) and the standing instructions, which a list never shows (see
   * presentListedTask) and which would otherwise be read, sorted and thrown away for up to 2000 rows. The columns are asked of the
   * database once (they are fixed by the time the first list is read, after the migrations), so a new column needs no change here.
   */
  async taskListSelect() {
    this.taskListSelectSql ||= this.query("SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tasks' ORDER BY ORDINAL_POSITION").then((columns) => {
      const kept = columns.map((column) => column.name).filter((name) => name !== 'body');
      const sql = taskSelect.replace('SELECT t.*,', `SELECT ${kept.map((name) => `t.\`${name}\``).join(', ')},`)
        .replace('  c.instructions AS client_instructions, p.instructions AS project_instructions,\n', '');
      // If taskSelect is ever reshaped so this no longer matches, fail loudly rather than quietly go back to reading every description.
      if (sql === taskSelect || !kept.length) throw new Error('taskListSelect could not be made from taskSelect');
      return sql;
    }).catch((error) => { this.taskListSelectSql = null; throw error; });
    return this.taskListSelectSql;
  },

  /**
   * Tasks, filtered. `scheduled` keeps open tasks that have a planned or due date; `finishedSince` (an ISO time) keeps
   * tasks that finished then or later. `state` is open, active, done (finished either way), completed, not_planned (closed
   * without doing it) or all. A pull request that names an open task is shown with that task instead of on its
   * own, unless `linkedPullRequests` asks for them. `stale` (a number of days) keeps open tasks with no activity for that long, the
   * stalest first: the source last touched them (else when it made them, else when pm first saw them) before then, and you have not
   * since focused, planned, started or put an agent on them. `attention` (today, as a day) keeps open tasks that might need you: in review
   * (by pm's mark or a status that reads so), with a planned or due day before it, or waiting with the follow-up day come. That is a little
   * wider than the truth (a waiting task is not overdue): attention.js narrows it with `attentionOf`.
   * The Tasks page's own filters (task-filters.js): `due` (overdue, today, week or none, as of `today`, a day), `priority`, `assignee` (a name,
   * or `none`), `unplanned` (no day planned for it) and `sort` (due, updated, priority or title, which replaces the usual order).
   * `activeClients` keeps only the tasks of clients that are active (not paused): what planning and the capacity warnings read.
   */
  async listTasks({ clientId, projectId, source, state = 'open', focus, q, scheduled, finishedSince, finishedBefore, kind, linkedPullRequests = false, agents = false, agentsWaiting = false, agentsWorking = false, workLeft = false, assigned = false, attention = null, stale = null, due, today = localToday(), lateBefore = today, priority, assignee, unplanned = false, sort, limit = 500, activeClients = false, hidden = false } = {}) {
    const where = ["c.status <> 'done'", "(p.id IS NULL OR p.status <> 'done')"];
    const values = [];
    // Planning leaves out the tasks of a client that is paused (a holiday, a handed-over or wound-down retainer).
    if (activeClients) where.push("c.status = 'active'");
    if (attention) {
      where.push("t.state IN ('open', 'active') AND (t.hold = 'in_review' OR t.status LIKE '%review%' OR t.status LIKE '%qa%' OR t.status LIKE '%approval%' OR t.planned_for < ? OR t.due_date < ? OR t.follow_up_on <= ? OR (t.hold = 'waiting' AND t.hold_since IS NOT NULL AND t.last_comment_at > t.hold_since AND NOT COALESCE(t.last_comment_mine, FALSE)))");
      values.push(attention, attention, attention);
    }
    if (!linkedPullRequests) where.push(hideLinkedPullRequests);
    // A task of a series stays out of the open lists until its day to show (show_on). A search and the dated views (`scheduled`) have it.
    if (!hidden && !q && !scheduled && ['open', 'active'].includes(state)) { where.push("(t.show_on IS NULL OR t.show_on <= ? OR t.state = 'active')"); values.push(today); }
    if (agents) where.push("EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.status IN ('needs_you', 'working'))");
    // An agent that is waiting on you: a question or approval pending (needs_you), or its turn over and the thread idle until you reply.
    if (agentsWaiting) where.push("EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.status IN ('needs_you', 'idle'))");
    if (agentsWorking) where.push("EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.status = 'working')");
    // A thread that finished or was set aside with work still in its worktree: files not committed, commits not pushed.
    if (workLeft) where.push("EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.status <> 'working' AND (th.work_dirty > 0 OR th.work_unpushed > 0))");
    if (assigned) where.push("t.assigned_at IS NOT NULL AND t.assigned_ack_at IS NULL AND t.state IN ('open', 'active')");
    if (scheduled) where.push("t.state IN ('open', 'active') AND (t.planned_for IS NOT NULL OR t.due_date IS NOT NULL OR t.follow_up_on IS NOT NULL)");
    if (finishedSince) { where.push("t.state = 'done' AND t.completed_at >= ?"); values.push(sqlTime(new Date(finishedSince))); }
    if (finishedBefore) { where.push("t.state = 'done' AND t.completed_at < ?"); values.push(sqlTime(new Date(finishedBefore))); }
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
    if (due) { const found = dueSql(due, today, lateBefore); where.push(found.sql); values.push(...found.values); }
    if (priority) { const found = prioritySql(priority); where.push(found.sql); values.push(...found.values); }
    if (assignee === 'none') where.push('(t.assignees IS NULL OR JSON_LENGTH(t.assignees) = 0)');
    else if (assignee) { where.push('JSON_CONTAINS(t.assignees, JSON_QUOTE(?))'); values.push(String(assignee)); }
    if (unplanned) where.push('t.planned_for IS NULL');
    if (stale) {
      const cutoff = new Date(Date.now() - Number(stale) * 86_400_000);
      where.push("t.state IN ('open', 'active')", 't.focus = FALSE', `${taskActivitySql} < ?`, '(t.planned_for IS NULL OR t.planned_for < ?)',
        "NOT EXISTS (SELECT 1 FROM task_events ev WHERE ev.task_id = t.id AND ev.kind = 'started' AND ev.created_at >= ?)",
        'NOT EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = t.id AND th.created_at >= ?)');
      values.push(sqlTime(cutoff), sqlTime(cutoff).slice(0, 10), sqlTime(cutoff), sqlTime(cutoff));
    }
    if (q) {
      where.push('(t.title LIKE ? OR t.external_id LIKE ? OR t.section LIKE ?)');
      const like = `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
      values.push(like, like, like);
    }
    values.push(Math.min(Number(limit) || 500, 2000));
    const finished = ['done', 'completed', 'not_planned'].includes(state);
    const rows = await this.query(`${await this.taskListSelect()} WHERE ${where.join(' AND ')} ${sort ? sortSql(sort, taskActivitySql) : finished ? finishedOrder : stale ? `ORDER BY ${taskActivitySql}, t.id` : taskOrder} LIMIT ?`, values);
    return rows.map(presentListedTask).map((task) => (stale ? { ...task, idle_days: idleDays(task) } : task));
  },

  /** Who open tasks are assigned to, with how many each has, the most first: what the Tasks page's assignee filter offers. */
  async listAssignees() {
    const rows = await this.query(`SELECT who.name AS name, COUNT(*) AS count FROM tasks t JOIN clients c ON c.id = t.client_id LEFT JOIN projects p ON p.id = t.project_id,
      JSON_TABLE(t.assignees, '$[*]' COLUMNS (name VARCHAR(255) PATH '$')) who
      WHERE c.status <> 'done' AND (p.id IS NULL OR p.status <> 'done') AND t.state IN ('open', 'active') AND who.name IS NOT NULL AND who.name <> '' AND ${hideLinkedPullRequests}
      GROUP BY who.name ORDER BY count DESC, who.name`);
    return rows.map((row) => ({ name: row.name, count: Number(row.count) }));
  },

  /** What search matches tasks on (id, title, external id, section), every task listTasks would show, in its order. Cheap to read. */
  async searchableTasks() {
    return this.query(`SELECT t.id, t.title, t.external_id, t.section FROM tasks t JOIN clients c ON c.id = t.client_id LEFT JOIN projects p ON p.id = t.project_id
      WHERE c.status <> 'done' AND (p.id IS NULL OR p.status <> 'done') AND ${hideLinkedPullRequests} ${taskOrder}`);
  },

  /** These tasks, as listTasks shows them, in the order of `ids`. */
  async tasksByIds(ids) {
    if (!ids.length) return [];
    const rows = (await this.query(`${await this.taskListSelect()} WHERE t.id IN (?)`, [ids])).map(presentListedTask);
    return ids.map((id) => rows.find((task) => task.id === id)).filter(Boolean);
  },

  async getTask(id) {
    const [row] = await this.query(`${taskSelect} WHERE t.id = ?`, [Number(id) || 0]);
    return presentTask(row);
  },

  /** A task's subtasks (open and done), in the usual order. */
  async listSubtasks(task) {
    return (await this.query(`${await this.taskListSelect()} WHERE t.parent_key = ? ${taskOrder}`, [task.external_key])).map(presentListedTask);
  },

  async getTaskByExternalId(source, externalId) {
    const [row] = await this.query(`${taskSelect} WHERE t.external_key = ?`, [externalKey(source, externalId)]);
    return presentTask(row);
  },

  /** What a scope holds now, by external key: one read for all its tasks, for `upsertTask`'s `known` (a sync reads a whole scope). */
  async scopeTasks(scope) {
    const rows = await this.query('SELECT * FROM tasks WHERE scope = ?', [scope]);
    return new Map(rows.map((row) => [row.external_key, row]));
  },

  /** Says these tasks were seen in a sync (what `upsertTask` does for a task it did not need to write, said once for all of them). */
  async touchTasks(ids, seenAt) {
    for (let from = 0; from < ids.length; from += 1000) {
      await this.pool.query('UPDATE tasks SET seen_at = ? WHERE id IN (?)', [seenAt, ids.slice(from, from + 1000)]);
    }
  },

  /**
   * A comment written at the source, told by a webhook (ClickUp's list does not say): kept as the task's latest, and counted when
   * the task already had a count. Answers the task it belongs to (`{ id, ... }`), or null when pm does not hold it.
   */
  async recordComment(source, externalId, { at, by = null, mine = false }) {
    const key = externalKey(source, externalId);
    const [rows] = await this.pool.query('SELECT id, client_id, project_id, last_comment_at, comment_count FROM tasks WHERE external_key = ?', [key]);
    const task = rows[0];
    if (!task) return null;
    const when = sqlTime(new Date(at));
    // An older comment (a retried delivery, or one read late) never replaces a newer one.
    if (task.last_comment_at && String(task.last_comment_at) >= when) return { id: Number(task.id), client_id: task.client_id, project_id: task.project_id, newer: false };
    await this.pool.query('UPDATE tasks SET last_comment_at = ?, last_comment_by = ?, last_comment_mine = ?, comment_count = ? WHERE id = ?',
      [when, by ? String(by).slice(0, 255) : null, mine ? 1 : 0, (task.comment_count ?? 0) + 1, task.id]);
    return { id: Number(task.id), client_id: task.client_id, project_id: task.project_id, newer: true };
  },

  /**
   * Inserts or refreshes one task from a source. Local fields (focus) are never touched by a sync. Says what it was before: `{ id, created, previous }`.
   *
   * With `known` (from `scopeTasks`), a task already held is found without a query of its own, and one that already holds everything
   * the source says is not written: the answer says `unchanged: true`, and the caller records it was seen with `touchTasks`.
   */
  async upsertTask(task, { quiet = false, known = null } = {}) {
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
      blocked_by: Array.isArray(task.blocked_by) && task.blocked_by.length ? JSON.stringify(task.blocked_by.slice(0, 10)) : null,
      children_done: task.children_total ? task.children_done ?? 0 : null,
      children_total: task.children_total || null,
      due_date: task.due_date ?? null,
      source_estimate_minutes: task.source_estimate_minutes ?? null,
      start_date: task.start_date ?? null,
      source_created_at: task.source_created_at ? sqlTime(new Date(task.source_created_at)) : null,
      source_updated_at: task.source_updated_at ? sqlTime(new Date(task.source_updated_at)) : null,
      author: task.author ? String(task.author).slice(0, 255) : null,
      seen_at: task.seen_at
    };
    // Comment activity is written only by a source that reads it (not ClickUp's list, which cannot): a sync of the others leaves what
    // a webhook (`recordComment`) kept alone.
    if ('last_comment_at' in task) {
      row.comment_count = task.comment_count ?? null;
      row.last_comment_at = task.last_comment_at ? sqlTime(new Date(task.last_comment_at)) : null;
      row.last_comment_by = task.last_comment_by ? String(task.last_comment_by).slice(0, 255) : null;
      row.last_comment_mine = task.last_comment_at ? Boolean(task.last_comment_mine) : null;
    }
    // Update first and insert only new tasks: INSERT ... ON DUPLICATE KEY UPDATE would use up an id on every sync, and
    // task ids are what people type (`pm done 12`), so they should stay small and steady.
    const { external_key: key, ...changes } = row;
    // A task not in `known` may still be held under another scope (moved between projects), so it is looked for by its key.
    const held = known?.get(key) ?? null;
    known?.delete(key);
    const old = held ?? (await this.pool.query('SELECT id, state, status, vanished, hold, hold_status, planned_for, due_date, pr_checks, pr_review, pr_threads FROM tasks WHERE external_key = ?', [key]))[0][0];
    if (old) {
      const previous = { state: old.state, status: old.status, vanished: Boolean(old.vanished), pr_checks: old.pr_checks ?? null, pr_review: old.pr_review ?? null, pr_threads: old.pr_threads ?? null };
      // Nothing to write: it is as the source says, it was not marked gone, no mark of pm's is over, and it did not change state.
      if (held && !old.vanished && !(old.hold && String(row.status) !== old.hold_status) && old.state === row.state
        && Object.keys(changes).every((column) => notCompared.has(column) || sameColumn(column, old[column], changes[column]))) {
        return { id: Number(old.id), created: false, previous, unchanged: true };
      }
      // Seen again, so it is back on the list; and a change of state is noted when it came from outside pm.
      changes.vanished = false;
      // A mark from pm (in review, waiting) lasts while the source's status is the one it was made with: changed there, it is over.
      if (old.hold && String(row.status) !== old.hold_status) Object.assign(changes, clearedHold);
      if (row.state === 'done' && old.state !== 'done') changes.completed_at = sqlTime();
      if (row.state !== 'done' && old.state === 'done') changes.completed_at = null;
      if (old.planned_for && startsNewRound(old, row)) changes.planned_for = null;
      await this.pool.query('UPDATE tasks SET ? WHERE id = ?', [changes, old.id]);
      if (old.state !== row.state || old.status !== row.status) {
        const kind = old.state === row.state ? 'status' : row.state === 'done' ? 'finished' : row.state === 'active' ? 'started' : 'reopened';
        await this.recordEvent({ task_id: old.id, row, kind, detail: old.state === row.state ? `${old.status} → ${row.status}` : row.status });
      }
      return { id: Number(old.id), created: false, previous };
    }
    const columns = Object.keys(row);
    const updates = columns.filter((column) => column !== 'external_key').map((column) => `${column} = VALUES(${column})`).join(', ');
    // Still an upsert, in case two syncs race to add the same task.
    const [inserted] = await this.pool.query(`INSERT INTO tasks (${columns.join(', ')}) VALUES (?) ON DUPLICATE KEY UPDATE ${updates}`, [Object.values(row)]);
    if (!quiet) await this.recordEvent({ task_id: inserted.insertId || null, row, kind: 'new', detail: row.status });
    return { id: Number(inserted.insertId) || null, created: true, previous: null };
  },

  async recordEvent({ task_id = null, row, kind, detail = null }) {
    await this.pool.query('INSERT INTO task_events (task_id, client_id, project_id, source, kind, title, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [task_id, row.client_id, row.project_id ?? null, row.source, kind, String(row.title).slice(0, 1024), detail ? String(detail).slice(0, 255) : null]);
  },

  /** Notes that someone else put a task on your list (`by` is null when the source does not say who). Seen again later, it counts as news again. */
  async markAssigned(id, { by = null, at = null }) {
    await this.pool.query('UPDATE tasks SET assigned_by = ?, assigned_at = ?, assigned_ack_at = NULL WHERE id = ?', [by ? String(by).slice(0, 255) : null, sqlTime(at ? new Date(at) : new Date()), id]);
  },

  /** You have seen who assigned it: it stops being listed as new. */
  async acknowledgeAssignment(id) {
    await this.pool.query('UPDATE tasks SET assigned_ack_at = UTC_TIMESTAMP() WHERE id = ? AND assigned_at IS NOT NULL', [id]);
  },

  /**
   * Tasks that left a remote scope (closed, or not assigned to you any more) stay as done for 30 days, so "what did I
   * finish" has an answer; older ones go. A task of pm itself is never retired or purged: nothing else holds it, so pm keeps it for good (SDC-288).
   */
  async retireStaleTasks(scope, seenBefore) {
    if (scope.startsWith('pm:')) return 0;
    const gone = await this.query("SELECT id, client_id, project_id, source, title FROM tasks WHERE scope = ? AND source <> 'pm' AND seen_at < ? AND state <> 'done'", [scope, seenBefore]);
    if (gone.length) {
      await this.pool.query("UPDATE tasks SET state = 'done', vanished = TRUE, completed_at = UTC_TIMESTAMP() WHERE id IN (?)", [gone.map((task) => task.id)]);
      for (const task of gone) await this.recordEvent({ task_id: task.id, row: task, kind: 'cleared', detail: 'closed, or no longer yours' });
    }
    const [purged] = await this.pool.query("DELETE FROM tasks WHERE scope = ? AND source <> 'pm' AND state = 'done' AND seen_at < UTC_TIMESTAMP() - INTERVAL 30 DAY", [scope]);
    return gone.length + purged.affectedRows;
  },
};
