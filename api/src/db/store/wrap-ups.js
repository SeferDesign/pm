import { isoTime, json, presentListedTask } from './shared.js';

// Wrap-ups: part of the flat MySqlStore API (see ../store.js). A task whose pull request merged is listed until it is wrapped up
// (an outcome saved) or skipped; what was said is kept in `task_wrapups`.
export const wrapUpsMethods = {
  /**
   * The tasks with a pull request merged in the last `days` days that were not wrapped up or skipped, the newest merge first: [{ task_id, merged_at }].
   * A task that is already done is listed only for `doneDays` days after it was finished (a task closed long ago, or before wrap-ups existed, is
   * not news): it was finished at `completed_at`, or when its pull request merged where that is not known.
   */
  async listWrapUpCandidates({ days = 30, doneDays = 7, limit = 100 } = {}) {
    const rows = await this.query(`SELECT th.task_id, MAX(th.merged_at) AS merged_at
      FROM task_threads th JOIN tasks t ON t.id = th.task_id LEFT JOIN task_wrapups w ON w.task_id = th.task_id
      WHERE th.merged_at > UTC_TIMESTAMP() - INTERVAL ? DAY AND w.task_id IS NULL AND t.kind <> 'pr'
        AND (t.state <> 'done' OR COALESCE(t.completed_at, th.merged_at) > UTC_TIMESTAMP() - INTERVAL ? DAY)
      GROUP BY th.task_id ORDER BY merged_at DESC LIMIT ?`, [Number(days), Number(doneDays), Number(limit)]);
    return rows.map((row) => ({ task_id: row.task_id, merged_at: isoTime(row.merged_at) }));
  },

  async getWrapUp(taskId) {
    const [row] = await this.query('SELECT * FROM task_wrapups WHERE task_id = ?', [Number(taskId) || 0]);
    return row ? { ...row, pr_urls: json(row.pr_urls), created_at: isoTime(row.created_at) } : null;
  },

  /** Keeps what was said when the task was wrapped up (or skipped), replacing an earlier record. */
  async saveWrapUp(taskId, { status = 'done', outcome_note = null, client_update = null, client_note_id = null, pr_urls = [] }) {
    await this.pool.query(`INSERT INTO task_wrapups (task_id, status, outcome_note, client_update, client_note_id, pr_urls) VALUES (?, ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE status = VALUES(status), outcome_note = VALUES(outcome_note), client_update = VALUES(client_update), client_note_id = VALUES(client_note_id), pr_urls = VALUES(pr_urls), created_at = UTC_TIMESTAMP()`,
    [Number(taskId), status, outcome_note, client_update, client_note_id, JSON.stringify(pr_urls)]);
    return this.getWrapUp(taskId);
  },

  async deleteWrapUp(taskId) {
    await this.pool.query('DELETE FROM task_wrapups WHERE task_id = ?', [Number(taskId)]);
  },

  /** The open tasks of the same source whose `blocked_by` names this task (only Linear says what blocks a task). */
  async listDependents(task) {
    if (!task.external_id) return [];
    return (await this.query(`${await this.taskListSelect()} WHERE t.source = ? AND t.state <> 'done' AND t.id <> ? AND JSON_SEARCH(t.blocked_by, 'one', ?, NULL, '$[*].id') IS NOT NULL ORDER BY t.id`,
      [task.source, task.id, task.external_id])).map(presentListedTask);
  }
};
