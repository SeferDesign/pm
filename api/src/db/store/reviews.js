import { isoTime, json } from './shared.js';

// AI reviews of pull requests (ai-review.js): part of the flat MySqlStore API (see ../store.js).
const reviewFields = ['status', 'launch_id', 'thread_id', 'link', 'findings', 'meets_task', 'error', 'sent', 'sent_at', 'dismissed_at', 'finished_at'];
const jsonFields = ['findings', 'sent'];
const timeFields = ['sent_at', 'dismissed_at', 'finished_at'];

const present = (row) => row && {
  ...row, id: Number(row.id), task_id: Number(row.task_id), launch_id: row.launch_id === null ? null : Number(row.launch_id), auto: Boolean(row.auto),
  findings: json(row.findings) || [], sent: json(row.sent) || [],
  created_at: isoTime(row.created_at), finished_at: isoTime(row.finished_at), sent_at: isoTime(row.sent_at), dismissed_at: isoTime(row.dismissed_at)
};

// With how its launch stands, so a review nothing will finish (never picked up, or failed to start) is not shown as running.
const select = 'SELECT r.*, l.status AS launch_status, l.message AS launch_message FROM reviews r LEFT JOIN launches l ON l.id = r.launch_id';

export const reviewsMethods = {
  async createReview({ taskId, prUrl, headSha, provider = null, model = null, auto = false }) {
    const [result] = await this.pool.query('INSERT INTO reviews (task_id, pr_url, head_sha, provider, model, auto) VALUES (?, ?, ?, ?, ?, ?)',
      [taskId, prUrl, headSha, provider, model, auto]);
    return this.getReview(result.insertId);
  },

  async getReview(id) {
    const [row] = await this.query(`${select} WHERE r.id = ?`, [Number(id) || 0]);
    return present(row) ?? null;
  },

  /** A task's reviews, the newest first. */
  async listReviews(taskId) {
    return (await this.query(`${select} WHERE r.task_id = ? ORDER BY r.id DESC`, [taskId])).map(present);
  },

  async updateReview(id, input) {
    const fields = reviewFields.filter((field) => input[field] !== undefined);
    if (fields.length) {
      const value = (field) => {
        if (input[field] === null) return null;
        if (jsonFields.includes(field)) return JSON.stringify(input[field]);
        return timeFields.includes(field) ? new Date(input[field]).toISOString().slice(0, 19).replace('T', ' ') : input[field];
      };
      await this.pool.query(`UPDATE reviews SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`, [...fields.map(value), id]);
    }
    return this.getReview(id);
  },

  /** Every task's reviews of the last `days`, for the agent runs' numbers. */
  async listRecentReviews(days) {
    return (await this.query(`${select} WHERE r.created_at > UTC_TIMESTAMP() - INTERVAL ? DAY ORDER BY r.id DESC LIMIT 2000`, [Number(days)])).map(present);
  },

  /** What was sent back to the authors of a task's pull requests (auto-fix.js), the newest first. */
  async listPrFixes(taskId) {
    return (await this.query('SELECT * FROM pr_fixes WHERE task_id = ? ORDER BY id DESC', [taskId])).map((row) => ({ id: Number(row.id), task_id: Number(row.task_id), pr_url: row.pr_url, head_sha: row.head_sha, kind: row.kind, created_at: isoTime(row.created_at) }));
  },

  /** Keeps one, and answers false when it was kept already (so two reports at once send one message). */
  async addPrFix({ taskId, prUrl, headSha, kind }) {
    const [result] = await this.pool.query('INSERT IGNORE INTO pr_fixes (task_id, pr_url, head_sha, kind) VALUES (?, ?, ?, ?)', [taskId, prUrl, String(headSha || ''), kind]);
    return result.affectedRows > 0;
  },

  /** The latest review of each task that is not done, where it came back and you have neither sent its findings nor dismissed it. */
  async listOpenReviews() {
    return (await this.query(`${select} JOIN tasks t ON t.id = r.task_id
      WHERE r.id IN (SELECT MAX(id) FROM reviews GROUP BY task_id) AND r.status IN ('passed', 'changes') AND r.sent_at IS NULL AND r.dismissed_at IS NULL AND t.state <> 'done'
      ORDER BY r.id DESC LIMIT 200`)).map(present);
  }
};
