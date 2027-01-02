import { json, reposOf, sqlTime, isoTime, threadIdOf, externalKey, presentListedTask, presentPlan, pick } from './shared.js';

// Plans: part of the flat MySqlStore API (see ../store.js).
export const plansMethods = {
  async createPlan(plan) {
    const [result] = await this.pool.query(`INSERT INTO plans (user_id, kind, plan_by, origin, start_date, end_date, status, source, summary, note, instruction, blocks, deferred, considered, request)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [plan.user_id ?? null, plan.kind, plan.plan_by || 'task', plan.origin ?? null, plan.start_date, plan.end_date, plan.status || 'proposed', plan.source || 'rules', plan.summary ?? null,
      plan.note ?? null, plan.instruction ?? null, JSON.stringify(plan.blocks || []), JSON.stringify(plan.deferred || []), plan.considered ? JSON.stringify(plan.considered) : null, plan.request ? JSON.stringify(plan.request) : null]);
    return this.getPlan(result.insertId);
  },

  /** The last few distinct instructions given to plans by this person (and the shared ones), newest first. */
  async recentPlanNotes(userId, limit = 5) {
    const rows = await this.query(`SELECT instruction FROM plans WHERE instruction IS NOT NULL AND instruction <> ''${userId ? ' AND (user_id IS NULL OR user_id = ?)' : ''} ORDER BY id DESC LIMIT 200`, userId ? [userId] : []);
    return [...new Set(rows.map((row) => row.instruction.trim()).filter(Boolean))].slice(0, limit);
  },

  async getPlan(id) {
    const [row] = await this.query('SELECT * FROM plans WHERE id = ?', [Number(id) || 0]);
    return presentPlan(row);
  },

  async updatePlan(id, changes) {
    const fields = pick(changes, ['status', 'source', 'summary', 'note', 'instruction', 'revision', 'locked_at', 'request']);
    for (const name of ['blocks', 'deferred', 'considered', 'ignored_events']) if (changes[name] !== undefined) fields[name] = JSON.stringify(changes[name]);
    if (fields.request !== undefined && fields.request !== null) fields.request = JSON.stringify(fields.request);
    if (Object.keys(fields).length) await this.pool.query('UPDATE plans SET ? WHERE id = ?', [fields, id]);
    return this.getPlan(id);
  },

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
  },

  async deletePlan(id) {
    const [result] = await this.pool.query('DELETE FROM plans WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  /** Open tasks with what pull request matching needs: only a pull request's description is read (for the tasks it names). */
  async linkableTasks() {
    return this.query("SELECT id, client_id, source, kind, external_id, external_key, title, IF(kind = 'pr', body, NULL) AS body, state, closes_key FROM tasks WHERE state <> 'done'");
  },

  /** Records which task each pull request names ({ pullRequestId: externalKey | null }), changing only what differs. */
  async setClosesKeys(matches, current) {
    let changed = 0;
    for (const [id, key] of matches) {
      if ((current.get(id) ?? null) === key) continue;
      await this.pool.query('UPDATE tasks SET closes_key = ? WHERE id = ?', [key, id]);
      changed += 1;
    }
    return changed;
  },

  /** Every T3 thread pm started for a task in the last month, and every one connected by hand: what `pm agent` checks. A thread that is done
   *  (settled, and its pull requests merged or closed) is still listed, as `settled: true`: `pm agent` looks at those only now and then, to see
   *  that it was used again (SDC-237: a follow-up question in a finished thread). The threads T3 spawned off those (`parent_thread_id`) are
   *  watched like the ones connected by hand, so their pull requests are followed too. */
  async threadsToWatch() {
    const done = (alias) => `${alias}.status = 'settled' AND LOWER(COALESCE(${alias}.pr_state, '')) <> 'open' AND JSON_SEARCH(${alias}.pulls, 'one', 'open', NULL, '$[*].state') IS NULL`;
    const rows = await this.query(`SELECT DISTINCT l.task_id, l.result_url AS link,
        EXISTS (SELECT 1 FROM task_threads th WHERE th.task_id = l.task_id AND th.link = l.result_url AND ${done('th')}) AS settled
      FROM launches l
      WHERE l.action = 't3' AND l.status = 'done' AND l.result_url IS NOT NULL AND l.task_id IS NOT NULL
        AND l.finished_at > UTC_TIMESTAMP() - INTERVAL 30 DAY`);
    const started = rows.map((row) => ({ task_id: row.task_id, link: row.link, thread_id: threadIdOf(row.link), settled: Boolean(row.settled) }));
    const added = await this.query(`SELECT task_id, thread_id, link, (${done('task_threads')}) AS settled FROM task_threads WHERE manual = 1 OR parent_thread_id IS NOT NULL`);
    return [...started, ...added.filter((row) => !started.some((item) => item.task_id === row.task_id && item.thread_id === row.thread_id)).map((row) => ({ ...row, settled: Boolean(row.settled) }))];
  },

  /** Connects an existing agent thread to a task (`link` may be empty: `pm agent` finds it when it first looks). Null if it already is.
   *  `adopted`: `pm agent` found it by its branch, not the person. */
  async addThread(taskId, { thread_id: threadId, link = '', title = null, adopted = false }) {
    const [result] = await this.pool.query("INSERT IGNORE INTO task_threads (task_id, thread_id, link, title, status, manual, adopted) VALUES (?, ?, ?, ?, 'idle', 1, ?)", [taskId, threadId, link, title, adopted ? 1 : 0]);
    if (!result.affectedRows) return null;
    return (await this.listThreads(taskId)).find((thread) => thread.id === result.insertId);
  },

  /** Disconnects a thread that was connected by hand or found by `pm agent`. The ones pm started stay (pm would find them again). One that was
   *  found is remembered, so it is not found again. */
  async removeThread(taskId, id) {
    const [[row]] = await this.pool.query('SELECT thread_id, adopted FROM task_threads WHERE id = ? AND task_id = ? AND manual = 1', [id, taskId]);
    if (!row) return false;
    await this.pool.query('DELETE FROM task_threads WHERE id = ? AND task_id = ?', [id, taskId]);
    // Nothing reports it any more, so its day-timeline bar would run for ever.
    await this.recordSpan({ taskId, threadId: row.thread_id, working: false, at: new Date().toISOString() });
    if (row.adopted) await this.pool.query('INSERT IGNORE INTO thread_dismissed (thread_id) VALUES (?)', [row.thread_id]);
    return true;
  },

  /** Every thread pm already has a place for: the ones tasks follow (at any age), the ones it started, and the ones that were disconnected. */
  async knownThreadIds() {
    const ids = new Set();
    for (const row of await this.query('SELECT thread_id FROM task_threads UNION SELECT thread_id FROM thread_dismissed UNION SELECT thread_id FROM reviews WHERE thread_id IS NOT NULL')) ids.add(row.thread_id);
    for (const row of await this.query("SELECT result_url FROM launches WHERE action = 't3' AND status = 'done' AND result_url IS NOT NULL")) ids.add(threadIdOf(row.result_url));
    return ids;
  },

  /** The folders of the projects still being worked on: where `pm agent` looks for threads started outside pm. */
  async projectFolders() {
    const rows = await this.query("SELECT p.repos FROM projects p JOIN clients c ON c.id = p.client_id WHERE c.status <> 'done' AND p.status <> 'done' AND JSON_LENGTH(p.repos) > 0");
    return [...new Set(rows.flatMap((row) => reposOf(row.repos)))];
  },

  /** The projects (ids) that have `folder` among their folders. */
  async projectIdsWithFolder(folder) {
    return (await this.query('SELECT id FROM projects WHERE JSON_CONTAINS(repos, JSON_QUOTE(?))', [folder])).map((row) => row.id);
  },

  /** The open tasks a branch can belong to. */
  async tasksForBranches() {
    return this.query("SELECT id, project_id, source, kind, state, external_id, title FROM tasks WHERE state <> 'done' AND kind <> 'pr'");
  },

  /** What `pm agent` saw of a task's threads. */
  async saveThreads(reports) {
    for (const report of reports) {
      // `images`, `links` and `pulls` are kept as they were when a report has none (a report that did not look must not wipe them).
      // What the worktree holds: a report that looked says (and a working thread, mid-change, holds nothing yet); one that did not leaves what was kept.
      const looked = report.status === 'working' || Boolean(report.work);
      const work = report.status === 'working' ? null : report.work;
      // The question it asked: a report that read the thread says (null when it asks nothing now), a working thread asks nothing, any other keeps it.
      const asked = report.status === 'working' || report.question !== undefined;
      await this.pool.query(`INSERT INTO task_threads (task_id, thread_id, link, title, status, pending_requests, pr_url, pr_state, pulls, images, links, status_since, reason, question, parent_thread_id, merged_at, work_dirty, work_unpushed, checked_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE link = VALUES(link), title = VALUES(title), status = VALUES(status), pending_requests = VALUES(pending_requests),
          pr_url = VALUES(pr_url), pr_state = VALUES(pr_state), pulls = COALESCE(VALUES(pulls), pulls), images = COALESCE(VALUES(images), images), links = COALESCE(VALUES(links), links),
          status_since = VALUES(status_since), reason = VALUES(reason), question = IF(?, VALUES(question), question), parent_thread_id = COALESCE(VALUES(parent_thread_id), parent_thread_id), merged_at = COALESCE(merged_at, VALUES(merged_at)),
          work_dirty = IF(?, VALUES(work_dirty), work_dirty), work_unpushed = IF(?, VALUES(work_unpushed), work_unpushed), checked_at = UTC_TIMESTAMP()`,
      [report.task_id, report.thread_id, report.link, report.title ?? null, report.status, report.pending_requests ?? 0, report.pr_url ?? null, report.pr_state ?? null,
        report.pulls?.length ? JSON.stringify(report.pulls) : null, report.images?.length ? JSON.stringify(report.images) : null, report.links?.length ? JSON.stringify(report.links) : null, report.status_since ?? null, report.reason ?? null, report.question && report.status !== 'working' ? JSON.stringify(report.question) : null, report.parent_thread_id ?? null, report.merged_at ?? null,
        work?.dirty ?? null, work?.unpushed ?? null, asked, looked, looked]);
    }
  },

  /** A message reached a thread that had asked something: it is working on the answer until `pm agent` says otherwise. */
  async markThreadAnswered(taskId, threadId) {
    await this.pool.query("UPDATE task_threads SET status = 'working', reason = NULL, question = NULL, pending_requests = 0, status_since = UTC_TIMESTAMP() WHERE task_id = ? AND thread_id = ? AND status <> 'settled' AND question IS NOT NULL", [taskId, threadId]);
  },

  async listThreads(taskId) {
    return (await this.query('SELECT * FROM task_threads WHERE task_id = ? ORDER BY id DESC', [taskId])).map((row) => ({ ...row, manual: Boolean(row.manual), adopted: Boolean(row.adopted), pulls: json(row.pulls) || [], images: json(row.images), links: json(row.links), question: row.question ? json(row.question) : null, status_since: isoTime(row.status_since), checked_at: isoTime(row.checked_at), merged_at: isoTime(row.merged_at), created_at: isoTime(row.created_at) }));
  },

  /** Open pull requests that name this task. */
  async listLinkedPullRequests(task) {
    return (await this.query(`${await this.taskListSelect()} WHERE t.closes_key = ? AND t.state <> 'done' ORDER BY t.id DESC`, [task.external_key])).map(presentListedTask);
  },

  /** The newest events first; `since` (an ISO time) keeps only later ones. */
  async listEvents({ since, limit = 200 } = {}) {
    const rows = await this.query(`SELECT e.*, c.slug AS client_slug, c.name AS client_name, c.color AS client_color, p.name AS project_name
      FROM task_events e LEFT JOIN clients c ON c.id = e.client_id LEFT JOIN projects p ON p.id = e.project_id
      ${since ? 'WHERE e.created_at > ?' : ''} ORDER BY e.id DESC LIMIT ?`, [...(since ? [sqlTime(new Date(since))] : []), Math.min(Number(limit) || 200, 1000)]);
    return rows.map((row) => ({ ...row, created_at: isoTime(row.created_at) }));
  },

  /** Events older than 60 days are dropped, except what finished: a project's progress counts finished work after its tasks are purged (timeline.js). */
  async pruneEvents() {
    const [result] = await this.pool.query("DELETE FROM task_events WHERE created_at < UTC_TIMESTAMP() - INTERVAL 60 DAY AND kind NOT IN ('finished', 'cleared')");
    return result.affectedRows;
  },

  async deleteStaleScopes(source, liveScopes) {
    if (source === 'pm') return 0;
    // What a scope that is no longer read reported (milestones, target dates) goes with it.
    await this.pool.query(liveScopes.length ? 'DELETE FROM project_milestones WHERE source = ? AND scope IS NOT NULL AND scope NOT IN (?)' : 'DELETE FROM project_milestones WHERE source = ? AND scope IS NOT NULL', [source, liveScopes]);
    if (!liveScopes.length) return (await this.pool.query('DELETE FROM tasks WHERE source = ?', [source]))[0].affectedRows;
    const [result] = await this.pool.query('DELETE FROM tasks WHERE source = ? AND scope NOT IN (?)', [source, liveScopes]);
    return result.affectedRows;
  },

  /**
   * The next number for a task key (the 12 of SDC-12): one more than the last handed out, taken in one step so two tasks made at once never
   * share it.
   */
  async nextTaskNumber(taskKey) {
    const connection = await this.pool.getConnection();
    try {
      await connection.query('INSERT IGNORE INTO task_counters (task_key, last_number) VALUES (?, 0)', [taskKey]);
      await connection.query('UPDATE task_counters SET last_number = LAST_INSERT_ID(last_number + 1) WHERE task_key = ?', [taskKey]);
      const [[row]] = await connection.query('SELECT LAST_INSERT_ID() AS number');
      return Number(row.number);
    } finally {
      connection.release();
    }
  },

  /** Raises a key's counter so the next number is above `number` (it never lowers it). */
  async raiseTaskCounter(taskKey, number) {
    await this.pool.query('INSERT INTO task_counters (task_key, last_number) VALUES (?, ?) ON DUPLICATE KEY UPDATE last_number = GREATEST(last_number, ?)', [taskKey, number, number]);
  },

  /** Removes a task from pm (after it was deleted at its source). Notes tied to it stay, untied; events and launches keep their text. */
  async deleteTask(id) {
    const [result] = await this.pool.query('DELETE FROM tasks WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async updateTask(id, input) {
    const fields = pick(input, ['focus', 'status', 'state', 'planned_for', 'due_date', 'priority', 'estimate_minutes', 'title', 'body', 'hold', 'hold_status', 'hold_note', 'hold_since', 'follow_up_on', 'snoozed', 'snoozed_until', 'open_pr_override', 'auto_merge_override', 'ai_review_override', 'labels', 'assignees', 'blocked_by', 'source_updated_at', 'recurring', 'recurring_label', 'show_on']);
    // Lists are kept as JSON (labels, assignees, what blocks a task).
    for (const column of ['labels', 'assignees', 'blocked_by']) if (fields[column] !== undefined) fields[column] = fields[column]?.length ? JSON.stringify(fields[column]) : null;
    if (fields.source_updated_at) fields.source_updated_at = sqlTime(new Date(fields.source_updated_at));
    if (fields.hold_since) fields.hold_since = sqlTime(new Date(fields.hold_since));
    if (fields.snoozed_until) fields.snoozed_until = sqlTime(new Date(fields.snoozed_until));
    // Finishing a task here counts as finishing it now (the next sync would not know when).
    if (fields.state === 'done') fields.completed_at = sqlTime();
    else if (fields.state) fields.completed_at = null;
    if (Object.keys(fields).length) await this.pool.query('UPDATE tasks SET ? WHERE id = ?', [fields, id]);
    return this.getTask(id);
  },

  /** Files a task under another one (`parent`: { external_id, title }, of the same source) after it was made a subtask at its source. */
  async setTaskParent(id, parent) {
    const [task] = await this.query('SELECT source FROM tasks WHERE id = ?', [id]);
    await this.pool.query('UPDATE tasks SET parent_external_id = ?, parent_title = ?, parent_key = ? WHERE id = ?',
      [parent.external_id, String(parent.title).slice(0, 1024), externalKey(task.source, parent.external_id), id]);
    return this.getTask(id);
  },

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
  },

  async taskCounts() {
    const rows = await this.query(`SELECT t.source, t.state, COUNT(*) AS count FROM tasks t JOIN clients c ON c.id = t.client_id
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE c.status <> 'done' AND (p.id IS NULL OR p.status <> 'done') GROUP BY t.source, t.state`);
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
  },
};
