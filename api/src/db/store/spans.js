import { isoTime, sqlTime } from './shared.js';

// When each agent thread was working, for the day's timeline (day-timeline.js): part of the flat MySqlStore API (see ../store.js).
export const spanMethods = {
  /** Opens a span when a thread starts working and closes it when it stops. `at` (ISO) is when it did. */
  async recordSpan({ taskId, threadId, working, at }) {
    const [open] = await this.query('SELECT id FROM agent_spans WHERE task_id = ? AND thread_id = ? AND ended_at IS NULL', [taskId, threadId]);
    if (working && !open) await this.pool.query('INSERT INTO agent_spans SET ?', [{ task_id: taskId, thread_id: threadId, started_at: sqlTime(new Date(at)) }]);
    if (!working && open) await this.pool.query('UPDATE agent_spans SET ended_at = GREATEST(?, started_at) WHERE id = ?', [sqlTime(new Date(at)), open.id]);
  },

  /** The spans that touch the time from `from` to `to` (ISO), oldest first. */
  async listSpans({ from, to }) {
    const rows = await this.query('SELECT * FROM agent_spans WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?) ORDER BY started_at, id', [sqlTime(new Date(to)), sqlTime(new Date(from))]);
    return rows.map((row) => ({ id: Number(row.id), task_id: Number(row.task_id), thread_id: row.thread_id, started_at: isoTime(row.started_at), ended_at: isoTime(row.ended_at) }));
  },

  /** Research and design runs that touch the time from `from` to `to` (ISO). */
  async listAiRuns({ from, to }) {
    const rows = await this.query(`SELECT id, task_id, action, status, claimed_at, finished_at FROM launches
      WHERE action IN ('research', 'design') AND claimed_at < ? AND (finished_at IS NULL OR finished_at > ?) ORDER BY claimed_at, id`, [sqlTime(new Date(to)), sqlTime(new Date(from))]);
    return rows.map((row) => ({ id: Number(row.id), task_id: Number(row.task_id), action: row.action, status: row.status, claimed_at: isoTime(row.claimed_at), finished_at: isoTime(row.finished_at) }));
  }
};
